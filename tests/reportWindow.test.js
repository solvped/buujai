import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const money = loader.load('util/money');
const reportWindow = loader.load('util/report-window');
const tagLegend = loader.load('util/tag-legend');

function months12() {
  return Array.from({ length: 12 }, (_, i) => ({ month: i + 1 }));
}

function legendRows() {
  return [
    { tagId: 1, name: 'alpha', color: '#111111', expenseMinor: 1000, incomeMinor: 2000, netMinor: 1000, transactionCount: 1 },
    { tagId: 2, name: 'beta', color: '#222222', expenseMinor: 3000, incomeMinor: 0, netMinor: -3000, transactionCount: 1 },
    { tagId: 3, name: 'gamma', color: '#333333', expenseMinor: 500, incomeMinor: 8000, netMinor: 7500, transactionCount: 1 },
    { tagId: 4, name: 'delta', color: '#444444', expenseMinor: 500, incomeMinor: 0, netMinor: -500, transactionCount: 1 },
    { tagId: 5, name: 'epsilon', color: '#555555', expenseMinor: 2000, incomeMinor: 0, netMinor: -2000, transactionCount: 1 },
    { tagId: 6, name: 'zeta', color: '#666666', expenseMinor: 4000, incomeMinor: 0, netMinor: -4000, transactionCount: 1 },
    { tagId: 7, name: 'eta', color: '#777777', expenseMinor: 2500, incomeMinor: 0, netMinor: -2500, transactionCount: 1 },
  ];
}

