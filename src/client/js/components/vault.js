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
  './device-key-store',
], function (api, crypto, session, upgrades, migration, format, idleUtil, store, deviceStore) {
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

  function clearDeviceRecord() {
    try {
      return Promise.resolve(deviceStore.clear()).then(
        function (cleared) {
          return cleared !== false;
        },
        function () {
          return false;
        }
      );
    } catch (err) {
      return Promise.resolve(false);
    }
  }

  function cleanupError() {
    return vaultError(
      'DEVICE_CLEANUP_FAILED',
      'Server access was revoked, but local cleanup could not be confirmed. Retry local cleanup before signing in again.'
    );
  }

  function clearDeviceRecordOrThrow() {
    return clearDeviceRecord().then(function (cleared) {
      if (!cleared) throw cleanupError();
      return null;
    });
  }

  function loadDeviceKey(fingerprint, deviceId) {
    try {
      return Promise.resolve(deviceStore.load(fingerprint, deviceId)).catch(function () {
        return null;
      });
    } catch (err) {
      return Promise.resolve(null);
    }
  }

  function saveDeviceKey(dekKey, fingerprint, deviceId, email) {
    try {
      return Promise.resolve(
        deviceStore.save(dekKey, fingerprint, deviceId, email || accountEmail())
      ).catch(function () {
        return false;
      });
    } catch (err) {
      return Promise.resolve(false);
    }
  }

  function syncRememberedEmail(email, fingerprint) {
    if (!email || !fingerprint) return;
    try {
      if (typeof deviceStore.rememberEmail === 'function') {
        deviceStore.rememberEmail(email, fingerprint);
      }
    } catch (err) {
      /* best effort */
    }
  }

  function resolveDeviceUnlock(meta, fingerprint, email) {
    var marker = deviceStore.getMarker();
    if (!marker) {
      var hadLegacy =
        typeof deviceStore.hasLegacyMarker === 'function' && deviceStore.hasLegacyMarker();
      return clearDeviceRecord().then(function (cleared) {
        if (hadLegacy && !cleared) throw cleanupError();
        return null;
      });
    }
    if (marker.vaultFingerprint !== fingerprint) {
      return clearDeviceRecordOrThrow();
    }
    return api.trustedDevices.status({ id: marker.deviceId }).then(
      function (status) {
        if (!status || status.trusted !== true) {
          return clearDeviceRecordOrThrow();
        }
        return api.trustedDevices.associate({ id: marker.deviceId }).then(
          function () {
            return loadDeviceKey(fingerprint, marker.deviceId).then(function (dekKey) {
              if (dekKey) {
                syncRememberedEmail(email || accountEmail(), fingerprint);
                return { dekKey: dekKey, secretKey: null, source: 'device' };
              }
              return clearDeviceRecordOrThrow();
            });
          },
          function (err) {
            var code = err && err.code;
            if (code === 'UNAUTHENTICATED' || code === 'SESSION_FORGOTTEN') throw err;
            if (
              code === 'DEVICE_NOT_FOUND' ||
              code === 'DEVICE_REVOKED' ||
              code === 'SESSION_DEVICE_MISMATCH'
            ) {
              return clearDeviceRecordOrThrow();
            }
            throw vaultError('DEVICE_ASSOCIATION_FAILED', 'Could not verify this device. Try again.');
          }
        );
      },
      function (err) {
        var code = err && err.code;
        if (code === 'UNAUTHENTICATED' || code === 'SESSION_FORGOTTEN') throw err;
        if (code === 'DEVICE_NOT_FOUND' || code === 'DEVICE_REVOKED') {
          return clearDeviceRecordOrThrow();
        }
        throw vaultError('DEVICE_STATUS_UNAVAILABLE', 'Could not verify this device. Try again.');
      }
    );
  }

  /**
   * Persist the local key + v3 marker, then register the device with the
   * server. Reuses an active marker id; never reuses a revoked id.
   * @param {CryptoKey} dekKey
   * @param {string} fingerprint
   * @param {string} email
   * @returns {Promise<{deviceId: string, device: object}>}
   */
  function rememberDeviceWithRegistry(dekKey, fingerprint, email) {
    var marker = deviceStore.getMarker();
    var candidateId = null;
    var check = Promise.resolve();
    if (marker && marker.vaultFingerprint === fingerprint) {
      check = api.trustedDevices.status({ id: marker.deviceId }).then(
        function (status) {
          if (status && status.trusted === true) candidateId = marker.deviceId;
        },
        function (err) {
          var code = err && err.code;
          if (code === 'DEVICE_NOT_FOUND' || code === 'DEVICE_REVOKED') {
            candidateId = null;
            return;
          }
          throw vaultError('DEVICE_STATUS_UNAVAILABLE', 'Could not verify this device. Try again.');
        }
      );
    }
    return check.then(function () {
      if (!candidateId) candidateId = crypto.generateDeviceId();
      return saveDeviceKey(dekKey, fingerprint, candidateId, email).then(function (saved) {
        if (!saved) {
          throw vaultError(
            'DEVICE_SAVE_FAILED',
            'Could not save this device key in this browser. Check browser storage settings and try again.'
          );
        }
        return api.trustedDevices.register({ id: candidateId }).then(
          function (device) {
            return { deviceId: candidateId, device: device };
          },
          function (err) {
            var code = err && err.code;
            if (code === 'DEVICE_REVOKED') {
              var freshId = crypto.generateDeviceId();
              return saveDeviceKey(dekKey, fingerprint, freshId, email).then(function (savedFresh) {
                if (!savedFresh) {
                  throw vaultError(
                    'DEVICE_SAVE_FAILED',
                    'Could not save this device key in this browser. Check browser storage settings and try again.'
                  );
                }
                return api.trustedDevices.register({ id: freshId }).then(function (device) {
                  return { deviceId: freshId, device: device };
                });
              });
            }
            throw vaultError('DEVICE_REGISTER_FAILED', 'Could not register this device. Try again.');
          }
        );
      });
    });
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

  function finishReady(meta, dekKey, secretKey, email, fingerprint, migrationRequired) {
    var fingerprintPromise = fingerprint ? Promise.resolve(fingerprint) : crypto.vaultFingerprint(meta);
    return fingerprintPromise.then(function (fp) {
      state.loaded = true;
      state.status = 'ready';
      state.meta = meta;
      state.dekKey = dekKey;
      state.secretKey = secretKey || null;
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
   * Pass `{ skipVerify: true }` for passkey-account vault creation (the server
   * never sees the vault passphrase). `prepareCreateForPasskey` is an alias.
   * @param {string} password
   * @param {string} [email]
   * @param {{skipVerify?: boolean}} [opts]
   * @returns {Promise<{secretKey: string, secretKeyFormatted: string, email: string, envelope: object}>}
   */
  function prepareCreate(password, email, opts) {
    if (!crypto.isAvailable()) {
      return Promise.reject(
        vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)')
      );
    }
    if (state.pending && state.pending.mode === 'create') {
      return Promise.resolve(createResultFromPending(state.pending));
    }
    var options = opts || {};
    var createEnvelope = function () {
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
    };
    if (options.skipVerify) return createEnvelope();
    return api.session.verify({ password: password }).then(createEnvelope);
  }

  /**
   * Passkey-account variant of `prepareCreate`: no server password verify.
   * @param {string} password
   * @param {string} [email]
   */
  function prepareCreateForPasskey(password, email) {
    return prepareCreate(password, email, { skipVerify: true });
  }

  /**
   * Commit the pending first-run vault to the server.
   * @param {{rememberDevice?: boolean, initialSettings?: object}} [opts]
   * @returns {Promise<object>}
   */
  function commitCreate(opts) {
    var options = opts || {};
    var pending = state.pending;
    if (!pending || pending.mode !== 'create') {
      return Promise.reject(vaultError('NO_PENDING_VAULT', 'No vault creation is pending.'));
    }
    return api.vault.save(plainEnvelope(pending.envelope)).then(function (saved) {
      return crypto.vaultFingerprint(pending.envelope).then(function (fp) {
        var remember = options.rememberDevice !== false;
        var persist = remember
          ? rememberDeviceWithRegistry(pending.dekKey, fp, pending.email).then(function () {})
          : Promise.resolve();
        return persist.then(function () {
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
   * password (same Secret Key + email) using the current password to unwrap the
   * existing envelope. Nothing is persisted.
   * @param {string} currentPassword
   * @param {string} newPassword
   * @param {string} secretKey
   * @returns {Promise<{version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}>}
   */
  function preparePasswordChange(currentPassword, newPassword, secretKey) {
    if (!crypto.isAvailable()) {
      return Promise.reject(
        vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)')
      );
    }
    if (state.status !== 'ready' || !state.meta) {
      return Promise.reject(vaultError('VAULT_LOCKED', 'Could not change password. Unlock your data first.'));
    }
    return crypto.rewrapVaultEnvelope({
      currentPassword: currentPassword,
      newPassword: newPassword,
      email: accountEmail(),
      secretKey: secretKey,
      envelope: state.meta,
      iterations: state.meta.iterations,
    });
  }

  /**
   * Apply the server-accepted vault envelope locally: update meta/fingerprint
   * and, when this browser is remembered, re-save the same stored CryptoKey
   * with the new fingerprint.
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
      if (!wasTrusted || !state.dekKey) {
        return { fingerprint: fp, trustedDeviceUpdated: false };
      }
      var marker = deviceStore.getMarker();
      if (!marker) {
        return clearDeviceRecord().then(function () {
          return { fingerprint: fp, trustedDeviceUpdated: false };
        });
      }
      return saveDeviceKey(state.dekKey, fp, marker.deviceId, accountEmail()).then(function (saved) {
        if (!saved) {
          return clearDeviceRecord().then(function () {
            return { fingerprint: fp, trustedDeviceUpdated: false };
          });
        }
        return { fingerprint: fp, trustedDeviceUpdated: true };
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
        return clearDeviceRecord();
      })
      .then(function () {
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
        return crypto.vaultFingerprint(pending.envelope);
      })
      .then(function (fp) {
        var persist =
          options.rememberDevice !== false
            ? rememberDeviceWithRegistry(pending.dekKey, fp, pending.email).then(function () {})
            : Promise.resolve();
        return persist.then(function () {
          return fp;
        });
      })
      .then(function (fp) {
        return api.migration.finalize().then(function () {
          return fp;
        });
      })
      .then(function (fp) {
        finalized = true;
        return store.load(pending.dekKey).then(function (loaded) {
          if (loaded && typeof loaded.count === 'number' && loaded.count !== pending.encryptedRecords.length) {
            throw vaultError('MIGRATION_VERIFY_FAILED', 'Migrated record count did not match.');
          }
          var meta = withUpdatedAt(plainEnvelope(pending.envelope), savedVault && savedVault.updatedAt);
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
              return clearDeviceRecord();
            })
            .then(function () {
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
        return resolveDeviceUnlock(envMeta, fp, email)
          .then(function (unlocked) {
            var unlockPromise;
            if (unlocked) {
              unlockPromise = Promise.resolve(unlocked);
            } else {
              unlockPromise = deriveAndUnwrap(envMeta, password, email, opts.secretKey).then(
                function (manual) {
                  return { dekKey: manual.dekKey, secretKey: manual.secretKey, source: 'manual' };
                }
              );
            }
            return unlockPromise.then(function (unlockedResult) {
              return store
                .load(unlockedResult.dekKey)
                .then(function () {
                  var persist = Promise.resolve();
                  if (opts.rememberDevice && unlockedResult.source === 'manual') {
                    persist = rememberDeviceWithRegistry(unlockedResult.dekKey, fp, email).then(
                      function () {}
                    );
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
                        unlockedResult.dekKey,
                        unlockedResult.secretKey || null,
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
            });
          })
          .catch(function (err) {
            if (err && err.code === 'UNSUPPORTED_VAULT_VERSION') return { status: 'unsupported' };
            if (
              err &&
              (err.code === 'DEVICE_CLEANUP_FAILED' ||
                err.code === 'DEVICE_STATUS_UNAVAILABLE' ||
                err.code === 'DEVICE_ASSOCIATION_FAILED')
            ) {
              throw err;
            }
            return handleUnlockFailure(err);
          });
      });
    });
  }

  /**
   * Post-passkey-login vault handling (023): remembered device unlocks directly
   * with no password/Secret Key prompt; otherwise returns `{ status: 'unlock' }`
   * or `{ status: 'create' }` for the auth view. Does not log out on failure
   * (the passkey session is a legitimate authentication).
   * @param {{user?: {email?: string}}|null} [loginData]
   * @returns {Promise<{status: string, meta?: object}>}
   */
  function afterPasskeyLogin(loginData) {
    var email = accountEmail(loginData && loginData.user ? loginData.user.email : null);
    state.email = email;
    return loadState().then(function (data) {
      if (data.migrationRequired) return { status: 'migration' };
      if (!data.exists) return { status: 'create' };
      return prepareEnvelope(state.meta).then(function (prep) {
        if (prep.status !== 'ok') {
          state.status = prep.status;
          state.loaded = true;
          return { status: prep.status };
        }
        var envMeta = prep.meta;
        return crypto.vaultFingerprint(envMeta).then(function (fp) {
          state.meta = envMeta;
          state.vaultFingerprint = fp;
          state.loaded = true;
          return resolveDeviceUnlock(envMeta, fp, email).then(
            function (unlocked) {
              if (!unlocked) {
                state.status = 'locked';
                return { status: 'unlock', meta: envMeta };
              }
              return store
                .load(unlocked.dekKey)
                .then(function () {
                  return finishReady(
                    envMeta,
                    unlocked.dekKey,
                    unlocked.secretKey || null,
                    email,
                    fp,
                    false
                  ).then(function () {
                    return { status: 'ready' };
                  });
                })
                .catch(function (err) {
                  store.clear();
                  clearKeyMemory();
                  state.loaded = true;
                  if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') {
                    state.status = 'unsupported';
                    return { status: 'unsupported' };
                  }
                  state.status = 'corrupt';
                  return { status: 'corrupt' };
                });
            },
            function (err) {
              var code = err && err.code;
              if (
                code === 'DEVICE_CLEANUP_FAILED' ||
                code === 'DEVICE_STATUS_UNAVAILABLE' ||
                code === 'DEVICE_ASSOCIATION_FAILED'
              ) {
                state.status = 'locked';
                return {
                  status: 'unlock',
                  meta: envMeta,
                  error:
                    code === 'DEVICE_CLEANUP_FAILED'
                      ? err.message
                      : 'Could not verify this device. Enter your vault password and Secret Key to continue.',
                  cleanupFailed: code === 'DEVICE_CLEANUP_FAILED',
                };
              }
              throw err;
            }
          );
        });
      });
    });
  }

  /**
   * Verify the local vault password + Secret Key against the loaded envelope
   * (`state.meta`) without changing state. Rejects `UNLOCK_FAILED` /
   * `INVALID_SECRET_KEY` (used by last-passkey removal).
   * @param {string} password
   * @param {string} secretKey
   * @returns {Promise<{dekKey: CryptoKey, secretKey: string}>}
   */
  function verifyVaultSecrets(password, secretKey) {
    if (!crypto.isAvailable()) {
      return Promise.reject(
        vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)')
      );
    }
    if (!state.meta) {
      return Promise.reject(vaultError('UNLOCK_FAILED', 'Current password or Secret Key is incorrect.'));
    }
    return deriveAndUnwrap(state.meta, password, accountEmail(), secretKey);
  }

  /**
   * Unlock the vault after passkey sign-in using the local vault password +
   * Secret Key (no server call). Optionally persists the v2 device key and
   * keeps the Secret Key in memory for this session.
   * @param {string} password
   * @param {string} secretKey
   * @param {{rememberDevice?: boolean}} [opts]
   * @returns {Promise<{status: string}>}
   */
  function unlockWithSecrets(password, secretKey, opts) {
    var options = opts || {};
    if (!crypto.isAvailable()) {
      return Promise.reject(
        vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)')
      );
    }
    if (!state.meta) {
      return Promise.reject(vaultError('UNLOCK_FAILED', 'Incorrect password or Secret Key.'));
    }
    var meta = state.meta;
    var email = accountEmail();
    return deriveAndUnwrap(meta, password, email, secretKey).then(function (manual) {
      var fingerprintPromise = state.vaultFingerprint
        ? Promise.resolve(state.vaultFingerprint)
        : crypto.vaultFingerprint(meta);
      return fingerprintPromise.then(function (fp) {
        return store
          .load(manual.dekKey)
          .then(function () {
            var persist = options.rememberDevice
              ? rememberDeviceWithRegistry(manual.dekKey, fp, email).then(function () {})
              : Promise.resolve();
            return persist.then(function () {
              return finishReady(meta, manual.dekKey, manual.secretKey, email, fp, false).then(
                function () {
                  return { status: 'ready' };
                }
              );
            });
          })
          .catch(function (err) {
            if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') {
              store.clear();
              clearKeyMemory();
              state.status = 'unsupported';
              state.loaded = true;
              throw vaultError('UNSUPPORTED_RECORD_VERSION', 'Unsupported record version');
            }
            if (err && err.code === 'DATA_CORRUPT') {
              store.clear();
              clearKeyMemory();
              state.status = 'corrupt';
              state.loaded = true;
              throw vaultError('DATA_CORRUPT', 'Encrypted data is damaged.');
            }
            throw err;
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

  function logoutToLogin(notice, noticeOpts) {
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
        if (notice) session.setNotice(notice, noticeOpts);
        else session.clearNotice();
        return { status: 'login', notice: notice || null };
      });
  }

  /**
   * Boot/reload guard: decrypts automatically only from a matching trusted
   * device (v2 key store) after migrating a legacy v1 record when present;
   * otherwise ends the server session and requires login.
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
        if (!current || !current.authenticated) return { status: 'aborted' };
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
          return crypto.vaultFingerprint(meta).then(function (fp) {
            return resolveDeviceUnlock(meta, fp, email)
              .then(function (unlocked) {
                var currentState = session.getState();
                if (!currentState || !currentState.authenticated) return { status: 'aborted' };
                if (!unlocked) {
                  return logoutToLogin('Sign in to unlock your data on this device.');
                }
                return store
                  .load(unlocked.dekKey)
                  .then(function () {
                    return finishReady(meta, unlocked.dekKey, unlocked.secretKey || null, email, fp, false);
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
              })
              .catch(function (err) {
                var currentState = session.getState();
                if (!currentState || !currentState.authenticated) return { status: 'aborted' };
                var code = err && err.code;
                if (code === 'UNAUTHENTICATED' || code === 'SESSION_FORGOTTEN') {
                  return { status: 'aborted' };
                }
                if (code === 'DEVICE_CLEANUP_FAILED') {
                  return logoutToLogin(err.message, { retry: true });
                }
                if (code === 'DEVICE_STATUS_UNAVAILABLE' || code === 'DEVICE_ASSOCIATION_FAILED') {
                  return logoutToLogin('Could not verify this device. Sign in to unlock your data on this device.');
                }
                throw err;
              });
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
        return clearDeviceRecord();
      })
      .then(function () {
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
   * Delete vault + all records + trusted-device record and end the session
   * using the authenticated passkey reset endpoint (step-up already verified by
   * the caller). Clears local state even though the server already cleared the
   * cookie.
   * @param {{stepUpToken?: string}} [payload]
   * @returns {Promise<void>}
   */
  function resetPasskey(payload) {
    return api.vault
      .resetPasskey(payload || {})
      .then(function () {
        return clearDeviceRecord();
      })
      .then(function () {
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
   * @returns {boolean} whether this browser has a valid v3 device marker that
   * matches the loaded vault fingerprint.
   */
  function hasTrustedDevice() {
    var marker = deviceStore.getMarker();
    if (!marker) return false;
    if (state.vaultFingerprint && marker.vaultFingerprint !== state.vaultFingerprint) return false;
    return true;
  }

  /**
   * Persist the current in-memory DEK CryptoKey + v3 marker and register the
   * device with the server.
   * @returns {Promise<object|null>}
   */
  function rememberDevice() {
    var dekKey = null;
    var envelope = null;
    var fingerprint = null;
    if (state.pending && state.pending.dekKey && state.pending.envelope) {
      dekKey = state.pending.dekKey;
      envelope = state.pending.envelope;
    } else if (state.status === 'ready' && state.dekKey && state.meta) {
      dekKey = state.dekKey;
      envelope = state.meta;
      fingerprint = state.vaultFingerprint;
    }
    if (!dekKey || !envelope) {
      return Promise.reject(vaultError('VAULT_LOCKED', 'Unlock the vault first.'));
    }
    var fingerprintPromise = fingerprint
      ? Promise.resolve(fingerprint)
      : crypto.vaultFingerprint(envelope);
    return fingerprintPromise.then(function (fp) {
      return rememberDeviceWithRegistry(dekKey, fp, accountEmail()).then(function (result) {
        if (state.status === 'ready') state.vaultFingerprint = fp;
        return { version: 3, deviceId: result.deviceId, vaultFingerprint: fp };
      });
    });
  }

  /**
   * Remove this browser's device marker and stored key. Resolves `true` only
   * when local cleanup is confirmed.
   * @returns {Promise<boolean>}
   */
  function forgetDevice() {
    return clearDeviceRecord();
  }

  /** @returns {{version: number, deviceId: string, vaultFingerprint: string}|null} v3 marker */
  function getTrustedDevice() {
    return deviceStore.getMarker();
  }

  /**
   * Return the remembered account hint (email + fingerprint) when this browser
   * has a valid v2 marker matching the hint; stale hints are removed.
   * @returns {{email: string, vaultFingerprint: string}|null}
   */
  function getRememberedAccount() {
    try {
      if (typeof deviceStore.getRememberedAccount === 'function') {
        return deviceStore.getRememberedAccount();
      }
      if (typeof deviceStore.getRememberedEmail === 'function') {
        var email = deviceStore.getRememberedEmail();
        var marker = deviceStore.getMarker();
        return email && marker ? { email: email, vaultFingerprint: marker.vaultFingerprint } : null;
      }
    } catch (err) {
      /* ignore */
    }
    return null;
  }

  /** @returns {string|null} */
  function getRememberedEmail() {
    var account = getRememberedAccount();
    return account ? account.email : null;
  }

  return {
    loadState: loadState,
    prepareCreate: prepareCreate,
    prepareCreateForPasskey: prepareCreateForPasskey,
    commitCreate: commitCreate,
    prepareMigration: prepareMigration,
    commitMigration: commitMigration,
    preparePasswordChange: preparePasswordChange,
    applyPasswordChange: applyPasswordChange,
    afterLogin: afterLogin,
    afterPasskeyLogin: afterPasskeyLogin,
    unlockWithSecrets: unlockWithSecrets,
    verifyVaultSecrets: verifyVaultSecrets,
    ensureReady: ensureReady,
    reset: reset,
    resetPasskey: resetPasskey,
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
    getRememberedAccount: getRememberedAccount,
    getRememberedEmail: getRememberedEmail,
  };
});
