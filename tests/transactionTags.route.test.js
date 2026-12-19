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
function addTransaction(db, title, occurredOn = '2026-03-01') {
  seq++;
  return Number(
    db
      .query(
        `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
         VALUES (?, ?, -1000, 'EUR', ?, 'csv', ?)`
      )
      .run(occurredOn, title, `fp-${seq}`, now()).lastInsertRowid
  );
}

function tagRows(db, transactionId) {
  return db
    .query('SELECT tag_id, source FROM transaction_tags WHERE transaction_id = ? ORDER BY tag_id')
    .all(transactionId);
}

describe('manual tagging', () => {
  test('sets the manual tag set', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'a');
    const b = addTag(db, 'b');
    const tx = addTransaction(db, 'REWE');

    const res = await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: [a, b] });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.transactionId).toBe(tx);
    expect(data.tags.map((t) => t.source)).toEqual(['manual', 'manual']);
    expect(tagRows(db, tx)).toEqual([
      { tag_id: a, source: 'manual' },
      { tag_id: b, source: 'manual' },
    ]);
  });

  test('is idempotent', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'a');
    const b = addTag(db, 'b');
    const tx = addTransaction(db, 'REWE');

    await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: [a, b] });
    const first = JSON.stringify(tagRows(db, tx));
    await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: [a, b] });
    expect(JSON.stringify(tagRows(db, tx))).toBe(first);
  });

  test('replaces the manual set, removing tags no longer listed', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'a');
    const b = addTag(db, 'b');
    const tx = addTransaction(db, 'REWE');

    await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: [a, b] });
    await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: [a] });
    expect(tagRows(db, tx)).toEqual([{ tag_id: a, source: 'manual' }]);
  });

  test('leaves rule-sourced rows untouched', async () => {
    const { db, req } = setup();
    const ruleTag = addTag(db, 'rule-tag');
    const manualTag = addTag(db, 'manual-tag');
    const tx = addTransaction(db, 'REWE');
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'rule', ?)").run(
      tx,
      ruleTag,
      now()
    );

    await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: [manualTag] });
    expect(tagRows(db, tx)).toEqual([
      { tag_id: ruleTag, source: 'rule' },
      { tag_id: manualTag, source: 'manual' },
    ]);
  });

  test('does not duplicate a tag already present as rule', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'rule-tag');
    const tx = addTransaction(db, 'REWE');
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'rule', ?)").run(
      tx,
      tag,
      now()
    );

    const res = await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: [tag] });
    const { data } = await body(res);
    expect(data.tags).toHaveLength(1);
    expect(data.tags[0].source).toBe('rule');
    expect(tagRows(db, tx)).toEqual([{ tag_id: tag, source: 'rule' }]);
  });

  test('404 for a nonexistent tag', async () => {
    const { db, req } = setup();
    const tx = addTransaction(db, 'REWE');
    const res = await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: [999] });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('TAG_NOT_FOUND');
  });

  test('422 when tagIds is not an array', async () => {
    const { db, req } = setup();
    const tx = addTransaction(db, 'REWE');
    const res = await req('PUT', `/api/transactions/${tx}/tags`, { tagIds: 'nope' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_TAG_IDS');
  });

  test('404 for a nonexistent transaction', async () => {
    const { db, req } = setup();
    addTag(db, 'a');
    const res = await req('PUT', '/api/transactions/999/tags', { tagIds: [] });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('TRANSACTION_NOT_FOUND');
  });
});

describe('transaction list filters', () => {
  test('returns the paged envelope ordered by date then id descending', async () => {
    const { db, req } = setup();
    addTransaction(db, 'older', '2026-01-05');
    const a = addTransaction(db, 'newer-a', '2026-03-01');
    const b = addTransaction(db, 'newer-b', '2026-03-01');

    const res = await req('GET', '/api/transactions');
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.limit).toBe(50);
    expect(data.offset).toBe(0);
    expect(data.total).toBe(3);
    expect(data.items.map((t) => t.title)).toEqual(['newer-b', 'newer-a', 'older']);
    expect([data.items[0].id, data.items[1].id]).toEqual([b, a]);
  });

  test('filters by year and month', async () => {
    const { db, req } = setup();
    addTransaction(db, 'jan', '2026-01-05');
    addTransaction(db, 'mar', '2026-03-01');
    addTransaction(db, 'old', '2025-03-01');

    const byYear = await req('GET', '/api/transactions?year=2026');
    expect((await body(byYear)).data.total).toBe(2);
    const byMonth = await req('GET', '/api/transactions?year=2026&month=3');
    expect((await body(byMonth)).data.items.map((t) => t.title)).toEqual(['mar']);
  });

  test('rejects an invalid year or a month without a year', async () => {
    const { req } = setup();
    const badYear = await req('GET', '/api/transactions?year=20x6');
    expect(badYear.status).toBe(422);
    expect((await body(badYear)).error.code).toBe('INVALID_YEAR');
    const noYear = await req('GET', '/api/transactions?month=3');
    expect(noYear.status).toBe(422);
    expect((await body(noYear)).error.code).toBe('INVALID_MONTH');
  });

  test('filters by tag ids with OR semantics', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'a');
    const b = addTag(db, 'b');
    const txA = addTransaction(db, 'has-a');
    const txB = addTransaction(db, 'has-b');
    addTransaction(db, 'has-none');
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'manual', ?)").run(
      txA,
      a,
      now()
    );
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'manual', ?)").run(
      txB,
      b,
      now()
    );

    const res = await req('GET', `/api/transactions?tagIds=${a},${b}`);
    const { data } = await body(res);
    expect(data.total).toBe(2);
  });

  test('filters untagged', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'a');
    const tagged = addTransaction(db, 'tagged');
    addTransaction(db, 'untagged');
    db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'manual', ?)").run(
      tagged,
      tag,
      now()
    );

    const res = await req('GET', '/api/transactions?untagged=true');
    expect((await body(res)).data.items.map((t) => t.title)).toEqual(['untagged']);
  });

  test('filters by a case-insensitive title substring', async () => {
    const { db, req } = setup();
    addTransaction(db, 'REWE Einkauf');
    addTransaction(db, 'Cafe Central');
    const res = await req('GET', '/api/transactions?q=rewe');
    expect((await body(res)).data.items.map((t) => t.title)).toEqual(['REWE Einkauf']);
  });

  test('rejects an invalid tag filter and pagination', async () => {
    const { req } = setup();
    const badTag = await req('GET', '/api/transactions?tagIds=x');
    expect((await body(badTag)).error.code).toBe('INVALID_TAG_FILTER');
    const badLimit = await req('GET', '/api/transactions?limit=201');
    expect((await body(badLimit)).error.code).toBe('INVALID_PAGINATION');
    const badOffset = await req('GET', '/api/transactions?offset=-1');
    expect((await body(badOffset)).error.code).toBe('INVALID_PAGINATION');
  });
});
