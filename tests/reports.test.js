import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import fs from 'node:fs';
import path from 'node:path';
import { yearlyReport, monthlyReport, resolveFilter, availableYears } from '../src/server/services/reports.js';

function now() {
  return new Date().toISOString();
}

function addTag(db, name, color = '#198754') {
  return Number(db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(name, color, now()).lastInsertRowid);
}

let seq = 0;
function addTx(db, { title = 't', occurredOn = '2026-01-15', amountMinor = -1000, tags = [] } = {}) {
  seq++;
  const id = Number(
    db
      .query(
        `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
         VALUES (?, ?, ?, 'EUR', ?, 'csv', ?)`
      )
      .run(occurredOn, title, amountMinor, `fp-${seq}`, now()).lastInsertRowid
  );
  for (const tagId of tags) {
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'manual', ?)").run(
      id,
      tagId,
      now()
    );
  }
  return id;
}

function yearly(db, year, raw = {}) {
  return yearlyReport(db, { year, filter: resolveFilter(db, raw) });
}

function monthly(db, year, month, raw = {}, page = {}) {
  return monthlyReport(db, {
    year,
    month,
    filter: resolveFilter(db, raw),
    limit: page.limit ?? 50,
    offset: page.offset ?? 0,
  });
}

describe('aggregation math', () => {
  test('classifies by sign', () => {
    const db = openDatabase(':memory:');
    addTx(db, { occurredOn: '2026-01-10', amountMinor: -1000 });
    addTx(db, { occurredOn: '2026-01-11', amountMinor: -2000 });
    addTx(db, { occurredOn: '2026-01-12', amountMinor: 5000 });

    const report = yearly(db, 2026);
    expect(report.totals.expenseMinor).toBe(3000);
    expect(report.totals.incomeMinor).toBe(5000);
    expect(report.totals.netMinor).toBe(2000);
    expect(report.totals.transactionCount).toBe(3);
  });

  test('a zero-amount transaction counts but contributes nothing', () => {
    const db = openDatabase(':memory:');
    addTx(db, { occurredOn: '2026-02-01', amountMinor: 0 });
    const report = yearly(db, 2026);
    expect(report.totals.transactionCount).toBe(1);
    expect(report.totals.expenseMinor).toBe(0);
    expect(report.totals.incomeMinor).toBe(0);
    expect(report.totals.netMinor).toBe(0);
  });

  test('months always has 12 entries with zeros for empty months', () => {
    const db = openDatabase(':memory:');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000 });
    addTx(db, { occurredOn: '2026-03-05', amountMinor: -2000 });
    const report = yearly(db, 2026);
    expect(report.months).toHaveLength(12);
    expect(report.months[1].month).toBe(2);
    expect(report.months[1].expenseMinor).toBe(0);
    expect(report.months[1].transactionCount).toBe(0);
    expect(report.months[0].expenseMinor).toBe(1000);
    expect(report.months[2].expenseMinor).toBe(2000);
  });

  test('an empty year is all zeros with maxMonthExpenseMinor 0', () => {
    const db = openDatabase(':memory:');
    const report = yearly(db, 2026);
    expect(report.maxMonthExpenseMinor).toBe(0);
    expect(report.months.every((m) => m.expenseMinor === 0 && m.transactionCount === 0)).toBe(true);
    expect(report.totals.transactionCount).toBe(0);
  });

  test('the year range is half-open', () => {
    const db = openDatabase(':memory:');
    addTx(db, { occurredOn: '2026-12-31', amountMinor: -1000 });
    addTx(db, { occurredOn: '2027-01-01', amountMinor: -5000 });
    const report = yearly(db, 2026);
    expect(report.totals.transactionCount).toBe(1);
    expect(report.totals.expenseMinor).toBe(1000);
  });

  test('maxMonthExpenseMinor is the largest month', () => {
    const db = openDatabase(':memory:');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000 });
    addTx(db, { occurredOn: '2026-06-05', amountMinor: -4000 });
    addTx(db, { occurredOn: '2026-09-05', amountMinor: -2500 });
    expect(yearly(db, 2026).maxMonthExpenseMinor).toBe(4000);
  });
});

