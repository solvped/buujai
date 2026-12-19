import { getDb, runGc } from './db/index.js';
import { ApiError } from './lib/errors.js';
import { fail } from './lib/http.js';
import { parseSessionCookie, findSession, deleteExpiredSessions } from './services/auth.js';
import * as session from './routes/session.js';
import * as imports from './routes/imports.js';
import * as tags from './routes/tags.js';
import * as tagRules from './routes/tagRules.js';
import * as transactions from './routes/transactions.js';
import * as reports from './routes/reports.js';
import * as redactionRules from './routes/redactionRules.js';

/** Root of the statically served frontend. */
const CLIENT_DIR = new URL('../client/', import.meta.url);

/** Route table: specific paths must precede parameterised ones. */
const ROUTES = [
  { method: 'GET', path: '/api/session', handler: session.getSession },
  { method: 'POST', path: '/api/session/setup', handler: session.setup },
  { method: 'POST', path: '/api/session/login', handler: session.login },
  { method: 'POST', path: '/api/session/logout', handler: session.logout },
  { method: 'POST', path: '/api/session/verify', handler: session.verify },

  { method: 'POST', path: '/api/imports', handler: imports.create },
  { method: 'GET', path: '/api/imports', handler: imports.list },
  { method: 'POST', path: '/api/imports/:id/preview', handler: imports.preview },
  { method: 'POST', path: '/api/imports/:id/commit', handler: imports.commit },
  { method: 'POST', path: '/api/imports/:id/records/:record', handler: imports.record },
  { method: 'GET', path: '/api/imports/:id', handler: imports.get },
  { method: 'DELETE', path: '/api/imports/:id', handler: imports.discard },

  { method: 'GET', path: '/api/redaction-rules', handler: redactionRules.get },
  { method: 'PUT', path: '/api/redaction-rules', handler: redactionRules.save },
  { method: 'DELETE', path: '/api/redaction-rules', handler: redactionRules.remove },

  { method: 'GET', path: '/api/tags', handler: tags.list },
  { method: 'POST', path: '/api/tags', handler: tags.create },
  { method: 'POST', path: '/api/tags/reapply', handler: tags.reapplyAll },
  { method: 'POST', path: '/api/tags/:id/merge', handler: tags.merge },
  { method: 'GET', path: '/api/tags/:id', handler: tags.get },
  { method: 'PUT', path: '/api/tags/:id', handler: tags.update },
  { method: 'DELETE', path: '/api/tags/:id', handler: tags.remove },

  { method: 'GET', path: '/api/tag-rules', handler: tagRules.list },
  { method: 'POST', path: '/api/tag-rules', handler: tagRules.create },
  { method: 'POST', path: '/api/tag-rules/reorder', handler: tagRules.reorder },
  { method: 'POST', path: '/api/tag-rules/simulate', handler: tagRules.simulate },
  { method: 'GET', path: '/api/tag-rules/:id', handler: tagRules.get },
  { method: 'PUT', path: '/api/tag-rules/:id', handler: tagRules.update },
  { method: 'DELETE', path: '/api/tag-rules/:id', handler: tagRules.remove },

  { method: 'GET', path: '/api/transactions', handler: transactions.list },
  { method: 'POST', path: '/api/transactions/bulk-delete', handler: transactions.bulkDelete },
  { method: 'POST', path: '/api/transactions/update-titles', handler: transactions.updateTitles },
  { method: 'GET', path: '/api/transactions/:id', handler: transactions.get },
  { method: 'PUT', path: '/api/transactions/:id', handler: transactions.update },
  { method: 'DELETE', path: '/api/transactions/:id', handler: transactions.remove },
  { method: 'PUT', path: '/api/transactions/:id/tags', handler: transactions.setTags },

  { method: 'GET', path: '/api/reports/years', handler: reports.years },
  { method: 'GET', path: '/api/reports/yearly', handler: reports.yearly },
  { method: 'GET', path: '/api/reports/monthly', handler: reports.monthly },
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
 * `Origin` header are allowed.
 * @param {Request} request
 * @param {URL} url
 * @returns {Response|null} a 403 response when rejected, else null
 */
function checkOrigin(request, url) {
  if (request.method !== 'POST' && request.method !== 'PUT' && request.method !== 'DELETE') return null;
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) {
    return fail('FORBIDDEN_ORIGIN', 'Origin is not allowed', 403);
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
      if (!isPublicApiRoute(request.method, pathname)) {
        deleteExpiredSessions(db);
        const token = parseSessionCookie(request.headers.get('cookie'));
        const active = findSession(db, token);
        if (!active) return fail('UNAUTHENTICATED', 'Authentication required', 401);
        user = active.user;
      }

      const match = matchRoute(request.method, pathname);
      if (!match) return fail('NOT_FOUND', `No route for ${request.method} ${pathname}`, 404);
      try {
        return await match.handler(request, { params: match.params, query: url.searchParams, db, user });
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
  const db = getDb();
  const discarded = runGc(db);
  if (discarded > 0) console.log(`GC: discarded ${discarded} stale staged batch(es)`);
  deleteExpiredSessions(db);

  const port = Number(process.env.PORT || 3000);
  const server = Bun.serve({ port, fetch: createFetchHandler(db) });
  console.log(`Buujai listening on http://localhost:${server.port}`);
}
