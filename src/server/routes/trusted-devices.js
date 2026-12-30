/**
 * Trusted-device registry routes (049): list, status, register, associate and
 * forget. Every operation is scoped to the authenticated session's account.
 */
import { ApiError } from '../lib/errors.js';
import { created, noContent, ok, readJson } from '../lib/http.js';
import { clearCookieHeader, isHttpsRequest, normalizeUserAgent } from '../services/auth.js';
import {
  associateTrustedDevice,
  forgetTrustedDevice,
  getTrustedDeviceStatus,
  listTrustedDevices,
  registerTrustedDevice,
  validateDeviceId,
} from '../services/trusted-devices.js';

/**
 * @param {Request} req
 * @returns {string}
 */
function requestUserAgent(req) {
  return normalizeUserAgent(req.headers.get('user-agent'));
}

/**
 * `GET /api/trusted-devices` — active devices owned by the account.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}, session?: object|null}} ctx
 * @returns {Promise<Response>}
 */
export async function list(req, { db, user, session }) {
  const currentDeviceId = session && session.trustedDeviceId ? session.trustedDeviceId : null;
  const items = listTrustedDevices(db, user.id, currentDeviceId);
  return ok({ items, total: items.length });
}

/**
 * `GET /api/trusted-devices/:id` — check whether the marker's device id is an
 * active device owned by the caller.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database, user: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function status(req, { params, db, user }) {
  const data = getTrustedDeviceStatus(db, user.id, params.id, requestUserAgent(req));
  return ok(data);
}

/**
 * `POST /api/trusted-devices` — register an active device and associate the
 * current authenticated session atomically.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}, session: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function register(req, { db, user, session }) {
  const body = await readJson(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_DEVICE_ID', 'Request body must contain a device id', 422);
  }
  const keys = Object.keys(body);
  if (keys.some((key) => key !== 'id')) {
    throw new ApiError('INVALID_REQUEST', 'Request body must contain only id', 422);
  }
  const deviceId = validateDeviceId(body.id);
  const result = registerTrustedDevice(
    db,
    user.id,
    deviceId,
    requestUserAgent(req),
    session.id
  );
  return result.created ? created(result.device) : ok(result.device);
}

/**
 * `POST /api/trusted-devices/:id/associate` — bind the current authenticated
 * session to an active owner device.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database, user: {id: number}, session: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function associate(req, { params, db, user, session }) {
  const body = await readJson(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  if (keys.length > 0) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be empty', 422);
  }
  associateTrustedDevice(db, user.id, params.id, session.id, requestUserAgent(req));
  return noContent();
}

/**
 * `DELETE /api/trusted-devices/:id` — revoke the device and every linked active
 * session, clearing the cookie when the current session was linked.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database, user: {id: number}, session: {id: number}, trustProxy?: boolean}} ctx
 * @returns {Promise<Response>}
 */
export async function forget(req, { params, db, user, session, trustProxy }) {
  const result = forgetTrustedDevice(db, user.id, params.id, session ? session.id : null);
  if (result.current) {
    const headers = {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'set-cookie': clearCookieHeader(isHttpsRequest(req, { trustProxy })),
    };
    return new Response(JSON.stringify({ data: result }), { status: 200, headers });
  }
  return ok(result);
}
