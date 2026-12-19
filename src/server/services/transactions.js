import { ApiError } from '../lib/errors.js';
import { fingerprint, parseDate, MAX_TITLE_LENGTH } from './import.js';
import { loadEnabledRules, compileRules } from './tagRules.js';

/**
 * Transaction editing & deletion (005).
 *
 * Reuses `001`'s `fingerprint()` and `002`'s rule engine for the single-
 * transaction rule re-evaluation.
 */

const ALLOWED_EDIT_KEYS = new Set(['occurredOn', 'title', 'amountMinor']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BULK_IDS = 500;

/**
 * Validate a full transaction edit payload.
 * @param {unknown} input
 * @returns {{occurredOn: string, title: string, amountMinor: number}}
 * @throws {ApiError} `UNKNOWN_FIELD`, `INVALID_DATE`, `MISSING_TITLE`, `TITLE_TOO_LONG`, `INVALID_AMOUNT`
 */
export function validateTransactionEdit(input) {
  const source = input === null || typeof input !== 'object' || Array.isArray(input) ? {} : input;

  for (const key of Object.keys(source)) {
    if (!ALLOWED_EDIT_KEYS.has(key)) {
      throw new ApiError('UNKNOWN_FIELD', `Unknown field: ${key}`, 422);
    }
  }

  if (typeof source.occurredOn !== 'string' || !ISO_DATE_RE.test(source.occurredOn)) {
    throw new ApiError('INVALID_DATE', 'occurredOn must be a valid ISO date (YYYY-MM-DD)', 422);
  }
  const parsed = parseDate(source.occurredOn, 'YYYY-MM-DD');
  if (parsed.error || parsed.iso !== source.occurredOn) {
    throw new ApiError('INVALID_DATE', 'occurredOn must be a valid ISO date (YYYY-MM-DD)', 422);
  }

  if (typeof source.title !== 'string') {
    throw new ApiError('MISSING_TITLE', 'title is required', 422);
  }
  const title = source.title.trim();
  if (title.length === 0) {
    throw new ApiError('MISSING_TITLE', 'title is required', 422);
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new ApiError(
      'TITLE_TOO_LONG',
      `title is ${title.length} characters long (max ${MAX_TITLE_LENGTH})`,
      422
    );
  }

  if (!Number.isSafeInteger(source.amountMinor)) {
    throw new ApiError('INVALID_AMOUNT', 'amountMinor must be an integer', 422);
  }

  return { occurredOn: source.occurredOn, title, amountMinor: source.amountMinor };
}

/**
 * Re-evaluate the enabled tag rules for a single transaction's title.
 * - adds rule tags that now match (unless the tag is already held with any
 *   source, so manual tags stay manual),
 * - removes `source='rule'` tags that no longer match,
 * - never touches `source='manual'` rows.
 * @param {import('bun:sqlite').Database} db
 * @param {number} transactionId
 * @param {string} title
 * @param {Array<{rule: object, test: (title: string) => boolean}>} [compiledRules]
 * @returns {void}
 */
export function reevaluateRuleTags(db, transactionId, title, compiledRules) {
  const compiled = compiledRules || compileRules(loadEnabledRules(db)).compiled;

  /** @type {Set<number>} */
  const desired = new Set();
  for (const { rule, test } of compiled) {
    if (test(title)) desired.add(rule.tag_id);
  }

  const existing = db
    .query('SELECT tag_id, source FROM transaction_tags WHERE transaction_id = ?')
    .all(transactionId);
  const presentAny = new Set(existing.map((row) => row.tag_id));
  const now = new Date().toISOString();

  const remove = db.query(
    "DELETE FROM transaction_tags WHERE transaction_id = ? AND tag_id = ? AND source = 'rule'"
  );
  for (const row of existing) {
    if (row.source === 'rule' && !desired.has(row.tag_id)) {
      remove.run(transactionId, row.tag_id);
    }
  }

  const insert = db.query(
    "INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'rule', ?)"
  );
  for (const tagId of desired) {
    if (!presentAny.has(tagId)) insert.run(transactionId, tagId, now);
  }
}

/**
 * Validate + update a transaction and rebuild its fingerprint; re-evaluate its
 * rule-sourced tags in the same DB transaction.
 * @param {import('bun:sqlite').Database} db
 * @param {number} id
 * @param {unknown} input
 * @returns {object} the updated transaction row
 * @throws {ApiError} `TRANSACTION_NOT_FOUND` or a validation error
 */
export function updateTransaction(db, id, input) {
  if (!Number.isInteger(id) || id < 1) {
    throw new ApiError('TRANSACTION_NOT_FOUND', `Transaction ${id} not found`, 404);
  }
  const exists = db.query('SELECT id FROM transactions WHERE id = ?').get(id);
  if (!exists) throw new ApiError('TRANSACTION_NOT_FOUND', `Transaction ${id} not found`, 404);

  const validated = validateTransactionEdit(input);

  return db.transaction(() => {
    const current = db.query('SELECT * FROM transactions WHERE id = ?').get(id);
    if (!current) throw new ApiError('TRANSACTION_NOT_FOUND', `Transaction ${id} not found`, 404);

    const nextFingerprint = fingerprint({
      occurredOn: validated.occurredOn,
      title: validated.title,
      amountMinor: validated.amountMinor,
      currency: current.currency,
    });

    db.query('UPDATE transactions SET occurred_on = ?, title = ?, amount_minor = ?, fingerprint = ? WHERE id = ?').run(
      validated.occurredOn,
      validated.title,
      validated.amountMinor,
      nextFingerprint,
      id
    );

    reevaluateRuleTags(db, id, validated.title);

    return db.query('SELECT * FROM transactions WHERE id = ?').get(id);
  })();
}

/**
 * Hard-delete a single transaction (its `transaction_tags` rows are removed
 * explicitly; the tags themselves are untouched).
 * @param {import('bun:sqlite').Database} db
 * @param {number} id
 * @returns {void}
 * @throws {ApiError} `TRANSACTION_NOT_FOUND`
 */
export function deleteTransaction(db, id) {
  if (!Number.isInteger(id) || id < 1) {
    throw new ApiError('TRANSACTION_NOT_FOUND', `Transaction ${id} not found`, 404);
  }
  return db.transaction(() => {
    const row = db.query('SELECT id FROM transactions WHERE id = ?').get(id);
    if (!row) throw new ApiError('TRANSACTION_NOT_FOUND', `Transaction ${id} not found`, 404);
    db.query('DELETE FROM transaction_tags WHERE transaction_id = ?').run(id);
    db.query('DELETE FROM transactions WHERE id = ?').run(id);
  })();
}

/**
 * Validate a bulk-delete `ids` payload (non-empty array of positive integers,
 * at most 500 entries, de-duplicated preserving order).
 * @param {unknown} ids
 * @returns {number[]}
 * @throws {ApiError} `INVALID_IDS`
 */
export function validateBulkIds(ids) {
  const invalid = () =>
    new ApiError('INVALID_IDS', `ids must be a non-empty array of at most ${MAX_BULK_IDS} positive integers`, 422);
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK_IDS) throw invalid();
  /** @type {number[]} */
  const unique = [];
  const seen = new Set();
  for (const value of ids) {
    if (!Number.isInteger(value) || value < 1) throw invalid();
    if (!seen.has(value)) {
      seen.add(value);
      unique.push(value);
    }
  }
  return unique;
}

