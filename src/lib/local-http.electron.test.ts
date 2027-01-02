import { cp, mkdtemp, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { build } from 'esbuild';
import { _electron } from 'playwright';

describe('local HTTP in the actual Electron runtime', () => {
  let directory: string;
  let executable: string;
  let server: Server;
  let developmentBase: string;
  let networkApiRequests = 0;

  beforeAll(async () => {
    const installed: unknown = require('electron');
    if (typeof installed !== 'string') throw new Error('Missing Electron executable.');
    directory = await mkdtemp(join(tmpdir(), 'taon-local-electron-'));
    const runtime = join(directory, 'runtime');
    await cp(dirname(installed), runtime, { recursive: true });
    executable = join(runtime, 'taon-local-fixture');
    await rename(join(runtime, 'electron'), executable);
    const appDirectory = join(runtime, 'resources', 'app');
    const assets = join(appDirectory, 'assets', 'nested');
    await mkdir(assets, { recursive: true });
    await symlink(resolve('node_modules'), join(appDirectory, 'node_modules'), 'dir');
    await writeFile(join(appDirectory, 'package.json'), JSON.stringify({ name: 'taon-local-http-fixture', version: '1.0.0', main: 'main.cjs' }));
    await build({
      entryPoints: [resolve('src/tests/local-http.electron.main.ts')],
      outfile: join(appDirectory, 'main.cjs'),
      platform: 'node', bundle: true, packages: 'external',
      banner: { js: 'globalThis.electronFixtureStage = "loading-framework"; process.on("uncaughtException", error => { console.error(error); require("electron").app.exit(1); });' },
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
      plugins: [{
        name: 'actual-framework-build',
        setup(builder) {
          builder.onResolve({ filter: /^\.\.\/lib\/index$/ }, () => ({ path: resolve('dist/lib/index.js') }));
          builder.onResolve({ filter: /^[^./].*\/(?:src|lib-esm)$/ }, args => ({ path: require.resolve(args.path) }));
          builder.onResolve({ filter: /^mime-types$/ }, args => ({ path: require.resolve(args.path), external: true }));
        },
      }],
    });
    await build({ entryPoints: [resolve('src/tests/local-http.electron.page.ts')], outfile: join(assets, 'page.js'), platform: 'browser', bundle: true });
    await cp(resolve('src/assets/shared/taon-local-worker.js'), join(assets, 'taon-local-worker.js'));
    await writeFile(join(assets, 'index.html'), '<base href="/nested/"><script src="page.js"></script>');
    await writeFile(join(appDirectory, 'preload.cjs'), 'const { contextBridge, ipcRenderer } = require("electron"); contextBridge.exposeInMainWorld("electron", { taonRequest: payload => ipcRenderer.invoke("taon-request", payload) });');
    server = createServer((request, response) => {
      if (request.url?.includes('/__taon/api/')) {
        networkApiRequests++;
        response.writeHead(500).end('Local API reached the network');
        return;
      }
      if (request.url === '/remote') {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.end('ordinary HTTP');
        return;
      }
      const file = request.url === '/nested/page.js' ? 'page.js' : request.url === '/nested/taon-local-worker.js' ? 'taon-local-worker.js' : 'index.html';
      response.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : 'text/html');
      readFile(join(assets, file)).then(bytes => response.end(bytes), error => {
        response.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing static server address.');
    developmentBase = `http://127.0.0.1:${address.port}/nested/`;
  }, 120000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it.each(['development', 'packaged'])('routes actual controller-generated URLs in %s', async mode => {
    networkApiRequests = 0;
    const electron = await _electron.launch({
      executablePath: executable,
      env: { ...process.env, TAON_FIXTURE_BASE: mode === 'packaged' ? 'taon://localhost/nested/' : developmentBase },
      timeout: 30000,
    });
    const diagnostics: string[] = [];
    electron.process().stderr?.on('data', data => diagnostics.push(String(data)));
    electron.process().stdout?.on('data', data => diagnostics.push(String(data)));
    try {
      const page = await electron.firstWindow();
      await page.waitForFunction(() => 'generatedElectronUrls' in window);
      await page.evaluate(() => window.electronFixtureReady);
      expect(await electron.evaluate(({ app }) => app.isPackaged)).toBe(true);
      const result = await page.evaluate(async () => {
        const urls = window.generatedElectronUrls;
        const response = await fetch(urls.bytes);
        const image = document.createElement('img');
        image.src = urls.image;
        document.body.append(image);
        await image.decode();
        const anchor = document.createElement('a');
        anchor.href = urls.bytes;
        anchor.download = '';
        anchor.textContent = 'Download';
        document.body.append(anchor);
        const input = new Uint8Array([10, 0, 255, 128, 1, 10]);
        const echo = await fetch(urls.echo, { method: 'POST', body: input.subarray(1, 5), headers: { 'Content-Type': 'application/octet-stream' } });
        return {
          bytes: Array.from(new Uint8Array(await response.arrayBuffer())),
          echo: Array.from(new Uint8Array(await echo.arrayBuffer())),
          handler: response.headers.get('x-taon-local-handler'),
          imageWidth: image.naturalWidth, controlled: !!navigator.serviceWorker.controller,
        };
      });
      expect(result).toEqual({ bytes: [0, 255, 128, 1, 10, 13], echo: [0, 255, 128, 1], handler: 'service-worker', imageWidth: 1, controlled: true });
      await page.getByText('Download', { exact: true }).click();
      await expect.poll(() => electron.evaluate(() => globalThis.electronFixtureDownload), { timeout: 10000 }).toMatchObject({ state: 'completed', name: 'electron.bin' });
      const download = await electron.evaluate(() => globalThis.electronFixtureDownload);
      if (!download) throw new Error('Electron download has no file.');
      expect(Array.from(await readFile(download.path))).toEqual([0, 255, 128, 1, 10, 13]);
      expect(await electron.evaluate(() => globalThis.electronFixtureExecutions)).toBe(4);
      const urls = await page.evaluate(() => window.generatedElectronUrls);
      await page.reload();
      await page.evaluate(() => window.electronFixtureReady);
      const restarted = await page.context().newCDPSession(page);
      await restarted.send('ServiceWorker.enable');
      await restarted.send('ServiceWorker.stopAllWorkers');
      const afterRestart = await page.evaluate(async ({ urls, remote }) => {
        const response = await fetch(urls.bytes);
        const head = await fetch(urls.bytes, { method: 'HEAD' });
        const data = new Uint8Array(5 * 1024 * 1024 + 16);
        data.fill(255);
        const echo = await fetch(urls.echo, { method: 'POST', body: data.subarray(7, data.length - 9), headers: { 'Content-Type': 'application/pdf' } });
        const returned = new Uint8Array(await echo.arrayBuffer());
        const unavailable = await fetch(urls.bytes.replace('/ElectronFixture/', '/MissingContext/'));
        return {
          bytes: Array.from(new Uint8Array(await response.arrayBuffer())),
          headLength: (await head.arrayBuffer()).byteLength,
          echoLength: returned.length, echoExact: returned.every(byte => byte === 255),
          unavailable: unavailable.status, remote: await (await fetch(remote)).text(),
        };
      }, { urls, remote: new URL('/remote', developmentBase).href });
      expect(afterRestart).toEqual({ bytes: [0, 255, 128, 1, 10, 13], headLength: 0, echoLength: 5 * 1024 * 1024, echoExact: true, unavailable: 503, remote: 'ordinary HTTP' });
      expect(await electron.evaluate(() => globalThis.electronFixtureExecutions)).toBe(7);
      expect(networkApiRequests).toBe(0);
    } catch (error) {
      console.error(diagnostics.join('').slice(-4000));
      throw error;
    } finally {
      await electron.close();
    }
  }, 60000);
});

declare global {
  var electronFixtureStage: string;
  var electronFixtureDownload: { state: string; name: string; path: string } | undefined;
  var electronFixtureExecutions: number;
  interface Window {
    electronFixtureReady: Promise<void>;
    generatedElectronUrls: { bytes: string; image: string; echo: string };
  }
}
