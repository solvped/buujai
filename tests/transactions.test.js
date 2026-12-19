import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { fingerprint } from '../src/server/services/import.js';
import {
  validateTransactionEdit,
  updateTransaction,
  deleteTransaction,
  deleteTransactions,
  validateTitleUpdates,
  updateTransactionTitles,
} from '../src/server/services/transactions.js';

function now() {
  return new Date().toISOString();
}

function seedDb() {
  const db = openDatabase(':memory:');
  return db;
}

function addTag(db, name) {
  return Number(
    db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(name, '#198754', now()).lastInsertRowid
  );
}

let seq = 0;
function addTx(db, over = {}) {
  seq++;
  const tx = {
    occurredOn: '2026-03-01',
    title: 'Cafe',
    amountMinor: -1000,
    currency: 'EUR',
    ...over,
  };
  const id = Number(
    db
      .query(
        `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
         VALUES (?, ?, ?, ?, ?, 'csv', ?)`
      )
      .run(tx.occurredOn, tx.title, tx.amountMinor, tx.currency, `fp-${seq}`, now()).lastInsertRowid
  );
  return id;
}

function addRule(db, tagId, pattern = 'REWE') {
  return Number(
    db
      .query(
        `INSERT INTO tag_rules (tag_id, match, pattern, flags, case_sensitive, priority, enabled, created_at, updated_at)
         VALUES (?, 'contains', ?, NULL, 0, 100, 1, ?, ?)`
      )
      .run(tagId, pattern, now(), now()).lastInsertRowid
  );
}

function assign(db, txId, tagId, source) {
  db.query('INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, ?, ?)').run(
    txId,
    tagId,
    source,
    now()
  );
}

function tagRows(db, txId) {
  return db
    .query('SELECT tag_id, source FROM transaction_tags WHERE transaction_id = ? ORDER BY tag_id')
    .all(txId);
}

function expectCode(fn, code) {
  try {
    fn();
    throw new Error('expected error ' + code);
  } catch (err) {
    expect(err.code).toBe(code);
  }
}

describe('validateTransactionEdit', () => {
  test('rejects an impossible calendar date with INVALID_DATE', () => {
    expectCode(
      () => validateTransactionEdit({ occurredOn: '2026-02-30', title: 'X', amountMinor: 100 }),
      'INVALID_DATE'
    );
    expectCode(
      () => validateTransactionEdit({ occurredOn: 20260301, title: 'X', amountMinor: 100 }),
      'INVALID_DATE'
    );
    expectCode(() => validateTransactionEdit({ title: 'X', amountMinor: 100 }), 'INVALID_DATE');
  });

  test('title rules: blank → MISSING_TITLE, 513 → TITLE_TOO_LONG, 512 accepted', () => {
    expectCode(
      () => validateTransactionEdit({ occurredOn: '2026-03-01', title: '   ', amountMinor: 100 }),
      'MISSING_TITLE'
    );
    expectCode(
      () => validateTransactionEdit({ occurredOn: '2026-03-01', title: 'x'.repeat(513), amountMinor: 100 }),
      'TITLE_TOO_LONG'
    );
    const accepted = validateTransactionEdit({ occurredOn: '2026-03-01', title: 'x'.repeat(512), amountMinor: 100 });
    expect(accepted.title).toHaveLength(512);
  });

  test('amountMinor must be a safe integer', () => {
    for (const bad of [12.5, '12', NaN, Infinity, 1e30]) {
      expectCode(
        () => validateTransactionEdit({ occurredOn: '2026-03-01', title: 'X', amountMinor: bad }),
        'INVALID_AMOUNT'
      );
    }
    expect(validateTransactionEdit({ occurredOn: '2026-03-01', title: 'X', amountMinor: 0 }).amountMinor).toBe(0);
  });

  test('rejects any extra field with UNKNOWN_FIELD', () => {
    expectCode(
      () =>
        validateTransactionEdit({
          occurredOn: '2026-03-01',
          title: 'X',
          amountMinor: 100,
          currency: 'USD',
        }),
      'UNKNOWN_FIELD'
    );
  });
});

