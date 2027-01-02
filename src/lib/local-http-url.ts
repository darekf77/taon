export const localApiNamespace = '__taon/api/';
let electronPublicBase: string | undefined;

/** Configure in Electron main before initializing application contexts. */
export function configureElectronLocalHttpPublicBase(publicBase: string): void {
  const base = new URL(publicBase);
  localHttpOrigin(base);
  if (base.search || base.hash) throw new Error('[taon HTTP] Invalid Electron public application base.');
  electronPublicBase = base.href;
}

export function localHttpOrigin(url: URL): string {
  if (url.protocol === 'taon:' && url.host === 'localhost' && !url.username && !url.password) return 'taon://localhost';
  if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin;
  throw new Error('[taon HTTP] Unsupported local application origin.');
}

export function localHttpPublicBase(context: {
  config: { localHttpPublicBase?: string };
  frontendHostUri: URL;
}): string {
  const configured = context.config.localHttpPublicBase;
  const base = new URL(configured || (typeof document !== 'undefined' ? document.baseURI : electronPublicBase || context.frontendHostUri.href));
  base.pathname = base.pathname.replace(/\/?$/, '/');
  if (base.search || base.hash) {
    throw new Error('[taon HTTP] Configure a trusted public application base without query or fragment.');
  }
  localHttpOrigin(base);
  return base.href;
}

export function localApiPrefix(publicBase: string, context: string): string {
  const base = new URL(publicBase);
  if (!context || base.search || base.hash) {
    throw new Error('[taon HTTP] A public application base and context are required.');
  }
  return `${localHttpOrigin(base)}${base.pathname.replace(/\/?$/, '/')}${localApiNamespace}${encodeURIComponent(context)}/`;
}

export function toLocalApiUrl(
  publicBase: string,
  context: string,
  backendBase: string,
  expressPath: string,
): string {
  const backend = new URL(backendBase);
  const root = `${backend.pathname.replace(/\/$/, '')}/api/${context}`;
  const route = expressPath.startsWith(`${root}/`)
    ? expressPath.slice(root.length + 1)
    : `_custom/${expressPath.replace(/^\//, '')}`;
  return `${localApiPrefix(publicBase, context)}${route}`;
}

export function fromLocalApiUrl(
  publicBase: string,
  context: string,
  backendBase: string,
  localUrl: string,
): string {
  const prefix = localApiPrefix(publicBase, context);
  if (!localUrl.startsWith(prefix)) throw new Error('[taon HTTP] Route does not belong to this context.');
  const suffix = localUrl.slice(prefix.length);
  const backend = new URL(backendBase);
  const route = suffix.startsWith('_custom/')
    ? `/${suffix.slice('_custom/'.length)}`
    : `${backend.pathname.replace(/\/$/, '')}/api/${context}/${suffix}`;
  return `${backend.origin}${route}`;
}
