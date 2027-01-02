import { fromLocalApiUrl, localApiPrefix, localHttpOrigin } from './local-http-url';
import { installLocalHttpDownloads } from './local-http-download';

interface LocalBackend {
  publicBase: string;
  context: string;
  backendBase: string;
  dispatch: (request: Request) => Promise<Response>;
  ready?: () => boolean;
}

interface BridgeMessage {
  type: 'taon:probe' | 'taon:request';
  id: string;
  context: string;
  scope: string;
  url?: string;
  method?: string;
  headers?: [string, string][];
  credentials?: RequestCredentials;
  body?: ArrayBuffer | null;
}

const backends = new Map<string, LocalBackend>();
let installed = false;
let registration: Promise<ServiceWorkerRegistration> | undefined;
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const protectedHeaders = new Set(['cookie', 'set-cookie', 'set-cookie2', 'host', 'connection', 'content-length']);

function validMessage(value: unknown): value is BridgeMessage {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'type' in value && ['taon:probe', 'taon:request'].includes(String(value.type)) &&
    'id' in value && typeof value.id === 'string' &&
    'context' in value && typeof value.context === 'string' &&
    'scope' in value && typeof value.scope === 'string'
  );
}

async function replyToWorker(event: MessageEvent<unknown>): Promise<void> {
  const port = event.ports[0];
  if (!port || !validMessage(event.data)) return;
  const message = event.data;
  const backend = backends.get(message.context);
  const worker = navigator.serviceWorker.controller;
  const owner = !!backend && event.source === worker &&
    message.scope === new URL(backend.publicBase).href &&
    (backend.ready?.() ?? true);
  if (message.type === 'taon:probe') {
    port.postMessage({ id: message.id, owner });
    port.close();
    return;
  }
  const cancellation = new AbortController();
  port.onmessage = cancel => {
    if (cancel.data?.type === 'taon:cancel' && cancel.data.id === message.id) cancellation.abort();
  };
  port.onmessageerror = () => cancellation.abort();
  try {
    if (
      !owner || !message.url || !message.url.startsWith(localApiPrefix(backend.publicBase, backend.context)) ||
      !message.method || !methods.has(message.method) ||
      !Array.isArray(message.headers) ||
      !message.headers.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(part => typeof part === 'string')) ||
      !['omit', 'same-origin', 'include'].includes(message.credentials) ||
      !(message.body === null || message.body instanceof ArrayBuffer)
      || (message.body !== null && message.body.byteLength > 64 * 1024 * 1024)
    ) {
      throw new Error('[taon HTTP] Invalid worker request or ownership.');
    }
    const headers = new Headers(message.headers);
    for (const name of protectedHeaders) headers.delete(name);
    const request = new Request(fromLocalApiUrl(backend.publicBase, backend.context, backend.backendBase, message.url), {
      method: message.method,
      headers,
      credentials: message.credentials,
      signal: cancellation.signal,
      body: ['GET', 'HEAD'].includes(message.method) ? null : message.body,
    });
    const response = await backend.dispatch(request);
    const responseHeaders: [string, string][] = [];
    response.headers.forEach((value, name) => {
      if (!protectedHeaders.has(name.toLowerCase())) responseHeaders.push([name, value]);
    });
    const body = request.method === 'HEAD' || [204, 205, 304].includes(response.status) ? null : await response.arrayBuffer();
    port.postMessage({ id: message.id, status: response.status, statusText: response.statusText, headers: responseHeaders, body }, body === null ? [] : [body]);
  } catch (error) {
    console.error('[taon HTTP] Page dispatch failed', error);
    port.postMessage({ id: message.id, status: 503, statusText: 'Service Unavailable', headers: [['Content-Type', 'application/json']], body: new TextEncoder().encode('{"error":"Local backend unavailable"}').buffer });
  } finally {
    port.close();
  }
}

export function registerLocalHttpBackend(backend: LocalBackend): void {
  if (localHttpOrigin(new URL(backend.publicBase)) !== localHttpOrigin(new URL(location.href))) {
    throw new Error('[taon HTTP] The public application base must be same-origin.');
  }
  const previous = backends.get(backend.context);
  if (previous && previous.backendBase !== backend.backendBase) {
    throw new Error('[taon HTTP] Ambiguous context owner in this page.');
  }
  backends.set(backend.context, backend);
  installLocalHttpDownloads(backend.publicBase);
  if (!installed) {
    navigator.serviceWorker.addEventListener('message', event => {
      void replyToWorker(event);
    });
    installed = true;
  }
}

export function unregisterLocalHttpBackend(context: string): void {
  backends.delete(context);
}

export async function ensureLocalHttpControl(publicBase: string): Promise<void> {
  if (!globalThis.isSecureContext || !('serviceWorker' in navigator)) {
    throw new Error('[taon HTTP] Local HTTP requires localhost or HTTPS with Service Worker support.');
  }

  const base = new URL(publicBase);
  registration ??= (async () => {
    const existing = await navigator.serviceWorker.getRegistration(base.href);
    const script = existing?.active?.scriptURL;
    const pwa = script && (new URL(script).pathname.endsWith('/ngsw-worker.js') || new URL(script).searchParams.get('pwa') === '1');
    if (script && !pwa && !new URL(script).pathname.endsWith('/taon-local-worker.js')) {
      throw new Error('[taon HTTP] Another worker owns this scope. Integrate its fetch handling explicitly.');
    }
    return navigator.serviceWorker.register(new URL(`taon-local-worker.js${pwa ? '?pwa=1' : ''}`, base).href, {
      scope: base.href, updateViaCache: 'none',
    });
  })();
  await registration;
  await new Promise<void>((resolve, reject) => {
    const controlled = () => {
      const controller = navigator.serviceWorker.controller;
      return controller && new URL(controller.scriptURL).pathname === new URL('taon-local-worker.js', base).pathname;
    };
    if (controlled()) { resolve(); return; }
    const timeout = setTimeout(() => {
      navigator.serviceWorker.removeEventListener('controllerchange', change);
      reject(new Error('[taon HTTP] Timed out waiting for actual Service Worker control.'));
    }, 10000);
    const change = () => {
      if (!controlled()) return;
      clearTimeout(timeout);
      navigator.serviceWorker.removeEventListener('controllerchange', change);
      resolve();
    };
    navigator.serviceWorker.addEventListener('controllerchange', change);
    change();
  });
}
