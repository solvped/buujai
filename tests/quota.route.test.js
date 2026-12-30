import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { seedAuth } from './helpers/auth.js';

function setup(options = {}) {
  const db = openDatabase(':memory:');
  const fetch = createFetchHandler(db, {
    requestLimits: { enabled: false },
    ...options,
  });
  const req = (method, path, payload, headers) => {
    const h = Object.assign({}, headers || {});
    if (payload !== undefined) h['content-type'] = 'application/json';
    return fetch(
      new Request('http://localhost' + path, {
        method,
        headers: h,
        body: payload === undefined ? undefined : typeof payload === 'string' ? payload : JSON.stringify(payload),
      })
    );
  };
  return { db, req, fetch };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

const b64 = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64');
const rid = (ch) => ch.repeat(32);
const iv = b64(12, 2);

describe('047 quota API', () => {
  test('new account with zero records gets 25000 / 33554432 limits, no-store header and 401 without a session', async () => {
    const { req } = setup();
    let res = await req('GET', '/api/records/quota');
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');

    const { db, req: req2 } = setup();
    const seeded = seedAuth(db);
    res = await req2('GET', '/api/records/quota', undefined, { cookie: seeded.cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await body(res)).data).toEqual({
      used: { records: 0, ciphertextChars: 0 },
      limits: { records: 25000, ciphertextChars: 33554432 },
    });
  });

  test('migrated existing account with backfilled overrides returns 250000 / 268435456', async () => {
    const { db, req } = setup();
    const auth = seedAuth(db, { email: 'existing@example.com' });
    db.query(
      'UPDATE users SET quota_max_records = 250000, quota_max_ciphertext_chars = 268435456 WHERE id = ?'
    ).run(auth.userId);
    const res = await req('GET', '/api/records/quota', undefined, { cookie: auth.cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({
      used: { records: 0, ciphertextChars: 0 },
      limits: { records: 250000, ciphertextChars: 268435456 },
    });
  });

  test('usage is caller-scoped: two accounts only see their own record count and character total', async () => {
    const { db, req } = setup();
    const a = seedAuth(db, { email: 'a@example.com' });
    const b = seedAuth(db, { email: 'b@example.com' });
    await req('PUT', '/api/records/' + rid('a'), { iv, ciphertext: b64(20, 3) }, { cookie: a.cookie });
    await req('PUT', '/api/records/' + rid('b'), { iv, ciphertext: b64(24, 4) }, { cookie: a.cookie });
    await req('PUT', '/api/records/' + rid('c'), { iv, ciphertext: b64(32, 5) }, { cookie: b.cookie });

    let data = (await body(await req('GET', '/api/records/quota', undefined, { cookie: a.cookie }))).data;
    expect(data.used).toEqual({ records: 2, ciphertextChars: 28 + 32 });
    data = (await body(await req('GET', '/api/records/quota', undefined, { cookie: b.cookie }))).data;
    expect(data.used).toEqual({ records: 1, ciphertextChars: 44 });
  });

  test('handler recordQuota caps defaults and overrides; lower account override still wins', async () => {
    const { db, req } = setup({
      recordQuota: { maxRecords: 1000, maxCiphertextChars: 5000 },
    });
    const defaults = seedAuth(db, { email: 'default@example.com' });
    const lower = seedAuth(db, { email: 'lower@example.com' });
    const higher = seedAuth(db, { email: 'higher@example.com' });
    db.query(
      'UPDATE users SET quota_max_records = 500, quota_max_ciphertext_chars = 2000 WHERE id = ?'
    ).run(lower.userId);
    db.query(
      'UPDATE users SET quota_max_records = 5000, quota_max_ciphertext_chars = 99999 WHERE id = ?'
    ).run(higher.userId);

    expect(
      (await body(await req('GET', '/api/records/quota', undefined, { cookie: defaults.cookie }))).data
        .limits
    ).toEqual({ records: 1000, ciphertextChars: 5000 });
    expect(
      (await body(await req('GET', '/api/records/quota', undefined, { cookie: lower.cookie }))).data
        .limits
    ).toEqual({ records: 500, ciphertextChars: 2000 });
    expect(
      (await body(await req('GET', '/api/records/quota', undefined, { cookie: higher.cookie }))).data
        .limits
    ).toEqual({ records: 1000, ciphertextChars: 5000 });
  });

  test('new account defaults reject writes past 25000 records and 32 MiB until a higher override is set', async () => {
    const { db, req } = setup();
    const auth = seedAuth(db, { email: 'defaults@example.com' });
    const now = new Date().toISOString();
    // Seed just under the record default directly to keep the test fast.
    const insert = db.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    );
    db.transaction(() => {
      for (let i = 0; i < 24999; i++) {
        const id = i.toString(16).padStart(32, '0');
        insert.run(auth.userId, id, 'AAAAAAAAAAAAAAAA', 'AAAA', now);
      }
    })();
    const first = await req(
      'PUT',
      '/api/records/' + rid('f'),
      { iv, ciphertext: b64(20, 1) },
      { cookie: auth.cookie }
    );
    expect(first.status).toBe(200);
    const overRecords = await req(
      'PUT',
      '/api/records/' + rid('e'),
      { iv, ciphertext: b64(20, 1) },
      { cookie: auth.cookie }
    );
    expect(overRecords.status).toBe(413);
    expect((await body(overRecords)).error).toEqual({
      code: 'STORAGE_QUOTA_EXCEEDED',
      message: 'Encrypted storage quota exceeded.',
    });

    db.query("UPDATE users SET quota_max_records = 25001 WHERE id = ?").run(auth.userId);
    const allowed = await req(
      'PUT',
      '/api/records/' + rid('e'),
      { iv, ciphertext: b64(20, 1) },
      { cookie: auth.cookie }
    );
    expect(allowed.status).toBe(200);
  });

  test('new account default rejects a write past 32 MiB ciphertext chars until a higher override is set', async () => {
    const { db, req } = setup();
    const auth = seedAuth(db, { email: 'chars@example.com' });
    const now = new Date().toISOString();
    const huge = 'A'.repeat(33554432);
    db.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(auth.userId, rid('1'), 'AAAAAAAAAAAAAAAA', huge, now);
    const blocked = await req(
      'PUT',
      '/api/records/' + rid('2'),
      { iv, ciphertext: b64(20, 1) },
      { cookie: auth.cookie }
    );
    expect(blocked.status).toBe(413);
    expect((await body(blocked)).error.code).toBe('STORAGE_QUOTA_EXCEEDED');

    db.query('UPDATE users SET quota_max_ciphertext_chars = 33554500 WHERE id = ?').run(auth.userId);
    const allowed = await req(
      'PUT',
      '/api/records/' + rid('2'),
      { iv, ciphertext: b64(20, 1) },
      { cookie: auth.cookie }
    );
    expect(allowed.status).toBe(200);
  }, 30000);

  test('lowered record override rejects third put, allows overwrite and atomic delete+put within limit', async () => {
    const { db, req } = setup();
    const auth = seedAuth(db, { email: 'lowered@example.com' });
    db.query(
      'UPDATE users SET quota_max_records = 2 WHERE id = ?'
    ).run(auth.userId);
    const ciphertext = b64(20, 3);
    expect((await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext }, { cookie: auth.cookie })).status).toBe(200);
    expect((await req('PUT', '/api/records/' + rid('2'), { iv, ciphertext }, { cookie: auth.cookie })).status).toBe(200);
    const third = await req('PUT', '/api/records/' + rid('3'), { iv, ciphertext }, { cookie: auth.cookie });
    expect(third.status).toBe(413);
    expect((await body(third)).error.code).toBe('STORAGE_QUOTA_EXCEEDED');

    expect(
      (await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext: b64(21, 4) }, { cookie: auth.cookie }))
        .status
    ).toBe(200);

    const batchPut = await req(
      'POST',
      '/api/records/batch',
      { puts: [{ id: rid('4'), iv, ciphertext }], deletes: [] },
      { cookie: auth.cookie }
    );
    expect(batchPut.status).toBe(413);
    const atomicBefore = JSON.stringify(db.query('SELECT * FROM encrypted_records ORDER BY id').all());
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(2);

    const swap = await req(
      'POST',
      '/api/records/batch',
      { puts: [{ id: rid('4'), iv, ciphertext }], deletes: [rid('2')] },
      { cookie: auth.cookie }
    );
    expect(swap.status).toBe(200);
    expect((await body(swap)).data).toEqual({ put: 1, deleted: 1 });
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(2);
    expect(JSON.stringify(db.query('SELECT * FROM encrypted_records ORDER BY id').all())).not.toBe(atomicBefore);
  });

  test('account already over a lowered limit can delete or shrink, but growing puts/updates still fail atomically', async () => {
    const { db, req } = setup();
    const auth = seedAuth(db, { email: 'over@example.com' });
    const forty = b64(30, 2); // 40 chars
    const twentyFour = b64(18, 3); // 24 chars
    expect((await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext: forty }, { cookie: auth.cookie })).status).toBe(200);
    expect((await req('PUT', '/api/records/' + rid('2'), { iv, ciphertext: forty }, { cookie: auth.cookie })).status).toBe(200);
    // Lower both limits below current usage (2 records, 80 chars).
    db.query(
      'UPDATE users SET quota_max_records = 1, quota_max_ciphertext_chars = 60 WHERE id = ?'
    ).run(auth.userId);

    const quota = (await body(await req('GET', '/api/records/quota', undefined, { cookie: auth.cookie }))).data;
    expect(quota).toEqual({
      used: { records: 2, ciphertextChars: 80 },
      limits: { records: 1, ciphertextChars: 60 },
    });

    const newPut = await req('PUT', '/api/records/' + rid('3'), { iv, ciphertext: twentyFour }, { cookie: auth.cookie });
    expect(newPut.status).toBe(413);
    expect((await body(newPut)).error.code).toBe('STORAGE_QUOTA_EXCEEDED');

    // Growing update while already over both limits fails and changes nothing.
    const grow = await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext: b64(36, 4) }, { cookie: auth.cookie });
    expect(grow.status).toBe(413);
    expect(db.query('SELECT LENGTH(ciphertext) AS len FROM encrypted_records WHERE id = ?').get(rid('1')).len).toBe(40);

    // Shrinking update still over the count limit (and still over chars here) is allowed.
    const shrink = await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext: twentyFour }, { cookie: auth.cookie });
    expect(shrink.status).toBe(200);
    const afterShrink = (await body(await req('GET', '/api/records/quota', undefined, { cookie: auth.cookie }))).data;
    expect(afterShrink.used).toEqual({ records: 2, ciphertextChars: 64 });

    // Delete-only batch is allowed even while still over the count limit.
    const batch = await req('POST', '/api/records/batch', { puts: [], deletes: [rid('2')] }, { cookie: auth.cookie });
    expect(batch.status).toBe(200);
    expect((await body(batch)).data).toEqual({ put: 0, deleted: 1 });
    const afterDelete = (await body(await req('GET', '/api/records/quota', undefined, { cookie: auth.cookie }))).data;
    expect(afterDelete.used).toEqual({ records: 1, ciphertextChars: 24 });
    expect(afterDelete.limits).toEqual({ records: 1, ciphertextChars: 60 });
  });

  test('rejected batch applies neither puts nor deletes', async () => {
    const { db, req } = setup();
    const auth = seedAuth(db, { email: 'atomic@example.com' });
    db.query(
      'UPDATE users SET quota_max_records = 1, quota_max_ciphertext_chars = 100 WHERE id = ?'
    ).run(auth.userId);
    const forty = b64(30, 2);
    expect((await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext: forty }, { cookie: auth.cookie })).status).toBe(200);
    const before = JSON.stringify(db.query('SELECT * FROM encrypted_records ORDER BY id').all());
    const res = await req(
      'POST',
      '/api/records/batch',
      {
        puts: [
          { id: rid('2'), iv, ciphertext: forty },
          { id: rid('3'), iv, ciphertext: forty },
        ],
        deletes: [rid('1')],
      },
      { cookie: auth.cookie }
    );
    expect(res.status).toBe(413);
    expect(JSON.stringify(db.query('SELECT * FROM encrypted_records ORDER BY id').all())).toBe(before);
  });
});
