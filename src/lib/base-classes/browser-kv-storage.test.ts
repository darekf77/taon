import { createServer, Server } from 'node:http';
import { resolve } from 'node:path';

import { build } from 'esbuild';
import { Browser, chromium, Page } from 'playwright';

describe('persistent WebSQL KV in Chromium', () => {
  let server: Server;
  let browser: Browser;
  let page: Page;
  let origin: string;

  beforeAll(async () => {
    const bundle = await build({
      entryPoints: [resolve('src/lib/base-classes/browser-kv-storage.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      globalName: 'KvTest',
      platform: 'browser',
      plugins: [{
        name: 'browser-lodash-only',
        setup(builder) {
          builder.onResolve({ filter: /^tnp-core\/src$/ }, () => ({
            path: resolve('../tnp-core/src/lib/lodash.namespace.ts'),
          }));
          builder.onResolve({ filter: /^lodash-walk-object\/src$/ }, () => ({
            path: resolve('../lodash-walk-object/src/lib/index.ts'),
          }));
        },
      }],
    });
    const script = bundle.outputFiles[0].text;
    server = createServer((_request, response) => {
      response.setHeader('Content-Type', 'text/html');
      response.end(`<script>${script}</script>`);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server address.');
    origin = `http://127.0.0.1:${address.port}`;
    browser = await chromium.launch({ headless: true });
  }, 60000);

  beforeEach(async () => {
    page = await browser.newPage();
    await page.goto(origin);
  });

  afterEach(async () => { await page?.context().close(); });
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  async function runContract(mode: 'sync' | 'async'): Promise<void> {
    const result = await page.evaluate(async mode => {
      const { LocalStorageKv, IndexedDbKv } = window.KvTest;
      const store = mode === 'sync' ? new LocalStorageKv('contract') : new IndexedDbKv('contract');
      const run = async (operation: Parameters<typeof store.run>[0]) => store.run(operation);
      await run({ type: 'set', key: 'settings', value: { theme: 'light', nested: { enabled: false, label: 'keep' }, tags: ['a', 'b'] } });
      await run({ type: 'merge', key: 'settings', value: { nested: { enabled: true, label: undefined }, tags: ['replacement'] }, preserveExpiry: mode === 'async' });
      await run({ type: 'set', key: 'zero', value: 0 });
      await run({ type: 'set', key: 'null', value: null });
      await run({ type: 'set', key: 'settings.child', value: 'expired' });
      await run({ type: 'expire', key: 'settings.child', ttlSeconds: 0 });
      const snapshot = await run({ type: 'all' });
      await run({ type: 'set', key: 'replacement', value: 'old' });
      await run({ type: 'expire', key: 'replacement', ttlSeconds: 0.01 });
      await run({ type: 'set', key: 'replacement', value: 'new' });
      await new Promise(resolve => setTimeout(resolve, 30));
      const replacement = await run({ type: 'get', key: 'replacement' });
      await run({ type: 'set', key: 'parent', value: { child: 'gone' } });
      await run({ type: 'expire', key: 'parent', ttlSeconds: 0 });
      const child = await run({ type: 'get', key: 'parent.child' });
      await run({ type: 'set', key: 'ttl', value: true });
      await run({ type: 'expire', key: 'ttl', ttlSeconds: 20 });
      const ttl = await run({ type: 'ttl', key: 'ttl' });
      await run({ type: 'delete', key: 'zero' });
      const missing = await run({ type: 'has', key: 'zero' });
      const isolated = mode === 'sync' ? new LocalStorageKv('isolated') : new IndexedDbKv('isolated');
      const other = await isolated.run({ type: 'all' });
      const synchronous = mode === 'sync' && !(store.run({ type: 'get', key: 'null' }) instanceof Promise);
      if (store instanceof IndexedDbKv) await store.dispose();
      if (isolated instanceof IndexedDbKv) await isolated.dispose();
      return { snapshot, replacement, child, ttl, missing, other, synchronous };
    }, mode);
    expect(result.snapshot).toEqual({
      settings: { theme: 'light', nested: { enabled: true, label: 'keep' }, tags: ['replacement'] },
      zero: 0,
      null: null,
    });
    expect(result.replacement).toBe('new');
    expect(result.child).toBeUndefined();
    expect(result.ttl).toBe(20);
    expect(result.missing).toBe(false);
    expect(result.other).toEqual({});
    if (mode === 'sync') expect(result.synchronous).toBe(true);
    await page.reload();
    const persisted = await page.evaluate(async mode => {
      const store = mode === 'sync' ? new window.KvTest.LocalStorageKv('contract') : new window.KvTest.IndexedDbKv('contract');
      const value = await store.run({ type: 'get', key: 'replacement' });
      if (store instanceof window.KvTest.IndexedDbKv) await store.dispose();
      return { value, syncRecord: localStorage.getItem('contract:sync') };
    }, mode);
    expect(persisted.value).toBe('new');
    if (mode === 'sync') expect(JSON.parse(persisted.syncRecord).data.replacement).toBe('new');
  }

  it('keeps localStorage operations synchronous and survives reload', async () => runContract('sync'));
  it('commits IndexedDB writes and survives reload', async () => runContract('async'));

  it('serializes concurrent IndexedDB updates without losing siblings', async () => {
    const result = await page.evaluate(async () => {
      const stores = Array.from({ length: 20 }, () => new window.KvTest.IndexedDbKv('concurrent'));
      await Promise.all(stores.map((store, index) => store.run({ type: 'set', key: `siblings.k${index}`, value: index })));
      const data = await stores[0].run({ type: 'get', key: 'siblings' });
      await Promise.all(stores.map(store => store.dispose()));
      return data;
    });
    expect(result).toEqual(Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`k${index}`, index])));
  });

  it('reports corrupt records and failed writes without replacing stored data', async () => {
    const errors = await page.evaluate(async () => {
      const store = new window.KvTest.LocalStorageKv('failure');
      localStorage.setItem('failure:sync', 'corrupt');
      let corrupt = false;
      try { store.run({ type: 'get', key: 'x' }); } catch { corrupt = true; }
      const raw = localStorage.getItem('failure:sync');
      localStorage.removeItem('failure:sync');
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError'); };
      let quota = false;
      try { store.run({ type: 'set', key: 'x', value: 1 }); } catch (error) { quota = error instanceof DOMException && error.name === 'QuotaExceededError'; }
      Storage.prototype.setItem = original;
      return { corrupt, raw, quota, value: store.run({ type: 'get', key: 'x' }) };
    });
    expect(errors).toEqual({ corrupt: true, raw: 'corrupt', quota: true, value: undefined });
  });

  it('rejects lossy JSON and aborted IndexedDB writes without losing the previous value', async () => {
    const result = await page.evaluate(async () => {
      const sync = new window.KvTest.LocalStorageKv('unsupported');
      const asyncStore = new window.KvTest.IndexedDbKv('unsupported');
      sync.run({ type: 'set', key: 'value', value: 'keep' });
      await asyncStore.run({ type: 'set', key: 'value', value: 'keep' });
      const cyclic: { self?: unknown } = {};
      cyclic.self = cyclic;
      const unsupported = [new Date(), new Map(), new Blob(['x']), cyclic, 1n, NaN, [undefined]];
      let rejected = 0;
      for (const value of unsupported) {
        try { sync.run({ type: 'set', key: 'value', value }); } catch { rejected++; }
      }
      let aborted = false;
      try { await asyncStore.run({ type: 'set', key: 'value', value: { callback: () => 1 } }); }
      catch (error) { aborted = error instanceof DOMException && error.name === 'DataCloneError'; }
      const asyncValue = await asyncStore.run({ type: 'get', key: 'value' });
      await asyncStore.dispose();
      return { rejected, aborted, asyncValue, syncValue: sync.run({ type: 'get', key: 'value' }) };
    });
    expect(result).toEqual({ rejected: 7, aborted: true, asyncValue: 'keep', syncValue: 'keep' });
  });

  it('closes on version changes and reports blocked upgrades without hanging', async () => {
    const result = await page.evaluate(async () => {
      const store = new window.KvTest.IndexedDbKv('upgrade');
      await store.run({ type: 'set', key: 'x', value: true });
      const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('upgrade:async', 2);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      upgraded.close();
      let version = false;
      try { await store.run({ type: 'get', key: 'x' }); }
      catch (error) { version = error instanceof DOMException && error.name === 'VersionError'; }
      const old = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('blocked:async');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const deletion = indexedDB.deleteDatabase('blocked:async');
      const deleted = new Promise<void>((resolve, reject) => {
        deletion.onsuccess = () => resolve();
        deletion.onerror = () => reject(deletion.error);
      });
      await new Promise<void>(resolve => { deletion.onblocked = () => resolve(); });
      const blockedStore = new window.KvTest.IndexedDbKv('blocked');
      let blocked = false;
      try { await blockedStore.run({ type: 'set', key: 'x', value: true }); }
      catch (error) { blocked = error instanceof Error && error.message.includes('open timed out'); }
      old.close();
      await deleted;
      await blockedStore.run({ type: 'set', key: 'x', value: 'recovered' });
      const recovered = await blockedStore.run({ type: 'get', key: 'x' });
      await blockedStore.dispose();
      return { version, blocked, recovered };
    });
    expect(result).toEqual({ version: true, blocked: true, recovered: 'recovered' });
  }, 20000);
});

declare global {
  interface Window {
    KvTest: typeof import('./browser-kv-storage');
  }
}
