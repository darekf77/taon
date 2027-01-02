import { createFakeExpressApp, createFetchExpressAdapter } from '../lib/express-fetch-adapter';
import { ensureLocalHttpControl, registerLocalHttpBackend } from '../lib/local-http-bridge';
import { toLocalApiUrl } from '../lib/local-http-url';
import { PageLocalCookieJar } from '../lib/local-http-cookies';
import { BrowserStorageBackend } from '../lib/base-classes/browser-storage-backend';

const publicBase = `${location.origin}/nested/`;
const backendBase = 'http://localhost:3000';
const context = 'FixtureContext';
const app = createFakeExpressApp();
const cookieJar = new PageLocalCookieJar('fixture-cookies', true);
const objects = new BrowserStorageBackend('fixture-storage', 'Fixture');
let executions = 0;
const bytes = new Uint8Array([0, 255, 128, 1, 10, 13]);
const image = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII='), value => value.charCodeAt(0));
app.get('/api/FixtureContext/tcp/Fixture/bytes', (_request, response) => {
  executions++;
  response.set('Content-Type', 'application/octet-stream');
  response.set('Content-Disposition', "attachment; filename*=UTF-8''fixture.bin");
  response.send(bytes);
});
app.get('/api/FixtureContext/tcp/Fixture/image', (_request, response) => {
  executions++;
  response.set('Content-Type', 'image/png');
  response.send(image);
});
app.post('/api/FixtureContext/tcp/Fixture/echo', (request, response) => {
  executions++;
  response.set('Content-Type', 'application/octet-stream');
  response.send(request.rawBody);
});
app.get('/api/FixtureContext/tcp/Fixture/delayed/:value', async (request, response) => {
  executions++;
  await new Promise(resolve => setTimeout(resolve, Number(request.params.value)));
  response.send(request.params.value);
});
app.post('/api/FixtureContext/tcp/Fixture/login', (_request, response) => {
  response.cookie('access', 'page-owned-secret', { httpOnly: true, path: '/api/FixtureContext/', maxAge: 60000, sameSite: 'strict' });
  response.cookie('session', 'session-owned-secret', { httpOnly: true, path: '/api/FixtureContext/', sameSite: 'lax' });
  response.json({ authenticated: true });
});
app.get('/api/FixtureContext/tcp/Fixture/protected', (request, response) => {
  response.status(request.cookies.access === 'page-owned-secret' && request.cookies.session === 'session-owned-secret' ? 200 : 401).json({ authenticated: request.cookies.access === 'page-owned-secret' && request.cookies.session === 'session-owned-secret' });
});
app.post('/api/FixtureContext/tcp/Fixture/logout', (_request, response) => {
  response.clearCookie('access', { path: '/api/FixtureContext/' });
  response.clearCookie('session', { path: '/api/FixtureContext/' });
  response.json({ authenticated: false });
});
app.get('/api/FixtureContext/tcp/Fixture/timeout', async () => {
  await new Promise(() => {});
});
app.post('/api/FixtureContext/tcp/Fixture/store', async (request, response) => {
  const form = await request.raw.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    response.status(400).json({ error: 'File is required' });
    return;
  }
  await objects.upload(file.name, file, { fileName: file.name, contentType: file.type });
  response.json({ metadata: (await objects.get(file.name)).metadata, fields: form.getAll('field') });
});
app.get('/api/FixtureContext/tcp/Fixture/stored', async (request, response) => {
  const object = await objects.get(request.query.key);
  if (!object) {
    response.status(404).json({ error: 'Not found' });
    return;
  }
  response.set('Content-Type', object.metadata.contentType);
  response.send(object.blob);
});
app.delete('/api/FixtureContext/tcp/Fixture/stored', async (request, response) => {
  response.json(await objects.delete(request.query.key));
});
registerLocalHttpBackend({ publicBase, backendBase, context, dispatch: cookieJar.wrap(createFetchExpressAdapter(app, cookieJar.adapterOptions)) });
window.localHttpFixture = {
  ready: ensureLocalHttpControl(publicBase),
  url: (path: string) => toLocalApiUrl(publicBase, context, backendBase, `/api/FixtureContext/tcp/Fixture/${path}`),
  executions: () => executions,
};

declare global {
  interface Window {
    localHttpFixture: {
      ready: Promise<void>;
      url: (path: string) => string;
      executions: () => number;
    };
  }
}
