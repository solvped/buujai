import { ApiError } from '../lib/errors.js';
import { ok, created, noContent, readJson } from '../lib/http.js';
import { parse } from '../services/csv.js';
import {
  MAX_UPLOAD_BYTES,
  PREVIEW_PAGE_SIZE,
  PREVIEW_PAGE_SIZE_MAX,
  DATE_FORMATS,
  DEFAULT_SIGN_VALUES,
  CURRENCY,
  detectStructure,
  resolveColumnCount,
  buildRows,
  loadEnabledRules,
  loadTagNames,
  loadFingerprints,
} from '../services/import.js';

const ALLOWED_DELIMITERS = [',', ';', '\t', '|'];
const ALLOWED_OPTION_KEYS = new Set([
  'delimiter',
  'headerRow',
  'mapping',
  'dateFormat',
  'decimalFormat',
  'amountSign',
  'signValues',
  'duplicates',
  'applyTagRules',
]);

/**
 * Reduce a client-supplied filename to a safe basename of at most 255 chars.
 * @param {unknown} name
 * @returns {string}
 */
function sanitizeFilename(name) {
  const base = String(name ?? '')
    .replace(/^.*[\\/]/, '')
    .trim();
  return (base || 'upload.csv').slice(0, 255);
}

/**
 * Validate the *shape* of the shared options object (unknown keys, enum values,
 * primitive types). Mapping range is validated separately, once the column
 * count is known.
 * @param {unknown} raw
 * @returns {void}
 */
function validateOptionsShape(raw) {
  if (raw === undefined || raw === null) return;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApiError('INVALID_OPTION', 'options must be an object', 422);
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_OPTION_KEYS.has(key)) {
      throw new ApiError('UNKNOWN_OPTION', `Unknown option: ${key}`, 422);
    }
  }
  if (raw.delimiter !== undefined && !ALLOWED_DELIMITERS.includes(raw.delimiter)) {
    throw new ApiError('INVALID_OPTION', 'delimiter must be one of , ; \\t |', 422);
  }
  if (raw.dateFormat !== undefined && !DATE_FORMATS.includes(raw.dateFormat)) {
    throw new ApiError('INVALID_OPTION', `dateFormat must be one of ${DATE_FORMATS.join(', ')}`, 422);
  }
  if (raw.decimalFormat !== undefined && !['auto', 'dot', 'comma'].includes(raw.decimalFormat)) {
    throw new ApiError('INVALID_OPTION', 'decimalFormat must be auto, dot or comma', 422);
  }
  if (raw.amountSign !== undefined && !['as-is', 'invert'].includes(raw.amountSign)) {
    throw new ApiError('INVALID_OPTION', 'amountSign must be as-is or invert', 422);
  }
  if (raw.duplicates !== undefined && !['skip', 'import'].includes(raw.duplicates)) {
    throw new ApiError('INVALID_OPTION', 'duplicates must be skip or import', 422);
  }
  if (raw.applyTagRules !== undefined && typeof raw.applyTagRules !== 'boolean') {
    throw new ApiError('INVALID_OPTION', 'applyTagRules must be a boolean', 422);
  }
  if (raw.signValues !== undefined) {
    if (raw.signValues === null || typeof raw.signValues !== 'object' || Array.isArray(raw.signValues)) {
      throw new ApiError('INVALID_OPTION', 'signValues must be an object', 422);
    }
    for (const key of ['debit', 'credit']) {
      if (raw.signValues[key] !== undefined && !Array.isArray(raw.signValues[key])) {
        throw new ApiError('INVALID_OPTION', `signValues.${key} must be an array`, 422);
      }
    }
  }
  if (raw.mapping !== undefined && (raw.mapping === null || typeof raw.mapping !== 'object' || Array.isArray(raw.mapping))) {
    throw new ApiError('INVALID_OPTION', 'mapping must be an object', 422);
  }
}

/**
 * Validate `headerRow`: `null`/absent, or an integer in `[1, recordTotal]`.
 * Any record may be chosen.
 * @param {unknown} headerRow
 * @param {number} recordTotal
 * @returns {void}
 */
