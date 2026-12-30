import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from './db/index.js';
import { ApiError } from './lib/errors.js';
import { fail, tooManyAttempts } from './lib/http.js';
import { effectiveRequestOrigin, isHttpsRequest } from './lib/origin.js';
import { attachSecurityHeaders } from './lib/headers.js';
import {
  FAILED_AUTH_CLIENT_MAX,
  FAILED_AUTH_MAX_KEYS,
  FAILED_AUTH_WINDOW_MS,
  REQUEST_LIMIT_CLIENT_CAPACITY,
  REQUEST_LIMIT_CLIENT_REFILL_PER_SEC,
  REQUEST_LIMIT_GLOBAL_CAPACITY,
  REQUEST_LIMIT_GLOBAL_REFILL_PER_SEC,
  REQUEST_LIMIT_MAX_KEYS,
  createRateLimiter,
  createRequestLimiter,
  extractClientKey,
} from './lib/rate-limit.js';
import { assertDataVolumeMounted } from './lib/volume.js';
import { parseSessionCookie, findSession, deleteExpiredSessions } from './services/auth.js';
import { deleteExpiredChallenges } from './services/passkeys.js';
import { createStepUpStore } from './lib/step-up.js';
import { createScopedLimits } from './lib/rate-limit.js';
import * as session from './routes/session.js';
import * as vault from './routes/vault.js';
import * as records from './routes/records.js';
import * as migration from './routes/migration.js';
import * as sessions from './routes/sessions.js';
import * as trustedDevices from './routes/trusted-devices.js';
import * as account from './routes/account.js';
import * as passkeys from './routes/passkeys.js';

/** Root of the statically served frontend. */
const CLIENT_DIR = fileURLToPath(new URL('../client', import.meta.url));
/** Root changelog file served by the explicit allowlisted route (032/035). */
const CHANGELOG_FILE = fileURLToPath(new URL('../../CHANGELOG.md', import.meta.url));

/** Route table: specific paths must precede parameterised ones. */
const ROUTES = [
  { method: 'GET', path: '/api/session', handler: session.getSession },
  { method: 'POST', path: '/api/session/setup', handler: session.setup },
  { method: 'POST', path: '/api/session/login', handler: session.login },
  { method: 'POST', path: '/api/session/logout', handler: session.logout },
  { method: 'POST', path: '/api/session/verify', handler: session.verify },
  { method: 'POST', path: '/api/session/activity', handler: session.activity },
  { method: 'POST', path: '/api/session/passkey/options', handler: session.passkeyOptions },
  { method: 'POST', path: '/api/session/passkey/verify', handler: session.passkeyVerify },
  { method: 'POST', path: '/api/session/recovery/login', handler: session.recoveryLogin },

  { method: 'GET', path: '/api/passkeys', handler: passkeys.list },
  { method: 'POST', path: '/api/passkeys/register/options', handler: passkeys.registerOptions },
  { method: 'POST', path: '/api/passkeys/register/verify', handler: passkeys.registerVerify },
  { method: 'POST', path: '/api/passkeys/recovery-codes/regenerate', handler: passkeys.regenerateRecoveryCodes },
  { method: 'POST', path: '/api/passkeys/step-up/options', handler: passkeys.stepUpOptions },
  { method: 'POST', path: '/api/passkeys/step-up/verify', handler: passkeys.stepUpVerify },
  { method: 'DELETE', path: '/api/passkeys/:id', handler: passkeys.remove },

  { method: 'PUT', path: '/api/account/idle-timeout', handler: account.setIdleTimeoutRoute },
  { method: 'POST', path: '/api/account/password', handler: account.changePassword },
  { method: 'POST', path: '/api/account/delete', handler: account.deleteAccount },

  { method: 'GET', path: '/api/sessions', handler: sessions.list },
  { method: 'DELETE', path: '/api/sessions/:id', handler: sessions.remove },

  { method: 'GET', path: '/api/trusted-devices', handler: trustedDevices.list },
  { method: 'POST', path: '/api/trusted-devices', handler: trustedDevices.register },
  { method: 'GET', path: '/api/trusted-devices/:id', handler: trustedDevices.status },
  { method: 'POST', path: '/api/trusted-devices/:id/associate', handler: trustedDevices.associate },
  { method: 'DELETE', path: '/api/trusted-devices/:id', handler: trustedDevices.forget },

  { method: 'GET', path: '/api/vault', handler: vault.get },
  { method: 'PUT', path: '/api/vault', handler: vault.save },
  { method: 'POST', path: '/api/vault/reset', handler: vault.reset },
  { method: 'POST', path: '/api/vault/reset/passkey', handler: vault.resetPasskey },

  { method: 'GET', path: '/api/records', handler: records.list },
  { method: 'POST', path: '/api/records/batch', handler: records.batch },
  { method: 'GET', path: '/api/records/quota', handler: records.quota },
  { method: 'GET', path: '/api/records/:id', handler: records.get },
  { method: 'PUT', path: '/api/records/:id', handler: records.put },
  { method: 'DELETE', path: '/api/records/:id', handler: records.remove },

  { method: 'GET', path: '/api/migration/export', handler: migration.exportSnapshot },
  { method: 'POST', path: '/api/migration/finalize', handler: migration.finalize },
];

