import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Database } from 'bun:sqlite';
import { openDatabase, runGc, STAGED_BATCH_TTL_DAYS } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { MAX_UPLOAD_BYTES, fingerprint } from '../src/server/services/import.js';
import { seedAuth } from './helpers/auth.js';

/** Build an isolated app (in-memory DB + fetch handler) with an authenticated session. */
function setup() {
  const db = openDatabase(':memory:');
  const auth = seedAuth(db);
  const fetch = createFetchHandler(db);
  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   */
  const req = (method, path, body) => {
    const headers = { cookie: auth.cookie };
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    );
  };
  return { db, req };
}

/** @param {Response} res */
async function body(res) {
  return res.json();
}

const SIMPLE_CSV = 'date,title,amount\n2026-03-01,REWE,-42.10\n2026-03-02,Cafe,-3.50\n';

async function createImport(req, content = SIMPLE_CSV, filename = 'statement.csv') {
  const res = await req('POST', '/api/imports', { filename, content });
  const { data } = await body(res);
  return data.importId;
}

describe('POST /api/imports', () => {
  test('stages a valid CSV and returns its structure', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/imports', { filename: 'statement.csv', content: SIMPLE_CSV });
    expect(res.status).toBe(201);
    const { data } = await body(res);
    expect(data.importId).toBeGreaterThan(0);
    expect(data.filename).toBe('statement.csv');
    expect(data.delimiter).toBe(',');
    expect(data.columnCount).toBe(3);
    expect(data.recordCount).toBe(2);
    expect(Array.isArray(data.headerCandidates)).toBe(true);
    expect(data.suggestedHeaderRow).toBe(1);
    expect(data.suggestedMapping).toEqual({ date: 0, title: 1, amount: 2, sign: null });
  });

  test('rejects an upload over the byte limit with 413', async () => {
    const { req } = setup();
    const big = 'x'.repeat(MAX_UPLOAD_BYTES + 10);
    const res = await req('POST', '/api/imports', { filename: 'big.csv', content: big });
    expect(res.status).toBe(413);
    expect((await body(res)).error.code).toBe('UPLOAD_TOO_LARGE');
  });

  test('rejects empty content with 422 EMPTY_FILE', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/imports', { filename: 'empty.csv', content: '' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('EMPTY_FILE');
  });

  test('returns 404 for an unknown route', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/nope');
    expect(res.status).toBe(404);
  });
});

describe('POST /api/imports/:id/preview', () => {
  test('rejects unknown option keys with 422 UNKNOWN_OPTION', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/preview`, { content: SIMPLE_CSV, options: { bogus: 1 } });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('UNKNOWN_OPTION');
  });

  test('rejects a missing required mapping with 422 MISSING_REQUIRED_MAPPING', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/preview`, {
      content: SIMPLE_CSV,
      options: { mapping: { date: 0, title: 1 } },
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('MISSING_REQUIRED_MAPPING');
  });

  test('rejects an out-of-range mapping index with 422 INVALID_OPTION', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/preview`, {
      content: SIMPLE_CSV,
      options: { mapping: { date: 0, title: 1, amount: 9 } },
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_OPTION');
  });

  test('rejects two required fields on the same column with 422 DUPLICATE_MAPPING', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/preview`, {
      content: SIMPLE_CSV,
      options: { mapping: { date: 0, title: 0, amount: 2 } },
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('DUPLICATE_MAPPING');
  });

  test('summary counts match the returned statuses and rowsTotal the record count', async () => {
    const { req } = setup();
    const csv = [
      'date,title,amount',
      '2026-03-01,REWE,-42.10',
      '2026-03-02,Cafe,-3.50',
      '2026-03-03,Broken,notanumber',
      '2026-03-01,rewe,-42.10',
      '',
    ].join('\n');
    const id = await createImport(req, csv);
    const res = await req('POST', `/api/imports/${id}/preview`, { content: csv, options: {} });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.summary).toEqual({ totalRecords: 4, valid: 2, duplicates: 1, errors: 1 });
    expect(data.rowsTotal).toBe(4);
    expect(data.rows).toHaveLength(4);
    const ok = data.rows.filter((r) => r.status === 'ok').length;
    const dup = data.rows.filter((r) => r.status === 'duplicate').length;
    const err = data.rows.filter((r) => r.status === 'error').length;
    expect(ok).toBe(data.summary.valid);
    expect(dup).toBe(data.summary.duplicates);
    expect(err).toBe(data.summary.errors);
    expect(data.rows[3].status).toBe('duplicate');
    expect(data.rows[3].occurredOn).toBe('2026-03-01');
  });

  test('paginates and sets rowsTruncated', async () => {
    const { req } = setup();
    const rows = ['date,title,amount'];
    for (let i = 1; i <= 15; i++) rows.push(`2026-03-${String(i).padStart(2, '0')},Shop ${i},-${i}.00`);
    const id = await createImport(req, rows.join('\n'));
    const res = await req('POST', `/api/imports/${id}/preview`, { content: rows.join('\n'), options: {}, limit: 10, offset: 0 });
    const { data } = await body(res);
    expect(data.rows).toHaveLength(10);
    expect(data.rowsTotal).toBe(15);
    expect(data.rowsTruncated).toBe(true);
  });

  test('404 for a nonexistent import', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/imports/9999/preview', { content: SIMPLE_CSV, options: {} });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('IMPORT_NOT_FOUND');
  });
});

