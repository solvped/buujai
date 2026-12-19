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
  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [payload]
   * @param {{authenticated?: boolean}} [opts]
   */
  const req = (method, path, payload, opts = {}) => {
    const headers = opts.authenticated === false ? {} : { cookie: auth.cookie };
    if (payload !== undefined) headers['content-type'] = 'application/json';
    return fetch(
      new Request('http://localhost' + path, {
        method,
        headers,
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
    );
  };
  return { db, req, auth };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

function addTag(db, name) {
  return Number(
    db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(name, '#198754', now()).lastInsertRowid
  );
}

let seq = 0;
function addTx(db, over = {}) {
  seq++;
  const tx = { occurredOn: '2026-03-01', title: 'REWE Einkauf', amountMinor: -1000, ...over };
  return Number(
    db
      .query(
        `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
         VALUES (?, ?, ?, 'EUR', ?, 'csv', ?)`
      )
      .run(tx.occurredOn, tx.title, tx.amountMinor, `fp-${seq}`, now()).lastInsertRowid
  );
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

describe('PUT /api/transactions/:id', () => {
  test('updates the transaction and returns the new values', async () => {
    const { db, req } = setup();
    const id = addTx(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });

    const res = await req('PUT', `/api/transactions/${id}`, {
      occurredOn: '2026-03-02',
      title: 'REWE Markt',
      amountMinor: -4230,
    });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.occurredOn).toBe('2026-03-02');
    expect(data.title).toBe('REWE Markt');
    expect(data.amountMinor).toBe(-4230);
    expect(Array.isArray(data.tags)).toBe(true);

    const fetched = await body(await req('GET', `/api/transactions/${id}`));
    expect(fetched.data).toMatchObject({ occurredOn: '2026-03-02', title: 'REWE Markt', amountMinor: -4230 });
  });

  test('re-evaluates rule tags for the edited title', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    addRule(db, tag, 'REWE');
    const id = addTx(db, { title: 'Cafe' });

    const res = await req('PUT', `/api/transactions/${id}`, {
      occurredOn: '2026-03-01',
      title: 'REWE Markt',
      amountMinor: -1000,
    });
    const { data } = await body(res);
    expect(data.tags.map((t) => t.name)).toContain('groceries');
    expect(data.tags[0].source).toBe('rule');
  });

  test('returns the specific validation error codes and leaves the row unchanged', async () => {
    const { db, req } = setup();
    const id = addTx(db, { title: 'Original' });
    const before = db.query('SELECT * FROM transactions WHERE id = ?').get(id);

    const cases = [
      [{ occurredOn: '2026-02-30', title: 'X', amountMinor: 100 }, 'INVALID_DATE'],
      [{ occurredOn: '2026-03-01', title: '   ', amountMinor: 100 }, 'MISSING_TITLE'],
      [{ occurredOn: '2026-03-01', title: 'x'.repeat(513), amountMinor: 100 }, 'TITLE_TOO_LONG'],
      [{ occurredOn: '2026-03-01', title: 'X', amountMinor: '12' }, 'INVALID_AMOUNT'],
      [{ occurredOn: '2026-03-01', title: 'X', amountMinor: 12.5 }, 'INVALID_AMOUNT'],
      [{ occurredOn: '2026-03-01', title: 'X', amountMinor: 100, currency: 'USD' }, 'UNKNOWN_FIELD'],
    ];
    for (const [payload, code] of cases) {
      const res = await req('PUT', `/api/transactions/${id}`, payload);
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe(code);
    }
    const after = db.query('SELECT * FROM transactions WHERE id = ?').get(id);
    expect(after).toEqual(before);
  });

  test('unknown id is 404 TRANSACTION_NOT_FOUND', async () => {
    const { req } = setup();
    const res = await req('PUT', '/api/transactions/999', {
      occurredOn: '2026-03-01',
      title: 'X',
      amountMinor: 100,
    });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('TRANSACTION_NOT_FOUND');
  });

  test('rejects an unauthenticated request with 401 UNAUTHENTICATED', async () => {
    const { db, req } = setup();
    const id = addTx(db);
    const res = await req(
      'PUT',
      `/api/transactions/${id}`,
      { occurredOn: '2026-03-01', title: 'X', amountMinor: 1 },
      { authenticated: false }
    );
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
  });
});

