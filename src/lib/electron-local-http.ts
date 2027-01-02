import type { Session } from 'electron';
import { configureElectronLocalHttpPublicBase } from './local-http-url';
//#region @backend
import { protocol, session } from 'electron';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { lookup } from 'mime-types';
//#endregion

export const electronLocalHttpBase = 'taon://localhost/';

/** Call before Electron app readiness. */
export function registerElectronLocalHttpScheme(): void {
  //#region @backend
  protocol.registerSchemesAsPrivileged([{
    scheme: 'taon',
    privileges: {
      standard: true, secure: true, supportFetchAPI: true,
      allowServiceWorkers: true, corsEnabled: true, stream: true,
    },
  }]);
  //#endregion
}

/** Install on the same session used by the application windows. */
export function installElectronLocalHttpAssets(assetDirectory: string, targetSession?: Session): void {
  //#region @backend
  const root = resolve(assetDirectory);
  configureElectronLocalHttpPublicBase(electronLocalHttpBase);
  (targetSession ?? session.defaultSession).protocol.handle('taon', async request => {
    const url = new URL(request.url);
    if (url.host !== 'localhost' || url.username || url.password) return new Response('Forbidden', { status: 403 });
    if (url.pathname.includes('/__taon/api/')) {
      return new Response('No controlled local backend owner', {
        status: 503, headers: { 'Cache-Control': 'no-store' },
      });
    }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
    let path: string;
    try { path = resolve(root, `.${decodeURIComponent(url.pathname)}`); }
    catch (error) {
      console.error('[taon HTTP] Invalid packaged asset path', error);
      return new Response('Invalid asset path', { status: 400 });
    }
    if (path !== root && !path.startsWith(`${root}${sep}`)) return new Response('Forbidden', { status: 403 });
    if (url.pathname.endsWith('/')) path = resolve(path, 'index.html');
    try {
      const bytes = await readFile(path);
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), {
        headers: {
          'Content-Type': lookup(path) || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        },
      });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return new Response('Not found', { status: 404 });
      console.error('[taon HTTP] Packaged asset read failed', error);
      return new Response('Asset unavailable', { status: 500 });
    }
  });
  //#endregion
}