describe('POST /api/imports/:id/commit', () => {
  test('imports valid rows and marks the batch committed', async () => {
    const { req } = setup();
    const csv = [
      'date,title,amount',
      '2026-03-01,REWE,-42.10',
      '2026-03-02,Cafe,-3.50',
      '2026-03-03,Broken,notanumber',
      '2026-03-01,rewe,-42.10',
      '',
    ].join('\n');
    const id = await createImport(req, csv);
    const res = await req('POST', `/api/imports/${id}/commit`, { content: csv, options: {} });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.imported).toBe(2);
    expect(data.duplicatesSkipped).toBe(1);
    expect(data.duplicatesImported).toBe(0);
    expect(data.errors).toBe(1);
    expect(data.errorRows[0].record).toBe(4);

    const getRes = await req('GET', `/api/imports/${id}`);
    expect((await body(getRes)).data.status).toBe('committed');
  });

  test('committing an already committed batch is 409', async () => {
    const { req } = setup();
    const id = await createImport(req);
    await req('POST', `/api/imports/${id}/commit`, { content: SIMPLE_CSV, options: {} });
    const again = await req('POST', `/api/imports/${id}/commit`, { content: SIMPLE_CSV, options: {} });
    expect(again.status).toBe(409);
    expect((await body(again)).error.code).toBe('IMPORT_ALREADY_COMMITTED');
    const preview = await req('POST', `/api/imports/${id}/preview`, { content: SIMPLE_CSV, options: {} });
    expect(preview.status).toBe(409);
  });

  test('NO_VALID_ROWS when every record is invalid, inserting nothing', async () => {
    const { db, req } = setup();
    const id = await createImport(req, 'date,title,amount\nbad,bad,bad\n');
    const res = await req('POST', `/api/imports/${id}/commit`, { content: 'date,title,amount\nbad,bad,bad\n', options: {} });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('NO_VALID_ROWS');
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(0);
  });

  test('rolls back and marks the batch failed when the insert throws', async () => {
    const { db, req } = setup();
    const csv = 'date,title,amount\n2026-03-01,OK1,-1.00\n2026-03-02,BOOM,-2.00\n2026-03-03,OK2,-3.00\n';
    const id = await createImport(req, csv);
    db.run(
      `CREATE TRIGGER boom BEFORE INSERT ON transactions
       WHEN NEW.title = 'BOOM' BEGIN SELECT RAISE(ABORT, 'boom'); END;`
    );

    const res = await req('POST', `/api/imports/${id}/commit`, { content: csv, options: {} });
    expect(res.status).toBe(500);
    expect((await body(res)).error.code).toBe('IMPORT_FAILED');
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(0);
    expect(db.query('SELECT status FROM import_batches WHERE id = ?').get(id).status).toBe('failed');
  });

  test('duplicates = import inserts the duplicate row', async () => {
    const { db, req } = setup();
    const csv = 'date,title,amount\n2026-03-01,REWE,-42.10\n2026-03-01,rewe,-42.10\n';
    const id = await createImport(req, csv);
    const res = await req('POST', `/api/imports/${id}/commit`, { content: 'date,title,amount\n2026-03-01,REWE,-42.10\n2026-03-01,rewe,-42.10\n', options: { duplicates: 'import' } });
    const { data } = await body(res);
    expect(data.imported).toBe(2);
    expect(data.duplicatesImported).toBe(1);
    expect(data.duplicatesSkipped).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(2);
  });

  test('applies tagging rules additively and reports counts', async () => {
    const { db, req } = setup();
    const now = new Date().toISOString();
    db.query('INSERT INTO tags (name, created_at) VALUES (?, ?)').run('groceries', now);
    db.query(
      `INSERT INTO tag_rules (tag_id, match, pattern, case_sensitive, priority, enabled, created_at, updated_at)
       VALUES (1, 'contains', 'shop', 0, 10, 1, ?, ?)`
    ).run(now, now);

    const rows = ['date,title,amount'];
    for (let i = 1; i <= 10; i++) {
      const title = i <= 3 ? `Shop ${i}` : `Other ${i}`;
      rows.push(`2026-03-${String(i).padStart(2, '0')},${title},-${i}.00`);
    }
    const id = await createImport(req, rows.join('\n'));
    const res = await req('POST', `/api/imports/${id}/commit`, { content: rows.join('\n'), options: { applyTagRules: true } });
    const { data } = await body(res);
    expect(data.imported).toBe(10);
    expect(data.tagsApplied).toEqual({ groceries: 3 });
    expect(data.untagged).toBe(7);
    expect(db.query(`SELECT COUNT(*) AS c FROM transaction_tags WHERE source = 'rule'`).get().c).toBe(3);
  });

  test('with no matching rules untagged equals imported and tagsApplied is empty', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/commit`, { content: SIMPLE_CSV, options: {} });
    const { data } = await body(res);
    expect(data.imported).toBe(2);
    expect(data.tagsApplied).toEqual({});
    expect(data.untagged).toBe(2);
  });

  test('404 for a nonexistent import', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/imports/9999/commit', { content: SIMPLE_CSV, options: {} });
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/imports/:id', () => {
  test('discards a staged batch, clearing raw content', async () => {
    const { db, req } = setup();
    const id = await createImport(req);
    const res = await req('DELETE', `/api/imports/${id}`);
    expect(res.status).toBe(204);
    const row = db.query('SELECT status FROM import_batches WHERE id = ?').get(id);
    expect(row.status).toBe('discarded');
    const columns = db.query('PRAGMA table_info(import_batches)').all().map((c) => c.name);
    expect(columns).not.toContain('raw_content');
  });

  test('discarding a committed batch is 409', async () => {
    const { req } = setup();
    const id = await createImport(req);
    await req('POST', `/api/imports/${id}/commit`, { content: SIMPLE_CSV, options: {} });
    const res = await req('DELETE', `/api/imports/${id}`);
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('IMPORT_ALREADY_COMMITTED');
  });

  test('404 for a nonexistent import', async () => {
    const { req } = setup();
    expect((await req('DELETE', '/api/imports/9999')).status).toBe(404);
    expect((await req('GET', '/api/imports/9999')).status).toBe(404);
  });
});

describe('batch lifecycle', () => {
  test('preview and commit of a discarded batch are 409 IMPORT_DISCARDED', async () => {
    const { req } = setup();
    const id = await createImport(req);
    await req('DELETE', `/api/imports/${id}`);

    const preview = await req('POST', `/api/imports/${id}/preview`, { content: SIMPLE_CSV, options: {} });
    expect(preview.status).toBe(409);
    expect((await body(preview)).error.code).toBe('IMPORT_DISCARDED');

    const commit = await req('POST', `/api/imports/${id}/commit`, { content: SIMPLE_CSV, options: {} });
    expect(commit.status).toBe(409);
    expect((await body(commit)).error.code).toBe('IMPORT_DISCARDED');
  });

  test('GET of a discarded batch returns 200 with status discarded and null structure fields', async () => {
    const { req } = setup();
    const id = await createImport(req);
    await req('DELETE', `/api/imports/${id}`);

    const res = await req('GET', `/api/imports/${id}`);
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.status).toBe('discarded');
    expect(data.headerCandidates).toBeNull();
    expect(data.suggestedHeaderRow).toBeNull();
    expect(data.suggestedMapping).toBeNull();
    expect(data.detectedDateFormat).toBeNull();
    expect(data.detectedDecimalFormat).toBeNull();
    expect(data.columnCount).toBeNull();
    expect(data.modalColumnCount).toBeNull();
    expect(data.recordTotal).toBeNull();
    expect(data.delimiterConfidence).toBeNull();
  });

  test('a failed batch can be retried and committed', async () => {
    const { db, req } = setup();
    const csv = 'date,title,amount\n2026-03-01,OK1,-1.00\n2026-03-02,BOOM,-2.00\n2026-03-03,OK2,-3.00\n';
    const id = await createImport(req, csv);
    db.run(
      `CREATE TRIGGER boom BEFORE INSERT ON transactions
       WHEN NEW.title = 'BOOM' BEGIN SELECT RAISE(ABORT, 'boom'); END;`
    );

    const failed = await req('POST', `/api/imports/${id}/commit`, { content: csv, options: {} });
    expect(failed.status).toBe(500);
    expect(db.query('SELECT status FROM import_batches WHERE id = ?').get(id).status).toBe('failed');

    db.run('DROP TRIGGER boom;');
    const retry = await req('POST', `/api/imports/${id}/commit`, { content: csv, options: {} });
    expect(retry.status).toBe(200);
    const { data } = await body(retry);
    expect(data.imported).toBe(3);
    expect(db.query('SELECT status FROM import_batches WHERE id = ?').get(id).status).toBe('committed');
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(3);
  });
});

describe('GET /api/imports', () => {
  test('lists batches with a total', async () => {
    const { req } = setup();
    await createImport(req);
    await createImport(req, SIMPLE_CSV, 'second.csv');
    const res = await req('GET', '/api/imports?limit=10&offset=0');
    const { data } = await body(res);
    expect(data.total).toBe(2);
    expect(data.items).toHaveLength(2);
    expect(data.items[0].filename).toBe('second.csv');
  });
});

describe('Revision 001.1 — header-row selection & mapping domain', () => {
  const SIX_COL_CSV = [
    'onlyone',
    'x',
    'K1;K2;K3;K4;K5;K6',
    '2026-03-01;REWE;Einkauf;-42,10;100;EUR',
    '2026-03-02;Cafe;Kaffee;-3,50;96;EUR',
  ].join('\n');

  test('POST reports max width, modal width, recordTotal and fallback header row', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/imports', { filename: 'six.csv', content: SIX_COL_CSV });
    expect(res.status).toBe(201);
    const { data } = await body(res);
    expect(data.columnCount).toBe(6);
    expect(data.modalColumnCount).toBe(6);
    expect(data.recordTotal).toBe(5);
    expect(data.suggestedHeaderRow).toBe(3);
    expect(data.recordCount).toBe(data.recordTotal - 1);
  });

  test('previewing with headerRow: 3 parses rows from record 3 six columns', async () => {
    const { req } = setup();
    const csv = [
      'date;title;amount;a;b;c',
      '2026-01-01;OldRow;1.00;x;x;x',
      'c0;c1;c2;c3;c4;c5',
      '2026-03-01;REWE;-42.10;x;x;x',
    ].join('\n');
    const id = await createImport(req, csv);
    const created = await body(await req('GET', `/api/imports/${id}`));
    expect(created.data.suggestedHeaderRow).toBeNull();

    const res = await req('POST', `/api/imports/${id}/preview`, {
      content: csv,
      options: {
        headerRow: 3,
        mapping: { date: 0, title: 1, amount: 2, sign: null },
        dateFormat: 'YYYY-MM-DD',
        decimalFormat: 'dot',
      },
    });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    const rewe = data.rows.find((r) => r.record === 4);
    expect(rewe.title).toBe('REWE');
    expect(rewe.occurredOn).toBe('2026-03-01');
    expect(rewe.amountMinor).toBe(-4210);
    expect(rewe.status).toBe('ok');
    expect(data.rows.some((r) => r.record === 3)).toBe(false);
  });

  test('rejects headerRow 0 or recordTotal + 1 with INVALID_HEADER_ROW', async () => {
    const { req } = setup();
    const id = await createImport(req, SIX_COL_CSV);
    const mapping = { date: 0, title: 1, amount: 2, sign: null };

    for (const headerRow of [0, 6]) {
      const preview = await req('POST', `/api/imports/${id}/preview`, {
        content: SIX_COL_CSV,
        options: { headerRow, mapping },
      });
      expect(preview.status).toBe(422);
      expect((await body(preview)).error.code).toBe('INVALID_HEADER_ROW');

      const commit = await req('POST', `/api/imports/${id}/commit`, {
        content: SIX_COL_CSV,
        options: { headerRow, mapping },
      });
      expect(commit.status).toBe(422);
      expect((await body(commit)).error.code).toBe('INVALID_HEADER_ROW');
    }
  });

  test('mapping index bounds use columnCount, not the header row length', async () => {
    const { req } = setup();
    const csv = [
      'Short',
      '2026-03-01;REWE;-1.00;0;0;EUR',
      '2026-03-02;Cafe;-2.00;0;0;EUR',
    ].join('\n');
    const id = await createImport(req, csv);

    const inRange = await req('POST', `/api/imports/${id}/preview`, {
      content: csv,
      options: {
        headerRow: 1,
        mapping: { date: 0, title: 1, amount: 2, sign: 5 },
        dateFormat: 'YYYY-MM-DD',
        decimalFormat: 'dot',
      },
    });
    expect(inRange.status).toBe(200);

    const outOfRange = await req('POST', `/api/imports/${id}/preview`, {
      content: csv,
      options: {
        headerRow: 1,
        mapping: { date: 0, title: 1, amount: 6, sign: null },
      },
    });
    expect(outOfRange.status).toBe(422);
    expect((await body(outOfRange)).error.code).toBe('INVALID_OPTION');
  });

  test('POST /records/:record returns trimmed, truncated cells from supplied content', async () => {
    const { req } = setup();
    const longCell = 'A'.repeat(250);
    const csv = ['r1c1;r1c2', 'r2c1;r2c2', `${longCell};  padded  `].join('\n');
    const id = await createImport(req, csv);

    const res = await req('POST', `/api/imports/${id}/records/3`, { content: csv });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.record).toBe(3);
    expect(data.cells).toHaveLength(2);
    expect(data.cells[0]).toHaveLength(200);
    expect(data.cells[1]).toBe('padded');
  });

  test('the old GET records route is not registered', async () => {
    const { req } = setup();
    const id = await createImport(req, SIMPLE_CSV);
    const res = await req('GET', `/api/imports/${id}/records/1`);
    expect(res.status).toBe(404);
  });

  test('POST /records rejects an out-of-range record', async () => {
    const { req } = setup();
    const id = await createImport(req, SIMPLE_CSV);
    for (const rec of ['0', '999', 'abc']) {
      const res = await req('POST', `/api/imports/${id}/records/${rec}`, { content: SIMPLE_CSV });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_RECORD');
    }
  });

  test('POST /records validates content and batch state', async () => {
    const { req } = setup();
    const id = await createImport(req, SIMPLE_CSV);
    const missing = await req('POST', `/api/imports/${id}/records/1`, {});
    expect(missing.status).toBe(422);
    expect((await body(missing)).error.code).toBe('INVALID_CONTENT');

    const huge = await req('POST', `/api/imports/${id}/records/1`, {
      content: 'x'.repeat(MAX_UPLOAD_BYTES + 10),
    });
    expect(huge.status).toBe(413);
    expect((await body(huge)).error.code).toBe('UPLOAD_TOO_LARGE');

    await req('DELETE', `/api/imports/${id}`);
    const discarded = await req('POST', `/api/imports/${id}/records/1`, { content: SIMPLE_CSV });
    expect(discarded.status).toBe(409);
    expect((await body(discarded)).error.code).toBe('IMPORT_DISCARDED');

    const missingBatch = await req('POST', '/api/imports/999/records/1', { content: SIMPLE_CSV });
    expect(missingBatch.status).toBe(404);
    expect((await body(missingBatch)).error.code).toBe('IMPORT_NOT_FOUND');
  });
});

describe('009 — no raw-content persistence & content-per-request', () => {
  test('a committed import stores no raw CSV content anywhere in import_batches', async () => {
    const { db, req } = setup();
    const csv = 'date,title,amount\n2026-03-01,Secret Name,-42.10\n';
    const id = await createImport(req, csv);
    const commit = await req('POST', `/api/imports/${id}/commit`, { content: csv, options: {} });
    expect(commit.status).toBe(200);

    const columns = db.query('PRAGMA table_info(import_batches)').all().map((c) => c.name);
    expect(columns).not.toContain('raw_content');
    const row = db.query('SELECT * FROM import_batches WHERE id = ?').get(id);
    expect(JSON.stringify(row)).not.toContain('Secret Name');
    expect(row.status).toBe('committed');
    expect(row.imported_count).toBe(1);
  });

  test('preview without content is 422 INVALID_CONTENT and with content returns the 001 shape', async () => {
    const { req } = setup();
    const id = await createImport(req, SIMPLE_CSV);
    const missing = await req('POST', `/api/imports/${id}/preview`, { options: {} });
    expect(missing.status).toBe(422);
    expect((await body(missing)).error.code).toBe('INVALID_CONTENT');

    const nonString = await req('POST', `/api/imports/${id}/preview`, { content: 42, options: {} });
    expect(nonString.status).toBe(422);
    expect((await body(nonString)).error.code).toBe('INVALID_CONTENT');

    const okRes = await req('POST', `/api/imports/${id}/preview`, { content: SIMPLE_CSV, options: {} });
    expect(okRes.status).toBe(200);
    const { data } = await body(okRes);
    expect(data.summary).toEqual({ totalRecords: 2, valid: 2, duplicates: 0, errors: 0 });
    expect(data.rows).toHaveLength(2);
    expect(data.rowsTotal).toBe(2);
    expect(data.rowsOffset).toBe(0);
    expect(data.rowsTruncated).toBe(false);
    expect(Array.isArray(data.warnings)).toBe(true);
  });

  test('preview and commit reject over-limit content with 413 UPLOAD_TOO_LARGE', async () => {
    const { req } = setup();
    const id = await createImport(req, SIMPLE_CSV);
    const big = 'x'.repeat(MAX_UPLOAD_BYTES + 10);
    const preview = await req('POST', `/api/imports/${id}/preview`, { content: big, options: {} });
    expect(preview.status).toBe(413);
    expect((await body(preview)).error.code).toBe('UPLOAD_TOO_LARGE');
    const commit = await req('POST', `/api/imports/${id}/commit`, { content: big, options: {} });
    expect(commit.status).toBe(413);
    expect((await body(commit)).error.code).toBe('UPLOAD_TOO_LARGE');
  });

  test('commit uses the supplied content and stores the scrubbed title + fingerprint', async () => {
    const { db, req } = setup();
    const scrubbed = 'date,title,amount\n2026-03-01,Payment ***,-42.10\n';
    const id = await createImport(req, SIMPLE_CSV);
    const res = await req('POST', `/api/imports/${id}/commit`, { content: scrubbed, options: {} });
    expect(res.status).toBe(200);
    const row = db.query('SELECT title, fingerprint, occurred_on, amount_minor, currency FROM transactions').get();
    expect(row.title).toBe('Payment ***');
    expect(row.fingerprint).toBe(
      fingerprint({ occurredOn: '2026-03-01', title: 'Payment ***', amountMinor: -4210, currency: 'EUR' })
    );
  });

  test('GET /api/imports/:id returns metadata only with null structure fields', async () => {
    const { req } = setup();
    const id = await createImport(req, SIMPLE_CSV, 'statement-2026.csv');
    const res = await req('GET', `/api/imports/${id}`);
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data).toMatchObject({
      importId: id,
      filename: 'statement-2026.csv',
      status: 'staged',
      rowCount: 2,
      recordCount: 2,
      encoding: 'utf-8',
      delimiter: ',',
      columnCount: null,
      modalColumnCount: null,
      recordTotal: null,
      headerCandidates: null,
      suggestedHeaderRow: null,
      suggestedMapping: null,
      detectedDateFormat: null,
      detectedDecimalFormat: null,
    });
    expect(JSON.stringify(data)).not.toContain('REWE');
  });

  test('a staged batch older than STAGED_BATCH_TTL_DAYS is GC-marked discarded without raw content', () => {
    const { db } = setup();
    const old = new Date(Date.now() - (STAGED_BATCH_TTL_DAYS + 1) * 86_400_000).toISOString();
    const fresh = new Date().toISOString();
    db.query(
      `INSERT INTO import_batches (filename, byte_size, detected_delimiter, status, created_at)
       VALUES ('old.csv', 10, ',', 'staged', ?)`
    ).run(old);
    db.query(
      `INSERT INTO import_batches (filename, byte_size, detected_delimiter, status, created_at)
       VALUES ('new.csv', 10, ',', 'staged', ?)`
    ).run(fresh);
    expect(runGc(db)).toBe(1);
    const rows = db.query('SELECT filename, status FROM import_batches ORDER BY filename').all();
    expect(rows).toEqual([
      { filename: 'new.csv', status: 'staged' },
      { filename: 'old.csv', status: 'discarded' },
    ]);
  });

  test('legacy raw_content migration clears values, discards staged/failed, keeps committed metadata and secure_delete ON', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buujai-legacy-'));
    const file = path.join(dir, 'legacy.sqlite');
    try {
      const legacy = new Database(file, { create: true });
      legacy.run(`
        CREATE TABLE import_batches (
          id                 INTEGER PRIMARY KEY AUTOINCREMENT,
          filename           TEXT    NOT NULL,
          byte_size          INTEGER NOT NULL,
          raw_content        TEXT,
          detected_delimiter TEXT,
          detected_encoding  TEXT    NOT NULL DEFAULT 'utf-8',
          status             TEXT    NOT NULL DEFAULT 'staged',
          row_count          INTEGER,
          imported_count     INTEGER NOT NULL DEFAULT 0,
          duplicate_count    INTEGER NOT NULL DEFAULT 0,
          error_count        INTEGER NOT NULL DEFAULT 0,
          options_json       TEXT,
          warnings_json      TEXT,
          created_at         TEXT    NOT NULL,
          committed_at       TEXT
        );
      `);
      const now = new Date().toISOString();
      legacy
        .query(
          `INSERT INTO import_batches (filename, byte_size, raw_content, status, created_at, committed_at)
           VALUES ('staged.csv', 10, 'date,title\n2026-03-01,Secret Staged', 'staged', ?, NULL)`
        )
        .run(now);
      legacy
        .query(
          `INSERT INTO import_batches (filename, byte_size, raw_content, status, created_at)
           VALUES ('failed.csv', 10, 'date,title\n2026-03-01,Secret Failed', 'failed', ?)`
        )
        .run(now);
      legacy
        .query(
          `INSERT INTO import_batches (filename, byte_size, raw_content, status, imported_count, created_at, committed_at)
           VALUES ('committed.csv', 10, 'date,title\n2026-03-01,Secret Committed', 'committed', 7, ?, ?)`
        )
        .run(now, now);
      legacy.close();

      const db = openDatabase(file);
      expect(db.query('PRAGMA secure_delete').get().secure_delete).toBe(1);
      const columns = db.query('PRAGMA table_info(import_batches)').all().map((c) => c.name);
      expect(columns).not.toContain('raw_content');
      const rows = db.query('SELECT filename, status, imported_count FROM import_batches ORDER BY id').all();
      expect(rows).toEqual([
        { filename: 'staged.csv', status: 'discarded', imported_count: 0 },
        { filename: 'failed.csv', status: 'discarded', imported_count: 0 },
        { filename: 'committed.csv', status: 'committed', imported_count: 7 },
      ]);
      const rawDump = db.query('SELECT * FROM import_batches').all();
      expect(JSON.stringify(rawDump)).not.toContain('Secret');
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
