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
import { createFakeAuthenticator, getSeededCredentials } from './webauthn-fixtures.js';
import {
  defaultEmailForDb,
  ensureFixtureVault,
  fixtureForDb,
  migrationPending,
  readVaultRow,
  writeFixtureDeviceKey,
  seedTrustedDeviceRow,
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
  /** @type {Set<object>} */
  const shownModals = new Set();
  function Modal(el) {
    this.el = el;
    this.shown = false;
    this.backdrop = null;
  }
  Modal.prototype.show = function () {
    this.shown = true;
    this.el.classList.add('show');
    if (!this.backdrop) {
      const doc = win.document;
      if (doc && doc.body) {
        const backdrop = doc.createElement('div');
        backdrop.className = 'modal-backdrop fade show';
        doc.body.appendChild(backdrop);
        this.backdrop = backdrop;
        doc.body.classList.add('modal-open');
      }
    }
    shownModals.add(this);
  };
  Modal.prototype.hide = function () {
    this.shown = false;
    this.el.classList.remove('show');
    if (this.backdrop && this.backdrop.parentNode) {
      this.backdrop.parentNode.removeChild(this.backdrop);
    }
    this.backdrop = null;
    shownModals.delete(this);
    const doc = win.document;
    if (shownModals.size === 0 && doc && doc.body) {
      doc.body.classList.remove('modal-open');
    }
    this.el.dispatchEvent(new win.Event('hidden.bs.modal'));
  };

  function Toast(el, options) {
    this.el = el;
    this.options = options || {};
    Toast.instances.push(this);
  }
  Toast.instances = [];
  Toast.prototype.show = function () {
    this.shown = true;
    this.el.classList.add('show');
  };
  Toast.prototype.hide = function () {
    this.shown = false;
    this.el.classList.remove('show');
    this.el.dispatchEvent(new win.Event('hidden.bs.toast'));
  };

  // Dropdown test double (036): a per-element handle so `row-actions.js` can
  // call `Dropdown.getInstance(toggle)` and `hide()` without real Popper.
  /** @type {WeakMap<Element, object>} */
  const dropdownInstances = new WeakMap();

  function Dropdown(el) {
    this.el = el;
    this.hideCalls = 0;
    this.showCalls = 0;
    dropdownInstances.set(el, this);
  }
  Dropdown.prototype.menu = function () {
    const el = this.el;
    if (!el) return null;
    const root = typeof el.closest === 'function' ? el.closest('.dropdown') : null;
    if (root) return root.querySelector('.dropdown-menu');
    if (el.parentElement) return el.parentElement.querySelector('.dropdown-menu');
    return null;
  };
  Dropdown.prototype.show = function () {
    this.showCalls++;
    const menu = this.menu();
    if (menu) menu.classList.add('show');
    if (this.el && this.el.setAttribute) this.el.setAttribute('aria-expanded', 'true');
  };
  Dropdown.prototype.hide = function () {
    this.hideCalls++;
    const menu = this.menu();
    if (menu) menu.classList.remove('show');
    if (this.el && this.el.setAttribute) this.el.setAttribute('aria-expanded', 'false');
  };
  Dropdown.prototype.toggle = function () {
    const menu = this.menu();
    if (menu && menu.classList.contains('show')) this.hide();
    else this.show();
  };
  Dropdown.getInstance = function (el) {
    if (!el) return null;
    const existing = dropdownInstances.get(el);
    if (existing) return existing;
    return new Dropdown(el);
  };
  Dropdown.getOrCreateInstance = function (el) {
    return Dropdown.getInstance(el);
  };

  // Data-attribute driven open/close (the subset the views rely on).
  if (win.document && typeof win.document.addEventListener === 'function') {
    win.document.addEventListener('click', function (event) {
      const target = event && event.target;
      if (!target || typeof target.closest !== 'function') return;
      const toggle = target.closest('[data-bs-toggle="dropdown"]');
      if (!toggle) return;
      Dropdown.getInstance(toggle).toggle();
    });
  }

  return { Modal, Toast, Dropdown };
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

/** @type {WeakMap<Storage, Map<string, object>>} */
const deviceStoreProfiles = new WeakMap();

function profileForStorage(storage) {
  let profile = deviceStoreProfiles.get(storage);
  if (!profile) {
    profile = new Map();
    deviceStoreProfiles.set(storage, profile);
  }
  return profile;
}

function isValidFakeDekKey(key) {
  if (!key || typeof key !== 'object') return false;
  const algorithm = key.algorithm;
  if (!algorithm || algorithm.name !== 'AES-GCM' || algorithm.length !== 256) return false;
  if (typeof key.extractable !== 'boolean' || key.extractable !== false) return false;
  if (!Array.isArray(key.usages)) return false;
  return key.usages.indexOf('encrypt') !== -1 && key.usages.indexOf('decrypt') !== -1;
}

/**
 * Injected fake `components/device-key-store` for happy-dom (no IndexedDB):
 * a per-localStorage-profile Map holding real CryptoKey objects, with the same
 * marker/save/load/clear contract as the real module.
 * @param {Storage|null} storage
 * @param {{supported?: boolean}} [opts]
 */
function createFakeDeviceStore(storage, opts) {
  const supported = !(opts && opts.supported === false);
  const profile = storage ? profileForStorage(storage) : new Map();
  const fingerprintRe = /^[0-9a-f]{64}$/;
  let failSave = false;
  let failClear = false;
  let failLoad = false;

  function removeStoredHint() {
    if (!storage) return;
    try {
      storage.removeItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  function readStoredHint() {
    if (!storage) return null;
    let raw;
    try {
      raw = storage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY);
    } catch {
      return null;
    }
    if (!raw) return null;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (!clientCrypto.isValidRememberedAccount(parsed)) {
      removeStoredHint();
      return null;
    }
    return {
      version: parsed.version,
      email: parsed.email,
      vaultFingerprint: parsed.vaultFingerprint,
    };
  }

  function getMarker() {
    if (!storage) return null;
    let raw;
    try {
      raw = storage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
    } catch {
      return null;
    }
    if (!raw) {
      removeStoredHint();
      return null;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (!clientCrypto.isValidDeviceMarker(parsed)) {
      try {
        storage.removeItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
      } catch {
        /* ignore */
      }
      removeStoredHint();
      return null;
    }
    return {
      version: parsed.version,
      deviceId: parsed.deviceId,
      vaultFingerprint: parsed.vaultFingerprint,
    };
  }

  function hasMarker() {
    return getMarker() !== null;
  }

  function hasLegacyMarker() {
    if (!storage) return false;
    try {
      if (storage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY)) return true;
      if (storage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)) return true;
    } catch {
      return false;
    }
    return false;
  }

  function getRememberedAccount() {
    if (!storage) return null;
    const marker = getMarker();
    if (!marker) return null;
    const hint = readStoredHint();
    if (!hint) return null;
    if (hint.vaultFingerprint !== marker.vaultFingerprint) {
      clear();
      return null;
    }
    return { email: hint.email, vaultFingerprint: hint.vaultFingerprint };
  }

  function getRememberedEmail() {
    const account = getRememberedAccount();
    return account ? account.email : null;
  }

  function rememberEmail(email, vaultFingerprint) {
    if (!storage) return false;
    if (typeof vaultFingerprint !== 'string' || !fingerprintRe.test(vaultFingerprint)) return false;
    const hint = clientCrypto.createRememberedAccount(email, vaultFingerprint);
    if (!hint) return false;
    const marker = getMarker();
    if (!marker || marker.vaultFingerprint !== vaultFingerprint) return false;
    try {
      storage.setItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY, JSON.stringify(hint));
    } catch {
      return false;
    }
    return true;
  }

  function clear() {
    if (failClear) return Promise.resolve(false);
    let ok = true;
    if (storage) {
      const keys = [
        clientCrypto.TRUSTED_DEVICE_STORAGE_KEY,
        clientCrypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY,
        clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY,
        clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY,
      ];
      for (const key of keys) {
        try {
          storage.removeItem(key);
        } catch {
          ok = false;
        }
      }
    }
    profile.delete('vault');
    return Promise.resolve(ok);
  }

  function save(dekKey, vaultFingerprint, deviceId, email) {
    if (!supported || failSave) return Promise.resolve(false);
    if (!isValidFakeDekKey(dekKey)) return Promise.resolve(false);
    if (typeof vaultFingerprint !== 'string' || !fingerprintRe.test(vaultFingerprint)) {
      return Promise.resolve(false);
    }
    if (!clientCrypto.isValidDeviceId(deviceId)) return Promise.resolve(false);
    if (!storage) return Promise.resolve(false);
    profile.set('vault', {
      version: 3,
      deviceId: deviceId,
      vaultFingerprint: vaultFingerprint,
      dekKey: dekKey,
    });
    try {
      storage.setItem(
        clientCrypto.TRUSTED_DEVICE_STORAGE_KEY,
        JSON.stringify({ version: 3, deviceId: deviceId, vaultFingerprint: vaultFingerprint })
      );
    } catch {
      profile.delete('vault');
      return Promise.resolve(false);
    }
    if (email !== undefined && email !== null && email !== '') {
      const hint = clientCrypto.createRememberedAccount(email, vaultFingerprint);
      if (hint) {
        try {
          storage.setItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY, JSON.stringify(hint));
        } catch {
          removeStoredHint();
        }
      } else {
        removeStoredHint();
      }
    } else {
      const existingHint = readStoredHint();
      if (existingHint && existingHint.vaultFingerprint !== vaultFingerprint) {
        removeStoredHint();
      }
    }
    return Promise.resolve(true);
  }

  function load(vaultFingerprint, deviceId) {
    if (!supported || failLoad) {
      return clear().then(() => null);
    }
    const marker = getMarker();
    if (!marker) {
      return clear().then(() => null);
    }
    if (
      typeof vaultFingerprint !== 'string' ||
      !fingerprintRe.test(vaultFingerprint) ||
      !clientCrypto.isValidDeviceId(deviceId) ||
      marker.vaultFingerprint !== vaultFingerprint ||
      marker.deviceId !== deviceId
    ) {
      return clear().then(() => null);
    }
    const record = profile.get('vault');
    if (
      !record ||
      record.version !== 3 ||
      record.deviceId !== marker.deviceId ||
      record.vaultFingerprint !== marker.vaultFingerprint ||
      !isValidFakeDekKey(record.dekKey)
    ) {
      return clear().then(() => null);
    }
    return Promise.resolve(record.dekKey);
  }

  return {
    isSupported: function () {
      return supported;
    },
    hasMarker: hasMarker,
    hasLegacyMarker: hasLegacyMarker,
    getMarker: getMarker,
    getRememberedAccount: getRememberedAccount,
    getRememberedEmail: getRememberedEmail,
    rememberEmail: rememberEmail,
    save: save,
    load: load,
    clear: clear,
    // Test-only inspection helpers.
    getRecord: function () {
      const record = profile.get('vault');
      if (!record) return null;
      return {
        version: record.version,
        deviceId: record.deviceId,
        vaultFingerprint: record.vaultFingerprint,
        dekKey: record.dekKey,
      };
    },
    hasKey: function () {
      const record = profile.get('vault');
      return !!record && isValidFakeDekKey(record.dekKey);
    },
    deleteKey: function () {
      profile.delete('vault');
    },
    setFailSave: function (value) {
      failSave = !!value;
    },
    setFailClear: function (value) {
      failClear = !!value;
    },
    setFailLoad: function (value) {
      failLoad = !!value;
    },
  };
}