describe('monthly per-day breakdown', () => {
  test('monthlyReport returns zero-filled days with per-day totals', () => {
    const db = openDatabase(':memory:');
    addTx(db, { occurredOn: '2026-03-02', amountMinor: -1000 });
    addTx(db, { occurredOn: '2026-03-02', amountMinor: -500 });
    addTx(db, { occurredOn: '2026-03-15', amountMinor: 2000 });
    const report = monthly(db, 2026, 3);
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
    expect(report.days.map((entry) => entry.day)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
  });

  test('days handles leap-year February and zero-fills in order', () => {
    const db = openDatabase(':memory:');
    const leap = monthly(db, 2028, 2);
    const nonLeap = monthly(db, 2026, 2);
    expect(leap.days).toHaveLength(29);
    expect(leap.days[28]).toMatchObject({ day: 29, date: '2028-02-29', transactionCount: 0 });
    expect(nonLeap.days).toHaveLength(28);
    expect(nonLeap.days[27]).toMatchObject({ day: 28, date: '2026-02-28', transactionCount: 0 });
  });

  test('the day-table template is removed and unreferenced', () => {
    const root = path.resolve(import.meta.dir, '..');
    const template = path.join(root, 'src/client/templates/partials/day-table.hbs');
    expect(fs.existsSync(template)).toBe(false);
    const dirs = [path.join(root, 'src/client/js'), path.join(root, 'src/client/templates')];
    const walk = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });
    for (const file of dirs.flatMap(walk)) {
      expect(fs.readFileSync(file, 'utf8'), path.relative(root, file)).not.toContain('day-table');
    }
  });
});

describe('additive tag semantics', () => {
  test('a transaction with two tags appears in both tag rows and exceeds the total', () => {
    const db = openDatabase(':memory:');
    const a = addTag(db, 'a');
    const b = addTag(db, 'b');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000, tags: [a, b] });

    const report = yearly(db, 2026);
    expect(report.totals.expenseMinor).toBe(1000);
    expect(report.tagTotals).toHaveLength(2);
    const sum = report.tagTotals.reduce((acc, row) => acc + row.expenseMinor, 0);
    expect(sum).toBe(2000);
    expect(sum).toBeGreaterThan(report.totals.expenseMinor);
  });

  test('an untagged transaction is in the untagged bucket and no tag row', () => {
    const db = openDatabase(':memory:');
    const a = addTag(db, 'a');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000, tags: [a] });
    addTx(db, { occurredOn: '2026-01-06', amountMinor: -500 });

    const report = yearly(db, 2026);
    expect(report.untagged).toMatchObject({ expenseMinor: 500, transactionCount: 1 });
    expect(report.tagTotals).toHaveLength(1);
    expect(report.tagTotals[0].expenseMinor).toBe(1000);
  });

  test('a filtered transaction counts once in totals and once per tag it carries', () => {
    const db = openDatabase(':memory:');
    const a = addTag(db, 'a');
    const b = addTag(db, 'b');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000, tags: [a, b] });

    const report = yearly(db, 2026, { tags: String(a) });
    expect(report.totals.transactionCount).toBe(1);
    expect(report.totals.expenseMinor).toBe(1000);
    expect(report.tagTotals.map((t) => t.tagId).sort()).toEqual([a, b].sort());
    expect(report.tagTotals.every((t) => t.transactionCount === 1)).toBe(true);
  });

  test('tags + untagged is a union; a different tag is excluded', () => {
    const db = openDatabase(':memory:');
    const a = addTag(db, 'a');
    const other = addTag(db, 'other');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000, tags: [a] });
    addTx(db, { occurredOn: '2026-01-06', amountMinor: -2000, tags: [other] });
    addTx(db, { occurredOn: '2026-01-07', amountMinor: -3000 });

    const report = yearly(db, 2026, { tags: String(a), untagged: 'true' });
    expect(report.totals.transactionCount).toBe(2);
    expect(report.totals.expenseMinor).toBe(4000);
    expect(report.untagged.transactionCount).toBe(1);
    expect(report.tagTotals).toHaveLength(1);
    expect(report.tagTotals[0].tagId).toBe(a);
  });

  test('duplicate tag ids are deduplicated', () => {
    const db = openDatabase(':memory:');
    const a = addTag(db, 'a');
    const filter = resolveFilter(db, { tags: `${a},${a}` });
    expect(filter.tags).toEqual([a]);
  });

  test('tagTotals is ordered by expense desc then name asc', () => {
    const db = openDatabase(':memory:');
    const small = addTag(db, 'zebra');
    const big = addTag(db, 'apple');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000, tags: [small] });
    addTx(db, { occurredOn: '2026-01-06', amountMinor: -9000, tags: [big] });

    const report = yearly(db, 2026);
    expect(report.tagTotals.map((t) => t.tagId)).toEqual([big, small]);
  });

  test('ties break by name ascending, case-insensitively', () => {
    const db = openDatabase(':memory:');
    const beta = addTag(db, 'Beta');
    const alpha = addTag(db, 'alpha');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000, tags: [beta] });
    addTx(db, { occurredOn: '2026-01-06', amountMinor: -1000, tags: [alpha] });

    const report = yearly(db, 2026);
    expect(report.tagTotals.map((t) => t.name)).toEqual(['alpha', 'Beta']);
  });
});

