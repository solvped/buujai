import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const reports = loader.load('util/reports');
const { yearlyReport, monthlyReport, resolveFilter, availableYears } = reports;

const NOW = '2026-03-01T10:00:00.000Z';
const tagId = (n) => String(n).repeat(32).slice(0, 32);
let seq = 0;

function tag(n, name, color = '#198754') {
  return { id: tagId(n), name, color, createdAt: NOW };
}
function tx(over = {}) {
  seq++;
  const base = {
    id: String(seq).padStart(32, '0'),
    occurredOn: '2026-01-15',
    title: 't',
    amountMinor: -1000,
    currency: 'EUR',
    tags: [],
    createdAt: NOW,
  };
  const merged = Object.assign(base, over);
  if (over.tags) {
    merged.tags = over.tags.map((id) => ({ tagId: id, source: 'manual', createdAt: NOW }));
  }
  return merged;
}

function yearly(transactions, tags, year, raw = {}) {
  return yearlyReport(transactions, tags, { year, filter: resolveFilter(tags, raw) });
}
function monthly(transactions, tags, year, month, raw = {}, page = {}) {
  return monthlyReport(transactions, tags, {
    year,
    month,
    filter: resolveFilter(tags, raw),
    limit: page.limit ?? 50,
    offset: page.offset ?? 0,
  });
}

describe('report aggregation math', () => {
  test('classifies by sign and counts zero amounts', () => {
    const txs = [
      tx({ occurredOn: '2026-01-10', amountMinor: -1000 }),
      tx({ occurredOn: '2026-01-11', amountMinor: -2000 }),
      tx({ occurredOn: '2026-01-12', amountMinor: 5000 }),
      tx({ occurredOn: '2026-02-01', amountMinor: 0 }),
    ];
    const report = yearly(txs, [], 2026);
    expect(report.totals).toEqual({ expenseMinor: 3000, incomeMinor: 5000, netMinor: 2000, transactionCount: 4 });
  });

  test('months always has 12 zero-filled entries and maxMonthExpenseMinor', () => {
    const txs = [
      tx({ occurredOn: '2026-01-05', amountMinor: -1000 }),
      tx({ occurredOn: '2026-03-05', amountMinor: -4000 }),
      tx({ occurredOn: '2026-09-05', amountMinor: -2500 }),
    ];
    const report = yearly(txs, [], 2026);
    expect(report.months).toHaveLength(12);
    expect(report.months[1]).toMatchObject({ month: 2, expenseMinor: 0, transactionCount: 0 });
    expect(report.months[0].expenseMinor).toBe(1000);
    expect(report.months[2].expenseMinor).toBe(4000);
    expect(report.maxMonthExpenseMinor).toBe(4000);
    expect(report.year).toBe(2026);
    expect(report.currency).toBe('CAD');
    expect(report.filter).toEqual({ tags: [], untagged: false });
  });

  test('year range is half-open and empty year is all zeros', () => {
    const txs = [
      tx({ occurredOn: '2026-12-31', amountMinor: -1000 }),
      tx({ occurredOn: '2027-01-01', amountMinor: -5000 }),
    ];
    expect(yearly(txs, [], 2026).totals.expenseMinor).toBe(1000);
    const empty = yearly([], [], 2026);
    expect(empty.maxMonthExpenseMinor).toBe(0);
    expect(empty.totals.transactionCount).toBe(0);
    expect(empty.months.every((m) => m.expenseMinor === 0)).toBe(true);
  });
});

describe('monthly per-day breakdown', () => {
  test('zero-filled days with per-day totals and leap years', () => {
    const txs = [
      tx({ occurredOn: '2026-03-02', amountMinor: -1000 }),
      tx({ occurredOn: '2026-03-02', amountMinor: -500 }),
      tx({ occurredOn: '2026-03-15', amountMinor: 2000 }),
    ];
    const report = monthly(txs, [], 2026, 3);
    expect(report.transactions).toHaveLength(3);
    expect(report.totals.expenseMinor).toBe(1500);
    expect(report.days).toHaveLength(31);
    expect(report.days[0]).toEqual({
      day: 1,
      date: '2026-03-01',
      expenseMinor: 0,
      incomeMinor: 0,
      netMinor: 0,
      transactionCount: 0,
    });
    expect(report.days[1]).toEqual({
      day: 2,
      date: '2026-03-02',
      expenseMinor: 1500,
      incomeMinor: 0,
      netMinor: -1500,
      transactionCount: 2,
    });
    expect(report.days[14]).toEqual({
      day: 15,
      date: '2026-03-15',
      expenseMinor: 0,
      incomeMinor: 2000,
      netMinor: 2000,
      transactionCount: 1,
    });
    expect(monthly([], [], 2028, 2).days).toHaveLength(29);
    expect(monthly([], [], 2026, 2).days).toHaveLength(28);
  });

  test('monthly transactions include resolved tag fragments and sort occurredOn/createdAt/id DESC', () => {
    const tags = [tag(1, 'Beta'), tag(2, 'alpha')];
    const a = tx({ id: 'a'.repeat(32), occurredOn: '2026-03-02', amountMinor: -100, comment: 'split bill', tags: [tagId(1), tagId(2)] });
    const b = tx({ id: 'b'.repeat(32), occurredOn: '2026-03-02', amountMinor: -200, createdAt: '2026-03-03T00:00:00.000Z' });
    const c = tx({ id: 'c'.repeat(32), occurredOn: '2026-03-03', amountMinor: -300 });
    const report = monthly([a, b, c], tags, 2026, 3);
    expect(report.transactions.map((t) => t.id)).toEqual([c.id, b.id, a.id]);
    expect(report.transactions[2].comment).toBe('split bill');
    expect(report.transactions[1].comment).toBe('');
    expect(report.transactions[0].comment).toBe('');
    expect(report.transactions[2].tags.map((t) => t.name)).toEqual(['alpha', 'Beta']);
    expect(report.transactions[2].tags[0]).toEqual({ id: tagId(2), name: 'alpha', color: '#198754', source: 'manual' });
  });
});

