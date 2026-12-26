import { ApiError } from '../lib/errors.js';
import { ok } from '../lib/http.js';
import {
  clearCookieHeader,
  deleteExpiredSessions,
  deleteSessionById,
  findSession,
  isHttpsRequest,
  listActiveSessions,
  parseSessionCookie,
  revokeSessionForget,
} from '../services/auth.js';

/**
 * @param {unknown} raw
 * @returns {number}
 */
function parseSessionId(raw) {
  const text = String(raw ?? '');
  if (!/^\d+$/.test(text)) {
    throw new ApiError('INVALID_SESSION_ID', 'Session id must be a positive integer', 422);
  }
  const id = Number(text);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new ApiError('INVALID_SESSION_ID', 'Session id must be a positive integer', 422);
  }
  return id;
}

/**
 * `GET /api/sessions` — active sessions for the account (current first).
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}, session?: object|null}} ctx
 * @returns {Promise<Response>}
 */
export async function list(req, { db, user, session }) {
  deleteExpiredSessions(db);
  let current = session || null;
  if (!current) {
    const token = parseSessionCookie(req.headers.get('cookie'));
    current = findSession(db, token);
  }
  const currentId = current && !current.revoked ? current.id : null;
  const items = listActiveSessions(db, user.id, currentId);
  return ok({ items, total: items.length });
}

/**
 * `DELETE /api/sessions/:id` — revoke one session belonging to the account.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database, user: {id: number}, session?: object|null}} ctx
 * @returns {Promise<Response>}
 */
export async function remove(req, { params, db, user, session, trustProxy }) {
  const id = parseSessionId(params.id);
  deleteExpiredSessions(db);
  let current = session || null;
  if (!current) {
    const token = parseSessionCookie(req.headers.get('cookie'));
    current = findSession(db, token);
  }
  const currentId = current && !current.revoked ? current.id : null;
  const changed = deleteSessionById(db, user.id, id);
  if (changed === 0) {
    throw new ApiError('SESSION_NOT_FOUND', `Session ${id} not found`, 404);
  }
  const isCurrent = currentId === id;
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (isCurrent) {
    headers['set-cookie'] = clearCookieHeader(isHttpsRequest(req, { trustProxy }));
  }
  return new Response(JSON.stringify({ data: { id, current: isCurrent } }), {
    status: 200,
    headers,
  });
}

/**
 * `POST /api/sessions/:id/forget` — revoke a session and tombstone it as
 * forgotten so its browser clears its trusted-device record on next contact.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database, user: {id: number}, session?: object|null}} ctx
 * @returns {Promise<Response>}
 */
export async function forget(req, { params, db, user, session, trustProxy }) {
  const id = parseSessionId(params.id);
  deleteExpiredSessions(db);
  let current = session || null;
  if (!current) {
    const token = parseSessionCookie(req.headers.get('cookie'));
    current = findSession(db, token);
  }
  const currentId = current && !current.revoked ? current.id : null;
  const result = revokeSessionForget(db, user.id, id, currentId);
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (result.current) {
    headers['set-cookie'] = clearCookieHeader(isHttpsRequest(req, { trustProxy }));
  }
  return new Response(JSON.stringify({ data: { id: result.id, current: result.current } }), {
    status: 200,
    headers,
  });
}