function validateHeaderRow(headerRow, recordTotal) {
  if (headerRow === undefined || headerRow === null) return;
  if (!Number.isInteger(headerRow) || headerRow < 1 || headerRow > recordTotal) {
    throw new ApiError('INVALID_HEADER_ROW', `headerRow must be an integer in [1, ${recordTotal}] or null`, 422);
  }
}

/**
 * Validate required mapping fields and column-index ranges.
 * @param {object|undefined} mapping
 * @param {{requireMapping?: boolean, columnCount?: number}} opts
 * @returns {void}
 */
function validateMapping(mapping, { requireMapping = false, columnCount = Infinity } = {}) {
  if (requireMapping) {
    if (!mapping || typeof mapping !== 'object') {
      throw new ApiError('MISSING_REQUIRED_MAPPING', 'options.mapping with date, title and amount is required', 422);
    }
    for (const field of ['date', 'title', 'amount']) {
      if (mapping[field] === undefined || mapping[field] === null) {
        throw new ApiError('MISSING_REQUIRED_MAPPING', `mapping.${field} is required`, 422);
      }
    }
  }
  if (!mapping || typeof mapping !== 'object') return;

  for (const field of ['date', 'title', 'amount', 'sign']) {
    const idx = mapping[field];
    if (idx === undefined || idx === null) continue;
    if (!Number.isInteger(idx) || idx < 0 || idx >= columnCount) {
      throw new ApiError('INVALID_OPTION', `mapping.${field} is out of range`, 422);
    }
  }
  const required = ['date', 'title', 'amount'].filter((f) => mapping[f] !== undefined && mapping[f] !== null);
  const distinct = new Set(required.map((f) => mapping[f]));
  if (distinct.size !== required.length) {
    throw new ApiError('DUPLICATE_MAPPING', 'date, title and amount must map to different columns', 422);
  }
}

/**
 * Fill option defaults from the detected structure.
 * @param {object} raw
 * @param {object} structure
 * @returns {object}
 */
