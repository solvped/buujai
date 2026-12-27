/**
 * Capture pipeline for the screenshot CLI (`031`).
 *
 * Reuses the e2e helpers (`tests/e2e/lib/*`): its own loopback server with a
 * fresh in-memory SQLite database, real client crypto fixture/seed helpers,
 * browser invariants recorder, polling and message sanitization. The server
 * never reads `BUUJAI_DB` and never opens a file database.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startAppServer } from '../../e2e/lib/server.js';
import { attachInvariants } from '../../e2e/lib/browser.js';
import {
  assignTag,
  clientCrypto,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  seedRecord,
  seedRule,
  seedSession as seedSessionInContext,
  seedTag,
  seedTransaction,
} from '../../e2e/lib/seed.js';
import { waitFor } from '../../e2e/lib/poll.js';
import { sanitizeMessage } from '../../e2e/lib/artifacts.js';
import {
  DEMO_EMAIL,
  DEMO_NOW,
  DEMO_RULES,
  DEMO_SESSION_SIGNED_IN,
  DEMO_TAGS,
  DEMO_TRANSACTIONS,
  DEMO_USER_AGENT,
  seedDemoData,
} from './demo-data.js';
import { sceneExtraShotPath, scriptShotPath } from './paths.js';

/**
 * Format a sanitized one-line `observed:` message for page/console/API
 * problems. Never emits secrets, `data:` image URLs, base64 payloads or
 * newlines.
 * @param {unknown} message
 * @param {Iterable<string>|string[]} [secrets]
 * @returns {string}
 */
