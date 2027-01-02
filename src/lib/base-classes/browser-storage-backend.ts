import type { TaonStorageObject, TaonStorageUploadData, TaonStorageUploadOptions } from './base-storage-models';
import { IndexedDbKv } from './browser-kv-storage';

interface BrowserObject {
  blob: Blob;
  metadata: TaonStorageObject;
}

function validObject(value: unknown): value is BrowserObject {
  return typeof value === 'object' && value !== null &&
    'blob' in value && value.blob instanceof Blob &&
    'metadata' in value && typeof value.metadata === 'object' && value.metadata !== null &&
    'key' in value.metadata && typeof value.metadata.key === 'string' &&
    'storageKey' in value.metadata && typeof value.metadata.storageKey === 'string' &&
    'size' in value.metadata && typeof value.metadata.size === 'number';
}

export class BrowserStorageBackend {
  private readonly database: IndexedDbKv;

  constructor(namespace: string, private readonly controller: string) {
    this.database = new IndexedDbKv(`${namespace}:objects:v1`);
  }

  private async id(key: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async get(key: string): Promise<BrowserObject | undefined> {
    const value = await this.database.run({ type: 'get', key: await this.id(key) });
    if (value === undefined) return undefined;
    if (!validObject(value)) throw new Error('[taon storage] Corrupt browser storage object.');
    return value;
  }

  async upload(key: string, data: TaonStorageUploadData, options: TaonStorageUploadOptions): Promise<void> {
    const blob = data instanceof Blob
      ? data
      : data instanceof ReadableStream
        ? await new Response(data).blob()
        : new Blob([typeof data === 'string' || data instanceof ArrayBuffer ? data : new Uint8Array(data)], { type: options.contentType });
    const object: BrowserObject = {
      blob,
      metadata: {
        key,
        storageKey: `${this.controller}/${key}`,
        fileName: options.fileName || key.split('/').pop(),
        contentType: options.contentType || blob.type || 'application/octet-stream',
        size: blob.size,
        lastModified: new Date(),
        metadata: options.metadata,
      },
    };
    await this.database.run({ type: 'set', key: await this.id(key), value: object });
  }

  async delete(key: string): Promise<boolean> {
    if (!await this.get(key)) return false;
    await this.database.run({ type: 'delete', key: await this.id(key) });
    return true;
  }

  async list(prefix = '', limit?: number): Promise<TaonStorageObject[]> {
    const values = await this.database.run({ type: 'all' });
    if (typeof values !== 'object' || values === null || !Object.values(values).every(validObject)) {
      throw new Error('[taon storage] Corrupt browser storage records.');
    }
    const objects = Object.values(values).filter(validObject).map(value => value.metadata).filter(value => value.key.startsWith(prefix));
    objects.sort((a, b) => a.key.localeCompare(b.key));
    return limit === undefined ? objects : objects.slice(0, limit);
  }

  async dispose(): Promise<void> {
    await this.database.dispose();
  }
}
