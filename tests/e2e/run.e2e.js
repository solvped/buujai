/**
 * Project-local Playwright e2e runner (`015`, `bun run e2e`).
 *
 * Self-contained: starts a loopback Bun server with a fresh in-memory SQLite
 * database per scenario, runs headless Firefox by default from
 * `tmp/pw-browsers`, asserts automatic browser invariants, writes artifacts
 * under `tmp/e2e-results/<runId>/` and never touches `buujai.sqlite`.
 *
 * Named `*.e2e.js` so `bun test` does not collect it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { parseArgs, UsageError, USAGE_EXIT_CODE } from './lib/args.js';
import { startAppServer } from './lib/server.js';
import {
  clientCrypto,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  seedRecord,
  seedRule,
  seedSession as seedSessionInContext,
  seedTag,
  seedTransaction,
  assignTag,
} from './lib/seed.js';
import {
  ROOT,
  attachInvariants,
  createScenarioContext,
  launchBrowser,
} from './lib/browser.js';
import {
  buildSummary,
  createRunId,
  ensureRunDir,
  formatFinalLine,
  formatScenarioLine,
  repoRelativePath,
  writeArtifacts,
} from './lib/artifacts.js';
import { waitFor } from './lib/poll.js';

export const DEFAULT_SCENARIOS_DIR = path.join(ROOT, 'tests', 'e2e', 'scenarios');
export const DEFAULT_OUT_DIR = path.join(ROOT, 'tmp', 'e2e-results');

/**
 * Discover sorted `*.e2e.js` scenario modules.
 * @param {string} [dir]
 * @returns {Promise<Array<{id: string, title: string, run: Function, file: string}>>}
 * @throws {UsageError} invalid module or duplicate ids
 */
export async function discoverScenarios(dir = DEFAULT_SCENARIOS_DIR) {
  const entries = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.e2e.js'))
    .sort();
  const scenarios = [];
  const seen = new Map();
  for (const name of entries) {
    const file = path.join(dir, name);
    const mod = await import(pathToFileURL(file).href);
    const scenario = mod.default;
    if (
      !scenario ||
      typeof scenario.id !== 'string' ||
      typeof scenario.run !== 'function'
    ) {
      throw new UsageError('Invalid scenario module: ' + name);
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scenario.id)) {
      throw new UsageError('Scenario id must be kebab-case: "' + scenario.id + '" (' + name + ')');
    }
    if (seen.has(scenario.id)) {
      throw new UsageError(
        'Duplicate scenario id "' + scenario.id + '" in ' + seen.get(scenario.id) + ' and ' + name
      );
    }
    seen.set(scenario.id, name);
    scenarios.push({
      id: scenario.id,
      title: String(scenario.title || ''),
      run: scenario.run,
      browsers: Array.isArray(scenario.browsers) ? scenario.browsers.map(String) : null,
      file,
    });
  }
  return scenarios;
}

/**
 * Run one scenario promise with a hard timeout.
 * @param {Promise<unknown>} promise
 * @param {number} ms
 * @returns {Promise<unknown>}
 */
function withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Scenario timed out after ' + ms + ' ms')), ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Build the scenario context (`ctx`) for one isolated server/context/page.
 */