export function formatObservedLine(message, secrets = []) {
  let text = sanitizeMessage(message, secrets);
  text = text.replace(/data:image\/[^\s"'<>]*/gi, '[redacted]');
  text = text.replace(/data:image/gi, '[redacted]');
  text = text.replace(/\r?\n/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (!text) text = 'page problem';
  return 'observed: ' + text;
}

/**
 * Format the console line for one written screenshot.
 * @param {{label: string, printPath: string, browser: string, theme: string, viewport: {width: number, height: number}, fullPage?: boolean}} info
 * @returns {string}
 */
export function formatShotLine(info) {
  const suffix = info.fullPage ? ', full page' : '';
  return (
    'shot ' +
    info.label +
    ' -> ' +
    info.printPath +
    ' (' +
    info.browser +
    ', ' +
    info.theme +
    ', ' +
    info.viewport.width +
    'x' +
    info.viewport.height +
    suffix +
    ')'
  );
}

/** @param {unknown} err @returns {string} */
export function oneLineMessage(err) {
  const raw = err && err.message ? err.message : String(err);
  return String(raw).replace(/\s+/g, ' ').trim();
}

/**
 * Run a promise with a hard timeout.
 * @param {Promise<unknown>} promise
 * @param {number} ms
 * @returns {Promise<unknown>}
 */
function withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Capture timed out after ' + ms + ' ms')), ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** @param {number} ms @returns {Promise<void>} */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Resolve the effective seed mode for a capture.
 * @param {object} config parsed CLI config
 * @param {{seed?: string}|null} [scene]
 * @returns {'none'|'empty'|'demo'}
 */
export function resolveSeedMode(config, scene = null) {
  if (config.loggedOut) return 'none';
  if (scene) {
    if (config.seedExplicit) return config.seed;
    return scene.seed || 'demo';
  }
  return config.seed;
}

/**
 * Parse a fixed clock value to epoch milliseconds.
 * @param {unknown} fixedNow
 * @returns {number}
 */
function parseFixedClock(fixedNow) {
  const ms = typeof fixedNow === 'number' ? fixedNow : Date.parse(String(fixedNow));
  if (!Number.isFinite(ms)) throw new Error('Invalid fixed clock time: ' + String(fixedNow));
  return ms;
}

/**
 * Run `fn` with the process clock frozen at `fixedNow`: `Date.now()` and
 * no-argument `new Date()` return the fixed time while `new Date(arg)`,
 * `Date.parse` and `Date.UTC` behave normally. The real clock is restored in a
 * `finally` (including on throw).
 * @template T
 * @param {string|number} fixedNow
 * @param {() => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withFixedClock(fixedNow, fn) {
  const realDate = globalThis.Date;
  const fixedMs = parseFixedClock(fixedNow);
  function FixedDate(...args) {
    if (!(this instanceof FixedDate)) return new realDate(fixedMs).toString();
    if (args.length === 0) return new realDate(fixedMs);
    return new realDate(...args);
  }
  FixedDate.now = () => fixedMs;
  FixedDate.parse = realDate.parse;
  FixedDate.UTC = realDate.UTC;
  FixedDate.prototype = realDate.prototype;
  globalThis.Date = FixedDate;
  try {
    return await fn();
  } finally {
    globalThis.Date = realDate;
  }
}

/**
 * Apply the README scene session fixture to a session created under the frozen
 * demo clock: valid Firefox user agent + signed-in timestamp on the current
 * session and user row (leaving `last_seen_at`/`expires_at` as written by
 * `createSession` under the frozen clock).
 * @param {import('bun:sqlite').Database} db
 * @param {{userId: number, sessionId: number}} auth
 * @param {string} [fixedNow]
 * @returns {void}
 */
export function applyReadmeSessionFixture(db, auth, fixedNow = DEMO_NOW) {
  if (
    !auth ||
    auth.userId === undefined ||
    auth.userId === null ||
    auth.sessionId === undefined ||
    auth.sessionId === null
  ) {
    throw new Error('Cannot apply the README session fixture without a seeded session');
  }
  db.query('UPDATE sessions SET user_agent = ?, created_at = ? WHERE id = ?').run(
    DEMO_USER_AGENT,
    DEMO_SESSION_SIGNED_IN,
    auth.sessionId
  );
  db.query('UPDATE users SET created_at = ?, last_active_at = ? WHERE id = ?').run(
    DEMO_SESSION_SIGNED_IN,
    fixedNow,
    auth.userId
  );
}

/**
 * Run one capture (route, script or scene) with a fresh server, database,
 * browser context and page. Never throws on page problems; only throws when
 * the capture itself fails (navigation/wait/screenshot/script error). Any
 * recorder observations are passed to `onObserved` as sanitized lines.
 *
 * Scene captures with a `fixedNow` (or the `opts.fixedNow` override) freeze the
 * process and page clocks and apply the README session fixture; route/script
 * captures and scenes without `fixedNow` keep the real clock.
 *
 * @param {{
 *   browser: import('playwright').Browser,
 *   config: object,
 *   target: object,
 *   onShot?: (info: object) => void,
 *   onObserved?: (line: string) => void,
 *   fixedNow?: string|null,
 * }} opts
 * @returns {Promise<void>}
 */
export async function runCapture(opts) {
  const scene = opts.target && opts.target.mode === 'scene' ? opts.target.scene : null;
  const sceneFixedNow = scene
    ? opts.fixedNow !== undefined
      ? opts.fixedNow
      : scene.fixedNow
    : null;
  if (sceneFixedNow) {
    return withFixedClock(sceneFixedNow, () => runCaptureWithClock(opts, sceneFixedNow));
  }
  return runCaptureWithClock(opts, null);
}

/**
 * @param {object} opts
 * @param {string|null} fixedNow
 * @returns {Promise<void>}
 */
async function runCaptureWithClock(opts, fixedNow) {
  const { browser, config, target } = opts;
  const onShot = typeof opts.onShot === 'function' ? opts.onShot : () => {};
  const onObserved = typeof opts.onObserved === 'function' ? opts.onObserved : () => {};

  const secrets = new Set();
  const trackSecret = (value) => {
    if (typeof value === 'string' && value.length >= 3) secrets.add(value);
  };
  trackSecret(FIXED_SECRET_KEY);
  trackSecret(clientCrypto.formatSecretKey(FIXED_SECRET_KEY));
  trackSecret(FIXTURE_PASSWORD);

  function trackSeededFields(fields) {
    if (!fields || typeof fields !== 'object') return;
    for (const key of ['title', 'name', 'pattern', 'filename']) {
      if (typeof fields[key] === 'string' && fields[key].length > 0) trackSecret(fields[key]);
    }
  }

  function trackDemoPlaintext() {
    for (const tag of DEMO_TAGS) trackSecret(tag.name);
    for (const rule of DEMO_RULES) trackSecret(rule.pattern);
    for (const tx of DEMO_TRANSACTIONS) trackSecret(tx.title);
  }

  let app = null;
  let context = null;
  let page = null;
  let recorder = null;
  let failure = null;

  try {
    app = await startAppServer();
    const contextOptions = {
      viewport: { width: config.viewport.width, height: config.viewport.height },
      locale: 'en-US',
      timezoneId: 'UTC',
      colorScheme: config.theme,
      reducedMotion: 'reduce',
      acceptDownloads: true,
    };
    context = await browser.newContext(contextOptions);
    try {
      await context.addInitScript((theme) => {
        try {
          window.localStorage.setItem('buujai.theme.v1', theme);
        } catch {
          /* storage unavailable on this document */
        }
      }, config.theme);
    } catch {
      /* init script is best effort */
    }
    if (fixedNow) {
      try {
        await context.addInitScript((fixedIso) => {
          try {
            const RealDate = Date;
            const fixedMs = RealDate.parse(fixedIso);
            function FixedDate(...args) {
              if (!(this instanceof FixedDate)) return new RealDate(fixedMs).toString();
              if (args.length === 0) return new RealDate(fixedMs);
              return new RealDate(...args);
            }
            FixedDate.now = function () {
              return fixedMs;
            };
            FixedDate.parse = RealDate.parse;
            FixedDate.UTC = RealDate.UTC;
            FixedDate.prototype = RealDate.prototype;
            window.Date = FixedDate;
          } catch {
            /* leave the real clock */
          }
        }, fixedNow);
      } catch {
        /* clock init script is best effort */
      }
    }
    page = await context.newPage();
    if (typeof page.setDefaultTimeout === 'function') page.setDefaultTimeout(config.timeout);
    recorder = attachInvariants(page, { baseURL: app.baseURL });

    const state = {
      db: app.db,
      baseURL: app.baseURL,
      page,
      context,
      browser,
    };

    const wrappedSeedTag = async (targetArg, name, color) => {
      trackSecret(name);
      return seedTag(targetArg, name, color);
    };
    const wrappedSeedRule = async (targetArg, fields) => {
      trackSeededFields(fields);
      return seedRule(targetArg, fields);
    };
    const wrappedSeedTransaction = async (targetArg, fields) => {
      trackSeededFields(fields);
      return seedTransaction(targetArg, fields);
    };
    const wrappedSeedRecord = async (targetArg, kind, fields, options) => {
      trackSeededFields(fields);
      return seedRecord(targetArg, kind, fields, options);
    };

    async function seedSession(seedOpts = {}) {
      const result = await seedSessionInContext(state, seedOpts);
      if (result && result.auth) {
        trackSecret(result.auth.token);
        trackSecret(result.auth.cookie);
      }
      if (seedOpts && seedOpts.password) trackSecret(seedOpts.password);
      if (result && result.fixture) {
        trackSecret(result.fixture.secretKey);
        trackSecret(clientCrypto.formatSecretKey(result.fixture.secretKey));
        if (result.fixture.dekBytes) {
          trackSecret(result.fixture.dekBytes);
          try {
            trackSecret(clientCrypto.bytesToHex(clientCrypto.base64ToBytes(result.fixture.dekBytes)));
          } catch {
            /* ignore */
          }
        }
      }
      return result;
    }

    async function open(hash = '') {
      await page.goto(app.baseURL + '/' + hash, {
        waitUntil: 'load',
        timeout: config.timeout,
      });
    }

    async function waitForTarget(targetArg, description, waitOpts = {}) {
      const timeout = waitOpts.timeout === undefined ? 5000 : waitOpts.timeout;
      const interval = waitOpts.interval === undefined ? 50 : waitOpts.interval;
      if (targetArg && typeof targetArg.isVisible === 'function') {
        await waitFor(() => targetArg.isVisible(), description, { timeout, interval });
        return targetArg;
      }
      if (typeof targetArg === 'string') {
        const locator = page.locator(targetArg);
        await waitFor(() => locator.isVisible(), description, { timeout, interval });
        return locator;
      }
      if (typeof targetArg === 'function') {
        return waitFor(
          async () => page.evaluate(targetArg, waitOpts.arg),
          description,
          { timeout, interval }
        );
      }
      throw new Error('waitFor target must be a locator, selector or page predicate');
    }

    async function writeScreenshot(file, fullPage) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await page.screenshot({ path: file, fullPage: !!fullPage, timeout: config.timeout });
    }

    function emitShot(label, file, fullPage) {
      onShot({
        label,
        file,
        browser: config.browser,
        theme: config.theme,
        viewport: { width: config.viewport.width, height: config.viewport.height },
        fullPage: !!fullPage,
      });
    }

    async function screenshot(name, shotOpts = {}) {
      const fullPage =
        shotOpts && shotOpts.fullPage !== undefined ? !!shotOpts.fullPage : !!target.fullPage;
      if (target.mode === 'script') {
        const file = scriptShotPath({ scriptId: target.scriptId, name, outDir: target.outDir });
        await writeScreenshot(file, fullPage);
        emitShot(target.scriptId + ':' + name, file, fullPage);
        return file;
      }
      if (target.mode === 'scene') {
        const file = sceneExtraShotPath({
          sceneId: target.scene.id,
          name,
          outDir: target.outDir,
        });
        await writeScreenshot(file, fullPage);
        emitShot(target.scene.id + ':' + name, file, fullPage);
        return file;
      }
      throw new Error('ctx.screenshot is not available in route mode');
    }

    const ctx = {
      state,
      page,
      context,
      browser,
      seedSession,
      seed: {
        seedTag: wrappedSeedTag,
        seedRule: wrappedSeedRule,
        seedTransaction: wrappedSeedTransaction,
        assignTag,
        seedRecord: wrappedSeedRecord,
      },
      seedTag: wrappedSeedTag,
      seedRule: wrappedSeedRule,
      seedTransaction: wrappedSeedTransaction,
      assignTag,
      seedRecord: wrappedSeedRecord,
      open,
      waitFor: waitForTarget,
      screenshot,
      assert,
      timeout: config.timeout,
    };

    // --- Seeding -----------------------------------------------------------
    const seedMode = resolveSeedMode(config, target.scene || null);
    if (seedMode !== 'none') {
      const seeded = await seedSession({ email: DEMO_EMAIL });
      if (fixedNow && seeded && seeded.auth) {
        applyReadmeSessionFixture(app.db, seeded.auth, fixedNow);
      }
      if (seedMode === 'demo') {
        trackDemoPlaintext();
        await seedDemoData(app.db);
      }
    }

    // --- Mode execution ----------------------------------------------------
    if (target.mode === 'route') {
      await open(target.hash);
      await waitFor(
        () =>
          page.evaluate(() => {
            const els = Array.from(document.querySelectorAll('#app, .auth-panel'));
            return els.some((el) => {
              const rect = el.getBoundingClientRect();
              const style = getComputedStyle(el);
              return (
                style.display !== 'none' &&
                style.visibility !== 'hidden' &&
                rect.width > 0 &&
                rect.height > 0
              );
            });
          }),
        'app shell or auth panel visible',
        { timeout: 10000, interval: 50 }
      );
      try {
        await page.waitForLoadState('networkidle', { timeout: 10000 });
      } catch {
        /* investigation must capture stalled pages too */
      }
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
          })
      );
      if (config.waitFor) {
        await waitForTarget(page.locator(config.waitFor), 'selector ' + config.waitFor, {
          timeout: config.timeout,
        });
      }
      if (config.waitMs > 0) await sleep(config.waitMs);
      await writeScreenshot(target.outFile, target.fullPage);
      emitShot(target.label, target.outFile, target.fullPage);
    } else if (target.mode === 'scene') {
      await withTimeout(
        Promise.resolve().then(() => target.scene.run(ctx)),
        config.timeout
      );
      await writeScreenshot(target.canonicalPath, false);
      emitShot(target.scene.id, target.canonicalPath, false);
    } else if (target.mode === 'script') {
      await withTimeout(
        Promise.resolve().then(() => target.script.run(ctx)),
        config.timeout
      );
    } else {
      throw new Error('Unknown capture mode: ' + String(target.mode));
    }
  } catch (err) {
    failure = err;
  } finally {
    if (recorder) {
      try {
        const violations = recorder.check();
        for (const violation of violations) {
          onObserved(formatObservedLine(violation, Array.from(secrets)));
        }
      } catch {
        /* observation is best effort */
      }
    }
    if (context) {
      try {
        await context.close();
      } catch {
        /* ignore close errors */
      }
    }
    if (app) {
      try {
        await app.close();
      } catch {
        /* ignore close errors */
      }
    }
  }

  if (failure) {
    const message = sanitizeMessage(oneLineMessage(failure), Array.from(secrets));
    throw new Error(message || 'capture failed');
  }
}
