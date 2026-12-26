/**
 * Browser acceptance-test environment.
 *
 * Boots the real frontend (RequireJS AMD modules + Handlebars templates +
 * views/router) inside a happy-dom window, wired to the real Bun REST handler
 * on an in-memory SQLite database. Network calls made by the `api` module are
 * sent straight to `createFetchHandler`, so UI -> API -> DB behaviour is real;
 * only the browser engine (happy-dom), Bootstrap widgets, and Chart.js are
 * replaced with lightweight test doubles.
 */
import { Window } from 'happy-dom';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../src/server/db/index.js';
import { createFetchHandler } from '../../src/server/index.js';
import { COOKIE_NAME, hashPassword } from '../../src/server/services/auth.js';
import { seedAuth } from '../helpers/auth.js';
import { createAmdLoader } from './amd.js';
import {
  defaultEmailForDb,
  ensureFixtureVault,
  fixtureForDb,
  migrationPending,
  readVaultRow,
  writeFixtureTrustedDevice,
  clientCrypto,
} from './crypto-fixtures.js';

const require = createRequire(import.meta.url);

/** Password used for the seeded authenticated test account. */
export const FIXTURE_PASSWORD = 'test-passphrase-2026';

/** @type {Promise<string>|null} */
let fixturePasswordHashPromise = null;
function fixturePasswordHash() {
  if (!fixturePasswordHashPromise) fixturePasswordHashPromise = hashPassword(FIXTURE_PASSWORD);
  return fixturePasswordHashPromise;
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HANDLEBARS = require(path.join(ROOT, 'src/client/vendor/handlebars.min.js'));

/**
 * Install happy-dom globals so the app code (which expects `window`,
 * `document`, etc. like in a browser) can run unmodified.
 * @param {Window} win
 */
function installGlobals(win) {
  globalThis.window = win;
  globalThis.document = win.document;
  const names = [
    'location',
    'history',
    'localStorage',
    'sessionStorage',
    'HTMLElement',
    'HTMLCanvasElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLTextAreaElement',
    'Element',
    'Node',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'HashChangeEvent',
    'File',
    'FileReader',
    'FormData',
    'Blob',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'XMLHttpRequest',
  ];
  for (const name of names) {
    if (win[name] !== undefined) {
      try {
        globalThis[name] = win[name];
      } catch {
        // some globals are non-writable in Bun; ignore
      }
    }
  }
  Object.defineProperty(globalThis, 'navigator', {
    value: win.navigator,
    configurable: true,
    writable: true,
  });
  // WebCrypto and browser storage must resolve to the happy-dom window so the
  // app sees one consistent browser environment.
  for (const name of ['crypto', 'localStorage', 'sessionStorage']) {
    const value = win[name];
    if (value === undefined) continue;
    try {
      Object.defineProperty(globalThis, name, {
        value,
        configurable: true,
        writable: true,
      });
    } catch {
      // ignore non-configurable globals
    }
  }
}

/**
 * Bootstrap test double: enough of Modal/Toast for the views' show/hide flows.
 * `hide()` fires the same `hidden.bs.*` events the real Bootstrap does.
 * @param {Window} win
 */
function createBootstrapStub(win) {
  function Modal(el) {
    this.el = el;
    this.shown = false;
  }
  Modal.prototype.show = function () {
    this.shown = true;
    this.el.classList.add('show');
  };
  Modal.prototype.hide = function () {
    this.shown = false;
    this.el.classList.remove('show');
    this.el.dispatchEvent(new win.Event('hidden.bs.modal'));
  };

  function Toast(el) {
    this.el = el;
  }
  Toast.prototype.show = function () {
    this.shown = true;
    this.el.classList.add('show');
  };
  Toast.prototype.hide = function () {
    this.shown = false;
    this.el.classList.remove('show');
    this.el.dispatchEvent(new win.Event('hidden.bs.toast'));
  };

  return { Modal, Toast };
}

/**
 * Chart.js test double. Records every chart constructed and whether it was
 * destroyed, so tests can assert chart creation/re-render/destroy criteria
 * without a real canvas.
 */
function createChartStub() {
  function Chart(ctx, config) {
    this.ctx = ctx;
    this.type = config.type;
    this.data = config.data;
    this.options = config.options;
    this.destroyed = false;
    this.updateCount = 0;
    Chart.instances.push(this);
  }
  Chart.instances = [];
  Chart.prototype.destroy = function () {
    this.destroyed = true;
  };
  Chart.prototype.update = function () {
    this.updateCount++;
  };
  return Chart;
}

/** @param {number} ms */
export function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

/**
 * Create a fresh app environment (one per test).
 * @param {{hash?: string, db?: object, templatesDir?: string, auth?: boolean}} [opts]
 *   `hash` starts the router at a route (avoids the reports default redirect),
 *   `db` reuses an existing database (simulates reloading the page against the
 *   same server), `templatesDir` points the template loader at another folder,
 *   `auth: false` boots unauthenticated (no seeded user/session/cookie).
 */
export async function createEnv(opts) {
  const startHash = opts && opts.hash ? opts.hash : '';
  const win = new Window({ url: 'http://localhost/' + startHash });
  // Optionally share a Storage object across envs to simulate a page reload in
  // the same browser (per-origin localStorage persistence).
  if (opts && opts.storage) {
    try {
      Object.defineProperty(win, 'localStorage', { value: opts.storage, configurable: true });
    } catch {
      // happy-dom versions differ; best effort
    }
  }
  installGlobals(win);
  if (opts && opts.localStorageData) {
    for (const [key, value] of Object.entries(opts.localStorageData)) {
      try {
        win.localStorage.setItem(key, String(value));
      } catch {
        /* storage blocked */
      }
    }
  }
  if (opts && opts.matchMediaDark !== undefined) {
    const wantsDark = !!opts.matchMediaDark;
    win.matchMedia = function (query) {
      const matches = /prefers-color-scheme:\s*dark/.test(String(query)) ? wantsDark : false;
      return {
        matches: matches,
        media: String(query),
        addEventListener: function () {},
        removeEventListener: function () {},
        addListener: function () {},
        removeListener: function () {},
      };
    };
  }
  // happy-dom has no canvas backend; Chart.js is stubbed, so just return a stub.
  win.HTMLCanvasElement.prototype.getContext = function () {
    return {};
  };

  const document = win.document;
  document.body.innerHTML =
    '<div id="app-shell" class="app-shell">' +
    '<div id="app-nav" class="app-sidebar-host"></div>' +
    '<div class="app-main">' +
    '<header id="app-topbar" class="app-topbar"></header>' +
    '<main id="app" class="app-content"></main>' +
    '</div></div>';

  const db = opts && opts.db ? opts.db : openDatabase(':memory:');
  const seedAuthenticated = !(opts && opts.auth === false);
  let auth = null;
  if (seedAuthenticated) {
    auth = seedAuth(db, {
      passwordHash: await fixturePasswordHash(),
      userAgent: win.navigator.userAgent,
    });
  }

  // Seed a fixture v3 vault + trusted-device record for standard authenticated
  // browser tests (opt out with `vault: false` / `trustedDevice: false`).
  let fixture = null;
  if (seedAuthenticated && !(opts && opts.vault === false) && !migrationPending(db)) {
    if (readVaultRow(db)) {
      fixture = await fixtureForDb(db);
    } else {
      fixture = await ensureFixtureVault(db, { email: auth ? auth.email : defaultEmailForDb(db) });
    }
    if (
      fixture &&
      !(opts && (opts.trustedDevice === false || opts.seedTrustedDevice === false)) &&
      !(opts && opts.storage)
    ) {
      try {
        const existingTrusted = win.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
        if (!existingTrusted) writeFixtureTrustedDevice(win.localStorage, fixture);
      } catch {
        /* storage unavailable */
      }
    }
  }

  const handler = createFetchHandler(db);

  /** @type {Record<string,string>} */
  const jar = {};
  if (auth) jar[COOKIE_NAME] = auth.token;
  const overrideToken =
    opts && (opts.sessionToken || opts.token || (typeof opts.cookie === 'string' ? opts.cookie : null));
  if (overrideToken) {
    let value = String(overrideToken);
    if (value.indexOf('=') !== -1) {
      const parts = value.split(';');
      for (const part of parts) {
        const idx = part.indexOf('=');
        if (idx !== -1 && part.slice(0, idx).trim() === COOKIE_NAME) {
          value = part.slice(idx + 1).trim();
          break;
        }
      }
    }
    if (value) jar[COOKIE_NAME] = value;
  }

  function cookieHeaderFromJar() {
    const parts = Object.keys(jar).map(function (name) {
      return name + '=' + jar[name];
    });
    return parts.length ? parts.join('; ') : null;
  }

  /** @param {Response} res */
  function applySetCookie(res) {
    let setCookies = [];
    if (typeof res.headers.getSetCookie === 'function') setCookies = res.headers.getSetCookie();
    else {
      const single = res.headers.get('set-cookie');
      if (single) setCookies = [single];
    }
    for (const header of setCookies) {
      const first = header.split(';')[0];
      const idx = first.indexOf('=');
      if (idx === -1) continue;
      const name = first.slice(0, idx).trim();
      const value = first.slice(idx + 1).trim();
      const maxAge = /Max-Age=(\d+)/i.exec(header);
      if ((maxAge && Number(maxAge[1]) === 0) || value === '') delete jar[name];
      else jar[name] = value;
    }
  }

  /** @type {Array<{url: string, method: string, body?: unknown}>} */
  const fetchLog = [];

  /**
   * Intercept the app's relative `fetch('/api/...')` and route it directly to
   * the Bun handler, attaching the cookie jar like a browser would. Also records
   * every request for network-origin assertions.
   */
  function fetchStub(input, init) {
    const options = init || {};
    const raw = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
    const absolute = raw.startsWith('http') ? raw : 'http://localhost' + (raw.startsWith('/') ? raw : '/' + raw);
    const method = options.method || (input && input.method) || 'GET';
    const headers = Object.assign({}, options.headers || {});
    const cookie = cookieHeaderFromJar();
    if (cookie) headers.cookie = cookie;
    fetchLog.push({ url: raw, method: method, body: options.body });
    const request = new Request(absolute, {
      method: method,
      headers: headers,
      body: options.body === undefined ? undefined : options.body,
    });
    return Promise.resolve(handler(request)).then(function (res) {
      applySetCookie(res);
      return res;
    });
  }
  globalThis.fetch = fetchStub;
  win.fetch = fetchStub;

  const bootstrap = createBootstrapStub(win);
  const Chart = createChartStub();

  const loader = createAmdLoader({
    jsDir: path.join(ROOT, 'src/client/js'),
    templatesDir: opts && opts.templatesDir ? opts.templatesDir : path.join(ROOT, 'src/client/templates'),
    handlebars: HANDLEBARS,
    values: {
      chart: Chart,
      bootstrap: bootstrap,
    },
  });

  const main = loader.load('main');
  await main.start();

  /**
   * Dispatch a click on an element (bubbles like a real click).
   * @param {Element} el
   */
  function click(el) {
    if (!el) throw new Error('click(): element not found');
    if (typeof el.click === 'function') el.click();
    else el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  }

  /**
   * Set an input/select value and dispatch a change event.
   * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} el
   * @param {string} value
   */
  function change(el, value) {
    if (!el) throw new Error('change(): element not found');
    el.value = value;
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  /**
   * Type into a text input: set value and dispatch an input event.
   * @param {HTMLInputElement|HTMLTextAreaElement} el
   * @param {string} value
   */
  function type(el, value) {
    if (!el) throw new Error('type(): element not found');
    el.value = value;
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
  }

  /**
   * Set a checkbox/radio and dispatch change.
   * @param {HTMLInputElement} el
   * @param {boolean} checked
   */
  function check(el, checked) {
    if (!el) throw new Error('check(): element not found');
    el.checked = checked;
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  /**
   * Navigate the hash router and let the mounted view load.
   * @param {string} hash
   * @param {number} [waitMs]
   */
  async function goto(hash, waitMs) {
    win.location.hash = hash;
    await sleep(waitMs === undefined ? 30 : waitMs);
  }

  /**
   * Poll until `predicate()` is truthy, throwing on timeout.
   * @template T
   * @param {() => T} predicate
   * @param {{timeout?: number, interval?: number, label?: string}} [opts]
   * @returns {Promise<T>}
   */
  async function waitFor(predicate, opts) {
    const options = opts || {};
    const timeout = options.timeout === undefined ? 1500 : options.timeout;
    const interval = options.interval === undefined ? 5 : options.interval;
    const start = Date.now();
    for (;;) {
      const value = predicate();
      if (value) return value;
      if (Date.now() - start > timeout) {
        throw new Error('waitFor timed out' + (options.label ? ': ' + options.label : ''));
      }
      await sleep(interval);
    }
  }

  /** Wait for pending promises/timers to settle. */
  async function settle(ms) {
    await sleep(ms === undefined ? 20 : ms);
  }

  /**
   * Seed helper: call the real handler directly (bypasses fetchLog) and unwrap
   * the `{ data }` / `{ error }` envelope. Handy for setting up DB state.
   * @param {string} method
   * @param {string} url
   * @param {unknown} [body]
   */
  async function apiCall(method, url, body, extraHeaders) {
    const headers = Object.assign({}, extraHeaders || {});
    if (body !== undefined) headers['content-type'] = 'application/json';
    const cookie = cookieHeaderFromJar();
    if (cookie) headers.cookie = cookie;
    const res = await handler(
      new Request('http://localhost' + url, {
        method: method,
        headers: headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    );
    applySetCookie(res);
    const payload = res.status === 204 ? null : await res.json();
    if (!res.ok) {
      const err = payload && payload.error;
      throw new Error(err ? err.code + ': ' + err.message : 'HTTP ' + res.status);
    }
    return payload ? payload.data : null;
  }

  return {
    window: win,
    document: document,
    db: db,
    auth: auth,
    jar: jar,
    loader: loader,
    localStorage: win.localStorage,
    password: FIXTURE_PASSWORD,
    fixture: fixture,
    email: auth ? auth.email : defaultEmailForDb(db),
    fetchLog: fetchLog,
    Chart: Chart,
    bootstrap: bootstrap,
    apiCall: apiCall,
    $: function (selector, root) {
      return (root || document).querySelector(selector);
    },
    $$: function (selector, root) {
      return Array.prototype.slice.call((root || document).querySelectorAll(selector));
    },
    click: click,
    change: change,
    type: type,
    check: check,
    goto: goto,
    waitFor: waitFor,
    settle: settle,
  };
}
