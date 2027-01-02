import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const filterUtil = loader.load('util/transaction-filters');

describe('transaction filters', () => {
  test('parse normalizes every active key and decodes q', () => {
    const parsed = filterUtil.parse(
      '#/transactions?year=2026&month=3&from=2026-03-01&to=2026-03-15&tagIds=tag-a,tag-b,tag-a&untagged=1&q=caf%C3%A9+%26+bar',
      { defaultYear: 2025 }
    );
    expect(parsed).toEqual({
      year: 2026,
      month: 3,
      from: '2026-03-01',
      to: '2026-03-15',
      tagIds: ['tag-a', 'tag-b'],
      untagged: true,
      q: 'café & bar',
    });
    expect(filterUtil.parse('#/transactions?untagged=true', { defaultYear: 2026 }).untagged).toBe(true);
    expect(filterUtil.parse('#/transactions', { defaultYear: 2026 })).toEqual({
      year: 2026,
      month: null,
      from: null,
      to: null,
      tagIds: [],
      untagged: false,
      q: '',
    });
  });

  test('parse applies defaultYear for missing/invalid year and distinguishes year=all', () => {
    expect(filterUtil.parse('#/transactions', { defaultYear: 2026 }).year).toBe(2026);
    expect(filterUtil.parse('#/transactions?year=all', { defaultYear: 2026 }).year).toBeNull();
    expect(filterUtil.parse('#/transactions?year=abc', { defaultYear: 2026 }).year).toBe(2026);
    expect(filterUtil.parse('#/transactions?year=2025', { defaultYear: 2026 }).year).toBe(2025);
    const parsedDefault = filterUtil.parse('#/transactions');
    expect(Number.isInteger(parsedDefault.year)).toBe(true);
    expect(parsedDefault.year).toBeGreaterThanOrEqual(2000);
  });

  test('parse drops invalid values and deduplicates tagIds without throwing', () => {
    const parsed = filterUtil.parse(
      '#/transactions?year=abc&month=13&from=2026-02-30&to=bad&tagIds=,tag-a,,tag-b,tag-a,%20&untagged=0&q=keep&unknown=1',
      { defaultYear: 2026 }
    );
    expect(parsed.year).toBe(2026);
    expect(parsed.month).toBeNull();
    expect(parsed.from).toBeNull();
    expect(parsed.to).toBeNull();
    expect(parsed.tagIds).toEqual(['tag-a', 'tag-b']);
    expect(parsed.untagged).toBe(false);
    expect(parsed.q).toBe('keep');
    expect(filterUtil.parse('#/transactions?month=4&year=2026', { defaultYear: 2026 }).month).toBe(4);
    const monthOnly = filterUtil.parse('#/transactions?month=4', { defaultYear: 2026 });
    expect(monthOnly).toMatchObject({ year: 2026, month: 4 });
    expect(filterUtil.serialize(monthOnly, { defaultYear: 2026 })).toBe('?month=4');
    expect(filterUtil.parse('#/transactions?month=4&year=all', { defaultYear: 2026 }).month).toBeNull();
    expect(filterUtil.parse('#/transactions?month=4&year=abc', { defaultYear: 2026 }).month).toBeNull();
    expect(filterUtil.parse('#/transactions?q=a+b').q).toBe('a b');
  });

  test('serialize/parse round-trips in key order with defaultYear and year=all', () => {
    const filters = {
      year: 2026,
      month: 11,
      from: '2026-03-01',
      to: '2026-03-31',
      tagIds: ['tag-b', 'tag-a'],
      untagged: true,
      q: 'a & b+c d',
    };
    const query = filterUtil.serialize(filters, { defaultYear: 2025 });
    expect(query.startsWith('?')).toBe(true);
    const keys = [...new URLSearchParams(query.slice(1)).keys()];
    expect(keys).toEqual(['year', 'month', 'from', 'to', 'tagIds', 'untagged', 'q']);
    expect(filterUtil.parse('#/transactions' + query, { defaultYear: 2025 })).toEqual(filters);

    expect(filterUtil.serialize({ ...filters, year: 2026 }, { defaultYear: 2026 })).not.toContain('year=');
    expect(filterUtil.serialize({ ...filters, year: null }, { defaultYear: 2026 })).toContain('year=all');
    expect(filterUtil.serialize({ ...filters, year: 2025 }, { defaultYear: 2026 })).toContain('year=2025');
    expect(filterUtil.serialize({ ...filters, year: 2026 })).toContain('year=2026');
    expect(filterUtil.parse('#/transactions' + filterUtil.serialize({ year: null }, { defaultYear: 2026 }), { defaultYear: 2026 }).year).toBeNull();
  });

  test('isEmpty, hasNonDefaultFilters and toListParams match the default current-year state', () => {
    const defaults = filterUtil.parse('#/transactions', { defaultYear: 2026 });
    expect(filterUtil.isEmpty(defaults, { defaultYear: 2026 })).toBe(true);
    expect(filterUtil.hasNonDefaultFilters(defaults, 2026)).toBe(false);
    expect(filterUtil.serialize(defaults, { defaultYear: 2026 })).toBe('');
    expect(filterUtil.toListParams(defaults)).toEqual({ year: 2026 });

    const allYears = { ...defaults, year: null };
    expect(filterUtil.isEmpty(allYears, { defaultYear: 2026 })).toBe(false);
    expect(filterUtil.hasNonDefaultFilters(allYears, 2026)).toBe(true);
    expect(filterUtil.toListParams(allYears)).toEqual({});

    const otherYear = { ...defaults, year: 2025 };
    expect(filterUtil.isEmpty(otherYear, { defaultYear: 2026 })).toBe(false);
    expect(filterUtil.hasNonDefaultFilters(otherYear, 2026)).toBe(true);

    expect(filterUtil.hasNonDefaultFilters({ ...defaults, month: 2 }, 2026)).toBe(true);
    expect(filterUtil.hasNonDefaultFilters({ ...defaults, from: '2026-01-01' }, 2026)).toBe(true);
    expect(filterUtil.hasNonDefaultFilters({ ...defaults, to: '2026-01-01' }, 2026)).toBe(true);
    expect(filterUtil.hasNonDefaultFilters({ ...defaults, tagIds: ['x'] }, 2026)).toBe(true);
    expect(filterUtil.hasNonDefaultFilters({ ...defaults, untagged: true }, 2026)).toBe(true);
    expect(filterUtil.hasNonDefaultFilters({ ...defaults, q: ' ' }, 2026)).toBe(true);

    const filters = {
      year: 2026,
      month: 11,
      from: '2026-03-01',
      to: '2026-03-31',
      tagIds: ['tag-b', 'tag-a'],
      untagged: true,
      q: 'a & b+c d',
    };
    expect(filterUtil.toListParams(filters)).toEqual({
      year: 2026,
      month: 11,
      from: '2026-03-01',
      to: '2026-03-31',
      tagIds: 'tag-b,tag-a',
      untagged: true,
      q: 'a & b+c d',
    });
    expect(filterUtil.toListParams({ ...defaults, q: ' ' })).toEqual({ year: 2026, q: ' ' });
  });
});