function buildContext(opts) {
  const { scenario, app, page, context, browser, runDir, recorder, config, secrets } = opts;
  const state = { db: app.db, baseURL: app.baseURL, page, context, browser, runDir };

  function trackSecret(value) {
    if (typeof value === 'string' && value.length >= 3) secrets.add(value);
  }

  function trackSeededFields(target, fields) {
    if (!fields || typeof fields !== 'object') return;
    for (const key of ['title', 'name', 'pattern', 'filename', 'comment']) {
      if (typeof fields[key] === 'string' && fields[key].length > 0) trackSecret(fields[key]);
    }
  }

  const wrappedSeedTag = async (target, name, color) => {
    trackSecret(name);
    return seedTag(target, name, color);
  };
  const wrappedSeedRule = async (target, fields) => {
    trackSeededFields(target, fields);
    return seedRule(target, fields);
  };
  const wrappedSeedTransaction = async (target, fields) => {
    trackSeededFields(target, fields);
    return seedTransaction(target, fields);
  };
  const wrappedSeedRecord = async (target, kind, fields, options) => {
    trackSeededFields(target, fields);
    return seedRecord(target, kind, fields, options);
  };

  async function seedSession(seedOpts = {}) {
    const result = await seedSessionInContext(state, seedOpts);
    if (result.auth) {
      trackSecret(result.auth.token);
      trackSecret(result.auth.cookie);
    }
    if (seedOpts && seedOpts.password) trackSecret(seedOpts.password);
    if (result.fixture) {
      trackSecret(result.fixture.secretKey);
      trackSecret(clientCrypto.formatSecretKey(result.fixture.secretKey));
      if (result.fixture.dekBytes) {
        trackSecret(result.fixture.dekBytes);
        try {
          trackSecret(
            clientCrypto.bytesToHex(clientCrypto.base64ToBytes(result.fixture.dekBytes))
          );
        } catch {
          /* ignore */
        }
      }
    }
    return result;
  }

  async function open(hash = '') {
    await page.goto(app.baseURL + '/' + hash, { waitUntil: 'load' });
  }

  async function waitForTarget(target, description, waitOpts = {}) {
    const timeout = waitOpts.timeout === undefined ? 5000 : waitOpts.timeout;
    const interval = waitOpts.interval === undefined ? 50 : waitOpts.interval;
    if (target && typeof target.isVisible === 'function') {
      await waitFor(() => target.isVisible(), description, { timeout, interval });
      return target;
    }
    if (typeof target === 'string') {
      const locator = page.locator(target);
      await waitFor(() => locator.isVisible(), description, { timeout, interval });
      return locator;
    }
    if (typeof target === 'function') {
      return waitFor(
        async () => page.evaluate(target, waitOpts.arg),
        description,
        { timeout, interval }
      );
    }
    throw new Error('waitFor target must be a locator, selector or page predicate');
  }

  async function screenshot(name) {
    const dir = path.join(runDir, 'screens');
    const file = path.join(dir, scenario.id + '-' + name + '.png');
    if (config.noArtifacts) return file;
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: file, fullPage: true });
    return file;
  }

  async function captureDownload(action, downloadOpts = {}) {
    const timeout = downloadOpts.timeout || 15000;
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout }),
      Promise.resolve().then(() => action()),
    ]);
    const suggestedFilename = download.suggestedFilename();
    const downloadPath = await download.path();
    if (!downloadPath) throw new Error('Download path unavailable');
    return { suggestedFilename, path: downloadPath };
  }

  const ctx = {
    state,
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
    captureDownload,
    allowStatus(method, pathPattern, status) {
      recorder.allowStatus(method, pathPattern, status);
    },
    allowConsole(pattern) {
      recorder.allowConsole(pattern);
    },
    assert,
    responses: recorder.responses,
  };
  return ctx;
}

/**
 * Run one scenario in an isolated server, database, browser context and page.
 * @param {{id: string, title: string, run: Function}} scenario
 * @param {{browser: import('playwright').Browser, config: object, runDir: string, secrets: Set<string>}} opts
 * @returns {Promise<object>} summary entry
 */
