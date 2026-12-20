import { describe, expect, test } from 'bun:test';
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
});

describe('updateTransaction', () => {
  test('updates fields and recomputes SHA-256 fingerprint', async () => {
    const updated = await txUtil.updateTransaction(
      tx(),
      { occurredOn: '2026-03-02', title: 'REWE Markt', amountMinor: -4230 },
      [],
      NOW
    );
    expect(updated.occurredOn).toBe('2026-03-02');
    expect(updated.title).toBe('REWE Markt');
    expect(updated.amountMinor).toBe(-4230);
    expect(updated.fingerprint).toBe(
      await importUtil.fingerprint({ occurredOn: '2026-03-02', title: 'REWE Markt', amountMinor: -4230, currency: 'EUR' })
    );
  });

  test('re-evaluates rule tags and preserves manual tags', async () => {
    const tags = [tag(TAG1, 'groceries'), tag(TAG2, 'manual')];
    const rules = [rule({ tagId: TAG1, pattern: 'REWE' })];
    let updated = await txUtil.updateTransaction(
      tx({ title: 'Cafe', tags: [] }),
      { occurredOn: '2026-03-01', title: 'REWE Markt', amountMinor: -1000 },
      rules,
      NOW
    );
    expect(updated.tags).toEqual([{ tagId: TAG1, source: 'rule', createdAt: NOW }]);

    updated = await txUtil.updateTransaction(
      tx({ title: 'REWE Einkauf', tags: [{ tagId: TAG1, source: 'rule', createdAt: NOW }] }),
      { occurredOn: '2026-03-01', title: 'Cafe', amountMinor: -1000 },
      rules,
      NOW
    );
    expect(updated.tags).toEqual([]);

    updated = await txUtil.updateTransaction(
      tx({ title: 'Cafe', tags: [{ tagId: TAG1, source: 'manual', createdAt: NOW }] }),
      { occurredOn: '2026-03-01', title: 'REWE Markt', amountMinor: -1000 },
      rules,
      NOW
    );
    expect(updated.tags).toEqual([{ tagId: TAG1, source: 'manual', createdAt: NOW }]);
    expect(tags.length).toBe(2);
  });
});

describe('applySetTags', () => {
  test('replaces manual assignments, keeps rule assignments and validates tag ids', () => {
    const tags = [tag(TAG1, 'a'), tag(TAG2, 'b')];
    const current = tx({
      tags: [
        { tagId: TAG1, source: 'rule', createdAt: NOW },
        { tagId: TAG2, source: 'manual', createdAt: NOW },
      ],
    });
    const updated = txUtil.applySetTags(current, [TAG1, TAG2, TAG3], [tag(TAG1, 'a'), tag(TAG2, 'b'), tag(TAG3, 'c')], NOW);
    expect(updated.tags.find((t) => t.tagId === TAG1).source).toBe('rule');
    expect(updated.tags.find((t) => t.tagId === TAG2).source).toBe('manual');
    expect(updated.tags.find((t) => t.tagId === TAG3).source).toBe('manual');
    expectCode(() => txUtil.applySetTags(current, ['9'.repeat(32)], tags, NOW), 'TAG_NOT_FOUND');
    expectCode(() => txUtil.applySetTags(current, 'x', tags, NOW), 'INVALID_TAG_IDS');
    expectCode(() => txUtil.applySetTags(current, new Array(101).fill(TAG1), tags, NOW), 'INVALID_TAG_IDS');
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

  test('updateTransactionTitles recomputes fingerprint, rule tags and preserves other fields', async () => {
    const current = tx({
      id: 'a',
      title: 'Payment John Smith',
      tags: [
        { tagId: TAG1, source: 'rule', createdAt: NOW },
        { tagId: TAG2, source: 'manual', createdAt: NOW },
      ],
    });
    const rules = [rule({ tagId: TAG1, pattern: 'REWE' })];
    const result = await txUtil.updateTransactionTitles([current], [{ id: 'a', title: 'Payment ***' }], rules, NOW);
    expect(result.updated).toBe(1);
    expect(result.updatedIds).toEqual(['a']);
    expect(result.missingIds).toEqual([]);
    const updated = result.updatedTransactions[0];
    expect(updated.title).toBe('Payment ***');
    expect(updated.fingerprint).toBe(
      await importUtil.fingerprint({ occurredOn: current.occurredOn, title: 'Payment ***', amountMinor: current.amountMinor, currency: current.currency })
    );
    expect(updated.tags).toEqual([{ tagId: TAG2, source: 'manual', createdAt: NOW }]);
    expect(updated.occurredOn).toBe(current.occurredOn);
    expect(updated.amountMinor).toBe(current.amountMinor);
    expect(updated.createdAt).toBe(current.createdAt);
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
});
