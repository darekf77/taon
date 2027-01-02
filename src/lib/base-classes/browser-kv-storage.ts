import { walk } from 'lodash-walk-object/src';
import { _ } from 'tnp-core/src';

interface KvRecord {
  version: 1;
  data: Record<string, unknown>;
  expirations: Record<string, number>;
}

function emptyRecord(): KvRecord {
  return { version: 1, data: {}, expirations: {} };
}

function validateRecord(value: unknown): asserts value is KvRecord {
  if (
    typeof value !== 'object' ||
    value === null ||
    !_.isPlainObject(value) ||
    !('version' in value) ||
    value.version !== 1 ||
    !('data' in value) ||
    !_.isPlainObject(value.data) ||
    !('expirations' in value) ||
    !_.isPlainObject(value.expirations) ||
    !Object.entries(value.expirations).every(([key, expiry]) => {
      const path: unknown = JSON.parse(key);
      return (
        Array.isArray(path) &&
        path.every(part => typeof part === 'string') &&
        typeof expiry === 'number' &&
        Number.isFinite(expiry)
      );
    })
  ) {
    throw new Error('[taon KV] Corrupt or unsupported persistent KV record.');
  }
}

function keyPath(key: string): string[] {
  const path = _.toPath(key);
  if (
    path.length === 0 ||
    path.some(part => ['__proto__', 'prototype', 'constructor'].includes(part))
  ) {
    throw new Error('[taon KV] Invalid key path.');
  }
  return path;
}

function expirationTimestamp(ttlSeconds: number): number {
  const expiresAt = Date.now() + ttlSeconds * 1000;
  if (!Number.isFinite(ttlSeconds) || !Number.isFinite(expiresAt)) {
    throw new Error('[taon KV] TTL must produce a finite expiration timestamp.');
  }
  return expiresAt;
}

function validateJsonValue(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))) return;
  if (typeof value !== 'object' || (!Array.isArray(value) && !_.isPlainObject(value)) ||
    Object.getOwnPropertySymbols(value).length || ancestors.has(value)) {
    throw new Error('[taon KV] localStorage values must be acyclic JSON-compatible values.');
  }
  ancestors.add(value);
  for (const child of Array.isArray(value) ? value : Object.values(value)) validateJsonValue(child, ancestors);
  ancestors.delete(value);
}

function removeExpirations(record: KvRecord, path: string[]): void {
  for (const key of Object.keys(record.expirations)) {
    const expiredPath: string[] = JSON.parse(key);
    if (path.every((part, index) => expiredPath[index] === part)) {
      delete record.expirations[key];
    }
  }
}

function cleanup(record: KvRecord): void {
  for (const [key, expiresAt] of Object.entries(record.expirations)) {
    if (Date.now() >= expiresAt) {
      const path: string[] = JSON.parse(key);
      _.unset(record.data, path);
      removeExpirations(record, path);
    }
  }
}

export type BrowserKvOperation =
  | { type: 'set'; key: string; value: unknown; ttlSeconds?: number }
  | { type: 'merge'; key: string; value: unknown; preserveExpiry: boolean }
  | { type: 'delete'; key: string }
  | { type: 'expire'; key: string; ttlSeconds: number }
  | { type: 'get' | 'has' | 'ttl'; key: string }
  | { type: 'all' };

function applyOperation(record: KvRecord, operation: BrowserKvOperation): unknown {
  cleanup(record);
  if (operation.type === 'all') return _.cloneDeep(record.data);
  const path = keyPath(operation.key);
  const expirationKey = JSON.stringify(path);
  switch (operation.type) {
    case 'get':
      return _.cloneDeep(_.get(record.data, path));
    case 'has':
      return _.has(record.data, path);
    case 'ttl': {
      const expiry = record.expirations[expirationKey];
      return _.has(record.data, path) && expiry !== undefined
        ? Math.ceil((expiry - Date.now()) / 1000)
        : undefined;
    }
    case 'delete':
      _.unset(record.data, path);
      removeExpirations(record, path);
      break;
    case 'expire':
      const expiresAt = expirationTimestamp(operation.ttlSeconds);
      if (_.has(record.data, path)) {
        record.expirations[expirationKey] = expiresAt;
      }
      break;
    case 'set':
    case 'merge': {
      const existing: unknown = _.get(record.data, path);
      let value = operation.type === 'set' ? structuredClone(operation.value) : _.cloneDeep(operation.value);
      const canMerge =
        operation.type === 'merge' &&
        _.isObject(existing) &&
        !Array.isArray(existing) &&
        _.isObject(value) &&
        !Array.isArray(value);
      const expiry = record.expirations[expirationKey];
      if (
        canMerge &&
        typeof value === 'object' && value !== null &&
        typeof existing === 'object' && existing !== null
      ) {
        walk.Object(value, (leaf, leafPath) => {
          if (
            _.isNil(leaf) ||
            _.isFunction(leaf) ||
            (_.isObject(leaf) && !Array.isArray(leaf))
          ) return;
          keyPath(leafPath);
          _.set(existing, leafPath, _.cloneDeep(leaf));
        }, { walkGetters: false });
        value = existing;
      }
      _.set(record.data, path, value);
      removeExpirations(record, path);
      if (operation.type === 'set' && operation.ttlSeconds !== undefined) {
        record.expirations[expirationKey] = expirationTimestamp(operation.ttlSeconds);
      } else if (
        operation.type === 'merge' &&
        operation.preserveExpiry &&
        canMerge &&
        expiry !== undefined
      ) {
        record.expirations[expirationKey] = expiry;
      }
      break;
    }
  }
  cleanup(record);
  return undefined;
}

