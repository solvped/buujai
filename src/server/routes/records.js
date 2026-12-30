import { ApiError } from '../lib/errors.js';
import { ok, noContent, readJson } from '../lib/http.js';
import {
  MAX_TOTAL_RECORDS,
  MAX_TOTAL_CIPHERTEXT_CHARS,
  getAccountQuota,
  getQuotaSnapshot,
  getQuotaUsage,
} from '../services/quota.js';

export { MAX_TOTAL_RECORDS, MAX_TOTAL_CIPHERTEXT_CHARS };

const RECORD_ID_RE = /^[0-9a-f]{32}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
export const MAX_CIPHERTEXT_CHARS = 1_048_576;
export const MAX_BATCH_PUTS = 200;
export const MAX_BATCH_DELETES = 500;
export const MAX_RECORD_BODY_BYTES = 1_572_864;
export const MAX_BATCH_BODY_BYTES = 10_485_760;

/**
 * Reject a write that exceeds an effective limit when it also increases either
 * total; writes that do not grow usage are allowed so an account over a
 * lowered limit can recover by deleting or shrinking records.
 * @param {{records: number, ciphertextChars: number}} totals
 * @param {{records: number, ciphertextChars: number}} after
 * @param {{records: number, ciphertextChars: number}} limits
 * @throws {ApiError} STORAGE_QUOTA_EXCEEDED
 */
function assertQuota(totals, after, limits) {
  const exceeds = after.records > limits.records || after.ciphertextChars > limits.ciphertextChars;
  const grows = after.records > totals.records || after.ciphertextChars > totals.ciphertextChars;
  if (exceeds && grows) {
    throw new ApiError(
      'STORAGE_QUOTA_EXCEEDED',
      'Encrypted storage quota exceeded.',
      413
    );
  }
}

/**
 * Fetch existing ciphertext character lengths for a set of record ids belonging
 * to one owner.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string[]} ids
 * @returns {Map<string, number>}
 */
function existingCipherLengths(db, userId, ids) {
  /** @type {Map<string, number>} */
  const map = new Map();
  if (!ids.length) return map;
  const unique = Array.from(new Set(ids));
  // SQLite's default variable limit is 999; chunk to stay safe.
  for (let i = 0; i < unique.length; i += 400) {
    const part = unique.slice(i, i + 400);
    const placeholders = part.map(() => '?').join(',');
    const rows = db
      .query(
        `SELECT id, LENGTH(ciphertext) AS len FROM encrypted_records WHERE user_id = ? AND id IN (${placeholders})`
      )
      .all(userId, ...part);
    for (const row of rows) map.set(row.id, Number(row.len) || 0);
  }
  return map;
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isCanonicalBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return false;
  if (!BASE64_RE.test(value)) return false;
  try {
    return Buffer.from(value, 'base64').toString('base64') === value;
  } catch {
    return false;
  }
}

/**
 * @param {unknown} id
 * @throws {ApiError} INVALID_RECORD_ID
 */
function assertRecordId(id) {
  if (typeof id !== 'string' || !RECORD_ID_RE.test(id)) {
    throw new ApiError('INVALID_RECORD_ID', 'Record id must be 32 lowercase hex characters', 422);
  }
}

/**
 * Validate an encrypted record envelope's iv/ciphertext.
 * @param {unknown} iv
 * @param {unknown} ciphertext
 * @throws {ApiError} INVALID_RECORD / RECORD_TOO_LARGE
 */
function assertCipherFields(iv, ciphertext) {
  if (typeof iv !== 'string' || iv.length !== 16 || !isCanonicalBase64(iv)) {
    throw new ApiError('INVALID_RECORD', 'iv must be a base64-encoded 12-byte value', 422);
  }
  if (Buffer.from(iv, 'base64').length !== 12) {
    throw new ApiError('INVALID_RECORD', 'iv must be a base64-encoded 12-byte value', 422);
  }
  if (typeof ciphertext !== 'string' || ciphertext.length === 0) {
    throw new ApiError('INVALID_RECORD', 'ciphertext must be a non-empty base64 string', 422);
  }
  if (ciphertext.length > MAX_CIPHERTEXT_CHARS) {
    throw new ApiError('RECORD_TOO_LARGE', 'ciphertext exceeds the 1 MiB limit', 413);
  }
  if (!isCanonicalBase64(ciphertext)) {
    throw new ApiError('INVALID_RECORD', 'ciphertext must be a canonical base64 string', 422);
  }
}

