import { dirname } from 'node:path';
import { getDb } from './db/index.js';
import { ApiError } from './lib/errors.js';
import { fail } from './lib/http.js';
import { effectiveRequestOrigin } from './lib/origin.js';
import { assertDataVolumeMounted } from './lib/volume.js';
import { parseSessionCookie, findSession, deleteExpiredSessions } from './services/auth.js';
import * as session from './routes/session.js';
import * as vault from './routes/vault.js';
import * as records from './routes/records.js';
import * as migration from './routes/migration.js';
import * as sessions from './routes/sessions.js';
import * as account from './routes/account.js';

/** Root of the statically served frontend. */
const CLIENT_DIR = new URL('../client/', import.meta.url);

/** Route table: specific paths must precede parameterised ones. */
const ROUTES = [
  { method: 'GET', path: '/api/session', handler: session.getSession },
  { method: 'POST', path: '/api/session/setup', handler: session.setup },
  { method: 'POST', path: '/api/session/login', handler: session.login },
  { method: 'POST', path: '/api/session/logout', handler: session.logout },
  { method: 'POST', path: '/api/session/verify', handler: session.verify },
  { method: 'POST', path: '/api/session/activity', handler: session.activity },

  { method: 'PUT', path: '/api/account/idle-timeout', handler: account.setIdleTimeoutRoute },
  { method: 'POST', path: '/api/account/password', handler: account.changePassword },
  { method: 'POST', path: '/api/account/delete', handler: account.deleteAccount },

  { method: 'GET', path: '/api/sessions', handler: sessions.list },
  { method: 'POST', path: '/api/sessions/:id/forget', handler: sessions.forget },
  { method: 'DELETE', path: '/api/sessions/:id', handler: sessions.remove },

  { method: 'GET', path: '/api/vault', handler: vault.get },
  { method: 'PUT', path: '/api/vault', handler: vault.save },
  { method: 'DELETE', path: '/api/vault', handler: vault.remove },

  { method: 'GET', path: '/api/records', handler: records.list },
  { method: 'POST', path: '/api/records/batch', handler: records.batch },
  { method: 'GET', path: '/api/records/:id', handler: records.get },
  { method: 'PUT', path: '/api/records/:id', handler: records.put },
  { method: 'DELETE', path: '/api/records/:id', handler: records.remove },

  { method: 'GET', path: '/api/migration/export', handler: migration.exportSnapshot },
  { method: 'POST', path: '/api/migration/finalize', handler: migration.finalize },
];

/**
 * Match a route pattern against a pathname.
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
      params[p.slice(1)] = decodeURIComponent(pathParts[i]);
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
 * The four public session endpoints (never gated).
 * @param {string} method
 * @param {string} pathname
 * @returns {boolean}
 */
function isPublicApiRoute(method, pathname) {
  if (pathname === '/api/session' && method === 'GET') return true;
  if (pathname === '/api/session/setup' && method === 'POST') return true;
  if (pathname === '/api/session/login' && method === 'POST') return true;
  if (pathname === '/api/session/logout' && method === 'POST') return true;
  return false;
}

/**
 * Same-origin CSRF check for state-changing API requests. Requests without an
 * `Origin` header are allowed. The `Origin` header is normalized and compared
 * against the effective request origin (which honours trusted proxy headers).
 * @param {Request} request
 * @param {URL} url
 * @returns {Response|null} a 403 response when rejected, else null
 */
function checkOrigin(request, url) {
  if (request.method !== 'POST' && request.method !== 'PUT' && request.method !== 'DELETE') return null;
  const origin = request.headers.get('origin');
  if (origin) {
    let normalized = null;
    try {
      normalized = new URL(origin).origin;
    } catch {
      normalized = null;
    }
    if (normalized !== effectiveRequestOrigin(request, url)) {
      return fail('FORBIDDEN_ORIGIN', 'Origin is not allowed', 403);
    }
  }
  return null;
}

/**
 * Serve a static frontend file from `src/client/`.
 * @param {string} pathname
 * @returns {Promise<Response>}
 */
async function serveStatic(pathname) {
  let rel = decodeURIComponent(pathname).replace(/^\/+/, '');
  if (rel === '') rel = 'index.html';
  if (rel.includes('..')) return new Response('Not found', { status: 404 });
  const file = Bun.file(new URL(rel, CLIENT_DIR));
  if (await file.exists()) return new Response(file);
  return new Response('Not found', { status: 404 });
}

/**
 * Build the fetch handler for `Bun.serve`.
 * @param {import('bun:sqlite').Database} db
 * @returns {(request: Request) => Promise<Response>}
 */
export function createFetchHandler(db) {
  return async function fetch(request) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const originFailure = checkOrigin(request, url);
      if (originFailure) return originFailure;

      let user = null;
      let authSession = null;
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
      try {
        return await match.handler(request, { params: match.params, query: url.searchParams, db, user, session: authSession });
      } catch (err) {
        if (err instanceof ApiError) return fail(err.code, err.message, err.status, err.details);
        console.error(err);
        return fail('INTERNAL_ERROR', err?.message || 'Internal server error', 500);
      }
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return fail('METHOD_NOT_ALLOWED', 'Method not allowed', 405);
    }
    return serveStatic(pathname);
  };
}

if (import.meta.main) {
  const dbTarget = process.env.BUUJAI_DB || 'buujai.sqlite';
  if (process.env.BUUJAI_REQUIRE_DATA_VOLUME === '1') {
    assertDataVolumeMounted(dirname(dbTarget));
  }
  const db = getDb();
  deleteExpiredSessions(db);

  const port = Number(process.env.PORT || 3000);
  const server = Bun.serve({ port, fetch: createFetchHandler(db) });
  console.log(`Buujai db: ${dbTarget}`);
  console.log(`Buujai listening on http://localhost:${server.port}`);
}
