/**
 * Unit/harness tests for the project-local e2e runner (`015`).
 * No browser is launched; these cover CLI parsing, scenario discovery,
 * the in-memory server helper and artifact summarisation invariants.
 */
import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, UsageError, USAGE_EXIT_CODE } from './e2e/lib/args.js';
import { startAppServer } from './e2e/lib/server.js';
import { discoverScenarios, main } from './e2e/run.e2e.js';
import {
  ROOT,
  buildSummary,
  createRunId,
  ensureRunDir,
  formatFinalLine,
  formatScenarioLine,
  repoRelativePath,
  sanitizeMessage,
  writeArtifacts,
} from './e2e/lib/artifacts.js';
import {
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  clientCrypto,
} from './e2e/lib/seed.js';

const VALID_IDS = [
  'auth-login',
  'auth-setup-recovery-kit',
  'bulk-tags-mobile',
  'csv-import',
  'data-export-import',
  'layout-shell',
  'mobile-layout',
  'mobile-modal-back',
  'modal-autofocus',
  'passkey-passwordless-login',
  'passkey-recovery-step-up',
  'remote-trusted-device-forget',
  'report-empty-series',
  'reports-charts',
  'reports-live-updates',
  'screenshots',
  'security-headers',
  'settings-sections',
  'theme-dark-mode',
  'transaction-comments',
  'transactions-page',
  'trusted-device-key-storage',
  'ux-refinements',
];

const TMP_BASE = fs.existsSync('/tmp/opencode') ? '/tmp/opencode' : os.tmpdir();

function expectUsage(fn, pattern) {
  let caught = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(UsageError);
  expect(caught.exitCode).toBe(USAGE_EXIT_CODE);
  expect(caught.exitCode).toBe(2);
  if (pattern) expect(caught.message).toMatch(pattern);
}

describe('e2e args parsing', () => {
  test('defaults are firefox, headless, 30000 ms, no filter and artifacts on', () => {
    expect(parseArgs([], { validIds: VALID_IDS })).toEqual({
      browser: 'firefox',
      headless: true,
      timeout: 30000,
      only: null,
      list: false,
      noArtifacts: false,
    });
  });

  test('parses --only, --browser, --headed, --list, --timeout and --no-artifacts', () => {
    expect(
      parseArgs(['--only=layout-shell,reports-charts'], { validIds: VALID_IDS }).only
    ).toEqual(['layout-shell', 'reports-charts']);
    expect(parseArgs(['--only=a,b,a'], { validIds: ['a', 'b'] }).only).toEqual(['a', 'b']);
    expect(parseArgs(['--browser=chromium'], { validIds: VALID_IDS }).browser).toBe('chromium');
    expect(parseArgs(['--headed'], { validIds: VALID_IDS }).headless).toBe(false);
    expect(parseArgs(['--list'], { validIds: VALID_IDS }).list).toBe(true);
    expect(parseArgs(['--timeout=5000'], { validIds: VALID_IDS }).timeout).toBe(5000);
    expect(parseArgs(['--no-artifacts'], { validIds: VALID_IDS }).noArtifacts).toBe(true);
  });

  test('invalid flag/browser/timeout/id raise a usage error with exit 2', () => {
    expectUsage(() => parseArgs(['--unknown=1'], { validIds: VALID_IDS }), /Unknown flag/);
    expectUsage(() => parseArgs(['--bogus'], { validIds: VALID_IDS }), /Unknown flag|missing value/);
    expectUsage(() => parseArgs(['positional'], { validIds: VALID_IDS }), /Unexpected argument/);
    expectUsage(() => parseArgs(['--browser=safari'], { validIds: VALID_IDS }), /Unknown browser/);
    expectUsage(() => parseArgs(['--timeout=abc'], { validIds: VALID_IDS }), /--timeout/);
    expectUsage(() => parseArgs(['--timeout=0'], { validIds: VALID_IDS }), /--timeout/);
    expectUsage(() => parseArgs(['--timeout='], { validIds: VALID_IDS }), /--timeout/);
    expectUsage(() => parseArgs(['--only='], { validIds: VALID_IDS }), /--only/);
    expectUsage(
      () => parseArgs(['--only=does-not-exist'], { validIds: VALID_IDS }),
      /Unknown scenario id.*layout-shell/
    );
  });
});