/**
 * @param {object} row
 * @returns {{id: string, iv: string, ciphertext: string, updatedAt: string}}
 */
function recordJson(row) {
  return { id: row.id, iv: row.iv, ciphertext: row.ciphertext, updatedAt: row.updated_at };
}

/**
 * `GET /api/records?limit=&cursor=`
 * @param {Request} req
 * @param {{query: URLSearchParams, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function list(req, { query, db, user }) {
  let limit = 500;
  const limitRaw = query.get('limit');
  if (limitRaw !== null && limitRaw !== '') {
    const n = Number(limitRaw);
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      throw new ApiError('INVALID_PAGINATION', 'limit must be an integer in 1-1000', 422);
    }
    limit = n;
  }
  const cursor = query.get('cursor');
  if (cursor !== null && cursor !== '') {
    if (!RECORD_ID_RE.test(cursor)) {
      throw new ApiError('INVALID_CURSOR', 'cursor must be a valid record id', 422);
    }
  }
  const rows =
    cursor !== null && cursor !== ''
      ? db
          .query('SELECT * FROM encrypted_records WHERE user_id = ? AND id > ? ORDER BY id ASC LIMIT ?')
          .all(user.id, cursor, limit + 1)
      : db
          .query('SELECT * FROM encrypted_records WHERE user_id = ? ORDER BY id ASC LIMIT ?')
          .all(user.id, limit + 1);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const items = page.map(recordJson);
  const nextCursor = hasMore && items.length ? items[items.length - 1].id : null;
  return ok({ items, nextCursor });
}

/**
 * `GET /api/records/quota`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, recordQuota?: object, user: object}} ctx
 * @returns {Promise<Response>}
 */
export async function quota(req, { db, recordQuota, user }) {
  const snapshot = getQuotaSnapshot(db, user.id, recordQuota);
  return ok({ used: snapshot.used, limits: snapshot.limits });
}

/**
 * `GET /api/records/:id`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function get(req, { params, db, user }) {
  assertRecordId(params.id);
  const row = db
    .query('SELECT * FROM encrypted_records WHERE user_id = ? AND id = ?')
    .get(user.id, params.id);
  if (!row) throw new ApiError('RECORD_NOT_FOUND', `Record ${params.id} not found`, 404);
  return ok(recordJson(row));
}

/**
 * `PUT /api/records/:id`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function put(req, { params, db, recordQuota, user }) {
  assertRecordId(params.id);
  const body = await readJson(req, {
    maxBytes: MAX_RECORD_BODY_BYTES,
    tooLargeCode: 'PAYLOAD_TOO_LARGE',
  });
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_RECORD', 'Record payload must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.includes('iv') || !keys.includes('ciphertext')) {
    throw new ApiError('INVALID_RECORD', 'Record payload must contain exactly iv and ciphertext', 422);
  }
  assertCipherFields(body.iv, body.ciphertext);
  const limits = getAccountQuota(db, user.id, recordQuota).limits;
  const now = new Date().toISOString();
  const row = db.transaction(() => {
    const totals = getQuotaUsage(db, user.id);
    const existing = db
      .query('SELECT LENGTH(ciphertext) AS len FROM encrypted_records WHERE user_id = ? AND id = ?')
      .get(user.id, params.id);
    const after = {
      records: totals.records,
      ciphertextChars: totals.ciphertextChars,
    };
    if (existing) {
      after.ciphertextChars =
        after.ciphertextChars - (Number(existing.len) || 0) + body.ciphertext.length;
    } else {
      after.records += 1;
      after.ciphertextChars += body.ciphertext.length;
    }
    assertQuota(totals, after, limits);
    db.query(
      `INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, id) DO UPDATE SET
         iv = excluded.iv,
         ciphertext = excluded.ciphertext,
         updated_at = excluded.updated_at`
    ).run(user.id, params.id, body.iv, body.ciphertext, now);
    return db
      .query('SELECT * FROM encrypted_records WHERE user_id = ? AND id = ?')
      .get(user.id, params.id);
  })();
  return ok(recordJson(row));
}

/**
 * `DELETE /api/records/:id`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function remove(req, { params, db, user }) {
  assertRecordId(params.id);
  db.query('DELETE FROM encrypted_records WHERE user_id = ? AND id = ?').run(user.id, params.id);
  return noContent();
}

/**
 * Validate a batch put entry.
 * @param {unknown} put
 * @returns {{id: string, iv: string, ciphertext: string}}
 */