/** @param {number} ms */
export function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

/** @type {object|null} */
let activeEnv = null;

/**
 * Tear down the previous happy-dom environment before a new one takes over
 * the shared `globalThis` browser globals. App timers/interval watchers and
 * pending happy-dom tasks (e.g. its deferred `hashchange` dispatch) keep
 * running otherwise and would resolve against the next env's `window`.
 * @param {object|null} env
 */
function disposeEnv(env) {
  if (!env) return;
  try {
    var router = env.loader.load('router');
    if (router && typeof router.stopWatcher === 'function') router.stopWatcher();
  } catch {
    /* ignore */
  }
  try {
    var idle = env.loader.load('components/idle');
    if (idle && typeof idle.stop === 'function') idle.stop();
  } catch {
    /* ignore */
  }
  try {
    // Each env owns a fresh Window/history; clear any modal sentinel state
    // before aborting deferred tasks (hashchange/popstate) on the old window.
    if (
      env.window &&
      env.window.history &&
      typeof env.window.history.replaceState === 'function' &&
      env.window.location
    ) {
      env.window.history.replaceState(null, '', env.window.location.href);
    }
  } catch {
    /* ignore */
  }
  try {
    if (env.window && env.window.happyDOM) env.window.happyDOM.abort();
  } catch {
    /* ignore */
  }
}