/**
 * Match a route pattern against a pathname. Malformed percent-encoding in a
 * parameter returns null (treated as not found) instead of throwing.
 * @param {string} pattern
 * @param {string} pathname
 * @returns {Record<string,string>|null}
 */
function matchPath(pattern, pathname) {
  const patternParts = pattern.split('/');
  const pathParts = pathname.split('/');
  if (patternParts.length !== pathParts.length) return null;
  /** @type {Record<string,string>} */
  const params = {};
  for (let i = 0; i < patternParts.length; i++) {
    const p = patternParts[i];
    if (p.startsWith(':')) {
      let decoded;
      try {
        decoded = decodeURIComponent(pathParts[i]);
      } catch {
        return null;
      }
      params[p.slice(1)] = decoded;
    } else if (p !== pathParts[i]) {
      return null;
    }
  }
  return params;
}

/**
 * Find a handler for a method + pathname.
 * @param {string} method
 * @param {string} pathname
 * @returns {{handler: Function, params: Record<string,string>}|null}
 */
function matchRoute(method, pathname) {
  for (const route of ROUTES) {
    if (route.method !== method) continue;
    const params = matchPath(route.path, pathname);
    if (params) return { handler: route.handler, params };
  }
  return null;
}

/**
 * The public API endpoints (never session-gated).
 * @param {string} method
 * @param {string} pathname
 * @returns {boolean}
 */
function isPublicApiRoute(method, pathname) {
  if (pathname === '/api/session' && method === 'GET') return true;
  if (pathname === '/api/session/setup' && method === 'POST') return true;
  if (pathname === '/api/session/login' && method === 'POST') return true;
  if (pathname === '/api/session/logout' && method === 'POST') return true;
  if (pathname === '/api/session/passkey/options' && method === 'POST') return true;
  if (pathname === '/api/session/passkey/verify' && method === 'POST') return true;
  if (pathname === '/api/session/recovery/login' && method === 'POST') return true;
  if (pathname === '/api/vault/reset' && method === 'POST') return true;
  return false;
}

/**
 * Same-origin CSRF check for state-changing API requests. Missing `Origin`
 * and `Sec-Fetch-Site` headers (non-browser clients) are allowed; when present
 * they must match the effective origin / be `same-origin` or `none`.
 * @param {Request} request
 * @param {URL} url
 * @param {boolean} trustProxy
 * @returns {Response|null} a 403 response when rejected, else null
 */
function checkOrigin(request, url, trustProxy) {
  if (request.method !== 'POST' && request.method !== 'PUT' && request.method !== 'DELETE') return null;
  const origin = request.headers.get('origin');
  if (origin) {
    let normalized = null;
    try {
      normalized = new URL(origin).origin;
    } catch {
      normalized = null;
    }
    if (normalized !== effectiveRequestOrigin(request, url, { trustProxy })) {
      return fail('FORBIDDEN_ORIGIN', 'Origin is not allowed', 403);
    }
  }
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite !== null) {
    const value = fetchSite.trim().toLowerCase();
    if (value !== 'same-origin' && value !== 'none') {
      return fail('FORBIDDEN_ORIGIN', 'Origin is not allowed', 403);
    }
  }
  return null;
}