describe('filter resolution', () => {
  test('no filter matches everything', () => {
    const db = openDatabase(':memory:');
    expect(resolveFilter(db, {}).noFilter).toBe(true);
  });

  test('rejects a non-integer tag id', () => {
    const db = openDatabase(':memory:');
    expect(() => resolveFilter(db, { tags: 'abc' })).toThrow();
    try {
      resolveFilter(db, { tags: 'abc' });
    } catch (err) {
      expect(err.code).toBe('INVALID_TAG_FILTER');
    }
  });

  test('rejects an unknown tag id', () => {
    const db = openDatabase(':memory:');
    try {
      resolveFilter(db, { tags: '999' });
    } catch (err) {
      expect(err.code).toBe('UNKNOWN_TAG');
      expect(err.message).toContain('999');
    }
  });
});

describe('monthly pagination', () => {
  test('totals cover the whole month while the list is paginated', () => {
    const db = openDatabase(':memory:');
    for (let i = 1; i <= 60; i++) {
      addTx(db, { occurredOn: `2026-03-${String((i % 28) + 1).padStart(2, '0')}`, amountMinor: -100 });
    }
    const report = monthly(db, 2026, 3, {}, { limit: 10, offset: 0 });
    expect(report.transactions).toHaveLength(10);
    expect(report.transactionsTotal).toBe(60);
    expect(report.transactionsTruncated).toBe(true);
    expect(report.totals.transactionCount).toBe(60);
    expect(report.totals.expenseMinor).toBe(6000);
  });
});

describe('available years', () => {
  test('returns distinct years descending with a default', () => {
    const db = openDatabase(':memory:');
    addTx(db, { occurredOn: '2024-05-01' });
    addTx(db, { occurredOn: '2026-05-01' });
    addTx(db, { occurredOn: '2026-06-01' });
    const result = availableYears(db);
    expect(result.years).toEqual([2026, 2024]);
    expect(result.current).toBe(new Date().getFullYear());
    expect(result.default).toBe(2026); // 2026 has data and is the most recent
  });

  test('falls back to the current year when there is no data', () => {
    const db = openDatabase(':memory:');
    const result = availableYears(db);
    expect(result.years).toEqual([]);
    expect(result.default).toBe(new Date().getFullYear());
  });
});
