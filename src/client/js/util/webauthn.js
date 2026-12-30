/**
 * Browser WebAuthn helper (023): feature detection, options decoding,
 * credential creation/assertion and response serialization. Normalised errors:
 * WEBAUTHN_UNAVAILABLE, WEBAUTHN_CANCELLED, WEBAUTHN_FAILED.
 */
define(['../components/passkey-waiting'], function (passkeyWaiting) {
  'use strict';

  function makeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function isSupported() {
    try {
      return (
        typeof window !== 'undefined' &&
        !!window.PublicKeyCredential &&
        typeof navigator !== 'undefined' &&
        !!navigator &&
        !!navigator.credentials &&
        typeof navigator.credentials.create === 'function' &&
        typeof navigator.credentials.get === 'function'
      );
    } catch (err) {
      return false;
    }
  }

  function toBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (value && value.buffer instanceof ArrayBuffer) {
      return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
    }
    if (Array.isArray(value)) return new Uint8Array(value);
    return new Uint8Array(0);
  }

  function encodeBase64Url(value) {
    var bytes = toBytes(value);
    var binary = '';
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    var base64 = typeof btoa === 'function' ? btoa(binary) : '';
    var end = base64.length;
    while (end > 0 && base64.charAt(end - 1) === '=') end--;
    var out = '';
    for (var j = 0; j < end; j++) {
      var ch = base64.charAt(j);
      if (ch === '+') out += '-';
      else if (ch === '/') out += '_';
      else out += ch;
    }
    return out;
  }

  function decodeBase64Url(value) {
    var text = String(value == null ? '' : value)
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    while (text.length % 4 !== 0) text += '=';
    var binary = typeof atob === 'function' ? atob(text) : '';
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function decodeCredentialDescriptor(item) {
    if (!item) return item;
    var out = { type: item.type || 'public-key', id: decodeBase64Url(item.id) };
    if (item.transports !== undefined) out.transports = item.transports;
    return out;
  }

  function decodePublicKey(options) {
    var source = options || {};
    var out = {};
    Object.keys(source).forEach(function (key) {
      out[key] = source[key];
    });
    if (source.challenge !== undefined) out.challenge = decodeBase64Url(source.challenge);
    if (source.allowCredentials) {
      out.allowCredentials = source.allowCredentials.map(decodeCredentialDescriptor);
    }
    if (source.excludeCredentials) {
      out.excludeCredentials = source.excludeCredentials.map(decodeCredentialDescriptor);
    }
    if (source.user && source.user.id !== undefined) {
      out.user = {};
      Object.keys(source.user).forEach(function (key) {
        out.user[key] = source.user[key];
      });
      out.user.id = decodeBase64Url(source.user.id);
    }
    return out;
  }

  function normalizeError(err) {
    if (err && err.code && /^WEBAUTHN_/.test(err.code)) return err;
    var name = err && err.name ? String(err.name) : '';
    if (name === 'NotAllowedError' || name === 'AbortError') {
      return makeError('WEBAUTHN_CANCELLED', 'Passkey request was cancelled.');
    }
    if (name === 'NotSupportedError' || name === 'SecurityError') {
      return makeError('WEBAUTHN_FAILED', 'This passkey could not be used in this browser.');
    }
    return makeError('WEBAUTHN_FAILED', 'Passkey request failed.');
  }

  function serializeRegistration(credential) {
    var response = credential && credential.response ? credential.response : {};
    var transports;
    if (typeof response.getTransports === 'function') {
      try {
        var list = response.getTransports();
        if (Array.isArray(list)) transports = list.slice();
      } catch (err) {
        transports = undefined;
      }
    }
    var out = {
      id: credential && credential.id ? credential.id : '',
      rawId: encodeBase64Url(credential && (credential.rawId || credential.id)),
      type: (credential && credential.type) || 'public-key',
      response: {
        clientDataJSON: encodeBase64Url(response.clientDataJSON),
        attestationObject: encodeBase64Url(response.attestationObject),
      },
    };
    if (transports && transports.length) out.response.transports = transports;
    return out;
  }

  function serializeAssertion(credential) {
    var response = credential && credential.response ? credential.response : {};
    var out = {
      id: credential && credential.id ? credential.id : '',
      rawId: encodeBase64Url(credential && (credential.rawId || credential.id)),
      type: (credential && credential.type) || 'public-key',
      response: {
        clientDataJSON: encodeBase64Url(response.clientDataJSON),
        authenticatorData: encodeBase64Url(response.authenticatorData),
        signature: encodeBase64Url(response.signature),
      },
    };
    if (response.userHandle !== undefined && response.userHandle !== null) {
      out.response.userHandle = encodeBase64Url(response.userHandle);
    }
    return out;
  }

  function createCredential(publicKey) {
    if (!isSupported()) {
      return Promise.reject(
        makeError('WEBAUTHN_UNAVAILABLE', 'Passkeys are not supported in this browser.')
      );
    }
    var decoded = decodePublicKey(publicKey);
    var promise;
    try {
      promise = Promise.resolve(
        passkeyWaiting.withWaiting(function () {
          return navigator.credentials.create({ publicKey: decoded });
        })
      );
    } catch (err) {
      return Promise.reject(normalizeError(err));
    }
    return promise.then(
      function (credential) {
        if (!credential) {
          throw makeError('WEBAUTHN_FAILED', 'Passkey creation failed.');
        }
        return serializeRegistration(credential);
      },
      function (err) {
        throw normalizeError(err);
      }
    );
  }

  function getCredential(publicKey) {
    if (!isSupported()) {
      return Promise.reject(
        makeError('WEBAUTHN_UNAVAILABLE', 'Passkeys are not supported in this browser.')
      );
    }
    var decoded = decodePublicKey(publicKey);
    var promise;
    try {
      promise = Promise.resolve(
        passkeyWaiting.withWaiting(function () {
          return navigator.credentials.get({ publicKey: decoded });
        })
      );
    } catch (err) {
      return Promise.reject(normalizeError(err));
    }
    return promise.then(
      function (credential) {
        if (!credential) {
          throw makeError('WEBAUTHN_FAILED', 'Passkey sign-in failed.');
        }
        return serializeAssertion(credential);
      },
      function (err) {
        throw normalizeError(err);
      }
    );
  }

  return {
    isSupported: isSupported,
    encodeBase64Url: encodeBase64Url,
    decodeBase64Url: decodeBase64Url,
    createCredential: createCredential,
    getCredential: getCredential,
  };
});
