import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const calendar = loader.load('util/calendar');

describe('018 calendar helpers', () => {
  test('monthGrid is Monday-first and UTC-based', () => {
    const march = calendar.monthGrid(2026, 3);
    expect(march.leadingBlanks).toBe(6);
    expect(march.days).toHaveLength(31);
    expect(march.days[0].date).toBe('2026-03-01');
    expect(march.days[30].date).toBe('2026-03-31');
  });

  test('daysInMonth handles leap years', () => {
    expect(calendar.daysInMonth(2028, 2)).toBe(29);
    expect(calendar.daysInMonth(2026, 2)).toBe(28);
    expect(calendar.daysInMonth(2026, 4)).toBe(30);
    expect(calendar.daysInMonth(2026, 12)).toBe(31);
  });

  test('parseIsoDate validates strict ISO calendar dates', () => {
    expect(calendar.parseIsoDate('2026-03-01')).toEqual({ year: 2026, month: 3, day: 1 });
    expect(calendar.parseIsoDate('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 });
    expect(calendar.parseIsoDate('2026-02-30')).toBeNull();
    expect(calendar.parseIsoDate('2026-13-01')).toBeNull();
    expect(calendar.parseIsoDate('2026-3-1')).toBeNull();
    expect(calendar.parseIsoDate('')).toBeNull();
    expect(calendar.parseIsoDate(null)).toBeNull();
  });

  test('formatIsoDate pads components', () => {
    expect(calendar.formatIsoDate(2026, 3, 5)).toBe('2026-03-05');
  });

  test('addMonths carries across year boundaries', () => {
    expect(calendar.addMonths(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(calendar.addMonths(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(calendar.addMonths(2026, 3, 0)).toEqual({ year: 2026, month: 3 });
  });

  test('todayIso formats the local date', () => {
    expect(calendar.todayIso(new Date(2026, 2, 5, 23, 59))).toBe('2026-03-05');
    expect(calendar.todayIso(new Date(2026, 0, 1, 0, 1))).toBe('2026-01-01');
    expect(calendar.todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