export async function runScenario(scenario, opts) {
  const { browser, config, runDir, secrets } = opts;
  const started = Date.now();
  let app = null;
  let context = null;
  let page = null;
  let recorder = null;
  let errorMessage = null;
  let screenshotRel = null;
  let allowedStatuses = 0;

  try {
    app = await startAppServer();
    const created = await createScenarioContext(browser, { timeout: config.timeout });
    context = created.context;
    page = created.page;
    recorder = attachInvariants(page, { baseURL: app.baseURL });
    const ctx = buildContext({
      scenario,
      app,
      page,
      context,
      browser,
      runDir,
      recorder,
      config,
      secrets,
    });

    try {
      await withTimeout(scenario.run(ctx), config.timeout);
    } catch (err) {
      errorMessage = err && err.message ? err.message : String(err);
    }

    const violations = recorder.check();
    if (violations.length > 0) {
      const violationText = violations.join('; ');
      errorMessage = errorMessage ? errorMessage + '; ' + violationText : violationText;
    }
    allowedStatuses = recorder.allowedStatusMatches;

    if (errorMessage && !config.noArtifacts && page) {
      try {
        fs.mkdirSync(runDir, { recursive: true });
        const failureFile = path.join(runDir, scenario.id + '-failure.png');
        await page.screenshot({ path: failureFile, timeout: 5000 });
        screenshotRel = repoRelativePath(failureFile);
      } catch {
        /* failure screenshot is best effort */
      }
    }
  } catch (err) {
    errorMessage = errorMessage || (err && err.message ? err.message : String(err));
  } finally {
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

  const entry = {
    id: scenario.id,
    title: scenario.title,
    status: errorMessage ? 'fail' : 'pass',
    durationMs: Date.now() - started,
  };
  if (errorMessage) entry.error = errorMessage;
  if (screenshotRel) entry.screenshot = screenshotRel;
  if (allowedStatuses > 0) entry.allowedStatuses = allowedStatuses;
  return entry;
}

/**
 * CLI entry point. Returns the process exit code: 0 all pass, 1 any scenario
 * failure, 2 usage/install error.
 * @param {string[]} argv
 * @param {{scenariosDir?: string, outDir?: string}} [opts]
 * @returns {Promise<number>}
 */
export async function main(argv, opts = {}) {
  const stdout = opts.stdout || process.stdout;
  const stderr = opts.stderr || process.stderr;
  let scenarios;
  let config;
  try {
    scenarios = await discoverScenarios(opts.scenariosDir || DEFAULT_SCENARIOS_DIR);
    config = parseArgs(argv, { validIds: scenarios.map((scenario) => scenario.id) });
  } catch (err) {
    if (err instanceof UsageError) {
      stderr.write('e2e: ' + err.message + '\n');
      return USAGE_EXIT_CODE;
    }
    stderr.write('e2e: ' + ((err && err.message) || String(err)) + '\n');
    return USAGE_EXIT_CODE;
  }

  if (config.list) {
    for (const scenario of scenarios) {
      stdout.write(scenario.id + ' — ' + scenario.title + '\n');
    }
    return 0;
  }

  const selected = config.only
    ? scenarios.filter((scenario) => config.only.indexOf(scenario.id) !== -1)
    : scenarios;

  const outDir = opts.outDir || DEFAULT_OUT_DIR;
  const runId = createRunId(outDir);
  const runDir = ensureRunDir(outDir, runId);
  const startedAt = new Date().toISOString();
  const secrets = new Set([
    FIXED_SECRET_KEY,
    clientCrypto.formatSecretKey(FIXED_SECRET_KEY),
    FIXTURE_PASSWORD,
  ]);

  let browser;
  const launch = opts.launchBrowser || launchBrowser;
  try {
    browser = await launch({ browser: config.browser, headed: !config.headless });
  } catch (err) {
    const message = ((err && err.message) || String(err)).split('\n')[0];
    stderr.write('e2e: could not launch ' + config.browser + ': ' + message + '\n');
    stderr.write('Run: bun run e2e:install\n');
    return USAGE_EXIT_CODE;
  }

  const results = [];
  try {
    for (const scenario of selected) {
      if (scenario.browsers && scenario.browsers.indexOf(config.browser) === -1) {
        const skipResult = {
          id: scenario.id,
          title: scenario.title,
          status: 'skip',
          durationMs: 0,
          reason: 'requires ' + scenario.browsers.join(', '),
        };
        results.push(skipResult);
        stdout.write(formatScenarioLine(skipResult, { secrets: Array.from(secrets) }) + '\n');
        continue;
      }
      const result = await runScenario(scenario, { browser, config, runDir, secrets });
      results.push(result);
      stdout.write(formatScenarioLine(result, { secrets: Array.from(secrets) }) + '\n');
    }
  } finally {
    try {
      await browser.close();
    } catch {
      /* ignore close errors */
    }
  }

  const finishedAt = new Date().toISOString();
  const secretList = Array.from(secrets);
  const summary = buildSummary({
    runId,
    browser: config.browser,
    startedAt,
    finishedAt,
    scenarios: results,
    secrets: secretList,
  });
  const paths = writeArtifacts(summary, { outDir, secrets: secretList });
  stdout.write(formatFinalLine(summary, paths.jsonPath) + '\n');
  return summary.failed > 0 ? 1 : 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write('e2e: ' + ((err && err.message) || String(err)) + '\n');
      process.exit(USAGE_EXIT_CODE);
    }
  );
}
