import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const crypto = loader.load('util/crypto');
const deviceStore = loader.load('components/device-key-store');

const FINGERPRINT = 'a'.repeat(64);
const OTHER_FINGERPRINT = 'b'.repeat(64);
const DEVICE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_DEVICE_ID = '22222222-2222-4222-8222-222222222222';

function createFakeStorage(log) {
  const data = new Map();
  return {
    _data: data,
    failSet: false,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      if (this.failSet) throw new Error('storage quota');
      data.set(key, String(value));
      if (log) log.push('marker.set');
    },
    removeItem(key) {
      data.delete(key);
      if (log) log.push('marker.remove');
    },
    clear() {
      data.clear();
    },
  };
}

function createFakeIndexedDB(log) {
  const databases = new Map();
  const state = { failOpen: false, failPut: false };
  return {
    get failOpen() {
      return state.failOpen;
    },
    set failOpen(value) {
      state.failOpen = !!value;
    },
    get failPut() {
      return state.failPut;
    },
    set failPut(value) {
      state.failPut = !!value;
    },
    peek(storeName, key) {
      const db = databases.get('buujai-device');
      if (!db) return undefined;
      const store = db._stores.get(storeName);
      if (!store) return undefined;
      return store.get(key);
    },
    deleteKey(storeName, key) {
      const db = databases.get('buujai-device');
      if (!db) return;
      const store = db._stores.get(storeName);
      if (store) store.delete(key);
    },
    open(name, version) {
      const request = {};
      setTimeout(() => {
        if (state.failOpen) {
          request.error = new Error('open failed');
          if (typeof request.onerror === 'function') request.onerror();
          return;
        }
        let db = databases.get(name);
        const created = !db;
        if (!db) {
          const stores = new Map();
          db = {
            _version: version,
            _stores: stores,
            objectStoreNames: {
              contains(storeName) {
                return stores.has(storeName);
              },
              get length() {
                return stores.size;
              },
            },
            createObjectStore(storeName) {
              if (!stores.has(storeName)) stores.set(storeName, new Map());
              return {};
            },
            transaction(storeName) {
              if (!stores.has(storeName)) throw new Error('object store missing');
              const data = stores.get(storeName);
              const tx = {
                error: null,
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore() {
                  return {
                    get(key) {
                      const req = {};
                      setTimeout(() => {
                        req.result = data.get(key);
                        if (typeof req.onsuccess === 'function') req.onsuccess();
                        notifyComplete();
                      }, 0);
                      return req;
                    },
                    put(value, key) {
                      const req = {};
                      setTimeout(() => {
                        if (state.failPut) {
                          req.error = new Error('put failed');
                          tx.error = req.error;
                          if (typeof req.onerror === 'function') req.onerror();
                          if (typeof tx.onerror === 'function') tx.onerror();
                          return;
                        }
                        data.set(key, value);
                        if (log) log.push('idb.put');
                        req.result = key;
                        if (typeof req.onsuccess === 'function') req.onsuccess();
                        notifyComplete();
                      }, 0);
                      return req;
                    },
                    delete(key) {
                      const req = {};
                      setTimeout(() => {
                        data.delete(key);
                        if (log) log.push('idb.delete');
                        if (typeof req.onsuccess === 'function') req.onsuccess();
                        notifyComplete();
                      }, 0);
                      return req;
                    },
                  };
                },
              };
              let pending = 0;
              let completed = false;
              function notifyComplete() {
                pending--;
                if (pending <= 0 && !completed) {
                  completed = true;
                  setTimeout(() => {
                    if (typeof tx.oncomplete === 'function') tx.oncomplete();
                  }, 0);
                }
              }
              const originalObjectStore = tx.objectStore.bind(tx);
              tx.objectStore = function (nameArg) {
                const store = originalObjectStore(nameArg);
                const wrap = (method) => {
                  return function (...args) {
                    pending++;
                    return store[method](...args);
                  };
                };
                return {
                  get: wrap('get'),
                  put: wrap('put'),
                  delete: wrap('delete'),
                };
              };
              return tx;
            },
            close() {},
          };
          databases.set(name, db);
        }
        request.result = db;
        if (created && typeof request.onupgradeneeded === 'function') {
          request.onupgradeneeded({ target: { result: db } });
        }
        if (typeof request.onsuccess === 'function') request.onsuccess();
      }, 0);
      return request;
    },
  };
}

