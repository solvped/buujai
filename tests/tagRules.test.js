import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const tagRules = loader.load('util/tag-rules');
const { validateRuleInput, matches, compileRule, computeDiff, runReapply, simulate, mergeTagState, reorderRules } = tagRules;

const NOW = '2026-03-01T10:00:00.000Z';
const TAG1 = '1'.repeat(32);
const TAG2 = '2'.repeat(32);
const TAG3 = '3'.repeat(32);

function tag(id, name) {
  return { id, name, color: '#198754', createdAt: NOW };
}
function tx(id, title, tags = []) {
  return {
    id,
    occurredOn: '2026-03-01',
    title,
    amountMinor: -1000,
    currency: 'EUR',
    tags: tags.map((a) => ({ tagId: a[0], source: a[1], createdAt: NOW })),
    createdAt: NOW,
  };
}
function rule(over = {}) {
  return {
    id: 'r1',
    tagId: TAG1,
    match: 'contains',
    pattern: 'rewe',
    flags: null,
    caseSensitive: false,
    priority: 100,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}
const TAGS = [tag(TAG1, 'groceries'), tag(TAG2, 'misc'), tag(TAG3, 'transport')];

describe('tag rule validation', () => {
  test('rejects invalid regex, unsupported flags, empty/long patterns, bad match/priority/tag', () => {
    const ctx = { tags: TAGS, rules: [] };
    expect(() => validateRuleInput({ tagId: TAG1, match: 'regex', pattern: '[' }, ctx)).toThrow();
    try { validateRuleInput({ tagId: TAG1, match: 'regex', pattern: '[' }, ctx); } catch (e) { expect(e.code).toBe('INVALID_REGEX'); }
    try { validateRuleInput({ tagId: TAG1, match: 'regex', pattern: 'REWE', flags: 'gi' }, ctx); } catch (e) {
      expect(e.code).toBe('UNSUPPORTED_FLAG');
      expect(e.message).toContain('g');
    }
    try { validateRuleInput({ tagId: TAG1, match: 'contains', pattern: '' }, ctx); } catch (e) { expect(e.code).toBe('INVALID_PATTERN'); }
    try { validateRuleInput({ tagId: TAG1, match: 'contains', pattern: 'x'.repeat(257) }, ctx); } catch (e) { expect(e.code).toBe('INVALID_PATTERN'); }
    try { validateRuleInput({ tagId: TAG1, match: 'nope', pattern: 'x' }, ctx); } catch (e) { expect(e.code).toBe('INVALID_MATCH'); }
    try { validateRuleInput({ tagId: TAG1, match: 'contains', pattern: 'x', priority: -1 }, ctx); } catch (e) {
      expect(e.code).toBe('INVALID_PRIORITY');
      expect(e.message).toBe('priority must be a non-negative integer');
      expect(e.status).toBe(422);
    }
    try { validateRuleInput({ tagId: TAG1, match: 'contains', pattern: 'x', priority: 1.5 }, ctx); } catch (e) {
      expect(e.code).toBe('INVALID_PRIORITY');
    }
    expect(validateRuleInput({ tagId: TAG1, match: 'contains', pattern: 'x', priority: 0 }, ctx).priority).toBe(0);
    expect(validateRuleInput({ tagId: TAG1, match: 'contains', pattern: 'x', priority: 100 }, ctx).priority).toBe(100);
    try { validateRuleInput({ tagId: '9'.repeat(32), match: 'contains', pattern: 'x' }, ctx); } catch (e) { expect(e.code).toBe('TAG_NOT_FOUND'); }
  });

  test('nextPriority ignores negative legacy priorities and returns max + 100', () => {
    expect(tagRules.nextPriority([])).toBe(100);
    expect(tagRules.nextPriority([rule({ priority: -5 }), rule({ id: 'r2', priority: -100 })])).toBe(100);
    expect(tagRules.nextPriority([rule({ priority: -5 }), rule({ id: 'r2', priority: 200 })])).toBe(300);
  });

  test('editing a legacy negative rule without an input priority normalizes it to 0', () => {
    const current = rule({ priority: -5 });
    const validated = validateRuleInput(
      { tagId: TAG1, match: 'contains', pattern: 'rewe' },
      { tags: TAGS, rules: [current], current }
    );
    expect(validated.priority).toBe(0);
    const kept = validateRuleInput(
      { tagId: TAG1, match: 'contains', pattern: 'rewe' },
      { tags: TAGS, rules: [rule({ priority: 400 })], current: rule({ priority: 400 }) }
    );
    expect(kept.priority).toBe(400);
    try {
      validateRuleInput(
        { tagId: TAG1, match: 'contains', pattern: 'rewe', priority: -5 },
        { tags: TAGS, rules: [current], current }
      );
      throw new Error('should fail');
    } catch (err) {
      expect(err.code).toBe('INVALID_PRIORITY');
    }
  });

  test('accepts valid rules, defaults regex flags to i, clears non-regex flags, assigns next priority', () => {
    let validated = validateRuleInput({ tagId: TAG1, match: 'regex', pattern: '^REWE' }, { tags: TAGS, rules: [] });
    expect(validated.flags).toBe('i');
    expect(validated.priority).toBe(100);
    expect(validated.caseSensitive).toBe(false);
    expect(validated.case_sensitive).toBe(0);
    validated = validateRuleInput({ tagId: TAG1, match: 'contains', pattern: 'REWE', flags: 'i' }, { tags: TAGS, rules: [rule({ priority: 200 })] });
    expect(validated.flags).toBeNull();
    expect(validated.priority).toBe(300);
  });
});

describe('tag rule matching', () => {
  test('contains/starts_with/ends_with/equals case sensitivity and regex flags', () => {
    expect(matches(rule({ match: 'contains', pattern: 'rewe' }), 'REWE Einkauf')).toBe(true);
    expect(matches(rule({ match: 'contains', pattern: 'rewe', caseSensitive: true }), 'REWE Einkauf')).toBe(false);
    expect(matches(rule({ match: 'starts_with', pattern: 'REWE' }), 'REWE Markt')).toBe(true);
    expect(matches(rule({ match: 'starts_with', pattern: 'REWE' }), 'Bei REWE')).toBe(false);
    expect(matches(rule({ match: 'ends_with', pattern: 'GmbH' }), 'ACME GmbH')).toBe(true);
    expect(matches(rule({ match: 'equals', pattern: 'Lohn' }), 'Lohn')).toBe(true);
    expect(matches(rule({ match: 'equals', pattern: 'Lohn' }), 'Lohn März')).toBe(false);
    expect(matches(rule({ match: 'regex', pattern: '^REWE', flags: '' }), 'rewe')).toBe(false);
    expect(matches(rule({ match: 'regex', pattern: '^REWE', flags: null }), 'rewe')).toBe(true);
    expect(matches(rule({ match: 'contains', pattern: 'XYZ' }), 'a'.repeat(512) + 'XYZ')).toBe(false);
    expect(matches(rule({ match: 'contains', pattern: 'Cafe' }), 'Café')).toBe(false);
    expect(() => compileRule(rule({ match: 'regex', pattern: '[' }))).toThrow();
  });

  test('applyRules is additive, skips invalid regex and dedupes tag ids', () => {
    const rules = [
      { id: '1', tagId: TAG1, match: 'contains', pattern: 'rewe', priority: 10, enabled: true },
      { id: '2', tagId: TAG2, match: 'regex', pattern: '^bahnhof', flags: 'i', priority: 20, enabled: true },
      { id: '3', tagId: TAG1, match: 'starts_with', pattern: 'REWE', priority: 30, enabled: true },
      { id: '4', tagId: TAG3, match: 'regex', pattern: '([', flags: 'i', priority: 40, enabled: true },
    ];
    const res = tagRules.applyRules('rewe Einkauf', rules);
    expect(res.tagIds).toEqual([TAG1]);
    expect(res.invalidRuleIds).toEqual(['4']);
    expect(tagRules.applyRules('Bahnhof Apotheke', rules).tagIds).toEqual([TAG2]);
  });
});

describe('tag rule re-application', () => {
  test('adds all matching tags, dedupes same tag, ignores disabled, preserves manual', () => {
    const transactions = [
      tx('t1', 'REWE Einkauf'),
      tx('t2', 'REWE Einkauf', [[TAG1, 'manual']]),
      tx('t3', 'Cafe'),
    ];
    const rules = [
      rule({ id: 'r1', tagId: TAG1, pattern: 'REWE', priority: 100 }),
      rule({ id: 'r2', tagId: TAG2, pattern: 'Einkauf', priority: 200 }),
      rule({ id: 'r3', tagId: TAG3, pattern: 'Cafe', enabled: false, priority: 300 }),
    ];
    const summary = runReapply(transactions, TAGS, rules, { dryRun: false, now: NOW });
    expect(summary.transactionsScanned).toBe(3);
    expect(summary.transactionsChanged).toBe(2);
    expect(summary.assignmentsAdded).toBe(3);
    expect(transactions[0].tags.map((a) => a.tagId)).toEqual([TAG1, TAG2]);
    expect(transactions[1].tags.map((a) => a.tagId)).toEqual([TAG1, TAG2]);
    expect(transactions[1].tags[0].source).toBe('manual');
    expect(transactions[1].tags[1].source).toBe('rule');
    expect(transactions[2].tags).toEqual([]);
    const again = runReapply(transactions, TAGS, rules, { dryRun: false, now: NOW });
    expect(again.transactionsChanged).toBe(0);
    expect(again.assignmentsAdded).toBe(0);
  });

  test('deleting/disabling a rule removes its rule assignments but keeps manual tags', () => {
    const transactions = [tx('t1', 'REWE Einkauf', [[TAG1, 'rule'], [TAG2, 'manual']])];
    const summary = runReapply(transactions, TAGS, [], { dryRun: false, now: NOW });
    expect(summary.assignmentsRemoved).toBe(1);
    expect(transactions[0].tags).toEqual([{ tagId: TAG2, source: 'manual', createdAt: NOW }]);
  });

  test('simulate writes nothing and reports changed counts', () => {
    const transactions = [tx('t1', 'REWE Einkauf'), tx('t2', 'Cafe')];
    const rules = [rule({ tagId: TAG1, pattern: 'REWE' })];
    const before = JSON.stringify(transactions);
    return simulate(transactions, TAGS, rules, {
      change: { op: 'delete', rule: { id: 'r1' } },
      limit: 5,
    }).then((summary) => {
      expect(summary.dryRun).toBe(true);
      expect(summary.assignmentsRemoved).toBe(0); // no rule assignment currently stored
      expect(JSON.stringify(transactions)).toBe(before);
      return simulate(transactions, TAGS, [], {
        change: { op: 'create', rule: { tagId: TAG1, match: 'contains', pattern: 'REWE' } },
        limit: 5,
      });
    }).then((summary) => {
      expect(summary.transactionsChanged).toBe(1);
      expect(summary.assignmentsAdded).toBe(1);
      expect(JSON.stringify(transactions)).toBe(before);
    });
  });

  test('simulate delete reports current assignment count', () => {
    const transactions = [tx('t1', 'REWE Einkauf', [[TAG1, 'rule']]), tx('t2', 'REWE Markt', [[TAG1, 'rule']])];
    const rules = [rule({ tagId: TAG1, pattern: 'REWE' })];
    return simulate(transactions, TAGS, rules, { change: { op: 'delete', rule: { id: 'r1' } } }).then((summary) => {
      expect(summary.assignmentsRemoved).toBe(2);
      expect(summary.transactionsChanged).toBe(2);
    });
  });

  test('computeDiff reports tagCounts and change names', () => {
    const transactions = [tx('t1', 'REWE Einkauf'), tx('t2', 'Cafe')];
    const diff = computeDiff(transactions, TAGS, [rule({ tagId: TAG1, pattern: 'REWE' })]);
    expect(diff.assignmentsAdded).toBe(1);
    expect(diff.tagCounts).toEqual({ [TAG1]: 1 });
    expect(diff.changes[0].added).toEqual(['groceries']);
  });

  test('reorderRules assigns (index + 1) * 100 priorities and validates the id set', () => {
    const rules = [rule({ id: 'a', priority: 100 }), rule({ id: 'b', priority: 200 }), rule({ id: 'c', priority: 300 })];
    const res = reorderRules(rules, ['c', 'a', 'b'], NOW);
    expect(res.rules.map((r) => [r.id, r.priority])).toEqual([['c', 100], ['a', 200], ['b', 300]]);
    try {
      reorderRules(rules, ['a', 'a', 'b'], NOW);
      throw new Error('should fail');
    } catch (err) {
      expect(err.code).toBe('INVALID_ORDER');
    }
  });

  test('reorderRules supports more than 100 rules with priorities 100..10100', () => {
    const records = loader.load('util/records');
    const rules = [];
    for (let i = 1; i <= 101; i++) {
      rules.push(rule({ id: 'r' + i, priority: i * 100 }));
    }
    const ids = rules.map((r) => r.id).reverse();
    const res = reorderRules(rules, ids, NOW);
    expect(res.rules[0].priority).toBe(100);
    expect(res.rules[100].priority).toBe(10100);
    res.rules.forEach((r, index) => {
      expect(r.priority).toBe((index + 1) * 100);
      const payload = {
        v: 1,
        kind: 'tag_rule',
        tagId: TAG1,
        match: r.match,
        pattern: r.pattern,
        flags: r.flags,
        caseSensitive: r.caseSensitive,
        priority: r.priority,
        enabled: r.enabled,
        createdAt: NOW,
        updatedAt: NOW,
      };
      expect(records.validateRecord('tag_rule', payload)).toBe(true);
    });
  });
});

describe('tag merge helper', () => {
  test('moves/collapses assignments, repoints/dedupes rules and deletes source in dry-run and apply', () => {
    const transactions = [
      tx('t1', 'A', [[TAG1, 'manual']]),
      tx('t2', 'B', [[TAG1, 'rule'], [TAG2, 'rule']]),
      tx('t3', 'C', [[TAG2, 'rule']]),
      tx('t4', 'REWE'),
    ];
    const rules = [
      rule({ id: 'r1', tagId: TAG1, pattern: 'REWE', priority: 100 }),
      rule({ id: 'r2', tagId: TAG2, pattern: 'REWE', priority: 200 }),
    ];
    const dry = mergeTagState({
      transactions,
      tags: TAGS,
      rules,
      sourceId: TAG1,
      targetId: TAG2,
      dryRun: true,
      now: NOW,
    });
    expect(dry.assignmentsMoved).toBe(1);
    expect(dry.assignmentsCollapsed).toBe(1);
    expect(dry.rulesDropped).toBe(1);
    expect(dry.tags.map((t) => t.id)).toEqual([TAG2, TAG3]);
    expect(transactions[0].tags[0].tagId).toBe(TAG1); // pure preview does not mutate input
    const applied = mergeTagState({
      transactions,
      tags: TAGS,
      rules,
      sourceId: TAG1,
      targetId: TAG2,
      dryRun: false,
      now: NOW,
    });
    const t1 = applied.transactions.find((t) => t.id === 't1');
    expect(t1.tags).toEqual([{ tagId: TAG2, source: 'manual', createdAt: NOW }]);
    expect(applied.tags.some((t) => t.id === TAG1)).toBe(false);
    expect(applied.deletedTagId).toBe(TAG1);
  });
});
