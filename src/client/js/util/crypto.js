/**
 * WebCrypto helpers for Buujai's zero-knowledge vault (010 / v3).
 *
 * Key hierarchy (1Password-style 2SKD):
 *   password + Secret Key + email-bound salted HKDF/PBKDF2 -> non-extractable KEK
 *   KEK wraps a random 256-bit DEK stored in the server vault envelope
 *   DEK encrypts every record individually with AES-256-GCM (AAD binds record id)
 *
 * Only the legacy v2 redaction-vault derive/decrypt helpers remain for migration.
 */
define(function () {
  'use strict';

  var VAULT_VERSION = 3;
  var ALG = 'AES-GCM';
  var KDF = '2SKD-PBKDF2-SHA-256+HKDF-SHA-256';
  var PBKDF2_ITERATIONS = 650000;
  var SALT_BYTES = 16;
  var SECRET_KEY_BYTES = 16;
  var DEK_BYTES = 32;
  var KEY_BYTES = 32;
  var IV_BYTES = 12;
  var ACCOUNT_SALT_INFO = 'buujai-pbes2g-salt-v3';
  var SECRET_KEY_INFO = 'buujai-secret-key-v3';
  var DEK_WRAP_AAD = 'buujai-vault-dek-v3';
  var DEVICE_WRAP_AAD = 'buujai-device-dek-v1';
  var RECORD_AAD_PREFIX = 'buujai-record-v1:';
  var RECORD_FORMAT_VERSION = 2;
  var TRUSTED_DEVICE_STORAGE_KEY = 'buujai.trustedDevice.v3';
  var LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY = 'buujai.trustedDevice.v2';
  var LEGACY_TRUSTED_DEVICE_STORAGE_KEY = 'buujai.trustedDevice.v1';
  var REMEMBERED_ACCOUNT_STORAGE_KEY = 'buujai.rememberedAccount.v1';
  var LEGACY_KEY_STORAGE_KEY = 'buujai.redaction.key.v1';
  var LEGACY_PBKDF2_ITERATIONS = 600000;
  var TRUSTED_DEVICE_VERSION = 3;
  var LEGACY_TRUSTED_DEVICE_VERSION = 1;
  var REMEMBERED_ACCOUNT_VERSION = 1;

  var SECRET_KEY_RE = /^[0-9a-f]{32}$/;
  var RECORD_ID_RE = /^[0-9a-f]{32}$/;
  var FINGERPRINT_RE = /^[0-9a-f]{64}$/;
  var DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  var MAX_EMAIL_LENGTH = 254;

  /** @returns {Crypto|null} */
  function getCrypto() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto) return globalThis.crypto;
    return null;
  }

  /**
   * @returns {Crypto}
   * @throws {Error} `CRYPTO_UNAVAILABLE`
   */
  function requireCrypto() {
    var api = getCrypto();
    if (!api || !api.subtle) {
      var err = new Error('Encryption is not available in this browser (WebCrypto missing)');
      err.code = 'CRYPTO_UNAVAILABLE';
      throw err;
    }
    return api;
  }

  /** @returns {boolean} */
  function isAvailable() {
    var api = getCrypto();
    return !!(api && api.subtle);
  }

  /** @param {string} code @param {string} message @returns {Error & {code: string}} */
  function makeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  /** @param {string} value @returns {Uint8Array} */
  function utf8Bytes(value) {
    return new TextEncoder().encode(String(value));
  }

  /** @param {Uint8Array|ArrayBuffer} bytes @returns {string} */
  function bytesToHex(bytes) {
    var arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var out = '';
    for (var i = 0; i < arr.length; i++) out += arr[i].toString(16).padStart(2, '0');
    return out;
  }

  /** @param {string} hex @returns {Uint8Array} */
  function hexToBytes(hex) {
    var value = String(hex);
    if (value.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(value)) throw new Error('Invalid hex string');
    var out = new Uint8Array(value.length / 2);
    for (var i = 0; i < out.length; i++) {
      out[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  /** @param {Uint8Array} bytes @returns {string} */
  function bytesToBase64(bytes) {
    var binary = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      var slice = bytes.subarray(i, i + chunk);
      binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
  }

  /** @param {string} value @returns {Uint8Array} */
  function base64ToBytes(value) {
    var binary = atob(String(value));
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  /**
   * @param {number} length
   * @returns {Uint8Array}
   */
  function randomBytes(length) {
    var api = requireCrypto();
    var bytes = new Uint8Array(length);
    api.getRandomValues(bytes);
    return bytes;
  }

  /** @returns {Uint8Array} */
  function randomIv() {
    return randomBytes(IV_BYTES);
  }

  /** @returns {string} base64 16-byte salt */
  function generateSalt() {
    return bytesToBase64(randomBytes(SALT_BYTES));
  }

  /** @returns {string} canonical 32 lowercase hex chars */
  function generateSecretKey() {
    return bytesToHex(randomBytes(SECRET_KEY_BYTES));
  }

  /** @param {string} canonical @returns {string} */
  function formatSecretKey(canonical) {
    var value = String(canonical || '').toLowerCase();
    if (!SECRET_KEY_RE.test(value)) {
      throw makeError('INVALID_SECRET_KEY', 'Secret Key must be 32 hexadecimal characters.');
    }
    return value.slice(0, 8) + '-' + value.slice(8, 16) + '-' + value.slice(16, 24) + '-' + value.slice(24, 32);
  }

  /**
   * Normalise a displayed/entered Secret Key to canonical 32 lowercase hex.
   * @param {unknown} input
   * @returns {string}
   * @throws {Error} `INVALID_SECRET_KEY`
   */
  function normalizeSecretKey(input) {
    var value = String(input === null || input === undefined ? '' : input)
      .replace(/[\s-]+/g, '')
      .toLowerCase();
    if (!SECRET_KEY_RE.test(value)) {
      throw makeError('INVALID_SECRET_KEY', 'Secret Key must be 32 hexadecimal characters.');
    }
    return value;
  }

  /** @param {unknown} email @returns {string} */
  function normalizeAccountEmail(email) {
    return String(email === null || email === undefined ? '' : email)
      .trim()
      .toLowerCase();
  }

  /** @param {unknown} email @returns {boolean} */
  function isValidEmail(email) {
    var value = String(email);
    if (/\s/.test(value)) return false;
    var parts = value.split('@');
    if (parts.length !== 2 || parts[0].length === 0) return false;
    var dot = parts[1].indexOf('.');
    return dot > 0 && dot < parts[1].length - 1;
  }

  /**
   * @param {Uint8Array} a
   * @param {Uint8Array} b
   * @returns {Uint8Array}
   */
  function xorBytes(a, b) {
    var out = new Uint8Array(a.length);
    for (var i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
    return out;
  }

  /**
   * @param {Uint8Array} bytes
   * @returns {Promise<CryptoKey>}
   */
  function importDekKey(bytes) {
    var api = requireCrypto();
    var copy = new Uint8Array(bytes);
    return api.subtle
      .importKey('raw', copy, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
      .then(function (key) {
        copy.fill(0);
        return key;
      });
  }

  /**
   * Derive the 2SKD KEK from password + Secret Key + email-bound salt.
   * @param {string} password
   * @param {string} email
   * @param {string} saltBase64
   * @param {number} iterations
   * @param {string} secretKeyCanonical
   * @returns {Promise<CryptoKey>}
   */
  function deriveKek(password, email, saltBase64, iterations, secretKeyCanonical) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }

    var canonical;
    try {
      canonical = normalizeSecretKey(secretKeyCanonical);
    } catch (err) {
      return Promise.reject(err);
    }

    var storedSalt;
    try {
      storedSalt = base64ToBytes(saltBase64);
    } catch (err) {
      return Promise.reject(makeError('INVALID_VAULT', 'Invalid vault salt'));
    }
    if (storedSalt.length !== SALT_BYTES) {
      return Promise.reject(makeError('INVALID_VAULT', 'Invalid vault salt length'));
    }
    var rounds = iterations === undefined || iterations === null ? PBKDF2_ITERATIONS : iterations;
    var emailBytes = utf8Bytes(normalizeAccountEmail(email));
    var passwordBytes = utf8Bytes(String(password === undefined || password === null ? '' : password));
    var secretKeyBytes = hexToBytes(canonical);

    var pbkdf2SaltPromise = api.subtle
      .importKey('raw', storedSalt, 'HKDF', false, ['deriveBits'])
      .then(function (saltKey) {
        return api.subtle.deriveBits(
          { name: 'HKDF', hash: 'SHA-256', salt: emailBytes, info: utf8Bytes(ACCOUNT_SALT_INFO) },
          saltKey,
          256
        );
      });

    var passwordKeyPromise = pbkdf2SaltPromise.then(function (pbkdf2Salt) {
      return api.subtle
        .importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveBits'])
        .then(function (pwKey) {
          return api.subtle.deriveBits(
            { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(pbkdf2Salt), iterations: rounds },
            pwKey,
            256
          );
        });
    });

    var secretKeyStreamPromise = api.subtle
      .importKey('raw', secretKeyBytes, 'HKDF', false, ['deriveBits'])
      .then(function (skKey) {
        return api.subtle.deriveBits(
          { name: 'HKDF', hash: 'SHA-256', salt: emailBytes, info: utf8Bytes(SECRET_KEY_INFO) },
          skKey,
          256
        );
      });

    return Promise.all([passwordKeyPromise, secretKeyStreamPromise]).then(function (parts) {
      var passwordKey = new Uint8Array(parts[0]);
      var secretKeyMaterial = new Uint8Array(parts[1]);
      var kekBytes = xorBytes(passwordKey, secretKeyMaterial);
      return api.subtle
        .importKey('raw', kekBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    });
  }

  /**
   * Create a fresh v3 vault envelope along with its in-memory Secret Key and DEK.
   * The returned object has the seven envelope fields as own enumerable keys and
   * also exposes non-enumerable `envelope` (self), `dekKey` and `secretKey`.
   * @param {string} password
   * @param {string} email
   * @param {{secretKey?: string, iterations?: number, salt?: string, dekBytes?: Uint8Array}|string} [options]
   * @returns {Promise<object>}
   */
  function createVaultEnvelope(password, email, options) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    if (password && typeof password === 'object') {
      var config = password;
      password = config.password;
      email = config.email;
      options = config;
    }
    var opts = typeof options === 'string' ? { secretKey: options } : options || {};
    var secretKey;
    try {
      secretKey = opts.secretKey ? normalizeSecretKey(opts.secretKey) : generateSecretKey();
    } catch (err) {
      return Promise.reject(err);
    }
    var iterations = opts.iterations || PBKDF2_ITERATIONS;
    var salt;
    try {
      salt = opts.salt || generateSalt();
    } catch (err) {
      return Promise.reject(err);
    }
    var providedDek = null;
    if (opts.dekBytes !== undefined) {
      var isBytes =
        opts.dekBytes instanceof Uint8Array ||
        Object.prototype.toString.call(opts.dekBytes) === '[object Uint8Array]';
      if (!isBytes || opts.dekBytes.length !== DEK_BYTES) {
        return Promise.reject(makeError('INVALID_VAULT', 'Invalid vault data key'));
      }
      providedDek = new Uint8Array(opts.dekBytes);
    }
    var dekBytes = providedDek || randomBytes(DEK_BYTES);
    var iv = randomIv();

    var dekKeyPromise = importDekKey(dekBytes);
    var kekPromise = deriveKek(password, email, salt, iterations, secretKey);

    return Promise.all([kekPromise, dekKeyPromise]).then(function (keys) {
      var kek = keys[0];
      var dekKey = keys[1];
      return api.subtle
        .encrypt(
          { name: 'AES-GCM', iv: iv, additionalData: utf8Bytes(DEK_WRAP_AAD) },
          kek,
          dekBytes
        )
        .then(function (wrapped) {
          var envelope = {
            version: VAULT_VERSION,
            alg: ALG,
            kdf: KDF,
            iterations: iterations,
            salt: salt,
            iv: bytesToBase64(iv),
            ciphertext: bytesToBase64(new Uint8Array(wrapped)),
          };
          Object.defineProperty(envelope, 'envelope', {
            value: envelope,
            enumerable: false,
            configurable: true,
          });
          Object.defineProperty(envelope, 'dekKey', {
            value: dekKey,
            enumerable: false,
            configurable: true,
          });
          Object.defineProperty(envelope, 'secretKey', {
            value: secretKey,
            enumerable: false,
            configurable: true,
          });
          // Best effort: drop the local raw DEK copy after wrapping.
          dekBytes.fill(0);
          return envelope;
        });
    });
  }

  /**
   * @param {unknown} envelope
   * @returns {boolean}
   */
  function isValidVaultEnvelopeShape(envelope) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) return false;
    if (envelope.version !== VAULT_VERSION) return false;
    if (envelope.alg !== ALG || envelope.kdf !== KDF) return false;
    if (!Number.isInteger(envelope.iterations) || envelope.iterations <= 0) return false;
    if (
      typeof envelope.salt !== 'string' ||
      typeof envelope.iv !== 'string' ||
      typeof envelope.ciphertext !== 'string'
    ) {
      return false;
    }
    try {
      if (base64ToBytes(envelope.salt).length !== SALT_BYTES) return false;
      if (base64ToBytes(envelope.iv).length !== IV_BYTES) return false;
      if (base64ToBytes(envelope.ciphertext).length !== DEK_BYTES + 16) return false;
    } catch (err) {
      return false;
    }
    return true;
  }

  /**
   * Re-wrap an existing v3 vault envelope with a new password (same Secret Key,
   * email and DEK) and a fresh salt/IV. The existing envelope is decrypted with
   * the current password + Secret Key; the raw DEK only lives transiently.
   * @param {{currentPassword: string, newPassword: string, email: string, secretKey: string, envelope: object, salt?: string, iv?: string, iterations?: number}} params
   * @returns {Promise<{version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}>}
   */
  function rewrapVaultEnvelope(params) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    var p = params || {};
    if (!isValidVaultEnvelopeShape(p.envelope)) {
      return Promise.reject(makeError('INVALID_VAULT', 'Invalid vault envelope'));
    }
    var secretKey;
    try {
      secretKey = normalizeSecretKey(p.secretKey);
    } catch (err) {
      return Promise.reject(err);
    }
    var unlockError = makeError('UNLOCK_FAILED', 'Incorrect password or Secret Key.');
    var oldIv;
    var oldCiphertext;
    try {
      oldIv = base64ToBytes(p.envelope.iv);
      oldCiphertext = base64ToBytes(p.envelope.ciphertext);
    } catch (err) {
      return Promise.reject(makeError('INVALID_VAULT', 'Invalid vault envelope'));
    }

    var decryptPromise = deriveKek(
      p.currentPassword,
      p.email,
      p.envelope.salt,
      p.envelope.iterations,
      secretKey
    )
      .then(
        function (oldKek) {
          return api.subtle.decrypt(
            { name: 'AES-GCM', iv: oldIv, additionalData: utf8Bytes(DEK_WRAP_AAD) },
            oldKek,
            oldCiphertext
          );
        },
        function (err) {
          if (
            err &&
            (err.code === 'INVALID_SECRET_KEY' ||
              err.code === 'CRYPTO_UNAVAILABLE' ||
              err.code === 'INVALID_VAULT')
          ) {
            throw err;
          }
          throw unlockError;
        }
      )
      .then(function (plain) {
        return new Uint8Array(plain);
      })
      .catch(function (err) {
        if (
          err &&
          (err.code === 'INVALID_SECRET_KEY' ||
            err.code === 'CRYPTO_UNAVAILABLE' ||
            err.code === 'INVALID_VAULT')
        ) {
          throw err;
        }
        throw unlockError;
      });

    return decryptPromise.then(function (rawDek) {
      if (rawDek.length !== DEK_BYTES) {
        rawDek.fill(0);
        throw unlockError;
      }
      var iterations = p.iterations || PBKDF2_ITERATIONS;
      var newSalt;
      var newIvBytes;
      var newIvBase64;
      try {
        newSalt = p.salt || generateSalt();
        if (base64ToBytes(newSalt).length !== SALT_BYTES) {
          throw makeError('INVALID_VAULT', 'Invalid vault salt');
        }
        if (p.iv !== undefined && p.iv !== null) {
          newIvBytes = base64ToBytes(String(p.iv));
          if (newIvBytes.length !== IV_BYTES) {
            throw makeError('INVALID_VAULT', 'Invalid vault IV');
          }
          newIvBase64 = String(p.iv);
        } else {
          newIvBytes = randomIv();
          newIvBase64 = bytesToBase64(newIvBytes);
        }
      } catch (err) {
        rawDek.fill(0);
        throw err;
      }
      return deriveKek(p.newPassword, p.email, newSalt, iterations, secretKey)
        .then(function (newKek) {
          return api.subtle.encrypt(
            { name: 'AES-GCM', iv: newIvBytes, additionalData: utf8Bytes(DEK_WRAP_AAD) },
            newKek,
            rawDek
          );
        })
        .then(
          function (wrapped) {
            rawDek.fill(0);
            return {
              version: VAULT_VERSION,
              alg: ALG,
              kdf: KDF,
              iterations: iterations,
              salt: newSalt,
              iv: newIvBase64,
              ciphertext: bytesToBase64(new Uint8Array(wrapped)),
            };
          },
          function (err) {
            rawDek.fill(0);
            throw err;
          }
        );
    });
  }

  /**
   * Derive the KEK and unwrap the 256-bit DEK from a v3 vault envelope.
   * @param {object} envelope
   * @param {CryptoKey} kek
   * @returns {Promise<CryptoKey>}
   */
  function unwrapDek(envelope, kek) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    var unlockError = makeError('UNLOCK_FAILED', 'Incorrect password or Secret Key.');
    if (!envelope || typeof envelope !== 'object' || typeof envelope.iv !== 'string' || typeof envelope.ciphertext !== 'string') {
      return Promise.reject(unlockError);
    }
    var iv;
    var ciphertext;
    try {
      iv = base64ToBytes(envelope.iv);
      ciphertext = base64ToBytes(envelope.ciphertext);
    } catch (err) {
      return Promise.reject(unlockError);
    }
    if (iv.length !== IV_BYTES || ciphertext.length === 0) return Promise.reject(unlockError);
    return api.subtle
      .decrypt(
        { name: 'AES-GCM', iv: iv, additionalData: utf8Bytes(DEK_WRAP_AAD) },
        kek,
        ciphertext
      )
      .then(
        function (plain) {
          var bytes = new Uint8Array(plain);
          if (bytes.length !== DEK_BYTES) throw unlockError;
          return importDekKey(bytes).then(function (key) {
            bytes.fill(0);
            return key;
          });
        },
        function () {
          throw unlockError;
        }
      );
  }

  /**
   * Encrypt a record payload with a fresh IV and id-bound AAD.
   * @param {string} id
   * @param {object} payload
   * @param {CryptoKey} dekKey
   * @returns {Promise<{iv: string, ciphertext: string}>}
   */
  function encryptRecord(id, payload, dekKey) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    var iv = randomIv();
    var plaintext = utf8Bytes(JSON.stringify(payload));
    var aad = utf8Bytes(RECORD_AAD_PREFIX + String(id));
    return api.subtle
      .encrypt({ name: 'AES-GCM', iv: iv, additionalData: aad }, dekKey, plaintext)
      .then(function (cipher) {
        return {
          iv: bytesToBase64(iv),
          ciphertext: bytesToBase64(new Uint8Array(cipher)),
        };
      });
  }

  /**
   * Decrypt and parse a record payload.
   * @param {string} id
   * @param {{iv: string, ciphertext: string}} envelope
   * @param {CryptoKey} dekKey
   * @returns {Promise<object>}
   */
  function decryptRecord(id, envelope, dekKey) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    var corrupt = makeError('DATA_CORRUPT', 'Encrypted data is damaged.');
    if (!envelope || typeof envelope.iv !== 'string' || typeof envelope.ciphertext !== 'string') {
      return Promise.reject(corrupt);
    }
    var iv;
    var ciphertext;
    try {
      iv = base64ToBytes(envelope.iv);
      ciphertext = base64ToBytes(envelope.ciphertext);
    } catch (err) {
      return Promise.reject(corrupt);
    }
    if (iv.length !== IV_BYTES || ciphertext.length === 0) return Promise.reject(corrupt);
    var aad = utf8Bytes(RECORD_AAD_PREFIX + String(id));
    return api.subtle
      .decrypt({ name: 'AES-GCM', iv: iv, additionalData: aad }, dekKey, ciphertext)
      .then(
        function (plain) {
          try {
            return JSON.parse(new TextDecoder().decode(plain));
          } catch (err) {
            throw corrupt;
          }
        },
        function () {
          throw corrupt;
        }
      );
  }

  /** @returns {string} 32 lowercase hex chars */
  function generateRecordId() {
    return bytesToHex(randomBytes(16));
  }

  /**
   * sha256 digest of a UTF-8 string, lowercase hex.
   * @param {string} value
   * @returns {Promise<string>}
   */
  function sha256Hex(value) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    var bytes = utf8Bytes(value === null || value === undefined ? '' : value);
    return api.subtle.digest('SHA-256', bytes).then(function (digest) {
      return bytesToHex(new Uint8Array(digest));
    });
  }

  /**
   * SHA-256 fingerprint of a server vault envelope.
   * @param {object} envelope
   * @returns {Promise<string>}
   */
  function vaultFingerprint(envelope) {
    if (!envelope || typeof envelope !== 'object') return Promise.reject(makeError('INVALID_VAULT', 'Invalid vault envelope'));
    return sha256Hex(String(envelope.salt) + '\n' + String(envelope.iv) + '\n' + String(envelope.ciphertext));
  }

  /**
   * @param {unknown} value
   * @returns {boolean}
   */
  function isValidDeviceId(value) {
    return typeof value === 'string' && DEVICE_ID_RE.test(value);
  }

  /**
   * Generate a random lowercase UUID v4 device id (public, non-secret).
   * @returns {string}
   */
  function generateDeviceId() {
    var bytes = randomBytes(16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = bytesToHex(bytes);
    return (
      hex.slice(0, 8) +
      '-' +
      hex.slice(8, 12) +
      '-' +
      hex.slice(12, 16) +
      '-' +
      hex.slice(16, 20) +
      '-' +
      hex.slice(20)
    );
  }

  /**
   * @param {unknown} marker
   * @returns {boolean}
   */
  function isValidDeviceMarker(marker) {
    if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return false;
    var keys = Object.keys(marker);
    if (keys.length !== 3) return false;
    if (!Object.prototype.hasOwnProperty.call(marker, 'version')) return false;
    if (!Object.prototype.hasOwnProperty.call(marker, 'deviceId')) return false;
    if (!Object.prototype.hasOwnProperty.call(marker, 'vaultFingerprint')) return false;
    if (marker.version !== TRUSTED_DEVICE_VERSION) return false;
    if (!isValidDeviceId(marker.deviceId)) return false;
    if (typeof marker.vaultFingerprint !== 'string' || !FINGERPRINT_RE.test(marker.vaultFingerprint)) {
      return false;
    }
    return true;
  }

  /**
   * Validate the non-secret remembered-account hint stored alongside the v2
   * trusted-device marker (`buujai.rememberedAccount.v1`).
   * @param {unknown} hint
   * @returns {boolean}
   */
  function isValidRememberedAccount(hint) {
    if (!hint || typeof hint !== 'object' || Array.isArray(hint)) return false;
    var keys = Object.keys(hint);
    if (keys.length !== 3) return false;
    if (!Object.prototype.hasOwnProperty.call(hint, 'version')) return false;
    if (!Object.prototype.hasOwnProperty.call(hint, 'email')) return false;
    if (!Object.prototype.hasOwnProperty.call(hint, 'vaultFingerprint')) return false;
    if (hint.version !== REMEMBERED_ACCOUNT_VERSION) return false;
    if (typeof hint.email !== 'string') return false;
    if (hint.email.length === 0 || hint.email.length > MAX_EMAIL_LENGTH) return false;
    if (hint.email !== normalizeAccountEmail(hint.email)) return false;
    if (!isValidEmail(hint.email)) return false;
    if (typeof hint.vaultFingerprint !== 'string' || !FINGERPRINT_RE.test(hint.vaultFingerprint)) {
      return false;
    }
    return true;
  }

  /**
   * Build a validated remembered-account hint, or null when the email or
   * fingerprint is invalid.
   * @param {unknown} email
   * @param {unknown} vaultFingerprint
   * @returns {{version: number, email: string, vaultFingerprint: string}|null}
   */
  function createRememberedAccount(email, vaultFingerprint) {
    var normalized = normalizeAccountEmail(email);
    var hint = {
      version: REMEMBERED_ACCOUNT_VERSION,
      email: normalized,
      vaultFingerprint: vaultFingerprint,
    };
    return isValidRememberedAccount(hint) ? hint : null;
  }

  /**
   * Build a legacy v1 trusted-device localStorage record (migration/fixtures
   * only). Legacy records are read once for migration and then deleted.
   * @param {{secretKey: string, dekBytes: Uint8Array, envelope?: object, vaultFingerprint?: string, deviceKey?: string}} params
   * @returns {Promise<object>}
   */
  function createLegacyTrustedDeviceRecord(params) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    var p = params || {};
    var canonical;
    try {
      canonical = normalizeSecretKey(p.secretKey);
    } catch (err) {
      return Promise.reject(err);
    }
    var rawDek;
    if (p.dekBytes !== undefined && p.dekBytes !== null) {
      var isBytes =
        p.dekBytes instanceof Uint8Array ||
        Object.prototype.toString.call(p.dekBytes) === '[object Uint8Array]';
      if (!isBytes || p.dekBytes.length !== DEK_BYTES) {
        return Promise.reject(makeError('DEK_UNAVAILABLE', 'The vault data key is not available in memory'));
      }
      rawDek = new Uint8Array(p.dekBytes);
    } else {
      return Promise.reject(makeError('DEK_UNAVAILABLE', 'The vault data key is not available in memory'));
    }
    var deviceKeyBytes;
    try {
      deviceKeyBytes = p.deviceKey ? base64ToBytes(p.deviceKey) : randomBytes(KEY_BYTES);
    } catch (err) {
      rawDek.fill(0);
      return Promise.reject(makeError('INVALID_DEVICE', 'Invalid device key'));
    }
    if (deviceKeyBytes.length !== KEY_BYTES) {
      rawDek.fill(0);
      return Promise.reject(makeError('INVALID_DEVICE', 'Invalid device key length'));
    }
    var iv = randomIv();
    var fingerprintPromise = p.vaultFingerprint
      ? Promise.resolve(String(p.vaultFingerprint))
      : vaultFingerprint(p.envelope);
    return Promise.all([
      fingerprintPromise,
      api.subtle.importKey('raw', deviceKeyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']),
    ]).then(
      function (parts) {
        var fingerprint = parts[0];
        var deviceKey = parts[1];
        return api.subtle
          .encrypt(
            { name: 'AES-GCM', iv: iv, additionalData: utf8Bytes(DEVICE_WRAP_AAD) },
            deviceKey,
            rawDek
          )
          .then(function (wrapped) {
            rawDek.fill(0);
            return {
              version: LEGACY_TRUSTED_DEVICE_VERSION,
              secretKey: canonical,
              deviceKey: bytesToBase64(deviceKeyBytes),
              iv: bytesToBase64(iv),
              wrappedDek: bytesToBase64(new Uint8Array(wrapped)),
              vaultFingerprint: fingerprint,
            };
          });
      },
      function (err) {
        rawDek.fill(0);
        throw err;
      }
    );
  }

  /**
   * @param {unknown} record
   * @returns {boolean}
   */
  function isValidLegacyTrustedDeviceRecord(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
    if (record.version !== LEGACY_TRUSTED_DEVICE_VERSION) return false;
    if (typeof record.secretKey !== 'string' || !SECRET_KEY_RE.test(record.secretKey)) return false;
    if (typeof record.vaultFingerprint !== 'string' || !FINGERPRINT_RE.test(record.vaultFingerprint)) {
      return false;
    }
    var fields = [
      ['deviceKey', 32, 44],
      ['iv', 12, 16],
      ['wrappedDek', 48, 64],
    ];
    for (var i = 0; i < fields.length; i++) {
      var name = fields[i][0];
      var bytes = fields[i][1];
      var chars = fields[i][2];
      if (typeof record[name] !== 'string' || record[name].length !== chars) return false;
      try {
        if (base64ToBytes(record[name]).length !== bytes) return false;
      } catch (err) {
        return false;
      }
    }
    return true;
  }

  /**
   * Unwrap the DEK from a legacy v1 trusted-device record (migration only).
   * Returns a non-extractable AES-GCM CryptoKey.
   * @param {object} record
   * @param {object|string} [envelopeOrFingerprint]
   * @returns {Promise<CryptoKey>}
   */
  function unwrapLegacyTrustedDek(record, envelopeOrFingerprint) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    if (!isValidLegacyTrustedDeviceRecord(record)) {
      return Promise.reject(makeError('TRUSTED_DEVICE_INVALID', 'Trusted device record is invalid.'));
    }
    var fingerprintPromise;
    if (typeof envelopeOrFingerprint === 'string') {
      fingerprintPromise = Promise.resolve(envelopeOrFingerprint);
    } else if (envelopeOrFingerprint && typeof envelopeOrFingerprint === 'object') {
      fingerprintPromise = vaultFingerprint(envelopeOrFingerprint);
    } else {
      fingerprintPromise = Promise.resolve(null);
    }
    return fingerprintPromise.then(function (expected) {
      if (expected && record.vaultFingerprint !== expected) {
        throw makeError('TRUSTED_DEVICE_MISMATCH', 'Trusted device record does not match this vault.');
      }
      var deviceKeyBytes;
      var iv;
      var wrapped;
      try {
        deviceKeyBytes = base64ToBytes(record.deviceKey);
        iv = base64ToBytes(record.iv);
        wrapped = base64ToBytes(record.wrappedDek);
      } catch (err) {
        throw makeError('TRUSTED_DEVICE_INVALID', 'Trusted device record is invalid.');
      }
      return api.subtle
        .importKey('raw', deviceKeyBytes, { name: 'AES-GCM' }, false, ['decrypt'])
        .then(function (deviceKey) {
          return api.subtle.decrypt(
            { name: 'AES-GCM', iv: iv, additionalData: utf8Bytes(DEVICE_WRAP_AAD) },
            deviceKey,
            wrapped
          );
        })
        .then(
          function (plain) {
            var bytes = new Uint8Array(plain);
            if (bytes.length !== DEK_BYTES) {
              throw makeError('TRUSTED_DEVICE_INVALID', 'Trusted device record is invalid.');
            }
            return importDekKey(bytes).then(function (key) {
              bytes.fill(0);
              return key;
            });
          },
          function () {
            throw makeError('TRUSTED_DEVICE_INVALID', 'Trusted device record is invalid.');
          }
        );
    });
  }

  // -------------------------------------------------------------------------
  // legacy v2 redaction-vault helpers (migration only)
  // -------------------------------------------------------------------------

  /**
   * Legacy v2 key derivation: direct PBKDF2-SHA-256 to AES-GCM key.
   * @param {string} password
   * @param {string|Uint8Array} salt
   * @param {number} [iterations]
   * @returns {Promise<CryptoKey>}
   */
  function legacyDeriveKey(password, salt, iterations) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    var saltBytes;
    try {
      saltBytes = typeof salt === 'string' ? base64ToBytes(salt) : salt;
      if (!(saltBytes instanceof Uint8Array)) saltBytes = new Uint8Array(saltBytes);
    } catch (err) {
      return Promise.reject(new Error('Invalid salt'));
    }
    var rounds = iterations === undefined || iterations === null ? LEGACY_PBKDF2_ITERATIONS : iterations;
    var passwordBytes = utf8Bytes(password === undefined || password === null ? '' : password);
    return api.subtle
      .importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveKey'])
      .then(function (keyMaterial) {
        return api.subtle.deriveKey(
          { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: rounds },
          keyMaterial,
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt']
        );
      });
  }

  /**
   * Legacy v2 JSON encryption (no AAD), used by test fixtures/migration helpers.
   * @param {unknown} value
   * @param {CryptoKey} key
   * @returns {Promise<{iv: string, ciphertext: string}>}
   */
  function encryptJson(value, key) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    var iv = randomIv();
    var plaintext = utf8Bytes(JSON.stringify(value));
    return api.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, plaintext).then(function (cipher) {
      return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(cipher)) };
    });
  }

  /**
   * Legacy v2 JSON decryption (no AAD).
   * @param {{iv: string, ciphertext: string}} envelope
   * @param {CryptoKey} key
   * @returns {Promise<any>}
   */
  function decryptJson(envelope, key) {
    var api;
    try {
      api = requireCrypto();
    } catch (err) {
      return Promise.reject(err);
    }
    if (!envelope || typeof envelope.iv !== 'string' || typeof envelope.ciphertext !== 'string') {
      return Promise.reject(new Error('Invalid encrypted envelope'));
    }
    var iv;
    var ciphertext;
    try {
      iv = base64ToBytes(envelope.iv);
      ciphertext = base64ToBytes(envelope.ciphertext);
    } catch (err) {
      return Promise.reject(new Error('Invalid encrypted envelope'));
    }
    if (iv.length !== IV_BYTES) return Promise.reject(new Error('Invalid IV length'));
    return api.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ciphertext).then(function (plain) {
      return JSON.parse(new TextDecoder().decode(plain));
    });
  }

  return {
    VAULT_VERSION: VAULT_VERSION,
    ALG: ALG,
    KDF: KDF,
    PBKDF2_ITERATIONS: PBKDF2_ITERATIONS,
    SALT_BYTES: SALT_BYTES,
    SECRET_KEY_BYTES: SECRET_KEY_BYTES,
    DEK_BYTES: DEK_BYTES,
    KEY_BYTES: KEY_BYTES,
    IV_BYTES: IV_BYTES,
    ACCOUNT_SALT_INFO: ACCOUNT_SALT_INFO,
    SECRET_KEY_INFO: SECRET_KEY_INFO,
    DEK_WRAP_AAD: DEK_WRAP_AAD,
    DEVICE_WRAP_AAD: DEVICE_WRAP_AAD,
    RECORD_AAD_PREFIX: RECORD_AAD_PREFIX,
    RECORD_FORMAT_VERSION: RECORD_FORMAT_VERSION,
    TRUSTED_DEVICE_STORAGE_KEY: TRUSTED_DEVICE_STORAGE_KEY,
    LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY: LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY,
    LEGACY_TRUSTED_DEVICE_STORAGE_KEY: LEGACY_TRUSTED_DEVICE_STORAGE_KEY,
    REMEMBERED_ACCOUNT_STORAGE_KEY: REMEMBERED_ACCOUNT_STORAGE_KEY,
    TRUSTED_DEVICE_VERSION: TRUSTED_DEVICE_VERSION,
    REMEMBERED_ACCOUNT_VERSION: REMEMBERED_ACCOUNT_VERSION,
    LEGACY_KEY_STORAGE_KEY: LEGACY_KEY_STORAGE_KEY,
    LEGACY_PBKDF2_ITERATIONS: LEGACY_PBKDF2_ITERATIONS,
    getCrypto: getCrypto,
    isAvailable: isAvailable,
    utf8Bytes: utf8Bytes,
    bytesToHex: bytesToHex,
    hexToBytes: hexToBytes,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    randomIv: randomIv,
    generateSalt: generateSalt,
    generateSecretKey: generateSecretKey,
    formatSecretKey: formatSecretKey,
    normalizeSecretKey: normalizeSecretKey,
    normalizeAccountEmail: normalizeAccountEmail,
    deriveKek: deriveKek,
    createVaultEnvelope: createVaultEnvelope,
    rewrapVaultEnvelope: rewrapVaultEnvelope,
    unwrapDek: unwrapDek,
    isValidDeviceId: isValidDeviceId,
    generateDeviceId: generateDeviceId,
    isValidDeviceMarker: isValidDeviceMarker,
    isValidRememberedAccount: isValidRememberedAccount,
    createRememberedAccount: createRememberedAccount,
    encryptRecord: encryptRecord,
    decryptRecord: decryptRecord,
    generateRecordId: generateRecordId,
    sha256Hex: sha256Hex,
    vaultFingerprint: vaultFingerprint,
    createLegacyTrustedDeviceRecord: createLegacyTrustedDeviceRecord,
    isValidLegacyTrustedDeviceRecord: isValidLegacyTrustedDeviceRecord,
    unwrapLegacyTrustedDek: unwrapLegacyTrustedDek,
    legacyDeriveKey: legacyDeriveKey,
    // compatibility aliases for the legacy v2 helpers
    deriveKey: legacyDeriveKey,
    encryptJson: encryptJson,
    decryptJson: decryptJson,
  };
});
