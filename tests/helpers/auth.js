/**
 * Shared helper for route tests: seed a user + valid session and return the
 * `Cookie` header value so requests pass the session gate.
 */
import { createSession, COOKIE_NAME } from '../../src/server/services/auth.js';

/**
 * Insert a user row if none exists (fast: no password hashing needed because
 * session-authenticated routes never verify a password).
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, passwordHash?: string}} [opts]
 * @returns {object}
 */
export function seedUser(db, opts = {}) {
  const existing = db.query('SELECT * FROM users ORDER BY id LIMIT 1').get();
  if (existing) return existing;
  const email = String(opts.email || 'test@example.com')
    .trim()
    .toLowerCase();
  const passwordHash = opts.passwordHash || 'seeded-hash';
  const now = new Date().toISOString();
  const result = db
    .query('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)')
    .run(email, passwordHash, now);
  return db.query('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
}

/**
 * Seed a user and a valid session; returns its cookie header and token.
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, userAgent?: string}} [opts]
 * @returns {{userId: number, sessionId: number, email: string, token: string, expiresAt: string, cookie: string}}
 */
export function seedAuth(db, opts = {}) {
  const user = seedUser(db, opts);
  const session = createSession(db, user.id, opts.userAgent);
  return {
    userId: user.id,
    sessionId: session.id,
    email: user.email,
    token: session.token,
    expiresAt: session.expiresAt,
    cookie: `${COOKIE_NAME}=${session.token}`,
  };
}
