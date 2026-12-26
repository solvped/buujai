/**
 * Vault lifecycle component (010): create / login unlock / trusted-device
 * reload / legacy migration / reset / forget device. No UI lock state exists;
 * decryption happens during login/setup or from the trusted-device record.
 */
define([
  '../api',
  '../util/crypto',
  '../util/session',
  '../util/upgrades',
  '../util/migration',
  '../util/format',
  '../util/idle',
  './encrypted-store',
], function (api, crypto, session, upgrades, migration, format, idleUtil, store) {
  'use strict';

  var BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

  var state = {
    loaded: false,
    status: 'empty',
    meta: null,
    dekKey: null,
    secretKey: null,
    vaultFingerprint: null,
    email: null,
    vaultExists: false,
    migrationRequired: false,
    pending: null,
    inFlightEnsure: null,
  };

  function vaultError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (err) {
      /* ignore */
    }
    try {
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    } catch (err) {
      /* ignore */
    }
    return null;
  }

  function cleanupLegacyKey() {
    var storage = getStorage();
    if (!storage) return;
    try {
      storage.removeItem(crypto.LEGACY_KEY_STORAGE_KEY);
    } catch (err) {
      /* ignore */
    }
  }

  cleanupLegacyKey();

  function readTrustedDevice() {
    var storage = getStorage();
    if (!storage) return null;
    var raw;
    try {
      raw = storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY);
    } catch (err) {
      return null;
    }
    if (!raw) return null;
    var record = null;
    try {
      record = JSON.parse(raw);
    } catch (err) {
      record = null;
    }
    if (!crypto.isValidTrustedDeviceRecord(record)) {
      try {
        storage.removeItem(crypto.TRUSTED_DEVICE_STORAGE_KEY);
      } catch (err) {
        /* ignore */
      }
      return null;
    }
    return record;
  }

  function writeTrustedDevice(record) {
    var storage = getStorage();
    if (!storage) return false;
    try {
      storage.setItem(crypto.TRUSTED_DEVICE_STORAGE_KEY, JSON.stringify(record));
      return true;
    } catch (err) {
      return false;
    }
  }

  function deleteTrustedDevice() {
    var storage = getStorage();
    if (!storage) return false;
    try {
      storage.removeItem(crypto.TRUSTED_DEVICE_STORAGE_KEY);
      return storage.getItem(crypto.TRUSTED_DEVICE_STORAGE_KEY) === null;
    } catch (err) {
      return false;
    }
  }

  function pickEnvelope(data) {
    if (!data) return null;
    return {
      version: data.version,
      alg: data.alg,
      kdf: data.kdf,
      iterations: data.iterations,
      salt: data.salt,
      iv: data.iv,
      ciphertext: data.ciphertext,
    };
  }

  function withUpdatedAt(envelope, updatedAt) {
    return Object.assign({}, envelope, { updatedAt: updatedAt || null });
  }

  function plainEnvelope(envelope) {
    return {
      version: envelope.version,
      alg: envelope.alg,
      kdf: envelope.kdf,
      iterations: envelope.iterations,
      salt: envelope.salt,
      iv: envelope.iv,
      ciphertext: envelope.ciphertext,
    };
  }

  function isCanonicalBase64(value) {
    if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return false;
    if (!BASE64_RE.test(value)) return false;
    try {
      return btoa(atob(value)) === value;
    } catch (err) {
      return false;
    }
  }

  function validateV3Shape(envelope) {
    if (!envelope || typeof envelope !== 'object') return false;
    if (envelope.version !== crypto.VAULT_VERSION) return false;
    if (envelope.alg !== crypto.ALG) return false;
    if (envelope.kdf !== crypto.KDF) return false;
    if (
      !Number.isInteger(envelope.iterations) ||
      envelope.iterations < 100000 ||
      envelope.iterations > 2000000
    ) {
      return false;
    }
    if (!isCanonicalBase64(envelope.salt) || crypto.base64ToBytes(envelope.salt).length !== 16) return false;
    if (!isCanonicalBase64(envelope.iv) || crypto.base64ToBytes(envelope.iv).length !== 12) return false;
    if (!isCanonicalBase64(envelope.ciphertext) || crypto.base64ToBytes(envelope.ciphertext).length !== 48) return false;
    return true;
  }

  function clearKeyMemory() {
    state.dekKey = null;
    state.secretKey = null;
    state.vaultFingerprint = null;
    state.pending = null;
  }

  /**
   * Inspect the server envelope: detect newer versions and run upgrades.
   * @param {object|null} meta
   * @returns {Promise<{status: string, meta?: object}>}
   */
  function prepareEnvelope(meta) {
    if (!meta || typeof meta !== 'object') return Promise.resolve({ status: 'corrupt' });
    if (!Number.isInteger(meta.version)) return Promise.resolve({ status: 'corrupt' });
    if (meta.version > upgrades.CURRENT_VAULT_VERSION) {
      return Promise.resolve({ status: 'unsupported' });
    }
    var working = plainEnvelope(meta);
    if (meta.version < upgrades.CURRENT_VAULT_VERSION) {
      var upgraded;
      try {
        upgraded = upgrades.runVaultUpgrades(working);
      } catch (err) {
        if (err && err.code === 'UNSUPPORTED_VAULT_VERSION') return Promise.resolve({ status: 'unsupported' });
        return Promise.resolve({ status: 'corrupt' });
      }
      working = upgraded.envelope;
      if (upgraded.changed) {
        if (!validateV3Shape(working)) return Promise.resolve({ status: 'corrupt' });
        return api.vault
          .save(plainEnvelope(working))
          .then(function (saved) {
            return { status: 'ok', meta: withUpdatedAt(plainEnvelope(working), saved && saved.updatedAt) };
          })
          .catch(function () {
            return { status: 'corrupt' };
          });
      }
    }
    if (!validateV3Shape(working)) return Promise.resolve({ status: 'corrupt' });
    return Promise.resolve({ status: 'ok', meta: withUpdatedAt(working, meta.updatedAt) });
  }

  function deriveAndUnwrap(meta, password, email, secretKeyInput) {
    var canonical;
    try {
      canonical = crypto.normalizeSecretKey(secretKeyInput);
    } catch (err) {
      return Promise.reject(err);
    }
    return crypto
      .deriveKek(password, email, meta.salt, meta.iterations, canonical)
      .then(function (kek) {
        return crypto.unwrapDek(meta, kek).then(function (dekKey) {
          return { dekKey: dekKey, secretKey: canonical };
        });
      })
      .catch(function (err) {
        if (err && (err.code === 'INVALID_SECRET_KEY' || err.code === 'CRYPTO_UNAVAILABLE')) throw err;
        throw vaultError('UNLOCK_FAILED', 'Incorrect password or Secret Key.');
      });
  }

  function saveTrustedFor(secretKey, dekKey, envelope) {
    return crypto
      .createTrustedDeviceRecord({ secretKey: secretKey, dekKey: dekKey, envelope: envelope })
      .then(function (record) {
        writeTrustedDevice(record);
        return record;
      })
      .catch(function () {
        return null;
      });
  }

  function finishReady(meta, dekKey, secretKey, email, fingerprint, migrationRequired) {
    var fingerprintPromise = fingerprint ? Promise.resolve(fingerprint) : crypto.vaultFingerprint(meta);
    return fingerprintPromise.then(function (fp) {
      state.loaded = true;
      state.status = 'ready';
      state.meta = meta;
      state.dekKey = dekKey;
      state.secretKey = secretKey;
      state.email = email;
      state.vaultFingerprint = fp;
      state.vaultExists = true;
      state.migrationRequired = !!migrationRequired;
      state.pending = null;
      session.setVaultFlags({ vaultExists: true, migrationRequired: !!migrationRequired });
      return { status: 'ready' };
    });
  }

  /**
   * Load vault existence/migration flags from the server (api.vault.get only).
   * @returns {Promise<object>}
   */
  function loadState() {
    return api.vault.get().then(function (data) {
      state.loaded = true;
      state.vaultExists = !!(data && data.exists);
      state.migrationRequired = !!(data && data.migrationRequired);
      state.meta = data && data.exists ? withUpdatedAt(pickEnvelope(data), data.updatedAt) : null;
      return data;
    });
  }

  function accountEmail(email) {
    if (email) return email;
    var current = session.getState();
    if (current && current.user && current.user.email) return current.user.email;
    return state.email || '';
  }

  function createResultFromPending(pending) {
    return {
      secretKey: pending.secretKey,
      secretKeyFormatted: crypto.formatSecretKey(pending.secretKey),
      email: pending.email,
      envelope: pending.envelope,
    };
  }

  /**
   * Verify the password and prepare (in memory only) a fresh v3 vault envelope.
   * @param {string} password
   * @param {string} [email]
   * @returns {Promise<{secretKey: string, secretKeyFormatted: string, email: string, envelope: object}>}
   */
  function prepareCreate(password, email) {
    if (!crypto.isAvailable()) {
      return Promise.reject(
        vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)')
      );
    }
    if (state.pending && state.pending.mode === 'create') {
      return Promise.resolve(createResultFromPending(state.pending));
    }
    return api.session.verify({ password: password }).then(function () {
      var address = accountEmail(email);
      return crypto.createVaultEnvelope(password, address).then(function (envelope) {
        var pending = {
          mode: 'create',
          secretKey: envelope.secretKey,
          dekKey: envelope.dekKey,
          envelope: plainEnvelope(envelope),
          email: address,
        };
        state.pending = pending;
        state.email = address;
        return createResultFromPending(pending);
      });
    });
  }

  /**
   * Commit the pending first-run vault to the server.
   * @param {{rememberDevice?: boolean}} [opts]
   * @returns {Promise<object>}
   */
  function commitCreate(opts) {
    var options = opts || {};
    var pending = state.pending;
    if (!pending || pending.mode !== 'create') {
      return Promise.reject(vaultError('NO_PENDING_VAULT', 'No vault creation is pending.'));
    }
    return api.vault
      .save(plainEnvelope(pending.envelope))
      .then(function (saved) {
        var remember = options.rememberDevice !== false;
        var trustedPromise = remember
          ? saveTrustedFor(pending.secretKey, pending.dekKey, pending.envelope)
          : Promise.resolve(null);
        return trustedPromise.then(function () {
          store.initEmpty(pending.dekKey);
          var initial = options.initialSettings || {};
          var currency = format.isSupportedCurrency(initial.currency)
            ? initial.currency
            : format.DEFAULT_CURRENCY;
          var minutes = idleUtil.isValidTimeout(initial.idleTimeoutMinutes)
            ? initial.idleTimeoutMinutes
            : idleUtil.DEFAULT_IDLE_TIMEOUT_MINUTES;
          return store
            .save('account_settings', {
              currency: currency,
              idleTimeoutMinutes: minutes,
              updatedAt: new Date().toISOString(),
            })
            .then(function () {
              return crypto.vaultFingerprint(pending.envelope).then(function (fp) {
                var meta = withUpdatedAt(plainEnvelope(pending.envelope), saved && saved.updatedAt);
                state.meta = meta;
                state.dekKey = pending.dekKey;
                state.secretKey = pending.secretKey;
                state.email = pending.email;
                state.vaultFingerprint = fp;
                state.loaded = true;
                state.status = 'ready';
                state.vaultExists = true;
                state.migrationRequired = false;
                state.pending = null;
                session.setVaultFlags({ vaultExists: true, migrationRequired: false });
                return saved;
              });
            });
        });
      });
  }

  /**
   * Prepare a v3 vault envelope re-wrapping the existing DEK with a new
   * password (same Secret Key + email). Nothing is persisted.
   * @param {string} newPassword
   * @returns {Promise<{version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}>}
   */
  function preparePasswordChange(newPassword) {
    if (!crypto.isAvailable()) {
      return Promise.reject(
        vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)')
      );
    }
    if (state.status !== 'ready' || !state.dekKey || !state.secretKey || !crypto.getRawDekBytes(state.dekKey)) {
      return Promise.reject(
        vaultError('VAULT_LOCKED', 'Could not change password. Unlock your data first.')
      );
    }
    return crypto
      .rewrapVaultEnvelope({
        password: newPassword,
        email: accountEmail(),
        secretKey: state.secretKey,
        dekKey: state.dekKey,
      })
      .catch(function (err) {
        if (err && err.code === 'DEK_UNAVAILABLE') {
          throw vaultError('VAULT_LOCKED', 'Could not change password. Unlock your data first.');
        }
        throw err;
      });
  }

  /**
   * Apply the server-accepted vault envelope locally: update meta/fingerprint
   * and, when this browser was remembered, rewrite the trusted-device record
   * (same Secret Key + DEK, new envelope/fingerprint).
   * @param {{version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}} envelope
   * @returns {Promise<{fingerprint: string, trustedDeviceUpdated: boolean}>}
   */
  function applyPasswordChange(envelope) {
    var wasTrusted = hasTrustedDevice();
    var updatedAt =
      state.meta && state.meta.updatedAt ? state.meta.updatedAt : new Date().toISOString();
    var meta = withUpdatedAt(plainEnvelope(envelope), updatedAt);
    return crypto.vaultFingerprint(meta).then(function (fp) {
      state.meta = meta;
      state.vaultFingerprint = fp;
      if (!wasTrusted) {
        return { fingerprint: fp, trustedDeviceUpdated: false };
      }
      return crypto
        .createTrustedDeviceRecord({
          secretKey: state.secretKey,
          dekKey: state.dekKey,
          envelope: meta,
        })
        .then(function (record) {
          var stored = writeTrustedDevice(record);
          return { fingerprint: fp, trustedDeviceUpdated: stored };
        })
        .catch(function () {
          return { fingerprint: fp, trustedDeviceUpdated: false };
        });
    });
  }

  /**
   * Prepare a legacy-data migration in memory (fresh keys + encrypted records).
   * @param {string} password
   * @param {object} exportData
   * @param {string} [email]
   * @returns {Promise<object>}
   */
  function prepareMigration(password, exportData, email) {
    if (!crypto.isAvailable()) {
      return Promise.reject(
        vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)')
      );
    }
    var address = accountEmail(email);
    return crypto.createVaultEnvelope(password, address).then(function (envelope) {
      var dekKey = envelope.dekKey;
      return migration.mapLegacySnapshot(exportData, password).then(function (mapped) {
        var encrypted = [];
        var chain = Promise.resolve();
        mapped.records.forEach(function (record) {
          chain = chain.then(function () {
            return crypto.encryptRecord(record.id, record.payload, dekKey).then(function (env) {
              encrypted.push({ id: record.id, iv: env.iv, ciphertext: env.ciphertext });
            });
          });
        });
        return chain.then(function () {
          var pending = {
            mode: 'migration',
            secretKey: envelope.secretKey,
            dekKey: dekKey,
            envelope: plainEnvelope(envelope),
            email: address,
            password: password,
            encryptedRecords: encrypted,
            legacyRulesSkipped: mapped.legacyRulesSkipped,
            recordCount: mapped.records.length,
          };
          state.pending = pending;
          state.email = address;
          var result = createResultFromPending(pending);
          result.legacyRulesSkipped = pending.legacyRulesSkipped;
          result.recordCount = pending.recordCount;
          return result;
        });
      });
    });
  }

  function chunk(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  function deleteWrittenRecords(ids) {
    if (!ids || ids.length === 0) return Promise.resolve();
    return Promise.all(
      chunk(ids, 500).map(function (chunkIds) {
        return api.records.batch({ puts: [], deletes: chunkIds }).catch(function () {});
      })
    );
  }

  function rollbackMigration(writtenIds) {
    var pending = state.pending;
    var email = pending && pending.email ? pending.email : state.email || accountEmail();
    var password = pending && pending.password ? pending.password : '';
    return deleteWrittenRecords(writtenIds)
      .then(function () {
        return api.vault.reset({ email: email, password: password }).catch(function () {});
      })
      .then(function () {
        deleteTrustedDevice();
        store.clear();
        clearKeyMemory();
        state.loaded = false;
        state.status = 'locked';
        state.meta = null;
        state.vaultExists = false;
        return api.session.logout().catch(function () {});
      })
      .then(function () {
        session.clear();
      });
  }

  /**
   * Commit the pending migration: write records in chunks, save the v3 vault,
   * save trusted device, finalize legacy table cleanup, then verify the store.
   * @param {{rememberDevice?: boolean}} [opts]
   * @returns {Promise<{legacyRulesSkipped: boolean}>}
   */
  function commitMigration(opts) {
    var options = opts || {};
    var pending = state.pending;
    if (!pending || pending.mode !== 'migration') {
      return Promise.reject(vaultError('NO_PENDING_MIGRATION', 'No migration is pending.'));
    }
    var writtenIds = [];
    var finalized = false;
    var savedVault = null;

    var writeChain = Promise.resolve();
    chunk(pending.encryptedRecords, 200).forEach(function (puts) {
      writeChain = writeChain.then(function () {
        return api.records.batch({ puts: puts, deletes: [] }).then(function () {
          puts.forEach(function (put) {
            writtenIds.push(put.id);
          });
        });
      });
    });

    return writeChain
      .then(function () {
        return api.vault.save(plainEnvelope(pending.envelope));
      })
      .then(function (saved) {
        savedVault = saved;
        if (options.rememberDevice !== false) {
          return saveTrustedFor(pending.secretKey, pending.dekKey, pending.envelope);
        }
        return null;
      })
      .then(function () {
        return api.migration.finalize();
      })
      .then(function () {
        finalized = true;
        return store.load(pending.dekKey);
      })
      .then(function (loaded) {
        if (loaded && typeof loaded.count === 'number' && loaded.count !== pending.encryptedRecords.length) {
          throw vaultError('MIGRATION_VERIFY_FAILED', 'Migrated record count did not match.');
        }
        var meta = withUpdatedAt(plainEnvelope(pending.envelope), savedVault && savedVault.updatedAt);
        return crypto.vaultFingerprint(pending.envelope).then(function (fp) {
          state.meta = meta;
          state.dekKey = pending.dekKey;
          state.secretKey = pending.secretKey;
          state.email = pending.email;
          state.vaultFingerprint = fp;
          state.loaded = true;
          state.status = 'ready';
          state.vaultExists = true;
          state.migrationRequired = false;
          state.pending = null;
          session.setVaultFlags({ vaultExists: true, migrationRequired: false });
          return { legacyRulesSkipped: !!pending.legacyRulesSkipped };
        });
      })
      .catch(function (err) {
        if (finalized) {
          store.clear();
          clearKeyMemory();
          state.status = 'corrupt';
          state.loaded = true;
          throw vaultError('DATA_CORRUPT', err && err.message ? err.message : 'Encrypted data is damaged.');
        }
        var original = err && err.message ? err.message : String(err);
        return rollbackMigration(writtenIds).then(function () {
          throw vaultError('MIGRATION_FAILED', 'Migration failed: ' + original);
        });
      });
  }

  function migrationFromLegacy(password, email) {
    return api.migration.export().then(function (exportData) {
      return prepareMigration(password, exportData, email).then(function (result) {
        return Object.assign({ status: 'migration' }, result);
      });
    });
  }

  function loadStoreForExisting(meta, data, password, opts, email) {
    return prepareEnvelope(meta).then(function (prep) {
      if (prep.status !== 'ok') return { status: prep.status };
      var envMeta = prep.meta;

      function handleUnlockFailure(err) {
        if (err && err.code === 'CRYPTO_UNAVAILABLE') throw err;
        if (data.migrationRequired) {
          var resetEmail = email || accountEmail();
          return api.vault
            .reset({ email: resetEmail, password: password })
            .catch(function () {})
            .then(function () {
              deleteTrustedDevice();
              store.clear();
              clearKeyMemory();
              state.loaded = false;
              state.status = 'locked';
              state.meta = null;
              state.vaultExists = false;
              return api.session
                .login({ email: resetEmail, password: password })
                .catch(function () {});
            })
            .then(function () {
              return migrationFromLegacy(password, resetEmail);
            });
        }
        throw err;
      }

      return crypto.vaultFingerprint(envMeta).then(function (fp) {
        var trusted = readTrustedDevice();
        var source = 'manual';
        var canonical = null;
        var unlockPromise;

        if (trusted && trusted.vaultFingerprint === fp) {
          source = 'device';
          canonical = trusted.secretKey;
          unlockPromise = crypto.unwrapTrustedDek(trusted, envMeta).catch(function () {
            deleteTrustedDevice();
            source = 'manual';
            canonical = null;
            return null;
          });
        } else {
          if (trusted) deleteTrustedDevice();
          unlockPromise = Promise.resolve(null);
        }

        return unlockPromise
          .then(function (dekKey) {
            if (dekKey) return { dekKey: dekKey, secretKey: canonical, source: source };
            return deriveAndUnwrap(envMeta, password, email, opts.secretKey).then(function (unlocked) {
              return { dekKey: unlocked.dekKey, secretKey: unlocked.secretKey, source: 'manual' };
            });
          })
          .then(function (unlocked) {
            return store
              .load(unlocked.dekKey)
              .then(function () {
                var persist = Promise.resolve();
                if (opts.rememberDevice && unlocked.source !== 'device') {
                  persist = saveTrustedFor(unlocked.secretKey, unlocked.dekKey, envMeta);
                }
                return persist
                  .then(function () {
                    if (data.migrationRequired) {
                      return api.migration.finalize().then(function () {
                        state.migrationRequired = false;
                      });
                    }
                    return null;
                  })
                  .then(function () {
                    return finishReady(
                      envMeta,
                      unlocked.dekKey,
                      unlocked.secretKey,
                      email,
                      fp,
                      false
                    );
                  });
              })
              .catch(function (err) {
                if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') {
                  store.clear();
                  clearKeyMemory();
                  state.status = 'unsupported';
                  state.loaded = true;
                  return { status: 'unsupported' };
                }
                if (data.migrationRequired) {
                  return handleUnlockFailure(err);
                }
                if (err && err.code === 'DATA_CORRUPT') {
                  store.clear();
                  clearKeyMemory();
                  state.status = 'corrupt';
                  state.loaded = true;
                  return { status: 'corrupt' };
                }
                throw err;
              });
          })
          .catch(function (err) {
            if (err && err.code === 'UNSUPPORTED_VAULT_VERSION') return { status: 'unsupported' };
            return handleUnlockFailure(err);
          });
      });
    });
  }

  /**
   * Handle post-login decryption: normal unlock, first-run creation or legacy
   * migration preparation. Resolves to an action descriptor for the auth view.
   * @param {string} password
   * @param {{secretKey?: string, rememberDevice?: boolean, email?: string}} [opts]
   * @returns {Promise<object>}
   */
  function afterLogin(password, opts) {
    var options = opts || {};
    var email = accountEmail(options.email);
    state.email = email;
    return loadState().then(function (data) {
      if (data.exists) {
        return loadStoreForExisting(state.meta, data, password, options, email);
      }
      if (data.migrationRequired) {
        return migrationFromLegacy(password, email);
      }
      return prepareCreate(password, email).then(function (result) {
        return Object.assign({ status: 'create' }, result);
      });
    });
  }

  function logoutToLogin(notice) {
    return api.session
      .logout()
      .catch(function () {})
      .then(function () {
        store.clear();
        clearKeyMemory();
        state.status = 'locked';
        state.loaded = true;
        state.meta = null;
        state.email = null;
        state.vaultExists = false;
        state.migrationRequired = false;
        session.clear();
        if (notice) session.setNotice(notice);
        else session.clearNotice();
        return { status: 'login', notice: notice || null };
      });
  }

  /**
   * Boot/reload guard: decrypts automatically only from a matching trusted-device
   * record; otherwise ends the server session and requires login.
   * @returns {Promise<{status: string, notice?: string|null}>}
   */
  function ensureReady() {
    if (state.inFlightEnsure) return state.inFlightEnsure;
    if (state.status === 'ready' && store.isReady()) return Promise.resolve({ status: 'ready' });
    if (state.loaded && (state.status === 'corrupt' || state.status === 'unsupported')) {
      return Promise.resolve({ status: state.status });
    }
    var promise = loadState()
      .then(function (data) {
        var current = session.getState();
        var email = current && current.user ? current.user.email : state.email;
        state.email = email;
        session.setVaultFlags({ vaultExists: !!data.exists, migrationRequired: !!data.migrationRequired });
        if (data.migrationRequired) {
          return logoutToLogin('Sign in to encrypt your existing data.');
        }
        if (!data.exists) {
          return logoutToLogin(null);
        }
        return prepareEnvelope(state.meta).then(function (prep) {
          if (prep.status === 'unsupported') {
            state.status = 'unsupported';
            state.loaded = true;
            return { status: 'unsupported' };
          }
          if (prep.status === 'corrupt') {
            state.status = 'corrupt';
            state.loaded = true;
            return { status: 'corrupt' };
          }
          var meta = prep.meta;
          var trusted = readTrustedDevice();
          if (!trusted) return logoutToLogin('Sign in to unlock your data on this device.');
          return crypto.vaultFingerprint(meta).then(function (fp) {
            if (trusted.vaultFingerprint !== fp) {
              deleteTrustedDevice();
              return logoutToLogin('Sign in to unlock your data on this device.');
            }
            return crypto.unwrapTrustedDek(trusted, meta).then(
              function (dekKey) {
                return store
                  .load(dekKey)
                  .then(function () {
                    return finishReady(meta, dekKey, trusted.secretKey, email, fp, false);
                  })
                  .catch(function (err) {
                    store.clear();
                    if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') {
                      state.status = 'unsupported';
                      state.loaded = true;
                      return { status: 'unsupported' };
                    }
                    clearKeyMemory();
                    state.status = 'corrupt';
                    state.loaded = true;
                    return { status: 'corrupt' };
                  });
              },
              function () {
                deleteTrustedDevice();
                return logoutToLogin('Sign in to unlock your data on this device.');
              }
            );
          });
        });
      })
      .then(
        function (result) {
          state.inFlightEnsure = null;
          return result;
        },
        function (err) {
          state.inFlightEnsure = null;
          throw err;
        }
      );
    state.inFlightEnsure = promise;
    return promise;
  }

  /**
   * Delete vault + all records + trusted-device record and end the session
   * using the password-confirmed reset endpoint. Rejects with the API error
   * without clearing local state on failure.
   * @param {string} email
   * @param {string} password
   * @returns {Promise<void>}
   */
  function reset(email, password) {
    return api.vault
      .reset({ email: email, password: password })
      .then(function () {
        deleteTrustedDevice();
        store.clear();
        clearKeyMemory();
        state.meta = null;
        state.loaded = true;
        state.status = 'empty';
        state.vaultExists = false;
        state.email = null;
        var flags = session.getState();
        session.setVaultFlags({
          vaultExists: false,
          migrationRequired: flags ? !!flags.migrationRequired : false,
        });
        return api.session.logout().catch(function () {});
      })
      .then(function () {
        session.clear();
      });
  }

  /**
   * Clear in-memory DEK, Secret Key, decrypted store and pending data.
   * The trusted-device record in localStorage is kept.
   */
  function lock() {
    store.clear();
    clearKeyMemory();
    state.meta = null;
    state.email = null;
    state.vaultExists = false;
    state.migrationRequired = false;
    state.loaded = false;
    state.status = 'locked';
  }

  function getStatus() {
    return state.status;
  }

  function isReady() {
    return state.status === 'ready' && store.isReady();
  }

  function getMeta() {
    return state.meta;
  }

  function getSecretKey() {
    if (state.pending && state.pending.secretKey) return state.pending.secretKey;
    return state.secretKey;
  }

  function getSecretKeyFormatted() {
    var key = getSecretKey();
    return key ? crypto.formatSecretKey(key) : null;
  }

  function getEmail() {
    if (state.pending && state.pending.email) return state.pending.email;
    return state.email || accountEmail();
  }

  function getVaultFingerprint() {
    return state.vaultFingerprint;
  }

  /**
   * @returns {boolean} whether this browser has a valid trusted-device record
   */
  function hasTrustedDevice() {
    var record = readTrustedDevice();
    if (!record) return false;
    if (state.vaultFingerprint && record.vaultFingerprint !== state.vaultFingerprint) return false;
    return true;
  }

  /**
   * Persist the current in-memory Secret Key + device-wrapped DEK.
   * @returns {Promise<object>}
   */
  function rememberDevice() {
    var source = null;
    if (state.pending) {
      source = {
        secretKey: state.pending.secretKey,
        dekKey: state.pending.dekKey,
        envelope: state.pending.envelope,
      };
    } else if (state.status === 'ready' && state.secretKey && state.dekKey && state.meta) {
      source = {
        secretKey: state.secretKey,
        dekKey: state.dekKey,
        envelope: state.meta,
      };
    }
    if (!source) return Promise.reject(vaultError('VAULT_LOCKED', 'Unlock the vault first.'));
    return crypto.createTrustedDeviceRecord(source).then(function (record) {
      writeTrustedDevice(record);
      if (state.status === 'ready') state.vaultFingerprint = record.vaultFingerprint;
      return record;
    });
  }

  function forgetDevice() {
    return deleteTrustedDevice();
  }

  /** @returns {object|null} current trusted-device record (test/debug helper) */
  function getTrustedDevice() {
    return readTrustedDevice();
  }

  return {
    loadState: loadState,
    prepareCreate: prepareCreate,
    commitCreate: commitCreate,
    prepareMigration: prepareMigration,
    commitMigration: commitMigration,
    preparePasswordChange: preparePasswordChange,
    applyPasswordChange: applyPasswordChange,
    afterLogin: afterLogin,
    ensureReady: ensureReady,
    reset: reset,
    lock: lock,
    clearMemory: lock,
    getStatus: getStatus,
    isReady: isReady,
    getMeta: getMeta,
    getSecretKey: getSecretKey,
    getSecretKeyFormatted: getSecretKeyFormatted,
    getEmail: getEmail,
    getVaultFingerprint: getVaultFingerprint,
    hasTrustedDevice: hasTrustedDevice,
    rememberDevice: rememberDevice,
    forgetDevice: forgetDevice,
    getTrustedDevice: getTrustedDevice,
  };
});
