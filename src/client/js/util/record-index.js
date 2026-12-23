/**
 * In-memory validation index for encrypted-store (014).
 *
 * Pure AMD module (no DOM, crypto, api or I/O). Tracks record existence,
 * unique names/positions and reference counts so writes can be validated and
 * committed incrementally while staying equivalent to `records.validateAll`
 * over the resulting record set.
 */
define(function () {
  'use strict';

  var RECORD_ID_RE = /^[0-9a-f]{32}$/;

  /** @param {string} message @returns {Error & {code: string}} */
  function corrupt(message) {
    var err = new Error(message);
    err.code = 'DATA_CORRUPT';
    return err;
  }

  /** @param {object} target @param {string} key @returns {boolean} */
  function hasOwn(target, key) {
    return Object.prototype.hasOwnProperty.call(target, key);
  }

  /** @param {unknown} key @returns {string} */
  function keyOf(key) {
    return String(key);
  }

  /** @param {string} name @returns {string} */
  function normalizeTagName(name) {
    return String(name).trim().toLowerCase();
  }

  /** @param {object} put @returns {object} */
  function putPayload(put) {
    if (put && put.payload && typeof put.payload === 'object' && !Array.isArray(put.payload)) {
      return put.payload;
    }
    return put || {};
  }

  /** @param {object} put @returns {string} */
  function putKind(put) {
    return (put && put.kind) || putPayload(put).kind;
  }

  /**
   * Normalize the supported `create()` input forms into ordered entries.
   * @param {object|Array<object>|Map<string, object>} input
   * @returns {Array<{id: string, kind: string, payload: object}>}
   */
  function normalizeCreateInput(input) {
    var entries = [];
    if (!input) return entries;
    if (Array.isArray(input)) {
      input.forEach(function (item) {
        if (!item) return;
        if (item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)) {
          var payload = item.payload;
          entries.push({
            id: keyOf(item.id !== undefined ? item.id : payload.id),
            kind: item.kind || payload.kind,
            payload: payload,
          });
        } else {
          entries.push({
            id: keyOf(item.id),
            kind: item.kind || item.kind,
            payload: item,
          });
        }
      });
      return entries;
    }
    if (typeof Map !== 'undefined' && input instanceof Map) {
      input.forEach(function (value, id) {
        var payload = value && value.payload ? value.payload : value;
        entries.push({
          id: keyOf(id),
          kind: (value && value.kind) || (payload && payload.kind),
          payload: payload,
        });
      });
      return entries;
    }
    Object.keys(input).forEach(function (key) {
      var value = input[key];
      var payload = value && value.payload ? value.payload : value;
      entries.push({
        id: keyOf(value && value.id !== undefined ? value.id : key),
        kind: (value && value.kind) || (payload && payload.kind),
        payload: payload,
      });
    });
    return entries;
  }

  function createEmptyIndex() {
    return {
      tagIds: Object.create(null),
      batchIds: Object.create(null),
      accountSettingsIds: Object.create(null),
      tagNames: Object.create(null),
      redactionPositions: Object.create(null),
      tagRefs: Object.create(null),
      batchRefs: Object.create(null),
      _meta: Object.create(null),
      _order: Object.create(null),
      _nextOrder: 0,
      _ruleRefs: Object.create(null),
      _txTagRefs: Object.create(null),
      _missingTagIds: Object.create(null),
      _missingBatchIds: Object.create(null),
    };
  }

  /** @param {object} map @param {string} key @returns {number} */
  function countOf(map, key) {
    return map[key] || 0;
  }

  function increment(map, key) {
    map[key] = countOf(map, key) + 1;
  }

  function decrement(map, key) {
    var next = countOf(map, key) - 1;
    if (next > 0) map[key] = next;
    else delete map[key];
  }

  /**
   * Add one record's metadata/references to the index.
   * @param {object} index
   * @param {string} id
   * @param {string} kind
   * @param {object} payload
   * @param {number} order
   */
  function addMeta(index, id, kind, payload, order) {
    var meta = { kind: kind };
    index._meta[id] = meta;
    index._order[id] = order;
    if (kind === 'tag') {
      var tagKey = normalizeTagName(payload.name);
      meta.tagKey = tagKey;
      meta.tagName = payload.name;
      index.tagIds[id] = true;
      index.tagNames[tagKey] = id;
    } else if (kind === 'import_batch') {
      index.batchIds[id] = true;
    } else if (kind === 'account_settings') {
      index.accountSettingsIds[id] = true;
    } else if (kind === 'redaction_rule') {
      var positionKey = String(payload.position);
      meta.position = positionKey;
      index.redactionPositions[positionKey] = id;
    } else if (kind === 'tag_rule') {
      var ruleTagId = payload.tagId;
      meta.tagId = ruleTagId;
      increment(index.tagRefs, keyOf(ruleTagId));
      increment(index._ruleRefs, keyOf(ruleTagId));
    } else if (kind === 'transaction') {
      var assignments = Array.isArray(payload.tags) ? payload.tags : [];
      var tagIds = [];
      for (var i = 0; i < assignments.length; i++) {
        var tagId = assignments[i] && assignments[i].tagId;
        tagIds.push(tagId);
        increment(index.tagRefs, keyOf(tagId));
        increment(index._txTagRefs, keyOf(tagId));
      }
      meta.tagIds = tagIds;
      var batchId = payload.importBatchId ? keyOf(payload.importBatchId) : null;
      meta.batchId = batchId;
      if (batchId) increment(index.batchRefs, batchId);
    }
  }

  /**
   * Remove a record's metadata/references from the index.
   * @param {object} index
   * @param {string} id
   * @returns {object|null} removed metadata
   */
  function clearMetaReferences(index, id, meta) {
    if (meta.kind === 'tag') {
      delete index.tagIds[id];
      if (index.tagNames[meta.tagKey] === id) delete index.tagNames[meta.tagKey];
    } else if (meta.kind === 'import_batch') {
      delete index.batchIds[id];
    } else if (meta.kind === 'account_settings') {
      delete index.accountSettingsIds[id];
    } else if (meta.kind === 'redaction_rule') {
      if (index.redactionPositions[meta.position] === id) {
        delete index.redactionPositions[meta.position];
      }
    } else if (meta.kind === 'tag_rule') {
      decrement(index.tagRefs, keyOf(meta.tagId));
      decrement(index._ruleRefs, keyOf(meta.tagId));
    } else if (meta.kind === 'transaction') {
      var tagIds = meta.tagIds || [];
      for (var i = 0; i < tagIds.length; i++) {
        decrement(index.tagRefs, keyOf(tagIds[i]));
        decrement(index._txTagRefs, keyOf(tagIds[i]));
      }
      if (meta.batchId) decrement(index.batchRefs, meta.batchId);
    }
  }

  function removeMeta(index, id) {
    var meta = index._meta[id];
    if (!meta) return null;
    clearMetaReferences(index, id, meta);
    delete index._meta[id];
    delete index._order[id];
    return meta;
  }

  /**
   * Build the validation index from an already-validated record set.
   * @param {Record<string, {id: string, kind: string, payload: object}>|Array<{id: string, payload: object}>} records
   * @returns {object} opaque index
   */
  function create(records) {
    var index = createEmptyIndex();
    var entries = normalizeCreateInput(records);
    var order = 0;
    entries.forEach(function (entry) {
      addMeta(index, entry.id, entry.kind, entry.payload, order++);
    });
    index._nextOrder = order;
    return index;
  }

  /**
   * Validate a change set against the resulting record set without mutating
   * the index. Throws DATA_CORRUPT with `validateAll`-equivalent messages.
   * @param {object} index
   * @param {{puts?: Array<object>, deletes?: string[]}} changes
   * @returns {true}
   */
  function checkChanges(index, changes) {
    var input = changes || {};
    var putsInput = Array.isArray(input.puts) ? input.puts : [];
    var deletesInput = Array.isArray(input.deletes) ? input.deletes : [];

    var deleteSet = Object.create(null);
    deletesInput.forEach(function (rawId) {
      deleteSet[keyOf(rawId)] = true;
    });

    var putById = Object.create(null);
    var putSeq = [];
    putsInput.forEach(function (put) {
      var id = keyOf(put && put.id);
      if (!hasOwn(putById, id)) putSeq.push(id);
      putById[id] = put;
    });

    // validateAll checks record ids in its first pass.
    for (var pi = 0; pi < putSeq.length; pi++) {
      if (!RECORD_ID_RE.test(putSeq[pi])) throw corrupt('Invalid record id');
    }

    function finalKind(id) {
      if (hasOwn(putById, id)) return putKind(putById[id]);
      if (deleteSet[id]) return null;
      var oldMeta = index._meta[id];
      return oldMeta ? oldMeta.kind : null;
    }

    function isKindAfter(rawId, kind) {
      if (rawId === undefined || rawId === null || rawId === '') return false;
      return finalKind(keyOf(rawId)) === kind;
    }

    function isTagAfter(rawId) {
      return isKindAfter(rawId, 'tag');
    }

    function isBatchAfter(rawId) {
      return isKindAfter(rawId, 'import_batch');
    }

    var changedSet = Object.create(null);
    var changedList = [];
    function addChanged(id) {
      if (changedSet[id]) return;
      changedSet[id] = true;
      changedList.push(id);
    }
    Object.keys(deleteSet).forEach(addChanged);
    putSeq.forEach(addChanged);

    var removedTagIds = Object.create(null);
    var removedBatchIds = Object.create(null);
    var ruleRefsRemoved = Object.create(null);
    var txTagRefsRemoved = Object.create(null);
    var batchRefsRemoved = Object.create(null);
    var touchedTagKeys = Object.create(null);
    var touchedPositionKeys = Object.create(null);

    changedList.forEach(function (id) {
      var old = index._meta[id];
      if (!old) return;
      if (old.kind === 'tag') {
        touchedTagKeys[old.tagKey] = true;
        if (!isTagAfter(id)) removedTagIds[id] = true;
      } else if (old.kind === 'import_batch') {
        if (!isBatchAfter(id)) removedBatchIds[id] = true;
      } else if (old.kind === 'redaction_rule') {
        touchedPositionKeys[old.position] = true;
      } else if (old.kind === 'tag_rule') {
        var oldRuleTag = keyOf(old.tagId);
        ruleRefsRemoved[oldRuleTag] = (ruleRefsRemoved[oldRuleTag] || 0) + 1;
      } else if (old.kind === 'transaction') {
        var oldTagIds = old.tagIds || [];
        for (var ti = 0; ti < oldTagIds.length; ti++) {
          var oldTagKey = keyOf(oldTagIds[ti]);
          txTagRefsRemoved[oldTagKey] = (txTagRefsRemoved[oldTagKey] || 0) + 1;
        }
        if (old.batchId) {
          batchRefsRemoved[old.batchId] = (batchRefsRemoved[old.batchId] || 0) + 1;
        }
      }
    });

    // Resulting order for changed puts (validateAll reports the later duplicate).
    var finalOrder = Object.create(null);
    var nextVirtualOrder = index._nextOrder || 0;
    putSeq.forEach(function (id) {
      var old = index._meta[id];
      if (old && !deleteSet[id]) finalOrder[id] = index._order[id];
      else finalOrder[id] = nextVirtualOrder++;
      var put = putById[id];
      var kind = putKind(put);
      var payload = putPayload(put);
      if (kind === 'tag') {
        touchedTagKeys[normalizeTagName(payload.name)] = true;
      } else if (kind === 'redaction_rule') {
        touchedPositionKeys[String(payload.position)] = true;
      }
    });

    // Second validateAll pass: duplicate tag names / redaction positions, in
    // resulting entry order (earliest second occurrence wins).
    var duplicateEvents = [];

    Object.keys(touchedTagKeys).forEach(function (tagKey) {
      var colliders = [];
      var baseId = index.tagNames[tagKey];
      if (baseId && !changedSet[baseId]) {
        var baseMeta = index._meta[baseId];
        colliders.push({
          order: index._order[baseId],
          name: baseMeta ? baseMeta.tagName : '',
        });
      }
      putSeq.forEach(function (id) {
        var put = putById[id];
        if (putKind(put) !== 'tag') return;
        var payload = putPayload(put);
        if (normalizeTagName(payload.name) !== tagKey) return;
        colliders.push({ order: finalOrder[id], name: payload.name });
      });
      if (colliders.length > 1) {
        colliders.sort(function (a, b) {
          return a.order - b.order;
        });
        duplicateEvents.push({
          order: colliders[1].order,
          message: 'Duplicate tag name: ' + colliders[1].name,
        });
      }
    });

    Object.keys(touchedPositionKeys).forEach(function (positionKey) {
      var colliders = [];
      var baseId = index.redactionPositions[positionKey];
      if (baseId && !changedSet[baseId]) {
        colliders.push({ order: index._order[baseId] });
      }
      putSeq.forEach(function (id) {
        var put = putById[id];
        if (putKind(put) !== 'redaction_rule') return;
        var payload = putPayload(put);
        if (String(payload.position) !== positionKey) return;
        colliders.push({ order: finalOrder[id] });
      });
      if (colliders.length > 1) {
        colliders.sort(function (a, b) {
          return a.order - b.order;
        });
        duplicateEvents.push({
          order: colliders[1].order,
          message: 'Duplicate redaction rule position',
        });
      }
    });

    if (duplicateEvents.length > 0) {
      duplicateEvents.sort(function (a, b) {
        return a.order - b.order;
      });
      throw corrupt(duplicateEvents[0].message);
    }

    // At most one account_settings record may exist in the resulting set.
    var accountSettingsCount = 0;
    Object.keys(index.accountSettingsIds).forEach(function (id) {
      if (!changedSet[id]) accountSettingsCount += 1;
    });
    putSeq.forEach(function (id) {
      if (!deleteSet[id] && putKind(putById[id]) === 'account_settings') {
        accountSettingsCount += 1;
      }
    });
    if (accountSettingsCount > 1) {
      throw corrupt('Multiple account settings records');
    }

    // Third validateAll pass: references from changed puts.
    putSeq.forEach(function (id) {
      var put = putById[id];
      if (putKind(put) === 'tag_rule') {
        var rulePayload = putPayload(put);
        if (!isTagAfter(rulePayload.tagId)) throw corrupt('Rule references a missing tag');
      }
    });
    putSeq.forEach(function (id) {
      var put = putById[id];
      if (putKind(put) !== 'transaction') return;
      var payload = putPayload(put);
      var assignments = Array.isArray(payload.tags) ? payload.tags : [];
      for (var i = 0; i < assignments.length; i++) {
        if (!isTagAfter(assignments[i] && assignments[i].tagId)) {
          throw corrupt('Transaction references a missing tag');
        }
      }
      if (payload.importBatchId && !isBatchAfter(payload.importBatchId)) {
        throw corrupt('Transaction references a missing import batch');
      }
    });

    // Surviving unchanged references to tags/batches that are missing in the
    // resulting set (including dangling refs left by no-validation removes).
    var candidateMissingTags = Object.create(null);
    Object.keys(removedTagIds).forEach(function (id) {
      candidateMissingTags[id] = true;
    });
    Object.keys(index._missingTagIds).forEach(function (id) {
      candidateMissingTags[id] = true;
    });
    var missingTagKeys = Object.keys(candidateMissingTags);
    for (var mi = 0; mi < missingTagKeys.length; mi++) {
      var tagId = missingTagKeys[mi];
      if (isTagAfter(tagId)) continue;
      var survivingRuleRefs =
        countOf(index._ruleRefs, tagId) - (ruleRefsRemoved[tagId] || 0);
      if (survivingRuleRefs > 0) throw corrupt('Rule references a missing tag');
      var survivingTxRefs =
        countOf(index._txTagRefs, tagId) - (txTagRefsRemoved[tagId] || 0);
      if (survivingTxRefs > 0) throw corrupt('Transaction references a missing tag');
    }

    var candidateMissingBatches = Object.create(null);
    Object.keys(removedBatchIds).forEach(function (id) {
      candidateMissingBatches[id] = true;
    });
    Object.keys(index._missingBatchIds).forEach(function (id) {
      candidateMissingBatches[id] = true;
    });
    var missingBatchKeys = Object.keys(candidateMissingBatches);
    for (var bi = 0; bi < missingBatchKeys.length; bi++) {
      var batchId = missingBatchKeys[bi];
      if (isBatchAfter(batchId)) continue;
      var survivingBatchRefs = countOf(index.batchRefs, batchId) - (batchRefsRemoved[batchId] || 0);
      if (survivingBatchRefs > 0) {
        throw corrupt('Transaction references a missing import batch');
      }
    }

    return true;
  }

  /**
   * Apply a validated change set to the index in place (O(puts + deletes)).
   * Deletes apply first, then puts in input order (later put wins).
   * @param {object} index
   * @param {{puts?: Array<object>, deletes?: string[]}} changes
   * @returns {object} index
   */
  function commit(index, changes) {
    var input = changes || {};
    var putsInput = Array.isArray(input.puts) ? input.puts : [];
    var deletesInput = Array.isArray(input.deletes) ? input.deletes : [];
    var affectedTags = Object.create(null);
    var affectedBatches = Object.create(null);

    function noteRemoved(id, meta) {
      if (!meta) return;
      if (meta.kind === 'tag') {
        affectedTags[id] = true;
      } else if (meta.kind === 'tag_rule') {
        affectedTags[keyOf(meta.tagId)] = true;
      } else if (meta.kind === 'transaction') {
        var tagIds = meta.tagIds || [];
        for (var i = 0; i < tagIds.length; i++) affectedTags[keyOf(tagIds[i])] = true;
        if (meta.batchId) affectedBatches[meta.batchId] = true;
      } else if (meta.kind === 'import_batch') {
        affectedBatches[id] = true;
      }
    }

    function noteAdded(id, kind, payload) {
      if (kind === 'tag') {
        affectedTags[id] = true;
      } else if (kind === 'tag_rule') {
        affectedTags[keyOf(payload.tagId)] = true;
      } else if (kind === 'transaction') {
        var assignments = Array.isArray(payload.tags) ? payload.tags : [];
        for (var i = 0; i < assignments.length; i++) {
          affectedTags[keyOf(assignments[i] && assignments[i].tagId)] = true;
        }
        if (payload.importBatchId) affectedBatches[keyOf(payload.importBatchId)] = true;
      } else if (kind === 'import_batch') {
        affectedBatches[id] = true;
      }
    }

    deletesInput.forEach(function (rawId) {
      var id = keyOf(rawId);
      var meta = removeMeta(index, id);
      if (meta) noteRemoved(id, meta);
    });

    putsInput.forEach(function (put) {
      var id = keyOf(put && put.id);
      var payload = putPayload(put);
      var kind = putKind(put);
      var oldMeta = index._meta[id];
      var oldOrder = oldMeta ? index._order[id] : null;
      if (oldMeta) {
        // Updates replace metadata in place (avoid delete churn on large maps).
        clearMetaReferences(index, id, oldMeta);
        noteRemoved(id, oldMeta);
      }
      var order = oldOrder !== null ? oldOrder : index._nextOrder++;
      addMeta(index, id, kind, payload, order);
      noteAdded(id, kind, payload);
    });

    Object.keys(affectedTags).forEach(function (tagId) {
      var missing = !index.tagIds[tagId] && countOf(index.tagRefs, tagId) > 0;
      if (missing) index._missingTagIds[tagId] = true;
      else delete index._missingTagIds[tagId];
    });
    Object.keys(affectedBatches).forEach(function (batchId) {
      var missing = !index.batchIds[batchId] && countOf(index.batchRefs, batchId) > 0;
      if (missing) index._missingBatchIds[batchId] = true;
      else delete index._missingBatchIds[batchId];
    });

    return index;
  }

  return {
    create: create,
    checkChanges: checkChanges,
    commit: commit,
  };
});
