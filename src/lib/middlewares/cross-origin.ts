import { CoreModels } from 'tnp-core/src';

import { expostHeadersCross } from '../symbols';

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

const defaultAllowedHeaders = [
  'Content-Type',
  'Authorization',
  'X-Requested-With',
].join(', ');

const allowedMethodsString = [
  ...new Set([
    ...CoreModels.HttpMethodArr.filter(f => f !== 'jsonp').map(c =>
      c.toUpperCase(),
    ),
    'HEAD',
    'OPTIONS',
  ]),
].join(', ');

const exposedHeaders = expostHeadersCross.join(', ');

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
