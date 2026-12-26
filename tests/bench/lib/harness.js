/**
 * Benchmark harness for `tests/bench/run.bench.js` (013).
 *
 * No happy-dom, no real sockets: an in-memory SQLite database, real client
 * modules loaded through the AMD test loader, real WebCrypto, and the real
 * `createFetchHandler`. The `fetch` shim mirrors the browser test env's stub:
 * relative `/api/...` URLs are rewritten into `Request`s, the session cookie is
 * attached, and every request is logged for the zero-knowledge invariant.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../../src/server/db/index.js';
import { createFetchHandler } from '../../../src/server/index.js';
import { seedAuth } from '../../helpers/auth.js';
import { COOKIE_NAME } from '../../../src/server/services/auth.js';
import {
  ensureFixtureVault,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD_DEFAULT,
} from '../../browser/crypto-fixtures.js';
import { createAmdLoader } from '../../browser/amd.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const FIXTURE_PASSWORD = FIXTURE_PASSWORD_DEFAULT;

/**
 * Open the in-memory DB, seed auth + fixture vault, wire fetch -> handler, and
 * load the real client modules (AMD) needed by the scenarios.
 * @param {{db?: import('bun:sqlite').Database}} [opts]
 */
export async function createHarness(opts = {}) {
  const db = opts.db || openDatabase(':memory:');
  const auth = seedAuth(db);
  const fixture = await ensureFixtureVault(db, { email: auth.email, userId: auth.userId });
  if (!fixture) {
    throw new Error('Bench harness: could not create the fixture vault.');
  }
  const handler = createFetchHandler(db, { requestLimits: { enabled: false } });

  /** @type {Array<{url: string, method: string, body?: string, raw?: boolean}>} */
  const fetchLog = [];
  let requestBytes = 0;
  let responseBytes = 0;

  function cookie() {
    return `${COOKIE_NAME}=${auth.token}`;
  }

  /**
   * Browser-like fetch shim: same semantics as tests/browser/env.js fetchStub.
   * @param {string|Request} input
   * @param {RequestInit} [init]
   * @returns {Promise<Response>}
   */
  function fetchStub(input, init) {
    const options = init || {};
    const raw = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
    const absolute = raw.startsWith('http') ? raw : 'http://localhost' + (raw.startsWith('/') ? raw : '/' + raw);
    const method = options.method || (input && input.method) || 'GET';
    const headers = Object.assign({}, options.headers || {});
    headers.cookie = cookie();
    const bodyString = options.body === undefined ? undefined : String(options.body);
    fetchLog.push({ url: raw, method, body: bodyString });
    if (bodyString) requestBytes += bodyString.length;
    const request = new Request(absolute, {
      method,
      headers,
      body: bodyString,
    });
    return Promise.resolve(handler(request)).then(function (res) {
      return res;
    });
  }

  /**
   * Direct handler call for handler-level `api.*` scenarios. Still logged for
   * the zero-knowledge invariant (body is ciphertext only) and counted.
   * @param {string} method
   * @param {string} urlPath
   * @param {unknown} [body]
   * @returns {Promise<{status: number, text: string, json: any}>}
   */
  async function rawRequest(method, urlPath, body) {
    const headers = { cookie: cookie() };
    let bodyString;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      bodyString = JSON.stringify(body);
    }
    const url = urlPath.startsWith('http') ? urlPath : 'http://localhost' + (urlPath.startsWith('/') ? urlPath : '/' + urlPath);
    fetchLog.push({ url: urlPath, method, body: bodyString, raw: true });
    if (bodyString) requestBytes += bodyString.length;
    const request = new Request(url, { method, headers, body: bodyString });
    const res = await handler(request);
    const text = await res.text();
    responseBytes += text.length;
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { status: res.status, text, json };
  }

  const previousFetch = globalThis.fetch;
  globalThis.fetch = fetchStub;

  const loader = createAmdLoader({
    jsDir: path.join(ROOT, 'src/client/js'),
    templatesDir: path.join(ROOT, 'src/client/templates'),
    handlebars: null,
  });

  const modules = {
    api: loader.load('api'),
    crypto: loader.load('util/crypto'),
    records: loader.load('util/records'),
    upgrades: loader.load('util/upgrades'),
    store: loader.load('components/encrypted-store'),
    transactions: loader.load('util/transactions'),
    reports: loader.load('util/reports'),
    tagRules: loader.load('util/tag-rules'),
    importUtil: loader.load('util/import'),
    redaction: loader.load('util/redaction'),
    csvScrub: loader.load('util/csv-scrub'),
    profiles: loader.load('bench/profiles'),
    data: loader.load('bench/data'),
    stats: loader.load('bench/stats'),
    budgets: loader.load('bench/budgets'),
  };

  /**
   * Delete encrypted record rows directly (bench cleanup utility, outside
   * measurements; used for API throwaway rows).
   * @param {string[]} ids
   */
  function deleteRows(ids) {
    if (!ids || ids.length === 0) return;
    const stmt = db.query('DELETE FROM encrypted_records WHERE user_id = ? AND id = ?');
    const run = db.transaction((list) => {
      for (const id of list) stmt.run(auth.userId, id);
    });
    run(ids);
  }

  /**
   * Run the zero-knowledge invariant: no plaintext marker, Secret Key or DEK
   * string in any captured request body or in any open DB row.
   * @param {string[]} markers
   * @returns {{id: string, verdict: 'PASS'|'FAIL', requestsChecked: number, markersChecked: number, reason?: string}}
   */
  function checkZeroKnowledge(markers) {
    const raw = (markers || []).concat([FIXED_SECRET_KEY, fixture.secretKey]);
    const allMarkers = [];
    for (const m of raw) {
      if (typeof m === 'string' && m.length > 0 && allMarkers.indexOf(m) === -1) allMarkers.push(m);
    }
    const list = allMarkers;
    let requestsChecked = 0;
    let failure = null;

    for (const entry of fetchLog) {
      requestsChecked += 1;
      const hay = [entry.url, entry.method, entry.body || ''].join('\n');
      for (const marker of allMarkers) {
        if (hay.indexOf(marker) !== -1) {
          failure = 'PLAINTEXT_IN_REQUEST';
          break;
        }
      }
      if (failure) break;
    }

    if (!failure) {
      const dbRows = db.query('SELECT user_id, id, iv, ciphertext, updated_at FROM encrypted_records').all();
      for (const row of dbRows) {
        const hay = String(row.user_id) + '\n' + String(row.id) + '\n' + String(row.iv) + '\n' + String(row.ciphertext) + '\n' + String(row.updated_at);
        for (const marker of allMarkers) {
          if (hay.indexOf(marker) !== -1) {
            failure = 'PLAINTEXT_IN_DB';
            break;
          }
        }
        if (failure) break;
      }
    }

    if (!failure) {
      for (const table of ['data_vault', 'users', 'sessions']) {
        let rows = [];
        try {
          rows = db.query('SELECT * FROM ' + table).all();
        } catch {
          rows = [];
        }
        for (const row of rows) {
          const hay = Object.values(row).map((v) => (v === null ? '' : String(v))).join('\n');
          for (const marker of allMarkers) {
            if (hay.indexOf(marker) !== -1) {
              failure = 'PLAINTEXT_IN_DB';
              break;
            }
          }
          if (failure) break;
        }
        if (failure) break;
      }
    }

    const result = {
      id: 'invariant.zeroKnowledge',
      verdict: failure ? 'FAIL' : 'PASS',
      requestsChecked,
      markersChecked: list.length,
    };
    if (failure) result.reason = failure;
    return result;
  }

  function restoreGlobals() {
    if (previousFetch === undefined) {
      try {
        delete globalThis.fetch;
      } catch {
        /* ignore */
      }
    } else {
      globalThis.fetch = previousFetch;
    }
  }

  return {
    db,
    auth,
    fixture,
    handler,
    fetchLog,
    modules,
    rawRequest,
    fetch: fetchStub,
    deleteRows,
    checkZeroKnowledge,
    restoreGlobals,
    get requestBytes() {
      return requestBytes;
    },
    get responseBytes() {
      return responseBytes;
    },
  };
}