/**
 * Real browsers never fire `hashchange` for `history.pushState` or
 * `replaceState`, but happy-dom does, from a timer. That late event can cancel
 * work started in the meantime (e.g. a running Undo), so swallow it. Call this
 * before the app adds its own listeners.
 * @param {Window} win
 */
function matchBrowserHistoryEvents(win) {
  const silent = new Set();
  const key = (oldURL, newURL) => oldURL + ' ' + newURL;

  win.addEventListener('hashchange', (event) => {
    if (silent.delete(key(event.oldURL, event.newURL))) event.stopImmediatePropagation();
  });

  for (const method of ['pushState', 'replaceState']) {
    const original = win.history[method].bind(win.history);
    win.history[method] = (...args) => {
      const oldURL = win.location.href;
      const oldHash = win.location.hash;
      original(...args);
      if (win.location.hash !== oldHash) silent.add(key(oldURL, win.location.href));
    };
  }
}

/**
 * Create a fresh app environment (one per test).
 * @param {{hash?: string, db?: object, templatesDir?: string, auth?: boolean, requestLimits?: object, width?: number, matchMediaDark?: boolean}} [opts]
 *   `hash` starts the router at a route (avoids the reports default redirect),
 *   `db` reuses an existing database (simulates reloading the page against the
 *   same server), `templatesDir` points the template loader at another folder,
 *   `auth: false` boots unauthenticated (no seeded user/session/cookie),
 *   `requestLimits` customizes the general request limiter (disabled by
 *   default for the harness; pass `{ enabled: true, ... }` to opt in),
 *   `width` sets the viewport width driving `matchMedia` (default `1024`),
 *   `matchMediaDark` drives `prefers-color-scheme: dark`.
 */