describe('DELETE /api/transactions/:id', () => {
  test('deletes the row and its tags while keeping the tag and batch counts', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const batchId = Number(
      db
        .query(
          `INSERT INTO import_batches (filename, byte_size, raw_content, status, imported_count, created_at)
           VALUES ('x.csv', 10, 'x', 'committed', 5, ?)`
        )
        .run(now()).lastInsertRowid
    );
    const id = addTx(db);
    db.query('UPDATE transactions SET import_batch_id = ? WHERE id = ?').run(batchId, id);
    assign(db, id, tag, 'manual');

    const res = await req('DELETE', `/api/transactions/${id}`);
    expect(res.status).toBe(204);

    expect(db.query('SELECT COUNT(*) AS c FROM transactions WHERE id = ?').get(id).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE transaction_id = ?').get(id).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM tags WHERE id = ?').get(tag).c).toBe(1);
    expect(db.query('SELECT imported_count FROM import_batches WHERE id = ?').get(batchId).imported_count).toBe(5);
  });

  test('deleting a missing transaction is 404 and requires auth', async () => {
    const { db, req } = setup();
    const missing = await req('DELETE', '/api/transactions/999');
    expect(missing.status).toBe(404);
    expect((await body(missing)).error.code).toBe('TRANSACTION_NOT_FOUND');

    const id = addTx(db);
    const unauth = await req('DELETE', `/api/transactions/${id}`, undefined, { authenticated: false });
    expect(unauth.status).toBe(401);
    expect((await body(unauth)).error.code).toBe('UNAUTHENTICATED');
  });
});

describe('POST /api/transactions/bulk-delete', () => {
  test('deletes the given ids and returns the summary', async () => {
    const { db, req } = setup();
    const a = addTx(db);
    const b = addTx(db);

    const res = await req('POST', '/api/transactions/bulk-delete', { ids: [a, b] });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data).toEqual({ deleted: 2, deletedIds: [a, b], missingIds: [] });
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(0);
  });

  test('reports unknown ids as missing without error', async () => {
    const { db, req } = setup();
    const a = addTx(db);
    const res = await req('POST', '/api/transactions/bulk-delete', { ids: [a, 999] });
    const { data } = await body(res);
    expect(data).toEqual({ deleted: 1, deletedIds: [a], missingIds: [999] });
  });

  test('rejects invalid ids payloads with INVALID_IDS', async () => {
    const { req } = setup();
    for (const ids of [[], 'x', new Array(501).fill(1), [0], [1.5]]) {
      const res = await req('POST', '/api/transactions/bulk-delete', { ids });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_IDS');
    }
  });

  test('requires auth', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/transactions/bulk-delete', { ids: [1] }, { authenticated: false });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
  });
});

describe('report reflection', () => {
  test('editing the month moves the totals between months', async () => {
    const { db, req } = setup();
    const moved = addTx(db, { occurredOn: '2026-03-10', amountMinor: -1000 });
    addTx(db, { occurredOn: '2026-03-11', amountMinor: -500 });

    const marchBefore = (await body(await req('GET', '/api/reports/monthly?year=2026&month=3'))).data.totals;
    expect(marchBefore.expenseMinor).toBe(1500);

    await req('PUT', `/api/transactions/${moved}`, {
      occurredOn: '2026-04-05',
      title: 'REWE Einkauf',
      amountMinor: -1000,
    });

    const marchAfter = (await body(await req('GET', '/api/reports/monthly?year=2026&month=3'))).data.totals;
    const aprilAfter = (await body(await req('GET', '/api/reports/monthly?year=2026&month=4'))).data.totals;
    expect(marchAfter.expenseMinor).toBe(500);
    expect(aprilAfter.expenseMinor).toBe(1000);
  });

  test('deleting a transaction reduces the yearly totals', async () => {
    const { db, req } = setup();
    const first = addTx(db, { occurredOn: '2026-03-01', amountMinor: -1000 });
    addTx(db, { occurredOn: '2026-03-02', amountMinor: -2000 });

    const before = (await body(await req('GET', '/api/reports/yearly?year=2026'))).data.totals;
    expect(before.expenseMinor).toBe(3000);
    expect(before.transactionCount).toBe(2);

    await req('DELETE', `/api/transactions/${first}`);

    const after = (await body(await req('GET', '/api/reports/yearly?year=2026'))).data.totals;
    expect(after.expenseMinor).toBe(2000);
    expect(after.transactionCount).toBe(1);
  });
});
