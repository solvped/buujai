/**
 * Pure client-side transaction queries and mutations (ports 005/009 semantics).
 */
define(['./import', './upgrades'], function (importUtil, upgrades) {
  'use strict';

  var ALLOWED_EDIT_KEYS = { occurredOn: true, title: true, amountMinor: true, comment: true };
  var ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var MAX_BULK_IDS = 500;
  var MAX_TITLE_UPDATES = 500;
  var MAX_COMMENT_LENGTH = 2000;

  /**
   * Normalise a comment: CRLF/CR line endings become LF, then trim outer
   * whitespace. Internal whitespace and line breaks are preserved.
   * @param {string} value
   * @returns {string}
   */
  function normalizeComment(value) {
    return String(value).replace(/\r\n?/g, '\n').trim();
  }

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
    var result = { occurredOn: source.occurredOn, title: title, amountMinor: source.amountMinor };
    if (source.comment !== undefined) {
      if (typeof source.comment !== 'string') {
        throw txError('INVALID_COMMENT', 'comment must be a string', 422);
      }
      var comment = normalizeComment(source.comment);
      if (comment.length > MAX_COMMENT_LENGTH) {
        throw txError(
          'COMMENT_TOO_LONG',
          'comment is more than ' + MAX_COMMENT_LENGTH + ' characters long',
          422
        );
      }
      result.comment = comment;
    }
    return result;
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
   * Validate an optional ISO date bound for `list`.
   * @param {unknown} value
   * @param {string} label `from` or `to`
   * @returns {string|null}
   */
  function validateListDate(value, label) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
      throw txError('INVALID_DATE', label + ' must be a valid ISO date (YYYY-MM-DD)', 422);
    }
    var parsed = importUtil.parseDate(value, 'YYYY-MM-DD');
    if (parsed.error || parsed.iso !== value) {
      throw txError('INVALID_DATE', label + ' must be a valid ISO date (YYYY-MM-DD)', 422);
    }
    return value;
  }

  /**
   * Local transaction list with 005/008/050 filters, sorting and pagination.
   * @param {Array<object>} transactions
   * @param {Array<object>} tags
   * @param {{year?: any, month?: any, from?: string, to?: string, tagIds?: any, untagged?: any, q?: string, limit?: any, offset?: any}} [params]
   * @returns {{items: Array<object>, total: number, limit: number, offset: number}}
   */
  function list(transactions, tags, params) {
    var source = params || {};
    var from = validateListDate(source.from, 'from');
    var to = validateListDate(source.to, 'to');
    if (from !== null && to !== null && from > to) {
      throw txError('INVALID_DATE_RANGE', 'from must be on or before to', 422);
    }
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
      if (from !== null && String(tx.occurredOn) < from) return false;
      if (to !== null && String(tx.occurredOn) > to) return false;
      if (qLower !== '') {
        var titleMatches = String(tx.title == null ? '' : tx.title).toLowerCase().indexOf(qLower) !== -1;
        var commentMatches =
          String(tx.comment || '').toLowerCase().indexOf(qLower) !== -1;
        if (!titleMatches && !commentMatches) return false;
      }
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
        comment: tx.comment || '',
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
   * Apply a validated edit to a transaction payload (recomputes fingerprint;
   * tags are copied unchanged).
   * @param {object} transaction
   * @param {object} input
   * @param {string} [now]
   * @param {string} [currency] account currency to stamp on the edited record
   * @returns {Promise<object>}
   */
  function updateTransaction(transaction, input, now, currency) {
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
        var nextTags = (transaction.tags || []).map(function (assignment) {
          return Object.assign({}, assignment);
        });
        var nextComment = Object.prototype.hasOwnProperty.call(validated, 'comment')
          ? validated.comment
          : typeof transaction.comment === 'string'
            ? transaction.comment
            : '';
        return Object.assign({}, transaction, {
          occurredOn: validated.occurredOn,
          title: validated.title,
          amountMinor: validated.amountMinor,
          currency: nextCurrency,
          comment: nextComment,
          fingerprint: nextFingerprint,
          tags: nextTags,
        });
      });
  }

  /**
   * Build a new manual transaction payload (validated like an edit, current
   * record version, computed fingerprint, no tags and no rule evaluation).
   * @param {object} input `{ occurredOn, title, amountMinor, comment? }`
   * @param {{currency: string, now?: string}} options
   * @returns {Promise<object>}
   */
  function createTransaction(input, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var validated;
    try {
      validated = validateTransactionEdit(input);
      if (typeof opts.currency !== 'string' || !/^[A-Z]{3}$/.test(opts.currency)) {
        throw txError('INVALID_CURRENCY', 'currency must be a 3-letter uppercase code', 422);
      }
    } catch (err) {
      return Promise.reject(err);
    }
    var now =
      opts.now === undefined || opts.now === null ? new Date().toISOString() : opts.now;
    var comment = Object.prototype.hasOwnProperty.call(validated, 'comment')
      ? validated.comment
      : '';
    return importUtil
      .fingerprint({
        occurredOn: validated.occurredOn,
        title: validated.title,
        amountMinor: validated.amountMinor,
        currency: opts.currency,
      })
      .then(function (fingerprint) {
        return {
          v: upgrades.CURRENT_RECORD_VERSION,
          kind: 'transaction',
          occurredOn: validated.occurredOn,
          title: validated.title,
          amountMinor: validated.amountMinor,
          currency: opts.currency,
          comment: comment,
          fingerprint: fingerprint,
          source: 'manual',
          tags: [],
          createdAt: now,
        };
      });
  }

  /**
   * Replace the transaction's entire tag set with `tagIds`.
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
    var requested = {};
    unique.forEach(function (tagId) {
      requested[String(tagId)] = true;
    });
    var present = {};
    var next = [];
    (transaction.tags || []).forEach(function (assignment) {
      var tagId = assignmentTagId(assignment);
      if (!requested[String(tagId)]) return;
      next.push(Object.assign({}, assignment));
      present[String(tagId)] = true;
    });
    unique.forEach(function (tagId) {
      var key = String(tagId);
      if (!present[key]) {
        next.push({ tagId: tagId, source: 'manual', createdAt: stamp });
        present[key] = true;
      }
    });
    return Object.assign({}, transaction, { tags: next });
  }

  /**
   * Compute tri-state tag states across the selected transactions.
   * @param {Array<object>} transactions
   * @param {Array<object>} tags
   * @returns {Array<{id: any, name: string, color: string|null, state: string, count: number}>}
   */
  function bulkTagStates(transactions, tags) {
    var selected = transactions || [];
    var total = selected.length;
    var counts = {};
    selected.forEach(function (tx) {
      var seen = {};
      (tx.tags || []).forEach(function (assignment) {
        var tagId = assignmentTagId(assignment);
        var key = String(tagId);
        if (seen[key]) return;
        seen[key] = true;
        counts[key] = (counts[key] || 0) + 1;
      });
    });
    var result = (tags || []).map(function (tag) {
      var count = counts[String(tag.id)] || 0;
      var state = 'mixed';
      if (count === 0) state = 'none';
      else if (total > 0 && count === total) state = 'all';
      return {
        id: tag.id,
        name: tag.name,
        color: tag.color === undefined ? null : tag.color,
        state: state,
        count: count,
      };
    });
    result.sort(function (a, b) {
      var an = String(a.name).toLowerCase();
      var bn = String(b.name).toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      var aid = String(a.id);
      var bid = String(b.id);
      if (aid < bid) return -1;
      if (aid > bid) return 1;
      return 0;
    });
    return result;
  }

  /**
   * Validate bulk tag changes payload.
   * @param {unknown} changes
   * @returns {Array<{tagId: any, state: string}>}
   */
  function validateTagChanges(changes) {
    function invalid() {
      return txError(
        'INVALID_TAG_CHANGES',
        'changes must be a non-empty array of at most 100 { tagId, state } objects',
        422
      );
    }
    if (!Array.isArray(changes) || changes.length === 0 || changes.length > 100) throw invalid();
    var seen = {};
    var normalized = [];
    changes.forEach(function (item) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) throw invalid();
      var keys = Object.keys(item);
      if (
        keys.length !== 2 ||
        !Object.prototype.hasOwnProperty.call(item, 'tagId') ||
        !Object.prototype.hasOwnProperty.call(item, 'state')
      ) {
        throw invalid();
      }
      if (!isValidId(item.tagId)) throw invalid();
      if (item.state !== 'all' && item.state !== 'none') throw invalid();
      var key = String(item.tagId);
      if (seen[key]) throw invalid();
      seen[key] = true;
      normalized.push({ tagId: item.tagId, state: item.state });
    });
    return normalized;
  }

  /**
   * Apply bulk tag state changes to selected transactions without mutation.
   * @param {Array<object>} transactions
   * @param {any[]} ids
   * @param {unknown} changes
   * @param {Array<object>} [tags]
   * @param {string} [now]
   * @returns {{updated: number, updatedIds: any[], missingIds: any[], updatedTransactions: Array<object>}}
   */
  function applyBulkTags(transactions, ids, changes, tags, now) {
    var unique = validateBulkIds(ids);
    var normalized = validateTagChanges(changes);
    if (Array.isArray(tags)) {
      normalized.forEach(function (change) {
        var found = tags.some(function (tag) { return tag.id === change.tagId; });
        if (!found) throw txError('TAG_NOT_FOUND', 'Tag ' + change.tagId + ' not found', 404);
      });
    }
    var stamp = now || new Date().toISOString();
    var byId = {};
    (transactions || []).forEach(function (tx) {
      byId[String(tx.id)] = tx;
    });
    var updatedIds = [];
    var updatedTransactions = [];
    var missingIds = [];
    unique.forEach(function (id) {
      var tx = byId[String(id)];
      if (!tx) {
        missingIds.push(id);
        return;
      }
      var next = (tx.tags || []).map(function (assignment) {
        return Object.assign({}, assignment);
      });
      var changed = false;
      normalized.forEach(function (change) {
        var key = String(change.tagId);
        if (change.state === 'all') {
          var has = next.some(function (assignment) {
            return String(assignmentTagId(assignment)) === key;
          });
          if (!has) {
            next.push({ tagId: change.tagId, source: 'manual', createdAt: stamp });
            changed = true;
          }
        } else {
          var before = next.length;
          next = next.filter(function (assignment) {
            return String(assignmentTagId(assignment)) !== key;
          });
          if (next.length !== before) changed = true;
        }
      });
      if (!changed) return;
      updatedIds.push(id);
      updatedTransactions.push(Object.assign({}, tx, { tags: next }));
    });
    return {
      updated: updatedIds.length,
      updatedIds: updatedIds,
      missingIds: missingIds,
      updatedTransactions: updatedTransactions,
    };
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
   * fingerprints; tags are copied unchanged.
   * @param {Array<object>} transactions
   * @param {Array<{id: any, title: string}>} updates
   * @param {string} [now]
   * @param {string} [currency] account currency to stamp on edited records
   * @returns {Promise<{updated: number, updatedIds: any[], missingIds: any[]}>}
   */
  function updateTransactionTitles(transactions, updates, now, currency) {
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
            var nextTags = (current.tags || []).map(function (assignment) {
              return Object.assign({}, assignment);
            });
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
    MAX_COMMENT_LENGTH: MAX_COMMENT_LENGTH,
    normalizeComment: normalizeComment,
    list: list,
    filterTransactions: list,
    validateTransactionEdit: validateTransactionEdit,
    validateBulkIds: validateBulkIds,
    validateTitleUpdates: validateTitleUpdates,
    validateTagChanges: validateTagChanges,
    updateTransaction: updateTransaction,
    createTransaction: createTransaction,
    applySetTags: applySetTags,
    setTags: applySetTags,
    bulkTagStates: bulkTagStates,
    applyBulkTags: applyBulkTags,
    deleteTransactions: deleteTransactions,
    updateTransactionTitles: updateTransactionTitles,
    tagsView: tagsView,
  };
});
