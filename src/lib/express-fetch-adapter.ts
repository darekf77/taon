//#region imports
import type { Application } from 'express';
import { CoreModels, GlobalStorage, UtilsHttp } from 'tnp-core/src';

import { TAON_LOCAL_DEV_STRING } from './constants';
import {
  INIT_TIMEOUT_MS,
  TaonInitializationDbNotInitedRetryError,
  TaonInitializationFailedError,
  TaonInitializationTimeoutError,
} from './helpers/taon-intialize-errors';
import { getStatusText } from './http-status';
import { expostHeadersCross } from './symbols';
//#endregion

//#region constants
const defaultAllowedHeaders = [
  'Content-Type',
  'Authorization',
  'X-Requested-With',
].join(', ');

const allowedMethodsString = [
  ...new Set([
    ...UtilsHttp.HttpMethodArr.filter(f => f !== 'jsonp').map(c =>
      c.toUpperCase(),
    ),
  ]),
].join(', ');

const exposedHeaders = expostHeadersCross.join(', ');
//#endregion

//#region models
type CorsRequest =
  | {
      // Cloudflare Workers / Fetch API
      headers: {
        get(name: string): string | null;
      };
    }
  | {
      // Node.js Express
      get(name: string): string | undefined;
    };

export interface CorsOptions {
  frontendHost?: string;
  allowLocalhost?: boolean;
  additionalOrigins?: string[];
}

type NextFunction = () => Promise<void>;

type Handler = (req: any, res: any, next?: NextFunction) => any | Promise<any>;

interface MiddlewareEntry {
  path?: string;
  handler: Handler;
}

interface RouteEntry {
  method: string;
  path: string;
  keys: string[];
  regex: RegExp;
  handlers: Handler[];
}

export type FetchExpressHandler = (request: Request) => Promise<Response>;

export interface FetchExpressAdapterOptions {
  onSetCookies?: (
    cookies: readonly string[],
    request: Request,
  ) => void | Promise<void>;
  cookieHeader?: (request: Request) => string | Promise<string>;
}

interface RequestPayload {
  body?: any;
  rawBody?: Uint8Array;
}

type WorkerInitializer = (
  overrideHost: string,
  req?: any,
  res?: any,
  env?: any,
) => Promise<void>;
//#endregion

//#region helpers

function collectionToObject<T>(collection: {
  forEach(callback: (value: T, key: string) => void): void;
}): Record<string, T>;
function collectionToObject<T>(
  collection: {
    forEach(callback: (value: T, key: string) => void): void;
  },
  multiple: true,
): Record<string, T | T[]>;
function collectionToObject<T>(
  collection: {
    forEach(callback: (value: T, key: string) => void): void;
  },
  multiple = false,
): Record<string, T | T[]> {
  const result: Record<string, T | T[]> = Object.create(null);

  collection.forEach((value, key) => {
    if (multiple && Object.prototype.hasOwnProperty.call(result, key)) {
      const previous = result[key];
      result[key] = Array.isArray(previous)
        ? [...previous, value]
        : [previous, value];
    } else {
      result[key] = value;
    }
  });

  return result;
}

//#region helpers middleware / cross origin

