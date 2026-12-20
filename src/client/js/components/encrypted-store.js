/**
 * In-memory decrypted record cache over `/api/records`.
 *
 * Loads every encrypted record page, decrypts it with the vault DEK, applies
 * the client upgrade chain, persists upgraded payloads, validates the full set
 * and then exposes records grouped by kind. Plaintext exists only in JS memory.
 */
define([
  '../api',
  '../util/crypto',
  '../util/records',
  '../util/upgrades',
], function (api, crypto, records, upgrades) {
  'use strict';

  var MAX_PUTS_PER_BATCH = 200;
  var MAX_DELETES_PER_BATCH = 500;
  var PAGE_LIMIT = 1000;

  var cache = {
    key: null,
    ready: false,
    /** @type {Record<string, {id: string, kind: string, payload: object}>} */
    records: {},
  };

  function storeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function chunk(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  function viewOf(record) {
    if (!record) return null;
    return Object.assign({ id: record.id }, clone(record.payload));
  }

  function requireKey() {
    if (!cache.key) throw storeError('VAULT_LOCKED', 'The encrypted vault is not unlocked.');
    return cache.key;
  }

  function listAllEnvelopes() {
    var envelopes = [];
    function page(cursor) {
      var params = { limit: PAGE_LIMIT };
      if (cursor) params.cursor = cursor;
      return api.records.list(params).then(function (data) {
        var items = (data && data.items) || [];
        envelopes = envelopes.concat(items);
        var next = data && data.nextCursor ? data.nextCursor : null;
        if (!next) return envelopes;
        return page(next);
      });
    }
    return page(null);
  }

  function normalizeEntry(entry, forcedKind) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw storeError('INVALID_RECORD', 'Record entry must be an object');
    }
    var kind = forcedKind || entry.kind;
    var fields;
    if (entry.payload && typeof entry.payload === 'object' && !Array.isArray(entry.payload)) {
      fields = clone(entry.payload);
      if (!kind) kind = fields.kind;
    } else {
      fields = clone(entry);
      kind = forcedKind || fields.kind;
    }
    var id = entry.id || fields.id || null;
    delete fields.id;
    delete fields.v;
    delete fields.kind;
    return { id: id, kind: kind, fields: fields };
  }

  function preparePut(entry, forcedKind) {
    var norm = normalizeEntry(entry, forcedKind);
    var id = norm.id || crypto.generateRecordId();
    var payload = Object.assign({ v: upgrades.CURRENT_RECORD_VERSION, kind: norm.kind }, norm.fields);
    records.validateRecord(norm.kind, payload, { id: id, version: upgrades.CURRENT_RECORD_VERSION });
    return { id: id, kind: norm.kind, payload: payload };
  }

  function candidateAll(putRecords, deletes) {
    var map = {};
    Object.keys(cache.records).forEach(function (id) {
      map[id] = { id: id, payload: cache.records[id].payload };
    });
    (deletes || []).forEach(function (id) {
      delete map[id];
    });
    putRecords.forEach(function (record) {
      map[record.id] = { id: record.id, payload: record.payload };
    });
    return Object.keys(map).map(function (id) {
      return { id: id, payload: map[id].payload };
    });
  }

  function applyCache(putRecords, deletes) {
    (deletes || []).forEach(function (id) {
      delete cache.records[id];
    });
    putRecords.forEach(function (record) {
      cache.records[record.id] = {
        id: record.id,
        kind: record.kind,
        payload: record.payload,
      };
    });
  }

  function encryptAll(putRecords) {
    var key = requireKey();
    var out = [];
    var chain = Promise.resolve();
    putRecords.forEach(function (record) {
      chain = chain.then(function () {
        return crypto.encryptRecord(record.id, record.payload, key).then(function (envelope) {
          out.push({ id: record.id, iv: envelope.iv, ciphertext: envelope.ciphertext });
        });
      });
    });
    return chain.then(function () {
      return out;
    });
  }

  /**
   * Load and decrypt every record, applying client format upgrades.
   * @param {CryptoKey} dekKey
   * @returns {Promise<{count: number}>}
   */
  function load(dekKey) {
    if (!dekKey) return Promise.reject(storeError('VAULT_LOCKED', 'The encrypted vault is not unlocked.'));
    return listAllEnvelopes().then(function (envelopes) {
      /** @type {Array<{id: string, payload: object, envelope: object}>} */
      var decrypted = [];
      var chain = Promise.resolve();
      envelopes.forEach(function (envelope) {
        chain = chain.then(function () {
          return crypto.decryptRecord(envelope.id, envelope, dekKey).then(function (payload) {
            var upgraded;
            try {
              upgraded = upgrades.runRecordUpgrades(envelope.id, payload);
            } catch (err) {
              throw err;
            }
            var nextPayload = upgraded.payload;
            try {
              records.validateRecord(nextPayload.kind, nextPayload, { id: envelope.id, version: upgrades.CURRENT_RECORD_VERSION });
            } catch (err) {
              if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') throw err;
              throw storeError('DATA_CORRUPT', 'Invalid record payload: ' + (err && err.message ? err.message : String(err)));
            }
            decrypted.push({
              id: envelope.id,
              payload: nextPayload,
              changed: upgraded.changed,
            });
          });
        });
      });

      return chain.then(function () {
        var allEntries = decrypted.map(function (item) {
          return { id: item.id, payload: item.payload };
        });
        try {
          records.validateAll(allEntries, { version: upgrades.CURRENT_RECORD_VERSION });
        } catch (err) {
          throw storeError('DATA_CORRUPT', err && err.message ? err.message : 'Encrypted data is damaged.');
        }

        var upgraded = decrypted.filter(function (item) {
          return item.changed;
        });
        if (upgraded.length === 0) {
          cache.key = dekKey;
          cache.ready = true;
          cache.records = {};
          decrypted.forEach(function (item) {
            cache.records[item.id] = {
              id: item.id,
              kind: item.payload.kind,
              payload: item.payload,
            };
          });
          return { count: decrypted.length };
        }

        // Re-encrypt and persist upgraded records before exposing data.
        var chain2 = Promise.resolve();
        var encrypted = [];
        upgraded.forEach(function (item) {
          chain2 = chain2.then(function () {
            return crypto.encryptRecord(item.id, item.payload, dekKey).then(function (env) {
              encrypted.push({ id: item.id, iv: env.iv, ciphertext: env.ciphertext });
            });
          });
        });
        return chain2
          .then(function () {
            return Promise.all(
              chunk(encrypted, MAX_PUTS_PER_BATCH).map(function (puts) {
                return api.records.batch({ puts: puts, deletes: [] });
              })
            );
          })
          .then(function () {
            cache.key = dekKey;
            cache.ready = true;
            cache.records = {};
            decrypted.forEach(function (item) {
              cache.records[item.id] = {
                id: item.id,
                kind: item.payload.kind,
                payload: item.payload,
              };
            });
            return { count: decrypted.length };
          });
      });
    });
  }

  /**
   * Initialise the store as an empty unlocked cache (fresh vault creation).
   * @param {CryptoKey} dekKey
   */
  function initEmpty(dekKey) {
    cache.key = dekKey || null;
    cache.ready = !!dekKey;
    cache.records = {};
  }

  function isReady() {
    return cache.ready && !!cache.key;
  }

  /**
   * @param {string} kind
   * @returns {Array<object>} records as `{id, v, kind, ...fields}`
   */
  function getAll(kind) {
    var out = [];
    Object.keys(cache.records).forEach(function (id) {
      var record = cache.records[id];
      if (!kind || record.kind === kind) out.push(viewOf(record));
    });
    return out;
  }

  /**
   * @param {string} id
   * @returns {object|null}
   */
  function get(id) {
    return viewOf(cache.records[id]);
  }

  /**
   * High-level batch write: validate, encrypt, chunk via `/api/records/batch`,
   * roll back written puts on failure, update cache after success.
   * @param {{puts?: Array<object>, deletes?: string[]}} batch
   * @returns {Promise<{put: number, deleted: number}>}
   */
  function applyBatch(batch) {
    var input = batch || {};
    var putInputs = Array.isArray(input.puts) ? input.puts : [];
    var deletes = Array.isArray(input.deletes) ? input.deletes.slice() : [];

    if (putInputs.length === 0 && deletes.length === 0) return Promise.resolve({ put: 0, deleted: 0 });

    var prepared;
    try {
      requireKey();
      prepared = putInputs.map(function (entry) {
        return preparePut(entry);
      });
      var candidate = candidateAll(prepared, deletes);
      try {
        records.validateAll(candidate, { version: upgrades.CURRENT_RECORD_VERSION });
      } catch (err) {
        if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') throw err;
        throw storeError('DATA_CORRUPT', err && err.message ? err.message : 'Invalid record set.');
      }
    } catch (err) {
      return Promise.reject(err);
    }

    var encrypted;
    return encryptAll(prepared)
      .then(function (puts) {
        encrypted = puts;
        var written = [];
        var chain = Promise.resolve();
        chunk(encrypted, MAX_PUTS_PER_BATCH).forEach(function (chunkPuts) {
          chain = chain.then(function () {
            return api.records.batch({ puts: chunkPuts, deletes: [] }).then(function () {
              chunkPuts.forEach(function (put) {
                written.push(put.id);
              });
            });
          });
        });
        return chain
          .then(function () {
            return Promise.all(
              chunk(deletes, MAX_DELETES_PER_BATCH).map(function (ids) {
                return api.records.batch({ puts: [], deletes: ids });
              })
            );
          })
          .catch(function (err) {
            if (!written.length) throw err;
            return Promise.all(
              chunk(written, MAX_PUTS_PER_BATCH).map(function (ids) {
                return api.records.batch({ puts: [], deletes: ids }).catch(function () {});
              })
            ).then(function () {
              throw err;
            });
          });
      })
      .then(function () {
        applyCache(prepared, deletes);
        return { put: prepared.length, deleted: deletes.length };
      });
  }

  /**
   * Save one record (generate an id when new) via PUT.
   * @param {string} kind
   * @param {object} data
   * @returns {Promise<object>}
   */
  function save(kind, data) {
    var prepared;
    try {
      requireKey();
      var norm = normalizeEntry(data, kind);
      var id = norm.id || crypto.generateRecordId();
      var payload = Object.assign({ v: upgrades.CURRENT_RECORD_VERSION, kind: kind }, norm.fields);
      records.validateRecord(kind, payload, { id: id, version: upgrades.CURRENT_RECORD_VERSION });
      try {
        records.validateAll(candidateAll([{ id: id, kind: kind, payload: payload }], []), { version: upgrades.CURRENT_RECORD_VERSION });
      } catch (err) {
        if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') throw err;
        throw storeError('DATA_CORRUPT', err && err.message ? err.message : 'Invalid record set.');
      }
      prepared = { id: id, kind: kind, payload: payload };
    } catch (err) {
      return Promise.reject(err);
    }
    return crypto.encryptRecord(prepared.id, prepared.payload, cache.key).then(function (envelope) {
      return api.records.put({
        id: prepared.id,
        iv: envelope.iv,
        ciphertext: envelope.ciphertext,
      }).then(function () {
        applyCache([prepared], []);
        return viewOf({
          id: prepared.id,
          kind: prepared.kind,
          payload: prepared.payload,
        });
      });
    });
  }

  /**
   * Save many records of one kind via chunked batch calls.
   * @param {string} kind
   * @param {Array<object>} items
   * @returns {Promise<object>}
   */
  function saveMany(kind, items) {
    var puts = (items || []).map(function (item) {
      return { kind: kind, id: item && item.id, payload: item };
    });
    return applyBatch({ puts: puts, deletes: [] });
  }

  /**
   * Write records of mixed kinds as one high-level batch.
   * @param {Array<object>} list
   * @returns {Promise<object>}
   */
  function saveRecords(list) {
    return applyBatch({ puts: list || [], deletes: [] });
  }

  /**
   * @param {string} id
   * @returns {Promise<void>}
   */
  function remove(id) {
    return api.records.delete({ id: id }).then(function () {
      delete cache.records[id];
    });
  }

  /**
   * @param {string[]} ids
   * @returns {Promise<object>}
   */
  function removeMany(ids) {
    var list = (ids || []).slice();
    if (list.length === 0) return Promise.resolve({ put: 0, deleted: 0 });
    return Promise.all(
      chunk(list, MAX_DELETES_PER_BATCH).map(function (chunkIds) {
        return api.records.batch({ puts: [], deletes: chunkIds });
      })
    ).then(function () {
      list.forEach(function (id) {
        delete cache.records[id];
      });
      return { put: 0, deleted: list.length };
    });
  }

  function clear() {
    cache.key = null;
    cache.ready = false;
    cache.records = {};
  }

  function count() {
    return Object.keys(cache.records).length;
  }

  return {
    MAX_PUTS_PER_BATCH: MAX_PUTS_PER_BATCH,
    MAX_DELETES_PER_BATCH: MAX_DELETES_PER_BATCH,
    load: load,
    initEmpty: initEmpty,
    isReady: isReady,
    getAll: getAll,
    get: get,
    save: save,
    saveMany: saveMany,
    saveRecords: saveRecords,
    applyBatch: applyBatch,
    remove: remove,
    removeMany: removeMany,
    clear: clear,
    count: count,
  };
});
