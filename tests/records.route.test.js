import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import {
  MAX_TOTAL_CIPHERTEXT_CHARS,
  MAX_TOTAL_RECORDS,
} from '../src/server/routes/records.js';
import { seedAuth } from './helpers/auth.js';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const clientLoader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const clientCrypto = clientLoader.load('util/crypto');
const dataTransfer = clientLoader.load('util/data-transfer');

function setup(options = {}) {
  const db = openDatabase(':memory:');
  const auth = seedAuth(db);
  const fetch = createFetchHandler(db, options);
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

  test('a transaction edit with a comment sends only ciphertext and stores no comment plaintext', async () => {
    const { db, auth, req } = setup();
    const cookie = auth.cookie;
    const id = rid('d');
    const comment = 'Sam owes $42; pay back next week';
    const title = 'Split dinner secret title';
    const payload = {
      v: 2,
      kind: 'transaction',
      occurredOn: '2026-03-01',
      title,
      amountMinor: -8400,
      currency: 'CAD',
      comment,
      fingerprint: 'a'.repeat(64),
      source: 'csv',
      importBatchId: null,
      sourceRow: 4,
      tags: [],
      createdAt: '2026-03-01T18:00:00.000Z',
    };
    const key = await globalThis.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    const ivBytes = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const aad = new TextEncoder().encode('buujai-record-v1:' + id);
    const cipher = await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: ivBytes, additionalData: aad },
      key,
      new TextEncoder().encode(JSON.stringify(payload))
    );
    const envelope = {
      iv: Buffer.from(ivBytes).toString('base64'),
      ciphertext: Buffer.from(cipher).toString('base64'),
    };
    const bodyText = JSON.stringify(envelope);
    expect(bodyText).not.toContain(comment);
    expect(bodyText).not.toContain(title);
    const res = await req('PUT', '/api/records/' + id, envelope, { cookie });
    expect(res.status).toBe(200);
    const responseText = JSON.stringify(await body(res));
    expect(responseText).not.toContain(comment);
    expect(responseText).not.toContain(title);
    const stored = db.query('SELECT * FROM encrypted_records WHERE id = ?').get(id);
    const storedText = JSON.stringify(stored);
    expect(storedText).not.toContain(comment);
    expect(storedText).not.toContain(title);
    expect(stored.ciphertext).not.toContain(comment);
    expect(stored.ciphertext).not.toContain(title);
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

  test('043 imported backup batch stores only encrypted envelopes and decrypts to the original records', async () => {
    const { db, auth, req } = setup();
    const cookie = auth.cookie;
    const plaintext = {
      title: 'Secret Title 043',
      comment: 'Secret Comment 043',
      tag: 'SecretTag043',
      rulePattern: 'SecretPattern043',
      redactionPattern: 'SecretRedactionPattern043',
      replacement: '[SecretReplacement043]',
      filename: 'secret-backup-file.json',
    };
    const backup = {
      format: 'buujai-backup',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      tags: [{ id: 'backup-tag-1', name: plaintext.tag, color: '#198754' }],
      tagRules: [
        {
          tagId: 'backup-tag-1',
          match: 'contains',
          pattern: plaintext.rulePattern,
          flags: null,
          caseSensitive: false,
          priority: 100,
          enabled: true,
        },
      ],
      redactionRules: [
        {
          position: 0,
          match: 'contains',
          pattern: plaintext.redactionPattern,
          caseSensitive: false,
          flags: null,
          replacement: plaintext.replacement,
        },
      ],
      transactions: [
        {
          occurredOn: '2026-03-01',
          title: plaintext.title,
          amountMinor: -4210,
          comment: plaintext.comment,
          tags: ['backup-tag-1'],
        },
      ],
    };
    const plan = await dataTransfer.planBackupImport(backup, {
      existingTags: [],
      existingTagRules: [],
      existingRedactionRules: [],
      currency: 'CAD',
      now: '2026-12-29T10:00:00.000Z',
      filename: plaintext.filename,
      byteSize: 123,
      encoding: 'utf-8',
    });
    expect(plan.canImport).toBe(true);
    expect(plan.puts.map((p) => p.kind).sort()).toEqual(
      ['import_batch', 'redaction_rule', 'tag', 'tag_rule', 'transaction'].sort()
    );

    const rawKey = new Uint8Array(32).fill(7);
    const key = await globalThis.crypto.subtle.importKey(
      'raw',
      rawKey,
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt']
    );
    const envelopes = [];
    for (const put of plan.puts) {
      const env = await clientCrypto.encryptRecord(put.id, put.payload, key);
      envelopes.push({ id: put.id, iv: env.iv, ciphertext: env.ciphertext });
    }
    const batchBody = JSON.stringify({ puts: envelopes, deletes: [] });
    for (const value of Object.values(plaintext)) {
      expect(batchBody).not.toContain(value);
    }

    const logged = [];
    const originalLog = console.log;
    const originalError = console.error;
    console.log = (...args) => logged.push(args.map(String).join(' '));
    console.error = (...args) => logged.push(args.map(String).join(' '));
    let res;
    let responseText;
    try {
      res = await req('POST', '/api/records/batch', batchBody, { cookie });
      responseText = JSON.stringify(await body(res));
    } finally {
      console.log = originalLog;
      console.error = originalError;
    }
    expect(res.status).toBe(200);
    expect(JSON.parse(responseText).data).toEqual({ put: plan.puts.length, deleted: 0 });
    expect(responseText).not.toContain(plaintext.title);
    expect(logged.join('\n')).not.toContain(plaintext.title);
    expect(logged.join('\n')).not.toContain(plaintext.filename);

    const rows = db.query('SELECT * FROM encrypted_records ORDER BY id').all();
    expect(rows).toHaveLength(plan.puts.length);
    const dbDump = JSON.stringify(rows);
    for (const value of Object.values(plaintext)) {
      expect(dbDump).not.toContain(value);
    }
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(
        ['ciphertext', 'id', 'iv', 'updated_at', 'user_id'].sort()
      );
      const decrypted = await clientCrypto.decryptRecord(row.id, row, key);
      const original = plan.puts.find((p) => p.id === row.id);
      expect(decrypted).toEqual(original.payload);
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

describe('record storage quota and body limits', () => {
  test('default quota constants', () => {
    expect(MAX_TOTAL_RECORDS).toBe(250000);
    expect(MAX_TOTAL_CIPHERTEXT_CHARS).toBe(268435456);
  });

  test('record count quota rejects a new record, allows overwrite, and batch deletes/puts net counts', async () => {
    const { db, auth, req } = setup({
      recordQuota: { maxRecords: 2, maxCiphertextChars: 100 },
    });
    const cookie = auth.cookie;
    const ciphertext = b64(20, 3);
    expect(
      (await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext }, { cookie })).status
    ).toBe(200);
    expect(
      (await req('PUT', '/api/records/' + rid('2'), { iv, ciphertext }, { cookie })).status
    ).toBe(200);
    const third = await req('PUT', '/api/records/' + rid('3'), { iv, ciphertext }, { cookie });
    expect(third.status).toBe(413);
    expect((await body(third)).error).toEqual({
      code: 'STORAGE_QUOTA_EXCEEDED',
      message: 'Encrypted storage quota exceeded.',
    });
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(2);

    // Overwriting an existing id at the limit succeeds.
    const overwrite = await req(
      'PUT',
      '/api/records/' + rid('1'),
      { iv, ciphertext: b64(21, 4) },
      { cookie }
    );
    expect(overwrite.status).toBe(200);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(2);

    // A batch that deletes one and puts two new records (net +1 over 1) succeeds.
    const { db: db2, auth: auth2, req: req2 } = setup({
      recordQuota: { maxRecords: 2, maxCiphertextChars: 1000 },
    });
    const cookie2 = auth2.cookie;
    await req2('PUT', '/api/records/' + rid('1'), { iv, ciphertext }, { cookie: cookie2 });
    const batch = await req2(
      'POST',
      '/api/records/batch',
      {
        puts: [
          { id: rid('2'), iv, ciphertext },
          { id: rid('3'), iv, ciphertext },
        ],
        deletes: [rid('1')],
      },
      { cookie: cookie2 }
    );
    expect(batch.status).toBe(200);
    expect((await body(batch)).data).toEqual({ put: 2, deleted: 1 });
    expect(db2.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(2);
  });

  test('batch ciphertext quota rejects the whole batch atomically (no puts or deletes)', async () => {
    const { db, auth, req } = setup({
      recordQuota: { maxRecords: 100, maxCiphertextChars: 50 },
    });
    const cookie = auth.cookie;
    const ciphertext = b64(20, 3); // 28 chars
    await req('PUT', '/api/records/' + rid('1'), { iv, ciphertext }, { cookie });
    const before = JSON.stringify(db.query('SELECT * FROM encrypted_records ORDER BY id').all());
    const res = await req(
      'POST',
      '/api/records/batch',
      {
        puts: [
          { id: rid('2'), iv, ciphertext },
          { id: rid('3'), iv, ciphertext },
        ],
        deletes: [rid('1')],
      },
      { cookie }
    );
    expect(res.status).toBe(413);
    expect((await body(res)).error.code).toBe('STORAGE_QUOTA_EXCEEDED');
    expect(JSON.stringify(db.query('SELECT * FROM encrypted_records ORDER BY id').all())).toBe(before);
  });

  test('PUT body over 1.5 MiB is PAYLOAD_TOO_LARGE before validation; 1 MiB ciphertext is RECORD_TOO_LARGE', async () => {
    const { auth, req } = setup();
    const cookie = auth.cookie;
    const oversizedBody =
      '{"iv":"' + iv + '","ciphertext":"' + 'A'.repeat(1_600_000) + '"}';
    let res = await req('PUT', '/api/records/' + rid('a'), oversizedBody, { cookie });
    expect(res.status).toBe(413);
    expect((await body(res)).error.code).toBe('PAYLOAD_TOO_LARGE');

    const hugeCiphertext = b64(1_048_576, 1);
    res = await req('PUT', '/api/records/' + rid('a'), { iv, ciphertext: hugeCiphertext }, { cookie });
    expect(res.status).toBe(413);
    expect((await body(res)).error.code).toBe('RECORD_TOO_LARGE');
  });
});