export function corsHeaders(
  request: CorsRequest,
  options: CorsOptions = {},
): Record<string, string> {
  const getHeader = (name: string): string | undefined => {
    if ('get' in request) {
      return request.get(name);
    }

    return request.headers.get(name) ?? undefined;
  };

  const origin = getHeader('origin');

  const responseHeaders: Record<string, string> = {
    Vary: 'Origin',
  };

  if (!origin || origin === 'null') {
    return responseHeaders;
  }

  let originUrl: URL;

  try {
    originUrl = new URL(origin);
  } catch {
    return responseHeaders;
  }

  const isLocalhost =
    ['http:', 'https:'].includes(originUrl.protocol) &&
    originUrl.origin === origin &&
    ['localhost', '127.0.0.1', '[::1]'].includes(originUrl.hostname);

  const allowedOrigins = [
    options.frontendHost,
    ...(options.additionalOrigins ?? []),
    'capacitor://localhost',
  ].filter((value): value is string => !!value);

  const isAllowedOrigin =
    (options.allowLocalhost === true && isLocalhost) ||
    allowedOrigins.some(allowed => {
      return allowed.replace(/\/+$/, '') === origin;
    });

  // console.log('options.allowLocalhost', options.allowLocalhost);
  // console.log('isAllowedOrigin:', isAllowedOrigin);
  // console.log('origin:', origin);
  // console.log('allowedOrigins:', allowedOrigins);

  if (!isAllowedOrigin) {
    return responseHeaders;
  }

  /**
   * During a CORS preflight the browser tells us which headers
   * it wants to send, for example:
   *
   * Access-Control-Request-Headers:
   *   content-type, mhbodyparamsemail
   *
   * Reflect them back instead of maintaining a list of every
   * possible Taon request header.
   */

  const requestedHeaders = getHeader('access-control-request-headers');

  return {
    // Exact localhost origin, including its port:
    // http://localhost:4200
    // http://localhost:4209
    // etc.
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': allowedMethodsString,
    'Access-Control-Allow-Headers': requestedHeaders || defaultAllowedHeaders,
    'Access-Control-Expose-Headers': exposedHeaders,
    Vary: 'Origin, Access-Control-Request-Headers',
  };
}
//#endregion

//#region helpers middleware / parse cookies
export function parseCookies(
  cloudflareRequest: Request,
  cookieOverride?: string,
): Record<string, string> {
  const cookieHeader =
    cookieOverride ?? cloudflareRequest.headers.get('cookie') ?? '';

  return Object.fromEntries(
    cookieHeader
      .split(';')
      .filter(Boolean)
      .map(c => {
        const [k, ...v] = c.trim().split('=');

        let value = v.join('=');

        try {
          value = decodeURIComponent(value);
        } catch {}

        return [k, value];
      }),
  );
}
//#endregion

//#region helpers middleware / parse body
export async function parseBody(
  request: Pick<Request, 'method' | 'headers' | 'formData' | 'text'>,
) {
  if (
    UtilsHttp.HttpMethodsWithoutBodySupport.includes(
      request.method?.toLowerCase() as UtilsHttp.Method,
    )
  ) {
    return undefined;
  }

  const contentType = (request.headers.get('content-type') || '').toLowerCase();

  if (contentType.split(';')[0].trim() === 'application/octet-stream') {
    return undefined;
  }

  if (
    contentType.includes('multipart/form-data') ||
    contentType.includes('application/x-www-form-urlencoded')
  ) {
    const form = await request.formData();
    return collectionToObject(form, true);
  }

  if (contentType.includes('application/json')) {
    const text = await request.text();

    if (!text.trim()) {
      return {};
    }

    try {
      return JSON.parse(text);
    } catch {
      // Express/body-parser would normally reject malformed JSON.
      throw new SyntaxError('Invalid JSON body');
    }
  }

  const text = await request.text();

  return text || undefined;
}
//#endregion

//#region helpers / run handlers
async function runHandlers(
  handlers: Handler[],
  req: any,
  res: any,
): Promise<void> {
  const dispatch = async (index: number): Promise<void> => {
    const handler = handlers[index];
    if (!handler) return;

    let downstream: Promise<void> | undefined;
    let nextCalled = false;

    const next: NextFunction = () => {
      if (nextCalled) {
        throw new Error('next() called multiple times');
      }
      nextCalled = true;
      downstream = dispatch(index + 1);

      // Middleware may call next() without returning it, then await other work.
      // Observe rejection immediately and propagate it when the handler settles.
      void downstream.catch(() => {});
      return downstream;
    };

    await handler(req, res, next);
    if (downstream) await downstream;
  };

  await dispatch(0);
}
//#endregion

//#region helpers / matches middleware path
function matchesMiddlewarePath(
  requestPath: string,
  middlewarePath: string,
): boolean {
  if (middlewarePath === '/') {
    return true;
  }

  return (
    requestPath === middlewarePath ||
    requestPath.startsWith(`${middlewarePath}/`)
  );
}
//#endregion

//#region helpers / normalize path
function normalizePath(path: string): string {
  if (!path || path === '/') {
    return '/';
  }

  return path.endsWith('/') ? path.slice(0, -1) : path;
}
//#endregion

