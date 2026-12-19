/**
 * Browser-side redaction vault (009.1).
 *
 * The AES-256-GCM key is derived from the account password (PBKDF2-SHA-256 +
 * per-vault salt) and kept in JS memory only; nothing key-related is written to
 * browser storage. The server stores only the opaque v2 envelope.
 */
define(['../api', '../util/crypto', '../util/redaction'], function (api, crypto, redaction) {
  'use strict';

  var LEGACY_KEY_STORAGE = 'buujai.redaction.key.v1';

  function cleanupLegacyKey() {
    // Legacy cleanup only: the v1 localStorage key is never read.
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.removeItem === 'function') {
        localStorage.removeItem(LEGACY_KEY_STORAGE);
      }
    } catch (err) {
      /* ignore */
    }
  }

  cleanupLegacyKey();

  var cache = {
    loaded: false,
    state: null,
    key: null,
    rules: [],
    meta: null,
    pendingCreate: false,
    pendingSalt: null,
    pendingIterations: null,
    inFlight: null,
  };

  /**
   * @param {string} code
   * @param {string} message
   * @returns {{code: string, message: string}}
   */
  function vaultError(code, message) {
    return { code: code, message: message };
  }

  /**
   * @param {unknown} data
   * @returns {object}
   */
  function metaFrom(data) {
    return {
      version: data.version,
      alg: data.alg,
      kdf: data.kdf,
      iterations: data.iterations,
      salt: data.salt,
      iv: data.iv,
      ciphertext: data.ciphertext,
      updatedAt: data.updatedAt || null,
    };
  }

  /**
   * @param {object|null} a
   * @param {object|null} b
   * @returns {boolean}
   */
  function metaMatches(a, b) {
    if (!a || !b) return false;
    return (
      a.version === b.version &&
      a.alg === b.alg &&
      a.kdf === b.kdf &&
      a.iterations === b.iterations &&
      a.salt === b.salt &&
      a.iv === b.iv &&
      a.ciphertext === b.ciphertext
    );
  }

  /**
   * Validate a decrypted vault payload and rule list.
   * @param {unknown} payload
   * @returns {Array<object>|null} rules, or null when corrupt
   */
  function validatePayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    if (payload.version !== 2) return null;
    if (!Array.isArray(payload.rules)) return null;
    return validateRuleList(payload.rules, true);
  }

  /**
   * Validate a rule list (all rules valid, ids unique). Returns a copy.
   * @param {unknown} rules
   * @param {boolean} [soft=false] return null instead of throwing
   * @returns {Array<object>|null}
   */
  function validateRuleList(rules, soft) {
    if (!Array.isArray(rules)) {
      if (soft) return null;
      throw vaultError('INVALID_RULES', 'Rules must be an array');
    }
    var seen = {};
    var out = [];
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      var validation = redaction.validateRule(rule);
      if (!validation.ok) {
        if (soft) return null;
        throw vaultError(validation.code, validation.message);
      }
      if (seen[rule.id]) {
        if (soft) return null;
        throw vaultError('INVALID_ID', 'Rule ids must be unique');
      }
      seen[rule.id] = true;
      out.push(rule);
    }
    return out;
  }

  function clearCacheMemory() {
    cache.key = null;
    cache.rules = [];
    cache.meta = null;
    cache.pendingCreate = false;
    cache.pendingSalt = null;
    cache.pendingIterations = null;
  }

  /**
   * Load the vault metadata from the server. Never prompts or decrypts.
   * @param {boolean} [force]
   * @returns {Promise<{state: 'empty'|'ready'|'locked'|'corrupt', rules: Array<object>}>}
   */
  function load(force) {
    cleanupLegacyKey();
    if (!force && cache.inFlight) return cache.inFlight;
    if (!force && cache.loaded && cache.state !== null) {
      return Promise.resolve({
        state: cache.state,
        rules: cache.state === 'ready' ? cache.rules.slice() : [],
      });
    }
    var promise = api.redactionRules
      .get()
      .then(function (data) {
        cache.loaded = true;
        if (!data || data.exists === false) {
          if (cache.state === 'ready' && cache.key) {
            return { state: 'ready', rules: cache.rules.slice() };
          }
          if (cache.pendingCreate) {
            return { state: cache.state || 'empty', rules: [] };
          }
          clearCacheMemory();
          cache.state = 'empty';
          return { state: 'empty', rules: [] };
        }
        if (data.version !== 2) {
          clearCacheMemory();
          cache.meta = metaFrom(data);
          cache.state = 'corrupt';
          return { state: 'corrupt', rules: [] };
        }
        var meta = metaFrom(data);
        if (cache.state === 'ready' && cache.key && metaMatches(cache.meta, meta)) {
          return { state: 'ready', rules: cache.rules.slice() };
        }
        if (cache.state === 'corrupt' && cache.meta && metaMatches(cache.meta, meta)) {
          return { state: 'corrupt', rules: [] };
        }
        if (cache.key && !metaMatches(cache.meta, meta)) {
          cache.key = null;
          cache.rules = [];
        }
        cache.meta = meta;
        if (cache.state !== 'ready' || !cache.key) {
          cache.key = null;
          cache.rules = [];
          cache.state = 'locked';
        }
        return { state: cache.state, rules: cache.state === 'ready' ? cache.rules.slice() : [] };
      })
      .catch(function (err) {
        cache.inFlight = null;
        throw err;
      });
    cache.inFlight = promise;
    promise.then(
      function () {
        cache.inFlight = null;
      },
      function () {
        cache.inFlight = null;
      }
    );
    return promise;
  }

  /**
   * Derive the key from the password and decrypt the cached vault metadata.
   * @param {string} password
   * @returns {Promise<Array<object>>} decrypted rules
   */
  function unlock(password) {
    if (!cache.meta) {
      return Promise.reject(vaultError('VAULT_LOCKED', 'Unlock redaction rules first.'));
    }
    if (cache.meta.version !== 2) {
      cache.state = 'corrupt';
      cache.key = null;
      cache.rules = [];
      return Promise.reject(vaultError('VAULT_CORRUPT', 'Redaction rules are damaged and cannot be unlocked.'));
    }
    if (!crypto.isAvailable()) {
      return Promise.reject(vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)'));
    }
    var meta = cache.meta;
    return crypto
      .deriveKey(password, meta.salt, meta.iterations)
      .then(
        function (key) {
          return crypto.decryptJson({ iv: meta.iv, ciphertext: meta.ciphertext }, key).then(
            function (payload) {
              var rules = validatePayload(payload);
              if (!rules) {
                cache.key = null;
                cache.rules = [];
                cache.state = 'corrupt';
                throw vaultError('VAULT_CORRUPT', 'Redaction rules are damaged and cannot be unlocked.');
              }
              cache.key = key;
              cache.rules = rules;
              cache.meta = meta;
              cache.state = 'ready';
              cache.loaded = true;
              return rules.slice();
            },
            function () {
              cache.key = null;
              cache.rules = [];
              cache.state = 'locked';
              throw vaultError('UNLOCK_FAILED', 'Incorrect password.');
            }
          );
        },
        function (err) {
          if (err && (err.code === 'CRYPTO_UNAVAILABLE' || err.code === 'VAULT_CORRUPT')) throw err;
          cache.key = null;
          cache.rules = [];
          cache.state = 'locked';
          throw vaultError('UNLOCK_FAILED', 'Incorrect password.');
        }
      );
  }

  /**
   * Prepare the first vault: verify the account password and cache a pending
   * derived key/salt in memory without writing to the server.
   * @param {string} password
   * @returns {Promise<{salt: string, iterations: number}>}
   */
  function prepareCreate(password) {
    if (cache.state === 'ready' || cache.state === 'locked' || cache.state === 'corrupt') {
      return Promise.reject(vaultError('VAULT_EXISTS', 'A redaction vault already exists.'));
    }
    if (!crypto.isAvailable()) {
      return Promise.reject(vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)'));
    }
    return api.session
      .verify({ password: password })
      .then(function () {
        var iterations = crypto.PBKDF2_ITERATIONS;
        var salt = crypto.generateSalt();
        return crypto.deriveKey(password, salt, iterations).then(function (key) {
          cache.key = key;
          cache.rules = [];
          cache.meta = null;
          cache.state = 'empty';
          cache.loaded = true;
          cache.pendingCreate = true;
          cache.pendingSalt = salt;
          cache.pendingIterations = iterations;
          return { salt: salt, iterations: iterations };
        });
      });
  }

  /**
   * Drop a pending first-vault key/salt (cancelled create / rule form).
   * @returns {void}
   */
  function cancelCreate() {
    if (cache.pendingCreate) {
      cache.pendingCreate = false;
      cache.pendingSalt = null;
      cache.pendingIterations = null;
      cache.key = null;
      cache.rules = [];
    }
  }

  /**
   * Called after successful login/setup with the just-typed account password.
   * Fetches vault metadata and decrypts/caches it when a v2 vault exists.
   * Never rejects into the login flow; the password is not stored.
   * @param {string} password
   * @returns {Promise<{state: string, rules: Array<object>}>}
   */
  function autoUnlock(password) {
    cleanupLegacyKey();
    return api.redactionRules
      .get()
      .then(function (data) {
        cache.loaded = true;
        if (!data || data.exists === false) {
          clearCacheMemory();
          cache.state = 'empty';
          return { state: 'empty', rules: [] };
        }
        if (data.version !== 2) {
          clearCacheMemory();
          cache.meta = metaFrom(data);
          cache.state = 'corrupt';
          return { state: 'corrupt', rules: [] };
        }
        var meta = metaFrom(data);
        if (cache.state === 'ready' && cache.key && metaMatches(cache.meta, meta)) {
          return { state: 'ready', rules: cache.rules.slice() };
        }
        cache.meta = meta;
        cache.key = null;
        cache.rules = [];
        cache.pendingCreate = false;
        cache.state = 'locked';
        return unlock(password).then(
          function (rules) {
            return { state: 'ready', rules: rules };
          },
          function () {
            return { state: cache.state || 'locked', rules: [] };
          }
        );
      })
      .catch(function () {
        return { state: cache.state, rules: cache.state === 'ready' ? cache.rules.slice() : [] };
      });
  }

  /**
   * Compatibility helper: prepare the first vault and save its initial rules.
   * @param {string} password
   * @param {Array<object>} rules
   * @returns {Promise<object>} server save response
   */
  function create(password, rules) {
    return prepareCreate(password).then(function () {
      return save(rules);
    });
  }

  /**
   * Re-encrypt and persist the rule list using the cached memory key and salt.
   * An empty list deletes the vault row (any vault row means rules exist).
   * @param {Array<object>} rules
   * @returns {Promise<object|void>}
   */
  function save(rules) {
    var list;
    try {
      list = validateRuleList(rules === undefined ? [] : rules);
    } catch (err) {
      return Promise.reject(err);
    }
    var hasPending = cache.pendingCreate && !!cache.key && !!cache.pendingSalt;
    var hasReady = cache.state === 'ready' && !!cache.key && !!cache.meta;
    if (!hasPending && !hasReady) {
      return Promise.reject(vaultError('VAULT_LOCKED', 'Unlock redaction rules first.'));
    }
    if (list.length === 0) {
      return reset();
    }
    if (!crypto.isAvailable()) {
      return Promise.reject(vaultError('CRYPTO_UNAVAILABLE', 'Encryption is not available in this browser (WebCrypto missing)'));
    }
    var key = cache.key;
    var salt = hasPending ? cache.pendingSalt : cache.meta.salt;
    var iterations = hasPending ? cache.pendingIterations : cache.meta.iterations;
    var kdf = hasPending ? 'PBKDF2-SHA-256' : cache.meta.kdf;
    return crypto.encryptJson({ version: 2, rules: list }, key).then(function (envelope) {
      var payload = {
        version: 2,
        alg: 'AES-GCM',
        kdf: kdf,
        iterations: iterations,
        salt: salt,
        iv: envelope.iv,
        ciphertext: envelope.ciphertext,
      };
      return api.redactionRules.save(payload).then(function (response) {
        cache.rules = list.slice();
        cache.meta = metaFrom(response && response.exists ? response : payload);
        cache.state = 'ready';
        cache.loaded = true;
        cache.pendingCreate = false;
        cache.pendingSalt = null;
        cache.pendingIterations = null;
        return response;
      });
    });
  }

  /**
   * Delete the server vault and clear memory back to the empty state.
   * @returns {Promise<void>}
   */
  function reset() {
    return api.redactionRules.delete({}).then(function () {
      clearCacheMemory();
      cache.state = 'empty';
      cache.loaded = true;
      cache.inFlight = null;
    });
  }

  /**
   * Clear the in-memory key/rules/envelope cache (logout / session expiry).
   * @returns {void}
   */
  function clearMemory() {
    var hadVault = cache.state === 'ready' || cache.state === 'locked' || cache.state === 'corrupt';
    var wasEmpty = cache.state === 'empty';
    clearCacheMemory();
    cache.loaded = false;
    cache.inFlight = null;
    if (hadVault) cache.state = 'locked';
    else if (wasEmpty) cache.state = 'empty';
    else cache.state = null;
  }

  /** @returns {Array<object>} cached rules, or [] when not ready */
  function getRules() {
    return cache.state === 'ready' ? cache.rules.slice() : [];
  }

  /** @returns {string|null} */
  function getState() {
    return cache.state;
  }

  /** @returns {boolean} */
  function isUnlocked() {
    return cache.state === 'ready' && !!cache.key;
  }

  /** @returns {object|null} copy of non-secret envelope metadata */
  function getMeta() {
    if (!cache.meta) return null;
    return {
      version: cache.meta.version,
      alg: cache.meta.alg,
      kdf: cache.meta.kdf,
      iterations: cache.meta.iterations,
      salt: cache.meta.salt,
      iv: cache.meta.iv,
      ciphertext: cache.meta.ciphertext,
      updatedAt: cache.meta.updatedAt,
    };
  }

  return {
    load: load,
    unlock: unlock,
    autoUnlock: autoUnlock,
    prepareCreate: prepareCreate,
    cancelCreate: cancelCreate,
    create: create,
    save: save,
    reset: reset,
    clearMemory: clearMemory,
    getRules: getRules,
    getState: getState,
    isUnlocked: isUnlocked,
    getMeta: getMeta,
  };
});