describe('updateTransaction', () => {
  test('updates occurred_on, title, amount_minor and recomputes the fingerprint', () => {
    const db = seedDb();
    const id = addTx(db);

    const row = updateTransaction(db, id, {
      occurredOn: '2026-03-02',
      title: 'REWE Markt',
      amountMinor: -4230,
    });

    expect(row.occurred_on).toBe('2026-03-02');
    expect(row.title).toBe('REWE Markt');
    expect(row.amount_minor).toBe(-4230);
    expect(row.fingerprint).toBe(
      fingerprint({ occurredOn: '2026-03-02', title: 'REWE Markt', amountMinor: -4230, currency: 'EUR' })
    );
  });

  test('title edit into a rule match adds the rule tag', () => {
    const db = seedDb();
    const tag = addTag(db, 'groceries');
    addRule(db, tag, 'REWE');
    const id = addTx(db, { title: 'Cafe' });

    updateTransaction(db, id, { occurredOn: '2026-03-01', title: 'REWE Markt', amountMinor: -1000 });

    expect(tagRows(db, id)).toEqual([{ tag_id: tag, source: 'rule' }]);
  });

  test('title edit out of a rule match removes the rule tag', () => {
    const db = seedDb();
    const tag = addTag(db, 'groceries');
    addRule(db, tag, 'REWE');
    const id = addTx(db, { title: 'REWE Einkauf' });
    assign(db, id, tag, 'rule');

    updateTransaction(db, id, { occurredOn: '2026-03-01', title: 'Cafe', amountMinor: -1000 });

    expect(tagRows(db, id)).toEqual([]);
  });

  test('a manual tag that the new title also matches stays manual', () => {
    const db = seedDb();
    const tag = addTag(db, 'groceries');
    addRule(db, tag, 'REWE');
    const id = addTx(db, { title: 'Cafe' });
    assign(db, id, tag, 'manual');

    updateTransaction(db, id, { occurredOn: '2026-03-01', title: 'REWE Markt', amountMinor: -1000 });

    expect(tagRows(db, id)).toEqual([{ tag_id: tag, source: 'manual' }]);
  });

  test('changing only the date leaves rule tags unchanged (idempotent)', () => {
    const db = seedDb();
    const tag = addTag(db, 'groceries');
    addRule(db, tag, 'REWE');
    const id = addTx(db, { title: 'REWE Einkauf', occurredOn: '2026-03-01' });
    assign(db, id, tag, 'rule');

    updateTransaction(db, id, { occurredOn: '2026-04-01', title: 'REWE Einkauf', amountMinor: -1000 });

    expect(tagRows(db, id)).toEqual([{ tag_id: tag, source: 'rule' }]);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE transaction_id = ?').get(id).c).toBe(1);
  });

  test('unknown id throws TRANSACTION_NOT_FOUND', () => {
    const db = seedDb();
    expectCode(
      () => updateTransaction(db, 999, { occurredOn: '2026-03-01', title: 'X', amountMinor: 1 }),
      'TRANSACTION_NOT_FOUND'
    );
  });
});

describe('validateTitleUpdates / updateTransactionTitles', () => {
  test('validateTitleUpdates normalises trimmed titles and reports specific codes', () => {
    expect(validateTitleUpdates([{ id: 1, title: '  Foo  ' }])).toEqual([{ id: 1, title: 'Foo' }]);
    expectCode(() => validateTitleUpdates([]), 'INVALID_UPDATES');
    expectCode(() => validateTitleUpdates([{ id: 1, title: 'A', extra: 1 }]), 'INVALID_UPDATES');
    expectCode(() => validateTitleUpdates([{ id: 1, title: '   ' }]), 'MISSING_TITLE');
    expectCode(() => validateTitleUpdates([{ id: 1, title: 'x'.repeat(513) }]), 'TITLE_TOO_LONG');
  });

  test('updates title + fingerprint only and leaves other fields untouched', () => {
    const db = seedDb();
    const id = addTx(db, { occurredOn: '2026-03-02', title: 'Payment John Smith', amountMinor: -4210 });
    const before = db.query('SELECT * FROM transactions WHERE id = ?').get(id);

    const result = updateTransactionTitles(db, [{ id, title: 'Payment ***' }]);
    expect(result).toEqual({ updated: 1, updatedIds: [id], missingIds: [] });

    const after = db.query('SELECT * FROM transactions WHERE id = ?').get(id);
    expect(after.title).toBe('Payment ***');
    expect(after.fingerprint).toBe(
      fingerprint({ occurredOn: '2026-03-02', title: 'Payment ***', amountMinor: -4210, currency: 'EUR' })
    );
    expect(after.occurred_on).toBe(before.occurred_on);
    expect(after.amount_minor).toBe(before.amount_minor);
    expect(after.currency).toBe(before.currency);
    expect(after.source).toBe(before.source);
    expect(after.import_batch_id).toBe(before.import_batch_id);
    expect(after.source_row).toBe(before.source_row);
    expect(after.created_at).toBe(before.created_at);
  });

  test('re-evaluates rule tags and preserves manual tags', () => {
    const db = seedDb();
    const groceries = addTag(db, 'groceries');
    const manual = addTag(db, 'manual');
    addRule(db, groceries, 'REWE');
    const id = addTx(db, { title: 'REWE John Smith' });
    assign(db, id, groceries, 'rule');
    assign(db, id, manual, 'manual');

    updateTransactionTitles(db, [{ id, title: '*** John Smith' }]);
    expect(tagRows(db, id)).toEqual([{ tag_id: manual, source: 'manual' }]);
  });
});

describe('deleteTransaction / deleteTransactions', () => {
  test('single delete removes the transaction and its transaction_tags rows', () => {
    const db = seedDb();
    const tag = addTag(db, 'groceries');
    const id = addTx(db);
    assign(db, id, tag, 'manual');

    deleteTransaction(db, id);

    expect(db.query('SELECT COUNT(*) AS c FROM transactions WHERE id = ?').get(id).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE transaction_id = ?').get(id).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM tags WHERE id = ?').get(tag).c).toBe(1);
  });

  test('single delete of a missing id throws TRANSACTION_NOT_FOUND', () => {
    const db = seedDb();
    expectCode(() => deleteTransaction(db, 999), 'TRANSACTION_NOT_FOUND');
  });

  test('bulk delete dedupes ids and reports missing ones', () => {
    const db = seedDb();
    const id = addTx(db);

    const result = deleteTransactions(db, [id, id, 999]);

    expect(result).toEqual({ deleted: 1, deletedIds: [id], missingIds: [999] });
    expect(db.query('SELECT COUNT(*) AS c FROM transactions WHERE id = ?').get(id).c).toBe(0);
  });

  test('bulk delete rejects empty / non-array / oversized / non-integer ids', () => {
    const db = seedDb();
    for (const bad of [[], 'x', null, new Array(501).fill(1), [0], [1.5], ['1']]) {
      expectCode(() => deleteTransactions(db, bad), 'INVALID_IDS');
    }
  });
});