//#region helpers / compile path
function compilePath(path: string) {
  const keys: string[] = [];

  const pattern = path
    .split('/')
    .map(segment => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }

      return escapeRegex(segment);
    })
    .join('/');

  return {
    regex: new RegExp(`^${pattern}/?$`),
    keys,
  };
}
//#endregion

//#region helpers / escape regex
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
//#endregion

//#region helpers / wait for initialization
async function waitForInitialization(promise: Promise<void>): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new TaonInitializationTimeoutError());
        }, INIT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}
//#endregion

//#region helpers / is readable stream
function isReadableStream(value: any): value is ReadableStream<Uint8Array> {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.getReader === 'function'
  );
}
//#endregion

async function readFetchPayload(request: Request): Promise<RequestPayload> {
  const method = request.method.toLowerCase() as UtilsHttp.Method;
  if (!UtilsHttp.HttpMethodsWithBodySupport.includes(method)) return {};

  const type = (request.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const clone = request.clone();
  switch (type) {
    case 'application/json': {
      const text = await clone.text();
      return { body: text ? JSON.parse(text) : {} };
    }
    case 'multipart/form-data':
    case 'application/x-www-form-urlencoded': {
      const body = collectionToObject(await clone.formData(), true);
      if (type !== 'multipart/form-data') return { body };
      return {
        body,
        rawBody: new Uint8Array(await request.clone().arrayBuffer()),
      };
    }
    case 'application/octet-stream': {
      const rawBody = new Uint8Array(await clone.arrayBuffer());
      return { body: rawBody, rawBody };
    }
    default: {
      const rawBody = new Uint8Array(await clone.arrayBuffer());
      return {
        body:
          !type || type.startsWith('text/')
            ? new TextDecoder().decode(rawBody) || undefined
            : rawBody,
        rawBody,
      };
    }
  }
}

async function readWorkerPayload(request: Request): Promise<RequestPayload> {
  const type = request.headers.get('content-type') || '';
  // Leave the original stream available for large uploads.
  if (type.split(';')[0].trim().toLowerCase() === 'application/octet-stream') {
    return {};
  }
  const body = await parseBody(request.clone());
  const rawBody = new Uint8Array(await request.clone().arrayBuffer());
  return { body, rawBody };
}

function createExpressRequest(
  raw: Request,
  url: URL,
  { body, rawBody }: RequestPayload,
  worker: boolean,
  cookieHeader?: string,
) {
  const get = (name: string) =>
    name.toLowerCase() === 'cookie' && cookieHeader !== undefined
      ? cookieHeader
      : (raw.headers.get(name) ?? undefined);
  const forwarded = get('x-forwarded-for') || '';
  const contentType = get('content-type') || '';
  const originalUrl = url.pathname + url.search;
  const method = worker ? raw.method : raw.method.toUpperCase();

  return {
    method:
      worker && body?._method ? String(body._method).toUpperCase() : method,
    originalUrl,
    url: originalUrl,
    path: url.pathname,
    protocol: url.protocol.replace(':', ''),
    hostname: url.hostname,
    host: url.host,
    secure: url.protocol === 'https:',
    headers: {
      ...collectionToObject(raw.headers),
      ...(cookieHeader !== undefined ? { cookie: cookieHeader } : {}),
    },
    query: collectionToObject(url.searchParams, true),
    params: {},
    cookies: parseCookies(raw, cookieHeader),
    get,
    header: get,
    accepts: (type: string) => (get('accept') || '').includes(type),
    is: (type: string) =>
      (worker ? contentType : contentType.split(';')[0]).includes(type),
    xhr: get('x-requested-with')?.toLowerCase() === 'xmlhttprequest',
    ip: (worker && get('cf-connecting-ip')) || forwarded || undefined,
    ips: forwarded
      .split(',')
      .map(item => item.trim())
      .filter(Boolean),
    body,
    rawBody,
    raw,
  };
}
//#endregion

//#region fake express app
export function createFakeExpressApp(fakeServerOpt?: {
  debugRoutes?: boolean;
}): Application {
  fakeServerOpt = fakeServerOpt || {};
  const middlewares: MiddlewareEntry[] = [];
  const routes: RouteEntry[] = [];

  const app: any = async (req: any, res: any) => {
    const route =
      routes.find(route => {
        return (
          route.method === req.method.toUpperCase() &&
          route.regex.test(req.path)
        );
      }) ||
      (req.method === 'HEAD'
        ? routes.find(
            route => route.method === 'GET' && route.regex.test(req.path),
          )
        : undefined);

    const handlers: Handler[] = [];

    for (const middleware of middlewares) {
      if (
        !middleware.path ||
        matchesMiddlewarePath(req.path, middleware.path)
      ) {
        handlers.push(middleware.handler);
      }
    }

    if (route) {
      const match = req.path.match(route.regex);

      req.params = {};

      if (match) {
        route.keys.forEach((key, index) => {
          req.params[key] = decodeURIComponent(match[index + 1]);
        });
      }

      handlers.push(...route.handlers);
    } else {
      handlers.push((_req, response) => {
        response.status(404).json({
          error: 'Not Found',
        });
      });
    }

    await runHandlers(handlers, req, res);
  };

  app.use = (pathOrHandler: string | Handler, ...handlers: Handler[]) => {
    const path =
      typeof pathOrHandler === 'string'
        ? normalizePath(pathOrHandler)
        : undefined;
    if (typeof pathOrHandler === 'function') handlers.unshift(pathOrHandler);

    if (fakeServerOpt.debugRoutes) {
      console.log(`[fake-express] use(${path ?? '*'}) x${handlers.length}`);
    }

    for (const handler of handlers) {
      middlewares.push(path === undefined ? { handler } : { path, handler });
    }
    return app;
  };

  const methods = CoreModels.HttpMethodArr.filter(
    method => method !== 'jsonp',
  ).map(method => method.toUpperCase());

  for (const method of methods) {
    app[method.toLowerCase()] = (path: string, ...handlers: Handler[]) => {
      if (handlers.length === 0) {
        throw new Error(
          `At least one handler is required for ${method} ${path}`,
        );
      }

      const { regex, keys } = compilePath(path);

      if (fakeServerOpt.debugRoutes) {
        console.log(
          `[fake-express] ${method.padEnd(7)} ${path} (${handlers.length} handler${handlers.length === 1 ? '' : 's'})`,
        );
      }

      routes.push({
        method,
        path,
        regex,
        keys,
        handlers,
      });

      return app;
    };
  }

  return app;
}
//#endregion

//#region fake express response
class FakeExpressResponse {
  locals: Record<string, any> = {};

  private statusCode = 200;

  private body: any;

  private ended = false;

  private readonly worker: boolean;

  private readonly headers: Headers;
  private setCookies: string[] = [];

  private finish!: () => void;

  readonly finished = new Promise<void>(resolve => {
    this.finish = resolve;
  });

  constructor(headers?: Record<string, string>) {
    this.worker = headers !== undefined;
    this.headers = new Headers(headers);
    this.body = this.worker ? '' : null;
  }

  get headersSent() {
    return this.ended;
  }

  //#region methods / status
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  //#endregion

  //#region methods / send status
  sendStatus(code: number) {
    return this.status(code)
      .setHeader('content-type', 'text/plain; charset=utf-8')
      .end(this.worker ? getStatusText(code) : String(code));
  }
  //#endregion

  //#region headers
  setHeader(name: string, value: any) {
    if (name.toLowerCase() === 'set-cookie') {
      this.setCookies = Array.isArray(value)
        ? value.map(String)
        : [String(value)];
    }
    this.headers.set(name, String(value));
    return this;
  }

  //#region methods / get header
  getHeader(name: string) {
    return this.headers.get(name);
  }
  //#endregion

  //#region methods / remove header
  removeHeader(name: string) {
    this.headers.delete(name);
    return this;
  }
  //#endregion

  //#region methods / set
  set(key: string | Record<string, any>, value?: any) {
    if (typeof key === 'string') return this.setHeader(key, value);
    for (const [name, val] of Object.entries(key)) this.setHeader(name, val);
    return this;
  }
  //#endregion

  //#region methods / header
  header(key: string | Record<string, any>, value?: any) {
    return this.set(key, value);
  }
  //#endregion

  //#region methods / get
  get(name: string) {
    return this.getHeader(name);
  }
  //#endregion

  //#region methods / append
  append(name: string, value: string) {
    if (name.toLowerCase() === 'set-cookie') this.setCookies.push(value);
    this.headers.append(name, value);
    return this;
  }
  //#endregion

  //#region methods / type
  type(type: string) {
    const mime = this.worker
      ? UtilsHttp.mimeType(type)
      : type.includes('/')
        ? type
        : `text/${type}`;
    return this.setHeader('content-type', mime);
  }
  //#endregion

  //#region methods / location
  location(url: string) {
    return this.setHeader('Location', url);
  }
  //#endregion

  //#region methods / redirect
  redirect(statusOrUrl: number | string, url?: string) {
    return typeof statusOrUrl === 'number'
      ? this.status(statusOrUrl)
          .location(url || '')
          .end()
      : this.status(302).location(statusOrUrl).end();
  }
  //#endregion
  //#endregion

  //#region cookies
  cookie(name: string, value: string, options: any = {}) {
    let cookie = `${name}=${encodeURIComponent(value)}`;
    if (options.maxAge !== undefined) {
      cookie += `; Max-Age=${Math.floor(options.maxAge / 1000)}`;
    }
    if (options.expires) {
      const expires =
        options.expires instanceof Date
          ? options.expires
          : new Date(options.expires);
      cookie += `; Expires=${expires.toUTCString()}`;
    }
    const { domain, path, secure, httpOnly, sameSite } = options;
    if (!this.worker && path) cookie += `; Path=${path}`;
    if (domain) cookie += `; Domain=${domain}`;
    if (this.worker) cookie += `; Path=${path === undefined ? '/' : path}`;
    if (secure) cookie += '; Secure';
    if (httpOnly) cookie += '; HttpOnly';
    if (sameSite) {
      const policy = this.worker && sameSite === true ? 'Strict' : sameSite;
      cookie += `; SameSite=${policy}`;
    }
    return this.append('Set-Cookie', cookie);
  }

  //#region methods / clear cookie
  clearCookie(name: string, options: any = {}) {
    return this.cookie(name, '', {
      ...options,
      ...(this.worker && { maxAge: 0, path: options.path || '/' }),
      expires: new Date(0),
    });
  }
  //#endregion
  //#endregion

  //#region json
  json(value: any) {
    this.setHeader('content-type', 'application/json; charset=utf-8');
    this.body = JSON.stringify(value);
    return this.end();
  }
  //#endregion

  //#region methods / jsonp
  jsonp(value: any) {
    return this.json(value);
  }
  //#endregion

  //#region methods / send
  send(value: any) {
    if (value == null) return this.end(this.worker ? '' : null);
    let type: string;
    if (isReadableStream(value)) {
      type = 'application/octet-stream';
    } else if (typeof value === 'string') {
      type = 'text/html; charset=utf-8';
    } else if (
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value) ||
      value instanceof Blob
    ) {
      return this.end(value);
    } else {
      value = JSON.stringify(value);
      type = 'application/json; charset=utf-8';
    }
    if (!this.headers.has('content-type')) this.setHeader('content-type', type);
    return this.end(value);
  }
  //#endregion

  //#region methods / end
  end(value?: any) {
    if (value !== undefined) this.body = value;
    if (!this.ended) {
      this.ended = true;
      this.finish();
    }
    return this;
  }
  //#endregion

  //#region methods / to response
  toResponse(method: string) {
    const empty =
      method === 'HEAD' || [204, 205, 304].includes(this.statusCode);
    return new Response(empty ? null : this.body, {
      status: this.statusCode,
      headers: this.headers,
    });
  }

  takeCookies(): readonly string[] {
    const values = this.setCookies.slice();
    this.headers.delete('set-cookie');
    this.headers.delete('set-cookie2');
    return values;
  }
  //#endregion
}
//#endregion