/**
 * Static frontend responses must be revalidated so a reload cannot keep running
 * old modules or the old changelog (032).
 * @param {BodyInit|null} body
 * @param {number} status
 * @returns {Response}
 */
function staticResponse(body, status) {
  const response = body === null ? new Response(null, { status }) : new Response(body, { status });
  response.headers.set('cache-control', 'no-cache');
  return response;
}

/**
 * Serve the repository-root `CHANGELOG.md` through the explicit allowlisted
 * `/CHANGELOG.md` route (GET/HEAD). The filesystem path is a startup constant;
 * no request input reaches it.
 * @param {string} method
 * @returns {Promise<Response>}
 */
async function serveRootChangelog(method) {
  const file = Bun.file(CHANGELOG_FILE);
  if (!(await file.exists())) return staticResponse('Not found', 404);
  const headers = {
    'content-type': 'text/markdown; charset=utf-8',
    'cache-control': 'no-cache',
  };
  return new Response(method === 'HEAD' ? null : file, { status: 200, headers });
}

/**
 * Serve a static frontend file from `src/client/`. Malformed percent-encoding
 * returns 404 rather than throwing.
 * @param {string} pathname
 * @returns {Promise<Response>}
 */
async function serveStatic(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return staticResponse('Not found', 404);
  }
  let rel = decoded.replace(/^\/+/, '');
  if (rel === '') rel = 'index.html';
  // Resolve as a filesystem path, never as a URL: `new URL('file:/etc/passwd', base)`
  // ignores the base. The result must stay inside CLIENT_DIR.
  const target = resolve(CLIENT_DIR, `.${sep}${rel}`);
  if (rel.includes('\0') || !target.startsWith(CLIENT_DIR + sep)) {
    return staticResponse('Not found', 404);
  }
  const file = Bun.file(target);
  if (await file.exists()) return staticResponse(file, 200);
  return staticResponse('Not found', 404);
}

/**
 * Build the fetch handler for `Bun.serve`.
 * @param {import('bun:sqlite').Database} db
 * @param {{
 *   trustProxy?: boolean,
 *   recordQuota?: {maxRecords?: number, maxCiphertextChars?: number},
 *   requestLimits?: {
 *     enabled?: boolean,
 *     clientCapacity?: number,
 *     clientRefillPerSec?: number,
 *     globalCapacity?: number,
 *     globalRefillPerSec?: number,
 *     maxKeys?: number,
 *     now?: () => number,
 *   },
 *   now?: () => number,
 * }} [options]
 * @returns {(request: Request) => Promise<Response>}
 */
