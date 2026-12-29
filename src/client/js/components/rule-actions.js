/**
 * Store-backed tagging-rule actions. Rules are only evaluated during CSV
 * import; rule mutations write rule records and never touch transactions.
 */
define([
  '../components/encrypted-store',
  '../util/crypto',
  '../util/tag-rules',
], function (store, crypto, tagRules) {
  'use strict';

  function loadRuleState() {
    var tags = store.getAll('tag');
    var rules = store.getAll('tag_rule');
    return { tags: tags, rules: rules };
  }

  function loadPreviewState() {
    var tags = store.getAll('tag');
    var rules = store.getAll('tag_rule');
    var transactions = store.getAll('transaction');
    return { tags: tags, rules: rules, transactions: transactions };
  }

  function findRule(rules, id) {
    for (var i = 0; i < rules.length; i++) {
      if (rules[i].id === id) return rules[i];
    }
    return null;
  }

  function notFound(id) {
    var err = new Error('Rule ' + id + ' not found');
    err.code = 'RULE_NOT_FOUND';
    return err;
  }

  function ruleEntry(rule) {
    return { kind: 'tag_rule', id: rule.id, payload: rule };
  }

  function buildRecord(id, validated, createdAt, now) {
    return {
      id: id,
      tagId: validated.tagId,
      match: validated.match,
      pattern: validated.pattern,
      flags: validated.flags,
      caseSensitive: validated.caseSensitive,
      priority: validated.priority,
      enabled: validated.enabled,
      createdAt: createdAt,
      updatedAt: now,
    };
  }

  /**
   * Read-only preview of how many existing transactions match the pending
   * rule. Never writes.
   * @param {object} input
   * @param {string|null} [existingId]
   * @returns {Promise<{enabled: boolean, matchCount: number}>}
   */
  function previewRule(input, existingId) {
    var state = loadPreviewState();
    var current = null;
    if (existingId) {
      current = findRule(state.rules, existingId);
      if (!current) return Promise.reject(notFound(existingId));
    }
    var validated;
    try {
      validated = tagRules.validateRuleInput(input, {
        tags: state.tags,
        rules: state.rules,
        current: current,
      });
    } catch (err) {
      return Promise.reject(err);
    }
    if (!validated.enabled) {
      return Promise.resolve({ enabled: false, matchCount: 0 });
    }
    var rule = Object.assign({ id: existingId || 'preview' }, validated);
    return Promise.resolve({
      enabled: true,
      matchCount: tagRules.matchCount(state.transactions, rule),
    });
  }

  /**
   * @param {object} input
   * @returns {Promise<{rule: object}>}
   */
  function createRule(input) {
    var state = loadRuleState();
    var validated;
    try {
      validated = tagRules.validateRuleInput(input, {
        tags: state.tags,
        rules: state.rules,
        current: null,
      });
    } catch (err) {
      return Promise.reject(err);
    }
    var now = new Date().toISOString();
    var rule = buildRecord(crypto.generateRecordId(), validated, now, now);
    return store.save('tag_rule', rule).then(function () {
      return { rule: tagRules.ruleToView(rule, state.tags) };
    });
  }

  /**
   * @param {string} id
   * @param {object} input
   * @returns {Promise<{rule: object}>}
   */
  function updateRule(id, input) {
    var state = loadRuleState();
    var current = findRule(state.rules, id);
    if (!current) return Promise.reject(notFound(id));
    var validated;
    try {
      validated = tagRules.validateRuleInput(input, {
        tags: state.tags,
        rules: state.rules,
        current: current,
      });
    } catch (err) {
      return Promise.reject(err);
    }
    var now = new Date().toISOString();
    var rule = buildRecord(id, validated, current.createdAt, now);
    return store.save('tag_rule', rule).then(function () {
      return { rule: tagRules.ruleToView(rule, state.tags) };
    });
  }

  /**
   * @param {string} id
   * @param {boolean} enabled
   * @returns {Promise<{rule: object}>}
   */
  function setRuleEnabled(id, enabled) {
    var state = loadRuleState();
    var current = findRule(state.rules, id);
    if (!current) return Promise.reject(notFound(id));
    var now = new Date().toISOString();
    var updated = Object.assign({}, current, { enabled: !!enabled, updatedAt: now });
    return store.save('tag_rule', updated).then(function () {
      return { rule: tagRules.ruleToView(updated, state.tags) };
    });
  }

  /**
   * @param {string} id
   * @returns {Promise<{deleted: string}>}
   */
  function deleteRule(id) {
    var state = loadRuleState();
    var current = findRule(state.rules, id);
    if (!current) return Promise.reject(notFound(id));
    return store.remove(id).then(function () {
      return { deleted: id };
    });
  }

  /**
   * @param {string[]} ids
   * @returns {Promise<{items: Array<object>}>}
   */
  function reorderRules(ids) {
    var state = loadRuleState();
    var now = new Date().toISOString();
    var reordered;
    try {
      reordered = tagRules.reorderRules(state.rules, ids, now);
    } catch (err) {
      return Promise.reject(err);
    }
    var changedRules = {};
    reordered.changedIds.forEach(function (id) { changedRules[id] = true; });
    var puts = reordered.rules
      .filter(function (rule) { return changedRules[rule.id]; })
      .map(ruleEntry);
    var persist = puts.length
      ? store.applyBatch({ puts: puts, deletes: [] })
      : Promise.resolve();
    return persist.then(function () {
      return {
        items: reordered.rules
          .slice()
          .sort(function (a, b) {
            return (a.priority - b.priority) || (String(a.id) < String(b.id) ? -1 : 1);
          })
          .map(function (rule) { return tagRules.ruleToView(rule, state.tags); }),
      };
    });
  }

  return {
    previewRule: previewRule,
    createRule: createRule,
    updateRule: updateRule,
    setRuleEnabled: setRuleEnabled,
    deleteRule: deleteRule,
    reorderRules: reorderRules,
  };
});
