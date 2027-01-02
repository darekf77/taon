/* This worker owns routing only. The application stays in its owning page. */
const scope = new URL(self.registration.scope);
const originOf = url =>
  url.protocol === 'taon:' && url.host === 'localhost'
    ? 'taon://localhost'
    : url.origin;
const prefix = scope.pathname.replace(/\/?$/, '/') + '__taon/api/';
const methods = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
]);
const protectedHeaders = new Set([
  'cookie',
  'set-cookie',
  'set-cookie2',
  'host',
  'connection',
  'content-length',
]);
const timeoutMs = 10000;

function failure(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function exchange(client, payload, transfers = [], signal) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      channel.port1.close();
    };
    const abort = () => {
      channel.port1.postMessage({ type: 'taon:cancel', id: payload.id });
      cleanup();
      reject(new Error('Request was cancelled'));
    };
    const timer = setTimeout(() => {
      channel.port1.postMessage({ type: 'taon:cancel', id: payload.id });
      cleanup();
      reject(new Error('Owner timed out'));
    }, timeoutMs);
    if (signal?.aborted) {
      cleanup();
      channel.port2.close();
      reject(new Error('Request was cancelled before dispatch'));
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    channel.port1.onmessageerror = () => {
      cleanup();
      reject(new Error('Invalid owner response'));
    };
    channel.port1.onmessage = event => {
      cleanup();
      const reply = event.data;
      if (!reply || reply.id !== payload.id) {
        reject(new Error('Invalid request correlation'));
        return;
      }
      resolve(reply);
    };
    try {
      client.postMessage(payload, [channel.port2, ...transfers]);
    } catch (error) {
      cleanup();
      channel.port2.close();
      reject(error);
    }
  });
}

async function owns(client, context) {
  if (!client || client.type !== 'window') return false;
  const url = new URL(client.url);
  if (
    originOf(url) !== originOf(scope) ||
    !url.pathname.startsWith(scope.pathname)
  )
    return false;
  try {
    const reply = await exchange(client, {
      type: 'taon:probe',
      id: crypto.randomUUID(),
      context,
      scope: scope.href,
    });
    return reply.owner === true;
  } catch (error) {
    console.warn('[taon HTTP] Owner handshake failed', error);
    return false;
  }
}

async function route(event, url) {
  const request = event.request;
  if (!methods.has(request.method))
    return failure(403, 'Method is not permitted');
  const origin = request.headers.get('origin');
  if (
    (origin && origin !== originOf(scope)) ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  ) {
    return failure(403, 'Cross-site local requests are not permitted');
  }
  let context;
  try {
    context = decodeURIComponent(
      url.pathname.slice(prefix.length).split('/')[0],
    );
  } catch {
    return failure(404, 'Invalid context');
  }
  if (!context) return failure(404, 'Missing context');
  let owner;
  if (event.clientId) {
    owner = await self.clients.get(event.clientId);
    if (!(await owns(owner, context)))
      return failure(503, 'Requesting page is not a ready owner');
  } else {
    // Download/navigation requests may omit clientId. Re-probe scoped owners
    // after every worker restart; never select a tab by enumeration order.
    const clients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: false,
    });
    const ownership = await Promise.all(
      clients.map(client => owns(client, context)),
    );
    const owners = clients.filter((_client, index) => ownership[index]);
    if (owners.length !== 1)
      return failure(owners.length ? 403 : 503, 'Missing or ambiguous owner');
    owner = owners[0];
  }
  const headers = [];
  request.headers.forEach((value, name) => {
    if (!protectedHeaders.has(name.toLowerCase())) headers.push([name, value]);
  });
  const body =
    request.method === 'GET' || request.method === 'HEAD'
      ? null
      : await request.arrayBuffer();
  if (body && body.byteLength > 64 * 1024 * 1024)
    return failure(413, 'Buffered request exceeds 64 MB');
  const id = crypto.randomUUID();
  const payload = {
    type: 'taon:request',
    id,
    context,
    scope: scope.href,
    url: url.href,
    method: request.method,
    headers,
    credentials: request.credentials,
    body,
  };
  try {
    const reply = await exchange(
      owner,
      payload,
      body === null ? [] : [body],
      request.signal,
    );
    if (
      !Number.isInteger(reply.status) ||
      reply.status < 200 ||
      reply.status > 599 ||
      !Array.isArray(reply.headers) ||
      !(reply.body === null || reply.body instanceof ArrayBuffer)
    )
      return failure(503, 'Invalid backend response');
    const responseHeaders = new Headers(reply.headers);
    for (const name of protectedHeaders) responseHeaders.delete(name);
    responseHeaders.set('Cache-Control', 'no-store');
    responseHeaders.set('X-Taon-Local-Handler', 'service-worker');
    return new Response(
      request.method === 'HEAD' || [204, 205, 304].includes(reply.status)
        ? null
        : reply.body,
      {
        status: reply.status,
        statusText: reply.statusText,
        headers: responseHeaders,
      },
    );
  } catch (error) {
    console.error('[taon HTTP] Local dispatch failed', id, error);
    // A mutation is never retried after uncertain dispatch.
    return failure(504, 'Local backend did not complete the request');
  }
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (originOf(url) !== originOf(scope) || !url.pathname.startsWith(prefix))
    return;
  event.stopImmediatePropagation();
  event.respondWith(
    route(event, url).catch(error => {
      console.error('[taon HTTP] Routing failed', error);
      return failure(503, 'Local routing is unavailable');
    }),
  );
});
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event =>
  event.waitUntil(self.clients.claim()),
);

// The combined owner leaves all unrelated fetches to Angular's PWA worker.
if (new URL(self.location.href).searchParams.get('pwa') === '1') {
  importScripts(new URL('ngsw-worker.js', scope).href);
}
