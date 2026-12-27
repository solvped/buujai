/**
 * E2E scenario `screenshots`: exercises the `bun run shot` capture pipeline
 * (`031`) with a non-closing wrapper around the scenario's already-launched
 * browser. Covers route+seed capture, logged-out login capture, scene capture
 * to an output dir, script captures (expense-only report and console-error
 * observation), PNG signature/width, stdout format/secrets, and invariant
 * checks that `buujai.sqlite` and `docs/screenshots/` are untouched.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../../screens/run.shot.js';
import { ROOT } from '../lib/artifacts.js';
import {
  clientCrypto,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
} from '../lib/seed.js';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readPngInfo(file) {
  assert.ok(fs.existsSync(file), file + ' exists');
  const buffer = fs.readFileSync(file);
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    assert.equal(buffer[i], PNG_SIGNATURE[i], file + ' PNG signature byte ' + i);
  }
  assert.equal(buffer.toString('ascii', 12, 16), 'IHDR', file + ' IHDR chunk');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), size: buffer.length };
}

function assertPngSize(file, width, height) {
  const info = readPngInfo(file);
  assert.equal(info.width, width, file + ' PNG width is ' + width);
  assert.equal(info.height, height, file + ' PNG height is ' + height);
}

function fileState(file) {
  if (!fs.existsSync(file)) return { exists: false };
  const stat = fs.statSync(file);
  return { exists: true, mtimeMs: stat.mtimeMs, size: stat.size };
}

function dirSnapshot(dir) {
  const names = fs.readdirSync(dir).sort();
  const snapshot = {};
  for (const name of names) {
    const file = path.join(dir, name);
    const stat = fs.statSync(file);
    const bytes = fs.readFileSync(file);
    snapshot[name] = {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }
  return snapshot;
}

function assertNoSecrets(text, label) {
  const secrets = [
    FIXED_SECRET_KEY,
    clientCrypto.formatSecretKey(FIXED_SECRET_KEY),
    FIXTURE_PASSWORD,
  ];
  for (const secret of secrets) {
    assert.ok(!text.includes(secret), label + ' must not contain secrets');
  }
  assert.ok(!text.includes('data:image'), label + ' must not contain data:image');
  assert.deepEqual(
    text.match(/[A-Za-z0-9+/]{40,}={0,2}/g) || [],
    [],
    label + ' must not contain base64 payloads'
  );
  assert.deepEqual(
    text.match(/[A-Za-z0-9_-]{40,}/g) || [],
    [],
    label + ' must not contain secret-shaped strings'
  );
}

function displayPath(file) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  return rel.startsWith('..') || path.isAbsolute(rel) ? file : rel;
}

async function runShot(argv, launchBrowser) {
  const out = [];
  const err = [];
  const code = await main(argv, {
    stdout: { write: (text) => out.push(text) },
    stderr: { write: (text) => err.push(text) },
    launchBrowser,
  });
  return { code, stdout: out.join(''), stderr: err.join('') };
}

export default {
  id: 'screenshots',
  title: 'Screenshot CLI captures routes, scenes and scripts without touching the real database or README images',

  /** @param {any} ctx */
  async run(ctx) {
    const { state, assert: ctxAssert } = ctx;
    const runDir = state.runDir;
    const browser = state.browser;
    ctxAssert.ok(runDir, 'scenario run directory is available');

    const nonClosingBrowser = {
      newContext: (options) => browser.newContext(options),
      close: async () => {},
    };
    const launchBrowser = async () => nonClosingBrowser;

    const dbFile = path.join(ROOT, 'buujai.sqlite');
    const docsDir = path.join(ROOT, 'docs', 'screenshots');
    const dbBefore = fileState(dbFile);
    const docsBefore = dirSnapshot(docsDir);
    const loginMtimeBefore = fileState(path.join(docsDir, 'login.png'));

    const shotsDir = path.join(runDir, 'shots');

    // 1. Route + demo seed capture.
    const routeRun = await runShot(
      ['--route=#/reports/2026', '--seed=demo', '--out-dir=' + shotsDir],
      launchBrowser
    );
    assert.equal(routeRun.code, 0, 'route capture exit code is 0: ' + routeRun.stderr);
    assert.equal(routeRun.stderr, '', 'route capture stderr is empty');
    assertNoSecrets(routeRun.stdout, 'route stdout');
    const routePng = path.join(shotsDir, 'reports-2026.png');
    assertPngSize(routePng, 1280, 800);
    const routeLines = routeRun.stdout.trim().split('\n');
    assert.equal(routeLines.length, 2, 'route capture prints one shot line and the final line');
    assert.match(
      routeLines[0],
      /^shot #\/reports\/2026 -> .*reports-2026\.png \(firefox, light, 1280x800\)$/
    );
    assert.ok(routeLines[1].startsWith('1 screenshot(s) -> '), 'route final count line');
    assert.equal(
      routeLines[1],
      '1 screenshot(s) -> ' + displayPath(shotsDir),
      'route final line names the output dir repo-relative'
    );

    // 2. Logged-out login route capture and login scene capture to temp dir.
    const loggedOutFile = path.join(shotsDir, 'logged-out-login.png');
    const loggedOutRun = await runShot(
      ['--logged-out', '--route=#/login', '--out=' + loggedOutFile],
      launchBrowser
    );
    assert.equal(loggedOutRun.code, 0, 'logged-out capture exit code is 0: ' + loggedOutRun.stderr);
    assert.equal(loggedOutRun.stderr, '');
    assertNoSecrets(loggedOutRun.stdout, 'logged-out stdout');
    assertPngSize(loggedOutFile, 1280, 800);
    const loggedOutLines = loggedOutRun.stdout.trim().split('\n');
    assert.match(
      loggedOutLines[0],
      /^shot #\/login -> .*logged-out-login\.png \(firefox, light, 1280x800\)$/
    );

    const sceneDir = path.join(runDir, 'scene-login');
    const sceneRun = await runShot(['--scene=login', '--out-dir=' + sceneDir], launchBrowser);
    assert.equal(sceneRun.code, 0, 'scene capture exit code is 0: ' + sceneRun.stderr);
    assert.equal(sceneRun.stderr, '');
    assertNoSecrets(sceneRun.stdout, 'scene stdout');
    const scenePng = path.join(sceneDir, 'login.png');
    assertPngSize(scenePng, 1280, 1200);
    const sceneLines = sceneRun.stdout.trim().split('\n');
    assert.match(sceneLines[0], /^shot login -> .*login\.png \(firefox, light, 1280x1200\)$/);
    assert.equal(sceneLines[1], '1 screenshot(s) -> ' + displayPath(sceneDir));
    assert.deepEqual(
      fileState(path.join(docsDir, 'login.png')),
      loginMtimeBefore,
      'docs/screenshots/login.png is untouched by a scene capture with --out-dir'
    );

    // 2b. Account-settings scene capture (frozen README session fixture).
    const accountSettingsRun = await runShot(
      ['--scene=account-settings', '--out-dir=' + shotsDir],
      launchBrowser
    );
    assert.equal(
      accountSettingsRun.code,
      0,
      'account-settings scene exit code is 0: ' + accountSettingsRun.stderr
    );
    assert.equal(accountSettingsRun.stderr, '');
    assertNoSecrets(accountSettingsRun.stdout, 'account-settings scene stdout');
    const accountSettingsPng = path.join(shotsDir, 'account-settings.png');
    assertPngSize(accountSettingsPng, 1280, 1200);
    const accountSettingsLines = accountSettingsRun.stdout.trim().split('\n');
    assert.match(
      accountSettingsLines[0],
      /^shot account-settings -> .*account-settings\.png \(firefox, light, 1280x1200\)$/
    );
    assert.equal(
      accountSettingsLines[1],
      '1 screenshot(s) -> ' + displayPath(shotsDir)
    );

    // 3. Temporary script: expense-only report (no income).
    const scriptsDir = path.join(runDir, 'scripts');
    fs.mkdirSync(scriptsDir, { recursive: true });
    const expenseScript = path.join(scriptsDir, 'expense-only.shot.js');
    fs.writeFileSync(
      expenseScript,
      [
        'export default {',
        "  id: 'expense-only',",
        "  title: 'Expense-only report',",
        '  async run(ctx) {',
        '    await ctx.seedTransaction(ctx.state.db, {',
        "      occurredOn: '2026-02-10',",
        "      title: 'Rent payment',",
        '      amountMinor: -120000,',
        '    });',
        "    await ctx.open('#/reports/2026');",
        "    await ctx.waitFor(ctx.page.locator('#report-context'), 'yearly report');",
        "    await ctx.screenshot('yearly');",
        '  },',
        '};',
        '',
      ].join('\n')
    );
    const scriptOutDir = path.join(runDir, 'script-shots');
    const scriptRun = await runShot(
      ['--script=' + expenseScript, '--seed=empty', '--out-dir=' + scriptOutDir],
      launchBrowser
    );
    assert.equal(scriptRun.code, 0, 'script capture exit code is 0: ' + scriptRun.stderr);
    assert.equal(scriptRun.stderr, '');
    assertNoSecrets(scriptRun.stdout, 'expense script stdout');
    const scriptPng = path.join(scriptOutDir, 'expense-only-yearly.png');
    assertPngSize(scriptPng, 1280, 800);
    const scriptLines = scriptRun.stdout.trim().split('\n');
    assert.match(
      scriptLines[0],
      /^shot expense-only:yearly -> .*expense-only-yearly\.png \(firefox, light, 1280x800\)$/
    );
    assert.equal(scriptLines[1], '1 screenshot(s) -> ' + displayPath(scriptOutDir));

    // 4. Temporary script that logs a console error: capture still succeeds,
    //    PNG is written, and the error is reported as a sanitized observed line.
    const consoleErrorScript = path.join(scriptsDir, 'console-error.shot.js');
    fs.writeFileSync(
      consoleErrorScript,
      [
        'export default {',
        "  id: 'console-error',",
        '  async run(ctx) {',
        "    await ctx.open('#/login');",
        "    await ctx.waitFor(ctx.page.locator('#login-form'), 'login form');",
        "    await ctx.page.evaluate(() => console.error('boom'));",
        '    await ctx.page.waitForTimeout(150);',
        "    await ctx.screenshot('after-error');",
        '  },',
        '};',
        '',
      ].join('\n')
    );
    const errorRun = await runShot(
      ['--logged-out', '--script=' + consoleErrorScript, '--out-dir=' + scriptOutDir],
      launchBrowser
    );
    assert.equal(errorRun.code, 0, 'console-error script exit code is 0: ' + errorRun.stderr);
    assert.equal(errorRun.stderr, '');
    assertNoSecrets(errorRun.stdout, 'console-error stdout');
    assertPngSize(path.join(scriptOutDir, 'console-error-after-error.png'), 1280, 800);
    const errorLines = errorRun.stdout.trim().split('\n');
    const observedLine = errorLines.find((line) => line.startsWith('observed: '));
    assert.ok(observedLine, 'stdout includes an observed: line');
    assert.ok(observedLine.includes('boom'), 'observed line contains the console error text');
    assert.ok(
      errorLines.some((line) =>
        /^shot console-error:after-error -> .*console-error-after-error\.png/.test(line)
      ),
      'console-error screenshot line printed'
    );

    // 5. The real database and committed README screenshots are untouched.
    assert.deepEqual(fileState(dbFile), dbBefore, 'buujai.sqlite is unchanged');
    assert.deepEqual(dirSnapshot(docsDir), docsBefore, 'docs/screenshots files are unchanged');
  },
};