describe('e2e in-memory server helper', () => {
  test('listens on loopback:ephemeral (localhost), serves GET /api/session 200 and close releases the port', async () => {
    const dbFile = path.join(ROOT, 'buujai.sqlite');
    const before = fs.existsSync(dbFile)
      ? { exists: true, mtimeMs: fs.statSync(dbFile).mtimeMs, size: fs.statSync(dbFile).size }
      : { exists: false };

    const app = await startAppServer();
    try {
      expect(new URL(app.baseURL).hostname).toBe('localhost');
      expect(app.port).toBeGreaterThan(0);
      const res = await fetch(app.baseURL + '/api/session');
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body && typeof body.data === 'object').toBe(true);
      expect(body.data.setupRequired).toBe(true);
      expect(body.data.authenticated).toBe(false);
    } finally {
      await app.close();
    }

    let failed = false;
    try {
      await fetch(app.baseURL + '/api/session', { signal: AbortSignal.timeout(1000) });
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);

    const after = fs.existsSync(dbFile)
      ? { exists: true, mtimeMs: fs.statSync(dbFile).mtimeMs, size: fs.statSync(dbFile).size }
      : { exists: false };
    expect(after).toEqual(before);
  });

  test('repeated starts get fresh in-memory databases', async () => {
    const first = await startAppServer();
    try {
      first.db
        .query('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)')
        .run('seeded@example.com', 'hash', new Date().toISOString());
      expect(first.db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);
    } finally {
      await first.close();
    }

    const second = await startAppServer();
    try {
      expect(second.db).not.toBe(first.db);
      expect(second.db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
      const res = await fetch(second.baseURL + '/api/session');
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.data.setupRequired).toBe(true);
    } finally {
      await second.close();
    }
  });
});

