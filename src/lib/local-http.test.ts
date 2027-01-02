import { createServer, Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { build } from 'esbuild';
import { Browser, BrowserContext, chromium, Page } from 'playwright';

import { fromLocalApiUrl, toLocalApiUrl } from './local-http-url';

describe('local HTTP URL contract', () => {
  it('round trips encoded paths and ordered repeated query keys without duplicating context', () => {
    const path = '/api/Ctx/tcp/Assets/a%2Fb?key=x%2By&key=z&signature=abc%2F&expires=123';
    const local = toLocalApiUrl('https://app.example/nested/', 'Ctx', 'http://localhost:3000', path);
    expect(local).toBe('https://app.example/nested/__taon/api/Ctx/tcp/Assets/a%2Fb?key=x%2By&key=z&signature=abc%2F&expires=123');
    expect(fromLocalApiUrl('https://app.example/nested/', 'Ctx', 'http://localhost:3000', local)).toBe(`http://localhost:3000${path}`);
  });
  it('round trips custom controller paths and rejects a different context', () => {
    const local = toLocalApiUrl('https://app.example/', 'Ctx', 'http://localhost:3000/backend', '/custom/file?x=1');
    expect(fromLocalApiUrl('https://app.example/', 'Ctx', 'http://localhost:3000/backend', local)).toBe('http://localhost:3000/custom/file?x=1');
    expect(() => fromLocalApiUrl('https://app.example/', 'Other', 'http://localhost:3000/backend', local)).toThrow();
  });
  it('uses the registered Electron origin instead of Node URL opaque origins', () => {
    const local = toLocalApiUrl('taon://localhost/', 'Ctx', 'http://localhost:3000', '/api/Ctx/ipc/Assets/bytes');
    expect(local).toBe('taon://localhost/__taon/api/Ctx/ipc/Assets/bytes');
    expect(fromLocalApiUrl('taon://localhost/', 'Ctx', 'http://localhost:3000', local)).toBe('http://localhost:3000/api/Ctx/ipc/Assets/bytes');
    expect(() => toLocalApiUrl('taon://foreign/', 'Ctx', 'http://localhost:3000', '/x')).toThrow();
  });
});

describe('Service Worker with page-side Fetch Express in Chromium', () => {
  let server: Server;
  let browser: Browser;
  let browserContext: BrowserContext;
  let page: Page;
  let origin: string;
  let apiNetworkRequests = 0;
  let fixture: string;
  let worker: string;

  beforeAll(async () => {
    worker = await readFile(resolve('src/assets/shared/taon-local-worker.js'), 'utf8');
    const result = await build({
      entryPoints: [resolve('src/tests/local-http.fixture.ts')],
      bundle: true, write: false, format: 'iife', platform: 'browser',
      plugins: [{
        name: 'adapter-browser-dependencies',
        setup(builder) {
          builder.onResolve({ filter: /^tnp-core\/src$/ }, () => ({ path: 'core', namespace: 'core-slice' }));
          builder.onResolve({ filter: /^lodash-walk-object\/src$/ }, () => ({ path: resolve('../lodash-walk-object/src/lib/index.ts') }));
          builder.onLoad({ filter: /.*/, namespace: 'core-slice' }, () => ({
            contents: [
              `export { _ } from ${JSON.stringify(resolve('../tnp-core/src/lib/lodash.namespace.ts'))};`,
              `export { UtilsHttp } from ${JSON.stringify(resolve('../tnp-core/src/lib/utils-http.ts'))};`,
              `export { CoreModels } from ${JSON.stringify(resolve('../tnp-core/src/lib/core-models.ts'))};`,
              `export { GlobalStorage } from ${JSON.stringify(resolve('../tnp-core/src/lib/global-storage.ts'))};`,
            ].join('\n'),
            resolveDir: process.cwd(),
          }));
          // Localization and Angular injection tokens are not used by these fixtures.
          builder.onResolve({ filter: /^\.\/http-status$/ }, () => ({ path: 'status', namespace: 'fixture-metadata' }));
          builder.onResolve({ filter: /^\.\/constants$/ }, () => ({ path: 'constants', namespace: 'fixture-metadata' }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture-metadata' }, args => ({
            contents: args.path === 'status'
              ? 'export function getStatusText() { return ""; }'
              : 'export const TAON_LOCAL_DEV_STRING = "TAON_LOCAL_DEV";',
          }));
        },
      }],
    });
    fixture = result.outputFiles[0].text;
    server = createServer((request, response) => {
      if (request.url === '/nested/taon-local-worker.js') {
        response.setHeader('Content-Type', 'application/javascript');
        response.end(worker);
      } else if (request.url === '/fixture.js') {
        response.setHeader('Content-Type', 'application/javascript');
        response.end(fixture);
      } else if (request.url === '/remote') {
        response.end('ordinary HTTP');
      } else if (request.url?.includes('__taon/api/')) {
        apiNetworkRequests++;
        response.statusCode = 500;
        response.end('API must not reach the network');
      } else {
        response.setHeader('Content-Type', 'text/html');
        response.end('<base href="/nested/"><script src="/fixture.js"></script>');
      }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing fixture server address.');
    origin = `http://127.0.0.1:${address.port}`;
    browser = await chromium.launch({ headless: true });
  }, 60000);

  beforeEach(async () => {
    apiNetworkRequests = 0;
    browserContext = await browser.newContext({ acceptDownloads: true });
    page = await browserContext.newPage();
    await page.goto(`${origin}/nested/`);
    await page.evaluate(() => window.localHttpFixture.ready);
  });
  afterEach(async () => { await browserContext?.close(); });
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  it('controls the first visit, returns exact native-fetch bytes, renders an img and downloads a real href', async () => {
    const response = await page.evaluate(async () => {
      const response = await fetch(window.localHttpFixture.url('bytes'));
      const bytes = Array.from(new Uint8Array(await response.arrayBuffer()));
      const image = document.createElement('img');
      image.src = window.localHttpFixture.url('image');
      document.body.append(image);
      await image.decode();
      const anchor = document.createElement('a');
      anchor.href = window.localHttpFixture.url('bytes');
      anchor.download = '';
      anchor.textContent = 'Download';
      document.body.append(anchor);
      return { status: response.status, handler: response.headers.get('x-taon-local-handler'), bytes, width: image.naturalWidth };
    });
    expect(response).toEqual({ status: 200, handler: 'service-worker', bytes: [0, 255, 128, 1, 10, 13], width: 1 });
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByText('Download', { exact: true }).click()]);
    expect(apiNetworkRequests, 'The browser bypassed the worker for the native download attribute').toBe(0);
    const path = await download.path();
    expect(Array.from(await readFile(path))).toEqual([0, 255, 128, 1, 10, 13]);
    expect(download.suggestedFilename()).toBe('fixture.bin');
    expect(await page.evaluate(() => window.localHttpFixture.executions())).toBe(3);
    expect(apiNetworkRequests).toBe(0);
  });

  it('survives reload, correlates concurrent replies and leaves ordinary HTTP untouched', async () => {
    await page.reload();
    await page.evaluate(() => window.localHttpFixture.ready);
    const result = await page.evaluate(async () => {
      const values = await Promise.all([100, 5, 30].map(async delay => (await fetch(window.localHttpFixture.url(`delayed/${delay}`))).text()));
      const remote = await (await fetch('/remote')).text();
      return { values, remote, count: window.localHttpFixture.executions() };
    });
    expect(result).toEqual({ values: ['100', '5', '30'], remote: 'ordinary HTTP', count: 3 });
    expect(apiNetworkRequests).toBe(0);
  });

  it('downloads through a navigation href without a download attribute', async () => {
    await page.evaluate(() => {
      const anchor = document.createElement('a');
      anchor.href = window.localHttpFixture.url('bytes');
      anchor.textContent = 'Navigate to download';
      document.body.append(anchor);
    });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByText('Navigate to download', { exact: true }).click(),
    ]);
    expect(apiNetworkRequests, 'Navigation download bypassed the worker').toBe(0);
    const path = await download.path();
    expect(Array.from(await readFile(path))).toEqual([0, 255, 128, 1, 10, 13]);
    expect(download.suggestedFilename()).toBe('fixture.bin');
  });

  it('transfers a typed-array slice and 5 MB without JSON or base64', async () => {
    const result = await page.evaluate(async () => {
      const bytes = new Uint8Array(5 * 1024 * 1024 + 2);
      bytes.fill(255);
      bytes[1] = 0;
      bytes[2] = 128;
      const slice = bytes.subarray(1, bytes.length - 1);
      const response = await fetch(window.localHttpFixture.url('echo'), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: slice });
      const reply = new Uint8Array(await response.arrayBuffer());
      return { length: reply.length, equal: reply.every((value, index) => value === slice[index]), count: window.localHttpFixture.executions() };
    });
    expect(result).toEqual({ length: 5 * 1024 * 1024, equal: true, count: 1 });
    expect(apiNetworkRequests).toBe(0);
  });

  it('rejects an unavailable context without app-shell fallback or network traffic', async () => {
    const response = await page.evaluate(async () => {
      const response = await fetch(`${location.origin}/nested/__taon/api/Unavailable/tcp/bytes`);
      return { status: response.status, type: response.headers.get('content-type') };
    });
    expect(response).toEqual({ status: 503, type: 'application/json' });
    expect(apiNetworkRequests).toBe(0);
  });

  it('keeps local cookies at the dispatch boundary across concurrent calls, reload and logout', async () => {
    const login = await page.evaluate(async () => {
      const response = await fetch(window.localHttpFixture.url('login'), { method: 'POST' });
      const calls = await Promise.all(Array.from({ length: 5 }, async () => (await fetch(window.localHttpFixture.url('protected'))).status));
      const omitted = await fetch(window.localHttpFixture.url('protected'), { credentials: 'omit' });
      return { status: response.status, cookie: response.headers.get('set-cookie'), calls, omitted: omitted.status, browserCookies: document.cookie };
    });
    expect(login).toEqual({ status: 200, cookie: null, calls: [200, 200, 200, 200, 200], omitted: 401, browserCookies: '' });
    await page.reload();
    await page.evaluate(() => window.localHttpFixture.ready);
    const status = await page.evaluate(async () => {
      const before = (await fetch(window.localHttpFixture.url('protected'))).status;
      await fetch(window.localHttpFixture.url('logout'), { method: 'POST' });
      const after = (await fetch(window.localHttpFixture.url('protected'))).status;
      await fetch(window.localHttpFixture.url('login'), { method: 'POST' });
      const again = (await fetch(window.localHttpFixture.url('protected'))).status;
      return { before, after, again };
    });
    expect(status).toEqual({ before: 200, after: 401, again: 200 });
    expect(apiNetworkRequests).toBe(0);
  });

  it('stores exact multipart bytes, repeated fields and an empty Unicode-named file across reload', async () => {
    const upload = await page.evaluate(async () => {
      const form = new FormData();
      form.append('file', new File([new Uint8Array([0, 255, 128, 1])], 'unicode-\u00e9.bin', { type: 'application/x-binary' }));
      form.append('field', 'first');
      form.append('field', 'second');
      const response = await fetch(window.localHttpFixture.url('store'), { method: 'POST', body: form });
      const data = await response.json();
      const empty = new FormData();
      empty.append('file', new File([], 'empty.bin'));
      const emptyData = await (await fetch(window.localHttpFixture.url('store'), { method: 'POST', body: empty })).json();
      return { status: response.status, data, empty: emptyData.metadata.size };
    });
    expect(upload.status).toBe(200);
    expect(upload.data.fields).toEqual(['first', 'second']);
    expect(upload.data.metadata.contentType).toBe('application/x-binary');
    expect(upload.empty).toBe(0);
    await page.reload();
    await page.evaluate(() => window.localHttpFixture.ready);
    const persisted = await page.evaluate(async () => {
      const url = window.localHttpFixture.url(`stored?key=${encodeURIComponent('unicode-\u00e9.bin')}`);
      const bytes = Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer()));
      await fetch(url, { method: 'DELETE' });
      const deleted = (await fetch(url)).status;
      return { bytes, deleted };
    });
    expect(persisted).toEqual({ bytes: [0, 255, 128, 1], deleted: 404 });
    expect(apiNetworkRequests).toBe(0);
  });

  it('recovers after worker termination and isolates two owning pages', async () => {
    const second = await browserContext.newPage();
    await second.goto(`${origin}/nested/`);
    await second.evaluate(() => window.localHttpFixture.ready);
    const session = await browserContext.newCDPSession(page);
    await session.send('ServiceWorker.enable');
    await session.send('ServiceWorker.stopAllWorkers');
    const results = await Promise.all([page, second].map(page => page.evaluate(async () => {
      const response = await fetch(window.localHttpFixture.url('bytes'));
      return { status: response.status, count: window.localHttpFixture.executions() };
    })));
    expect(results).toEqual([{ status: 200, count: 1 }, { status: 200, count: 1 }]);
    expect(apiNetworkRequests).toBe(0);
  });

  it('returns a bounded timeout without replaying dispatch or using the network', async () => {
    const result = await page.evaluate(async () => {
      const response = await fetch(window.localHttpFixture.url('timeout'));
      return { status: response.status, cache: response.headers.get('cache-control') };
    });
    expect(result).toEqual({ status: 504, cache: 'no-store' });
    expect(apiNetworkRequests).toBe(0);
  }, 20000);
});

declare global {
  interface Window {
    localHttpFixture: {
      ready: Promise<void>;
      url: (path: string) => string;
      executions: () => number;
    };
  }
}