//#region fetch and worker adapters
async function dispatchRequest(
  app: Application,
  request: Request,
  payload: Promise<RequestPayload>,
  worker?: {
    headers: Record<string, string>;
    initialize: WorkerInitializer;
    env: any;
    onError: (error: unknown, res: FakeExpressResponse) => void;
  },
  options?: FetchExpressAdapterOptions,
): Promise<Response> {
  let parsed: RequestPayload;
  try {
    parsed = await payload;
  } catch (error: any) {
    return new Response(
      JSON.stringify({
        error: 'Bad Request',
        message: error?.message || 'Invalid request body',
      }),
      {
        status: 400,
        headers: { ...worker?.headers, 'content-type': 'application/json' },
      },
    );
  }

  const url = new URL(request.url);
  const cookieHeader = await options?.cookieHeader?.(request);
  const req = createExpressRequest(
    request,
    url,
    parsed,
    !!worker,
    cookieHeader,
  );
  const res = new FakeExpressResponse(worker?.headers);
  try {
    if (worker) await worker.initialize(url.origin, req, res, worker.env);
    await (app as any)(req, res);
    if (worker && !res.headersSent) await res.finished;
  } catch (error: any) {
    if (!worker) {
      return new Response(
        JSON.stringify({
          error: 'Internal Server Error',
          message: error?.message || 'Unexpected error',
        }),
        {
          status: 500,
          headers: { 'content-type': 'application/json' },
        },
      );
    }
    worker.onError(error, res);
  }
  if (options?.onSetCookies)
    await options.onSetCookies(res.takeCookies(), request);
  return res.toResponse(request.method);
}

