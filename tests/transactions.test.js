import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const txUtil = loader.load('util/transactions');
const importUtil = loader.load('util/import');
const deleteData = loader.load('util/delete-data');
const tagRules = loader.load('util/tag-rules');

const NOW = '2026-03-01T10:00:00.000Z';
const TAG1 = '1'.repeat(32);
const TAG2 = '2'.repeat(32);
const TAG3 = '3'.repeat(32);

function expectCode(fn, code) {
  try {
    fn();
    throw new Error('expected error ' + code);
  } catch (err) {
    expect(err.code).toBe(code);
  }
}

function tx(over = {}) {
  return {
    id: 't1',
    occurredOn: '2026-03-01',
    title: 'Cafe',
    amountMinor: -1000,
    currency: 'EUR',
    fingerprint: 'f'.repeat(64),
    source: 'csv',
    importBatchId: null,
    sourceRow: null,
    tags: [],
    createdAt: NOW,
    ...over,
  };
}

function tag(id, name) {
  return { id, name, color: '#198754', createdAt: NOW };
}

function rule(over = {}) {
  return {
    id: 'r1',
    tagId: TAG1,
    match: 'contains',
    pattern: 'REWE',
    flags: null,
    caseSensitive: false,
    priority: 100,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

describe('validateTransactionEdit', () => {
  test('rejects impossible date/title/amount and unknown fields', () => {
    expectCode(() => txUtil.validateTransactionEdit({ occurredOn: '2026-02-30', title: 'X', amountMinor: 100 }), 'INVALID_DATE');
    expectCode(() => txUtil.validateTransactionEdit({ occurredOn: 20260301, title: 'X', amountMinor: 100 }), 'INVALID_DATE');
    expectCode(() => txUtil.validateTransactionEdit({ title: 'X', amountMinor: 100 }), 'INVALID_DATE');
    expectCode(() => txUtil.validateTransactionEdit({ occurredOn: '2026-03-01', title: '   ', amountMinor: 100 }), 'MISSING_TITLE');
    expectCode(() => txUtil.validateTransactionEdit({ occurredOn: '2026-03-01', title: 'x'.repeat(513), amountMinor: 100 }), 'TITLE_TOO_LONG');
    for (const bad of [12.5, '12', NaN, Infinity, 1e30]) {
      expectCode(() => txUtil.validateTransactionEdit({ occurredOn: '2026-03-01', title: 'X', amountMinor: bad }), 'INVALID_AMOUNT');
    }
    expectCode(
      () => txUtil.validateTransactionEdit({ occurredOn: '2026-03-01', title: 'X', amountMinor: 100, currency: 'USD' }),
      'UNKNOWN_FIELD'
    );
    expect(txUtil.validateTransactionEdit({ occurredOn: '2026-03-01', title: '  X  ', amountMinor: 0 })).toEqual({
      occurredOn: '2026-03-01',
      title: 'X',
      amountMinor: 0,
    });
  });

  test('normalises an optional comment and validates type and normalised length', () => {
    expect(txUtil.MAX_COMMENT_LENGTH).toBe(2000);
    const base = { occurredOn: '2026-03-01', title: 'X', amountMinor: 100 };
    expect(txUtil.validateTransactionEdit({ ...base, comment: '' })).toEqual({ ...base, comment: '' });
    expect(txUtil.validateTransactionEdit({ ...base, comment: '  line1\r\nline2\rline3  ' })).toEqual({
      ...base,
      comment: 'line1\nline2\nline3',
    });
    expect(txUtil.validateTransactionEdit({ ...base, comment: ' \r\n\t ' })).toEqual({ ...base, comment: '' });
    const omitted = txUtil.validateTransactionEdit(base);
    expect(omitted).toEqual(base);
    expect(Object.prototype.hasOwnProperty.call(omitted, 'comment')).toBe(false);
    for (const bad of [null, 42, {}, [], true]) {
      expectCode(
        () => txUtil.validateTransactionEdit({ ...base, comment: bad }),
        'INVALID_COMMENT'
      );
    }
    expect(txUtil.validateTransactionEdit({ ...base, comment: '  ' + 'x'.repeat(2000) + '  ' }).comment.length).toBe(2000);
    try {
      txUtil.validateTransactionEdit({ ...base, comment: 'x'.repeat(2001) });
      throw new Error('expected comment error');
    } catch (err) {
      expect(err.code).toBe('COMMENT_TOO_LONG');
      expect(err.message).toBe('comment is more than 2000 characters long');
      expect(err.status).toBe(422);
    }
  });
});

describe('updateTransaction', () => {
  test('updates fields and recomputes SHA-256 fingerprint', async () => {
    const updated = await txUtil.updateTransaction(
      tx(),
      { occurredOn: '2026-03-02', title: 'REWE Markt', amountMinor: -4230 },
      NOW
    );
    expect(updated.occurredOn).toBe('2026-03-02');
    expect(updated.title).toBe('REWE Markt');
    expect(updated.amountMinor).toBe(-4230);
    expect(updated.fingerprint).toBe(
      await importUtil.fingerprint({ occurredOn: '2026-03-02', title: 'REWE Markt', amountMinor: -4230, currency: 'EUR' })
    );
  });

  test('updates, preserves and clears comments without changing fingerprint or tags', async () => {
    const originalTags = [
      { tagId: TAG1, source: 'rule', createdAt: NOW },
      { tagId: TAG2, source: 'manual', createdAt: '2026-02-01T00:00:00.000Z' },
    ];
    const original = tx({ v: 2, comment: 'old comment', tags: originalTags });
    const baseInput = { occurredOn: '2026-03-02', title: 'REWE Markt', amountMinor: -4230 };
    const edited = await txUtil.updateTransaction(
      original,
      { ...baseInput, comment: '  Sam owes $42\r\npay back  ' },
      NOW
    );
    expect(edited.comment).toBe('Sam owes $42\npay back');
    expect(edited.v).toBe(2);
    expect(edited.tags).toEqual(originalTags);
    expect(edited.tags).not.toBe(original.tags);
    expect(edited.occurredOn).toBe('2026-03-02');
    expect(edited.title).toBe('REWE Markt');
    expect(edited.amountMinor).toBe(-4230);

    const plain = await txUtil.updateTransaction(original, baseInput, NOW);
    expect(plain.comment).toBe('old comment');
    expect(edited.fingerprint).toBe(plain.fingerprint);
    expect(edited.tags).toEqual(plain.tags);

    const cleared = await txUtil.updateTransaction(original, { ...baseInput, comment: '   ' }, NOW);
    expect(cleared.comment).toBe('');
    expect(cleared.fingerprint).toBe(plain.fingerprint);

    const legacy = tx({ ...baseInput });
    delete legacy.comment;
    const legacyUpdated = await txUtil.updateTransaction(legacy, baseInput, NOW);
    expect(legacyUpdated.comment).toBe('');
  });

  test('comment-only edit leaves non-comment fields unchanged', async () => {
    const original = tx({
      v: 2,
      comment: 'before',
      currency: 'CAD',
      importBatchId: 'b'.repeat(32),
      sourceRow: 7,
      tags: [{ tagId: TAG1, source: 'rule', createdAt: NOW }],
    });
    original.fingerprint = await importUtil.fingerprint({
      occurredOn: original.occurredOn,
      title: original.title,
      amountMinor: original.amountMinor,
      currency: original.currency,
    });
    const snapshot = JSON.stringify(original);
    const updated = await txUtil.updateTransaction(
      original,
      {
        occurredOn: original.occurredOn,
        title: original.title,
        amountMinor: original.amountMinor,
        comment: 'after',
      },
      NOW
    );
    expect(updated.comment).toBe('after');
    expect(updated.fingerprint).toBe(original.fingerprint);
    expect(updated.occurredOn).toBe(original.occurredOn);
    expect(updated.title).toBe(original.title);
    expect(updated.amountMinor).toBe(original.amountMinor);
    expect(updated.currency).toBe(original.currency);
    expect(updated.importBatchId).toBe(original.importBatchId);
    expect(updated.sourceRow).toBe(original.sourceRow);
    expect(updated.tags).toEqual(original.tags);
    expect(updated.createdAt).toBe(original.createdAt);
    expect(updated.v).toBe(2);
    expect(JSON.stringify(original)).toBe(snapshot);
  });

  test('title edits never add or remove tags even when a rule matches the new title', async () => {
    const originalTags = [
      { tagId: TAG1, source: 'rule', createdAt: NOW },
      { tagId: TAG2, source: 'manual', createdAt: '2026-02-01T00:00:00.000Z' },
    ];
    const before = tx({ title: 'Cafe', tags: originalTags });
    const snapshot = JSON.stringify(before);
    const updated = await txUtil.updateTransaction(
      before,
      { occurredOn: '2026-03-01', title: 'REWE Markt', amountMinor: -1000 },
      NOW
    );
    expect(updated.title).toBe('REWE Markt');
    expect(updated.fingerprint).not.toBe(before.fingerprint);
    expect(updated.tags).toEqual(originalTags);
    expect(JSON.stringify(before)).toBe(snapshot);
    // Matching a rule that previously matched and now stops matching also leaves tags alone.
    const reverted = await txUtil.updateTransaction(
      updated,
      { occurredOn: '2026-03-01', title: 'Cafe', amountMinor: -1000 },
      NOW
    );
    expect(reverted.tags).toEqual(originalTags);
  });
});

describe('applySetTags', () => {
  test('replaces the entire tag set, keeping requested sources/createdAt and adding new manual tags', () => {
    const oldRuleStamp = '2026-01-01T00:00:00.000Z';
    const oldManualStamp = '2026-02-01T00:00:00.000Z';
    const tags = [tag(TAG1, 'a'), tag(TAG2, 'b'), tag(TAG3, 'c')];
    const current = tx({
      tags: [
        { tagId: TAG1, source: 'rule', createdAt: oldRuleStamp },
        { tagId: TAG2, source: 'manual', createdAt: oldManualStamp },
      ],
    });
    const updated = txUtil.applySetTags(current, [TAG2, TAG3], tags, NOW);
    expect(updated.tags).toEqual([
      { tagId: TAG2, source: 'manual', createdAt: oldManualStamp },
      { tagId: TAG3, source: 'manual', createdAt: NOW },
    ]);
    expect(updated.tags.some((t) => t.tagId === TAG1)).toBe(false);
    expect(current.tags.map((t) => t.tagId)).toEqual([TAG1, TAG2]);
  });

  test('keeps a requested rule-sourced tag with its source and createdAt', () => {
    const stamp = '2026-01-01T00:00:00.000Z';
    const current = tx({ tags: [{ tagId: TAG1, source: 'rule', createdAt: stamp }] });
    const updated = txUtil.applySetTags(current, [TAG1], [tag(TAG1, 'a')], NOW);
    expect(updated.tags).toEqual([{ tagId: TAG1, source: 'rule', createdAt: stamp }]);
  });

  test('validates tag ids and never mutates input', () => {
    const tags = [tag(TAG1, 'a'), tag(TAG2, 'b')];
    const current = tx({
      tags: [
        { tagId: TAG1, source: 'rule', createdAt: NOW },
        { tagId: TAG2, source: 'manual', createdAt: NOW },
      ],
    });
    const snapshot = JSON.stringify(current);
    const updated = txUtil.applySetTags(current, [TAG1, TAG1, TAG2], tags, NOW);
    expect(updated).not.toBe(current);
    expect(updated.tags).not.toBe(current.tags);
    expect(JSON.stringify(current)).toBe(snapshot);
    expectCode(() => txUtil.applySetTags(current, ['9'.repeat(32)], tags, NOW), 'TAG_NOT_FOUND');
    expectCode(() => txUtil.applySetTags(current, 'x', tags, NOW), 'INVALID_TAG_IDS');
    expectCode(() => txUtil.applySetTags(current, new Array(101).fill(TAG1), tags, NOW), 'INVALID_TAG_IDS');
  });
});

describe('bulkTagStates', () => {
  test('reports all/none/mixed sorted by name, counts and empty selection', () => {
    const tags = [tag(TAG3, 'travel'), tag(TAG1, 'Groceries'), tag(TAG2, 'home')];
    const selected = [
      tx({ id: 'a', tags: [{ tagId: TAG1, source: 'manual', createdAt: NOW }, { tagId: TAG2, source: 'rule', createdAt: NOW }] }),
      tx({ id: 'b', tags: [{ tagId: TAG2, source: 'manual', createdAt: NOW }] }),
    ];
    const states = txUtil.bulkTagStates(selected, tags);
    expect(states.map((s) => [s.name, s.state, s.count])).toEqual([
      ['Groceries', 'mixed', 1],
      ['home', 'all', 2],
      ['travel', 'none', 0],
    ]);
    expect(states[0]).toEqual({ id: TAG1, name: 'Groceries', color: '#198754', state: 'mixed', count: 1 });
    const empty = txUtil.bulkTagStates([], tags);
    expect(empty.map((s) => s.state)).toEqual(['none', 'none', 'none']);
  });
});

describe('applyBulkTags', () => {
  test('adds missing tags as manual, removes any source and preserves unlisted tags', () => {
    const tags = [tag(TAG1, 'a'), tag(TAG2, 'b'), tag(TAG3, 'c'), tag('4'.repeat(32), 'd')];
    const TAG4 = '4'.repeat(32);
    const transactions = [
      tx({ id: 'a', tags: [{ tagId: TAG1, source: 'rule', createdAt: NOW }, { tagId: TAG3, source: 'manual', createdAt: NOW }] }),
      tx({ id: 'b', tags: [{ tagId: TAG2, source: 'manual', createdAt: NOW }] }),
    ];
    const snapshot = JSON.stringify(transactions);
    const result = txUtil.applyBulkTags(
      transactions,
      ['a', 'b'],
      [{ tagId: TAG1, state: 'all' }, { tagId: TAG2, state: 'none' }, { tagId: TAG4, state: 'all' }],
      tags,
      NOW
    );
    expect(result.updated).toBe(2);
    expect(result.updatedIds).toEqual(['a', 'b']);
    expect(result.missingIds).toEqual([]);
    const a = result.updatedTransactions.find((t) => t.id === 'a');
    expect(a.tags).toEqual([
      { tagId: TAG1, source: 'rule', createdAt: NOW },
      { tagId: TAG3, source: 'manual', createdAt: NOW },
      { tagId: TAG4, source: 'manual', createdAt: NOW },
    ]);
    const b = result.updatedTransactions.find((t) => t.id === 'b');
    expect(b.tags).toEqual([{ tagId: TAG1, source: 'manual', createdAt: NOW }, { tagId: TAG4, source: 'manual', createdAt: NOW }]);
    expect(JSON.stringify(transactions)).toBe(snapshot);
  });

  test('only reports changed transactions and lists missing ids', () => {
    const tags = [tag(TAG1, 'a'), tag(TAG2, 'b')];
    const transactions = [
      tx({ id: 'a', tags: [{ tagId: TAG1, source: 'rule', createdAt: NOW }] }),
      tx({ id: 'b', tags: [] }),
    ];
    const result = txUtil.applyBulkTags(transactions, ['a', 'b', 'ghost'], [{ tagId: TAG1, state: 'all' }], tags, NOW);
    expect(result.updatedIds).toEqual(['b']);
    expect(result.updated).toBe(1);
    expect(result.missingIds).toEqual(['ghost']);
    expect(result.updatedTransactions.map((t) => t.id)).toEqual(['b']);
    expect(result.updatedTransactions[0]).not.toBe(transactions[1]);
    expect(result.updatedTransactions[0].tags).not.toBe(transactions[1].tags);
  });

  test('validates ids, changes and tag existence', () => {
    const tags = [tag(TAG1, 'a')];
    const transactions = [tx({ id: 'a' })];
    const base = [{ tagId: TAG1, state: 'all' }];
    expectCode(() => txUtil.applyBulkTags(transactions, [], base, tags, NOW), 'INVALID_IDS');
    expectCode(() => txUtil.applyBulkTags(transactions, 'a', base, tags, NOW), 'INVALID_IDS');
    for (const bad of [
      [],
      [{}],
      [{ tagId: TAG1, state: 'all', extra: 1 }],
      [{ tagId: TAG1, state: 'mixed' }],
      [{ tagId: TAG1, state: 'all' }, { tagId: TAG1, state: 'none' }],
      [{ tagId: '', state: 'all' }],
      new Array(101).fill({ tagId: TAG1, state: 'all' }),
    ]) {
      expectCode(() => txUtil.applyBulkTags(transactions, ['a'], bad, tags, NOW), 'INVALID_TAG_CHANGES');
    }
    expectCode(() => txUtil.applyBulkTags(transactions, ['a'], [{ tagId: '9'.repeat(32), state: 'all' }], tags, NOW), 'TAG_NOT_FOUND');
  });
});

describe('deleteTransactions / updateTitles / list', () => {
  test('bulk delete dedupes, reports missing and validates ids', () => {
    const transactions = [tx({ id: 'a' }), tx({ id: 'b' })];
    const result = txUtil.deleteTransactions(transactions, ['a', 'a', 'missing']);
    expect(result).toEqual({ deleted: 1, deletedIds: ['a'], missingIds: ['missing'] });
    for (const bad of [[], 'x', null, new Array(501).fill('a'), [0], [1.5], ['']]) {
      expectCode(() => txUtil.deleteTransactions(transactions, bad), 'INVALID_IDS');
    }
  });

  test('validateTitleUpdates trims and reports specific codes', () => {
    expect(txUtil.validateTitleUpdates([{ id: 'a', title: '  Foo  ' }])).toEqual([{ id: 'a', title: 'Foo' }]);
    expectCode(() => txUtil.validateTitleUpdates([]), 'INVALID_UPDATES');
    expectCode(() => txUtil.validateTitleUpdates([{ id: 'a', title: 'A', extra: 1 }]), 'INVALID_UPDATES');
    expectCode(() => txUtil.validateTitleUpdates([{ id: 'a', title: '   ' }]), 'MISSING_TITLE');
    expectCode(() => txUtil.validateTitleUpdates([{ id: 'a', title: 'x'.repeat(513) }]), 'TITLE_TOO_LONG');
  });

  test('updateTransactionTitles recomputes fingerprint, leaves tags unchanged and preserves other fields', async () => {
    const current = tx({
      id: 'a',
      v: 2,
      title: 'Payment REWE',
      comment: 'keep this note',
      tags: [
        { tagId: TAG1, source: 'rule', createdAt: NOW },
        { tagId: TAG2, source: 'manual', createdAt: NOW },
      ],
    });
    const snapshot = JSON.stringify(current);
    const result = await txUtil.updateTransactionTitles([current], [{ id: 'a', title: 'Payment ***' }], NOW);
    expect(result.updated).toBe(1);
    expect(result.updatedIds).toEqual(['a']);
    expect(result.missingIds).toEqual([]);
    const updated = result.updatedTransactions[0];
    expect(updated.title).toBe('Payment ***');
    expect(updated.fingerprint).toBe(
      await importUtil.fingerprint({ occurredOn: current.occurredOn, title: 'Payment ***', amountMinor: current.amountMinor, currency: current.currency })
    );
    expect(updated.tags).toEqual([
      { tagId: TAG1, source: 'rule', createdAt: NOW },
      { tagId: TAG2, source: 'manual', createdAt: NOW },
    ]);
    expect(updated.comment).toBe('keep this note');
    expect(updated.v).toBe(2);
    expect(updated.occurredOn).toBe(current.occurredOn);
    expect(updated.amountMinor).toBe(current.amountMinor);
    expect(updated.createdAt).toBe(current.createdAt);
    expect(JSON.stringify(current)).toBe(snapshot);
  });

  test('list filters year/month/tagIds/untagged/q and paginates', () => {
    const tags = [tag(TAG1, 'groceries')];
    const transactions = [
      tx({ id: 'a', occurredOn: '2026-03-01', title: 'REWE', tags: [{ tagId: TAG1, source: 'manual', createdAt: NOW }] }),
      tx({ id: 'b', occurredOn: '2026-03-02', title: 'Cafe' }),
      tx({ id: 'c', occurredOn: '2026-04-01', title: 'Bus' }),
      tx({ id: 'd', occurredOn: '2025-03-01', title: 'Old' }),
    ];
    let res = txUtil.list(transactions, tags, { year: 2026, month: 3 });
    expect(res.total).toBe(2);
    expect(res.items.map((i) => i.id)).toEqual(['b', 'a']);
    expect(res.items[1].tags).toEqual([{ id: TAG1, name: 'groceries', color: '#198754', source: 'manual' }]);
    expect(res.items.every((item) => item.comment === '')).toBe(true);
    res = txUtil.list(
      [tx({ id: 'm', occurredOn: '2026-03-05', title: 'Note', comment: 'line 1\nline 2' })],
      tags,
      { year: 2026 }
    );
    expect(res.items[0].comment).toBe('line 1\nline 2');
    res = txUtil.list(transactions, tags, { tagIds: TAG1 });
    expect(res.items.map((i) => i.id)).toEqual(['a']);
    res = txUtil.list(transactions, tags, { untagged: true });
    expect(res.total).toBe(3);
    res = txUtil.list(transactions, tags, { q: 'rewe' });
    expect(res.items.map((i) => i.id)).toEqual(['a']);
    res = txUtil.list(transactions, tags, { limit: 2, offset: 0 });
    expect(res.items).toHaveLength(2);
    expect(res.total).toBe(4);
    expectCode(() => txUtil.list(transactions, tags, { limit: 0 }), 'INVALID_PAGINATION');
    expectCode(() => txUtil.list(transactions, tags, { month: 3 }), 'INVALID_MONTH');
    expectCode(() => txUtil.list(transactions, tags, { year: 2026, month: 13 }), 'INVALID_MONTH');
    expectCode(() => txUtil.list(transactions, tags, { untagged: 'maybe' }), 'INVALID_TAG_FILTER');
  });

  test('list filters inclusive from/to bounds and matches q in title or comment with AND', () => {
    const tags = [tag(TAG1, 'groceries')];
    const transactions = [
      tx({ id: 'before', occurredOn: '2026-02-28', title: 'Coffee', comment: 'market note' }),
      tx({ id: 'start', occurredOn: '2026-03-01', title: 'Coffee', comment: '' }),
      tx({ id: 'middle', occurredOn: '2026-03-15', title: 'Lunch', comment: 'SuperMarket run' }),
      tx({ id: 'end', occurredOn: '2026-03-31', title: 'Market', comment: '' }),
      tx({ id: 'after', occurredOn: '2026-04-01', title: 'Market', comment: '' }),
    ];
    let res = txUtil.list(transactions, tags, { from: '2026-03-01', to: '2026-03-31' });
    expect(res.items.map((i) => i.id)).toEqual(['end', 'middle', 'start']);
    res = txUtil.list(transactions, tags, { from: '2026-03-01' });
    expect(res.items.map((i) => i.id)).toEqual(['after', 'end', 'middle', 'start']);
    res = txUtil.list(transactions, tags, { to: '2026-03-15' });
    expect(res.items.map((i) => i.id)).toEqual(['middle', 'start', 'before']);
    res = txUtil.list(transactions, tags, { q: 'MARKET' });
    expect(res.items.map((i) => i.id)).toEqual(['after', 'end', 'middle', 'before']);
    res = txUtil.list(transactions, tags, { q: 'supermarket', from: '2026-03-10', to: '2026-03-20' });
    expect(res.items.map((i) => i.id)).toEqual(['middle']);
    res = txUtil.list(transactions, tags, { q: 'coffee', from: '2026-03-01', to: '2026-03-31' });
    expect(res.items.map((i) => i.id)).toEqual(['start']);
    expect(txUtil.list(transactions, tags, { q: '   ' }).total).toBe(0);

    for (const bad of [
      { from: '2026-02-30' },
      { to: 'bad' },
      { from: 20260301 },
    ]) {
      let err = null;
      try {
        txUtil.list(transactions, tags, bad);
      } catch (caught) {
        err = caught;
      }
      expect(err).toBeTruthy();
      expect(err.code).toBe('INVALID_DATE');
      expect(err.status).toBe(422);
      expect(err.message).toBe(
        (bad.from !== undefined ? 'from' : 'to') + ' must be a valid ISO date (YYYY-MM-DD)'
      );
    }
    let rangeErr = null;
    try {
      txUtil.list(transactions, tags, { from: '2026-04-01', to: '2026-03-01' });
    } catch (caught) {
      rangeErr = caught;
    }
    expect(rangeErr).toBeTruthy();
    expect(rangeErr.code).toBe('INVALID_DATE_RANGE');
    expect(rangeErr.status).toBe(422);
    expect(rangeErr.message).toBe('from must be on or before to');
  });
});

describe('createTransaction', () => {
  test('builds a v-current manual payload with fingerprint, empty tags and no batch/source row', async () => {
    const result = await txUtil.createTransaction(
      {
        occurredOn: '2026-03-05',
        title: '  Cash lunch  ',
        amountMinor: -1250,
        comment: '  line1\r\nline2  ',
      },
      { currency: 'CAD', now: NOW }
    );
    expect(result).toEqual({
      v: 2,
      kind: 'transaction',
      occurredOn: '2026-03-05',
      title: 'Cash lunch',
      amountMinor: -1250,
      currency: 'CAD',
      comment: 'line1\nline2',
      fingerprint: await importUtil.fingerprint({
        occurredOn: '2026-03-05',
        title: 'Cash lunch',
        amountMinor: -1250,
        currency: 'CAD',
      }),
      source: 'manual',
      tags: [],
      createdAt: NOW,
    });
    expect(Object.prototype.hasOwnProperty.call(result, 'importBatchId')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(result, 'sourceRow')).toBe(false);
    expect(result.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  test('defaults comment to empty, now to an ISO timestamp and rejects invalid input/currency', async () => {
    const noComment = await txUtil.createTransaction(
      { occurredOn: '2026-03-05', title: 'No note', amountMinor: 0 },
      { currency: 'JPY' }
    );
    expect(noComment.comment).toBe('');
    expect(typeof noComment.createdAt).toBe('string');
    expect(Number.isNaN(Date.parse(noComment.createdAt))).toBe(false);

    async function rejection(promise) {
      try {
        await promise;
        throw new Error('expected rejection');
      } catch (err) {
        return err;
      }
    }
    let err = await rejection(
      txUtil.createTransaction({ occurredOn: '2026-03-05', title: '   ', amountMinor: 100 }, { currency: 'CAD' })
    );
    expect(err.code).toBe('MISSING_TITLE');
    err = await rejection(
      txUtil.createTransaction({ occurredOn: '2026-02-30', title: 'X', amountMinor: 100 }, { currency: 'CAD' })
    );
    expect(err.code).toBe('INVALID_DATE');
    err = await rejection(
      txUtil.createTransaction({ occurredOn: '2026-03-05', title: 'X', amountMinor: 12.5 }, { currency: 'CAD' })
    );
    expect(err.code).toBe('INVALID_AMOUNT');
    err = await rejection(
      txUtil.createTransaction(
        { occurredOn: '2026-03-05', title: 'X', amountMinor: 100, comment: 'x'.repeat(2001) },
        { currency: 'CAD' }
      )
    );
    expect(err.code).toBe('COMMENT_TOO_LONG');
    err = await rejection(
      txUtil.createTransaction({ occurredOn: '2026-03-05', title: 'X', amountMinor: 100 }, { currency: 'cad' })
    );
    expect(err.code).toBe('INVALID_CURRENCY');
    expect(err.status).toBe(422);
    expect(err.message).toBe('currency must be a 3-letter uppercase code');
  });
});

describe('comment-preserving copy paths and delete-data', () => {
  test('applySetTags, applyBulkTags, updateTransactionTitles and tagRules.mergeTagState preserve comment and v2', async () => {
    const tags = [tag(TAG1, 'a'), tag(TAG2, 'b')];
    const current = tx({
      id: 'a',
      v: 2,
      comment: 'keep me',
      tags: [{ tagId: TAG1, source: 'rule', createdAt: NOW }],
    });
    const setTags = txUtil.applySetTags(current, [TAG2], tags, NOW);
    expect(setTags.comment).toBe('keep me');
    expect(setTags.v).toBe(2);

    const bulk = txUtil.applyBulkTags(
      [current],
      ['a'],
      [{ tagId: TAG2, state: 'all' }],
      tags,
      NOW
    );
    expect(bulk.updatedTransactions[0].comment).toBe('keep me');
    expect(bulk.updatedTransactions[0].v).toBe(2);

    const titles = await txUtil.updateTransactionTitles([current], [{ id: 'a', title: 'Renamed' }], NOW);
    expect(titles.updatedTransactions[0].comment).toBe('keep me');
    expect(titles.updatedTransactions[0].v).toBe(2);

    const merged = tagRules.mergeTagState({
      transactions: [current],
      tags,
      rules: [],
      sourceId: TAG1,
      targetId: TAG2,
      dryRun: false,
      now: NOW,
    });
    expect(merged.transactions[0].comment).toBe('keep me');
    expect(merged.transactions[0].v).toBe(2);
  });

  test('delete-data batch stamps the current version and keeps comments on kept records', () => {
    const txRecord = {
      id: 'a',
      v: 2,
      kind: 'transaction',
      occurredOn: '2026-03-01',
      title: 'Cafe',
      amountMinor: -1000,
      currency: 'EUR',
      comment: 'keep me',
      fingerprint: 'f'.repeat(64),
      source: 'csv',
      importBatchId: 'b'.repeat(32),
      sourceRow: 3,
      tags: [{ tagId: TAG1, source: 'rule', createdAt: NOW }],
      createdAt: NOW,
    };
    const batch = deleteData.buildBatch(
      { transactions: [txRecord], tags: [tag(TAG1, 'a')], importBatches: [{ id: 'b'.repeat(32) }] },
      { tagRules: true, importBatches: true }
    );
    expect(batch.puts).toHaveLength(1);
    expect(batch.puts[0].payload.v).toBe(2);
    expect(batch.puts[0].payload.comment).toBe('keep me');
    expect(batch.puts[0].payload.tags).toEqual([]);
    expect(batch.puts[0].payload.importBatchId).toBeNull();

    const dropped = deleteData.buildBatch({ transactions: [txRecord] }, { transactions: true });
    expect(dropped.puts).toEqual([]);
    expect(dropped.deletes).toEqual(['a']);
  });
});

describe('bulk-tags-modal template', () => {
  test('uses the 036 centered scrollable full-screen-sm-down dialog classes', () => {
    const source = fs.readFileSync(path.join(ROOT, 'src/client/templates/bulk-tags-modal.hbs'), 'utf8');
    const match = /class="([^"]*modal-dialog[^"]*)"/.exec(source);
    expect(match).toBeTruthy();
    const classes = match[1].split(/\s+/).filter(Boolean);
    expect(classes).toContain('modal-dialog-centered');
    expect(classes).toContain('modal-dialog-scrollable');
    expect(classes).toContain('modal-fullscreen-sm-down');
  });
});
