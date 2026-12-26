/**
 * Shared helper for route tests: seed a user + valid session and return the
 * `Cookie` header value so requests pass the session gate.
 */
import { createSession, COOKIE_NAME, normalizeEmail } from '../../src/server/services/auth.js';
import { createInvite } from '../../src/server/services/accounts.js';

/**
 * Insert a user row for the given email if it does not already exist (fast: no
 * password hashing needed because session-authenticated routes never verify a
 * password). Multiple distinct emails create multiple accounts.
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, passwordHash?: string, status?: string}} [opts]
 * @returns {object}
 */
export function seedUser(db, opts = {}) {
  const email = normalizeEmail(opts.email || 'test@example.com');
  const existing = db.query('SELECT * FROM users WHERE email = ?').get(email);
  if (existing) return existing;
  const passwordHash = opts.passwordHash === undefined ? 'seeded-hash' : opts.passwordHash;
  const now = new Date().toISOString();
  const status = opts.status || 'active';
  const result = db
    .query(
      'INSERT INTO users (email, password_hash, created_at, status, last_active_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(email, passwordHash, now, status, now);
  return db.query('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
}

/**
 * Seed a user and a valid session; returns its cookie header and token.
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, userAgent?: string, passwordHash?: string}} [opts]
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

/**
 * Seed a pending invite for an email and return its raw token.
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, days?: number, note?: string, now?: any}} [opts]
 * @returns {string}
 */
export function seedInvite(db, opts = {}) {
  const email = normalizeEmail(opts.email || 'test@example.com');
  const nowIso = new Date().toISOString();
  // Test helper: rotate any still-pending invite for the same email so a fresh
  // raw token can be handed out for the next test step.
  const pending = db
    .query(
      'SELECT id FROM invites WHERE email = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?'
    )
    .get(email, nowIso);
  if (pending) {
    db.query('UPDATE invites SET revoked_at = ? WHERE id = ?').run(nowIso, pending.id);
  }
  const created = createInvite(db, {
    email,
    days: opts.days,
    note: opts.note,
    now: opts.now,
  });
  return created.token;
}

/**
 * Ensure a pending invite exists for email (returns raw token).
 * @param {import('bun:sqlite').Database} db
 * @param {string} [email]
 * @returns {string}
 */
export function inviteTokenFor(db, email = 'test@example.com') {
  return seedInvite(db, { email });
}
