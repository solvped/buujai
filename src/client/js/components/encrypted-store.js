/**
 * In-memory decrypted record cache over `/api/records`.
 *
 * Loads every encrypted record page, decrypts it with the vault DEK (bounded
 * concurrency), applies the client upgrade chain, persists upgraded payloads,
 * validates the full set and then exposes cached read-only views plus
 * per-kind ordered arrays and an incremental validation index. Plaintext exists
 * only in JS memory.
 */
define([
  '../api',
  '../util/crypto',
  '../util/records',
  '../util/upgrades',
  '../util/record-index',
], function (api, crypto, records, upgrades, recordIndex) {
  'use strict';

  var MAX_PUTS_PER_BATCH = 200;
  var MAX_DELETES_PER_BATCH = 500;
  var PAGE_LIMIT = 1000;
  var STORE_IO_CONCURRENCY = 8;

  var cache = {
    key: null,
    ready: false,
    /** @type {Record<string, {id: string, kind: string, payload: object}>} */
    records: {},
    /** @type {Record<string, object>} */
    views: {},
    /** @type {Record<string, Array<object>>} */
    byKind: {},
    /** @type {Record<string, Record<string, number>>} */
    byKindPos: {},
    /** @type {object|null} */
    index: null,
    size: 0,
  };

  /** @type {object|null} */
  var lastLoadStats = null;
  /** @type {object|null} */
  var lastWriteStats = null;

  /**
   * Monotonic clock for the benchmark timing hooks. Wrapped so a missing or
   * broken `performance` can never change store behaviour.
   * @returns {number}
   */
  function nowMs() {
    try {
      return typeof performance !== 'undefined' && performance && typeof performance.now === 'function'
        ? performance.now()
        : 0;
    } catch (err) {
      return 0;
    }
  }

  function storeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function hasOwn(target, key) {
    return Object.prototype.hasOwnProperty.call(target, key);
  }

  function chunk(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  /**
   * Build a cached read-only view (shallow projection of the payload).
   * @param {{id: string, payload: object}} record
   * @returns {object}
   */
  function makeView(record) {
    return Object.assign({ id: record.id }, record.payload);
  }

  /**
   * Reset records/views/byKind/index and size to an empty store state.
   */
  function resetCacheStorage() {
    cache.records = {};
    cache.views = {};
    cache.byKind = {};
    cache.byKindPos = {};
    cache.index = recordIndex.create({});
    cache.size = 0;
  }

  function requireKey() {
    if (!cache.key) throw storeError('VAULT_LOCKED', 'The encrypted vault is not unlocked.');
    return cache.key;
  }

  function listAllEnvelopes(stats) {
    var envelopes = [];
    function page(cursor) {
      var params = { limit: PAGE_LIMIT };
      if (cursor) params.cursor = cursor;
      return api.records.list(params).then(function (data) {
        if (stats) stats.pageCount += 1;
        var items = (data && data.items) || [];
        envelopes = envelopes.concat(items);
        var next = data && data.nextCursor ? data.nextCursor : null;
        if (!next) return envelopes;
        return page(next);
      });
    }
    return page(null);
  }

  /**
   * Bounded worker pool preserving input indexes and capturing per-item errors.
   * @template T, R
   * @param {Array<T>} items
   * @param {(index: number, item: T) => Promise<R>|R} worker
   * @returns {Promise<Array<{ok: true, value: R}|{ok: false, error: unknown}>>}
   */
  function runConcurrent(items, worker) {
    var values = new Array(items.length);
    var errors = Object.create(null);
    if (items.length === 0) return Promise.resolve({ values: values, errors: errors });
    var limit = Math.min(STORE_IO_CONCURRENCY, items.length);
    function processBatch(start) {
      if (start >= items.length) return Promise.resolve({ values: values, errors: errors });
      var end = Math.min(start + limit, items.length);
      var tasks = new Array(end - start);
      for (var i = start; i < end; i++) {
        var index = i;
        try {
          tasks[i - start] = Promise.resolve(worker(index, items[index]));
        } catch (err) {
          tasks[i - start] = Promise.reject(err);
        }
      }
      return Promise.allSettled(tasks).then(function (outcomes) {
        for (var j = 0; j < outcomes.length; j++) {
          var outcome = outcomes[j];
          if (outcome.status === 'fulfilled') values[start + j] = outcome.value;
          else errors[start + j] = outcome.reason;
        }
        return processBatch(end);
      });
    }
    return processBatch(0);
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

  /**
   * Size of the cache after applying deletes (first) then puts (last wins).
   * @param {Array<object>} putRecords
   * @param {string[]} deletes
   * @returns {number}
   */
  function resultingCount(putRecords, deletes) {
    var absent = Object.create(null);
    var delta = 0;
    (deletes || []).forEach(function (rawId) {
      var id = String(rawId);
      if (hasOwn(cache.records, id) && !absent[id]) {
        absent[id] = true;
        delta -= 1;
      }
    });
    var seenPut = Object.create(null);
    (putRecords || []).forEach(function (record) {
      var id = String(record.id);
      if (seenPut[id]) return;
      seenPut[id] = true;
      if (absent[id] || !hasOwn(cache.records, id)) delta += 1;
    });
    return cache.size + delta;
  }

  function appendViewToKind(kind, view) {
    var arr = cache.byKind[kind];
    if (!arr) {
      arr = [];
      cache.byKind[kind] = arr;
    }
    var pos = cache.byKindPos[kind];
    if (!pos) {
      pos = Object.create(null);
      cache.byKindPos[kind] = pos;
    }
    pos[view.id] = arr.length;
    arr.push(view);
  }

  function removeViewFromKind(kind, id) {
    var arr = cache.byKind[kind];
    if (!arr) return;
    var pos = cache.byKindPos[kind] || {};
    var idx = pos[id];
    if (idx === undefined || !arr[idx] || arr[idx].id !== id) return;
    arr.splice(idx, 1);
    delete pos[id];
    for (var i = idx; i < arr.length; i++) pos[arr[i].id] = i;
  }

  /**
   * Apply committed changes to cache.records/views/byKind/byKindPos/size.
   * @param {Array<object>} putRecords
   * @param {string[]} deletes
   */
  function applyCacheChanges(putRecords, deletes) {
    var deletedByKind = Object.create(null);
    (deletes || []).forEach(function (rawId) {
      var id = String(rawId);
      if (!hasOwn(cache.records, id)) return;
      var oldRecord = cache.records[id];
      delete cache.records[id];
      delete cache.views[id];
      cache.size -= 1;
      if (!deletedByKind[oldRecord.kind]) deletedByKind[oldRecord.kind] = Object.create(null);
      deletedByKind[oldRecord.kind][id] = true;
    });
    Object.keys(deletedByKind).forEach(function (kind) {
      var gone = deletedByKind[kind];
      var oldArr = cache.byKind[kind] || [];
      var next = [];
      var pos = Object.create(null);
      for (var i = 0; i < oldArr.length; i++) {
        var view = oldArr[i];
        if (gone[view.id]) continue;
        pos[view.id] = next.length;
        next.push(view);
      }
      cache.byKind[kind] = next;
      cache.byKindPos[kind] = pos;
    });
    (putRecords || []).forEach(function (record) {
      var id = String(record.id);
      var kind = record.kind;
      var oldRecord = hasOwn(cache.records, id) ? cache.records[id] : null;
      var oldKind = oldRecord ? oldRecord.kind : null;
      var view = makeView(record);
      if (!oldRecord) cache.size += 1;
      cache.records[id] = record;
      cache.views[id] = view;
      if (oldKind && oldKind !== kind) removeViewFromKind(oldKind, id);
      var arr = cache.byKind[kind];
      if (!arr) {
        arr = [];
        cache.byKind[kind] = arr;
      }
      var pos = cache.byKindPos[kind];
      if (!pos) {
        pos = Object.create(null);
        cache.byKindPos[kind] = pos;
      }
      var idx = pos[id];
      if (oldKind === kind && idx !== undefined && arr[idx] && arr[idx].id === id) {
        arr[idx] = view;
      } else {
        if (idx !== undefined && arr[idx] && arr[idx].id === id) {
          arr[idx] = view;
        } else {
          pos[id] = arr.length;
          arr.push(view);
        }
      }
    });
  }

  /**
   * Commit cache and index atomically after successful persistence.
   * @param {Array<object>} putRecords
   * @param {string[]} deletes
   */
  function commitCache(putRecords, deletes) {
    recordIndex.commit(cache.index, { puts: putRecords || [], deletes: deletes || [] });
    applyCacheChanges(putRecords || [], deletes || []);
  }

  /**
   * Encrypt changed records with bounded concurrency; preserves input order and
   * rejects with the lowest-index error.
   * @param {Array<{id: string, payload: object}>} putRecords
   * @returns {Promise<Array<{id: string, iv: string, ciphertext: string}>>}
   */
  function encryptAll(putRecords) {
    var key = requireKey();
    return runConcurrent(putRecords, function (index, record) {
      return crypto.encryptRecord(record.id, record.payload, key).then(function (envelope) {
        return { id: record.id, iv: envelope.iv, ciphertext: envelope.ciphertext };
      });
    }).then(function (outcome) {
      for (var i = 0; i < outcome.values.length; i++) {
        if (hasOwn(outcome.errors, i)) throw outcome.errors[i];
      }
      return outcome.values;
    });
  }

  function hydrateCache(dekKey, decrypted, stats) {
    var hydrateStarted = nowMs();
    cache.records = {};
    cache.views = {};
    cache.byKind = {};
    cache.byKindPos = {};
    cache.size = 0;
    decrypted.forEach(function (item) {
      var id = String(item.id);
      var record = { id: id, kind: item.payload.kind, payload: item.payload };
      var view = makeView(record);
      cache.records[id] = record;
      cache.views[id] = view;
      appendViewToKind(record.kind, view);
      cache.size += 1;
    });
    cache.index = recordIndex.create(cache.records);
    cache.key = dekKey;
    cache.ready = true;
    stats.hydrateMs += nowMs() - hydrateStarted;
  }

  /**
   * Load and decrypt every record, applying client format upgrades.
   * @param {CryptoKey} dekKey
   * @returns {Promise<{count: number}>}
   */
  function load(dekKey) {
    var totalStarted = nowMs();
    lastLoadStats = null;
    var stats = {
      totalMs: 0,
      fetchMs: 0,
      decryptMs: 0,
      validateRecordMs: 0,
      crossValidateMs: 0,
      hydrateMs: 0,
      upgradePersistMs: 0,
      recordCount: 0,
      pageCount: 0,
    };
    function finish(count) {
      stats.recordCount = count;
      stats.totalMs = nowMs() - totalStarted;
      lastLoadStats = stats;
    }
    if (!dekKey) return Promise.reject(storeError('VAULT_LOCKED', 'The encrypted vault is not unlocked.'));
    // A failed load must leave the store not ready with no partial cache.
    cache.key = null;
    cache.ready = false;
    resetCacheStorage();
    var fetchStarted = nowMs();
    return listAllEnvelopes(stats).then(function (envelopes) {
      stats.fetchMs = nowMs() - fetchStarted;
      var decryptStarted = nowMs();
      return runConcurrent(envelopes, function (index, envelope) {
        return crypto.decryptRecord(envelope.id, envelope, dekKey);
      }).then(function (decryptOutcome) {
        stats.decryptMs = nowMs() - decryptStarted;
        /** @type {Array<{id: string, payload: object, changed: boolean}>} */
        var decrypted = [];
        var validateStarted = nowMs();
        try {
          for (var i = 0; i < envelopes.length; i++) {
            if (hasOwn(decryptOutcome.errors, i)) throw decryptOutcome.errors[i];
            var envelope = envelopes[i];
            var payload = decryptOutcome.values[i];
            var upgraded;
            try {
              upgraded = upgrades.runRecordUpgrades(envelope.id, payload);
            } catch (err) {
              throw err;
            }
            var nextPayload = upgraded.payload;
            try {
              records.validateRecord(nextPayload.kind, nextPayload, {
                id: envelope.id,
                version: upgrades.CURRENT_RECORD_VERSION,
              });
            } catch (err) {
              if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') throw err;
              throw storeError(
                'DATA_CORRUPT',
                'Invalid record payload: ' + (err && err.message ? err.message : String(err))
              );
            }
            decrypted.push({
              id: envelope.id,
              payload: nextPayload,
              changed: upgraded.changed,
            });
          }
        } finally {
          stats.validateRecordMs += nowMs() - validateStarted;
        }

        var allEntries = decrypted.map(function (item) {
          return { id: item.id, payload: item.payload };
        });
        var crossStarted = nowMs();
        try {
          records.validateAll(allEntries, { version: upgrades.CURRENT_RECORD_VERSION });
        } catch (err) {
          stats.crossValidateMs += nowMs() - crossStarted;
          throw storeError('DATA_CORRUPT', err && err.message ? err.message : 'Encrypted data is damaged.');
        }
        stats.crossValidateMs += nowMs() - crossStarted;

        var upgradedList = decrypted.filter(function (item) {
          return item.changed;
        });
        if (upgradedList.length === 0) {
          hydrateCache(dekKey, decrypted, stats);
          finish(decrypted.length);
          return { count: decrypted.length };
        }

        // Re-encrypt and persist upgraded records before exposing data.
        var upgradeStarted = nowMs();
        return runConcurrent(upgradedList, function (index, item) {
          return crypto.encryptRecord(item.id, item.payload, dekKey).then(function (env) {
            return { id: item.id, iv: env.iv, ciphertext: env.ciphertext };
          });
        })
          .then(function (upgradeOutcome) {
            for (var j = 0; j < upgradedList.length; j++) {
              if (hasOwn(upgradeOutcome.errors, j)) throw upgradeOutcome.errors[j];
            }
            var batches = chunk(upgradeOutcome.values, MAX_PUTS_PER_BATCH);
            return runConcurrent(batches, function (index, puts) {
              return api.records.batch({ puts: puts, deletes: [] });
            });
          })
          .then(function (batchOutcome) {
            for (var j = 0; j < batchOutcome.values.length; j++) {
              if (hasOwn(batchOutcome.errors, j)) throw batchOutcome.errors[j];
            }
            stats.upgradePersistMs += nowMs() - upgradeStarted;
            hydrateCache(dekKey, decrypted, stats);
            finish(decrypted.length);
            return { count: decrypted.length };
          });
      });
    });
  }

  /**
   * Initialise the store as an empty unlocked cache (fresh vault creation).
   * @param {CryptoKey} [dekKey]
   */
  function initEmpty(dekKey) {
    cache.key = dekKey || null;
    cache.ready = !!dekKey;
    resetCacheStorage();
    lastLoadStats = null;
    lastWriteStats = null;
  }

  function isReady() {
    return cache.ready && !!cache.key;
  }

  /**
   * Cached read-only views for a kind (new array each call), or all views in
   * cache insertion order when `kind` is falsy.
   * @param {string} [kind]
   * @returns {Array<object>}
   */
  function getAll(kind) {
    if (!kind) {
      var all = [];
      Object.keys(cache.records).forEach(function (id) {
        all.push(cache.views[id]);
      });
      return all;
    }
    var arr = cache.byKind[kind];
    return arr ? arr.slice() : [];
  }

  /**
   * @param {string} id
   * @returns {object|null}
   */
  function get(id) {
    return hasOwn(cache.views, id) ? cache.views[id] : null;
  }

  /**
   * High-level batch write: validate incrementally, encrypt with bounded
   * concurrency, chunk via `/api/records/batch`, roll back written puts on
   * failure, update cache/views/index after success.
   * @param {{puts?: Array<object>, deletes?: string[]}} batch
   * @returns {Promise<{put: number, deleted: number}>}
   */
  function applyBatch(batch) {
    var totalStarted = nowMs();
    lastWriteStats = null;
    var stats = {
      totalMs: 0,
      validateMs: 0,
      encryptMs: 0,
      persistMs: 0,
      recordCount: 0,
      putCount: 0,
      deleteCount: 0,
    };
    var input = batch || {};
    var putInputs = Array.isArray(input.puts) ? input.puts : [];
    var deletes = Array.isArray(input.deletes) ? input.deletes.slice() : [];

    if (putInputs.length === 0 && deletes.length === 0) {
      stats.recordCount = cache.size;
      stats.totalMs = nowMs() - totalStarted;
      lastWriteStats = stats;
      return Promise.resolve({ put: 0, deleted: 0 });
    }

    var prepared;
    var validateStarted = nowMs();
    try {
      requireKey();
      prepared = putInputs.map(function (entry) {
        return preparePut(entry);
      });
      try {
        recordIndex.checkChanges(cache.index, { puts: prepared, deletes: deletes });
      } catch (err) {
        if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') throw err;
        throw storeError('DATA_CORRUPT', err && err.message ? err.message : 'Invalid record set.');
      }
      stats.recordCount = resultingCount(prepared, deletes);
      stats.putCount = prepared.length;
      stats.deleteCount = deletes.length;
    } catch (err) {
      return Promise.reject(err);
    } finally {
      stats.validateMs = nowMs() - validateStarted;
    }

    var encryptStarted = nowMs();
    return encryptAll(prepared)
      .then(function (puts) {
        stats.encryptMs = nowMs() - encryptStarted;
        var persistStarted = nowMs();
        var written = [];
        var chain = Promise.resolve();
        chunk(puts, MAX_PUTS_PER_BATCH).forEach(function (chunkPuts) {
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
          .then(function () {
            stats.persistMs = nowMs() - persistStarted;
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
        commitCache(prepared, deletes);
        stats.totalMs = nowMs() - totalStarted;
        lastWriteStats = stats;
        return { put: prepared.length, deleted: deletes.length };
      });
  }

  /**
   * Save one record (generate an id when new) via PUT.
   * @param {string} kind
   * @param {object} data
   * @returns {Promise<object>} cached read-only view
   */
  function save(kind, data) {
    var totalStarted = nowMs();
    lastWriteStats = null;
    var stats = {
      totalMs: 0,
      validateMs: 0,
      encryptMs: 0,
      persistMs: 0,
      recordCount: 0,
      putCount: 1,
      deleteCount: 0,
    };
    var prepared;
    var validateStarted = nowMs();
    try {
      requireKey();
      var norm = normalizeEntry(data, kind);
      var id = norm.id || crypto.generateRecordId();
      var payload = Object.assign({ v: upgrades.CURRENT_RECORD_VERSION, kind: kind }, norm.fields);
      records.validateRecord(kind, payload, { id: id, version: upgrades.CURRENT_RECORD_VERSION });
      prepared = { id: id, kind: kind, payload: payload };
      try {
        recordIndex.checkChanges(cache.index, { puts: [prepared], deletes: [] });
      } catch (err) {
        if (err && err.code === 'UNSUPPORTED_RECORD_VERSION') throw err;
        throw storeError('DATA_CORRUPT', err && err.message ? err.message : 'Invalid record set.');
      }
      stats.recordCount = resultingCount([prepared], []);
    } catch (err) {
      return Promise.reject(err);
    } finally {
      stats.validateMs = nowMs() - validateStarted;
    }
    var encryptStarted = nowMs();
    return crypto.encryptRecord(prepared.id, prepared.payload, cache.key).then(function (envelope) {
      stats.encryptMs = nowMs() - encryptStarted;
      var persistStarted = nowMs();
      return api.records.put({
        id: prepared.id,
        iv: envelope.iv,
        ciphertext: envelope.ciphertext,
      }).then(function () {
        stats.persistMs = nowMs() - persistStarted;
        commitCache([prepared], []);
        stats.totalMs = nowMs() - totalStarted;
        lastWriteStats = stats;
        return cache.views[prepared.id];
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
    var totalStarted = nowMs();
    lastWriteStats = null;
    var idKey = String(id);
    var existed = hasOwn(cache.records, idKey);
    var recordCount = cache.size - (existed ? 1 : 0);
    var persistStarted = nowMs();
    return api.records.delete({ id: id }).then(function () {
      var persistMs = nowMs() - persistStarted;
      commitCache([], [id]);
      lastWriteStats = {
        totalMs: nowMs() - totalStarted,
        validateMs: 0,
        encryptMs: 0,
        persistMs: persistMs,
        recordCount: recordCount,
        putCount: 0,
        deleteCount: 1,
      };
    });
  }

  /**
   * @param {string[]} ids
   * @returns {Promise<object>}
   */
  function removeMany(ids) {
    var totalStarted = nowMs();
    lastWriteStats = null;
    var list = (ids || []).slice();
    if (list.length === 0) {
      lastWriteStats = {
        totalMs: nowMs() - totalStarted,
        validateMs: 0,
        encryptMs: 0,
        persistMs: 0,
        recordCount: cache.size,
        putCount: 0,
        deleteCount: 0,
      };
      return Promise.resolve({ put: 0, deleted: 0 });
    }
    var existing = Object.create(null);
    list.forEach(function (id) {
      var idKey = String(id);
      if (hasOwn(cache.records, idKey)) existing[idKey] = true;
    });
    var recordCount = cache.size - Object.keys(existing).length;
    var persistStarted = nowMs();
    return Promise.all(
      chunk(list, MAX_DELETES_PER_BATCH).map(function (chunkIds) {
        return api.records.batch({ puts: [], deletes: chunkIds });
      })
    ).then(function () {
      var persistMs = nowMs() - persistStarted;
      commitCache([], list);
      lastWriteStats = {
        totalMs: nowMs() - totalStarted,
        validateMs: 0,
        encryptMs: 0,
        persistMs: persistMs,
        recordCount: recordCount,
        putCount: 0,
        deleteCount: list.length,
      };
      return { put: 0, deleted: list.length };
    });
  }

  function clear() {
    cache.key = null;
    cache.ready = false;
    resetCacheStorage();
    lastLoadStats = null;
    lastWriteStats = null;
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
      try {
        document.dispatchEvent(new Event('buujai:store-cleared'));
      } catch (err) {
        /* ignore */
      }
    }
  }

  function count() {
    return cache.size;
  }

  /**
   * Behaviour-neutral phase timings from the most recent `load()`.
   * @returns {{totalMs: number, fetchMs: number, decryptMs: number, validateRecordMs: number, crossValidateMs: number, hydrateMs: number, upgradePersistMs: number, recordCount: number, pageCount: number}|null}
   */
  function getLastLoadStats() {
    return lastLoadStats ? Object.assign({}, lastLoadStats) : null;
  }

  /**
   * Behaviour-neutral phase timings from the most recent write.
   * @returns {{totalMs: number, validateMs: number, encryptMs: number, persistMs: number, recordCount: number, putCount: number, deleteCount: number}|null}
   */
  function getLastWriteStats() {
    return lastWriteStats ? Object.assign({}, lastWriteStats) : null;
  }

  return {
    MAX_PUTS_PER_BATCH: MAX_PUTS_PER_BATCH,
    MAX_DELETES_PER_BATCH: MAX_DELETES_PER_BATCH,
    STORE_IO_CONCURRENCY: STORE_IO_CONCURRENCY,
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
    getLastLoadStats: getLastLoadStats,
    getLastWriteStats: getLastWriteStats,
  };
});
