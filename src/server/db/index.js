import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { runMigrations } from './migrations.js';

/**
 * Open a database connection, set the connection pragmas and apply pending
 * schema migrations. Startup fails if a migration fails or if the database is
 * newer than this app.
 * @param {string} [path] - file path, or `:memory:` for an ephemeral database
 * @returns {import('bun:sqlite').Database}
 */
export function openDatabase(path = ':memory:') {
  if (path !== ':memory:') {
    const parent = dirname(path);
    if (parent && parent !== '.') mkdirSync(parent, { recursive: true });
  }
  const db = new Database(path, { create: path !== ':memory:' });
  db.run('PRAGMA secure_delete = ON;');
  db.run('PRAGMA foreign_keys = ON;');
  db.run('PRAGMA busy_timeout = 5000;');
  runMigrations(db);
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
