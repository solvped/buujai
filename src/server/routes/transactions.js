import { ApiError } from '../lib/errors.js';
import { ok, noContent, readJson } from '../lib/http.js';
import { transactionJson, tagsForTransaction } from '../lib/serialize.js';
import {
  updateTransaction,
  deleteTransaction,
  deleteTransactions,
  updateTransactionTitles,
} from '../services/transactions.js';

/**
 * @param {import('bun:sqlite').Database} db
 * @param {number} id
 * @returns {object}
 */
function loadTransaction(db, id) {
  if (!Number.isInteger(id) || id < 1) {
    throw new ApiError('TRANSACTION_NOT_FOUND', `Transaction ${id} not found`, 404);
  }
  const row = db.query('SELECT * FROM transactions WHERE id = ?').get(id);
  if (!row) throw new ApiError('TRANSACTION_NOT_FOUND', `Transaction ${id} not found`, 404);
  return row;
}

/**
 * Parse an optional integer query parameter.
 * @param {URLSearchParams} query
 * @param {string} name
 * @returns {number|null}
 */
function optionalInt(query, name) {
  const raw = query.get(name);
  if (raw === null || raw === '') return null;
  return Number(raw);
}

/**
 * `GET /api/transactions` — paged list with year/month/tag/text filters.
 *
 * The filter parameters are aligned with `003`'s report filters so a report row
 * can link straight to the matching list.
 *
 * @param {Request} req
 * @param {{query: URLSearchParams, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function list(req, { query, db }) {
  const year = optionalInt(query, 'year');
  if (year !== null && (!Number.isInteger(year) || year < 1000 || year > 9999)) {
    throw new ApiError('INVALID_YEAR', 'year must be a four-digit integer', 422);
  }

  const month = optionalInt(query, 'month');
  if (month !== null) {
    if (year === null) throw new ApiError('INVALID_MONTH', 'month requires year', 422);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new ApiError('INVALID_MONTH', 'month must be an integer in 1-12', 422);
    }
  }

  let untagged = false;
  const untaggedRaw = query.get('untagged');
  if (untaggedRaw !== null && untaggedRaw !== '') {
    if (untaggedRaw === 'true' || untaggedRaw === '1') untagged = true;
    else if (untaggedRaw === 'false' || untaggedRaw === '0') untagged = false;
    else throw new ApiError('INVALID_TAG_FILTER', 'untagged must be true or false', 422);
  }

  /** @type {number[]|null} */
  let tagIds = null;
  const tagIdsRaw = query.get('tagIds');
  if (tagIdsRaw !== null && tagIdsRaw !== '') {
    tagIds = [];
    for (const part of tagIdsRaw.split(',')) {
      const id = Number(part.trim());
      if (!Number.isInteger(id) || id < 1) {
        throw new ApiError('INVALID_TAG_FILTER', 'tagIds must be a comma-separated list of tag ids', 422);
      }
      tagIds.push(id);
    }
  }

  const q = query.get('q');

  const limitRaw = query.get('limit');
  let limit = 50;
  if (limitRaw !== null && limitRaw !== '') {
    const n = Number(limitRaw);
    if (!Number.isInteger(n) || n < 1 || n > 200) {
      throw new ApiError('INVALID_PAGINATION', 'limit must be an integer in 1-200', 422);
    }
    limit = n;
  }
  const offsetRaw = query.get('offset');
  let offset = 0;
  if (offsetRaw !== null && offsetRaw !== '') {
    const n = Number(offsetRaw);
    if (!Number.isInteger(n) || n < 0) {
      throw new ApiError('INVALID_PAGINATION', 'offset must be a non-negative integer', 422);
    }
    offset = n;
  }

  const clauses = [];
  /** @type {unknown[]} */
  const params = [];
  if (year !== null) {
    if (month !== null) {
      clauses.push('substr(occurred_on, 1, 7) = ?');
      params.push(`${year}-${String(month).padStart(2, '0')}`);
    } else {
      clauses.push('substr(occurred_on, 1, 4) = ?');
      params.push(String(year));
    }
  }
  if (tagIds && tagIds.length) {
    clauses.push(
      `id IN (SELECT transaction_id FROM transaction_tags WHERE tag_id IN (${tagIds.map(() => '?').join(', ')}))`
    );
    params.push(...tagIds);
  }
  if (untagged) {
    clauses.push('NOT EXISTS (SELECT 1 FROM transaction_tags WHERE transaction_id = transactions.id)');
  }
  if (q !== null && q !== '') {
    clauses.push("LOWER(title) LIKE LOWER(?) ESCAPE '\\'");
    params.push('%' + q.replace(/[\\%_]/g, (ch) => '\\' + ch) + '%');
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .query(`SELECT * FROM transactions ${whereSql} ORDER BY occurred_on DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  const total = db.query(`SELECT COUNT(*) AS c FROM transactions ${whereSql}`).get(...params).c;

  const items = rows.map((row) => transactionJson(row, tagsForTransaction(db, row.id)));
  return ok({ items, total, limit, offset });
}

/**
 * `GET /api/transactions/:id`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function get(req, { params, db }) {
  const row = loadTransaction(db, Number(params.id));
  return ok(transactionJson(row, tagsForTransaction(db, row.id)));
}

/**
 * `PUT /api/transactions/:id` — edit occurredOn/title/amountMinor, recompute
 * fingerprint and re-evaluate rule tags.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function update(req, { params, db }) {
  const id = Number(params.id);
  const body = await readJson(req);
  const row = updateTransaction(db, Number.isInteger(id) ? id : NaN, body);
  return ok(transactionJson(row, tagsForTransaction(db, row.id)));
}

/**
 * `DELETE /api/transactions/:id` — hard delete a single transaction.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function remove(req, { params, db }) {
  const id = Number(params.id);
  deleteTransaction(db, Number.isInteger(id) ? id : NaN);
  return noContent();
}

/**
 * `POST /api/transactions/bulk-delete` — delete every existing id in `ids`.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function bulkDelete(req, { db }) {
  const body = await readJson(req);
  return ok(deleteTransactions(db, body.ids));
}

/**
 * `POST /api/transactions/update-titles` — bulk title-only update used by the
 * client-side PII scrub. Atomic; recomputes fingerprints and rule tags.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function updateTitles(req, { db }) {
  const body = await readJson(req);
  return ok(updateTransactionTitles(db, body ? body.updates : undefined));
}

/**
 * `PUT /api/transactions/:id/tags` — replace the transaction's manual tag set.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function setTags(req, { params, db }) {
  const id = Number(params.id);
  loadTransaction(db, id);

  const body = await readJson(req);
  const tagIds = body.tagIds;
  if (!Array.isArray(tagIds) || tagIds.length > 100 || !tagIds.every((value) => Number.isInteger(value))) {
    throw new ApiError('INVALID_TAG_IDS', 'tagIds must be an array of at most 100 integers', 422);
  }

  const unique = [...new Set(tagIds)];
  for (const tagId of unique) {
    const tag = db.query('SELECT id FROM tags WHERE id = ?').get(tagId);
    if (!tag) throw new ApiError('TAG_NOT_FOUND', `Tag ${tagId} not found`, 404);
  }

  const now = new Date().toISOString();
  db.transaction(() => {
    db.query("DELETE FROM transaction_tags WHERE transaction_id = ? AND source = 'manual'").run(id);
    const insert = db.query(
      "INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'manual', ?)"
    );
    for (const tagId of unique) {
      const existing = db
        .query('SELECT source FROM transaction_tags WHERE transaction_id = ? AND tag_id = ?')
        .get(id, tagId);
      if (existing) continue; // already present (rule-sourced): leave it as-is
      insert.run(id, tagId, now);
    }
  })();

  return ok({ transactionId: id, tags: tagsForTransaction(db, id) });
}
