import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/server/db/index.js';

describe('openDatabase', () => {
  test('creates missing parent directories for a file database', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'buujai-db-'));
    try {
      const file = path.join(base, 'nested', 'deeper', 'app.sqlite');
      expect(fs.existsSync(path.dirname(file))).toBe(false);
      const db = openDatabase(file);
      try {
        expect(fs.existsSync(file)).toBe(true);
        expect(db.query('SELECT 1 AS one').get().one).toBe(1);
        expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(10);
        expect(db.query('PRAGMA busy_timeout').get().timeout).toBe(5000);
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  test(':memory: still opens an ephemeral database', () => {
    const db = openDatabase(':memory:');
    try {
      expect(db.query('SELECT 1 AS one').get().one).toBe(1);
      expect(db.query('PRAGMA busy_timeout').get().timeout).toBe(5000);
      expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(10);
    } finally {
      db.close();
    }
  });
});
