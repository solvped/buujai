import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import {
  validateRuleInput,
  matches,
  compileRule,
  reapply,
  simulate,
  computeDiff,
} from '../src/server/services/tagRules.js';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function now() {
  return new Date().toISOString();
}

function seedDb() {
  const db = openDatabase(':memory:');
  db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run('groceries', '#198754', now());
  db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run('misc', '#6c757d', now());
  return db;
}

let fingerprintSeq = 0;
function addTransaction(db, title, occurredOn = '2026-03-01', amountMinor = -1000) {
  fingerprintSeq++;
  const result = db
    .query(
      `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
       VALUES (?, ?, ?, ?, ?, 'csv', ?)`
    )
    .run(occurredOn, title, amountMinor, 'EUR', `fp-${fingerprintSeq}`, now());
  return Number(result.lastInsertRowid);
}

function addRule(db, over = {}) {
  const rule = {
    tag_id: 1,
    match: 'contains',
    pattern: 'REWE',
    flags: null,
    case_sensitive: 0,
    priority: 100,
    enabled: 1,
    ...over,
  };
  const result = db
    .query(
      `INSERT INTO tag_rules (tag_id, match, pattern, flags, case_sensitive, priority, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(rule.tag_id, rule.match, rule.pattern, rule.flags, rule.case_sensitive, rule.priority, rule.enabled, now(), now());
  return Number(result.lastInsertRowid);
}

function rule(over = {}) {
  return {
    id: 1,
    tag_id: 1,
    match: 'contains',
    pattern: 'rewe',
    flags: null,
    case_sensitive: 0,
    priority: 100,
    enabled: 1,
    ...over,
  };
}

function tagRows(db, transactionId) {
  return db
    .query('SELECT tag_id, source FROM transaction_tags WHERE transaction_id = ? ORDER BY tag_id')
    .all(transactionId);
}

function allTagRows(db) {
  return db.query('SELECT transaction_id, tag_id, source FROM transaction_tags ORDER BY transaction_id, tag_id').all();
}

// ---------------------------------------------------------------------------
// rule validation
// ---------------------------------------------------------------------------

describe('rule validation', () => {
  test('rejects a regex that does not compile', () => {
    const db = seedDb();
    expect(() => validateRuleInput(db, { tagId: 1, match: 'regex', pattern: '[' })).toThrow();
    try {
      validateRuleInput(db, { tagId: 1, match: 'regex', pattern: '[' });
    } catch (err) {
      expect(err.code).toBe('INVALID_REGEX');
    }
  });

  test('rejects the g flag, naming it', () => {
    const db = seedDb();
    try {
      validateRuleInput(db, { tagId: 1, match: 'regex', pattern: 'REWE', flags: 'gi' });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('UNSUPPORTED_FLAG');
      expect(err.message).toContain('g');
    }
  });

  test('rejects an empty pattern', () => {
    const db = seedDb();
    try {
      validateRuleInput(db, { tagId: 1, match: 'contains', pattern: '' });
    } catch (err) {
      expect(err.code).toBe('INVALID_PATTERN');
    }
  });

  test('rejects a pattern over 256 characters', () => {
    const db = seedDb();
    try {
      validateRuleInput(db, { tagId: 1, match: 'contains', pattern: 'x'.repeat(257) });
    } catch (err) {
      expect(err.code).toBe('INVALID_PATTERN');
    }
  });

  test('rejects an unknown match type', () => {
    const db = seedDb();
    try {
      validateRuleInput(db, { tagId: 1, match: 'nope', pattern: 'x' });
    } catch (err) {
      expect(err.code).toBe('INVALID_MATCH');
    }
  });

  test('rejects an out-of-range priority', () => {
    const db = seedDb();
    try {
      validateRuleInput(db, { tagId: 1, match: 'contains', pattern: 'x', priority: 10001 });
    } catch (err) {
      expect(err.code).toBe('INVALID_PRIORITY');
    }
  });

  test('rejects a nonexistent tag', () => {
    const db = seedDb();
    try {
      validateRuleInput(db, { tagId: 999, match: 'contains', pattern: 'x' });
    } catch (err) {
      expect(err.code).toBe('TAG_NOT_FOUND');
    }
  });

  test('accepts a valid rule and defaults flags to i for regex', () => {
    const db = seedDb();
    const validated = validateRuleInput(db, { tagId: 1, match: 'regex', pattern: '^REWE' });
    expect(validated.flags).toBe('i');
    expect(validated.priority).toBe(100);
    expect(validated.case_sensitive).toBe(0);
  });

  test('clears flags for non-regex matches', () => {
    const db = seedDb();
    const validated = validateRuleInput(db, { tagId: 1, match: 'contains', pattern: 'REWE', flags: 'i' });
    expect(validated.flags).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// matching
// ---------------------------------------------------------------------------

describe('matching', () => {
  test('contains is case-insensitive by default', () => {
    expect(matches(rule({ match: 'contains', pattern: 'rewe', case_sensitive: 0 }), 'REWE Einkauf')).toBe(true);
    expect(matches(rule({ match: 'contains', pattern: 'rewe', case_sensitive: 1 }), 'REWE Einkauf')).toBe(false);
  });

  test('starts_with', () => {
    const r = rule({ match: 'starts_with', pattern: 'REWE' });
    expect(matches(r, 'REWE Markt')).toBe(true);
    expect(matches(r, 'Bei REWE')).toBe(false);
  });

  test('ends_with', () => {
    expect(matches(rule({ match: 'ends_with', pattern: 'GmbH' }), 'ACME GmbH')).toBe(true);
  });

  test('equals', () => {
    const r = rule({ match: 'equals', pattern: 'Lohn' });
    expect(matches(r, 'Lohn')).toBe(true);
    expect(matches(r, 'Lohn März')).toBe(false);
  });

  test('regex with empty flags is case-sensitive', () => {
    expect(matches(rule({ match: 'regex', pattern: '^REWE', flags: '' }), 'rewe')).toBe(false);
  });

  test('regex defaults to the i flag', () => {
    expect(matches(rule({ match: 'regex', pattern: '^REWE', flags: null }), 'rewe')).toBe(true);
  });

  test('titles are truncated to 512 characters before matching', () => {
    const title = 'a'.repeat(550) + 'XYZ';
    expect(title.length).toBeGreaterThan(512);
    expect(matches(rule({ match: 'contains', pattern: 'XYZ' }), title)).toBe(false);
  });

  test('no accent folding', () => {
    expect(matches(rule({ match: 'contains', pattern: 'Cafe' }), 'Café')).toBe(false);
  });

  test('compileRule throws on an invalid regex', () => {
    expect(() => compileRule(rule({ match: 'regex', pattern: '[' }))).toThrow();
  });
});

// ---------------------------------------------------------------------------
// assignment semantics
// ---------------------------------------------------------------------------

describe('assignment semantics', () => {
  test('three matching rules assign all three tags', async () => {
    const db = seedDb();
    db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run('transport', '#0d6efd', now());
    const tx = addTransaction(db, 'REWE Einkauf');
    addRule(db, { tag_id: 1, pattern: 'REWE' });
    addRule(db, { tag_id: 2, pattern: 'Einkauf' });
    addRule(db, { tag_id: 3, pattern: 'rewe', case_sensitive: 0 });

    await reapply(db, { dryRun: false });
    expect(tagRows(db, tx)).toEqual([
      { tag_id: 1, source: 'rule' },
      { tag_id: 2, source: 'rule' },
      { tag_id: 3, source: 'rule' },
    ]);
  });

  test('two rules pointing at the same tag store one row', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    addRule(db, { tag_id: 1, pattern: 'REWE' });
    addRule(db, { tag_id: 1, pattern: 'Einkauf', priority: 200 });

    await reapply(db, { dryRun: false });
    expect(tagRows(db, tx)).toEqual([{ tag_id: 1, source: 'rule' }]);
  });

  test('a disabled rule contributes nothing', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    addRule(db, { tag_id: 1, pattern: 'REWE', enabled: 0 });

    await reapply(db, { dryRun: false });
    expect(tagRows(db, tx)).toEqual([]);
  });

  test('a manual tag matched by a rule stays manual', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, 1, 'manual', ?)").run(
      tx,
      now()
    );
    addRule(db, { tag_id: 1, pattern: 'REWE' });

    await reapply(db, { dryRun: false });
    expect(tagRows(db, tx)).toEqual([{ tag_id: 1, source: 'manual' }]);
  });

  test('rules at priority 100 and 200 both assign, in order', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    addRule(db, { tag_id: 1, pattern: 'REWE', priority: 100 });
    addRule(db, { tag_id: 2, pattern: 'Einkauf', priority: 200 });

    await reapply(db, { dryRun: false });
    expect(tagRows(db, tx)).toEqual([
      { tag_id: 1, source: 'rule' },
      { tag_id: 2, source: 'rule' },
    ]);
  });
});

// ---------------------------------------------------------------------------
// re-application
// ---------------------------------------------------------------------------

describe('re-application', () => {
  test('creating a rule assigns its tag and reports one changed transaction', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    addRule(db, { tag_id: 1, pattern: 'REWE' });

    const summary = await reapply(db, { dryRun: false });
    expect(summary.transactionsScanned).toBe(1);
    expect(summary.transactionsChanged).toBe(1);
    expect(summary.assignmentsAdded).toBe(1);
    expect(summary.dryRun).toBe(false);
    expect(tagRows(db, tx)).toEqual([{ tag_id: 1, source: 'rule' }]);
  });

  test('deleting the rule removes the assignment', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    const ruleId = addRule(db, { tag_id: 1, pattern: 'REWE' });
    await reapply(db, { dryRun: false });

    db.query('DELETE FROM tag_rules WHERE id = ?').run(ruleId);
    const summary = await reapply(db, { dryRun: false });
    expect(summary.assignmentsRemoved).toBe(1);
    expect(tagRows(db, tx)).toEqual([]);
  });

  test('disabling a rule removes its assignments', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    const ruleId = addRule(db, { tag_id: 1, pattern: 'REWE' });
    await reapply(db, { dryRun: false });

    db.query('UPDATE tag_rules SET enabled = 0 WHERE id = ?').run(ruleId);
    const summary = await reapply(db, { dryRun: false });
    expect(summary.assignmentsRemoved).toBe(1);
    expect(tagRows(db, tx)).toEqual([]);
  });

  test('a manual tag survives a rule-triggered re-apply', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'Cafe Central');
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, 2, 'manual', ?)").run(
      tx,
      now()
    );
    addRule(db, { tag_id: 1, pattern: 'REWE' });

    await reapply(db, { dryRun: false });
    expect(tagRows(db, tx)).toEqual([{ tag_id: 2, source: 'manual' }]);
  });

  test('simulate writes nothing', async () => {
    const db = seedDb();
    addTransaction(db, 'REWE Einkauf');
    const before = JSON.stringify(allTagRows(db));

    const summary = await simulate(db, {
      change: { op: 'create', rule: { tagId: 1, match: 'contains', pattern: 'REWE' } },
    });
    expect(summary.dryRun).toBe(true);
    expect(summary.assignmentsAdded).toBe(1);
    expect(JSON.stringify(allTagRows(db))).toBe(before);
  });

  test('simulate delete reports the rule current assignment count', async () => {
    const db = seedDb();
    addTransaction(db, 'REWE Einkauf');
    addTransaction(db, 'REWE Markt');
    addTransaction(db, 'Cafe Central');
    const ruleId = addRule(db, { tag_id: 1, pattern: 'REWE' });
    await reapply(db, { dryRun: false });

    const summary = await simulate(db, { change: { op: 'delete', rule: { id: ruleId } } });
    expect(summary.assignmentsRemoved).toBe(2);
    expect(summary.transactionsChanged).toBe(2);
  });

  test('a re-apply that throws rolls back and surfaces REAPPLY_FAILED', async () => {
    const db = seedDb();
    addTransaction(db, 'REWE Einkauf');
    addRule(db, { tag_id: 1, pattern: 'REWE' });
    db.run(
      `CREATE TRIGGER boom BEFORE INSERT ON transaction_tags
       BEGIN SELECT RAISE(ABORT, 'boom'); END;`
    );

    let caught = null;
    try {
      await reapply(db, { dryRun: false });
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    expect(caught.code).toBe('REAPPLY_FAILED');
    expect(allTagRows(db)).toEqual([]);
  });

  test('two concurrent re-applies both complete with a single-run final state', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    addRule(db, { tag_id: 1, pattern: 'REWE' });

    const [a, b] = await Promise.all([reapply(db, { dryRun: false }), reapply(db, { dryRun: false })]);
    expect(a.transactionsChanged).toBe(1);
    expect(b.transactionsChanged).toBe(0); // second run sees the first run's result
    expect(tagRows(db, tx)).toEqual([{ tag_id: 1, source: 'rule' }]);
  });

  test('a manual tag matched by a rule stays manual and is not counted as a change', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, 1, 'manual', ?)").run(
      tx,
      now()
    );
    addRule(db, { tag_id: 1, pattern: 'REWE' });

    const summary = await reapply(db, { dryRun: false });
    expect(tagRows(db, tx)).toEqual([{ tag_id: 1, source: 'manual' }]);
    expect(summary.assignmentsAdded).toBe(0);
    expect(summary.transactionsChanged).toBe(0);
  });

  test('the counters are idempotent across two runs', async () => {
    const db = seedDb();
    const tx = addTransaction(db, 'REWE Einkauf');
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, 1, 'manual', ?)").run(
      tx,
      now()
    );
    addRule(db, { tag_id: 1, pattern: 'REWE' });
    addRule(db, { tag_id: 2, pattern: 'Einkauf', priority: 200 });

    const first = await reapply(db, { dryRun: false });
    expect(first.assignmentsAdded).toBe(1); // tag 2 (tag 1 is already manual)
    expect(first.transactionsChanged).toBe(1);

    const second = await reapply(db, { dryRun: false });
    expect(second.transactionsChanged).toBe(0);
    expect(second.assignmentsAdded).toBe(0);
    expect(second.assignmentsRemoved).toBe(0);
  });

  test('a second-run simulate also reports zero changes', async () => {
    const db = seedDb();
    addTransaction(db, 'REWE Einkauf');
    addRule(db, { tag_id: 1, pattern: 'REWE' });
    await reapply(db, { dryRun: false });

    const summary = await simulate(db, { change: { op: 'create', rule: { tagId: 2, match: 'contains', pattern: 'zzz' } } });
    expect(summary.transactionsChanged).toBe(0);
    expect(summary.assignmentsAdded).toBe(0);
    expect(summary.assignmentsRemoved).toBe(0);
  });

  test('computeDiff reports changed tag counts', () => {
    const db = seedDb();
    addTransaction(db, 'REWE Einkauf');
    addTransaction(db, 'Cafe Central');
    const diff = computeDiff(db, [
      { id: 1, tag_id: 1, match: 'contains', pattern: 'REWE', flags: null, case_sensitive: 0, priority: 100, enabled: 1 },
    ]);
    expect(diff.assignmentsAdded).toBe(1);
    expect(diff.tagCounts).toEqual({ 1: 1 });
    expect(diff.changes[0].added).toEqual(['groceries']);
  });
});
