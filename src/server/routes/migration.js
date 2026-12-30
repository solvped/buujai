import { ApiError } from '../lib/errors.js';
import { ok, readJson } from '../lib/http.js';
import { migrationRequired } from './vault.js';
import { isMigrationOwner } from '../services/auth.js';

export const MIGRATION_EXPORT_WINDOW_MS = 900000;

/**
 * @param {import('bun:sqlite').Database} db
 * @param {string} name
 * @returns {boolean}
 */
function tableExists(db, name) {
  return !!db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

/**
 * @param {string|null} raw
 * @param {unknown} fallback
 * @returns {unknown}
 */
function parseJsonOr(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * `GET /api/migration/export` — legacy plaintext snapshot, only while pending.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function exportSnapshot(req, { db, session, user }) {
  if (!migrationRequired(db)) {
    throw new ApiError('MIGRATION_NOT_REQUIRED', 'No legacy data migration is pending', 409);
  }
  if (!isMigrationOwner(db, user.id)) {
    throw new ApiError(
      'MIGRATION_OWNER_ONLY',
      'Only the original account may migrate legacy data.',
      403
    );
  }
  const createdAtMs = session && session.createdAt ? Date.parse(session.createdAt) : Number.NaN;
  if (!Number.isFinite(createdAtMs) || Date.now() - createdAtMs > MIGRATION_EXPORT_WINDOW_MS) {
    throw new ApiError(
      'MIGRATION_EXPORT_EXPIRED',
      'Sign in again to migrate your legacy data.',
      403
    );
  }

  let redactionVault = null;
  if (tableExists(db, 'redaction_vault')) {
    const row = db.query('SELECT * FROM redaction_vault WHERE id = 1').get();
    if (row && row.version === 2) {
      redactionVault = {
        version: row.version,
        alg: row.alg,
        kdf: row.kdf,
        iterations: row.iterations,
        salt: row.salt,
        iv: row.iv,
        ciphertext: row.ciphertext,
      };
    }
  }

  const tags = tableExists(db, 'tags')
    ? db
        .query('SELECT * FROM tags ORDER BY id ASC')
        .all()
        .map((row) => ({ id: row.id, name: row.name, color: row.color, createdAt: row.created_at }))
    : [];

  const tagRules = tableExists(db, 'tag_rules')
    ? db
        .query('SELECT * FROM tag_rules ORDER BY priority ASC, id ASC')
        .all()
        .map((row) => ({
          id: row.id,
          tagId: row.tag_id,
          match: row.match,
          pattern: row.pattern,
          flags: row.flags,
          caseSensitive: row.case_sensitive === 1,
          priority: row.priority,
          enabled: row.enabled === 1,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }))
    : [];

  const importBatches = tableExists(db, 'import_batches')
    ? db
        .query('SELECT * FROM import_batches ORDER BY id ASC')
        .all()
        .map((row) => ({
          id: row.id,
          filename: row.filename,
          byteSize: row.byte_size,
          encoding: row.detected_encoding || 'utf-8',
          status: row.status,
          rowCount: row.row_count === null || row.row_count === undefined ? 0 : row.row_count,
          importedCount: row.imported_count || 0,
          duplicateCount: row.duplicate_count || 0,
          errorCount: row.error_count || 0,
          options: parseJsonOr(row.options_json, {}),
          warnings: parseJsonOr(row.warnings_json, []),
          createdAt: row.created_at,
          committedAt: row.committed_at,
        }))
    : [];

  let transactions = [];
  if (tableExists(db, 'transactions')) {
    const assignmentRows = tableExists(db, 'transaction_tags')
      ? db.query('SELECT transaction_id, tag_id, source, created_at FROM transaction_tags ORDER BY tag_id ASC').all()
      : [];
    /** @type {Map<number, Array<object>>} */
    const assignments = new Map();
    for (const row of assignmentRows) {
      let list = assignments.get(row.transaction_id);
      if (!list) {
        list = [];
        assignments.set(row.transaction_id, list);
      }
      list.push({ tagId: row.tag_id, source: row.source, createdAt: row.created_at });
    }
    transactions = db
      .query('SELECT * FROM transactions ORDER BY id ASC')
      .all()
      .map((row) => ({
        id: row.id,
        occurredOn: row.occurred_on,
        title: row.title,
        amountMinor: row.amount_minor,
        currency: row.currency,
        fingerprint: row.fingerprint,
        source: row.source,
        importBatchId: row.import_batch_id === undefined ? null : row.import_batch_id,
        sourceRow: row.source_row === undefined ? null : row.source_row,
        createdAt: row.created_at,
        tags: assignments.get(row.id) || [],
      }));
  }

  return ok({
    required: true,
    redactionVault,
    transactions,
    tags,
    tagRules,
    importBatches,
  });
}

/**
 * `POST /api/migration/finalize`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function finalize(req, { db, user }) {
  const body = await readJson(req, { requireObject: true });
  if (Object.keys(body).length > 0) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be empty or an empty object', 422);
  }

  if (!migrationRequired(db)) {
    return ok({ migrationRequired: false });
  }
  if (!isMigrationOwner(db, user.id)) {
    throw new ApiError(
      'MIGRATION_OWNER_ONLY',
      'Only the original account may migrate legacy data.',
      403
    );
  }

  const vault = db.query('SELECT 1 FROM data_vault WHERE user_id = ?').get(user.id);
  if (!vault) {
    throw new ApiError('VAULT_MISSING', 'Create the encrypted vault before finalizing migration', 409);
  }

  db.transaction(() => {
    db.run('PRAGMA secure_delete = ON');
    for (const table of [
      'transaction_tags',
      'tag_rules',
      'tags',
      'transactions',
      'import_batches',
      'redaction_vault',
    ]) {
      db.run(`DROP TABLE IF EXISTS ${table}`);
    }
    db.query("UPDATE app_meta SET value = 'done' WHERE key = 'data_migration'").run();
  })();

  try {
    db.run('VACUUM');
  } catch {
    /* best effort */
  }
  try {
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    /* not WAL */
  }

  return ok({ migrationRequired: false });
}
