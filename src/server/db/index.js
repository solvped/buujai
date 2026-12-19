import { Database } from 'bun:sqlite';
import { migrate } from './schema.js';

/** Staged batches older than this many days are garbage-collected. */
export const STAGED_BATCH_TTL_DAYS = 7;

/**
 * Clear and remove legacy `import_batches.raw_content` data from a database.
 *
 * Runs with `PRAGMA secure_delete = ON` (set by `openDatabase`). Existing
 * `staged`/`failed` batches cannot be resumed after their content is gone, so
 * they are marked `discarded`; committed metadata rows survive. The column is
 * dropped when SQLite supports `ALTER TABLE ... DROP COLUMN`, otherwise it is
 * left in place (always `NULL` and never read/written). A single `VACUUM`
 * rewrites the file so freed pages do not retain plaintext CSV bytes.
 *
 * @param {import('bun:sqlite').Database} db
 * @returns {boolean} true when a legacy `raw_content` column was found
 */
export function cleanupLegacyRawContent(db) {
  const columns = db.query('PRAGMA table_info(import_batches)').all();
  const hasRaw = columns.some((col) => col.name === 'raw_content');
  if (!hasRaw) return false;

  db.run('UPDATE import_batches SET raw_content = NULL WHERE raw_content IS NOT NULL');
  db.run("UPDATE import_batches SET status = 'discarded' WHERE status IN ('staged', 'failed')");
  try {
    db.run('ALTER TABLE import_batches DROP COLUMN raw_content');
  } catch {
    // Older SQLite builds cannot drop columns; leaving it NULL is acceptable.
  }
  try {
    db.run('VACUUM');
  } catch {
    // VACUUM is best-effort (e.g. cannot run inside an open transaction).
  }
  return true;
}

/**
 * Drop a legacy redaction vault table or any pre-v2 vault row so the fresh
 * 009.1 schema starts empty (old random-key vaults must be reset/recreated).
 * Runs before `migrate(db)` creates the new shape.
 * @param {import('bun:sqlite').Database} db
 * @returns {boolean} true when the legacy vault was dropped
 */
export function resetLegacyRedactionVault(db) {
  const table = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'redaction_vault'")
    .get();
  if (!table) return false;

  const columns = db
    .query('PRAGMA table_info(redaction_vault)')
    .all()
    .map((col) => col.name);
  const required = ['version', 'kdf', 'iterations', 'salt', 'iv', 'ciphertext'];
  const missingColumn = required.some((name) => !columns.includes(name));
  let legacyRows = false;
  if (!missingColumn && columns.includes('version')) {
    legacyRows = db.query('SELECT COUNT(*) AS c FROM redaction_vault WHERE version <> 2').get().c > 0;
  }
  if (missingColumn || legacyRows) {
    db.run('DROP TABLE redaction_vault');
    return true;
  }
  return false;
}

/**
 * Open a database connection and apply the schema.
 * @param {string} [path] - file path, or `:memory:` for an ephemeral database
 * @returns {import('bun:sqlite').Database}
 */
export function openDatabase(path = ':memory:') {
  const db = new Database(path, { create: path !== ':memory:' });
  db.run('PRAGMA secure_delete = ON;');
  db.run('PRAGMA foreign_keys = ON;');
  resetLegacyRedactionVault(db);
  migrate(db);
  cleanupLegacyRawContent(db);
  return db;
}

/** @type {import('bun:sqlite').Database|null} */
let singleton = null;

/**
 * Lazily open (once per process) the application database.
 * @returns {import('bun:sqlite').Database}
 */
export function getDb() {
  if (!singleton) {
    singleton = openDatabase(process.env.BUUJAI_DB || 'buujai.sqlite');
  }
  return singleton;
}

/**
 * Discard staged batches older than `STAGED_BATCH_TTL_DAYS`: there is no raw
 * content stored any more, so GC only flips their status to `discarded`.
 * @param {import('bun:sqlite').Database} db
 * @returns {number} number of batches affected
 */
export function runGc(db) {
  const cutoff = new Date(Date.now() - STAGED_BATCH_TTL_DAYS * 86_400_000).toISOString();
  const result = db
    .query(
      `UPDATE import_batches
         SET status = 'discarded'
       WHERE status = 'staged' AND created_at < ?`
    )
    .run(cutoff);
  return result.changes;
}
