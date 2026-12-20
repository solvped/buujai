import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { seedAuth } from './helpers/auth.js';

function setup() {
  const db = openDatabase(':memory:');
  const auth = seedAuth(db);
  const fetch = createFetchHandler(db);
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
  return { db, auth, req, fetch };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

const b64 = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64');
const rid = (ch) => ch.repeat(32);
const iv = b64(12, 2);

describe('encrypted records API', () => {
  test('GET /api/records paginates ordered by id ASC with cursor and validates query', async () => {
    const { auth, req } = setup();
    const cookie = auth.cookie;
    for (const ch of ['3', '1', '2']) {
      const res = await req('PUT', '/api/records/' + rid(ch), { iv, ciphertext: b64(20, 3) }, { cookie });
      expect(res.status).toBe(200);
    }
    let res = await req('GET', '/api/records?limit=2', undefined, { cookie });
    expect(res.status).toBe(200);
    let data = (await body(res)).data;
    expect(data.items.map((i) => i.id)).toEqual([rid('1'), rid('2')]);
    expect(data.nextCursor).toBe(rid('2'));
    res = await req('GET', '/api/records?limit=2&cursor=' + rid('2'), undefined, { cookie });
    data = (await body(res)).data;
    expect(data.items.map((i) => i.id)).toEqual([rid('3')]);
    expect(data.nextCursor).toBeNull();

    for (const q of ['limit=0', 'limit=1001', 'limit=abc']) {
      res = await req('GET', '/api/records?' + q, undefined, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_PAGINATION');
    }
    res = await req('GET', '/api/records?cursor=not-an-id', undefined, { cookie });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_CURSOR');
  });

  test('PUT/GET/DELETE record with validation, upsert and idempotent delete', async () => {
    const { db, auth, req } = setup();
    const cookie = auth.cookie;
    const id = rid('a');
    let res = await req('PUT', '/api/records/' + id, { iv, ciphertext: b64(22, 4) }, { cookie });
    expect(res.status).toBe(200);
    let data = (await body(res)).data;
    expect(data.id).toBe(id);
    expect(data.iv).toBe(iv);
    expect(typeof data.updatedAt).toBe('string');
    const firstUpdated = data.updatedAt;

    res = await req('GET', '/api/records/' + id, undefined, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data.id).toBe(id);

    res = await req('PUT', '/api/records/' + id, { iv, ciphertext: b64(30, 5) }, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data.ciphertext).toBe(b64(30, 5));

    for (const badId of ['abc', 'A'.repeat(32), 'a'.repeat(31)]) {
      res = await req('GET', '/api/records/' + badId, undefined, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_RECORD_ID');
    }
    res = await req('GET', '/api/records/' + rid('f'), undefined, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('RECORD_NOT_FOUND');

    const invalidBodies = [
      { iv, ciphertext: b64(20, 3), extra: true },
      { iv },
      { ciphertext: b64(20, 3) },
      { iv: b64(11, 2), ciphertext: b64(20, 3) },
      { iv: 'bad base64', ciphertext: b64(20, 3) },
      { iv, ciphertext: '' },
      { iv, ciphertext: 'not base64!!' },
    ];
    for (const payload of invalidBodies) {
      res = await req('PUT', '/api/records/' + id, payload, { cookie });
      expect([422, 413]).toContain(res.status);
      expect((await body(res)).error.code).toBe('INVALID_RECORD');
    }
    const huge = b64(1_048_576, 1);
    res = await req('PUT', '/api/records/' + id, { iv, ciphertext: huge }, { cookie });
    expect(res.status).toBe(413);
    expect((await body(res)).error.code).toBe('RECORD_TOO_LARGE');

    res = await req('DELETE', '/api/records/' + id, undefined, { cookie });
    expect(res.status).toBe(204);
    res = await req('DELETE', '/api/records/' + id, undefined, { cookie });
    expect(res.status).toBe(204);

    // plaintext keys are rejected
    res = await req(
      'PUT',
      '/api/records/' + rid('b'),
      { iv, ciphertext: b64(20, 3), title: 'Secret Title', kind: 'transaction' },
      { cookie }
    );
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_RECORD');
    expect(JSON.stringify(db.query('SELECT * FROM encrypted_records').all())).not.toContain('Secret Title');

    res = await req('PUT', '/api/records/' + rid('c'), '{bad json', { cookie });
    expect(res.status).toBe(400);
    expect((await body(res)).error.code).toBe('MALFORMED_JSON');
  });

  test('POST /api/records/batch validates atomically, updates counts and enforces limits', async () => {
    const { db, auth, req } = setup();
    const cookie = auth.cookie;
    await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext: b64(20, 3) }, { cookie });
    const puts = [
      { id: rid('2'), iv, ciphertext: b64(21, 3) },
      { id: rid('3'), iv, ciphertext: b64(22, 3) },
    ];
    let res = await req('POST', '/api/records/batch', { puts, deletes: [rid('1')] }, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ put: 2, deleted: 1 });
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(2);

    res = await req('POST', '/api/records/batch', { puts: [], deletes: [] }, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ put: 0, deleted: 0 });

    const before = JSON.stringify(db.query('SELECT * FROM encrypted_records ORDER BY id').all());
    const badBatches = [
      { puts: [{ id: rid('4'), iv, ciphertext: b64(20, 3) }, { id: rid('4'), iv, ciphertext: b64(20, 3) }], deletes: [] },
      { puts: [{ id: rid('4'), iv, ciphertext: b64(20, 3) }], deletes: [rid('4')] },
      { puts: [{ id: rid('4'), iv, ciphertext: b64(20, 3) }, { id: rid('5'), iv: 'bad', ciphertext: b64(20, 3) }], deletes: [] },
      { puts: [{ id: 'bad-id', iv, ciphertext: b64(20, 3) }], deletes: [] },
      { puts: [], deletes: ['bad-id'] },
      { puts: Array.from({ length: 201 }, (_, i) => ({ id: String(i % 16).repeat(32), iv, ciphertext: b64(20, 3) })), deletes: [] },
      { puts: [], deletes: Array.from({ length: 501 }, (_, i) => String(i % 16).repeat(32)) },
      { puts: [], deletes: [], extra: true },
    ];
    for (const payload of badBatches) {
      res = await req('POST', '/api/records/batch', payload, { cookie });
      expect([422, 413]).toContain(res.status);
      expect(['INVALID_BATCH', 'INVALID_RECORD', 'INVALID_RECORD_ID']).toContain((await body(res)).error.code);
    }
    expect(JSON.stringify(db.query('SELECT * FROM encrypted_records ORDER BY id').all())).toBe(before);

    const tooLarge = '{"puts":[],"deletes":[],"x":"' + 'a'.repeat(10_500_000) + '"}';
    res = await req('POST', '/api/records/batch', tooLarge, { cookie });
    expect(res.status).toBe(413);
    expect((await body(res)).error.code).toBe('BATCH_TOO_LARGE');
  });

  test('removed legacy endpoints return 404 authenticated and 401 unauthenticated', async () => {
    const { auth, req } = setup();
    const cookie = auth.cookie;
    const paths = [
      '/api/transactions',
      '/api/tags',
      '/api/tag-rules',
      '/api/reports/years',
      '/api/reports/yearly?year=2026',
      '/api/reports/monthly?year=2026&month=3',
      '/api/imports',
      '/api/redaction-rules',
    ];
    for (const path of paths) {
      let res = await req('GET', path, undefined, { cookie });
      expect(res.status, path).toBe(404);
      expect((await body(res)).error.code).toBe('NOT_FOUND');
      res = await req('GET', path);
      expect(res.status, path).toBe(401);
      expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    }
    for (const call of [
      ['POST', '/api/transactions/bulk-delete', { ids: ['x'] }],
      ['POST', '/api/tag-rules', { tagId: 'x', match: 'contains', pattern: 'a' }],
      ['POST', '/api/imports', { filename: 'a.csv', content: 'a,b' }],
      ['PUT', '/api/redaction-rules', { version: 2 }],
    ]) {
      const res = await req(call[0], call[1], call[2], { cookie });
      expect(res.status, call[1]).toBe(404);
    }
  });

  test('unauthenticated records endpoints return 401', async () => {
    const { req } = setup();
    for (const call of [
      ['GET', '/api/records'],
      ['GET', '/api/records/' + rid('a')],
      ['PUT', '/api/records/' + rid('a'), { iv, ciphertext: b64(20, 3) }],
      ['DELETE', '/api/records/' + rid('a')],
      ['POST', '/api/records/batch', { puts: [], deletes: [] }],
    ]) {
      const res = await req(call[0], call[1], call[2]);
      expect(res.status).toBe(401);
      expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    }
  });
});
