/**
 * Trusted-device key storage (022): persists the vault DEK as a
 * non-extractable WebCrypto `CryptoKey` in IndexedDB plus a non-secret marker
 * in localStorage. All async operations resolve to UI-safe values; failures
 * are signalled through return values, never rejections.
 */
define(['../util/crypto'], function (crypto) {
  'use strict';

  var DB_NAME = 'buujai-device';
  var DB_VERSION = 1;
  var STORE_NAME = 'keys';
  var VAULT_KEY = 'vault';
  var FINGERPRINT_RE = /^[0-9a-f]{64}$/;

  /** @returns {Storage|null} */
  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (err) {
      /* storage blocked */
    }
    try {
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    } catch (err) {
      /* storage blocked */
    }
    return null;
  }

  /** @returns {IDBFactory|null} */
  function getIndexedDB() {
    try {
      if (typeof indexedDB !== 'undefined' && indexedDB) return indexedDB;
    } catch (err) {
      /* ignore */
    }
    try {
      if (typeof window !== 'undefined' && window.indexedDB) return window.indexedDB;
    } catch (err) {
      /* ignore */
    }
    return null;
  }

  /** @returns {boolean} */
  function isSupported() {
    return typeof indexedDB !== 'undefined' && !!indexedDB;
  }

  /**
   * @param {unknown} key
   * @returns {boolean}
   */
  function isValidDekKey(key) {
    if (!key || typeof key !== 'object') return false;
    var algorithm = key.algorithm;
    if (!algorithm || algorithm.name !== 'AES-GCM' || algorithm.length !== 256) return false;
    if (typeof key.extractable !== 'boolean' || key.extractable !== false) return false;
    if (!Array.isArray(key.usages)) return false;
    return key.usages.indexOf('encrypt') !== -1 && key.usages.indexOf('decrypt') !== -1;
  }

  /** @param {unknown} value @returns {boolean} */
  function isValidFingerprint(value) {
    return typeof value === 'string' && FINGERPRINT_RE.test(value);
  }

  /** @param {Storage|null} storage */
  function removeStoredHint(storage) {
    if (!storage) return;
    try {
      storage.removeItem(crypto.REMEMBERED_ACCOUNT_STORAGE_KEY);
    } catch (err) {
      /* best effort */
    }
  }

  /**
   * Read and validate the non-secret remembered-account hint; invalid JSON or
   * shape is removed.
   * @param {Storage|null} storage
   * @returns {{version: 1, email: string, vaultFingerprint: string}|null}
   */
  function readStoredHint(storage) {
    if (!storage) return null;
    var raw;
    try {
      raw = storage.getItem(crypto.REMEMBERED_ACCOUNT_STORAGE_KEY);
    } catch (err) {
      return null;
    }
    if (!raw) return null;
    var parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      parsed = null;
    }
    if (!crypto.isValidRememberedAccount(parsed)) {
      removeStoredHint(storage);
      return null;
    }
    return {
      version: parsed.version,
      email: parsed.email,
      vaultFingerprint: parsed.vaultFingerprint,
    };
  }

  /**
   * @returns {{version: 3, deviceId: string, vaultFingerprint: string}|null}
   */
  function getMarker() {
    var storage = getStorage();
    if (!storage) return null;
    var raw;
    try {
      raw = storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY);
    } catch (err) {
      return null;
    }
    if (!raw) {
      removeStoredHint(storage);
      return null;
    }
    var parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      parsed = null;
    }
    if (!crypto.isValidDeviceMarker(parsed)) {
      try {
        storage.removeItem(crypto.TRUSTED_DEVICE_STORAGE_KEY);
      } catch (err) {
        /* best effort */
      }
      removeStoredHint(storage);
      return null;
    }
    return {
      version: parsed.version,
      deviceId: parsed.deviceId,
      vaultFingerprint: parsed.vaultFingerprint,
    };
  }

  /**
   * Whether legacy v1/v2 remembered-device state exists and must be cleared
   * (never read or migrated into registry trust).
   * @returns {boolean}
   */
  function hasLegacyMarker() {
    var storage = getStorage();
    if (!storage) return false;
    try {
      if (storage.getItem(crypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY)) return true;
      if (storage.getItem(crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)) return true;
    } catch (err) {
      return false;
    }
    return false;
  }

  /**
   * Return the remembered account hint only when the v3 marker exists and
   * matches the hint's fingerprint; stale/mismatched hints are removed.
   * @returns {{email: string, vaultFingerprint: string}|null}
   */
  function getRememberedAccount() {
    var storage = getStorage();
    if (!storage) return null;
    var marker = getMarker();
    if (!marker) return null;
    var hint = readStoredHint(storage);
    if (!hint) return null;
    if (hint.vaultFingerprint !== marker.vaultFingerprint) {
      void clear();
      return null;
    }
    return { email: hint.email, vaultFingerprint: hint.vaultFingerprint };
  }

  /** @returns {string|null} */
  function getRememberedEmail() {
    var account = getRememberedAccount();
    return account ? account.email : null;
  }

  /**
   * Store/update the non-secret remembered-account hint for an existing
   * matching v2 marker.
   * @param {string} email
   * @param {string} vaultFingerprint
   * @returns {boolean}
   */
  function rememberEmail(email, vaultFingerprint) {
    var storage = getStorage();
    if (!storage) return false;
    if (!isValidFingerprint(vaultFingerprint)) return false;
    var hint = crypto.createRememberedAccount(email, vaultFingerprint);
    if (!hint) return false;
    var marker = getMarker();
    if (!marker || marker.vaultFingerprint !== vaultFingerprint) return false;
    try {
      storage.setItem(crypto.REMEMBERED_ACCOUNT_STORAGE_KEY, JSON.stringify(hint));
    } catch (err) {
      return false;
    }
    return true;
  }

  /** @returns {boolean} */
  function hasMarker() {
    return getMarker() !== null;
  }

  /**
   * @returns {Promise<IDBDatabase>}
   */
  function openDatabase() {
    return new Promise(function (resolve, reject) {
      var idb = getIndexedDB();
      if (!idb) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      var request;
      try {
        request = idb.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }
      request.onupgradeneeded = function (event) {
        var db = request.result || (event && event.target ? event.target.result : null);
        if (!db) return;
        var exists = false;
        try {
          if (db.objectStoreNames && typeof db.objectStoreNames.contains === 'function') {
            exists = db.objectStoreNames.contains(STORE_NAME);
          } else if (db.objectStoreNames && typeof db.objectStoreNames.length === 'number') {
            for (var i = 0; i < db.objectStoreNames.length; i++) {
              if (db.objectStoreNames[i] === STORE_NAME) exists = true;
            }
          }
        } catch (err) {
          exists = false;
        }
        if (!exists) {
          try {
            db.createObjectStore(STORE_NAME);
          } catch (err) {
            /* store may already exist */
          }
        }
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error || new Error('IndexedDB open failed'));
      };
      request.onblocked = function () {
        reject(request.error || new Error('IndexedDB open blocked'));
      };
    });
  }

  /** @param {IDBDatabase} db */
  function closeDb(db) {
    if (!db) return;
    try {
      if (typeof db.close === 'function') db.close();
    } catch (err) {
      /* ignore */
    }
  }

  /**
   * Run one object-store request in a transaction.
   * @param {'readonly'|'readwrite'} mode
   * @param {function(IDBObjectStore): IDBRequest|void} fn
   * @returns {Promise<any>}
   */
  function withStore(mode, fn) {
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx;
        var store;
        var request;
        try {
          tx = db.transaction(STORE_NAME, mode);
          store = tx.objectStore(STORE_NAME);
          request = fn(store);
        } catch (err) {
          closeDb(db);
          reject(err);
          return;
        }
        var settled = false;
        var result;
        var requestError = null;
        function fail(err) {
          if (settled) return;
          settled = true;
          closeDb(db);
          reject(err || new Error('IndexedDB transaction failed'));
        }
        if (request) {
          request.onsuccess = function () {
            result = request.result;
          };
          request.onerror = function () {
            requestError = request.error || new Error('IndexedDB request failed');
          };
        }
        tx.oncomplete = function () {
          if (settled) return;
          settled = true;
          closeDb(db);
          resolve(result);
        };
        tx.onerror = function () {
          fail(tx.error || requestError);
        };
        tx.onabort = function () {
          fail(tx.error || requestError);
        };
      });
    });
  }

  /** @returns {Promise<object|null>} */
  function readRecord() {
    return withStore('readonly', function (store) {
      return store.get(VAULT_KEY);
    }).then(
      function (value) {
        return value === undefined ? null : value;
      },
      function () {
        return null;
      }
    );
  }

  /** @param {object} record @returns {Promise<boolean>} */
  function writeRecord(record) {
    return withStore('readwrite', function (store) {
      return store.put(record, VAULT_KEY);
    }).then(
      function () {
        return true;
      },
      function () {
        return false;
      }
    );
  }

  /** @returns {Promise<boolean>} */
  function deleteRecord() {
    return withStore('readwrite', function (store) {
      return store.delete(VAULT_KEY);
    }).then(
      function () {
        return true;
      },
      function () {
        return false;
      }
    );
  }

  /**
   * Store the non-extractable DEK CryptoKey in IndexedDB, then write the v3
   * marker (and, when an email is supplied, the non-secret remembered-account
   * hint).
   * @param {CryptoKey} dekKey
   * @param {string} vaultFingerprint
   * @param {string} deviceId
   * @param {string} [email]
   * @returns {Promise<boolean>}
   */
  function save(dekKey, vaultFingerprint, deviceId, email) {
    if (!isSupported()) return Promise.resolve(false);
    if (
      !isValidDekKey(dekKey) ||
      !isValidFingerprint(vaultFingerprint) ||
      !crypto.isValidDeviceId(deviceId)
    ) {
      return Promise.resolve(false);
    }
    var storage = getStorage();
    if (!storage) return Promise.resolve(false);
    var record = {
      version: 3,
      deviceId: deviceId,
      vaultFingerprint: vaultFingerprint,
      dekKey: dekKey,
    };
    return writeRecord(record).then(function (written) {
      if (!written) return false;
      try {
        storage.setItem(
          crypto.TRUSTED_DEVICE_STORAGE_KEY,
          JSON.stringify({ version: 3, deviceId: deviceId, vaultFingerprint: vaultFingerprint })
        );
      } catch (err) {
        return deleteRecord().then(function () {
          return false;
        });
      }
      if (email !== undefined && email !== null && email !== '') {
        var hint = crypto.createRememberedAccount(email, vaultFingerprint);
        if (hint) {
          try {
            storage.setItem(crypto.REMEMBERED_ACCOUNT_STORAGE_KEY, JSON.stringify(hint));
          } catch (err) {
            removeStoredHint(storage);
          }
        } else {
          removeStoredHint(storage);
        }
      } else {
        var existingHint = readStoredHint(storage);
        if (existingHint && existingHint.vaultFingerprint !== vaultFingerprint) {
          removeStoredHint(storage);
        }
      }
      return true;
    });
  }

  /**
   * Load the stored CryptoKey after validating marker, expected fingerprint,
   * device id and record consistency. Any mismatch clears marker and key.
   * @param {string} vaultFingerprint
   * @param {string} deviceId
   * @returns {Promise<CryptoKey|null>}
   */
  function load(vaultFingerprint, deviceId) {
    if (!isSupported()) {
      return clear().then(function () {
        return null;
      });
    }
    var marker = getMarker();
    if (!marker) {
      return clear().then(function () {
        return null;
      });
    }
    if (
      !isValidFingerprint(vaultFingerprint) ||
      !crypto.isValidDeviceId(deviceId) ||
      marker.vaultFingerprint !== vaultFingerprint ||
      marker.deviceId !== deviceId
    ) {
      return clear().then(function () {
        return null;
      });
    }
    return readRecord().then(function (record) {
      if (
        !record ||
        typeof record !== 'object' ||
        record.version !== 3 ||
        record.deviceId !== marker.deviceId ||
        record.vaultFingerprint !== marker.vaultFingerprint ||
        !isValidDekKey(record.dekKey)
      ) {
        return clear().then(function () {
          return null;
        });
      }
      return record.dekKey;
    });
  }

  /**
   * Remove the v3 marker, legacy v1/v2 markers, remembered-account hint and
   * IndexedDB record. Resolves `true` only when local cleanup is confirmed.
   * @returns {Promise<boolean>}
   */
  function clear() {
    var storage = getStorage();
    var storageOk = true;
    if (storage) {
      var keys = [
        crypto.TRUSTED_DEVICE_STORAGE_KEY,
        crypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY,
        crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY,
        crypto.REMEMBERED_ACCOUNT_STORAGE_KEY,
      ];
      for (var i = 0; i < keys.length; i++) {
        try {
          storage.removeItem(keys[i]);
        } catch (err) {
          storageOk = false;
        }
      }
    }
    return deleteRecord().then(
      function (deleted) {
        if (!storageOk) return false;
        if (!isSupported()) return true;
        return !!deleted;
      },
      function () {
        return false;
      }
    );
  }

  return {
    DB_NAME: DB_NAME,
    DB_VERSION: DB_VERSION,
    STORE_NAME: STORE_NAME,
    VAULT_KEY: VAULT_KEY,
    isSupported: isSupported,
    hasMarker: hasMarker,
    hasLegacyMarker: hasLegacyMarker,
    getMarker: getMarker,
    getRememberedAccount: getRememberedAccount,
    getRememberedEmail: getRememberedEmail,
    rememberEmail: rememberEmail,
    save: save,
    load: load,
    clear: clear,
  };
});