describe('007 report overview refinements — utilities', () => {
  test('formatMonthShortLabel returns Jan..Dec', () => {
    expect(money.formatMonthShortLabel(1)).toBe('Jan');
    expect(money.formatMonthShortLabel(3)).toBe('Mar');
    expect(money.formatMonthShortLabel(12)).toBe('Dec');
  });

  test('report-window exports explicit ranges and no adaptive monthCount', () => {
    expect(reportWindow.RANGES).toEqual([3, 6]);
    expect(reportWindow.DEFAULT_RANGE).toBe(6);
    expect('monthCount' in reportWindow).toBe(false);
    expect(reportWindow.PX_PER_MONTH).toBeUndefined();
  });

  test('trailingMonths returns the last count entries', () => {
    const months = months12();
    expect(reportWindow.trailingMonths(months, 6).map((m) => m.month)).toEqual([7, 8, 9, 10, 11, 12]);
    expect(reportWindow.trailingMonths(months, 3).map((m) => m.month)).toEqual([10, 11, 12]);
    expect(reportWindow.trailingMonths(months, 12).map((m) => m.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(reportWindow.trailingMonths(months, 50).length).toBe(12);
    expect(reportWindow.trailingMonths(months, 0).length).toBe(1);
  });
});

describe('007.1/018 tag legend view-model helpers', () => {
  test('orders tags by selected series descending then name ascending', () => {
    const rows = legendRows();
    const expense = tagLegend.buildLegend(rows, null, { series: 'expense', currency: 'EUR' });
    expect(tagLegend.TOP_N).toBe(4);
    expect(tagLegend.MAX_EXPANDED_TAGS).toBe(6);
    expect(expense.tags.map((t) => t.name)).toEqual(['zeta', 'beta', 'eta', 'epsilon']);
    expect(expense.tags.map((t) => t.valueDisplay)).toEqual(['€40.00', '€30.00', '€25.00', '€20.00']);

    const income = tagLegend.buildLegend(rows, null, { series: 'income', currency: 'EUR' });
    expect(income.tags.map((t) => t.name)).toEqual(['gamma', 'alpha']);
  });

  test('collapsed legend shows top 4 + Others + Untagged and slices max out at 6', () => {
    const rows = legendRows();
    const untagged = { expenseMinor: 500, incomeMinor: 0, netMinor: -500, transactionCount: 2 };

    const expense = tagLegend.buildLegend(rows, untagged, {
      series: 'expense',
      currency: 'EUR',
      expanded: false,
    });
    expect(expense.tags).toHaveLength(4);
    expect(expense.showOthers).toBe(true);
    expect(expense.showCollapse).toBe(false);
    expect(expense.others.valueDisplay).toBe('€20.00');
    expect(expense.untagged.show).toBe(true);
    expect(expense.untagged.valueDisplay).toBe('€5.00');
    expect(expense.untagged.transactionCount).toBe(2);
    expect(expense.total).toBe(13500 + 500);
    expect(expense.slices.map((s) => s.label)).toEqual([
      'zeta',
      'beta',
      'eta',
      'epsilon',
      'Others',
      'Untagged',
    ]);
    expect(expense.slices.map((s) => s.value)).toEqual([4000, 3000, 2500, 2000, 2000, 500]);
    expect(expense.slices[4]).toEqual({
      label: 'Others',
      value: 2000,
      color: '#d1d5db',
      role: 'other',
      meta: { kind: 'others' },
    });
    expect(expense.slices[5]).toEqual({
      label: 'Untagged',
      value: 500,
      color: '#9aa1ac',
      role: 'untagged',
      meta: { kind: 'untagged' },
    });
    expect(expense.slices[0].meta).toEqual({ kind: 'tag', tagId: 6 });
  });

  test('four nonzero rows show no Others', () => {
    const four = legendRows().slice(0, 4);
    const legend = tagLegend.buildLegend(four, null, { series: 'expense', currency: 'EUR' });
    expect(legend.tags).toHaveLength(4);
    expect(legend.showOthers).toBe(false);
    expect(legend.showCollapse).toBe(false);
    expect(legend.slices.map((s) => s.label)).toEqual(['beta', 'alpha', 'delta', 'gamma']);
  });

  test('expanded caps visible tags at 6, shows Show fewer and no Others; slices stay collapsed', () => {
    const rows = legendRows();
    const expanded = tagLegend.buildLegend(rows, null, {
      series: 'expense',
      currency: 'EUR',
      expanded: true,
    });
    expect(expanded.tags).toHaveLength(6);
    expect(expanded.tags.map((t) => t.name)).toEqual(['zeta', 'beta', 'eta', 'epsilon', 'alpha', 'delta']);
    expect(expanded.showOthers).toBe(false);
    expect(expanded.showCollapse).toBe(true);
    expect(expanded.slices.map((s) => s.label)).toEqual(['zeta', 'beta', 'eta', 'epsilon', 'Others']);
  });

  test('zero selected-series rows are hidden except active filter rows in tags, not slices', () => {
    const rows = legendRows();
    const income = tagLegend.buildLegend(rows, { expenseMinor: 500, incomeMinor: 0, transactionCount: 2 }, {
      series: 'income',
      currency: 'EUR',
    });
    expect(income.tags.map((t) => t.name)).toEqual(['gamma', 'alpha']);
    expect(income.slices.map((s) => s.label)).toEqual(['gamma', 'alpha']);
    expect(income.untagged.show).toBe(false);
    expect(income.untagged.valueDisplay).toBe('€0.00');

    const activeUntagged = tagLegend.buildLegend(rows, { expenseMinor: 500, incomeMinor: 0, transactionCount: 2 }, {
      series: 'income',
      currency: 'EUR',
      filter: { tags: [], untagged: true },
    });
    expect(activeUntagged.untagged.show).toBe(true);
    expect(activeUntagged.untagged.active).toBe(true);
    expect(activeUntagged.slices.some((s) => s.label === 'Untagged')).toBe(false);

    const zeroRow = { tagId: 99, name: 'zero', color: '#999999', expenseMinor: 0, incomeMinor: 100, transactionCount: 1 };
    const activeZero = tagLegend.buildLegend(rows.concat([zeroRow]), null, {
      series: 'expense',
      currency: 'EUR',
      filter: { tags: [99], untagged: false },
    });
    const activeRow = activeZero.tags.find((t) => t.tagId === 99);
    expect(activeRow).toBeTruthy();
    expect(activeRow.active).toBe(true);
    expect(activeRow.valueDisplay).toBe('€0.00');
    expect(activeZero.slices.some((s) => s.meta && s.meta.tagId === 99)).toBe(false);
  });

  test('net series falls back to expense behavior and formatValue uses formatMinor', () => {
    const rows = legendRows();
    const net = tagLegend.buildLegend(rows, null, {
      series: 'net',
      currency: 'EUR',
    });
    expect(net.tags.map((t) => t.name)).toEqual(['zeta', 'beta', 'eta', 'epsilon']);
    expect(net.tags[0].valueDisplay).toBe('€40.00');
    expect(tagLegend.formatValue(500, 'net', 'EUR')).toBe('€5.00');
    expect(tagLegend.formatValue(500, 'income', 'EUR')).toBe('€5.00');
  });

  test('marks active legend items only for an exact single-tag or untagged-only filter', () => {
    const rows = legendRows();
    const untagged = { expenseMinor: 500, incomeMinor: 0, netMinor: -500, transactionCount: 2 };
    const tagId = rows[0].tagId;

    const single = tagLegend.buildLegend(rows, untagged, {
      series: 'expense',
      currency: 'EUR',
      filter: { tags: [tagId], untagged: false },
    });
    expect(single.tags.filter((t) => t.active).map((t) => t.tagId)).toEqual([tagId]);
    expect(single.untagged.active).toBe(false);

    const combined = tagLegend.buildLegend(rows, untagged, {
      series: 'expense',
      currency: 'EUR',
      filter: { tags: [tagId], untagged: true },
    });
    expect(combined.tags.every((t) => !t.active)).toBe(true);
    expect(combined.untagged.active).toBe(false);

    const untaggedOnly = tagLegend.buildLegend(rows, untagged, {
      series: 'expense',
      currency: 'EUR',
      filter: { tags: [], untagged: true },
    });
    expect(untaggedOnly.tags.every((t) => !t.active)).toBe(true);
    expect(untaggedOnly.untagged.active).toBe(true);
  });
});