function validateBatchPut(put) {
  if (put === null || typeof put !== 'object' || Array.isArray(put)) {
    throw new ApiError('INVALID_RECORD', 'Each put must be an object with id, iv and ciphertext', 422);
  }
  const keys = Object.keys(put);
  if (keys.length !== 3 || !keys.includes('id') || !keys.includes('iv') || !keys.includes('ciphertext')) {
    throw new ApiError('INVALID_RECORD', 'Each put must contain exactly id, iv and ciphertext', 422);
  }
  assertRecordId(put.id);
  assertCipherFields(put.iv, put.ciphertext);
  return { id: put.id, iv: put.iv, ciphertext: put.ciphertext };
}

/**
 * `POST /api/records/batch`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function batch(req, { db, recordQuota, user }) {
  const body = await readJson(req, {
    maxBytes: MAX_BATCH_BODY_BYTES,
    tooLargeCode: 'BATCH_TOO_LARGE',
  });
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_BATCH', 'Batch payload must be a JSON object', 422);
  }
  const bodyKeys = Object.keys(body);
  if (bodyKeys.some((key) => key !== 'puts' && key !== 'deletes')) {
    throw new ApiError('INVALID_BATCH', 'Batch payload may only contain puts and deletes', 422);
  }
  const putsRaw = body.puts === undefined ? [] : body.puts;
  const deletesRaw = body.deletes === undefined ? [] : body.deletes;
  if (!Array.isArray(putsRaw) || !Array.isArray(deletesRaw)) {
    throw new ApiError('INVALID_BATCH', 'puts and deletes must be arrays', 422);
  }
  if (putsRaw.length > MAX_BATCH_PUTS) {
    throw new ApiError('INVALID_BATCH', `puts must contain at most ${MAX_BATCH_PUTS} records`, 422);
  }
  if (deletesRaw.length > MAX_BATCH_DELETES) {
    throw new ApiError('INVALID_BATCH', `deletes must contain at most ${MAX_BATCH_DELETES} ids`, 422);
  }

  const puts = putsRaw.map(validateBatchPut);
  const seen = new Set();
  for (const put of puts) {
    if (seen.has(put.id)) {
      throw new ApiError('INVALID_BATCH', `Duplicate record id ${put.id} in batch`, 422);
    }
    seen.add(put.id);
  }

  /** @type {string[]} */
  const deletes = [];
  for (const id of deletesRaw) {
    assertRecordId(id);
    if (seen.has(id)) {
      throw new ApiError('INVALID_BATCH', `Duplicate record id ${id} in batch`, 422);
    }
    seen.add(id);
    deletes.push(id);
  }

  const limits = getAccountQuota(db, user.id, recordQuota).limits;
  const now = new Date().toISOString();
  let deleted = 0;
  db.transaction(() => {
    const totals = getQuotaUsage(db, user.id);
    const existing = existingCipherLengths(db, user.id, [...deletes, ...puts.map((p) => p.id)]);
    const after = {
      records: totals.records,
      ciphertextChars: totals.ciphertextChars,
    };
    for (const id of deletes) {
      if (existing.has(id)) {
        after.records -= 1;
        after.ciphertextChars -= existing.get(id);
      }
    }
    for (const put of puts) {
      if (existing.has(put.id)) {
        after.ciphertextChars =
          after.ciphertextChars - existing.get(put.id) + put.ciphertext.length;
      } else {
        after.records += 1;
        after.ciphertextChars += put.ciphertext.length;
      }
    }
    assertQuota(totals, after, limits);

    const del = db.query('DELETE FROM encrypted_records WHERE user_id = ? AND id = ?');
    for (const id of deletes) {
      deleted += del.run(user.id, id).changes;
    }
    const upsert = db.query(
      `INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, id) DO UPDATE SET
         iv = excluded.iv,
         ciphertext = excluded.ciphertext,
         updated_at = excluded.updated_at`
    );
    for (const put of puts) upsert.run(user.id, put.id, put.iv, put.ciphertext, now);
  })();

  return ok({ put: puts.length, deleted });
}
