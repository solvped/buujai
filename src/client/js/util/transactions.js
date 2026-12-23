/**
 * Pure client-side transaction queries and mutations (ports 005/009 semantics).
 */
define(['./import', './tag-rules'], function (importUtil, tagRules) {
  'use strict';

  var ALLOWED_EDIT_KEYS = { occurredOn: true, title: true, amountMinor: true };
  var ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var MAX_BULK_IDS = 500;
  var MAX_TITLE_UPDATES = 500;

  function txError(code, message, status, details) {
    var err = new Error(message);
    err.code = code;
    if (status !== undefined) err.status = status;
    if (details) err.details = details;
    return err;
  }

  function isValidId(value) {
    return (typeof value === 'string' && value !== '') || (typeof value === 'number' && Number.isInteger(value) && value > 0);
  }

  function validateTransactionEdit(input) {
    var source = input === null || typeof input !== 'object' || Array.isArray(input) ? {} : input;
    Object.keys(source).forEach(function (key) {
      if (!ALLOWED_EDIT_KEYS[key]) throw txError('UNKNOWN_FIELD', 'Unknown field: ' + key, 422);
    });
    if (typeof source.occurredOn !== 'string' || !ISO_DATE_RE.test(source.occurredOn)) {
      throw txError('INVALID_DATE', 'occurredOn must be a valid ISO date (YYYY-MM-DD)', 422);
    }
    var parsed = importUtil.parseDate(source.occurredOn, 'YYYY-MM-DD');
    if (parsed.error || parsed.iso !== source.occurredOn) {
      throw txError('INVALID_DATE', 'occurredOn must be a valid ISO date (YYYY-MM-DD)', 422);
    }
    if (typeof source.title !== 'string') throw txError('MISSING_TITLE', 'title is required', 422);
    var title = source.title.trim();
    if (title.length === 0) throw txError('MISSING_TITLE', 'title is required', 422);
    if (title.length > importUtil.MAX_TITLE_LENGTH) {
      throw txError(
        'TITLE_TOO_LONG',
        'title is ' + title.length + ' characters long (max ' + importUtil.MAX_TITLE_LENGTH + ')',
        422
      );
    }
    if (!Number.isSafeInteger(source.amountMinor)) {
      throw txError('INVALID_AMOUNT', 'amountMinor must be an integer', 422);
    }
    return { occurredOn: source.occurredOn, title: title, amountMinor: source.amountMinor };
  }

  function validateBulkIds(ids) {
    function invalid() {
      return txError(
        'INVALID_IDS',
        'ids must be a non-empty array of at most ' + MAX_BULK_IDS + ' ids',
        422
      );
    }
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK_IDS) throw invalid();
    var unique = [];
    var seen = {};
    ids.forEach(function (value) {
      if (!isValidId(value)) throw invalid();
      var key = String(value);
      if (!seen[key]) {
        seen[key] = true;
        unique.push(value);
      }
    });
    return unique;
  }

  function validateTitleUpdates(updates) {
    function invalid() {
      return txError(
        'INVALID_UPDATES',
        'updates must be a non-empty array of at most ' + MAX_TITLE_UPDATES + ' items',
        422
      );
    }
    if (!Array.isArray(updates) || updates.length === 0 || updates.length > MAX_TITLE_UPDATES) {
      throw invalid();
    }
    var seen = {};
    var normalized = [];
    updates.forEach(function (item) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) throw invalid();
      var keys = Object.keys(item);
      if (
        keys.length !== 2 ||
        !Object.prototype.hasOwnProperty.call(item, 'id') ||
        !Object.prototype.hasOwnProperty.call(item, 'title')
      ) {
        throw invalid();
      }
      if (!isValidId(item.id)) throw invalid();
      var key = String(item.id);
      if (seen[key]) throw invalid();
      seen[key] = true;
      if (typeof item.title !== 'string') throw txError('MISSING_TITLE', 'title is required', 422);
      var title = item.title.trim();
      if (title.length === 0) throw txError('MISSING_TITLE', 'title is required', 422);
      if (title.length > importUtil.MAX_TITLE_LENGTH) {
        throw txError(
          'TITLE_TOO_LONG',
          'title is ' + title.length + ' characters long (max ' + importUtil.MAX_TITLE_LENGTH + ')',
          422
        );
      }
      normalized.push({ id: item.id, title: title });
    });
    return normalized;
  }

  function assignmentTagId(assignment) {
    return assignment.tagId !== undefined ? assignment.tagId : assignment.id;
  }

  function tagIdsOf(tx) {
    var ids = [];
    (tx.tags || []).forEach(function (assignment) {
      var id = assignmentTagId(assignment);
      if (ids.indexOf(id) === -1) ids.push(id);
    });
    return ids;
  }

  function tagsView(tx, tagMap) {
    var fragments = (tx.tags || []).map(function (assignment) {
      var id = assignmentTagId(assignment);
      var tag = tagMap[id];
      if (!tag) return null;
      return {
        id: tag.id,
        name: tag.name,
        color: tag.color === undefined ? null : tag.color,
        source: assignment.source,
      };
    }).filter(Boolean);
    fragments.sort(function (a, b) {
      var an = String(a.name).toLowerCase();
      var bn = String(b.name).toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      return 0;
    });
    return fragments;
  }

  function compareTransactionsDesc(a, b) {
    if (a.occurredOn !== b.occurredOn) return a.occurredOn < b.occurredOn ? 1 : -1;
    var ac = a.createdAt || '';
    var bc = b.createdAt || '';
    if (ac !== bc) return ac < bc ? 1 : -1;
    var aid = String(a.id);
    var bid = String(b.id);
    if (aid === bid) return 0;
    return aid < bid ? 1 : -1;
  }

  /**
   * Local transaction list with 005/008 filters, sorting and pagination.
   * @param {Array<object>} transactions
   * @param {Array<object>} tags
   * @param {{year?: any, month?: any, tagIds?: any, untagged?: any, q?: string, limit?: any, offset?: any}} [params]
   * @returns {{items: Array<object>, total: number, limit: number, offset: number}}
   */
  function list(transactions, tags, params) {
    var source = params || {};
    var year = source.year === undefined || source.year === null || source.year === '' ? null : Number(source.year);
    if (year !== null && (!Number.isInteger(year) || year < 1000 || year > 9999)) {
      throw txError('INVALID_YEAR', 'year must be a four-digit integer', 422);
    }
    var month = source.month === undefined || source.month === null || source.month === '' ? null : Number(source.month);
    if (month !== null) {
      if (year === null) throw txError('INVALID_MONTH', 'month requires year', 422);
      if (!Number.isInteger(month) || month < 1 || month > 12) {
        throw txError('INVALID_MONTH', 'month must be an integer in 1-12', 422);
      }
    }
    var untagged = false;
    if (source.untagged !== undefined && source.untagged !== null && source.untagged !== '') {
      if (source.untagged === true || source.untagged === 'true' || source.untagged === '1') untagged = true;
      else if (source.untagged === false || source.untagged === 'false' || source.untagged === '0') untagged = false;
      else throw txError('INVALID_TAG_FILTER', 'untagged must be true or false', 422);
    }
    var tagIds = null;
    if (source.tagIds !== undefined && source.tagIds !== null && source.tagIds !== '') {
      var parts = Array.isArray(source.tagIds) ? source.tagIds : String(source.tagIds).split(',');
      tagIds = [];
      parts.forEach(function (part) {
        var id = typeof part === 'string' || typeof part === 'number' ? String(part).trim() : '';
        if (id === '') throw txError('INVALID_TAG_FILTER', 'tagIds must be a comma-separated list of tag ids', 422);
        if (tagIds.indexOf(id) === -1) tagIds.push(id);
      });
    }
    var limit = 50;
    if (source.limit !== undefined && source.limit !== null && source.limit !== '') {
      var l = Number(source.limit);
      if (!Number.isInteger(l) || l < 1 || l > 200) {
        throw txError('INVALID_PAGINATION', 'limit must be an integer in 1-200', 422);
      }
      limit = l;
    }
    var offset = 0;
    if (source.offset !== undefined && source.offset !== null && source.offset !== '') {
      var o = Number(source.offset);
      if (!Number.isInteger(o) || o < 0) {
        throw txError('INVALID_PAGINATION', 'offset must be a non-negative integer', 422);
      }
      offset = o;
    }
    var q = source.q === undefined || source.q === null ? '' : String(source.q);
    var qLower = q.toLowerCase();

    var filtered = (transactions || []).filter(function (tx) {
      if (year !== null) {
        if (month !== null) {
          if (String(tx.occurredOn).slice(0, 7) !== year + '-' + String(month).padStart(2, '0')) return false;
        } else if (String(tx.occurredOn).slice(0, 4) !== String(year)) {
          return false;
        }
      }
      if (tagIds && tagIds.length) {
        var ids = tagIdsOf(tx);
        var has = tagIds.some(function (id) { return ids.indexOf(id) !== -1; });
        if (!has) return false;
      }
      if (untagged && tagIdsOf(tx).length !== 0) return false;
      if (qLower !== '' && String(tx.title).toLowerCase().indexOf(qLower) === -1) return false;
      return true;
    });
    filtered.sort(compareTransactionsDesc);
    var page = filtered.slice(offset, offset + limit);
    var tagMap = {};
    (tags || []).forEach(function (tag) {
      tagMap[tag.id] = tag;
    });
    var items = page.map(function (tx) {
      return {
        id: tx.id,
        occurredOn: tx.occurredOn,
        title: tx.title,
        amountMinor: tx.amountMinor,
        currency: tx.currency,
        source: tx.source,
        importBatchId: tx.importBatchId === undefined ? null : tx.importBatchId,
        sourceRow: tx.sourceRow === undefined ? null : tx.sourceRow,
        createdAt: tx.createdAt,
        tags: tagsView(tx, tagMap),
      };
    });
    return { items: items, total: filtered.length, limit: limit, offset: offset };
  }

  /**
   * Re-evaluate enabled rules for one transaction title, preserving manual tags.
   * @param {Array<object>} existingTags
   * @param {string} title
   * @param {Array<object>} rules
   * @param {string} [now]
   * @returns {Array<object>}
   */
  function reevaluateRuleTags(existingTags, title, rules, now) {
    var stamp = now || new Date().toISOString();
    var compiled = tagRules.compileRules(tagRules.activeRules(rules || []));
    var desired = [];
    compiled.compiled.forEach(function (entry) {
      if (entry.test(title)) {
        var id = tagRules.ruleTagId(entry.rule);
        if (desired.indexOf(id) === -1) desired.push(id);
      }
    });
    var existing = (existingTags || []).map(function (assignment) {
      return Object.assign({}, assignment);
    });
    var presentAny = {};
    existing.forEach(function (assignment) {
      presentAny[assignmentTagId(assignment)] = true;
    });
    var next = existing.filter(function (assignment) {
      var id = assignmentTagId(assignment);
      if (assignment.source === 'rule' && desired.indexOf(id) === -1) return false;
      return true;
    });
    desired.forEach(function (tagId) {
      if (!presentAny[tagId]) {
        next.push({ tagId: tagId, source: 'rule', createdAt: stamp });
        presentAny[tagId] = true;
      }
    });
    return next;
  }

  /**
   * Apply a validated edit to a transaction payload (recomputes fingerprint and
   * rule tags).
   * @param {object} transaction
   * @param {object} input
   * @param {Array<object>} [rules]
   * @param {string} [now]
   * @param {string} [currency] account currency to stamp on the edited record
   * @returns {Promise<object>}
   */
  function updateTransaction(transaction, input, rules, now, currency) {
    var validated = validateTransactionEdit(input);
    var nextCurrency = currency === undefined ? transaction.currency : currency;
    return importUtil
      .fingerprint({
        occurredOn: validated.occurredOn,
        title: validated.title,
        amountMinor: validated.amountMinor,
        currency: nextCurrency,
      })
      .then(function (nextFingerprint) {
        var nextTags = reevaluateRuleTags(transaction.tags || [], validated.title, rules || [], now);
        return Object.assign({}, transaction, {
          occurredOn: validated.occurredOn,
          title: validated.title,
          amountMinor: validated.amountMinor,
          currency: nextCurrency,
          fingerprint: nextFingerprint,
          tags: nextTags,
        });
      });
  }

  /**
   * Replace manual tag assignments while leaving rule-sourced ones intact.
   * @param {object} transaction
   * @param {any[]} tagIds
   * @param {Array<object>} [tags]
   * @param {string} [now]
   * @returns {object}
   */
  function applySetTags(transaction, tagIds, tags, now) {
    if (
      !Array.isArray(tagIds) ||
      tagIds.length > 100 ||
      !tagIds.every(function (value) {
        return isValidId(value);
      })
    ) {
      throw txError('INVALID_TAG_IDS', 'tagIds must be an array of at most 100 tag ids', 422);
    }
    var unique = [];
    tagIds.forEach(function (id) {
      if (unique.indexOf(id) === -1) unique.push(id);
    });
    if (Array.isArray(tags)) {
      unique.forEach(function (tagId) {
        var found = tags.some(function (tag) { return tag.id === tagId; });
        if (!found) throw txError('TAG_NOT_FOUND', 'Tag ' + tagId + ' not found', 404);
      });
    }
    var stamp = now || new Date().toISOString();
    var existing = (transaction.tags || []).filter(function (assignment) {
      return assignment.source !== 'manual';
    });
    var present = {};
    existing.forEach(function (assignment) {
      present[assignmentTagId(assignment)] = true;
    });
    unique.forEach(function (tagId) {
      if (!present[tagId]) {
        existing.push({ tagId: tagId, source: 'manual', createdAt: stamp });
        present[tagId] = true;
      }
    });
    return Object.assign({}, transaction, { tags: existing });
  }

  /**
   * Delete existing transaction ids, ignoring unknown ids.
   * @param {Array<object>} transactions
   * @param {any[]} ids
   * @returns {{deleted: number, deletedIds: any[], missingIds: any[]}}
   */
  function deleteTransactions(transactions, ids) {
    var unique = validateBulkIds(ids);
    var byId = {};
    (transactions || []).forEach(function (tx) {
      byId[String(tx.id)] = true;
    });
    var deletedIds = [];
    var missingIds = [];
    unique.forEach(function (id) {
      if (byId[String(id)]) deletedIds.push(id);
      else missingIds.push(id);
    });
    return { deleted: deletedIds.length, deletedIds: deletedIds, missingIds: missingIds };
  }

  /**
   * Bulk title update (used by the client-side PII scrub), recomputing
   * fingerprints and re-evaluating rule tags.
   * @param {Array<object>} transactions
   * @param {Array<{id: any, title: string}>} updates
   * @param {Array<object>} [rules]
   * @param {string} [now]
   * @param {string} [currency] account currency to stamp on edited records
   * @returns {Promise<{updated: number, updatedIds: any[], missingIds: any[]}>}
   */
  function updateTransactionTitles(transactions, updates, rules, now, currency) {
    var normalized;
    try {
      normalized = validateTitleUpdates(updates);
    } catch (err) {
      return Promise.reject(err);
    }
    var byId = {};
    (transactions || []).forEach(function (tx) {
      byId[String(tx.id)] = tx;
    });
    var updatedIds = [];
    var missingIds = [];
    var updatedTransactions = [];
    var chain = Promise.resolve();
    normalized.forEach(function (update) {
      chain = chain.then(function () {
        var current = byId[String(update.id)];
        if (!current) {
          missingIds.push(update.id);
          return null;
        }
        var nextCurrency = currency === undefined ? current.currency : currency;
        return importUtil
          .fingerprint({
            occurredOn: current.occurredOn,
            title: update.title,
            amountMinor: current.amountMinor,
            currency: nextCurrency,
          })
          .then(function (nextFingerprint) {
            var nextTags = reevaluateRuleTags(current.tags || [], update.title, rules || [], now);
            updatedTransactions.push(
              Object.assign({}, current, {
                title: update.title,
                currency: nextCurrency,
                fingerprint: nextFingerprint,
                tags: nextTags,
              })
            );
            updatedIds.push(update.id);
          });
      });
    });
    return chain.then(function () {
      var result = { updated: updatedIds.length, updatedIds: updatedIds, missingIds: missingIds };
      Object.defineProperty(result, 'updatedTransactions', {
        value: updatedTransactions,
        enumerable: false,
        configurable: true,
      });
      return result;
    });
  }

  return {
    list: list,
    filterTransactions: list,
    validateTransactionEdit: validateTransactionEdit,
    validateBulkIds: validateBulkIds,
    validateTitleUpdates: validateTitleUpdates,
    reevaluateRuleTags: reevaluateRuleTags,
    updateTransaction: updateTransaction,
    applySetTags: applySetTags,
    setTags: applySetTags,
    deleteTransactions: deleteTransactions,
    updateTransactionTitles: updateTransactionTitles,
    tagsView: tagsView,
  };
});
