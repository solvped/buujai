/**
 * Store-backed tagging-rule mutations with mandatory re-application.
 */
define([
  '../components/encrypted-store',
  '../util/crypto',
  '../util/tag-rules',
], function (store, crypto, tagRules) {
  'use strict';

  function loadState() {
    var tags = store.getAll('tag');
    var rules = store.getAll('tag_rule');
    var transactions = store.getAll('transaction');
    return { tags: tags, rules: rules, transactions: transactions };
  }

  function ruleEntry(rule) {
    return { kind: 'tag_rule', id: rule.id, payload: rule };
  }

  function copyAffectedTransactions(transactions, diff) {
    var affected = {};
    (diff.added || []).forEach(function (pair) { affected[pair[0]] = true; });
    (diff.removed || []).forEach(function (pair) { affected[pair[0]] = true; });
    var copies = [];
    var byId = {};
    (transactions || []).forEach(function (tx) {
      if (!affected[tx.id]) return;
      var copy = Object.assign({}, tx, {
        tags: (tx.tags || []).map(function (assignment) {
          return Object.assign({}, assignment);
        }),
      });
      copies.push(copy);
      byId[tx.id] = copy;
    });
    return { copies: copies, byId: byId };
  }

  function runDiffAndApply(state, nextRules, now) {
    var started = Date.now();
    var diff = tagRules.computeDiff(state.transactions, state.tags, nextRules, { limit: 50 });
    // Never mutate store-cached views: apply the diff to copies of only the
    // transactions referenced by the diff.
    var affected = copyAffectedTransactions(state.transactions, diff);
    var changedIds = tagRules.applyDiff(affected.copies, diff, now);
    var changedSet = {};
    (changedIds || []).forEach(function (id) { changedSet[id] = true; });
    var transactionPuts = [];
    affected.copies.forEach(function (tx) {
      if (changedSet[tx.id]) {
        transactionPuts.push({ kind: 'transaction', id: tx.id, payload: tx });
      }
    });
    var summary = tagRules.toSummary(diff, { dryRun: false, durationMs: Date.now() - started });
    return {
      diff: diff,
      changedIds: changedIds,
      summary: summary,
      transactionPuts: transactionPuts,
    };
  }

  function simulate(change, limit) {
    var state = loadState();
    var started = Date.now();
    var rules = tagRules.buildSimulatedRules(state.tags, state.rules, change);
    var diff = tagRules.computeDiff(state.transactions, state.tags, rules, {
      limit: Number.isInteger(limit) ? limit : 50,
    });
    return Promise.resolve(tagRules.toSummary(diff, { dryRun: true, durationMs: Date.now() - started }));
  }

  function saveRule(input, existingId) {
    var state = loadState();
    var current = null;
    if (existingId) {
      for (var i = 0; i < state.rules.length; i++) {
        if (state.rules[i].id === existingId) {
          current = state.rules[i];
          break;
        }
      }
      if (!current) {
        var nf = new Error('Rule ' + existingId + ' not found');
        nf.code = 'RULE_NOT_FOUND';
        return Promise.reject(nf);
      }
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
    var now = new Date().toISOString();
    var id = existingId || crypto.generateRecordId();
    var nextRule = {
      id: id,
      tagId: validated.tagId,
      match: validated.match,
      pattern: validated.pattern,
      flags: validated.flags,
      caseSensitive: validated.caseSensitive,
      priority: validated.priority,
      enabled: validated.enabled,
      createdAt: current ? current.createdAt : now,
      updatedAt: now,
    };
    var nextRules = current
      ? state.rules.map(function (rule) { return (rule.id === id ? nextRule : rule); })
      : state.rules.concat([nextRule]);

    var applied = runDiffAndApply(state, nextRules, now);
    var puts = [ruleEntry(nextRule)].concat(applied.transactionPuts);
    return store.applyBatch({ puts: puts, deletes: [] }).then(function () {
      return {
        rule: tagRules.ruleToView(nextRule, state.tags),
        reapply: applied.summary,
      };
    });
  }

  function createRule(input) {
    return saveRule(input, null);
  }

  function updateRule(id, input) {
    return saveRule(input, id);
  }

  function setRuleEnabled(id, enabled) {
    var state = loadState();
    var current = null;
    for (var i = 0; i < state.rules.length; i++) {
      if (state.rules[i].id === id) {
        current = state.rules[i];
        break;
      }
    }
    if (!current) {
      var err = new Error('Rule ' + id + ' not found');
      err.code = 'RULE_NOT_FOUND';
      return Promise.reject(err);
    }
    var now = new Date().toISOString();
    var updated = Object.assign({}, current, { enabled: !!enabled, updatedAt: now });
    var nextRules = state.rules.map(function (rule) { return (rule.id === id ? updated : rule); });
    var applied = runDiffAndApply(state, nextRules, now);
    var puts = [ruleEntry(updated)].concat(applied.transactionPuts);
    return store.applyBatch({ puts: puts, deletes: [] }).then(function () {
      return { reapply: applied.summary };
    });
  }

  function deleteRule(id) {
    var state = loadState();
    var exists = state.rules.some(function (rule) { return rule.id === id; });
    if (!exists) {
      var err = new Error('Rule ' + id + ' not found');
      err.code = 'RULE_NOT_FOUND';
      return Promise.reject(err);
    }
    var nextRules = state.rules.filter(function (rule) { return rule.id !== id; });
    var now = new Date().toISOString();
    var applied = runDiffAndApply(state, nextRules, now);
    var puts = applied.transactionPuts;
    return store.applyBatch({ puts: puts, deletes: [id] }).then(function () {
      return { reapply: applied.summary };
    });
  }

  function reorderRules(ids) {
    var state = loadState();
    var now = new Date().toISOString();
    var reordered;
    try {
      reordered = tagRules.reorderRules(state.rules, ids, now);
    } catch (err) {
      return Promise.reject(err);
    }
    var applied = runDiffAndApply(state, reordered.rules, now);
    var changedRules = {};
    reordered.changedIds.forEach(function (id) { changedRules[id] = true; });
    var rulePuts = reordered.rules
      .filter(function (rule) { return changedRules[rule.id]; })
      .map(ruleEntry);
    var puts = rulePuts.concat(applied.transactionPuts);
    return store.applyBatch({ puts: puts, deletes: [] }).then(function () {
      return {
        reapply: applied.summary,
        items: reordered.rules
          .slice()
          .sort(function (a, b) {
            return (a.priority - b.priority) || (String(a.id) < String(b.id) ? -1 : 1);
          })
          .map(function (rule) { return tagRules.ruleToView(rule, state.tags); }),
      };
    });
  }

  function reapplyAll(dryRun) {
    var state = loadState();
    var started = Date.now();
    var diff = tagRules.computeDiff(state.transactions, state.tags, state.rules, { limit: 50 });
    if (dryRun) {
      return Promise.resolve(tagRules.toSummary(diff, { dryRun: true, durationMs: Date.now() - started }));
    }
    var now = new Date().toISOString();
    var affected = copyAffectedTransactions(state.transactions, diff);
    var changedIds = tagRules.applyDiff(affected.copies, diff, now);
    var changedSet = {};
    (changedIds || []).forEach(function (id) { changedSet[id] = true; });
    var puts = [];
    affected.copies.forEach(function (tx) {
      if (changedSet[tx.id]) puts.push({ kind: 'transaction', id: tx.id, payload: tx });
    });
    var summary = tagRules.toSummary(diff, { dryRun: false, durationMs: Date.now() - started });
    if (!puts.length) return Promise.resolve(summary);
    return store.applyBatch({ puts: puts, deletes: [] }).then(function () {
      return summary;
    });
  }

  return {
    simulate: simulate,
    createRule: createRule,
    updateRule: updateRule,
    setRuleEnabled: setRuleEnabled,
    deleteRule: deleteRule,
    reorderRules: reorderRules,
    reapplyAll: reapplyAll,
  };
});
