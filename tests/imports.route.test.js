import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { MAX_UPLOAD_BYTES } from '../src/server/services/import.js';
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
    const res = await req('POST', `/api/imports/${id}/preview`, { options: { bogus: 1 } });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('UNKNOWN_OPTION');
  });

  test('rejects a missing required mapping with 422 MISSING_REQUIRED_MAPPING', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/preview`, {
      options: { mapping: { date: 0, title: 1 } },
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('MISSING_REQUIRED_MAPPING');
  });

  test('rejects an out-of-range mapping index with 422 INVALID_OPTION', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/preview`, {
      options: { mapping: { date: 0, title: 1, amount: 9 } },
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_OPTION');
  });

  test('rejects two required fields on the same column with 422 DUPLICATE_MAPPING', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/preview`, {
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
    const res = await req('POST', `/api/imports/${id}/preview`, { options: {} });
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
    const res = await req('POST', `/api/imports/${id}/preview`, { options: {}, limit: 10, offset: 0 });
    const { data } = await body(res);
    expect(data.rows).toHaveLength(10);
    expect(data.rowsTotal).toBe(15);
    expect(data.rowsTruncated).toBe(true);
  });

  test('404 for a nonexistent import', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/imports/9999/preview', { options: {} });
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
    const res = await req('POST', `/api/imports/${id}/commit`, { options: {} });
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
    await req('POST', `/api/imports/${id}/commit`, { options: {} });
    const again = await req('POST', `/api/imports/${id}/commit`, { options: {} });
    expect(again.status).toBe(409);
    expect((await body(again)).error.code).toBe('IMPORT_ALREADY_COMMITTED');
    const preview = await req('POST', `/api/imports/${id}/preview`, { options: {} });
    expect(preview.status).toBe(409);
  });

  test('NO_VALID_ROWS when every record is invalid, inserting nothing', async () => {
    const { db, req } = setup();
    const id = await createImport(req, 'date,title,amount\nbad,bad,bad\n');
    const res = await req('POST', `/api/imports/${id}/commit`, { options: {} });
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

    const res = await req('POST', `/api/imports/${id}/commit`, { options: {} });
    expect(res.status).toBe(500);
    expect((await body(res)).error.code).toBe('IMPORT_FAILED');
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(0);
    expect(db.query('SELECT status FROM import_batches WHERE id = ?').get(id).status).toBe('failed');
  });

  test('duplicates = import inserts the duplicate row', async () => {
    const { db, req } = setup();
    const csv = 'date,title,amount\n2026-03-01,REWE,-42.10\n2026-03-01,rewe,-42.10\n';
    const id = await createImport(req, csv);
    const res = await req('POST', `/api/imports/${id}/commit`, { options: { duplicates: 'import' } });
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
    const res = await req('POST', `/api/imports/${id}/commit`, { options: { applyTagRules: true } });
    const { data } = await body(res);
    expect(data.imported).toBe(10);
    expect(data.tagsApplied).toEqual({ groceries: 3 });
    expect(data.untagged).toBe(7);
    expect(db.query(`SELECT COUNT(*) AS c FROM transaction_tags WHERE source = 'rule'`).get().c).toBe(3);
  });

  test('with no matching rules untagged equals imported and tagsApplied is empty', async () => {
    const { req } = setup();
    const id = await createImport(req);
    const res = await req('POST', `/api/imports/${id}/commit`, { options: {} });
    const { data } = await body(res);
    expect(data.imported).toBe(2);
    expect(data.tagsApplied).toEqual({});
    expect(data.untagged).toBe(2);
  });

  test('404 for a nonexistent import', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/imports/9999/commit', { options: {} });
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/imports/:id', () => {
  test('discards a staged batch, clearing raw content', async () => {
    const { db, req } = setup();
    const id = await createImport(req);
    const res = await req('DELETE', `/api/imports/${id}`);
    expect(res.status).toBe(204);
    const row = db.query('SELECT status, raw_content FROM import_batches WHERE id = ?').get(id);
    expect(row.status).toBe('discarded');
    expect(row.raw_content).toBeNull();
  });

  test('discarding a committed batch is 409', async () => {
    const { req } = setup();
    const id = await createImport(req);
    await req('POST', `/api/imports/${id}/commit`, { options: {} });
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

    const preview = await req('POST', `/api/imports/${id}/preview`, { options: {} });
    expect(preview.status).toBe(409);
    expect((await body(preview)).error.code).toBe('IMPORT_DISCARDED');

    const commit = await req('POST', `/api/imports/${id}/commit`, { options: {} });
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

    const failed = await req('POST', `/api/imports/${id}/commit`, { options: {} });
    expect(failed.status).toBe(500);
    expect(db.query('SELECT status FROM import_batches WHERE id = ?').get(id).status).toBe('failed');

    db.run('DROP TRIGGER boom;');
    const retry = await req('POST', `/api/imports/${id}/commit`, { options: {} });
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
    expect(created.data.suggestedHeaderRow).toBe(1);

    const res = await req('POST', `/api/imports/${id}/preview`, {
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
        options: { headerRow, mapping },
      });
      expect(preview.status).toBe(422);
      expect((await body(preview)).error.code).toBe('INVALID_HEADER_ROW');

      const commit = await req('POST', `/api/imports/${id}/commit`, {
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
      options: {
        headerRow: 1,
        mapping: { date: 0, title: 1, amount: 2, sign: 5 },
        dateFormat: 'YYYY-MM-DD',
        decimalFormat: 'dot',
      },
    });
    expect(inRange.status).toBe(200);

    const outOfRange = await req('POST', `/api/imports/${id}/preview`, {
      options: {
        headerRow: 1,
        mapping: { date: 0, title: 1, amount: 6, sign: null },
      },
    });
    expect(outOfRange.status).toBe(422);
    expect((await body(outOfRange)).error.code).toBe('INVALID_OPTION');
  });

  test('GET /records/:record returns trimmed, truncated cells', async () => {
    const { req } = setup();
    const longCell = 'A'.repeat(250);
    const csv = ['r1c1;r1c2', 'r2c1;r2c2', `${longCell};  padded  `].join('\n');
    const id = await createImport(req, csv);

    const res = await req('GET', `/api/imports/${id}/records/3`);
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.record).toBe(3);
    expect(data.cells).toHaveLength(2);
    expect(data.cells[0]).toHaveLength(200);
    expect(data.cells[1]).toBe('padded');
  });

  test('GET /records rejects an out-of-range record', async () => {
    const { req } = setup();
    const id = await createImport(req, SIMPLE_CSV);
    for (const rec of ['0', '999', 'abc']) {
      const res = await req('GET', `/api/imports/${id}/records/${rec}`);
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_RECORD');
    }
  });

  test('GET /records on a discarded batch is 409 IMPORT_DISCARDED', async () => {
    const { req } = setup();
    const id = await createImport(req, SIMPLE_CSV);
    await req('DELETE', `/api/imports/${id}`);
    const res = await req('GET', `/api/imports/${id}/records/1`);
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('IMPORT_DISCARDED');
  });

  test('GET /records on a nonexistent batch is 404 IMPORT_NOT_FOUND', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/imports/999/records/1');
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('IMPORT_NOT_FOUND');
  });
});
