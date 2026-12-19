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

function months12() {
  return Array.from({ length: 12 }, (_, i) => ({ month: i + 1 }));
}

describe('007 report overview refinements — utilities', () => {
  test('formatMonthShortLabel returns Jan..Dec', () => {
    expect(money.formatMonthShortLabel(1)).toBe('Jan');
    expect(money.formatMonthShortLabel(3)).toBe('Mar');
    expect(money.formatMonthShortLabel(12)).toBe('Dec');
  });

  test('monthCount defaults to 6 for non-positive/non-finite widths', () => {
    expect(reportWindow.monthCount(0)).toBe(6);
    expect(reportWindow.monthCount(-100)).toBe(6);
    expect(reportWindow.monthCount(NaN)).toBe(6);
    expect(reportWindow.monthCount(Infinity)).toBe(6);
  });

  test('monthCount adapts to width and clamps to 3..12', () => {
    expect(reportWindow.monthCount(120)).toBe(3);
    expect(reportWindow.monthCount(300)).toBe(5);
    expect(reportWindow.monthCount(672)).toBe(12);
    expect(reportWindow.monthCount(10000)).toBe(12);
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
