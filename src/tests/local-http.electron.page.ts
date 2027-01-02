import { ensureLocalHttpControl, registerLocalHttpBackend } from '../lib/local-http-bridge';

const publicBase = new URL('./', document.baseURI).href;
registerLocalHttpBackend({
  publicBase, context: 'ElectronFixture', backendBase: 'http://localhost:3000',
  dispatch: async request => {
    const headers: [string, string][] = [];
    request.headers.forEach((value, name) => headers.push([name, value]));
    const response = await window.electron.taonRequest({
      contextName: 'ElectronFixture', origin: 'http://localhost:3000',
      url: request.url, method: request.method, headers, credentials: request.credentials,
      body: ['GET', 'HEAD'].includes(request.method) ? null : await request.arrayBuffer(),
    });
    return new Response(response.body, response);
  },
});
window.electronFixtureReady = ensureLocalHttpControl(publicBase);

declare global {
  interface Window {
    electronFixtureReady: Promise<void>;
    electron: {
      taonRequest: (payload: {
        contextName: string; origin: string; url: string; method: string;
        credentials: RequestCredentials; headers: [string, string][]; body: ArrayBuffer | null;
      }) => Promise<{ status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer | null }>;
    };
  }
}