/**
 * Delete every existing transaction in `ids`, ignoring unknown ids.
 * @param {import('bun:sqlite').Database} db
 * @param {unknown} ids
 * @returns {{deleted: number, deletedIds: number[], missingIds: number[]}}
 * @throws {ApiError} `INVALID_IDS`
 */
export function deleteTransactions(db, ids) {
  const unique = validateBulkIds(ids);
  return db.transaction(() => {
    /** @type {number[]} */
    const deletedIds = [];
    /** @type {number[]} */
    const missingIds = [];
    const delTags = db.query('DELETE FROM transaction_tags WHERE transaction_id = ?');
    const delTx = db.query('DELETE FROM transactions WHERE id = ?');
    for (const id of unique) {
      const row = db.query('SELECT id FROM transactions WHERE id = ?').get(id);
      if (!row) {
        missingIds.push(id);
        continue;
      }
      delTags.run(id);
      delTx.run(id);
      deletedIds.push(id);
    }
    return { deleted: deletedIds.length, deletedIds, missingIds };
  })();
}

const ALLOWED_TITLE_UPDATE_KEYS = ['id', 'title'];
const MAX_TITLE_UPDATES = 500;

/**
 * Validate a bulk title-update payload (`updates` array).
 * @param {unknown} updates
 * @returns {Array<{id: number, title: string}>}
 * @throws {ApiError} `INVALID_UPDATES`, `MISSING_TITLE`, `TITLE_TOO_LONG`
 */