function resolveOptions(raw, structure) {
  const source = raw || {};
  const mapping = source.mapping || structure.suggestedMapping || {};
  return {
    delimiter: source.delimiter || structure.delimiter,
    headerRow: source.headerRow !== undefined ? source.headerRow : structure.suggestedHeaderRow,
    mapping: {
      date: mapping.date ?? null,
      title: mapping.title ?? null,
      amount: mapping.amount ?? null,
      sign: mapping.sign ?? null,
    },
    dateFormat: source.dateFormat || structure.detectedDateFormat || 'auto',
    decimalFormat: source.decimalFormat || structure.detectedDecimalFormat || 'auto',
    amountSign: source.amountSign || 'as-is',
    signValues: source.signValues || DEFAULT_SIGN_VALUES,
    duplicates: source.duplicates || 'skip',
    applyTagRules: source.applyTagRules !== undefined ? source.applyTagRules : true,
  };
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {unknown} id
 * @returns {object}
 */
function loadBatch(db, id) {
  const batchId = Number(id);
  if (!Number.isInteger(batchId) || batchId < 1) {
    throw new ApiError('IMPORT_NOT_FOUND', `Import ${id} not found`, 404);
  }
  const row = db.query('SELECT * FROM import_batches WHERE id = ?').get(batchId);
  if (!row) throw new ApiError('IMPORT_NOT_FOUND', `Import ${id} not found`, 404);
  return row;
}

/**
 * Read the CSV `content` supplied per request and enforce the upload limit.
 * Content is parsed in memory and never persisted.
 * @param {object} body
 * @returns {string}
 * @throws {ApiError} `INVALID_CONTENT`, `UPLOAD_TOO_LARGE`
 */
function requireContent(body) {
  if (!body || typeof body.content !== 'string') {
    throw new ApiError('INVALID_CONTENT', 'content is required and must be a string', 422);
  }
  const byteSize = Buffer.byteLength(body.content, 'utf8');
  if (byteSize > MAX_UPLOAD_BYTES) {
    throw new ApiError('UPLOAD_TOO_LARGE', `Upload exceeds the ${MAX_UPLOAD_BYTES} byte limit`, 413);
  }
  return body.content;
}

/**
 * @param {string[][]} records
 * @returns {number}
 */
function maxColumnCount(records) {
  let max = 0;
  for (const record of records) {
    if (record.length > max) max = record.length;
  }
  return max;
}

/**
 * `POST /api/imports` — stage an uploaded CSV and return its detected structure.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function create(req, { db }) {
  const body = await readJson(req);
  const filename = sanitizeFilename(body.filename);
  const content = typeof body.content === 'string' ? body.content : '';
  const encoding = typeof body.encoding === 'string' && body.encoding ? body.encoding : 'utf-8';

  const byteSize = Buffer.byteLength(content, 'utf8');
  if (byteSize > MAX_UPLOAD_BYTES) {
    throw new ApiError('UPLOAD_TOO_LARGE', `Upload exceeds the ${MAX_UPLOAD_BYTES} byte limit`, 413);
  }

  const structure = detectStructure(content);

  const warnings = [...structure.warnings];
  if (content.includes('\uFFFD')) {
    warnings.push({
      code: 'REPLACEMENT_CHARS',
      message: 'The file contained replacement characters; it may not be valid UTF-8',
      count: null,
    });
  }

  const now = new Date().toISOString();
  const result = db
    .query(
      `INSERT INTO import_batches
         (filename, byte_size, detected_delimiter, detected_encoding, status, row_count, warnings_json, created_at)
       VALUES (?, ?, ?, ?, 'staged', ?, ?, ?)`
    )
    .run(filename, byteSize, structure.delimiter, encoding, structure.recordCount, JSON.stringify(warnings), now);

  return created({
    importId: Number(result.lastInsertRowid),
    filename,
    byteSize,
    encoding,
    ...structure,
    warnings,
  });
}

/**
 * `GET /api/imports/:id` — return stored metadata only. Content is never
 * stored on the server, so structure-derived fields are `null`.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function get(req, { params, db }) {
  const batch = loadBatch(db, params.id);
  return ok({
    importId: batch.id,
    filename: batch.filename,
    byteSize: batch.byte_size,
    encoding: batch.detected_encoding,
    status: batch.status,
    rowCount: batch.row_count,
    importedCount: batch.imported_count,
    duplicateCount: batch.duplicate_count,
    errorCount: batch.error_count,
    delimiter: batch.detected_delimiter,
    createdAt: batch.created_at,
    committedAt: batch.committed_at,
    options: batch.options_json ? JSON.parse(batch.options_json) : null,
    warnings: batch.warnings_json ? JSON.parse(batch.warnings_json) : [],
    delimiterConfidence: null,
    columnCount: null,
    modalColumnCount: null,
    recordTotal: null,
    recordCount: batch.row_count,
    headerCandidates: null,
    suggestedHeaderRow: null,
    suggestedMapping: null,
    detectedDateFormat: null,
    detectedDecimalFormat: null,
  });
}

/**
 * `GET /api/imports` — list staged/committed batches.
 * @param {Request} req
 * @param {{query: URLSearchParams, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function list(req, { query, db }) {
  const status = query.get('status') || null;
  let limit = Number.parseInt(query.get('limit') ?? '20', 10);
  if (!Number.isInteger(limit) || limit < 1) limit = 20;
  limit = Math.min(limit, 100);
  let offset = Number.parseInt(query.get('offset') ?? '0', 10);
  if (!Number.isInteger(offset) || offset < 0) offset = 0;

  const where = status ? 'WHERE status = ?' : '';
  const filter = status ? [status] : [];

  const rows = db
    .query(
      `SELECT id, filename, status, row_count, imported_count, created_at, committed_at
         FROM import_batches ${where}
        ORDER BY id DESC
        LIMIT ? OFFSET ?`
    )
    .all(...filter, limit, offset);
  const total = db.query(`SELECT COUNT(*) AS c FROM import_batches ${where}`).get(...filter).c;

  return ok({
    items: rows.map((r) => ({
      importId: r.id,
      filename: r.filename,
      status: r.status,
      recordCount: r.row_count,
      importedCount: r.imported_count,
      createdAt: r.created_at,
      committedAt: r.committed_at,
    })),
    total,
  });
}

/**
 * `DELETE /api/imports/:id` — discard a staged batch (keeps a history row).
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function discard(req, { params, db }) {
  const batch = loadBatch(db, params.id);
  if (batch.status === 'committed') {
    throw new ApiError('IMPORT_ALREADY_COMMITTED', `Import ${batch.id} is already committed`, 409);
  }
  db.query(`UPDATE import_batches SET status = 'discarded' WHERE id = ?`).run(batch.id);
  return noContent();
}

/**
 * `POST /api/imports/:id/records/:record` — one record's cells by 1-based record
 * number, parsed from the supplied `content`. Lets the wizard label columns for
 * a header row outside the first 10 `headerCandidates`. Content is not stored.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function record(req, { params, db }) {
  const batch = loadBatch(db, params.id);
  if (batch.status === 'discarded') {
    throw new ApiError('IMPORT_DISCARDED', `Import ${batch.id} has been discarded`, 409);
  }
  const body = await readJson(req);
  const content = requireContent(body);
  const delimiter = batch.detected_delimiter || ',';
  const { records } = parse(content, { delimiter });
  const recordTotal = records.length;
  const raw = String(params.record);
  const recordNumber = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(recordNumber) || recordNumber < 1 || recordNumber > recordTotal) {
    throw new ApiError('INVALID_RECORD', `record must be an integer in [1, ${recordTotal}]`, 422);
  }
  const columnCount = maxColumnCount(records);
  const cells = (records[recordNumber - 1] || [])
    .slice(0, columnCount)
    .map((cell) => String(cell).slice(0, 200));
  return ok({ record: recordNumber, cells });
}

/**
 * `POST /api/imports/:id/preview` — parse + validate rows without writing.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function preview(req, { params, db }) {
  const batch = loadBatch(db, params.id);
  if (batch.status === 'committed') {
    throw new ApiError('IMPORT_ALREADY_COMMITTED', `Import ${batch.id} is already committed`, 409);
  }
  if (batch.status === 'discarded') {
    throw new ApiError('IMPORT_DISCARDED', `Import ${batch.id} has been discarded`, 409);
  }
  const body = await readJson(req);
  const content = requireContent(body);
  const structure = detectStructure(content);

  validateOptionsShape(body.options);
  const options = resolveOptions(body.options || {}, structure);
  validateHeaderRow(options.headerRow, structure.recordTotal);
  const columnCount = resolveColumnCount(content, options);
  validateMapping(options.mapping, { requireMapping: true, columnCount });

  let limit = body.limit === undefined ? PREVIEW_PAGE_SIZE : body.limit;
  if (!Number.isInteger(limit) || limit < 1) limit = PREVIEW_PAGE_SIZE;
  limit = Math.min(limit, PREVIEW_PAGE_SIZE_MAX);
  const offset = Number.isInteger(body.offset) && body.offset >= 0 ? body.offset : 0;

  const context = {
    existingFingerprints: loadFingerprints(db),
    rules: loadEnabledRules(db),
    tagNames: loadTagNames(db),
  };
  const { rows, summary, warnings } = buildRows(content, options, context);

  db.query('UPDATE import_batches SET options_json = ?, warnings_json = ? WHERE id = ?').run(
    JSON.stringify(options),
    JSON.stringify(warnings),
    batch.id
  );

  return ok({
    importId: batch.id,
    summary,
    rows: rows.slice(offset, offset + limit),
    rowsTotal: rows.length,
    rowsOffset: offset,
    rowsTruncated: offset + limit < rows.length,
    warnings,
  });
}

/**
 * `POST /api/imports/:id/commit` — insert every valid row atomically and apply
 * tagging rules.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function commit(req, { params, db, user }) {
  const batch = loadBatch(db, params.id);
  if (batch.status === 'committed') {
    throw new ApiError('IMPORT_ALREADY_COMMITTED', `Import ${batch.id} is already committed`, 409);
  }
  if (batch.status === 'discarded') {
    throw new ApiError('IMPORT_DISCARDED', `Import ${batch.id} has been discarded`, 409);
  }
  const body = await readJson(req);
  const content = requireContent(body);
  const structure = detectStructure(content);

  validateOptionsShape(body.options);
  const options = resolveOptions(body.options || {}, structure);
  validateHeaderRow(options.headerRow, structure.recordTotal);
  const columnCount = resolveColumnCount(content, options);
  validateMapping(options.mapping, { requireMapping: true, columnCount });

  const started = Date.now();
  const context = {
    existingFingerprints: loadFingerprints(db),
    rules: loadEnabledRules(db),
    tagNames: loadTagNames(db),
  };
  const { rows, summary, warnings } = buildRows(content, options, context);

  if (summary.valid === 0 && summary.duplicates === 0) {
    throw new ApiError('NO_VALID_ROWS', 'Every record is invalid; nothing to import', 422);
  }

  const importDuplicates = options.duplicates === 'import';
  const insertable = rows.filter((r) => r.status === 'ok' || (importDuplicates && r.status === 'duplicate'));
  const duplicatesSkipped = importDuplicates ? 0 : summary.duplicates;
  const duplicatesImported = importDuplicates ? summary.duplicates : 0;

  const now = new Date().toISOString();
  /** @type {Map<string, number>} */
  const tagCounts = new Map();
  let untagged = 0;

  const run = db.transaction(() => {
    const insertTx = db.query(
      `INSERT INTO transactions
         (occurred_on, title, amount_minor, currency, fingerprint, source, import_batch_id, source_row, user_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'csv', ?, ?, ?, ?)`
    );
    const insertTag = db.query(
      `INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id, source, created_at)
       VALUES (?, ?, 'rule', ?)`
    );

    for (const row of insertable) {
      const res = insertTx.run(
        row.occurredOn,
        row.title,
        row.amountMinor,
        row.currency || CURRENCY,
        row.fingerprint,
        batch.id,
        row.record,
        user ? user.id : null,
        now
      );
      const transactionId = Number(res.lastInsertRowid);
      const ids = row.tagIds || [];
      if (ids.length === 0) untagged++;
      for (const tagId of ids) {
        insertTag.run(transactionId, tagId, now);
        const name = context.tagNames.get(tagId) || String(tagId);
        tagCounts.set(name, (tagCounts.get(name) || 0) + 1);
      }
    }

    db.query(
      `UPDATE import_batches
          SET status = 'committed', imported_count = ?, duplicate_count = ?, error_count = ?,
              options_json = ?, warnings_json = ?, committed_at = ?
        WHERE id = ?`
    ).run(insertable.length, summary.duplicates, summary.errors, JSON.stringify(options), JSON.stringify(warnings), now, batch.id);
  });

  try {
    run();
  } catch (err) {
    try {
      db.query(`UPDATE import_batches SET status = 'failed', options_json = ? WHERE id = ?`).run(
        JSON.stringify(options),
        batch.id
      );
    } catch {
      /* best effort */
    }
    throw new ApiError('IMPORT_FAILED', `Import failed: ${err.message}`, 500);
  }

  const errorRows = rows
    .filter((r) => r.status === 'error')
    .slice(0, 100)
    .map((r) => ({ record: r.record, errors: r.errors }));

  // The year of the newest inserted transaction, so the client can link straight
  // to the matching report (003 §Flow — yearly overview).
  let reportYear = new Date().getFullYear();
  for (const row of insertable) {
    const year = Number(String(row.occurredOn).slice(0, 4));
    if (Number.isInteger(year) && year > reportYear) reportYear = year;
  }

  return ok({
    importId: batch.id,
    imported: insertable.length,
    duplicatesSkipped,
    duplicatesImported,
    errors: summary.errors,
    errorRows,
    tagsApplied: Object.fromEntries(tagCounts),
    untagged,
    durationMs: Date.now() - started,
    reportYear,
  });
}
