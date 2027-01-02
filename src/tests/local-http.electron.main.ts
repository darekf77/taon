import { app, BrowserWindow } from 'electron';
import { resolve } from 'node:path';
import { FetchResponseType } from 'ng2-rest/src';

import { registerElectronLocalHttpScheme, installElectronLocalHttpAssets } from '../lib/electron-local-http';
import { Taon, TaonController, TaonBaseController, GET, POST, Models } from '../lib/index';

const publicBase = process.env.TAON_FIXTURE_BASE || 'taon://localhost/nested/';
const bytes = new Uint8Array([0, 255, 128, 1, 10, 13]);
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64'));

@TaonController({ className: 'ElectronAssets' })
class ElectronAssets extends TaonBaseController {
  protected async beforeEachRequest(): Promise<void> {
    globalThis.electronFixtureExecutions++;
  }

  @GET({ overrideResponseType: FetchResponseType.ArrayBuffer })
  bytes(): Models.Http.Response<ArrayBuffer> {
    return (_request, response) => {
      response.set('Content-Type', 'application/octet-stream');
      response.set('Content-Disposition', 'attachment; filename="electron.bin"');
      return bytes.buffer;
    };
  }

  @GET({ overrideResponseType: FetchResponseType.ArrayBuffer })
  image(): Models.Http.Response<ArrayBuffer> {
    return (_request, response) => {
      response.set('Content-Type', 'image/png');
      return png.buffer;
    };
  }

  @POST({ overrideResponseType: FetchResponseType.ArrayBuffer })
  echo(): Models.Http.Response<ArrayBuffer> {
    return request => {
      if (!(request.rawBody instanceof Uint8Array)) throw new Error('Missing binary payload');
      return new Uint8Array(request.rawBody).buffer;
    };
  }
}

registerElectronLocalHttpScheme();
app.setPath('userData', resolve(__dirname, 'fixture-profile'));
globalThis.electronFixtureExecutions = 0;
globalThis.electronFixtureStage = 'waiting-for-app';
app.whenReady().then(async () => {
  globalThis.electronFixtureStage = 'initializing-context';
  if (publicBase.startsWith('taon:')) installElectronLocalHttpAssets(resolve(__dirname, 'assets'));
  const context = Taon.createContext(() => ({
    contextName: 'ElectronFixture', host: 'http://localhost:3000',
    frontendHost: publicBase, localHttpPublicBase: publicBase,
    cwd: resolve(__dirname, 'fixture-backend'),
    controllers: { ElectronAssets }, database: false, disabledRealtime: true,
  }));
  await context.initialize();
  globalThis.electronFixtureStage = 'creating-window';
  const controller = context.getClassInstance(ElectronAssets);
  const win = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, preload: resolve(__dirname, 'preload.cjs') },
  });
  win.webContents.session.on('will-download', (_event, item) => {
    const path = resolve(__dirname, 'captured-download.bin');
    item.setSavePath(path);
    item.once('done', (_done, state) => {
      globalThis.electronFixtureDownload = { state, name: item.getFilename(), path };
    });
  });
  await win.loadURL(publicBase);
  await win.webContents.executeJavaScript(`window.generatedElectronUrls = ${JSON.stringify({
    bytes: controller.getThisControllerMethodFullUrl('bytes'),
    image: controller.getThisControllerMethodFullUrl('image'),
    echo: controller.getThisControllerMethodFullUrl('echo'),
  })}`);
}).catch(error => {
  console.error('[taon Electron fixture] Startup failed', error);
  app.exit(1);
});

declare global {
  var electronFixtureStage: string;
  var electronFixtureDownload: { state: string; name: string; path: string } | undefined;
  var electronFixtureExecutions: number;
}