export function validateTitleUpdates(updates) {
  const invalid = () =>
    new ApiError('INVALID_UPDATES', `updates must be a non-empty array of at most ${MAX_TITLE_UPDATES} items`, 422);
  if (!Array.isArray(updates) || updates.length === 0 || updates.length > MAX_TITLE_UPDATES) throw invalid();

  /** @type {Set<number>} */
  const seen = new Set();
  /** @type {Array<{id: number, title: string}>} */
  const normalized = [];
  for (const item of updates) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) throw invalid();
    const keys = Object.keys(item);
    if (keys.length !== ALLOWED_TITLE_UPDATE_KEYS.length || !ALLOWED_TITLE_UPDATE_KEYS.every((key) => Object.prototype.hasOwnProperty.call(item, key))) {
      throw invalid();
    }
    if (!Number.isInteger(item.id) || item.id < 1) throw invalid();
    if (seen.has(item.id)) throw invalid();
    seen.add(item.id);

    if (typeof item.title !== 'string') {
      throw new ApiError('MISSING_TITLE', 'title is required', 422);
    }
    const title = item.title.trim();
    if (title.length === 0) {
      throw new ApiError('MISSING_TITLE', 'title is required', 422);
    }
    if (title.length > MAX_TITLE_LENGTH) {
      throw new ApiError(
        'TITLE_TOO_LONG',
        `title is ${title.length} characters long (max ${MAX_TITLE_LENGTH})`,
        422
      );
    }
    normalized.push({ id: item.id, title });
  }
  return normalized;
}

/**
 * Bulk-update transaction titles (used by the client-side PII scrub). Each
 * existing transaction gets its new title + recomputed fingerprint; enabled
 * tag rules are re-evaluated (manual tags untouched). One DB transaction;
 * validation rejects the whole request atomically.
 * @param {import('bun:sqlite').Database} db
 * @param {unknown} updates
 * @returns {{updated: number, updatedIds: number[], missingIds: number[]}}
 * @throws {ApiError} `INVALID_UPDATES`, `MISSING_TITLE`, `TITLE_TOO_LONG`
 */
export function updateTransactionTitles(db, updates) {
  const normalized = validateTitleUpdates(updates);
  return db.transaction(() => {
    const { compiled } = compileRules(loadEnabledRules(db));
    /** @type {number[]} */
    const updatedIds = [];
    /** @type {number[]} */
    const missingIds = [];
    const selectTx = db.query('SELECT * FROM transactions WHERE id = ?');
    const updateTx = db.query('UPDATE transactions SET title = ?, fingerprint = ? WHERE id = ?');
    for (const update of normalized) {
      const current = selectTx.get(update.id);
      if (!current) {
        missingIds.push(update.id);
        continue;
      }
      const nextFingerprint = fingerprint({
        occurredOn: current.occurred_on,
        title: update.title,
        amountMinor: current.amount_minor,
        currency: current.currency,
      });
      updateTx.run(update.title, nextFingerprint, update.id);
      reevaluateRuleTags(db, update.id, update.title, compiled);
      updatedIds.push(update.id);
    }
    return { updated: updatedIds.length, updatedIds, missingIds };
  })();
}
