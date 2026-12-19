/**
 * WebCrypto helpers for the password-derived redaction vault (009.1).
 *
 * The vault key is derived from the account password with PBKDF2-SHA-256 and a
 * random per-vault salt, yielding a non-extractable AES-256-GCM CryptoKey that
 * lives only in JS memory.
 */
define(function () {
  'use strict';

  var IV_BYTES = 12;
  var KEY_BYTES = 32;
  var SALT_BYTES = 16;
  var PBKDF2_ITERATIONS = 600000;

  /** @returns {Crypto|null} */
  function getCrypto() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto) return globalThis.crypto;
    return null;
  }

  /**
   * @returns {Crypto}
   * @throws {Error} with `code = 'CRYPTO_UNAVAILABLE'`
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

  /**
   * Whether WebCrypto `crypto.subtle` is usable in this environment.
   * @returns {boolean}
   */
  function isAvailable() {
    var api = getCrypto();
    return !!(api && api.subtle);
  }

  /**
   * Encode bytes as standard base64.
   * @param {Uint8Array} bytes
   * @returns {string}
   */
  function bytesToBase64(bytes) {
    var binary = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      var slice = bytes.subarray(i, i + chunk);
      binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
  }

  /**
   * Decode standard base64 into bytes.
   * @param {string} value
   * @returns {Uint8Array}
   */
  function base64ToBytes(value) {
    var binary = atob(String(value));
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  /**
   * Generate a fresh random 12-byte AES-GCM IV.
   * @returns {Uint8Array}
   */
  function randomIv() {
    var api = requireCrypto();
    return api.getRandomValues(new Uint8Array(IV_BYTES));
  }

  /**
   * Generate a random 16-byte KDF salt as standard base64.
   * @returns {string}
   */
  function generateSalt() {
    var api = requireCrypto();
    var bytes = new Uint8Array(SALT_BYTES);
    api.getRandomValues(bytes);
    return bytesToBase64(bytes);
  }

  /**
   * Derive a non-extractable AES-256-GCM key from a password with PBKDF2.
   * @param {string} password
   * @param {string|Uint8Array} salt base64 salt string (or raw bytes)
   * @param {number} [iterations=PBKDF2_ITERATIONS]
   * @returns {Promise<CryptoKey>}
   */
  function deriveKey(password, salt, iterations) {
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
    var rounds = iterations === undefined || iterations === null ? PBKDF2_ITERATIONS : iterations;
    var passwordBytes = new TextEncoder().encode(String(password === undefined || password === null ? '' : password));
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
   * Encrypt a JSON-serialisable value with a fresh random IV.
   * @param {unknown} value
   * @param {CryptoKey} key non-extractable AES-GCM key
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
    var plaintext = new TextEncoder().encode(JSON.stringify(value));
    return api.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, plaintext).then(function (cipher) {
      return {
        iv: bytesToBase64(iv),
        ciphertext: bytesToBase64(new Uint8Array(cipher)),
      };
    });
  }

  /**
   * Decrypt an AES-GCM envelope and parse its JSON payload.
   * @param {{iv: string, ciphertext: string}} envelope
   * @param {CryptoKey} key non-extractable AES-GCM key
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
    return api.subtle
      .decrypt({ name: 'AES-GCM', iv: iv }, key, ciphertext)
      .then(function (plain) {
        return JSON.parse(new TextDecoder().decode(plain));
      });
  }

  return {
    IV_BYTES: IV_BYTES,
    KEY_BYTES: KEY_BYTES,
    SALT_BYTES: SALT_BYTES,
    PBKDF2_ITERATIONS: PBKDF2_ITERATIONS,
    getCrypto: getCrypto,
    isAvailable: isAvailable,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    randomIv: randomIv,
    generateSalt: generateSalt,
    deriveKey: deriveKey,
    encryptJson: encryptJson,
    decryptJson: decryptJson,
  };
});