describe('e2e artifacts and secret invariants', () => {
  test('summaries, markdown and console lines redact markers/secrets and use repo-relative screenshots', () => {
    fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
    const base = fs.mkdtempSync(path.join(ROOT, 'tmp', 'e2e-harness-test-'));
    try {
      const runId = '20261222T000000Z';
      const runDir = ensureRunDir(base, runId);
      const failureFile = path.join(runDir, 'layout-shell-failure.png');
      fs.writeFileSync(failureFile, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const marker = 'TEST-MARKER-TITLE';
      const token = 'sess_token_SUPER_SECRET_1234567890abcdefghij';
      const envelope = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0NTY3ODk=';
      const formattedSecret = clientCrypto.formatSecretKey(FIXED_SECRET_KEY);
      const secrets = [marker, FIXED_SECRET_KEY, formattedSecret, FIXTURE_PASSWORD, token, envelope];
      const evilError =
        'boom ' +
        [marker, FIXED_SECRET_KEY, formattedSecret, FIXTURE_PASSWORD, token, envelope].join(' ');

      const summary = buildSummary({
        runId,
        browser: 'firefox',
        startedAt: '2026-12-22T00:00:00.000Z',
        finishedAt: '2026-12-22T00:00:01.000Z',
        scenarios: [
          {
            id: 'layout-shell',
            title: 'Layout shell',
            status: 'fail',
            durationMs: 42,
            error: evilError,
            screenshot: failureFile,
          },
          {
            id: 'reports-charts',
            title: 'Reports charts',
            status: 'pass',
            durationMs: 17,
          },
        ],
        secrets,
      });

      const paths = writeArtifacts(summary, { outDir: base, secrets });
      expect(paths.runDir).toBe(runDir);
      expect(fs.existsSync(paths.jsonPath)).toBe(true);
      expect(fs.existsSync(paths.mdPath)).toBe(true);
      expect(fs.readFileSync(paths.latestPath, 'utf8').trim()).toBe(runId);

      const jsonText = fs.readFileSync(paths.jsonPath, 'utf8');
      const mdText = fs.readFileSync(paths.mdPath, 'utf8');
      const parsed = JSON.parse(jsonText);
      expect(parsed.total).toBe(2);
      expect(parsed.passed).toBe(1);
      expect(parsed.failed).toBe(1);
      expect(parsed.skipped).toBe(0);
      expect(parsed.scenarios[0].status).toBe('fail');
      expect(parsed.scenarios[0].error).toContain('[redacted]');
      expect(parsed.scenarios[0].screenshot).toBe(repoRelativePath(failureFile));
      expect(path.isAbsolute(parsed.scenarios[0].screenshot)).toBe(false);
      expect(parsed.scenarios[0].screenshot.startsWith('tmp/')).toBe(true);
      expect(parsed.scenarios[1].screenshot).toBeUndefined();

      const consoleText =
        formatScenarioLine(parsed.scenarios[0], { secrets }) +
        '\n' +
        formatScenarioLine(parsed.scenarios[1], { secrets }) +
        '\n' +
        formatFinalLine(parsed, paths.jsonPath);
      expect(consoleText.split('\n')[0].startsWith('FAIL layout-shell: ')).toBe(true);
      expect(consoleText.split('\n')[1]).toBe('PASS reports-charts (17 ms)');
      expect(consoleText.split('\n').length).toBe(3);

      for (const text of [jsonText, mdText, consoleText]) {
        for (const forbidden of secrets) {
          expect(text.includes(forbidden)).toBe(false);
        }
        expect(text.includes(marker)).toBe(false);
        expect(text.includes(FIXTURE_PASSWORD)).toBe(false);
        expect(text.match(/[A-Za-z0-9+/]{40,}={0,2}/g) || []).toEqual([]);
        expect(text.match(/[A-Za-z0-9_-]{40,}/g) || []).toEqual([]);
      }
      expect(sanitizeMessage('key ' + formattedSecret, [])).not.toContain(formattedSecret);

      const secondRunId = createRunId(base, new Date('2026-12-22T00:00:00Z'));
      expect(secondRunId).not.toBe(runId);
      const second = buildSummary({
        runId: secondRunId,
        browser: 'firefox',
        startedAt: '2026-12-22T00:00:02.000Z',
        finishedAt: '2026-12-22T00:00:03.000Z',
        scenarios: [
          { id: 'layout-shell', title: 'Layout shell', status: 'pass', durationMs: 5 },
        ],
      });
      const secondPaths = writeArtifacts(second, { outDir: base });
      expect(secondPaths.runDir).not.toBe(runDir);
      expect(fs.existsSync(paths.runDir)).toBe(true);
      expect(fs.existsSync(secondPaths.runDir)).toBe(true);
      expect(fs.readFileSync(paths.latestPath, 'utf8').trim()).toBe(secondRunId);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

class FakePage extends EventEmitter {
  constructor() {
    super();
    this.defaultTimeout = 0;
  }
  setDefaultTimeout(ms) {
    this.defaultTimeout = ms;
  }
  async screenshot(opts) {
    const file = opts && opts.path;
    if (!file) throw new Error('FakePage screenshot requires a path');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  }
}

class FakeContext {
  constructor(options) {
    this.options = options;
    this.page = new FakePage();
    this.cookies = [];
    this.initScripts = [];
    this.closed = false;
  }
  async newPage() {
    return this.page;
  }
  async addCookies(cookies) {
    this.cookies.push(...cookies);
  }
  async addInitScript(script, arg) {
    this.initScripts.push({ script, arg });
  }
  async close() {
    this.closed = true;
  }
}

function fakeBrowser() {
  return {
    contexts: [],
    closed: false,
    async newContext(options) {
      const context = new FakeContext(options);
      this.contexts.push(context);
      return context;
    },
    async close() {
      this.closed = true;
    },
  };
}

describe('e2e runner failure path (no real browser)', () => {
  test('a failing scenario returns exit 1, writes a fail summary and failure PNG', async () => {
    fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
    const base = fs.mkdtempSync(path.join(ROOT, 'tmp', 'e2e-fail-runner-'));
    try {
      const scenariosDir = path.join(base, 'scenarios');
      fs.mkdirSync(scenariosDir, { recursive: true });
      fs.writeFileSync(
        path.join(scenariosDir, 'deliberate-failure.e2e.js'),
        "export default { id: 'deliberate-failure', title: 'Deliberate failure', async run() { throw new Error('deliberate failure message'); } };\n"
      );
      const outDir = path.join(base, 'results');
      const browser = fakeBrowser();
      const output = [];
      const errors = [];
      const code = await main([], {
        scenariosDir,
        outDir,
        launchBrowser: async () => browser,
        stdout: { write: (text) => output.push(text) },
        stderr: { write: (text) => errors.push(text) },
      });
      expect(code).toBe(1);
      expect(errors).toEqual([]);
      expect(output.join('')).toContain('FAIL deliberate-failure: deliberate failure message');
      expect(output.join('')).toContain('0 passed, 1 failed, 0 skipped');
      expect(browser.closed).toBe(true);
      expect(browser.contexts).toHaveLength(1);
      expect(browser.contexts[0].closed).toBe(true);

      const runId = fs.readFileSync(path.join(outDir, 'latest'), 'utf8').trim();
      const runDir = path.join(outDir, runId);
      const summary = JSON.parse(fs.readFileSync(path.join(runDir, 'summary.json'), 'utf8'));
      expect(summary.failed).toBe(1);
      expect(summary.scenarios[0].id).toBe('deliberate-failure');
      expect(summary.scenarios[0].status).toBe('fail');
      expect(summary.scenarios[0].error).toContain('deliberate failure message');
      expect(summary.scenarios[0].screenshot).toBe(
        repoRelativePath(path.join(runDir, 'deliberate-failure-failure.png'))
      );
      expect(fs.existsSync(path.join(runDir, 'deliberate-failure-failure.png'))).toBe(true);
      expect(fs.existsSync(path.join(runDir, 'summary.md'))).toBe(true);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  test('--no-artifacts skips the failure PNG but still writes the summary', async () => {
    fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
    const base = fs.mkdtempSync(path.join(ROOT, 'tmp', 'e2e-fail-noart-'));
    try {
      const scenariosDir = path.join(base, 'scenarios');
      fs.mkdirSync(scenariosDir, { recursive: true });
      fs.writeFileSync(
        path.join(scenariosDir, 'no-artifacts-failure.e2e.js'),
        "export default { id: 'no-artifacts-failure', title: 'No artifacts failure', async run() { throw new Error('deliberate failure message'); } };\n"
      );
      const outDir = path.join(base, 'results');
      const output = [];
      const code = await main(['--no-artifacts'], {
        scenariosDir,
        outDir,
        launchBrowser: async () => fakeBrowser(),
        stdout: { write: (text) => output.push(text) },
        stderr: { write: () => {} },
      });
      expect(code).toBe(1);
      expect(output.join('')).toContain('FAIL no-artifacts-failure');
      const runId = fs.readFileSync(path.join(outDir, 'latest'), 'utf8').trim();
      const runDir = path.join(outDir, runId);
      const summary = JSON.parse(fs.readFileSync(path.join(runDir, 'summary.json'), 'utf8'));
      expect(summary.scenarios[0].status).toBe('fail');
      expect(summary.scenarios[0].screenshot).toBeUndefined();
      expect(fs.existsSync(path.join(runDir, 'no-artifacts-failure-failure.png'))).toBe(false);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('e2e scenario discovery', () => {
  test('finds the scenario ids in sorted order and carries optional browser requirements', async () => {
    const scenarios = await discoverScenarios();
    expect(scenarios.map((scenario) => scenario.id)).toEqual(VALID_IDS);
    for (const scenario of scenarios) {
      expect(scenario.title.length).toBeGreaterThan(0);
      expect(typeof scenario.run).toBe('function');
    }
    const passkey = scenarios.find((scenario) => scenario.id === 'passkey-passwordless-login');
    expect(passkey.browsers).toEqual(['chromium']);
    const setup = scenarios.find((scenario) => scenario.id === 'auth-setup-recovery-kit');
    expect(setup.browsers).toBeNull();
  });

  test('scenarios declaring browsers are skipped (not failed) on other browsers with skipped count', async () => {
    fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
    const base = fs.mkdtempSync(path.join(ROOT, 'tmp', 'e2e-browser-skip-'));
    try {
      const scenariosDir = path.join(base, 'scenarios');
      fs.mkdirSync(scenariosDir, { recursive: true });
      fs.writeFileSync(
        path.join(scenariosDir, 'chromium-only.e2e.js'),
        "export default { id: 'chromium-only', title: 'Chromium only', browsers: ['chromium'], async run() { throw new Error('should not run on firefox'); } };\n"
      );
      const outDir = path.join(base, 'results');
      const browser = fakeBrowser();
      const output = [];
      const code = await main([], {
        scenariosDir,
        outDir,
        launchBrowser: async () => browser,
        stdout: { write: (text) => output.push(text) },
        stderr: { write: () => {} },
      });
      expect(code).toBe(0);
      expect(output.join('')).toContain('SKIP chromium-only');
      expect(output.join('')).toContain('0 passed, 0 failed, 1 skipped');
      expect(browser.contexts).toHaveLength(0);
      const runId = fs.readFileSync(path.join(outDir, 'latest'), 'utf8').trim();
      const summary = JSON.parse(
        fs.readFileSync(path.join(outDir, runId, 'summary.json'), 'utf8')
      );
      expect(summary.skipped).toBe(1);
      expect(summary.failed).toBe(0);
      expect(summary.scenarios[0].status).toBe('skip');
      expect(summary.scenarios[0].reason).toContain('chromium');
      const md = fs.readFileSync(path.join(outDir, runId, 'summary.md'), 'utf8');
      expect(md).toContain('SKIP');
      expect(md).toContain('1 skipped');
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  test('rejects duplicate scenario ids with a usage error', async () => {
    const dir = fs.mkdtempSync(path.join(TMP_BASE, 'buujai-e2e-dup-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'a.e2e.js'),
        "export default { id: 'dup-scenario', title: 'A', async run() {} };\n"
      );
      fs.writeFileSync(
        path.join(dir, 'b.e2e.js'),
        "export default { id: 'dup-scenario', title: 'B', async run() {} };\n"
      );
      let caught = null;
      try {
        await discoverScenarios(dir);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(UsageError);
      expect(caught.exitCode).toBe(2);
      expect(caught.message).toContain('Duplicate scenario id');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('--list prints ids/titles without launching a browser', () => {
    const missingBrowsers = path.join(TMP_BASE, 'buujai-no-browsers-' + Date.now());
    const res = spawnSync(process.execPath, ['tests/e2e/run.e2e.js', '--list'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 20000,
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: missingBrowsers },
    });
    expect(res.status).toBe(0);
    const lines = res.stdout.trim().split('\n');
    expect(lines.map((line) => line.split(' — ')[0])).toEqual(VALID_IDS);
    for (const line of lines) expect(line).toContain(' — ');
    expect(res.stderr).not.toContain('bun run e2e:install');
  });

  test('unknown --only exits 2 and lists valid ids without launching a browser', () => {
    const missingBrowsers = path.join(TMP_BASE, 'buujai-no-browsers-' + Date.now());
    const res = spawnSync(
      process.execPath,
      ['tests/e2e/run.e2e.js', '--only=does-not-exist'],
      {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 20000,
        env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: missingBrowsers },
      }
    );
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('does-not-exist');
    for (const id of VALID_IDS) expect(res.stderr).toContain(id);
    expect(res.stderr).not.toContain('bun run e2e:install');
  });
});
