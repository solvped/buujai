/**
 * The single network surface for the frontend.
 *
 * Every HTTP call the app makes goes through this module. `request()` unwraps
 * the `{ data }` envelope and rejects with a normalised `{ code, message }`.
 * Resource/action names mirror the REST API 1:1.
 */
define(function () {
  'use strict';

  /** @type {Function|null} */
  var unauthenticatedHandler = null;

  /**
   * Register the callback invoked when any API call returns
   * `401 UNAUTHENTICATED`.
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
          if (error.code === 'UNAUTHENTICATED' && unauthenticatedHandler) {
            unauthenticatedHandler();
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

  var imports = {
    /** @param {{filename: string, content: string, encoding?: string}} payload */
    create: function (payload) {
      return request('POST', '/api/imports', payload);
    },
    /** @param {{id: number}} payload */
    get: function (payload) {
      return request('GET', '/api/imports/' + encodeURIComponent(payload.id));
    },
    /** @param {{id: number, record: number, content: string}} payload */
    record: function (payload) {
      return request(
        'POST',
        '/api/imports/' + encodeURIComponent(payload.id) + '/records/' + encodeURIComponent(payload.record),
        { content: payload.content }
      );
    },
    /** @param {{status?: string, limit?: number, offset?: number}} [payload] */
    list: function (payload) {
      return request('GET', '/api/imports' + queryString(payload));
    },
    /** @param {{id: number, content: string, options?: object, limit?: number, offset?: number}} payload */
    preview: function (payload) {
      return request('POST', '/api/imports/' + encodeURIComponent(payload.id) + '/preview', {
        content: payload.content,
        options: payload.options,
        limit: payload.limit,
        offset: payload.offset,
      });
    },
    /** @param {{id: number, content: string, options?: object}} payload */
    commit: function (payload) {
      return request('POST', '/api/imports/' + encodeURIComponent(payload.id) + '/commit', {
        content: payload.content,
        options: payload.options,
      });
    },
    /** @param {{id: number}} payload */
    discard: function (payload) {
      return request('DELETE', '/api/imports/' + encodeURIComponent(payload.id));
    },
  };

  var tags = {
    /** @param {{withCounts?: boolean}} [payload] */
    list: function (payload) {
      return request('GET', '/api/tags' + queryString(payload));
    },
    /** @param {{id: number}} payload */
    get: function (payload) {
      return request('GET', '/api/tags/' + encodeURIComponent(payload.id));
    },
    /** @param {{name: string, color?: string}} payload */
    create: function (payload) {
      return request('POST', '/api/tags', { name: payload.name, color: payload.color });
    },
    /** @param {{id: number, name?: string, color?: string}} payload */
    update: function (payload) {
      return request('PUT', '/api/tags/' + encodeURIComponent(payload.id), {
        name: payload.name,
        color: payload.color,
      });
    },
    /** @param {{id: number, force?: boolean}} payload */
    delete: function (payload) {
      return request('DELETE', '/api/tags/' + encodeURIComponent(payload.id) + queryString({ force: payload.force }));
    },
    /** @param {{dryRun?: boolean}} [payload] */
    reapply: function (payload) {
      return request('POST', '/api/tags/reapply', { dryRun: payload ? payload.dryRun : undefined });
    },
    /** @param {{id: number, targetId: number, dryRun?: boolean, limit?: number}} payload */
    merge: function (payload) {
      return request('POST', '/api/tags/' + encodeURIComponent(payload.id) + '/merge', {
        targetId: payload.targetId,
        dryRun: payload.dryRun,
        limit: payload.limit,
      });
    },
  };

  var tagRules = {
    /** @param {{enabled?: boolean, withCounts?: boolean}} [payload] */
    list: function (payload) {
      return request('GET', '/api/tag-rules' + queryString(payload));
    },
    /** @param {{id: number}} payload */
    get: function (payload) {
      return request('GET', '/api/tag-rules/' + encodeURIComponent(payload.id));
    },
    /** @param {object} payload */
    create: function (payload) {
      return request('POST', '/api/tag-rules', stripId(payload));
    },
    /** @param {object} payload */
    update: function (payload) {
      return request('PUT', '/api/tag-rules/' + encodeURIComponent(payload.id), stripId(payload));
    },
    /** @param {{id: number}} payload */
    delete: function (payload) {
      return request('DELETE', '/api/tag-rules/' + encodeURIComponent(payload.id));
    },
    /** @param {{ids: number[]}} payload */
    reorder: function (payload) {
      return request('POST', '/api/tag-rules/reorder', { ids: payload.ids });
    },
    /** @param {{change: object, limit?: number}} payload */
    simulate: function (payload) {
      return request('POST', '/api/tag-rules/simulate', { change: payload.change, limit: payload.limit });
    },
  };

  var transactions = {
    /** @param {{year?: number, month?: number, tagIds?: number[]|string, untagged?: boolean, q?: string, limit?: number, offset?: number}} [payload] */
    list: function (payload) {
      var params = {};
      var source = payload || {};
      ['year', 'month', 'untagged', 'q', 'limit', 'offset'].forEach(function (key) {
        if (source[key] !== undefined && source[key] !== null) params[key] = source[key];
      });
      if (source.tagIds !== undefined && source.tagIds !== null) {
        params.tagIds = Array.isArray(source.tagIds) ? source.tagIds.join(',') : source.tagIds;
      }
      return request('GET', '/api/transactions' + queryString(params));
    },
    /** @param {{id: number}} payload */
    get: function (payload) {
      return request('GET', '/api/transactions/' + encodeURIComponent(payload.id));
    },
    /** @param {{id: number, tagIds: number[]}} payload */
    setTags: function (payload) {
      return request('PUT', '/api/transactions/' + encodeURIComponent(payload.id) + '/tags', {
        tagIds: payload.tagIds,
      });
    },
    /** @param {{id: number, occurredOn: string, title: string, amountMinor: number}} payload */
    update: function (payload) {
      return request('PUT', '/api/transactions/' + encodeURIComponent(payload.id), {
        occurredOn: payload.occurredOn,
        title: payload.title,
        amountMinor: payload.amountMinor,
      });
    },
    /** @param {{id: number}} payload */
    delete: function (payload) {
      return request('DELETE', '/api/transactions/' + encodeURIComponent(payload.id));
    },
    /** @param {{ids: number[]}} payload */
    bulkDelete: function (payload) {
      return request('POST', '/api/transactions/bulk-delete', { ids: payload.ids });
    },
    /** @param {{updates: Array<{id: number, title: string}>}} payload */
    updateTitles: function (payload) {
      return request('POST', '/api/transactions/update-titles', { updates: payload.updates });
    },
  };

  var redactionRules = {
    get: function () {
      return request('GET', '/api/redaction-rules');
    },
    /** @param {{version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}} payload */
    save: function (payload) {
      return request('PUT', '/api/redaction-rules', {
        version: payload.version,
        alg: payload.alg,
        kdf: payload.kdf,
        iterations: payload.iterations,
        salt: payload.salt,
        iv: payload.iv,
        ciphertext: payload.ciphertext,
      });
    },
    delete: function () {
      return request('DELETE', '/api/redaction-rules');
    },
  };

  var reports = {
    years: function () {
      return request('GET', '/api/reports/years');
    },
    /** @param {{year: number, tags?: string, untagged?: string|boolean}} payload */
    yearly: function (payload) {
      return request('GET', '/api/reports/yearly' + queryString(payload));
    },
    /** @param {{year: number, month: number, tags?: string, untagged?: string|boolean, limit?: number, offset?: number}} payload */
    monthly: function (payload) {
      return request('GET', '/api/reports/monthly' + queryString(payload));
    },
  };

  var session = {
    get: function () {
      return request('GET', '/api/session');
    },
    /** @param {{email: string, password: string}} payload */
    setup: function (payload) {
      return request('POST', '/api/session/setup', { email: payload.email, password: payload.password });
    },
    /** @param {{email: string, password: string}} payload */
    login: function (payload) {
      return request('POST', '/api/session/login', { email: payload.email, password: payload.password });
    },
    logout: function () {
      return request('POST', '/api/session/logout');
    },
    /** @param {{password: string}} payload */
    verify: function (payload) {
      return request('POST', '/api/session/verify', { password: payload.password });
    },
  };

  /** @param {object} payload @returns {object} */
  function stripId(payload) {
    var copy = {};
    Object.keys(payload).forEach(function (key) {
      if (key !== 'id') copy[key] = payload[key];
    });
    return copy;
  }

  return {
    request: request,
    onUnauthenticated: onUnauthenticated,
    session: session,
    imports: imports,
    tags: tags,
    tagRules: tagRules,
    transactions: transactions,
    reports: reports,
    redactionRules: redactionRules,
  };
});
