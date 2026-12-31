import type { Application } from 'express';
import { CoreModels, UtilsHttp } from 'tnp-core/src';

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

export function createFakeExpressApp(fakeServerOpt?: {
  debugRoutes?: boolean;
}): Application {
  fakeServerOpt = fakeServerOpt || {};
  const middlewares: MiddlewareEntry[] = [];
  const routes: RouteEntry[] = [];

  const app: any = async (req: any, res: any) => {
    const route = routes.find(route => {
      return (
        route.method === req.method.toUpperCase() && route.regex.test(req.path)
      );
    });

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
    if (typeof pathOrHandler === 'function') {
      fakeServerOpt.debugRoutes &&
        console.log(`[fake-express] use(*) x${1 + handlers.length}`);

      middlewares.push({
        handler: pathOrHandler,
      });

      for (const handler of handlers) {
        middlewares.push({
          handler,
        });
      }

      return app;
    }

    fakeServerOpt.debugRoutes &&
      console.log(
        `[fake-express] use(${normalizePath(pathOrHandler)}) x${handlers.length}`,
      );

    for (const handler of handlers) {
      middlewares.push({
        path: normalizePath(pathOrHandler),
        handler,
      });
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

async function runHandlers(
  handlers: Handler[],
  req: any,
  res: any,
): Promise<void> {
  let currentIndex = -1;

  const dispatch = async (index: number): Promise<void> => {
    if (index <= currentIndex) {
      throw new Error('next() called multiple times');
    }

    currentIndex = index;

    const handler = handlers[index];

    if (!handler) {
      return;
    }

    let nextCalled = false;

    const next: NextFunction = async () => {
      if (nextCalled) {
        throw new Error('next() called multiple times');
      }

      nextCalled = true;
      await dispatch(index + 1);
    };

    await handler(req, res, next);
  };

  await dispatch(0);
}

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

function normalizePath(path: string): string {
  if (!path || path === '/') {
    return '/';
  }

  return path.endsWith('/') ? path.slice(0, -1) : path;
}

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

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type FetchExpressHandler = (request: Request) => Promise<Response>;

export function createFetchExpressAdapter(
  app: Application,
): FetchExpressHandler {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const contentType = (request.headers.get('content-type') || '').split(
      ';',
    )[0];
    let body: any;
    let rawBody: Uint8Array | undefined;

    if (
      UtilsHttp.HttpMethodsWithBodySupport.includes(
        method.toLowerCase() as UtilsHttp.Method,
      )
    ) {
      try {
        const clone = request.clone();
        if (contentType === 'application/json') {
          const text = await clone.text();
          body = text ? JSON.parse(text) : {};
        } else if (contentType === 'multipart/form-data') {
          const formData = await clone.formData();
          body = {};
          formData.forEach((value, name) => {
            body[name] = value;
          });
          rawBody = new Uint8Array(await request.clone().arrayBuffer());
        } else if (contentType === 'application/x-www-form-urlencoded') {
          const form = await clone.formData();
          body = {};
          form.forEach((value, name) => {
            body[name] = value;
          });
        } else if (contentType === 'application/octet-stream') {
          rawBody = new Uint8Array(await clone.arrayBuffer());
          body = rawBody;
        } else {
          const text = await clone.text();
          body = text || undefined;
        }
      } catch (error: any) {
        return new Response(
          JSON.stringify({
            error: 'Bad Request',
            message: error?.message || 'Invalid request body',
          }),
          {
            status: 400,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
    }

    const headers: Record<string, string> = {};
    request.headers.forEach((value, name) => {
      headers[name] = value;
    });

    const req: any = {
      method,
      url: url.pathname + url.search,
      originalUrl: url.pathname + url.search,
      path: url.pathname,
      protocol: url.protocol.replace(':', ''),
      hostname: url.hostname,
      host: url.host,
      secure: url.protocol === 'https:',
      headers,
      query: Object.fromEntries(url.searchParams.entries()),
      body,
      rawBody,
      cookies: parseFetchCookies(request),
      params: {},
      get(name: string) {
        return request.headers.get(name) ?? undefined;
      },
      header(name: string) {
        return request.headers.get(name) ?? undefined;
      },
      is(type: string) {
        return contentType.includes(type);
      },
      ip: request.headers.get('x-forwarded-for') || undefined,
      ips: (() => {
        const value = request.headers.get('x-forwarded-for') || '';
        return value
          .split(',')
          .map(item => item.trim())
          .filter(Boolean);
      })(),
      raw: request,
    };

    let status = 200;
    let bodyToSend: any = null;
    let ended = false;
    const responseHeaders = new Headers();

    const res: any = {
      locals: {},
      status(code: number) {
        status = code;
        return res;
      },
      sendStatus(code: number) {
        status = code;
        bodyToSend = String(code);
        responseHeaders.set('content-type', 'text/plain; charset=utf-8');
        ended = true;
        return res;
      },
      setHeader(name: string, value: any) {
        responseHeaders.set(name, String(value));
        return res;
      },
      getHeader(name: string) {
        return responseHeaders.get(name);
      },
      removeHeader(name: string) {
        responseHeaders.delete(name);
        return res;
      },
      set(nameOrHeaders: string | Record<string, any>, value?: any) {
        if (typeof nameOrHeaders === 'object') {
          Object.entries(nameOrHeaders).forEach(([name, headerValue]) => {
            responseHeaders.set(name, String(headerValue));
          });
        } else {
          responseHeaders.set(nameOrHeaders, String(value));
        }
        return res;
      },
      header(nameOrHeaders: string | Record<string, any>, value?: any) {
        return res.set(nameOrHeaders, value);
      },
      get(name: string) {
        return responseHeaders.get(name);
      },
      type(type: string) {
        responseHeaders.set(
          'content-type',
          type.includes('/') ? type : `text/${type}`,
        );
        return res;
      },
      json(value: any) {
        bodyToSend = JSON.stringify(value);
        responseHeaders.set('content-type', 'application/json; charset=utf-8');
        ended = true;
        return res;
      },
      send(value: any) {
        if (value === undefined || value === null) {
          bodyToSend = null;
        } else if (typeof value === 'string') {
          bodyToSend = value;
          if (!responseHeaders.has('content-type')) {
            responseHeaders.set('content-type', 'text/html; charset=utf-8');
          }
        } else if (
          value instanceof ArrayBuffer ||
          ArrayBuffer.isView(value) ||
          value instanceof Blob
        ) {
          bodyToSend = value;
        } else {
          bodyToSend = JSON.stringify(value);
          if (!responseHeaders.has('content-type')) {
            responseHeaders.set(
              'content-type',
              'application/json; charset=utf-8',
            );
          }
        }
        ended = true;
        return res;
      },
      end(value?: any) {
        if (value !== undefined) {
          bodyToSend = value;
        }
        ended = true;
        return res;
      },
      redirect(statusOrUrl: number | string, maybeUrl?: string) {
        if (typeof statusOrUrl === 'number') {
          status = statusOrUrl;
          responseHeaders.set('Location', maybeUrl || '');
        } else {
          status = 302;
          responseHeaders.set('Location', statusOrUrl);
        }
        ended = true;
        return res;
      },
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
        if (options.path) cookie += `; Path=${options.path}`;
        if (options.domain) cookie += `; Domain=${options.domain}`;
        if (options.secure) cookie += '; Secure';
        if (options.httpOnly) cookie += '; HttpOnly';
        if (options.sameSite) cookie += `; SameSite=${options.sameSite}`;
        responseHeaders.append('Set-Cookie', cookie);
        return res;
      },
      clearCookie(name: string, options: any = {}) {
        return res.cookie(name, '', {
          ...options,
          expires: new Date(0),
        });
      },
      get headersSent() {
        return ended;
      },
    };

    try {
      await (app as any)(req, res);
    } catch (error: any) {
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

    if (
      method === 'HEAD' ||
      status === 204 ||
      status === 205 ||
      status === 304
    ) {
      bodyToSend = null;
    }

    return new Response(bodyToSend, {
      status,
      statusText: '',
      headers: responseHeaders,
    });
  };
}

function parseFetchCookies(request: Request): Record<string, string> {
  const cookieHeader = request.headers.get('cookie') || '';
  return Object.fromEntries(
    cookieHeader
      .split(';')
      .filter(Boolean)
      .map(cookie => {
        const [key, ...rest] = cookie.trim().split('=');
        let value = rest.join('=');
        try {
          value = decodeURIComponent(value);
        } catch {}
        return [key, value];
      }),
  );
}
