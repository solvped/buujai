/**
 * Pure client-side tagging rule engine (port of 002).
 *
 * Operates on plain decrypted record arrays:
 *  - rules use camelCase record fields (tagId, caseSensitive) but snake_case
 *    legacy rule shapes are also accepted.
 *  - transactions carry an embedded `tags` assignment array.
 */
define(function () {
  'use strict';

  var MATCH_TYPES = ['regex', 'contains', 'starts_with', 'ends_with', 'equals'];
  var ALLOWED_FLAGS = ['i', 'm', 's', 'u'];
  var MAX_PATTERN_LENGTH = 256;
  var MAX_TITLE_LENGTH = 512;
  var MIN_PRIORITY = 0;
  var MAX_PRIORITY = Number.MAX_SAFE_INTEGER;
  var PRIORITY_STEP = 100;

  function ruleError(code, message, status, details) {
    var err = new Error(message);
    err.code = code;
    if (status !== undefined) err.status = status;
    if (details) err.details = details;
    return err;
  }

  function isEnabled(rule) {
    return rule.enabled === true || rule.enabled === 1;
  }

  function ruleTagId(rule) {
    return rule.tagId !== undefined ? rule.tagId : rule.tag_id;
  }

  function ruleCaseSensitive(rule) {
    return rule.caseSensitive === true || rule.case_sensitive === 1 || rule.case_sensitive === true;
  }

  function compareIds(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    var sa = String(a);
    var sb = String(b);
    if (sa < sb) return -1;
    if (sa > sb) return 1;
    return 0;
  }

  function compareRules(a, b) {
    var pa = a.priority === undefined || a.priority === null ? PRIORITY_STEP : a.priority;
    var pb = b.priority === undefined || b.priority === null ? PRIORITY_STEP : b.priority;
    if (pa !== pb) return pa - pb;
    return compareIds(a.id, b.id);
  }

  function matchableTitle(title) {
    return String(title === null || title === undefined ? '' : title)
      .trim()
      .slice(0, MAX_TITLE_LENGTH);
  }

  /**
   * @param {object} rule
   * @returns {(title: string) => boolean}
   */
  function compileRule(rule) {
    if (rule.match === 'regex') {
      var flags = rule.flags == null ? 'i' : String(rule.flags);
      var re = new RegExp(rule.pattern, flags);
      return function (title) {
        return re.test(matchableTitle(title));
      };
    }
    var caseSensitive = ruleCaseSensitive(rule);
    var pattern = String(rule.pattern);
    var needle = caseSensitive ? pattern : pattern.toLowerCase();
    return function (title) {
      var haystack = matchableTitle(title);
      var hay = caseSensitive ? haystack : haystack.toLowerCase();
      switch (rule.match) {
        case 'contains':
          return hay.indexOf(needle) !== -1;
        case 'starts_with':
          return hay.indexOf(needle) === 0;
        case 'ends_with':
          return hay.length >= needle.length && hay.slice(hay.length - needle.length) === needle;
        case 'equals':
          return hay === needle;
        default:
          return false;
      }
    };
  }

  function matches(rule, title) {
    return compileRule(rule)(title);
  }

  /**
   * @param {Array<object>} rules
   * @returns {{compiled: Array<{rule: object, test: (title: string) => boolean}>, invalidRuleIds: any[]}}
   */
  function compileRules(rules) {
    var compiled = [];
    var invalidRuleIds = [];
    (rules || []).forEach(function (rule) {
      try {
        compiled.push({ rule: rule, test: compileRule(rule) });
      } catch (err) {
        invalidRuleIds.push(rule.id);
      }
    });
    compiled.sort(function (a, b) {
      return compareRules(a.rule, b.rule);
    });
    return { compiled: compiled, invalidRuleIds: invalidRuleIds };
  }

  function activeRules(rules) {
    return (rules || [])
      .filter(isEnabled)
      .slice()
      .sort(compareRules);
  }

  /**
   * @param {Array<object>} rules
   * @returns {number}
   */
  function nextPriority(rules) {
    var max = null;
    (rules || []).forEach(function (rule) {
      if (
        rule.priority !== undefined &&
        rule.priority !== null &&
        Number.isSafeInteger(rule.priority) &&
        rule.priority >= MIN_PRIORITY
      ) {
        if (max === null || rule.priority > max) max = rule.priority;
      }
    });
    return max === null ? PRIORITY_STEP : max + PRIORITY_STEP;
  }

  /**
   * Attach non-enumerable snake_case aliases for compatibility.
   * @param {object} value
   * @returns {object}
   */
  function withAliases(value) {
    Object.defineProperty(value, 'tag_id', {
      get: function () { return value.tagId; },
      enumerable: false,
      configurable: true,
    });
    Object.defineProperty(value, 'case_sensitive', {
      get: function () { return value.caseSensitive ? 1 : 0; },
      enumerable: false,
      configurable: true,
    });
    return value;
  }

  /**
   * Validate a rule payload and return normalized camelCase fields.
   * Accepts both `(input, context)` and legacy `(context, input, options)`.
   * @param {object} a
   * @param {object} [b]
   * @param {object} [c]
   * @returns {{tagId: string, match: string, pattern: string, flags: string|null,
   *   caseSensitive: boolean, priority: number, enabled: boolean}}
   */
  function validateRuleInput(a, b, c) {
    var input;
    var ctx = {};
    var looksLikeInput = function (value) {
      return (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        ('match' in value || 'pattern' in value || 'tagId' in value || 'tag_id' in value)
      );
    };
    if (looksLikeInput(a)) {
      input = a;
      if (b && typeof b === 'object') ctx = b;
      if (c && typeof c === 'object') ctx = Object.assign({}, ctx, c);
    } else {
      ctx = a && typeof a === 'object' ? a : {};
      input = b && typeof b === 'object' ? b : {};
      if (c && typeof c === 'object') ctx = Object.assign({}, ctx, c);
    }
    var current = ctx.current || null;

    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw ruleError('INVALID_RULE', 'rule must be an object', 422);
    }

    var tagId =
      input.tagId !== undefined
        ? input.tagId
        : input.tag_id !== undefined
          ? input.tag_id
          : current
            ? ruleTagId(current)
            : undefined;
    var match = input.match !== undefined ? input.match : current ? current.match : undefined;
    var pattern = input.pattern !== undefined ? input.pattern : current ? current.pattern : undefined;
    var rawFlags = input.flags !== undefined ? input.flags : current ? current.flags : undefined;
    var caseSensitive =
      input.caseSensitive !== undefined
        ? input.caseSensitive === true
        : input.case_sensitive !== undefined
          ? input.case_sensitive === 1 || input.case_sensitive === true
          : current
            ? ruleCaseSensitive(current)
            : false;
    var hasInputPriority = input.priority !== undefined && input.priority !== null;
    var rawEnabled =
      input.enabled !== undefined
        ? input.enabled
        : current
          ? isEnabled(current)
          : true;

    if (MATCH_TYPES.indexOf(match) === -1) {
      throw ruleError('INVALID_MATCH', 'match must be one of ' + MATCH_TYPES.join(', '), 422);
    }
    if (typeof pattern !== 'string') {
      throw ruleError('INVALID_PATTERN', 'pattern must be a string', 422);
    }
    var trimmedLength = pattern.trim().length;
    if (trimmedLength < 1 || trimmedLength > MAX_PATTERN_LENGTH) {
      throw ruleError('INVALID_PATTERN', 'pattern must be 1-' + MAX_PATTERN_LENGTH + ' characters', 422);
    }

    var flags = null;
    if (match === 'regex') {
      if (rawFlags === null || rawFlags === undefined) flags = 'i';
      else if (typeof rawFlags !== 'string') throw ruleError('UNSUPPORTED_FLAG', 'flags must be a string', 422);
      else flags = rawFlags;
      for (var i = 0; i < flags.length; i++) {
        if (ALLOWED_FLAGS.indexOf(flags[i]) === -1) {
          throw ruleError('UNSUPPORTED_FLAG', 'Unsupported regex flag: ' + flags[i], 422);
        }
      }
      try {
        new RegExp(pattern, flags);
      } catch (err) {
        throw ruleError(
          'INVALID_REGEX',
          'Invalid regular expression: ' + (err && err.message ? err.message : String(err)),
          422
        );
      }
    }

    var priority;
    if (hasInputPriority) {
      priority = input.priority;
    } else if (current && Number.isSafeInteger(current.priority) && current.priority >= MIN_PRIORITY) {
      priority = current.priority;
    } else if (current && Number.isSafeInteger(current.priority) && current.priority < MIN_PRIORITY) {
      priority = 0;
    } else {
      priority = nextPriority(ctx.rules || []);
    }
    if (!Number.isSafeInteger(priority) || priority < MIN_PRIORITY) {
      throw ruleError('INVALID_PRIORITY', 'priority must be a non-negative integer', 422);
    }

    if (tagId === undefined || tagId === null || typeof tagId !== 'string' || tagId === '') {
      throw ruleError('INVALID_RULE', 'tagId is required', 422);
    }
    if (Array.isArray(ctx.tags)) {
      var found = ctx.tags.some(function (tag) {
        return tag.id === tagId;
      });
      if (!found) throw ruleError('TAG_NOT_FOUND', 'Tag ' + tagId + ' not found', 404);
    }

    return withAliases({
      tagId: tagId,
      match: match,
      pattern: pattern,
      flags: flags,
      caseSensitive: caseSensitive,
      priority: priority,
      enabled: rawEnabled === false || rawEnabled === 0 ? false : true,
    });
  }

  /**
   * @param {string} title
   * @param {Array<object>} rules
   * @returns {{tagIds: any[], invalidRuleIds: any[]}}
   */
  function applyRules(title, rules) {
    var result = compileRules(rules);
    var tagIds = [];
    result.compiled.forEach(function (entry) {
      if (entry.test(title)) {
        var id = ruleTagId(entry.rule);
        if (tagIds.indexOf(id) === -1) tagIds.push(id);
      }
    });
    return { tagIds: tagIds, invalidRuleIds: result.invalidRuleIds };
  }

  /**
   * Reorder rules assigning `(index + 1) * 100` priorities.
   * @param {Array<object>} rules
   * @param {any[]} ids
   * @param {string} [now]
   * @returns {{rules: Array<object>, changedIds: string[]}}
   */
  function reorderRules(rules, ids, now) {
    var stamp = now || new Date().toISOString();
    if (!Array.isArray(ids)) throw ruleError('INVALID_ORDER', 'ids must be an array', 422);
    var existingIds = (rules || []).map(function (rule) { return rule.id; });
    var seen = {};
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      if (existingIds.indexOf(id) === -1 || seen[id]) {
        throw ruleError('INVALID_ORDER', 'ids must contain each existing rule id exactly once', 422);
      }
      seen[id] = true;
    }
    if (ids.length !== existingIds.length) {
      throw ruleError('INVALID_ORDER', 'ids must contain each existing rule id exactly once', 422);
    }
    var byId = {};
    (rules || []).forEach(function (rule) {
      byId[rule.id] = rule;
    });
    var nextRules = [];
    var changedIds = [];
    ids.forEach(function (id, index) {
      var copy = Object.assign({}, byId[id]);
      var priority = (index + 1) * 100;
      if (copy.priority !== priority) {
        copy.priority = priority;
        copy.updatedAt = stamp;
        changedIds.push(id);
      }
      nextRules.push(copy);
    });
    return { rules: nextRules, changedIds: changedIds };
  }

  /**
   * Pure tag merge preview/apply on cloned state.
   * @param {object} params
   * @returns {object}
   */
  function mergeTagState(params) {
    var p = params || {};
    var sourceId = p.sourceId;
    var targetId = p.targetId;
    var dryRun = p.dryRun === undefined ? true : !!p.dryRun;
    var limit = Number.isInteger(p.limit) ? Math.min(Math.max(p.limit, 1), 200) : 50;
    var stamp = p.now || new Date().toISOString();

    var transactions = (p.transactions || []).map(function (tx) {
      return Object.assign({}, tx, {
        tags: (tx.tags || []).map(function (assignment) { return Object.assign({}, assignment); }),
      });
    });
    var tags = (p.tags || []).map(function (tag) { return Object.assign({}, tag); });
    var rules = (p.rules || []).map(function (rule) { return Object.assign({}, rule); });

    var source = tags.filter(function (tag) { return tag.id === sourceId; })[0];
    if (!source) throw ruleError('TAG_NOT_FOUND', 'Tag ' + sourceId + ' not found', 404);
    if (targetId === undefined || targetId === null) {
      throw ruleError('INVALID_TARGET', 'targetId is required', 422);
    }
    if (targetId === sourceId) throw ruleError('MERGE_SELF', 'Cannot merge a tag into itself', 422);
    var target = tags.filter(function (tag) { return tag.id === targetId; })[0];
    if (!target) throw ruleError('TAG_NOT_FOUND', 'Tag ' + targetId + ' not found', 404);

    var sourceRows = [];
    transactions.forEach(function (tx) {
      (tx.tags || []).forEach(function (assignment) {
        if (assignment.tagId === sourceId) sourceRows.push({ tx: tx, assignment: assignment });
      });
    });
    var assignmentsMoved = 0;
    var assignmentsCollapsed = 0;
    var changes = [];
    var changedTx = {};
    cleanTransactions(transactions, sourceRows, targetId, target, source, limit, changes, changedTx);
    var transactionsList = transactions;

    function addChange(tx, added, removed) {
      if (changes.length >= limit) return;
      changes.push({
        transactionId: tx.id,
        occurredOn: tx.occurredOn,
        title: tx.title,
        added: added,
        removed: removed,
      });
    }

    var signature = function (rule) {
      return (
        String(rule.match) +
        '\u0000' +
        String(rule.pattern) +
        '\u0000' +
        (rule.flags == null ? '' : String(rule.flags)) +
        '\u0000' +
        (ruleCaseSensitive(rule) ? '1' : '0')
      );
    };
    var groups = {};
    rules.forEach(function (rule) {
      var key = signature(rule);
      if (!groups[key]) groups[key] = [];
      groups[key].push(rule);
    });

    var rulesMoved = 0;
    var rulesDropped = 0;
    var changedRuleIds = {};
    var deletedRuleIds = [];
    var keepRuleIds = {};
    Object.keys(groups).forEach(function (key) {
      var group = groups[key];
      if (group.length === 1) {
        var only = group[0];
        keepRuleIds[only.id] = true;
        if (only.tagId === sourceId) {
          only.tagId = targetId;
          only.updatedAt = stamp;
          rulesMoved++;
          changedRuleIds[only.id] = true;
        }
        return;
      }
      group.sort(compareRules);
      var keep = group[0];
      keepRuleIds[keep.id] = true;
      group.forEach(function (rule) {
        if (rule === keep) {
          if (rule.tagId === sourceId) {
            rule.tagId = targetId;
            rule.updatedAt = stamp;
            rulesMoved++;
            changedRuleIds[rule.id] = true;
          }
        } else {
          deletedRuleIds.push(rule.id);
          rulesDropped++;
        }
      });
    });
    var nextRules = rules
      .filter(function (rule) { return keepRuleIds[rule.id]; })
      .map(function (rule) { return Object.assign({}, rule); });
    var nextTransactions = transactionsList;
    var nextTags = tags.filter(function (tag) { return tag.id !== sourceId; });

    // Remove any leftover source assignments (e.g. duplicates not visited).
    nextTransactions.forEach(function (tx) {
      if (!tx.tags) return;
      tx.tags = tx.tags.filter(function (assignment) {
        return assignment.tagId !== sourceId;
      });
    });

    return {
      dryRun: dryRun,
      source: { id: source.id, name: source.name },
      target: { id: target.id, name: target.name },
      assignmentsMoved: assignmentsMoved,
      assignmentsCollapsed: assignmentsCollapsed,
      rulesMoved: rulesMoved,
      rulesDropped: rulesDropped,
      changes: changes,
      changesTruncated: sourceRows.length > changes.length,
      transactions: nextTransactions,
      tags: nextTags,
      rules: nextRules,
      changedTransactionIds: Object.keys(changedTx),
      changedRuleIds: Object.keys(changedRuleIds),
      deletedRuleIds: deletedRuleIds,
      deletedTagId: sourceId,
    };

    function cleanTransactions(txs, rows, tgtId, tgt, src, lim, changeList, changed) {
      rows.forEach(function (row) {
        var tx = row.tx;
        var assignment = row.assignment;
        var targetAssignment = null;
        (tx.tags || []).forEach(function (other) {
          if (other.tagId === tgtId) targetAssignment = other;
        });
        if (targetAssignment) {
          assignmentsCollapsed++;
          if (assignment.source === 'manual') targetAssignment.source = 'manual';
          tx.tags = tx.tags.filter(function (other) {
            return !(other.tagId === sourceId);
          });
          changed[tx.id] = true;
          if (changeList.length < lim) {
            changeList.push({
              transactionId: tx.id,
              occurredOn: tx.occurredOn,
              title: tx.title,
              added: [],
              removed: [src.name],
            });
          }
        } else {
          assignment.tagId = tgtId;
          assignmentsMoved++;
          changed[tx.id] = true;
          if (changeList.length < lim) {
            changeList.push({
              transactionId: tx.id,
              occurredOn: tx.occurredOn,
              title: tx.title,
              added: [tgt.name],
              removed: [src.name],
            });
          }
        }
      });
      // collapse duplicate target assignments created by multiple source rows
      txs.forEach(function (tx) {
        if (!tx.tags || tx.tags.length < 2) return;
        var seen = {};
        tx.tags = tx.tags.filter(function (assignment) {
          if (seen[assignment.tagId]) return false;
          seen[assignment.tagId] = true;
          return true;
        });
      });
      // remove source tag from every transaction
      txs.forEach(function (tx) {
        if (!tx.tags) return;
        var hadSource = tx.tags.some(function (assignment) { return assignment.tagId === sourceId; });
        if (hadSource) {
          tx.tags = tx.tags.filter(function (assignment) { return assignment.tagId !== sourceId; });
          changed[tx.id] = true;
        }
      });
    }
  }

  /**
   * @param {Array<object>} tags
   * @param {object} rule
   * @returns {object}
   */
  function ruleToView(rule, tags) {
    var tag = null;
    for (var i = 0; i < (tags || []).length; i++) {
      if (tags[i].id === rule.tagId) {
        tag = { id: tags[i].id, name: tags[i].name, color: tags[i].color };
        break;
      }
    }
    return {
      id: rule.id,
      tag: tag || { id: rule.tagId, name: rule.tagId, color: null },
      match: rule.match,
      pattern: rule.pattern,
      flags: rule.flags,
      caseSensitive: rule.caseSensitive === true,
      priority: rule.priority,
      enabled: rule.enabled === true || rule.enabled === 1,
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    };
  }

  /**
   * @param {Array<object>} transactions
   * @param {Array<object>} tags
   * @param {object} rule
   * @returns {number}
   */
  function matchCount(transactions, rule) {
    var test = compileRule(rule);
    var count = 0;
    (transactions || []).forEach(function (tx) {
      if (test(tx.title)) count++;
    });
    return count;
  }

  return {
    MATCH_TYPES: MATCH_TYPES,
    ALLOWED_FLAGS: ALLOWED_FLAGS,
    MAX_PATTERN_LENGTH: MAX_PATTERN_LENGTH,
    MAX_TITLE_LENGTH: MAX_TITLE_LENGTH,
    MIN_PRIORITY: MIN_PRIORITY,
    MAX_PRIORITY: MAX_PRIORITY,
    PRIORITY_STEP: PRIORITY_STEP,
    ruleTagId: ruleTagId,
    ruleCaseSensitive: ruleCaseSensitive,
    compileRule: compileRule,
    matches: matches,
    compileRules: compileRules,
    activeRules: activeRules,
    nextPriority: nextPriority,
    validateRuleInput: validateRuleInput,
    applyRules: applyRules,
    reorderRules: reorderRules,
    mergeTagState: mergeTagState,
    ruleToView: ruleToView,
    matchCount: matchCount,
  };
});