export function createFetchHandler(db, options = {}) {
  const trustProxy =
    options && options.trustProxy !== undefined
      ? !!options.trustProxy
      : process.env.BUUJAI_TRUST_PROXY === '1';
  const recordQuota = {
    maxRecords:
      options && options.recordQuota && Number.isFinite(options.recordQuota.maxRecords)
        ? options.recordQuota.maxRecords
        : records.MAX_TOTAL_RECORDS,
    maxCiphertextChars:
      options && options.recordQuota && Number.isFinite(options.recordQuota.maxCiphertextChars)
        ? options.recordQuota.maxCiphertextChars
        : records.MAX_TOTAL_CIPHERTEXT_CHARS,
  };
  const providedLimits = (options && options.requestLimits) || {};
  const baseClock = options && typeof options.now === 'function' ? options.now : null;
  const requestNow =
    typeof providedLimits.now === 'function'
      ? providedLimits.now
      : baseClock || (() => Date.now());
  const authNow =
    baseClock ||
    (typeof providedLimits.now === 'function' ? providedLimits.now : () => Date.now());
  const requestLimiter = createRequestLimiter({
    enabled: providedLimits.enabled !== false,
    clientCapacity:
      Number.isFinite(providedLimits.clientCapacity)
        ? providedLimits.clientCapacity
        : REQUEST_LIMIT_CLIENT_CAPACITY,
    clientRefillPerSec:
      Number.isFinite(providedLimits.clientRefillPerSec)
        ? providedLimits.clientRefillPerSec
        : REQUEST_LIMIT_CLIENT_REFILL_PER_SEC,
    globalCapacity:
      Number.isFinite(providedLimits.globalCapacity)
        ? providedLimits.globalCapacity
        : REQUEST_LIMIT_GLOBAL_CAPACITY,
    globalRefillPerSec:
      Number.isFinite(providedLimits.globalRefillPerSec)
        ? providedLimits.globalRefillPerSec
        : REQUEST_LIMIT_GLOBAL_REFILL_PER_SEC,
    maxKeys:
      Number.isFinite(providedLimits.maxKeys) ? providedLimits.maxKeys : REQUEST_LIMIT_MAX_KEYS,
    now: requestNow,
  });
  const authLimiter = createRateLimiter({
    windowMs: FAILED_AUTH_WINDOW_MS,
    loginClientMax: FAILED_AUTH_CLIENT_MAX,
    maxKeys: FAILED_AUTH_MAX_KEYS,
    now: authNow,
  });
  const scopedLimits = createScopedLimits({ now: authNow });
  const stepUpStore = createStepUpStore({ now: authNow });

  async function dispatch(request, url) {
    const pathname = url.pathname;
    const clientKey = extractClientKey(request, { trustProxy });
    const requestLimit = requestLimiter.check(clientKey);
    if (!requestLimit.allowed) {
      return tooManyAttempts(
        `Too many requests. Try again in ${requestLimit.retryAfterSec} seconds.`,
        requestLimit.retryAfterSec,
        'RATE_LIMITED'
      );
    }

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const originFailure = checkOrigin(request, url, trustProxy);
      if (originFailure) return originFailure;

      let user = null;
      let authSession = null;
      deleteExpiredChallenges(db, authNow());
      if (!isPublicApiRoute(request.method, pathname)) {
        deleteExpiredSessions(db);
        const token = parseSessionCookie(request.headers.get('cookie'));
        const active = findSession(db, token);
        if (!active) return fail('UNAUTHENTICATED', 'Authentication required', 401);
        if (active.revoked) {
          if (active.forgotten) {
            return fail('SESSION_FORGOTTEN', 'This device was forgotten', 401);
          }
          return fail('UNAUTHENTICATED', 'Authentication required', 401);
        }
        user = active.user;
        authSession = active;
      }

      const match = matchRoute(request.method, pathname);
      if (!match) return fail('NOT_FOUND', `No route for ${request.method} ${pathname}`, 404);
      return await match.handler(request, {
        params: match.params,
        query: url.searchParams,
        db,
        user,
        session: authSession,
        trustProxy,
        recordQuota,
        authLimiter,
        scopedLimits,
        stepUpStore,
        url,
        now: authNow,
        clientKey,
      });
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return fail('METHOD_NOT_ALLOWED', 'Method not allowed', 405);
    }
    if (pathname === '/CHANGELOG.md') return serveRootChangelog(request.method);
    return serveStatic(pathname);
  }

  return async function fetch(request) {
    let https = false;
    let response;
    try {
      const url = new URL(request.url);
      https = isHttpsRequest(request, { trustProxy });
      response = await dispatch(request, url);
    } catch (err) {
      if (err instanceof ApiError) {
        response = fail(err.code, err.message, err.status, err.details);
      } else {
        console.error(err);
        response = fail('INTERNAL_ERROR', 'Internal server error', 500);
      }
    }
    return attachSecurityHeaders(response, { https });
  };
}

if (import.meta.main) {
  const dbTarget = process.env.BUUJAI_DB || 'buujai.sqlite';
  if (process.env.BUUJAI_REQUIRE_DATA_VOLUME === '1') {
    assertDataVolumeMounted(dirname(dbTarget));
  }
  const db = getDb();
  deleteExpiredSessions(db);
  deleteExpiredChallenges(db);

  const port = Number(process.env.PORT || 3000);
  const server = Bun.serve({ port, fetch: createFetchHandler(db) });
  console.log(`Buujai db: ${dbTarget}`);
  console.log(`Buujai listening on http://localhost:${server.port}`);
}
