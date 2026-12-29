/**
 * Pure deletion-batch builder for the Settings "Delete data" action (spec
 * 017). Computes deletes/puts from the pre-delete record snapshot; never
 * touches `account_settings`.
 */
define(['./upgrades'], function (upgrades) {
  'use strict';

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /**
   * @param {{transactions?: Array<object>, tags?: Array<object>, tagRules?: Array<object>,
   *   redactionRules?: Array<object>, importBatches?: Array<object>}} records
   * @param {{transactions?: boolean, tags?: boolean, tagRules?: boolean,
   *   redactionRules?: boolean, importBatches?: boolean}} selected
   * @returns {{puts: Array<{id: string, kind: string, payload: object}>, deletes: string[]}}
   */
  function buildBatch(records, selected) {
    var source = records || {};
    var opts = selected || {};
    var transactions = source.transactions || [];
    var tags = source.tags || [];
    var tagRules = source.tagRules || [];
    var redactionRules = source.redactionRules || [];
    var importBatches = source.importBatches || [];

    var deleted = Object.create(null);
    var deletes = [];
    function markDelete(id) {
      var key = String(id);
      if (deleted[key]) return;
      deleted[key] = true;
      deletes.push(id);
    }

    if (opts.transactions) {
      transactions.forEach(function (tx) {
        markDelete(tx.id);
      });
    }
    if (opts.tags) {
      tags.forEach(function (tag) {
        markDelete(tag.id);
      });
      tagRules.forEach(function (rule) {
        markDelete(rule.id);
      });
    }
    if (opts.tagRules) {
      tagRules.forEach(function (rule) {
        markDelete(rule.id);
      });
    }
    if (opts.redactionRules) {
      redactionRules.forEach(function (rule) {
        markDelete(rule.id);
      });
    }
    if (opts.importBatches) {
      importBatches.forEach(function (batch) {
        markDelete(batch.id);
      });
    }

    var puts = [];
    transactions.forEach(function (tx) {
      if (deleted[String(tx.id)]) return;
      var payload = clone(tx);
      delete payload.id;
      delete payload.v;
      delete payload.kind;
      var before = JSON.stringify(payload.tags || []);
      var changed = false;
      if (opts.tags) {
        if (Array.isArray(payload.tags) && payload.tags.length > 0) {
          payload.tags = [];
          changed = true;
        } else if (!Array.isArray(payload.tags)) {
          payload.tags = [];
          changed = true;
        }
      } else if (opts.tagRules) {
        var assignments = Array.isArray(payload.tags) ? payload.tags : [];
        var nextTags = assignments.filter(function (assignment) {
          return !(assignment && assignment.source === 'rule');
        });
        if (nextTags.length !== assignments.length) {
          payload.tags = nextTags;
          changed = true;
        }
      }
      if (opts.importBatches) {
        if (payload.importBatchId !== null && payload.importBatchId !== undefined) {
          payload.importBatchId = null;
          changed = true;
        }
      }
      if (changed || JSON.stringify(payload.tags || []) !== before) {
        puts.push({
          id: tx.id,
          kind: 'transaction',
          payload: Object.assign({ v: upgrades.CURRENT_RECORD_VERSION, kind: 'transaction' }, payload),
        });
      }
    });

    return { puts: puts, deletes: deletes };
  }

  return { buildBatch: buildBatch };
});
