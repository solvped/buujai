import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { seedAuth } from './helpers/auth.js';

function now() {
  return new Date().toISOString();
}

function setup() {
  const db = openDatabase(':memory:');
  const auth = seedAuth(db);
  const fetch = createFetchHandler(db);
  const req = (method, path, payload) => {
    const headers = { cookie: auth.cookie };
    if (payload !== undefined) headers['content-type'] = 'application/json';
    return fetch(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
    );
  };
  return { db, req };
}

async function body(res) {
  return res.json();
}

function addTag(db, name) {
  return Number(db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(name, '#198754', now()).lastInsertRowid);
}

let seq = 0;
function addTx(db, { occurredOn = '2026-01-15', amountMinor = -1000, tags = [] } = {}) {
  seq++;
  const id = Number(
    db
      .query(
        `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
         VALUES (?, ?, ?, 'EUR', ?, 'csv', ?)`
      )
      .run(occurredOn, `tx-${seq}`, amountMinor, `fp-${seq}`, now()).lastInsertRowid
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

describe('GET /api/reports/years', () => {
  test('lists years descending and picks a default', async () => {
    const { db, req } = setup();
    addTx(db, { occurredOn: '2024-05-01' });
    addTx(db, { occurredOn: '2026-05-01' });
    const res = await req('GET', '/api/reports/years');
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.years).toEqual([2026, 2024]);
    expect(data.current).toBe(new Date().getFullYear());
  });

  test('is empty with no data, defaulting to the current year', async () => {
    const { req } = setup();
    const { data } = await body(await req('GET', '/api/reports/years'));
    expect(data.years).toEqual([]);
    expect(data.default).toBe(new Date().getFullYear());
  });
});

describe('GET /api/reports/yearly', () => {
  test('returns 12 months and totals matching a direct SQL sum', async () => {
    const { db, req } = setup();
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000 });
    addTx(db, { occurredOn: '2026-03-05', amountMinor: -2500 });
    addTx(db, { occurredOn: '2026-03-06', amountMinor: 5000 });

    const res = await req('GET', '/api/reports/yearly?year=2026');
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.months).toHaveLength(12);
    expect(data.totals.expenseMinor).toBe(3500);
    expect(data.totals.incomeMinor).toBe(5000);

    const direct = db
      .query("SELECT COALESCE(SUM(CASE WHEN amount_minor < 0 THEN -amount_minor END), 0) AS e FROM transactions WHERE substr(occurred_on, 1, 4) = '2026'")
      .get().e;
    expect(data.totals.expenseMinor).toBe(direct);
    expect(data.untagged).toBeDefined();
  });

  test('rejects an out-of-range year', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/reports/yearly?year=1899');
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_YEAR');
  });

  test('rejects a non-integer tag filter', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/reports/yearly?year=2026&tags=abc');
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_TAG_FILTER');
  });

  test('rejects an unknown tag, naming it', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/reports/yearly?year=2026&tags=999');
    expect(res.status).toBe(422);
    const { error } = await body(res);
    expect(error.code).toBe('UNKNOWN_TAG');
    expect(error.message).toContain('999');
  });

  test('a tag filter counts each matching transaction once', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'a');
    const b = addTag(db, 'b');
    addTx(db, { occurredOn: '2026-01-05', amountMinor: -1000, tags: [a, b] });
    addTx(db, { occurredOn: '2026-01-06', amountMinor: -2000, tags: [b] });

    const res = await req('GET', `/api/reports/yearly?year=2026&tags=${a}`);
    const { data } = await body(res);
    expect(data.totals.transactionCount).toBe(1);
    expect(data.totals.expenseMinor).toBe(1000);
    expect(data.tagTotals.map((t) => t.tagId).sort()).toEqual([a, b].sort());
  });
});

describe('GET /api/reports/monthly', () => {
  test('rejects an out-of-range month', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/reports/monthly?year=2026&month=13');
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_MONTH');
  });

  test('returns both breakdowns and 31 days in the 003 shape', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'a');
    addTx(db, { occurredOn: '2026-03-02', amountMinor: -1000, tags: [tag] });
    addTx(db, { occurredOn: '2026-03-03', amountMinor: -500 });

    const res = await req('GET', '/api/reports/monthly?year=2026&month=3');
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.days).toHaveLength(31);
    expect(data.days[1]).toEqual({
      day: 2,
      date: '2026-03-02',
      expenseMinor: 1000,
      incomeMinor: 0,
      netMinor: -1000,
      transactionCount: 1,
    });
    expect(data.days[0]).toEqual({
      day: 1,
      date: '2026-03-01',
      expenseMinor: 0,
      incomeMinor: 0,
      netMinor: 0,
      transactionCount: 0,
    });
    expect(data.totals).toBeDefined();
    expect(data.totals.expenseMinor).toBe(1500);
    expect(data.totals.transactionCount).toBe(2);
    expect(data.byTag).toHaveLength(1);
    expect(data.untagged).toBeDefined();
    expect(data.transactions).toHaveLength(2);
    expect(data.transactionsTotal).toBe(2);
    expect(data.transactionsOffset).toBe(0);
    expect(data.transactionsTruncated).toBe(false);
    expect(data.monthKey).toBe('2026-03');
  });

  test('paginates the list while totals cover the whole month', async () => {
    const { db, req } = setup();
    for (let i = 1; i <= 60; i++) {
      addTx(db, { occurredOn: `2026-03-${String((i % 28) + 1).padStart(2, '0')}`, amountMinor: -100 });
    }
    const res = await req('GET', '/api/reports/monthly?year=2026&month=3&limit=10');
    const { data } = await body(res);
    expect(data.transactions).toHaveLength(10);
    expect(data.transactionsTotal).toBe(60);
    expect(data.transactionsTruncated).toBe(true);
    expect(data.totals.transactionCount).toBe(60);
    expect(data.totals.expenseMinor).toBe(6000);
  });

  test('rejects a zero limit', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/reports/monthly?year=2026&month=3&limit=0');
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_PAGINATION');
  });

  test('days has 29 entries for February 2028 and 28 for February 2026', async () => {
    const { req } = setup();
    const leap = (await body(await req('GET', '/api/reports/monthly?year=2028&month=2'))).data;
    const nonLeap = (await body(await req('GET', '/api/reports/monthly?year=2026&month=2'))).data;
    expect(leap.days).toHaveLength(29);
    expect(leap.days[28].date).toBe('2028-02-29');
    expect(nonLeap.days).toHaveLength(28);
    expect(nonLeap.days[27].date).toBe('2026-02-28');
  });
});