export async function createEnv(opts) {
  disposeEnv(activeEnv);
  activeEnv = null;
  const startHash = opts && opts.hash ? opts.hash : '';
  const win = new Window({ url: 'http://localhost/' + startHash });
  matchBrowserHistoryEvents(win);
  const parsedWidth = opts && opts.width !== undefined ? Number(opts.width) : 1024;
  let viewportWidth = Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : 1024;
  const prefersDark = !!(opts && opts.matchMediaDark);

  function applyViewportWidth(width) {
    viewportWidth = width;
    for (const key of ['innerWidth', 'outerWidth']) {
      try {
        win[key] = width;
      } catch {
        /* try defineProperty below */
      }
      if (win[key] !== width) {
        try {
          Object.defineProperty(win, key, { value: width, configurable: true, writable: true });
        } catch {
          // ignore read-only window dimensions
        }
      }
    }
  }
  applyViewportWidth(viewportWidth);

  /**
   * Evaluate the subset of media queries the app uses: width features against
   * the env viewport width, `prefers-color-scheme: dark` from
   * `matchMediaDark`, and everything else false.
   * @param {string} query
   * @returns {boolean}
   */
  function evaluateMediaQuery(query) {
    const parts = String(query == null ? '' : query)
      .split(/\s+and\s+/i)
      .map((part) => part.trim())
      .filter(Boolean);
    if (!parts.length) return false;
    let result = true;
    for (const part of parts) {
      const widthMatch = /^\(\s*(min|max)-width\s*:\s*([0-9.]+)px\s*\)$/i.exec(part);
      if (widthMatch) {
        const limit = parseFloat(widthMatch[2]);
        const ok =
          widthMatch[1].toLowerCase() === 'max'
            ? viewportWidth <= limit
            : viewportWidth >= limit;
        result = result && ok;
        continue;
      }
      if (/^\(\s*prefers-color-scheme\s*:\s*dark\s*\)$/i.test(part)) {
        result = result && prefersDark;
        continue;
      }
      result = false;
    }
    return result;
  }

  /** @type {Array<object>} */
  const mediaQueryLists = [];
  win.matchMedia = function (query) {
    const media = String(query == null ? '' : query);
    const listeners = new Set();
    const mql = {
      matches: evaluateMediaQuery(media),
      media: media,
      onchange: null,
      addEventListener: function (type, listener) {
        if (type === 'change' && listener) listeners.add(listener);
      },
      removeEventListener: function (type, listener) {
        if (type === 'change' && listener) listeners.delete(listener);
      },
      addListener: function (listener) {
        if (listener) listeners.add(listener);
      },
      removeListener: function (listener) {
        if (listener) listeners.delete(listener);
      },
      dispatchEvent: function (event) {
        if (typeof this.onchange === 'function') this.onchange(event);
        listeners.forEach((listener) => {
          if (typeof listener === 'function') listener.call(mql, event);
          else if (listener && typeof listener.handleEvent === 'function') listener.handleEvent(event);
        });
        return true;
      },
    };
    mediaQueryLists.push(mql);
    return mql;
  };

  /**
   * Resize the simulated viewport and synchronously fire `change` on every
   * registered media query whose match state changed.
   * @param {number} width
   */
  function setViewportWidth(width) {
    const nextWidth = Number(width);
    if (!Number.isFinite(nextWidth) || nextWidth <= 0) return;
    applyViewportWidth(nextWidth);
    for (const mql of mediaQueryLists) {
      const nextMatches = evaluateMediaQuery(mql.media);
      if (nextMatches === mql.matches) continue;
      mql.matches = nextMatches;
      const event = { type: 'change', matches: nextMatches, media: mql.media, target: mql };
      mql.dispatchEvent(event);
    }
  }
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

  const deviceStore = createFakeDeviceStore(win.localStorage, {
    supported: !(opts && opts.deviceStoreSupported === false),
  });

  const db = opts && opts.db ? opts.db : openDatabase(':memory:');
  const authenticator = createFakeAuthenticator(win, {
    unsupported: !!(opts && opts.webauthn === false),
    credentials: getSeededCredentials(db),
    install: false,
  });
  authenticator.install();
  const seedAuthenticated = !(opts && opts.auth === false);
  let auth = null;
  if (seedAuthenticated) {
    let seedEmail = opts && opts.email ? opts.email : undefined;
    if (!seedEmail) {
      const existing = db.query('SELECT email FROM users ORDER BY id LIMIT 1').get();
      if (existing && existing.email) seedEmail = existing.email;
    }
    auth = seedAuth(db, {
      email: seedEmail,
      passwordHash: await fixturePasswordHash(),
      userAgent: win.navigator.userAgent,
    });
  }

  // Seed a fixture v3 vault + trusted-device record for standard authenticated
  // browser tests (opt out with `vault: false` / `trustedDevice: false`).
  let fixture = null;
  if (seedAuthenticated && !(opts && opts.vault === false) && !migrationPending(db)) {
    const ownerId = auth ? auth.userId : undefined;
    if (readVaultRow(db, ownerId)) {
      fixture = await fixtureForDb(db, ownerId);
    } else {
      fixture = await ensureFixtureVault(db, {
        email: auth ? auth.email : defaultEmailForDb(db),
        userId: ownerId,
      });
    }
    if (
      fixture &&
      !(opts && (opts.trustedDevice === false || opts.seedTrustedDevice === false)) &&
      !(opts && opts.storage)
    ) {
      try {
        const existingMarker = win.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
        const existingLegacy = win.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY);
        if (!existingMarker && !existingLegacy) {
          const deviceId = clientCrypto.generateDeviceId();
          seedTrustedDeviceRow(db, {
            userId: auth ? auth.userId : undefined,
            email: auth ? auth.email : defaultEmailForDb(db),
            deviceId: deviceId,
            userAgent: win.navigator.userAgent,
            sessionId: auth ? auth.sessionId : undefined,
          });
          await writeFixtureDeviceKey(deviceStore, fixture, auth ? auth.email : undefined, deviceId);
        }
      } catch {
        /* storage unavailable */
      }
    }
  }

  const requestLimits = opts && opts.requestLimits != null ? opts.requestLimits : { enabled: false };
  const handler = createFetchHandler(db, { requestLimits: requestLimits });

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
    if (!headers['user-agent'] && !headers['User-Agent']) {
      try {
        if (win.navigator && typeof win.navigator.userAgent === 'string' && win.navigator.userAgent) {
          headers['user-agent'] = win.navigator.userAgent;
        }
      } catch {
        /* ignore */
      }
    }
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
      'components/device-key-store': deviceStore,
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
   * Simulate browser Back through happy-dom's history (same `popstate` path a
   * real browser fires), then let deferred `hashchange` events run.
   * @param {number} [waitMs]
   */
  async function back(waitMs) {
    win.history.back();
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

  const env = {
    window: win,
    document: document,
    db: db,
    auth: auth,
    jar: jar,
    loader: loader,
    localStorage: win.localStorage,
    deviceStore: deviceStore,
    password: FIXTURE_PASSWORD,
    fixture: fixture,
    email: auth ? auth.email : defaultEmailForDb(db),
    authenticator: authenticator,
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
    back: back,
    waitFor: waitFor,
    settle: settle,
    setViewportWidth: setViewportWidth,
  };
  activeEnv = env;
  return env;
}
