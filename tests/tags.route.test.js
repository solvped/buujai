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

function addTag(db, name, color = '#198754') {
  const result = db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(name, color, now());
  return Number(result.lastInsertRowid);
}

let seq = 0;
function addTransaction(db, title) {
  seq++;
  const result = db
    .query(
      `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
       VALUES ('2026-03-01', ?, -1000, 'EUR', ?, 'csv', ?)`
    )
    .run(title, `fp-${seq}`, now());
  return Number(result.lastInsertRowid);
}

function assign(db, transactionId, tagId, source) {
  db.query('INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, ?, ?)').run(
    transactionId,
    tagId,
    source,
    now()
  );
}

function addRule(db, tagId, over = {}) {
  const rule = { match: 'contains', pattern: 'x', flags: null, case_sensitive: 0, priority: 100, enabled: 1, ...over };
  const result = db
    .query(
      `INSERT INTO tag_rules (tag_id, match, pattern, flags, case_sensitive, priority, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(tagId, rule.match, rule.pattern, rule.flags, rule.case_sensitive, rule.priority, rule.enabled, now(), now());
  return Number(result.lastInsertRowid);
}

describe('tags CRUD', () => {
  test('creates a tag', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/tags', { name: 'groceries', color: '#198754' });
    expect(res.status).toBe(201);
    const { data } = await body(res);
    expect(data.name).toBe('groceries');
    expect(data.transactionCount).toBe(0);
    expect(data.ruleCount).toBe(0);
  });

  test('rejects a case-insensitive duplicate', async () => {
    const { req } = setup();
    await req('POST', '/api/tags', { name: 'Groceries' });
    const res = await req('POST', '/api/tags', { name: 'groceries' });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('DUPLICATE_TAG_NAME');
  });

  test('rejects a name over 64 characters', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/tags', { name: 'x'.repeat(65) });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('NAME_TOO_LONG');
  });

  test('rejects an invalid colour', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/tags', { name: 'groceries', color: 'green' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_COLOR');
  });

  test('lists tags ordered by name with counts', async () => {
    const { db, req } = setup();
    addTag(db, 'zebra');
    const groceries = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE');
    assign(db, tx, groceries, 'rule');

    const res = await req('GET', '/api/tags');
    const { data } = await body(res);
    expect(data.items.map((t) => t.name)).toEqual(['groceries', 'zebra']);
    expect(data.items[0].transactionCount).toBe(1);
  });

  test('deletes a tag with no rules', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE');
    assign(db, tx, tag, 'manual');

    const res = await req('DELETE', `/api/tags/${tag}`);
    expect(res.status).toBe(204);
    expect(db.query('SELECT COUNT(*) AS c FROM tags WHERE id = ?').get(tag).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE tag_id = ?').get(tag).c).toBe(0);
  });

  test('refuses to delete a tag in use, listing the rule ids', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const r1 = addRule(db, tag);
    const r2 = addRule(db, tag, { priority: 200 });

    const res = await req('DELETE', `/api/tags/${tag}`);
    expect(res.status).toBe(409);
    const { error } = await body(res);
    expect(error.code).toBe('TAG_IN_USE');
    expect(error.details.ruleIds.sort()).toEqual([r1, r2].sort());
  });

  test('force-deletes a tag, its rules and its assignments', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    addRule(db, tag);
    const tx = addTransaction(db, 'REWE');
    assign(db, tx, tag, 'rule');

    const res = await req('DELETE', `/api/tags/${tag}?force=true`);
    expect(res.status).toBe(204);
    expect(db.query('SELECT COUNT(*) AS c FROM tag_rules WHERE tag_id = ?').get(tag).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE tag_id = ?').get(tag).c).toBe(0);
  });

  test('renaming a tag does not change assignments', async () => {
    const { db, req } = setup();
    const tag = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE');
    assign(db, tx, tag, 'rule');

    const res = await req('PUT', `/api/tags/${tag}`, { name: 'Lebensmittel', color: '#0d6efd' });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.name).toBe('Lebensmittel');
    expect(data.color).toBe('#0d6efd');
    expect(db.query('SELECT tag_id, source FROM transaction_tags WHERE transaction_id = ?').get(tx)).toEqual({
      tag_id: tag,
      source: 'rule',
    });
  });

  test('404 for a nonexistent tag', async () => {
    const { req } = setup();
    expect((await req('GET', '/api/tags/999')).status).toBe(404);
    expect((await req('PUT', '/api/tags/999', { name: 'x' })).status).toBe(404);
    expect((await req('DELETE', '/api/tags/999')).status).toBe(404);
  });
});

describe('tag merging', () => {
  test('moves all assignments to the target and deletes the source', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const b = addTag(db, 'groceries');
    for (let i = 0; i < 41; i++) {
      const tx = addTransaction(db, `tx-${i}`);
      assign(db, tx, a, 'manual');
    }

    const res = await req('POST', `/api/tags/${a}/merge`, { targetId: b, dryRun: false });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.assignmentsMoved).toBe(41);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE tag_id = ?').get(a).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE tag_id = ?').get(b).c).toBe(41);
    expect(db.query('SELECT COUNT(*) AS c FROM tags WHERE id = ?').get(a).c).toBe(0);
  });

  test('collapses a transaction carrying both tags', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const b = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE');
    assign(db, tx, a, 'manual');
    assign(db, tx, b, 'manual');

    const res = await req('POST', `/api/tags/${a}/merge`, { targetId: b, dryRun: false });
    const { data } = await body(res);
    expect(data.assignmentsCollapsed).toBe(1);
    const rows = db.query('SELECT tag_id, source FROM transaction_tags WHERE transaction_id = ?').all(tx);
    expect(rows).toEqual([{ tag_id: b, source: 'manual' }]);
  });

  test('never downgrades a manual assignment to rule', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const b = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE');
    assign(db, tx, a, 'manual');
    assign(db, tx, b, 'rule');

    await req('POST', `/api/tags/${a}/merge`, { targetId: b, dryRun: false });
    expect(db.query('SELECT source FROM transaction_tags WHERE transaction_id = ? AND tag_id = ?').get(tx, b)).toEqual({
      source: 'manual',
    });
  });

  test('keeps a manual target manual when the source is a rule', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const b = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE');
    assign(db, tx, a, 'rule');
    assign(db, tx, b, 'manual');

    await req('POST', `/api/tags/${a}/merge`, { targetId: b, dryRun: false });
    expect(db.query('SELECT source FROM transaction_tags WHERE transaction_id = ? AND tag_id = ?').get(tx, b)).toEqual({
      source: 'manual',
    });
  });

  test('repoints rules and re-applies', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const b = addTag(db, 'groceries');
    addRule(db, a, { pattern: 'REWE' });
    addRule(db, a, { pattern: 'Einkauf', priority: 200 });
    addTransaction(db, 'REWE Einkauf');

    const res = await req('POST', `/api/tags/${a}/merge`, { targetId: b, dryRun: false });
    const { data } = await body(res);
    expect(data.rulesMoved).toBe(2);
    expect(db.query('SELECT COUNT(*) AS c FROM tag_rules WHERE tag_id = ?').get(b).c).toBe(2);
    expect(data.reapply.dryRun).toBe(false);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE tag_id = ?').get(b).c).toBe(1);
  });

  test('drops an exact-duplicate rule', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const b = addTag(db, 'groceries');
    addRule(db, a, { match: 'contains', pattern: 'REWE', flags: null, case_sensitive: 0 });
    addRule(db, b, { match: 'contains', pattern: 'REWE', flags: null, case_sensitive: 0, priority: 50 });

    const res = await req('POST', `/api/tags/${a}/merge`, { targetId: b, dryRun: false });
    const { data } = await body(res);
    expect(data.rulesDropped).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM tag_rules').get().c).toBe(1);
  });

  test('dryRun (the default) writes nothing but reports the counts', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const b = addTag(db, 'groceries');
    const tx = addTransaction(db, 'REWE');
    assign(db, tx, a, 'rule');

    const res = await req('POST', `/api/tags/${a}/merge`, { targetId: b });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.dryRun).toBe(true);
    expect(data.assignmentsMoved).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM tags WHERE id = ?').get(a).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE tag_id = ?').get(b).c).toBe(0);
  });

  test('rejects merging into itself', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const res = await req('POST', `/api/tags/${a}/merge`, { targetId: a, dryRun: false });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('MERGE_SELF');
  });

  test('404 for a nonexistent target', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel');
    const res = await req('POST', `/api/tags/${a}/merge`, { targetId: 999, dryRun: false });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('TAG_NOT_FOUND');
  });

  test('never changes the target name or colour', async () => {
    const { db, req } = setup();
    const a = addTag(db, 'Lebensmittel', '#111111');
    const b = addTag(db, 'groceries', '#222222');
    await req('POST', `/api/tags/${a}/merge`, { targetId: b, dryRun: false });
    expect(db.query('SELECT name, color FROM tags WHERE id = ?').get(b)).toEqual({
      name: 'groceries',
      color: '#222222',
    });
  });
});
