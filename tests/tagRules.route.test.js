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
function addTransaction(db, title) {
  seq++;
  return Number(
    db
      .query(
        `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
         VALUES ('2026-03-01', ?, -1000, 'EUR', ?, 'csv', ?)`
      )
      .run(title, `fp-${seq}`, now()).lastInsertRowid
  );
}

describe('tag rules CRUD', () => {
  test('creates a rule and re-applies', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    addTransaction(db, 'REWE Einkauf');

    const res = await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'REWE' });
    expect(res.status).toBe(201);
    const { data } = await body(res);
    expect(data.rule.tag.id).toBe(tag);
    expect(data.rule.pattern).toBe('REWE');
    expect(data.rule.enabled).toBe(true);
    expect(data.reapply.dryRun).toBe(false);
    expect(data.reapply.transactionsChanged).toBe(1);
  });

  test('defaults priority to max + 100, or 100 when none exist', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const first = await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'a' });
    expect((await body(first)).data.rule.priority).toBe(100);
    const second = await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'b' });
    expect((await body(second)).data.rule.priority).toBe(200);
  });

  test('updating the pattern re-applies and updates transactions', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE Einkauf');
    const created = await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'REWE' });
    const ruleId = (await body(created)).data.rule.id;
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE transaction_id = ?').get(tx).c).toBe(1);

    const res = await req('PUT', `/api/tag-rules/${ruleId}`, { pattern: 'Cafe' });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.reapply.assignmentsRemoved).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE transaction_id = ?').get(tx).c).toBe(0);
  });

  test('changing match from regex to contains clears flags', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const created = await req('POST', '/api/tag-rules', { tagId: tag, match: 'regex', pattern: '^REWE' });
    const rule = (await body(created)).data.rule;
    expect(rule.flags).toBe('i');

    const res = await req('PUT', `/api/tag-rules/${rule.id}`, { match: 'contains' });
    expect((await body(res)).data.rule.flags).toBeNull();
  });

  test('reorders rules into 100, 200, 300', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const a = (await body(await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'a' }))).data.rule.id;
    const b = (await body(await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'b' }))).data.rule.id;
    const c = (await body(await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'c' }))).data.rule.id;

    const res = await req('POST', '/api/tag-rules/reorder', { ids: [c, a, b] });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.items.map((r) => r.id)).toEqual([c, a, b]);
    expect(data.items.map((r) => r.priority)).toEqual([100, 200, 300]);
  });

  test('rejects a reorder with a duplicated id', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const a = (await body(await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'a' }))).data.rule.id;
    const b = (await body(await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'b' }))).data.rule.id;

    const res = await req('POST', '/api/tag-rules/reorder', { ids: [a, a] });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_ORDER');
    expect(db.query('SELECT COUNT(*) AS c FROM tag_rules').get().c).toBe(2);
  });

  test('deletes a rule and removes only its assignments', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE Einkauf');
    const ruleId = (await body(await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'REWE' }))).data
      .rule.id;

    const res = await req('DELETE', `/api/tag-rules/${ruleId}`);
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.deleted).toBe(ruleId);
    expect(data.reapply.assignmentsRemoved).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE transaction_id = ?').get(tx).c).toBe(0);
  });

  test('404 for a nonexistent rule', async () => {
    const { req } = setup();
    expect((await req('GET', '/api/tag-rules/999')).status).toBe(404);
    expect((await req('PUT', '/api/tag-rules/999', { pattern: 'x' })).status).toBe(404);
    expect((await req('DELETE', '/api/tag-rules/999')).status).toBe(404);
  });
});

describe('tag rules listing and simulate', () => {
  test('withCounts reports a numeric matchCount', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    addTransaction(db, 'REWE Einkauf');
    addTransaction(db, 'REWE Markt');
    addTransaction(db, 'Cafe Central');
    await req('POST', '/api/tag-rules', { tagId: tag, match: 'contains', pattern: 'REWE' });

    const res = await req('GET', '/api/tag-rules?withCounts=true');
    const { data } = await body(res);
    expect(typeof data.items[0].matchCount).toBe('number');
    expect(data.items[0].matchCount).toBe(2);
  });

  test('simulate create returns a capped diff and writes nothing', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    for (let i = 0; i < 3; i++) addTransaction(db, `REWE ${i}`);
    const before = db.query('SELECT COUNT(*) AS c FROM transaction_tags').get().c;

    const res = await req('POST', '/api/tag-rules/simulate', {
      change: { op: 'create', rule: { tagId: tag, match: 'contains', pattern: 'REWE' } },
      limit: 1,
    });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.dryRun).toBe(true);
    expect(data.transactionsChanged).toBe(3);
    expect(data.changes).toHaveLength(1);
    expect(data.changesTruncated).toBe(true);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags').get().c).toBe(before);
  });

  test('simulate propagates rule validation errors', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const res = await req('POST', '/api/tag-rules/simulate', {
      change: { op: 'create', rule: { tagId: tag, match: 'regex', pattern: '[' } },
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_REGEX');
  });

  test('simulate delete of a nonexistent rule is 404', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/tag-rules/simulate', { change: { op: 'delete', rule: { id: 999 } } });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('RULE_NOT_FOUND');
  });

  test('rejects an unsupported regex flag on create', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const res = await req('POST', '/api/tag-rules', { tagId: tag, match: 'regex', pattern: 'x', flags: 'gy' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('UNSUPPORTED_FLAG');
  });
});