export function createFetchExpressAdapter(
  app: Application,
  options?: FetchExpressAdapterOptions,
): FetchExpressHandler {
  return request =>
    dispatchRequest(
      app,
      request,
      readFetchPayload(request),
      undefined,
      options,
    );
}

export function matchesFetchExpressRoute(
  route: string,
  pathname: string,
): boolean {
  return compilePath(route).regex.test(pathname);
}

export function createWorkerAdapter(
  fakeExpressApp: Application,
  firstRequestCallback: WorkerInitializer,
) {
  // Each adapter owns its startup state, shared across concurrent requests.
  let pending: Promise<void> | undefined;
  let completed = false;
  let failed = false;

  const initialize: WorkerInitializer = async (origin, req, res, env) => {
    if (completed) return;
    if (failed) throw new TaonInitializationFailedError();

    pending ??= Promise.resolve()
      .then(() => firstRequestCallback(origin, req, res, env))
      .then(() => {
        completed = true;
        console.log('[TAON] Initialization completed');
      })
      .catch(error => {
        if (error instanceof TaonInitializationDbNotInitedRetryError) {
          pending = undefined;
          console.log('[TAON] Database not ready. Waiting for deployment.');
        } else {
          failed = true;
          console.error('[TAON] Initialization failed:', error);
        }
        throw error;
      });

    await waitForInitialization(pending);
  };

  function onError(error: unknown, res: FakeExpressResponse) {
    console.error('BACKEND ERROR', error);
    if (
      error instanceof TaonInitializationTimeoutError ||
      error instanceof TaonInitializationFailedError ||
      error instanceof TaonInitializationDbNotInitedRetryError ||
      failed
    ) {
      res
        .status(CoreModels.TaonRetryHttpErrorStatus)
        .set(CoreModels.TaonRetryLogicHeader, '1')
        .set(CoreModels.TaonMaxRetriesLogicHeader, '20')
        .set(
          CoreModels.TaonXRetryCauseHeader,
          (error as any)?.name || '-unknow-err-',
        )
        .set(CoreModels.TaonXStatusHeader, CoreModels.TaonXStatusInitializing)
        .json({
          error: 'Service Unavailable',
          code: 'TAON_INITIALIZING',
          message: 'Taon application is initializing. Please retry.',
        });
      return;
    }

    res.status(500).json({ error: 'Internal Server Error' });
  }

  return async (request: Request, env: any): Promise<Response> => {
    const headers = corsHeaders(request, {
      allowLocalhost: !!GlobalStorage.get(TAON_LOCAL_DEV_STRING),
    });
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }
    return dispatchRequest(
      fakeExpressApp,
      request,
      readWorkerPayload(request),
      {
        headers,
        initialize,
        env,
        onError,
      },
    );
  };
}
//#endregion
