/**
 * The single network surface for the frontend.
 *
 * Every HTTP call the app makes goes through this module. `request()` unwraps
 * the `{ data }` envelope and rejects with a normalised `{ code, message }`.
 * Resource/action names mirror the REST API 1:1: session, passkeys, vault,
 * records, migration.
 */
define(function () {
  'use strict';

  /** @type {Function|null} */
  var unauthenticatedHandler = null;
  /** @type {Function|null} */
  var activityHandler = null;

  /**
   * Register the callback invoked when any API call returns
   * `401 UNAUTHENTICATED` or `401 SESSION_FORGOTTEN`; receives the code.
   * @param {Function} fn
   */
  function onUnauthenticated(fn) {
    unauthenticatedHandler = fn;
  }

  /**
   * Register (or clear with null) the callback invoked after a successful
   * user-driven request. Status polls/heartbeat/login/logout/setup are
   * excluded. Intended for the idle tracker.
   * @param {Function|null} fn
   * @returns {function(): void} unregister
   */
  function onActivity(fn) {
    activityHandler = typeof fn === 'function' ? fn : null;
    return function () {
      if (activityHandler === fn) activityHandler = null;
    };
  }

  /**
   * @param {string} method
   * @param {string} path
   * @returns {boolean}
   */
  function countsAsActivity(method, path) {
    var pathname = String(path || '').split('?')[0];
    if (method === 'GET' && pathname === '/api/session') return false;
    if (
      method === 'POST' &&
      (pathname === '/api/session/activity' ||
        pathname === '/api/session/logout' ||
        pathname === '/api/session/login' ||
        pathname === '/api/session/setup' ||
        pathname === '/api/session/passkey/options' ||
        pathname === '/api/session/passkey/verify' ||
        pathname === '/api/session/recovery/login')
    ) {
      return false;
    }
    return true;
  }

  /**
   * @param {string} method
   * @param {string} path
   */
  function notifyActivity(method, path) {
    if (!activityHandler || !countsAsActivity(method, path)) return;
    try {
      activityHandler();
    } catch (err) {
      /* listener errors must not break requests */
    }
  }

  /**
   * Perform an HTTP request against the API.
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   * @returns {Promise<any>}
   */
  function request(method, path, body) {
    var options = { method: method, credentials: 'same-origin' };
    if (body !== undefined) {
      options.headers = { 'content-type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    return fetch(path, options).then(function (res) {
      if (res.status === 204) {
        notifyActivity(method, path);
        return null;
      }
      return res.text().then(function (text) {
        var payload = null;
        if (text) {
          try {
            payload = JSON.parse(text);
          } catch (err) {
            payload = null;
          }
        }
        if (!res.ok) {
          var error = (payload && payload.error) || { code: 'HTTP_' + res.status, message: res.statusText };
          if (
            (error.code === 'UNAUTHENTICATED' || error.code === 'SESSION_FORGOTTEN') &&
            unauthenticatedHandler
          ) {
            unauthenticatedHandler(error.code);
          }
          var rejection = new Error(error.message);
          rejection.code = error.code;
          rejection.details = error.details;
          return Promise.reject(rejection);
        }
        notifyActivity(method, path);
        return payload ? payload.data : null;
      });
    });
  }

  function queryString(params) {
    var parts = [];
    Object.keys(params || {}).forEach(function (key) {
      if (params[key] === undefined || params[key] === null) return;
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(params[key]));
    });
    return parts.length ? '?' + parts.join('&') : '';
  }

  function browserUserAgent() {
    try {
      if (typeof navigator !== 'undefined' && navigator && typeof navigator.userAgent === 'string') {
        return navigator.userAgent.slice(0, 512);
      }
    } catch (err) {
      /* ignore */
    }
    return '';
  }

  var session = {
    get: function () {
      return request('GET', '/api/session');
    },
    /** @param {{email: string, password: string, invite: string}} payload */
    setup: function (payload) {
      return request('POST', '/api/session/setup', {
        email: payload.email,
        password: payload.password,
        invite: payload && payload.invite !== undefined ? payload.invite : '',
        userAgent:
          payload && typeof payload.userAgent === 'string' ? payload.userAgent : browserUserAgent(),
      });
    },
    /** @param {{email: string, password: string}} payload */
    login: function (payload) {
      return request('POST', '/api/session/login', {
        email: payload.email,
        password: payload.password,
        userAgent:
          payload && typeof payload.userAgent === 'string' ? payload.userAgent : browserUserAgent(),
      });
    },
    logout: function () {
      return request('POST', '/api/session/logout');
    },
    /** @param {{password: string}} payload */
    verify: function (payload) {
      return request('POST', '/api/session/verify', { password: payload.password });
    },
    activity: function () {
      return request('POST', '/api/session/activity');
    },
    /** @param {{email: string}} payload */
    passkeyOptions: function (payload) {
      return request('POST', '/api/session/passkey/options', {
        email: payload && payload.email !== undefined ? payload.email : '',
      });
    },
    /** @param {{challengeId: string, response: object}} payload */
    passkeyVerify: function (payload) {
      return request('POST', '/api/session/passkey/verify', {
        challengeId: payload.challengeId,
        response: payload.response,
      });
    },
    /** @param {{code: string}} payload */
    recoveryLogin: function (payload) {
      return request('POST', '/api/session/recovery/login', { code: payload.code });
    },
  };

  var passkeys = {
    list: function () {
      return request('GET', '/api/passkeys');
    },
    /** @param {{currentPassword?: string, stepUpToken?: string}} [payload] */
    registerOptions: function (payload) {
      var source = payload || {};
      var body = {};
      if (source.currentPassword !== undefined) body.currentPassword = source.currentPassword;
      if (source.stepUpToken !== undefined) body.stepUpToken = source.stepUpToken;
      return request('POST', '/api/passkeys/register/options', body);
    },
    /** @param {{challengeId: string, response: object, name: string}} payload */
    registerVerify: function (payload) {
      return request('POST', '/api/passkeys/register/verify', {
        challengeId: payload.challengeId,
        response: payload.response,
        name: payload.name,
      });
    },
    /** @param {{id: number, stepUpToken?: string, newPassword?: string}} payload */
    delete: function (payload) {
      var body = {};
      if (payload && payload.stepUpToken !== undefined) body.stepUpToken = payload.stepUpToken;
      if (payload && payload.newPassword !== undefined) body.newPassword = payload.newPassword;
      return request('DELETE', '/api/passkeys/' + encodeURIComponent(payload.id), body);
    },
    /** @param {{stepUpToken?: string}} [payload] */
    regenerateRecoveryCodes: function (payload) {
      var body = {};
      if (payload && payload.stepUpToken !== undefined) body.stepUpToken = payload.stepUpToken;
      return request('POST', '/api/passkeys/recovery-codes/regenerate', body);
    },
    stepUpOptions: function () {
      return request('POST', '/api/passkeys/step-up/options', {});
    },
    /** @param {{challengeId: string, response: object}} payload */
    stepUpVerify: function (payload) {
      return request('POST', '/api/passkeys/step-up/verify', {
        challengeId: payload.challengeId,
        response: payload.response,
      });
    },
  };

  var account = {
    /** @param {{minutes: number|null}} payload */
    setIdleTimeout: function (payload) {
      return request('PUT', '/api/account/idle-timeout', { minutes: payload.minutes });
    },
    /** @param {{vault: object, stepUpToken?: string}|{currentPassword: string, newPassword: string, vault: object}} payload */
    changePassword: function (payload) {
      var v = payload.vault || {};
      var vault = {
        version: v.version,
        alg: v.alg,
        kdf: v.kdf,
        iterations: v.iterations,
        salt: v.salt,
        iv: v.iv,
        ciphertext: v.ciphertext,
      };
      var legacy =
        payload.currentPassword !== undefined || payload.newPassword !== undefined;
      if (legacy) {
        return request('POST', '/api/account/password', {
          currentPassword: payload.currentPassword,
          newPassword: payload.newPassword,
          vault: vault,
        });
      }
      var body = { vault: vault };
      if (payload.stepUpToken !== undefined) body.stepUpToken = payload.stepUpToken;
      return request('POST', '/api/account/password', body);
    },
    /** @param {{password: string}|{stepUpToken?: string}} payload */
    delete: function (payload) {
      if (payload && payload.password !== undefined) {
        return request('POST', '/api/account/delete', { password: payload.password });
      }
      var body = {};
      if (payload && payload.stepUpToken !== undefined) body.stepUpToken = payload.stepUpToken;
      return request('POST', '/api/account/delete', body);
    },
  };

  var sessions = {
    list: function () {
      return request('GET', '/api/sessions');
    },
    /** @param {{id: number}} payload */
    delete: function (payload) {
      return request('DELETE', '/api/sessions/' + encodeURIComponent(payload.id));
    },
  };

  var trustedDevices = {
    list: function () {
      return request('GET', '/api/trusted-devices');
    },
    /** @param {{id: string}} payload */
    status: function (payload) {
      return request('GET', '/api/trusted-devices/' + encodeURIComponent(payload.id));
    },
    /** @param {{id: string}} payload */
    register: function (payload) {
      return request('POST', '/api/trusted-devices', { id: payload.id });
    },
    /** @param {{id: string}} payload */
    associate: function (payload) {
      return request(
        'POST',
        '/api/trusted-devices/' + encodeURIComponent(payload.id) + '/associate',
        {}
      );
    },
    /** @param {{id: string}} payload */
    forget: function (payload) {
      return request('DELETE', '/api/trusted-devices/' + encodeURIComponent(payload.id));
    },
  };

  var vault = {
    get: function () {
      return request('GET', '/api/vault');
    },
    /** @param {{version:number,alg:string,kdf:string,iterations:number,salt:string,iv:string,ciphertext:string}} payload */
    save: function (payload) {
      return request('PUT', '/api/vault', {
        version: payload.version,
        alg: payload.alg,
        kdf: payload.kdf,
        iterations: payload.iterations,
        salt: payload.salt,
        iv: payload.iv,
        ciphertext: payload.ciphertext,
      });
    },
    /** @param {{email: string, password: string}} payload */
    reset: function (payload) {
      return request('POST', '/api/vault/reset', {
        email: payload.email,
        password: payload.password,
      });
    },
    /** @param {{stepUpToken?: string}} [payload] */
    resetPasskey: function (payload) {
      var body = {};
      if (payload && payload.stepUpToken !== undefined) body.stepUpToken = payload.stepUpToken;
      return request('POST', '/api/vault/reset/passkey', body);
    },
  };

  var records = {
    /** @param {{limit?: number, cursor?: string}} [payload] */
    list: function (payload) {
      return request('GET', '/api/records' + queryString(payload));
    },
    quota: function () {
      return request('GET', '/api/records/quota');
    },
    /** @param {{id: string}} payload */
    get: function (payload) {
      return request('GET', '/api/records/' + encodeURIComponent(payload.id));
    },
    /** @param {{id: string, iv: string, ciphertext: string}} payload */
    put: function (payload) {
      return request('PUT', '/api/records/' + encodeURIComponent(payload.id), {
        iv: payload.iv,
        ciphertext: payload.ciphertext,
      });
    },
    /** @param {{id: string}} payload */
    delete: function (payload) {
      return request('DELETE', '/api/records/' + encodeURIComponent(payload.id));
    },
    /** @param {{puts?: Array<object>, deletes?: string[]}} payload */
    batch: function (payload) {
      var source = payload || {};
      var body = {};
      if (source.puts !== undefined) body.puts = source.puts;
      if (source.deletes !== undefined) body.deletes = source.deletes;
      return request('POST', '/api/records/batch', body);
    },
  };

  var migration = {
    export: function () {
      return request('GET', '/api/migration/export');
    },
    finalize: function () {
      return request('POST', '/api/migration/finalize', {});
    },
  };

  return {
    request: request,
    onUnauthenticated: onUnauthenticated,
    onActivity: onActivity,
    session: session,
    passkeys: passkeys,
    account: account,
    sessions: sessions,
    trustedDevices: trustedDevices,
    vault: vault,
    records: records,
    migration: migration,
  };
});