export function browserKvNamespace(
  application: string,
  context: string,
  repository: string,
): string {
  if (![application, context, repository].every(value => !!value)) {
    throw new Error('[taon KV] Application, context and registered repository name are required.');
  }
  return `taon:kv:v1:${JSON.stringify([application, context, repository])}`;
}

export class LocalStorageKv {
  constructor(private readonly namespace: string) {}

  run(operation: BrowserKvOperation): unknown {
    const storage = window.localStorage;
    const serialized = storage.getItem(`${this.namespace}:sync`);
    const record: unknown = serialized === null ? emptyRecord() : JSON.parse(serialized);
    validateRecord(record);
    const before = JSON.stringify(record);
    const result = applyOperation(record, operation);
    validateJsonValue(record.data);
    const after = JSON.stringify(record, (_key, value: unknown) => {
      if (
        value === undefined ||
        typeof value === 'function' ||
        typeof value === 'symbol' ||
        typeof value === 'bigint' ||
        (typeof value === 'number' && !Number.isFinite(value))
      ) {
        throw new Error('[taon KV] localStorage values must be JSON-compatible.');
      }
      return value;
    });
    if (after !== before) storage.setItem(`${this.namespace}:sync`, after);
    return result;
  }
}

export class IndexedDbKv {
  private connection: Promise<IDBDatabase> | undefined;
  private disposed = false;

  constructor(private readonly namespace: string) {}

  private open(): Promise<IDBDatabase> {
    if (this.disposed) return Promise.reject(new Error('[taon KV] Connection is disposed.'));
    this.connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(`${this.namespace}:async`, 1);
      let failed = false;
      const timeout = setTimeout(() => {
        failed = true;
        this.connection = undefined;
        reject(new Error('[taon KV] IndexedDB open timed out.'));
      }, 10000);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('records')) {
          request.result.createObjectStore('records');
        }
      };
      request.onblocked = () => {
        failed = true;
        clearTimeout(timeout);
        this.connection = undefined;
        reject(new Error('[taon KV] IndexedDB upgrade blocked by another window.'));
      };
      request.onerror = () => {
        clearTimeout(timeout);
        this.connection = undefined;
        reject(request.error);
      };
      request.onsuccess = () => {
        clearTimeout(timeout);
        const database = request.result;
        if (failed || this.disposed) {
          database.close();
          reject(new Error('[taon KV] Connection closed during open.'));
          return;
        }
        database.onversionchange = () => {
          database.close();
          this.connection = undefined;
        };
        database.onclose = () => { this.connection = undefined; };
        resolve(database);
      };
    });
    return this.connection;
  }

  async run(operation: BrowserKvOperation): Promise<unknown> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      // Reads also clean expiry; every read-modify-write uses one transaction.
      const transaction = database.transaction('records', 'readwrite');
      const store = transaction.objectStore('records');
      const request = store.get('state');
      let result: unknown;
      let failure: unknown;
      const timeout = setTimeout(() => {
        failure = new Error('[taon KV] IndexedDB transaction timed out.');
        transaction.abort();
      }, 10000);
      transaction.oncomplete = () => {
        clearTimeout(timeout);
        resolve(result);
      };
      transaction.onabort = () => {
        clearTimeout(timeout);
        reject(failure ?? transaction.error ?? new Error('[taon KV] Transaction aborted.'));
      };
      request.onsuccess = () => {
        try {
          const record: unknown = request.result ?? emptyRecord();
          validateRecord(record);
          result = applyOperation(record, operation);
          store.put(record, 'state');
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
    });
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const pending = this.connection;
    this.connection = undefined;
    if (pending) (await pending).close();
  }
}
