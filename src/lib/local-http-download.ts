import { localApiNamespace } from './local-http-url';

let installed = false;

function localDownloadAnchor(event: MouseEvent, publicBase: string): HTMLAnchorElement | undefined {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const anchor = event.composedPath().find(target => target instanceof HTMLAnchorElement);
  if (!(anchor instanceof HTMLAnchorElement) || !anchor.hasAttribute('download')) return;
  const base = new URL(publicBase);
  const url = new URL(anchor.href);
  const prefix = `${base.pathname.replace(/\/?$/, '/')}${localApiNamespace}`;
  return url.protocol === base.protocol && url.host === base.host && url.pathname.startsWith(prefix) ? anchor : undefined;
}

function downloadFilename(response: Response, suggested: string): string {
  const disposition = response.headers.get('content-disposition') || '';
  const encoded = /(?:^|;)\s*filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
  const plain = /(?:^|;)\s*filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(disposition);
  const filename = encoded
    ? decodeURIComponent(encoded[1].trim())
    : plain ? (plain[1] || plain[2]).replace(/\\(.)/g, '$1').trim() : suggested || 'download';
  return filename.replace(/[/\\\u0000-\u001f]/g, '_');
}

export async function downloadLocalHttpUrl(url: string, suggested = ''): Promise<void> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error(`[taon HTTP] Download failed with HTTP ${response.status}: ${await response.text()}`);
  const filename = downloadFilename(response, suggested);
  const blobUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // The browser consumes the Blob asynchronously after click dispatch.
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  }
}

export function installLocalHttpDownloads(publicBase: string): void {
  if (installed) return;
  installed = true;
  document.addEventListener('click', event => {
    const anchor = localDownloadAnchor(event, publicBase);
    if (!anchor) return;
    event.preventDefault();
    void downloadLocalHttpUrl(anchor.href, anchor.download).catch(error => {
      console.error('[taon HTTP] Local download failed', error);
      window.dispatchEvent(new CustomEvent('taon:download-error', { detail: error }));
    });
  }, true);
}