async function makeKey() {
  return globalThis.crypto.subtle.importKey(
    'raw',
    new Uint8Array(32).fill(7),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

const originalIdbDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
const originalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function install(idb, storage) {
  Object.defineProperty(globalThis, 'indexedDB', {
    value: idb,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

function restore(name, descriptor) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else {
    try {
      delete globalThis[name];
    } catch {
      /* ignore */
    }
  }
}

let log;
let storage;
let fakeIdb;

beforeEach(() => {
  log = [];
  storage = createFakeStorage(log);
  fakeIdb = createFakeIndexedDB(log);
  install(fakeIdb, storage);
});

afterEach(() => {
  restore('indexedDB', originalIdbDescriptor);
  restore('localStorage', originalStorageDescriptor);
});

describe('022 device-key-store — contract', () => {
  test('exports constants and sync capability/marker helpers', () => {
    expect(deviceStore.DB_NAME).toBe('buujai-device');
    expect(deviceStore.DB_VERSION).toBe(1);
    expect(deviceStore.STORE_NAME).toBe('keys');
    expect(deviceStore.VAULT_KEY).toBe('vault');
    expect(deviceStore.isSupported()).toBe(true);
    expect(deviceStore.hasMarker()).toBe(false);
    expect(deviceStore.getMarker()).toBeNull();

    storage.setItem(
      crypto.TRUSTED_DEVICE_STORAGE_KEY,
      JSON.stringify({ version: 3, deviceId: DEVICE_ID, vaultFingerprint: FINGERPRINT })
    );
    expect(deviceStore.hasMarker()).toBe(true);
    expect(deviceStore.getMarker()).toEqual({ version: 3, deviceId: DEVICE_ID, vaultFingerprint: FINGERPRINT });

    storage.setItem(
      crypto.TRUSTED_DEVICE_STORAGE_KEY,
      JSON.stringify({ version: 3, deviceId: DEVICE_ID, vaultFingerprint: 'nope' })
    );
    expect(deviceStore.hasMarker()).toBe(false);
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
  });

  test('save writes the IndexedDB record before the marker; load returns the key; mismatches clear both', async () => {
    const key = await makeKey();
    log.length = 0;
    const saved = await deviceStore.save(key, FINGERPRINT, DEVICE_ID);
    expect(saved).toBe(true);
    expect(log.indexOf('idb.put')).toBeGreaterThanOrEqual(0);
    expect(log.indexOf('marker.set')).toBeGreaterThan(log.indexOf('idb.put'));

    const record = fakeIdb.peek('keys', 'vault');
    expect(record.version).toBe(3);
    expect(record.deviceId).toBe(DEVICE_ID);
    expect(record.vaultFingerprint).toBe(FINGERPRINT);
    expect(record.dekKey).toBe(key);
    expect(record.dekKey.extractable).toBe(false);
    expect(record.dekKey.algorithm.name).toBe('AES-GCM');
    expect(JSON.parse(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY))).toEqual({
      version: 3,
      deviceId: DEVICE_ID,
      vaultFingerprint: FINGERPRINT,
    });

    const loaded = await deviceStore.load(FINGERPRINT, DEVICE_ID);
    expect(loaded).toBe(key);

    // Marker vs expected fingerprint mismatch clears marker and key.
    expect(await deviceStore.load(OTHER_FINGERPRINT, DEVICE_ID)).toBeNull();
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(fakeIdb.peek('keys', 'vault')).toBeUndefined();

    // Record vs marker fingerprint mismatch clears both.
    await deviceStore.save(key, FINGERPRINT, DEVICE_ID);
    storage.setItem(
      crypto.TRUSTED_DEVICE_STORAGE_KEY,
      JSON.stringify({ version: 3, deviceId: DEVICE_ID, vaultFingerprint: OTHER_FINGERPRINT })
    );
    expect(await deviceStore.load(OTHER_FINGERPRINT, DEVICE_ID)).toBeNull();
    expect(fakeIdb.peek('keys', 'vault')).toBeUndefined();
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
  });

  test('marker present with missing key clears the marker and resolves null', async () => {
    const key = await makeKey();
    await deviceStore.save(key, FINGERPRINT, DEVICE_ID);
    fakeIdb.deleteKey('keys', 'vault');
    storage.setItem(
      crypto.TRUSTED_DEVICE_STORAGE_KEY,
      JSON.stringify({ version: 3, deviceId: DEVICE_ID, vaultFingerprint: FINGERPRINT })
    );
    expect(await deviceStore.load(FINGERPRINT, DEVICE_ID)).toBeNull();
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
  });

  test('clear removes the marker synchronously then deletes the key (and legacy v1 key)', async () => {
    const key = await makeKey();
    await deviceStore.save(key, FINGERPRINT, DEVICE_ID);
    storage.setItem(crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY, '{"legacy":true}');
    storage.setItem(crypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY, '{"legacy":2}');
    const promise = deviceStore.clear();
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(crypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY)).toBeNull();
    await expect(promise).resolves.toBe(true);
    expect(fakeIdb.peek('keys', 'vault')).toBeUndefined();
  });

  test('IDB failure and marker write failure resolve false/null without rejecting', async () => {
    const key = await makeKey();
    fakeIdb.failOpen = true;
    expect(await deviceStore.save(key, FINGERPRINT, DEVICE_ID)).toBe(false);
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(await deviceStore.load(FINGERPRINT, DEVICE_ID)).toBeNull();
    await expect(deviceStore.clear()).resolves.toBe(false);
    fakeIdb.failOpen = false;

    // Marker write failure deletes the IDB record.
    storage.failSet = true;
    expect(await deviceStore.save(key, FINGERPRINT, DEVICE_ID)).toBe(false);
    expect(fakeIdb.peek('keys', 'vault')).toBeUndefined();
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    storage.failSet = false;

    // Write failure resolves false and writes no marker.
    fakeIdb.failPut = true;
    expect(await deviceStore.save(key, FINGERPRINT, DEVICE_ID)).toBe(false);
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    fakeIdb.failPut = false;

    // Invalid key/fingerprint are rejected as false.
    const extractable = await globalThis.crypto.subtle.importKey(
      'raw',
      new Uint8Array(32).fill(3),
      { name: 'AES-GCM' },
      true,
      ['encrypt', 'decrypt']
    );
    expect(await deviceStore.save(extractable, FINGERPRINT, DEVICE_ID)).toBe(false);
    expect(await deviceStore.save(key, 'not-a-fingerprint', DEVICE_ID)).toBe(false);
    expect(await deviceStore.save(key, FINGERPRINT, 'not-a-device')).toBe(false);
    expect(await deviceStore.save(null, FINGERPRINT, DEVICE_ID)).toBe(false);
  });

  test('remembered-account hint is stored, validated, synchronized and cleared with the marker', async () => {
    const key = await makeKey();
    const hintKey = crypto.REMEMBERED_ACCOUNT_STORAGE_KEY;
    expect(hintKey).toBe('buujai.rememberedAccount.v1');
    expect(await deviceStore.save(key, FINGERPRINT, DEVICE_ID, ' Me@Example.com ')).toBe(true);
    const rawHint = storage.getItem(hintKey);
    expect(JSON.parse(rawHint)).toEqual({
      version: 1,
      email: 'me@example.com',
      vaultFingerprint: FINGERPRINT,
    });
    expect(Object.keys(JSON.parse(rawHint)).sort()).toEqual(['email', 'vaultFingerprint', 'version']);
    expect(rawHint).not.toContain('secret');
    expect(deviceStore.getRememberedAccount()).toEqual({
      email: 'me@example.com',
      vaultFingerprint: FINGERPRINT,
    });
    expect(deviceStore.getRememberedEmail()).toBe('me@example.com');

    // rememberEmail requires a matching marker and valid email/fingerprint.
    expect(deviceStore.rememberEmail('other@example.com', FINGERPRINT)).toBe(true);
    expect(deviceStore.getRememberedEmail()).toBe('other@example.com');
    expect(deviceStore.rememberEmail('not-an-email', FINGERPRINT)).toBe(false);
    expect(deviceStore.rememberEmail('x@example.com', OTHER_FINGERPRINT)).toBe(false);
    expect(deviceStore.getRememberedEmail()).toBe('other@example.com');

    // Corrupt JSON / invalid shape is removed and ignored.
    storage.setItem(hintKey, '{not json');
    expect(deviceStore.getRememberedEmail()).toBeNull();
    expect(storage.getItem(hintKey)).toBeNull();
    storage.setItem(hintKey, JSON.stringify({ version: 1, email: 'bad', vaultFingerprint: FINGERPRINT }));
    expect(deviceStore.getRememberedAccount()).toBeNull();
    expect(storage.getItem(hintKey)).toBeNull();
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();

    // Hint vs marker fingerprint mismatch clears marker, key and hint.
    deviceStore.rememberEmail('me@example.com', FINGERPRINT);
    storage.setItem(
      hintKey,
      JSON.stringify({ version: 1, email: 'me@example.com', vaultFingerprint: OTHER_FINGERPRINT })
    );
    expect(deviceStore.getRememberedAccount()).toBeNull();
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(hintKey)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fakeIdb.peek('keys', 'vault')).toBeUndefined();

    // Missing marker removes a stale hint.
    await deviceStore.save(key, FINGERPRINT, DEVICE_ID, 'me@example.com');
    storage.removeItem(crypto.TRUSTED_DEVICE_STORAGE_KEY);
    expect(deviceStore.getRememberedEmail()).toBeNull();
    expect(storage.getItem(hintKey)).toBeNull();

    // clear() removes all three; load mismatch clears the hint too.
    await deviceStore.save(key, FINGERPRINT, DEVICE_ID, 'me@example.com');
    await deviceStore.clear();
    expect(storage.getItem(hintKey)).toBeNull();
    await deviceStore.save(key, FINGERPRINT, DEVICE_ID, 'me@example.com');
    expect(await deviceStore.load(OTHER_FINGERPRINT, DEVICE_ID)).toBeNull();
    expect(storage.getItem(hintKey)).toBeNull();
    expect(storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
  });

  test('unsupported IndexedDB disables support and all async operations resolve safely', async () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    const key = await makeKey();
    expect(deviceStore.isSupported()).toBe(false);
    await expect(deviceStore.save(key, FINGERPRINT, DEVICE_ID)).resolves.toBe(false);
    await expect(deviceStore.load(FINGERPRINT, DEVICE_ID)).resolves.toBeNull();
    await expect(deviceStore.clear()).resolves.toBe(true);
    storage.setItem(
      crypto.TRUSTED_DEVICE_STORAGE_KEY,
      JSON.stringify({ version: 3, deviceId: DEVICE_ID, vaultFingerprint: FINGERPRINT })
    );
    expect(deviceStore.hasMarker()).toBe(true);
  });
});
