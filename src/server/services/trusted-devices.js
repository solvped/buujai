/**
 * Owner-scoped trusted-device registry (049).
 *
 * A device row belongs to one account and remains active after its sessions
 * end. Sessions may associate with at most one active device owned by the same
 * account. Revoked rows are retained as tombstones so a device id can never be
 * re-registered.
 */
import { ApiError } from '../lib/errors.js';
import { normalizeUserAgent } from './auth.js';

const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Whether a value is a canonical lowercase UUID device id.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidDeviceId(value) {
  return typeof value === 'string' && DEVICE_ID_RE.test(value);
}

/**
 * @param {unknown} raw
 * @returns {string}
 * @throws {ApiError} `INVALID_DEVICE_ID`
 */
export function validateDeviceId(raw) {
  if (!isValidDeviceId(raw)) {
    throw new ApiError('INVALID_DEVICE_ID', 'Device id must be a valid UUID', 422);
  }
  return raw;
}

/**
 * @param {object} row
 * @returns {{id: string, userAgent: string, createdAt: string, lastSeenAt: string}}
 */
function deviceJson(row) {
  return {
    id: row.device_id,
    userAgent: normalizeUserAgent(row.user_agent),
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

/**
 * List active devices owned by the account, current device first.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string|null} currentDeviceId
 * @returns {Array<{id: string, userAgent: string, createdAt: string, lastSeenAt: string, current: boolean}>}
 */
export function listTrustedDevices(db, userId, currentDeviceId) {
  const rows = db
    .query(
      `SELECT device_id, user_agent, created_at, last_seen_at
         FROM trusted_devices
        WHERE user_id = ? AND revoked_at IS NULL
        ORDER BY (device_id = ?) DESC, COALESCE(last_seen_at, created_at) DESC, device_id ASC`
    )
    .all(userId, currentDeviceId || '');
  return rows.map((row) => ({
    ...deviceJson(row),
    current: !!currentDeviceId && row.device_id === currentDeviceId,
  }));
}

/**
 * Check a device id for the authenticated owner. Active devices update their
 * last-seen timestamp and user-agent snapshot; unknown/foreign ids are
 * indistinguishable (`404`), revoked tombstones return `409`.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} deviceId
 * @param {string} [userAgent]
 * @returns {{id: string, trusted: true}}
 */
export function getTrustedDeviceStatus(db, userId, deviceId, userAgent) {
  if (!isValidDeviceId(deviceId)) {
    throw new ApiError('DEVICE_NOT_FOUND', 'Device not found', 404);
  }
  const row = db
    .query('SELECT * FROM trusted_devices WHERE user_id = ? AND device_id = ?')
    .get(userId, deviceId);
  if (!row) {
    throw new ApiError('DEVICE_NOT_FOUND', 'Device not found', 404);
  }
  if (row.revoked_at) {
    throw new ApiError('DEVICE_REVOKED', 'This device was revoked', 409);
  }
  const now = new Date().toISOString();
  const agent = userAgent === undefined ? row.user_agent : normalizeUserAgent(userAgent);
  db.query(
    'UPDATE trusted_devices SET last_seen_at = ?, user_agent = ? WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL'
  ).run(now, agent, userId, deviceId);
  return { id: deviceId, trusted: true };
}

/**
 * Bind the current authenticated session to an active device owned by the
 * account. A session already bound to another device returns
 * `409 SESSION_DEVICE_MISMATCH`.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} deviceId
 * @param {number} sessionId
 * @param {string} [userAgent]
 */
function associateInTransaction(db, userId, deviceId, sessionId, userAgent) {
  const row = db
    .query('SELECT * FROM trusted_devices WHERE user_id = ? AND device_id = ?')
    .get(userId, deviceId);
  if (!row) {
    throw new ApiError('DEVICE_NOT_FOUND', 'Device not found', 404);
  }
  if (row.revoked_at) {
    throw new ApiError('DEVICE_REVOKED', 'This device was revoked', 409);
  }
  const session = db
    .query('SELECT id, trusted_device_id FROM sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, userId);
  if (!session) {
    throw new ApiError('UNAUTHENTICATED', 'Authentication required', 401);
  }
  if (session.trusted_device_id && session.trusted_device_id !== deviceId) {
    throw new ApiError(
      'SESSION_DEVICE_MISMATCH',
      'This session is already associated with another device',
      409
    );
  }
  const now = new Date().toISOString();
  db.query('UPDATE sessions SET trusted_device_id = ? WHERE id = ? AND user_id = ?').run(
    deviceId,
    sessionId,
    userId
  );
  const agent = userAgent === undefined ? row.user_agent : normalizeUserAgent(userAgent);
  db.query(
    'UPDATE trusted_devices SET last_seen_at = ?, user_agent = ? WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL'
  ).run(now, agent, userId, deviceId);
  return row;
}

/**
 * Register (or idempotently refresh) an active device for the owner and
 * associate the current session in one transaction.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} deviceId
 * @param {string} userAgent
 * @param {number} sessionId
 * @returns {{created: boolean, device: {id: string, userAgent: string, createdAt: string, lastSeenAt: string}}}
 */
export function registerTrustedDevice(db, userId, deviceId, userAgent, sessionId) {
  return db.transaction(() => {
    const existing = db
      .query('SELECT * FROM trusted_devices WHERE user_id = ? AND device_id = ?')
      .get(userId, deviceId);
    if (existing && existing.revoked_at) {
      throw new ApiError('DEVICE_REVOKED', 'This device was revoked', 409);
    }
    const agent = normalizeUserAgent(userAgent);
    const now = new Date().toISOString();
    if (existing) {
      const row = associateInTransaction(db, userId, deviceId, sessionId, agent);
      const updated = db
        .query('SELECT * FROM trusted_devices WHERE user_id = ? AND device_id = ?')
        .get(userId, deviceId);
      return { created: false, device: deviceJson(updated || row) };
    }
    db.query(
      `INSERT INTO trusted_devices (user_id, device_id, user_agent, created_at, last_seen_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, NULL)`
    ).run(userId, deviceId, agent, now, now);
    associateInTransaction(db, userId, deviceId, sessionId, agent);
    const row = db
      .query('SELECT * FROM trusted_devices WHERE user_id = ? AND device_id = ?')
      .get(userId, deviceId);
    return { created: true, device: deviceJson(row) };
  })();
}

/**
 * Associate the current authenticated session with an active owner device.
 * Idempotent for the same device.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} deviceId
 * @param {number} sessionId
 * @param {string} [userAgent]
 */
export function associateTrustedDevice(db, userId, deviceId, sessionId, userAgent) {
  if (!isValidDeviceId(deviceId)) {
    throw new ApiError('DEVICE_NOT_FOUND', 'Device not found', 404);
  }
  db.transaction(() => {
    associateInTransaction(db, userId, deviceId, sessionId, userAgent);
  })();
}

/**
 * Revoke a device and every linked active session in one transaction. The
 * revoked device row is retained as a tombstone. Repeating the request for an
 * already revoked owner row is idempotent.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} deviceId
 * @param {number|null} currentSessionId
 * @returns {{id: string, current: boolean, revokedSessions: number}}
 */
export function forgetTrustedDevice(db, userId, deviceId, currentSessionId = null) {
  if (!isValidDeviceId(deviceId)) {
    throw new ApiError('DEVICE_NOT_FOUND', 'Device not found', 404);
  }
  return db.transaction(() => {
    const row = db
      .query('SELECT * FROM trusted_devices WHERE user_id = ? AND device_id = ?')
      .get(userId, deviceId);
    if (!row) {
      throw new ApiError('DEVICE_NOT_FOUND', 'Device not found', 404);
    }
    const now = new Date().toISOString();
    if (!row.revoked_at) {
      db.query(
        'UPDATE trusted_devices SET revoked_at = ? WHERE user_id = ? AND device_id = ?'
      ).run(now, userId, deviceId);
    }
    const linked = db
      .query(
        'SELECT id FROM sessions WHERE user_id = ? AND trusted_device_id = ? AND revoked_at IS NULL'
      )
      .all(userId, deviceId);
    const revoked = db
      .query(
        `UPDATE sessions
            SET revoked_at = ?, revoked_forget = 1
          WHERE user_id = ? AND trusted_device_id = ? AND revoked_at IS NULL`
      )
      .run(now, userId, deviceId);
    const current =
      currentSessionId !== null &&
      currentSessionId !== undefined &&
      linked.some((item) => Number(item.id) === Number(currentSessionId));
    return { id: deviceId, current, revokedSessions: Number(revoked.changes) || 0 };
  })();
}

/**
 * Revoke all active trusted devices for an account (vault reset).
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} [nowIso]
 */
export function revokeAllTrustedDevices(db, userId, nowIso = new Date().toISOString()) {
  db.query(
    'UPDATE trusted_devices SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL'
  ).run(nowIso, userId);
}
