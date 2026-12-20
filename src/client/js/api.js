/**
 * The single network surface for the frontend.
 *
 * Every HTTP call the app makes goes through this module. `request()` unwraps
 * the `{ data }` envelope and rejects with a normalised `{ code, message }`.
 * Resource/action names mirror the REST API 1:1: session, vault, records,
 * migration.
 */
define(function () {
  'use strict';

  /** @type {Function|null} */
  var unauthenticatedHandler = null;

  /**
   * Register the callback invoked when any API call returns
   * `401 UNAUTHENTICATED` or `401 SESSION_FORGOTTEN`; receives the code.
   * @param {Function} fn
   */
  function onUnauthenticated(fn) {
    unauthenticatedHandler = fn;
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
      if (res.status === 204) return null;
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
          return Promise.reject({ code: error.code, message: error.message, details: error.details });
        }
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
    /** @param {{email: string, password: string}} payload */
    setup: function (payload) {
      return request('POST', '/api/session/setup', {
        email: payload.email,
        password: payload.password,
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
  };

  var sessions = {
    list: function () {
      return request('GET', '/api/sessions');
    },
    /** @param {{id: number}} payload */
    delete: function (payload) {
      return request('DELETE', '/api/sessions/' + encodeURIComponent(payload.id));
    },
    /** @param {{id: number}} payload */
    forget: function (payload) {
      return request('POST', '/api/sessions/' + encodeURIComponent(payload.id) + '/forget');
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
    reset: function () {
      return request('DELETE', '/api/vault');
    },
  };

  var records = {
    /** @param {{limit?: number, cursor?: string}} [payload] */
    list: function (payload) {
      return request('GET', '/api/records' + queryString(payload));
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
    session: session,
    sessions: sessions,
    vault: vault,
    records: records,
    migration: migration,
  };
});
