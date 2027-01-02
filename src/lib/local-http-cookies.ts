import { IndexedDbKv } from './base-classes/browser-kv-storage';
import { FetchExpressAdapterOptions, FetchExpressHandler } from './express-fetch-adapter';

interface LocalCookie {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: 'strict' | 'lax' | 'none';
  expiresAt: number | null;
  createdAt: number;
}

function validCookie(value: unknown): value is LocalCookie {
  return typeof value === 'object' && value !== null &&
    'name' in value && typeof value.name === 'string' &&
    'value' in value && typeof value.value === 'string' &&
    'domain' in value && typeof value.domain === 'string' &&
    'hostOnly' in value && typeof value.hostOnly === 'boolean' &&
    'path' in value && typeof value.path === 'string' &&
    'secure' in value && typeof value.secure === 'boolean' &&
    'httpOnly' in value && typeof value.httpOnly === 'boolean' &&
    'sameSite' in value && ['strict', 'lax', 'none'].includes(String(value.sameSite)) &&
    'expiresAt' in value && (value.expiresAt === null || (typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt))) &&
    'createdAt' in value && typeof value.createdAt === 'number';
}

function validateCookies(value: unknown): asserts value is Record<string, LocalCookie> {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !Object.values(value).every(validCookie)) {
    throw new Error('[taon HTTP] Corrupt local cookie storage.');
  }
}

function pathMatches(path: string, cookiePath: string): boolean {
  return path === cookiePath || (path.startsWith(cookiePath) && (cookiePath.endsWith('/') || path[cookiePath.length] === '/'));
}

export function parseLocalCookie(header: string, url: URL, secureOrigin: boolean): LocalCookie | undefined {
  const [first, ...attributes] = header.split(';');
  const separator = first.indexOf('=');
  if (separator <= 0) throw new Error('[taon HTTP] Invalid Set-Cookie value.');
  const cookie: LocalCookie = {
    name: first.slice(0, separator).trim(),
    value: first.slice(separator + 1).trim(),
    domain: url.hostname.toLowerCase(),
    hostOnly: true,
    path: url.pathname.slice(0, url.pathname.lastIndexOf('/')) || '/',
    secure: false,
    httpOnly: false,
    sameSite: 'lax',
    expiresAt: null,
    createdAt: Date.now(),
  };
  let maxAge: number | undefined;
  for (const attribute of attributes) {
    const index = attribute.indexOf('=');
    const name = (index < 0 ? attribute : attribute.slice(0, index)).trim().toLowerCase();
    const value = index < 0 ? '' : attribute.slice(index + 1).trim();
    switch (name) {
      case 'domain':
        cookie.domain = value.toLowerCase().replace(/^\./, '');
        cookie.hostOnly = false;
        if (!cookie.domain.includes('.') && cookie.domain !== url.hostname) return;
        if (url.hostname !== cookie.domain && !url.hostname.endsWith(`.${cookie.domain}`)) return;
        break;
      case 'path': if (value.startsWith('/')) cookie.path = value; break;
      case 'secure': cookie.secure = true; break;
      case 'httponly': cookie.httpOnly = true; break;
      case 'samesite':
        if (['strict', 'lax', 'none'].includes(value.toLowerCase())) cookie.sameSite = value.toLowerCase() as LocalCookie['sameSite'];
        break;
      case 'max-age':
        if (/^-?\d+$/.test(value)) maxAge = Number(value);
        break;
      case 'expires': {
        const expiry = Date.parse(value);
        if (Number.isFinite(expiry)) cookie.expiresAt = expiry;
        break;
      }
    }
  }
  if ((cookie.secure && !secureOrigin) || (cookie.sameSite === 'none' && !cookie.secure)) return;
  if (maxAge !== undefined) cookie.expiresAt = Date.now() + maxAge * 1000;
  return cookie;
}

export class PageLocalCookieJar {
  private readonly persistent: IndexedDbKv;
  private readonly sessionKey: string;

  constructor(private readonly namespace: string, private readonly secureOrigin: boolean) {
    this.sessionKey = `${namespace}:session-cookies:v1`;
    this.persistent = new IndexedDbKv(`${namespace}:persistent-cookies:v1`);
  }

  private sessionCookies(): Record<string, LocalCookie> {
    const cookies: unknown = JSON.parse(sessionStorage.getItem(this.sessionKey) || '{}');
    validateCookies(cookies);
    return cookies;
  }

  private async cookies(): Promise<Record<string, LocalCookie>> {
    const persistent: unknown = await this.persistent.run({ type: 'all' });
    validateCookies(persistent);
    return { ...persistent, ...this.sessionCookies() };
  }

  private async id(cookie: Pick<LocalCookie, 'name' | 'domain' | 'path'>): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([cookie.domain, cookie.path, cookie.name])));
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async setCookie(header: string, request: Request): Promise<void> {
    if (request.credentials === 'omit') return;
    const cookie = parseLocalCookie(header, new URL(request.url), this.secureOrigin);
    if (!cookie) return;
    const id = await this.id(cookie);
    if (cookie.expiresAt !== null && cookie.expiresAt > Date.now()) {
      await this.persistent.run({ type: 'set', key: id, value: cookie, ttlSeconds: (cookie.expiresAt - Date.now()) / 1000 });
    } else {
      await this.persistent.run({ type: 'delete', key: id });
    }
    const session = this.sessionCookies();
    delete session[id];
    if (cookie.expiresAt === null) session[id] = cookie;
    sessionStorage.setItem(this.sessionKey, JSON.stringify(session));
  }

  async getCookieHeader(request: Request): Promise<string> {
    if (request.credentials === 'omit') return '';
    const url = new URL(request.url);
    const cookies = await this.cookies();
    const matching: LocalCookie[] = [];
    const crossSite = request.headers.get('sec-fetch-site') === 'cross-site';
    for (const cookie of Object.values(cookies)) {
      if (cookie.expiresAt !== null && cookie.expiresAt <= Date.now()) {
        continue;
      }
      if (
        (cookie.hostOnly ? url.hostname !== cookie.domain : url.hostname !== cookie.domain && !url.hostname.endsWith(`.${cookie.domain}`)) ||
        !pathMatches(url.pathname, cookie.path) ||
        (cookie.secure && !this.secureOrigin) ||
        (crossSite && (cookie.sameSite === 'strict' || (cookie.sameSite === 'lax' && !(request.method === 'GET' && request.headers.get('sec-fetch-mode') === 'navigate'))))
      ) continue;
      matching.push(cookie);
    }
    return matching.sort((a, b) => b.path.length - a.path.length || a.createdAt - b.createdAt).map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  }

  readonly adapterOptions: FetchExpressAdapterOptions = {
    cookieHeader: request => this.getCookieHeader(request),
    onSetCookies: async (cookies, request) => {
      for (const cookie of cookies) await this.setCookie(cookie, request);
    },
  };

  wrap(dispatch: FetchExpressHandler): FetchExpressHandler {
    return async request => {
      const headers = new Headers(request.headers);
      headers.delete('cookie');
      return dispatch(new Request(request, { headers }));
    };
  }

  async dispose(): Promise<void> {
    await this.persistent.dispose();
  }
}
