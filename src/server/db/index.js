import { Database } from 'bun:sqlite';
import { migrate } from './schema.js';

/** Staged batches older than this many days are garbage-collected. */
export const STAGED_BATCH_TTL_DAYS = 7;

/**
 * Open a database connection and apply the schema.
 * @param {string} [path] - file path, or `:memory:` for an ephemeral database
 * @returns {import('bun:sqlite').Database}
 */
export function openDatabase(path = ':memory:') {
  const db = new Database(path, { create: path !== ':memory:' });
  db.run('PRAGMA foreign_keys = ON;');
  migrate(db);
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
 * Discard staged batches older than `STAGED_BATCH_TTL_DAYS`: their raw content
 * is deleted and their status set to `discarded`.
 * @param {import('bun:sqlite').Database} db
 * @returns {number} number of batches affected
 */
export function runGc(db) {
  const cutoff = new Date(Date.now() - STAGED_BATCH_TTL_DAYS * 86_400_000).toISOString();
  const result = db
    .query(
      `UPDATE import_batches
         SET raw_content = NULL, status = 'discarded'
       WHERE status = 'staged' AND created_at < ?`
    )
    .run(cutoff);
  return result.changes;
}