describe('additive tag semantics & filters', () => {
  test('tag totals are additive and may exceed totals; untagged bucket separate', () => {
    const tags = [tag(1, 'a'), tag(2, 'b')];
    const txs = [
      tx({ occurredOn: '2026-01-05', amountMinor: -1000, tags: [tagId(1), tagId(2)] }),
      tx({ occurredOn: '2026-01-06', amountMinor: -500 }),
    ];
    const report = yearly(txs, tags, 2026);
    expect(report.totals.expenseMinor).toBe(1500);
    expect(report.tagTotals).toHaveLength(2);
    expect(report.tagTotals.reduce((s, r) => s + r.expenseMinor, 0)).toBe(2000);
    expect(report.untagged).toMatchObject({ expenseMinor: 500, transactionCount: 1 });
  });

  test('filters tags/untagged with OR semantics and validate tag filters', () => {
    const tags = [tag(1, 'a'), tag(2, 'other')];
    const txs = [
      tx({ occurredOn: '2026-01-05', amountMinor: -1000, tags: [tagId(1)] }),
      tx({ occurredOn: '2026-01-06', amountMinor: -2000, tags: [tagId(2)] }),
      tx({ occurredOn: '2026-01-07', amountMinor: -3000 }),
    ];
    const report = yearly(txs, tags, 2026, { tags: tagId(1), untagged: 'true' });
    expect(report.totals.transactionCount).toBe(2);
    expect(report.totals.expenseMinor).toBe(4000);
    expect(report.untagged.transactionCount).toBe(1);
    expect(report.tagTotals.map((t) => t.tagId)).toEqual([tagId(1)]);

    expect(resolveFilter(tags, { tags: `${tagId(1)},${tagId(1)}` }).tags).toEqual([tagId(1)]);
    expect(resolveFilter(tags, {}).noFilter).toBe(true);
    expect(() => resolveFilter(tags, { tags: 'nope' })).toThrow();
    try { resolveFilter(tags, { tags: 'nope' }); } catch (err) { expect(err.code).toBe('UNKNOWN_TAG'); }
  });

  test('tagTotals ordered by expense desc then name case-insensitive asc', () => {
    const tags = [tag(1, 'Beta'), tag(2, 'alpha'), tag(3, 'zebra')];
    const txs = [
      tx({ occurredOn: '2026-01-05', amountMinor: -1000, tags: [tagId(1)] }),
      tx({ occurredOn: '2026-01-06', amountMinor: -1000, tags: [tagId(2)] }),
      tx({ occurredOn: '2026-01-07', amountMinor: -9000, tags: [tagId(3)] }),
    ];
    expect(yearly(txs, tags, 2026).tagTotals.map((t) => t.name)).toEqual(['zebra', 'alpha', 'Beta']);
  });
});

describe('monthly pagination & available years', () => {
  test('totals cover whole month while list is paginated', () => {
    const txs = [];
    for (let i = 1; i <= 60; i++) {
      txs.push(tx({ occurredOn: `2026-03-${String((i % 28) + 1).padStart(2, '0')}`, amountMinor: -100 }));
    }
    const report = monthly(txs, [], 2026, 3, {}, { limit: 10, offset: 0 });
    expect(report.transactions).toHaveLength(10);
    expect(report.transactionsTotal).toBe(60);
    expect(report.transactionsTruncated).toBe(true);
    expect(report.totals.transactionCount).toBe(60);
    expect(report.totals.expenseMinor).toBe(6000);
  });

  test('availableYears returns distinct years descending with default fallback', () => {
    const txs = [
      tx({ occurredOn: '2024-05-01' }),
      tx({ occurredOn: '2026-05-01' }),
      tx({ occurredOn: '2026-06-01' }),
    ];
    const result = availableYears(txs);
    expect(result.years).toEqual([2026, 2024]);
    expect(result.current).toBe(new Date().getFullYear());
    expect(result.default).toBe(2026);
    expect(availableYears([]).default).toBe(new Date().getFullYear());
  });
});
