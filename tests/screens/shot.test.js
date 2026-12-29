/**
 * Unit/harness tests for the screenshot CLI (`031`).
 * No browser is launched; pure modules, usage-error paths and the in-memory
 * session-fixture server are exercised in-process (plus one subprocess usage
 * check).
 */
import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDatabase } from '../../src/server/db/index.js';
import { parseArgs, UsageError, USAGE_EXIT_CODE } from './lib/args.js';
import { discoverScenes } from './lib/scenes.js';
import {
  DEMO_EMAIL,
  DEMO_NOW,
  DEMO_RULES,
  DEMO_SESSION_SIGNED_IN,
  DEMO_USER_AGENT,
  DEMO_YEAR,
  seedDemoData,
} from './lib/demo-data.js';
import {
  defaultOutDir,
  formatOutputPath,
  isValidKebabName,
  resolveOutDir,
  resolveRepoPath,
  routeOutputPath,
  routeSlug,
  sceneExtraShotPath,
  sceneOutputPath,
  scriptIdFromFile,
  scriptShotPath,
  validateKebabName,
} from './lib/paths.js';
import {
  applyReadmeSessionFixture,
  formatObservedLine,
  formatShotLine,
  runCapture,
  withFixedClock,
} from './lib/capture.js';
import { main } from './run.shot.js';
import {
  clientCrypto,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
} from '../e2e/lib/seed.js';
import { fixtureForDb, readEncryptedRecord } from '../browser/crypto-fixtures.js';
import { ROOT } from '../e2e/lib/artifacts.js';
import { createAmdLoader } from '../browser/amd.js';
import { createFetchHandler } from '../../src/server/index.js';
import { seedAuth } from '../helpers/auth.js';

/**
 * In-memory app handler for the session-fixture tests (no browser, no socket;
 * avoids any global fetch stub installed by the happy-dom harness).
 */
function createInMemoryApp() {
  const db = openDatabase(':memory:');
  const handler = createFetchHandler(db, { requestLimits: { enabled: false } });
  return {
    db,
    async get(path, headers) {
      const request = new Request('http://localhost' + path, {
        method: 'GET',
        headers: headers || {},
      });
      const response = await handler(request);
      return { status: response.status, body: await response.json() };
    },
    close() {
      try {
        db.close();
      } catch {
        /* already closed */
      }
    },
  };
}

const TMP_BASE = fs.existsSync('/tmp/opencode') ? '/tmp/opencode' : os.tmpdir();
const VALID_SCENE_IDS = [
  'account-settings',
  'import-mapping',
  'login',
  'monthly-report',
  'tagging-rules',
  'yearly-report',
];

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
  return caught;
}

async function expectUsageAsync(promise, pattern) {
  let caught = null;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(UsageError);
  expect(caught.exitCode).toBe(USAGE_EXIT_CODE);
  if (pattern) expect(caught.message).toMatch(pattern);
  return caught;
}

function buujaiDbSnapshot() {
  const file = path.join(ROOT, 'buujai.sqlite');
  if (!fs.existsSync(file)) return { exists: false };
  const stat = fs.statSync(file);
  return { exists: true, mtimeMs: stat.mtimeMs, size: stat.size };
}

describe('shot CLI argument parsing', () => {
  test('route invocation parses documented defaults (firefox, light, 1280x800, seed demo, 30000 ms)', () => {
    const config = parseArgs(['--route=#/reports/2026'], { validSceneIds: VALID_SCENE_IDS });
    expect(config.mode).toBe('route');
    expect(config.route).toBe('#/reports/2026');
    expect(config.browser).toBe('firefox');
    expect(config.theme).toBe('light');
    expect(config.viewport).toEqual({ width: 1280, height: 800 });
    expect(config.seed).toBe('demo');
    expect(config.seedExplicit).toBe(false);
    expect(config.timeout).toBe(30000);
    expect(config.loggedOut).toBe(false);
    expect(config.fullPage).toBe(false);
    expect(config.waitFor).toBeNull();
    expect(config.waitMs).toBe(0);
    expect(config.out).toBeNull();
    expect(config.outDir).toBeNull();
    expect(config.list).toBe(false);
  });

  test('scene mode defaults to a 1280x1200 viewport; route/script stay 1280x800; explicit --viewport wins', () => {
    const sceneAll = parseArgs(['--scene=all'], { validSceneIds: VALID_SCENE_IDS });
    expect(sceneAll.viewport).toEqual({ width: 1280, height: 1200 });

    const sceneOverride = parseArgs(['--scene=login', '--viewport=640x480'], {
      validSceneIds: VALID_SCENE_IDS,
    });
    expect(sceneOverride.viewport).toEqual({ width: 640, height: 480 });

    const route = parseArgs(['--route=#/reports/2026'], { validSceneIds: VALID_SCENE_IDS });
    expect(route.viewport).toEqual({ width: 1280, height: 800 });

    const routeOverride = parseArgs(['--route=#/reports/2026', '--viewport=1024x900'], {
      validSceneIds: VALID_SCENE_IDS,
    });
    expect(routeOverride.viewport).toEqual({ width: 1024, height: 900 });

    const script = parseArgs(['--script=tmp/x.shot.js'], { validSceneIds: VALID_SCENE_IDS });
    expect(script.viewport).toEqual({ width: 1280, height: 800 });

    const scriptOverride = parseArgs(
      ['--script=tmp/x.shot.js', '--viewport=800x1200'],
      { validSceneIds: VALID_SCENE_IDS }
    );
    expect(scriptOverride.viewport).toEqual({ width: 800, height: 1200 });
  });

  test('parses all modes/options and normalises routes', () => {
    const sceneAll = parseArgs(['--scene=all'], { validSceneIds: VALID_SCENE_IDS });
    expect(sceneAll.mode).toBe('scene');
    expect(sceneAll.scene).toBe('all');

    const sceneList = parseArgs(
      ['--scene=tagging-rules,login,tagging-rules', '--out-dir=custom/out', '--seed=empty'],
      { validSceneIds: VALID_SCENE_IDS }
    );
    expect(sceneList.mode).toBe('scene');
    expect(sceneList.scene).toEqual(['tagging-rules', 'login']);
    expect(sceneList.outDir).toBe('custom/out');
    expect(sceneList.seed).toBe('empty');
    expect(sceneList.seedExplicit).toBe(true);

    const script = parseArgs(
      [
        '--script=tmp/shots/my-script.shot.js',
        '--theme=dark',
        '--browser=chromium',
        '--viewport=1024x768',
        '--full-page',
        '--timeout=5000',
        '--logged-out',
      ],
      { validSceneIds: VALID_SCENE_IDS }
    );
    expect(script.mode).toBe('script');
    expect(script.script).toBe('tmp/shots/my-script.shot.js');
    expect(script.theme).toBe('dark');
    expect(script.browser).toBe('chromium');
    expect(script.viewport).toEqual({ width: 1024, height: 768 });
    expect(script.fullPage).toBe(true);
    expect(script.timeout).toBe(5000);
    expect(script.loggedOut).toBe(true);
    expect(script.seed).toBe('demo');
    expect(script.seedExplicit).toBe(false);

    const route = parseArgs(
      [
        '--route=/reports/2026/03',
        '--out=tmp/custom/out.png',
        '--wait-for=#report-context',
        '--wait-ms=250',
      ],
      { validSceneIds: VALID_SCENE_IDS }
    );
    expect(route.mode).toBe('route');
    expect(route.route).toBe('#/reports/2026/03');
    expect(route.out).toBe('tmp/custom/out.png');
    expect(route.waitFor).toBe('#report-context');
    expect(route.waitMs).toBe(250);

    const listed = parseArgs(['--list'], { validSceneIds: VALID_SCENE_IDS });
    expect(listed.mode).toBe('list');
    expect(listed.list).toBe(true);
  });

  test('usage errors raise UsageError with exit code 2', () => {
    expectUsage(() => parseArgs([], { validSceneIds: VALID_SCENE_IDS }), /mode/i);
    expectUsage(
      () => parseArgs(['--list', '--route=#/'], { validSceneIds: VALID_SCENE_IDS }),
      /mutually exclusive|modes/i
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--scene=all'], { validSceneIds: VALID_SCENE_IDS }),
      /mutually exclusive|modes/i
    );
    expectUsage(() => parseArgs(['--bogus'], { validSceneIds: VALID_SCENE_IDS }), /Unknown flag|missing value/i);
    expectUsage(
      () => parseArgs(['--unknown=1'], { validSceneIds: VALID_SCENE_IDS }),
      /Unknown flag/
    );
    expectUsage(
      () => parseArgs(['--db=tmp/x.sqlite'], { validSceneIds: VALID_SCENE_IDS }),
      /Unknown flag/
    );
    expectUsage(
      () => parseArgs(['positional'], { validSceneIds: VALID_SCENE_IDS }),
      /Unexpected argument/
    );
    expectUsage(
      () => parseArgs(['--route'], { validSceneIds: VALID_SCENE_IDS }),
      /Unknown flag|missing value/
    );
    expectUsage(
      () => parseArgs(['--list=1'], { validSceneIds: VALID_SCENE_IDS }),
      /does not take a value/
    );
    expectUsage(
      () => parseArgs(['--route='], { validSceneIds: VALID_SCENE_IDS }),
      /requires a value/
    );
    expectUsage(
      () => parseArgs(['--route=reports/2026'], { validSceneIds: VALID_SCENE_IDS }),
      /must start/
    );
    expectUsage(
      () => parseArgs(['--route=#reports'], { validSceneIds: VALID_SCENE_IDS }),
      /must start/
    );
    expectUsage(
      () =>
        parseArgs(['--scene=all', '--out=tmp/x.png'], { validSceneIds: VALID_SCENE_IDS }),
      /--out/
    );
    expectUsage(
      () => parseArgs(['--list', '--out=tmp/x.png'], { validSceneIds: VALID_SCENE_IDS }),
      /--out/
    );
    expectUsage(
      () =>
        parseArgs(['--script=tmp/x.js', '--out=tmp/x.png'], { validSceneIds: VALID_SCENE_IDS }),
      /--out/
    );
    expectUsage(
      () =>
        parseArgs(['--scene=all', '--wait-for=#app'], { validSceneIds: VALID_SCENE_IDS }),
      /--wait-for/
    );
    expectUsage(
      () => parseArgs(['--scene=all', '--wait-ms=0'], { validSceneIds: VALID_SCENE_IDS }),
      /--wait-ms/
    );
    expectUsage(
      () => parseArgs(['--scene=all', '--full-page'], { validSceneIds: VALID_SCENE_IDS }),
      /--full-page/
    );
    expectUsage(
      () => parseArgs(['--scene=login', '--full-page'], { validSceneIds: VALID_SCENE_IDS }),
      /--full-page/
    );
    expectUsage(
      () =>
        parseArgs(['--scene=does-not-exist'], { validSceneIds: VALID_SCENE_IDS }),
      /Unknown scene id.*login/
    );
    expectUsage(
      () => parseArgs(['--scene='], { validSceneIds: VALID_SCENE_IDS }),
      /requires a value/
    );
    expectUsage(
      () => parseArgs(['--scene=login,'], { validSceneIds: VALID_SCENE_IDS }),
      /empty scene id/
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--theme=blue'], { validSceneIds: VALID_SCENE_IDS }),
      /theme/i
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--browser=safari'], { validSceneIds: VALID_SCENE_IDS }),
      /browser/i
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--seed=none'], { validSceneIds: VALID_SCENE_IDS }),
      /seed/i
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--viewport=100x100'], { validSceneIds: VALID_SCENE_IDS }),
      /viewport/
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--viewport=abc'], { validSceneIds: VALID_SCENE_IDS }),
      /viewport/
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--viewport=1280X800'], { validSceneIds: VALID_SCENE_IDS }),
      /viewport/
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--timeout=0'], { validSceneIds: VALID_SCENE_IDS }),
      /timeout/
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--timeout=abc'], { validSceneIds: VALID_SCENE_IDS }),
      /timeout/
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--wait-ms=-1'], { validSceneIds: VALID_SCENE_IDS }),
      /wait-ms/
    );
    expectUsage(
      () => parseArgs(['--route=#/', '--wait-ms=abc'], { validSceneIds: VALID_SCENE_IDS }),
      /wait-ms/
    );
    expectUsage(
      () =>
        parseArgs(['--route=#/', '--logged-out', '--seed=demo'], {
          validSceneIds: VALID_SCENE_IDS,
        }),
      /logged-out.*seed=demo/
    );
    // --logged-out with --seed=empty is valid.
    const ok = parseArgs(['--route=#/login', '--logged-out', '--seed=empty'], {
      validSceneIds: VALID_SCENE_IDS,
    });
    expect(ok.loggedOut).toBe(true);
    expect(ok.seed).toBe('empty');
  });
});

describe('shot CLI --list and usage paths (no browser)', () => {
  test('--list prints the six scene id — title lines in sorted order without launching a browser', async () => {
    const before = buujaiDbSnapshot();
    const output = [];
    const errors = [];
    let launchCalled = false;
    const code = await main(['--list'], {
      stdout: { write: (text) => output.push(text) },
      stderr: { write: (text) => errors.push(text) },
      launchBrowser: async () => {
        launchCalled = true;
        throw new Error('browser must not be launched for --list');
      },
    });
    expect(code).toBe(0);
    expect(errors).toEqual([]);
    expect(launchCalled).toBe(false);
    const lines = output.join('').trim().split('\n');
    expect(lines).toHaveLength(6);
    const ids = lines.map((line) => line.split(' — ')[0]);
    expect(ids).toEqual([
      'account-settings',
      'import-mapping',
      'login',
      'monthly-report',
      'tagging-rules',
      'yearly-report',
    ]);
    for (const line of lines) {
      expect(line).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)* — .+$/);
    }
    expect(buujaiDbSnapshot()).toEqual(before);
  });

  test('usage errors print shot: on stderr and return 2 without launching a browser', async () => {
    const errors = [];
    const output = [];
    let launchCalled = false;
    const code = await main(['--db=tmp/never.sqlite'], {
      stdout: { write: (text) => output.push(text) },
      stderr: { write: (text) => errors.push(text) },
      launchBrowser: async () => {
        launchCalled = true;
        throw new Error('must not launch');
      },
    });
    expect(code).toBe(2);
    expect(launchCalled).toBe(false);
    expect(output).toEqual([]);
    expect(errors.join('')).toMatch(/^shot: /);
  });

  test('missing/invalid script modules return 2 before launching a browser', async () => {
    const dir = fs.mkdtempSync(path.join(TMP_BASE, 'shot-script-'));
    try {
      const badFile = path.join(dir, 'bad.shot.js');
      fs.writeFileSync(badFile, 'export default { id: "Bad_Id", async run() {} };\n');
      const noRunFile = path.join(dir, 'no-run.shot.js');
      fs.writeFileSync(noRunFile, 'export default { id: "no-run", title: "x" };\n');
      for (const argv of [
        ['--script=does-not-exist.shot.js'],
        ['--script=' + badFile],
        ['--script=' + noRunFile],
      ]) {
        const errors = [];
        let launchCalled = false;
        const code = await main(argv, {
          stdout: { write: () => {} },
          stderr: { write: (text) => errors.push(text) },
          launchBrowser: async () => {
            launchCalled = true;
            throw new Error('must not launch');
          },
        });
        expect(code, argv.join(' ')).toBe(2);
        expect(launchCalled).toBe(false);
        expect(errors.join('')).toMatch(/^shot: /);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('browser launch failure returns 2 with the e2e:install hint', async () => {
    const errors = [];
    const code = await main(['--route=#/reports/2026', '--seed=demo'], {
      stdout: { write: () => {} },
      stderr: { write: (text) => errors.push(text) },
      launchBrowser: async () => {
        throw new Error('Executable does not exist');
      },
    });
    expect(code).toBe(2);
    const text = errors.join('');
    expect(text).toMatch(/^shot: could not launch firefox: Executable does not exist/);
    expect(text).toContain('Run: bun run e2e:install');
  });

  test('CLI subprocess rejects --db and never creates buujai.sqlite or the passed file', () => {
    const before = buujaiDbSnapshot();
    const shouldNotExist = path.join('tmp', 'shot-test-never-created.sqlite');
    const absolute = path.join(ROOT, shouldNotExist);
    if (fs.existsSync(absolute)) fs.rmSync(absolute, { force: true });
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, 'tests', 'screens', 'run.shot.js'), '--db=' + shouldNotExist],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: Object.assign({}, process.env, {
          PLAYWRIGHT_BROWSERS_PATH: path.join(ROOT, 'tmp', 'pw-browsers'),
        }),
      }
    );
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/^shot: /);
    expect(fs.existsSync(absolute)).toBe(false);
    expect(buujaiDbSnapshot()).toEqual(before);
  });
});

describe('shot scene discovery', () => {
  test('discovers the six README scenes with non-empty titles and run functions', async () => {
    const scenes = await discoverScenes();
    expect(scenes.map((scene) => scene.id)).toEqual([
      'account-settings',
      'import-mapping',
      'login',
      'monthly-report',
      'tagging-rules',
      'yearly-report',
    ]);
    for (const scene of scenes) {
      expect(typeof scene.title).toBe('string');
      expect(scene.title.trim().length).toBeGreaterThan(0);
      expect(typeof scene.run).toBe('function');
      expect(['none', 'empty', 'demo']).toContain(scene.seed);
      expect('fullPage' in scene).toBe(false);
      expect(scene.fixedNow, scene.id + ' fixedNow').toBe(DEMO_NOW);
    }
    const login = scenes.find((scene) => scene.id === 'login');
    expect(login.seed).toBe('none');
    const yearly = scenes.find((scene) => scene.id === 'yearly-report');
    expect(yearly.seed).toBe('demo');
    const settings = scenes.find((scene) => scene.id === 'account-settings');
    expect(settings.seed).toBe('demo');
  });

  test('invalid fixedNow values raise UsageError; scenes without fixedNow are allowed', async () => {
    const dir = fs.mkdtempSync(path.join(TMP_BASE, 'shot-fixednow-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'bad-now.shot.js'),
        "export default { id: 'bad-now', title: 'Bad now', fixedNow: 'not-a-date', async run() {} };\n"
      );
      await expectUsageAsync(discoverScenes(dir), /fixedNow/);
      fs.writeFileSync(
        path.join(dir, 'bad-now.shot.js'),
        "export default { id: 'bad-now', title: 'Bad now', fixedNow: '2026-03-15', async run() {} };\n"
      );
      await expectUsageAsync(discoverScenes(dir), /fixedNow/);
      fs.rmSync(path.join(dir, 'bad-now.shot.js'));

      fs.writeFileSync(
        path.join(dir, 'good-now.shot.js'),
        "export default { id: 'good-now', title: 'Good now', fixedNow: '2026-03-15T09:30:00.000Z', async run() {} };\n"
      );
      const withNow = await discoverScenes(dir);
      expect(withNow[0].fixedNow).toBe(DEMO_NOW);
      fs.rmSync(path.join(dir, 'good-now.shot.js'));

      fs.writeFileSync(
        path.join(dir, 'no-now.shot.js'),
        "export default { id: 'no-now', title: 'No now', async run() {} };\n"
      );
      const withoutNow = await discoverScenes(dir);
      expect(withoutNow[0].fixedNow).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('invalid modules, non-kebab ids and duplicate ids raise UsageError', async () => {
    const dir = fs.mkdtempSync(path.join(TMP_BASE, 'shot-scenes-'));
    try {
      fs.writeFileSync(path.join(dir, 'alpha.shot.js'), "export default { id: 'alpha', title: 'Alpha', async run() {} };\n");
      let scenes = await discoverScenes(dir);
      expect(scenes).toHaveLength(1);
      expect(scenes[0].id).toBe('alpha');

      fs.writeFileSync(path.join(dir, 'broken.shot.js'), "export default { id: 'broken', title: 'Broken' };\n");
      await expectUsageAsync(discoverScenes(dir), /Invalid scene module/);
      fs.rmSync(path.join(dir, 'broken.shot.js'));

      fs.writeFileSync(path.join(dir, 'bad-id.shot.js'), "export default { id: 'Bad_Id', title: 'Bad', async run() {} };\n");
      await expectUsageAsync(discoverScenes(dir), /kebab-case/);
      fs.rmSync(path.join(dir, 'bad-id.shot.js'));

      fs.writeFileSync(path.join(dir, 'no-title.shot.js'), "export default { id: 'no-title', title: '', async run() {} };\n");
      await expectUsageAsync(discoverScenes(dir), /Invalid scene module/);
      fs.rmSync(path.join(dir, 'no-title.shot.js'));

      fs.writeFileSync(path.join(dir, 'alpha-two.shot.js'), "export default { id: 'alpha', title: 'Duplicate', async run() {} };\n");
      await expectUsageAsync(discoverScenes(dir), /Duplicate scene id/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('shot demo data', () => {
  async function decryptRecords(db) {
    const fixture = await fixtureForDb(db);
    expect(fixture).toBeTruthy();
    const rows = db.query('SELECT id FROM encrypted_records').all();
    const records = [];
    for (const row of rows) {
      const record = await readEncryptedRecord(db, fixture, row.id);
      records.push(record);
    }
    return records;
  }

  function normalizeRecords(records) {
    const tagsById = new Map();
    for (const record of records) {
      if (record.kind === 'tag') tagsById.set(record.id, record.name);
    }
    const tags = [];
    const rules = [];
    const transactions = [];
    const settings = [];
    for (const record of records) {
      if (record.kind === 'tag') {
        tags.push({ name: record.name, color: record.color, createdAt: record.createdAt });
      } else if (record.kind === 'tag_rule') {
        rules.push({
          tag: tagsById.get(record.tagId),
          match: record.match,
          pattern: record.pattern,
          flags: record.flags,
          caseSensitive: record.caseSensitive,
          priority: record.priority,
          enabled: record.enabled,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        });
      } else if (record.kind === 'transaction') {
        transactions.push({
          occurredOn: record.occurredOn,
          title: record.title,
          amountMinor: record.amountMinor,
          currency: record.currency,
          fingerprint: record.fingerprint,
          source: record.source,
          importBatchId: record.importBatchId,
          sourceRow: record.sourceRow,
          tags: (record.tags || [])
            .map((assignment) => ({
              tag: tagsById.get(assignment.tagId),
              source: assignment.source,
              createdAt: assignment.createdAt,
            }))
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
          createdAt: record.createdAt,
        });
      } else if (record.kind === 'account_settings') {
        settings.push({
          currency: record.currency,
          idleTimeoutMinutes: record.idleTimeoutMinutes,
          updatedAt: record.updatedAt,
        });
      }
    }
    const byJson = (a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b));
    tags.sort(byJson);
    rules.sort(byJson);
    transactions.sort(byJson);
    return { tags, rules, transactions, settings };
  }

  function matchesRule(rule, title) {
    if (rule.match === 'regex') {
      return new RegExp(rule.pattern, rule.flags == null ? '' : String(rule.flags)).test(title);
    }
    const haystack = rule.caseSensitive ? title : title.toLowerCase();
    const needle = rule.caseSensitive ? rule.pattern : rule.pattern.toLowerCase();
    if (rule.match === 'contains') return haystack.indexOf(needle) !== -1;
    if (rule.match === 'starts_with') return haystack.indexOf(needle) === 0;
    if (rule.match === 'equals') return haystack === needle;
    return false;
  }

  test('DEMO_USER_AGENT renders as the friendly Firefox on Linux label', () => {
    const loader = createAmdLoader({
      jsDir: path.join(ROOT, 'src/client/js'),
      templatesDir: path.join(ROOT, 'src/client/templates'),
      handlebars: { compile() { throw new Error('templates not needed'); } },
    });
    const { browserLabel } = loader.load('util/browser-label');
    expect(browserLabel(DEMO_USER_AGENT)).toBe('Firefox on Linux');
  });

  test('seedDemoData is deterministic and produces the documented demo shape', async () => {
    expect(DEMO_NOW).toBe('2026-03-15T09:30:00.000Z');
    expect(DEMO_SESSION_SIGNED_IN).toBe('2026-03-13T09:30:00.000Z');
    expect(DEMO_USER_AGENT).toBe(
      'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'
    );
    const db1 = openDatabase(':memory:');
    const db2 = openDatabase(':memory:');
    try {
      const counts1 = await seedDemoData(db1);
      const counts2 = await seedDemoData(db2);
      expect(counts1).toEqual({ tags: 8, rules: 7, transactions: 35 });
      expect(counts2).toEqual(counts1);

      const normalized1 = normalizeRecords(await decryptRecords(db1));
      const normalized2 = normalizeRecords(await decryptRecords(db2));
      expect(normalized2).toEqual(normalized1);

      expect(normalized1.tags.map((tag) => tag.name).sort()).toEqual(
        [
          'Groceries',
          'Dining',
          'Transport',
          'Utilities',
          'Rent',
          'Entertainment',
          'Health',
          'Subscriptions',
        ].sort()
      );
      expect(normalized1.rules).toHaveLength(7);
      expect(normalized1.rules.map((rule) => rule.priority).sort((a, b) => a - b)).toEqual([
        100, 200, 300, 400, 500, 600, 700,
      ]);
      const matchTypes = new Set(normalized1.rules.map((rule) => rule.match));
      expect(matchTypes.has('contains')).toBe(true);
      expect(matchTypes.has('starts_with')).toBe(true);
      expect(matchTypes.has('equals')).toBe(true);
      expect(matchTypes.has('regex')).toBe(true);
      expect(DEMO_RULES).toHaveLength(7);

      expect(normalized1.transactions).toHaveLength(35);
      const ruleByTag = new Map(normalized1.rules.map((rule) => [rule.tag, rule]));
      let positiveIncome = 0;
      let positiveTaggedRefund = 0;
      let untagged = 0;
      const months = new Set();
      for (const tx of normalized1.transactions) {
        expect(tx.occurredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(tx.occurredOn.startsWith(String(DEMO_YEAR) + '-')).toBe(true);
        expect(Number.isInteger(tx.amountMinor)).toBe(true);
        const month = tx.occurredOn.slice(0, 7);
        months.add(month);
        if (tx.tags.length === 0) untagged += 1;
        if (tx.amountMinor > 0 && tx.tags.length === 0) positiveIncome += 1;
        if (tx.amountMinor > 0 && tx.tags.length > 0) positiveTaggedRefund += 1;
        for (const assignment of tx.tags) {
          const rule = ruleByTag.get(assignment.tag);
          if (assignment.source === 'manual') {
            if (rule) expect(matchesRule(rule, tx.title)).toBe(false);
          } else {
            expect(rule, 'rule exists for tag ' + assignment.tag).toBeTruthy();
            expect(assignment.source).toBe('rule');
            expect(matchesRule(rule, tx.title), tx.title + ' matches ' + rule.tag).toBe(true);
          }
        }
      }
      expect(untagged).toBeGreaterThan(0);
      expect(positiveIncome).toBeGreaterThanOrEqual(1);
      expect(positiveTaggedRefund).toBeGreaterThanOrEqual(1);
      const march = normalized1.transactions.filter(
        (tx) => tx.occurredOn.slice(0, 7) === String(DEMO_YEAR) + '-03'
      );
      expect(march.length).toBeGreaterThanOrEqual(4);
      const marchTags = new Set();
      for (const tx of march) {
        for (const assignment of tx.tags) marchTags.add(assignment.tag);
      }
      expect(marchTags.size).toBeGreaterThanOrEqual(3);

      // Every month January–November has 2–5 entries.
      for (let month = 1; month <= 11; month++) {
        const key = DEMO_YEAR + '-' + String(month).padStart(2, '0');
        const count = normalized1.transactions.filter((tx) =>
          tx.occurredOn.startsWith(key)
        ).length;
        expect(count, key + ' transaction count').toBeGreaterThanOrEqual(2);
        expect(count, key + ' transaction count').toBeLessThanOrEqual(5);
      }

      expect(normalized1.settings).toHaveLength(1);
      expect(normalized1.settings[0].currency).toBe('CAD');
      expect(normalized1.settings[0].idleTimeoutMinutes).toBe(30);
    } finally {
      db1.close();
      db2.close();
    }
  });
});

describe('shot output paths and slugs', () => {
  test('route slug examples', () => {
    expect(routeSlug('#/reports/2026')).toBe('reports-2026');
    expect(routeSlug('#/reports/2026/03')).toBe('reports-2026-03');
    expect(routeSlug('#/')).toBe('home');
    expect(routeSlug('#/join?code=a&email=b')).toBe('join-code-a-email-b');
    expect(routeSlug('/reports/2026')).toBe('reports-2026');
  });

  test('default directories, relative resolution and output file names', () => {
    expect(defaultOutDir('scene')).toBe(path.join(ROOT, 'docs', 'screenshots'));
    expect(defaultOutDir('route')).toBe(path.join(ROOT, 'tmp', 'shots'));
    expect(defaultOutDir('script')).toBe(path.join(ROOT, 'tmp', 'shots'));
    expect(resolveOutDir({ mode: 'scene' })).toBe(path.join(ROOT, 'docs', 'screenshots'));
    expect(resolveOutDir({ mode: 'route' })).toBe(path.join(ROOT, 'tmp', 'shots'));
    expect(resolveOutDir({ mode: 'script', outDir: 'custom/out' })).toBe(
      path.join(ROOT, 'custom', 'out')
    );
    const absolute = path.join(TMP_BASE, 'shot-abs-dir');
    expect(resolveOutDir({ mode: 'scene', outDir: absolute })).toBe(absolute);
    expect(resolveRepoPath('tmp/x')).toBe(path.join(ROOT, 'tmp', 'x'));
    expect(resolveRepoPath(absolute)).toBe(absolute);

    expect(routeOutputPath({ route: '#/reports/2026' })).toBe(
      path.join(ROOT, 'tmp', 'shots', 'reports-2026.png')
    );
    expect(routeOutputPath({ route: '#/reports/2026/03' })).toBe(
      path.join(ROOT, 'tmp', 'shots', 'reports-2026-03.png')
    );
    expect(routeOutputPath({ route: '#/', out: 'tmp/custom/out.png' })).toBe(
      path.join(ROOT, 'tmp', 'custom', 'out.png')
    );
    expect(sceneOutputPath({ sceneId: 'login' })).toBe(
      path.join(ROOT, 'docs', 'screenshots', 'login.png')
    );
    expect(sceneOutputPath({ sceneId: 'login', outDir: 'custom/scenes' })).toBe(
      path.join(ROOT, 'custom', 'scenes', 'login.png')
    );
    expect(scriptShotPath({ scriptId: 'income-card', name: 'yearly' })).toBe(
      path.join(ROOT, 'tmp', 'shots', 'income-card-yearly.png')
    );
    expect(
      sceneExtraShotPath({ sceneId: 'login', name: 'after', outDir: 'custom/scenes' })
    ).toBe(path.join(ROOT, 'custom', 'scenes', 'login-after.png'));

    expect(scriptIdFromFile('tmp/shots/income-card.shot.js')).toBe('income-card');
    expect(scriptIdFromFile('tmp/shots/Income_Card.shot.js')).toBe('income-card');
    expect(scriptIdFromFile('foo.js')).toBe('foo');

    expect(formatOutputPath(path.join(ROOT, 'docs', 'screenshots', 'login.png'))).toBe(
      'docs/screenshots/login.png'
    );
    const external = path.join(TMP_BASE, 'outside-shot.png');
    expect(formatOutputPath(external)).toBe(external.split(path.sep).join('/'));
  });

  test('kebab-case names are enforced', () => {
    expect(isValidKebabName('income-card')).toBe(true);
    expect(isValidKebabName('yearly-report')).toBe(true);
    expect(validateKebabName('income-card')).toBe('income-card');
    for (const bad of ['Income', 'income_card', '-bad', 'bad-', 'bad--name', '', 'a b']) {
      expect(isValidKebabName(bad)).toBe(false);
      expect(() => validateKebabName(bad)).toThrow();
    }
    expect(() => scriptShotPath({ scriptId: 'income-card', name: 'Bad_Name' })).toThrow();
    expect(() => sceneOutputPath({ sceneId: 'Bad' })).toThrow();
  });
});

describe('shot observation formatting', () => {
  test('observed lines redact fixture secrets, seeded titles, data:image and base64 payloads', () => {
    const formattedSecret = clientCrypto.formatSecretKey(FIXED_SECRET_KEY);
    const seededTitle = 'Corner Bakery';
    const secrets = [FIXED_SECRET_KEY, formattedSecret, FIXTURE_PASSWORD, seededTitle];
    const base64 =
      'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0NTY3ODk=';
    const line = formatObservedLine(
      'boom ' +
        secrets.join(' ') +
        ' ' +
        base64 +
        '\ndata:image/png;base64,' +
        base64,
      secrets
    );
    expect(line.startsWith('observed: ')).toBe(true);
    expect(line).toContain('[redacted]');
    expect(line).not.toContain('\n');
    for (const secret of secrets) {
      expect(line.includes(secret)).toBe(false);
    }
    expect(line.toLowerCase()).not.toContain('data:image');
    expect(line).not.toContain(base64);
    expect(line.match(/[A-Za-z0-9+/]{40,}={0,2}/g) || []).toEqual([]);
    expect(line.match(/[A-Za-z0-9_-]{40,}/g) || []).toEqual([]);

    expect(
      formatShotLine({
        label: 'yearly-report',
        printPath: 'docs/screenshots/yearly-report.png',
        browser: 'firefox',
        theme: 'light',
        viewport: { width: 1280, height: 800 },
        fullPage: true,
      })
    ).toBe('shot yearly-report -> docs/screenshots/yearly-report.png (firefox, light, 1280x800, full page)');
  });
});

describe('shot frozen clock and README session fixture', () => {
  test('withFixedClock freezes Date.now/no-arg new Date, restores on success and throw, and the fixture session returns frozen timestamps', async () => {
    const realBefore = Date.now();
    const fixedMs = Date.parse(DEMO_NOW);
    const result = await withFixedClock(DEMO_NOW, async () => {
      expect(Date.now()).toBe(fixedMs);
      expect(new Date().toISOString()).toBe(DEMO_NOW);
      expect(new Date(fixedMs).toISOString()).toBe(DEMO_NOW);
      expect(new Date('2020-01-02T03:04:05.000Z').toISOString()).toBe(
        '2020-01-02T03:04:05.000Z'
      );
      expect(Date.parse('2020-01-02T03:04:05.000Z')).toBe(
        Date.UTC(2020, 0, 2, 3, 4, 5)
      );
      expect(new Date() instanceof Date).toBe(true);

      const app = createInMemoryApp();
      try {
        const auth = seedAuth(app.db, { email: DEMO_EMAIL });
        applyReadmeSessionFixture(app.db, auth, DEMO_NOW);
        const response = await app.get('/api/sessions', { cookie: auth.cookie });
        expect(response.status).toBe(200);
        expect(response.body.data.total).toBe(1);
        const current = response.body.data.items.find((item) => item.current);
        expect(current).toBeTruthy();
        expect(current.userAgent).toBe(DEMO_USER_AGENT);
        expect(current.createdAt).toBe(DEMO_SESSION_SIGNED_IN);
        expect(current.lastSeenAt).toBe(DEMO_NOW);
        expect(current.expiresAt).toBe('2026-04-14T09:30:00.000Z');
        const user = app.db
          .query('SELECT created_at, last_active_at FROM users WHERE id = ?')
          .get(auth.userId);
        expect(user.created_at).toBe(DEMO_SESSION_SIGNED_IN);
        expect(user.last_active_at).toBe(DEMO_NOW);
        const second = await app.get('/api/sessions', { cookie: auth.cookie });
        expect(second.status).toBe(200);
        const secondCurrent = second.body.data.items.find((item) => item.current);
        expect(secondCurrent.lastSeenAt).toBe(DEMO_NOW);
      } finally {
        app.close();
      }
      return 'done';
    });
    expect(result).toBe('done');
    const realAfter = Date.now();
    expect(realAfter).toBeGreaterThanOrEqual(realBefore);
    expect(realAfter - realBefore).toBeLessThan(60000);
    expect(realAfter).not.toBe(fixedMs);
    expect(new Date().toISOString()).not.toBe(DEMO_NOW);

    let caught = null;
    try {
      await withFixedClock(DEMO_NOW, async () => {
        expect(Date.now()).toBe(fixedMs);
        throw new Error('clock boom');
      });
    } catch (err) {
      caught = err;
    }
    expect(caught && caught.message).toBe('clock boom');
    expect(Date.now()).not.toBe(fixedMs);
    expect(new Date().toISOString()).not.toBe(DEMO_NOW);
  });

  test('without fixedNow/fixture a seeded session keeps the real clock and default UA', async () => {
    const before = Date.now();
    const app = createInMemoryApp();
    try {
      const auth = seedAuth(app.db, { email: DEMO_EMAIL });
      const response = await app.get('/api/sessions', { cookie: auth.cookie });
      expect(response.status).toBe(200);
      const current = response.body.data.items.find((item) => item.current);
      expect(current.userAgent).toBe('Unknown browser');
      expect(current.createdAt).not.toBe(DEMO_SESSION_SIGNED_IN);
      expect(current.lastSeenAt).not.toBe(DEMO_NOW);
      expect(Math.abs(Date.parse(current.createdAt) - before)).toBeLessThan(60000);
    } finally {
      app.close();
    }
  });
});

class FakePage extends EventEmitter {
  constructor() {
    super();
    this.urlValue = 'about:blank';
    this.defaultTimeout = 0;
    this.onScreenshot = null;
    this.screenshotCalls = [];
  }
  url() {
    return this.urlValue;
  }
  setDefaultTimeout(ms) {
    this.defaultTimeout = ms;
  }
  async goto(url) {
    this.urlValue = String(url);
  }
  async evaluate() {
    return true;
  }
  async waitForLoadState() {}
  async waitForTimeout() {}
  async screenshot(opts) {
    const file = opts && opts.path;
    if (!file) throw new Error('FakePage screenshot requires a path');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    this.screenshotCalls.push(opts);
    if (typeof this.onScreenshot === 'function') this.onScreenshot(opts);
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

function createFakeBrowser(onContext) {
  return {
    contexts: [],
    closed: false,
    async newContext(options) {
      const context = new FakeContext(options);
      this.contexts.push(context);
      if (typeof onContext === 'function') onContext(context);
      return context;
    },
    async close() {
      this.closed = true;
    },
  };
}

function captureConfig(overrides = {}) {
  return Object.assign(
    {
      viewport: { width: 1280, height: 1200 },
      theme: 'light',
      timeout: 10000,
      browser: 'firefox',
      seed: 'empty',
      seedExplicit: true,
      loggedOut: false,
      fullPage: false,
      waitFor: null,
      waitMs: 0,
      out: null,
      outDir: null,
    },
    overrides
  );
}

describe('shot scene/route/script clock behaviour (fake browser)', () => {
  test('scene with fixedNow freezes process/page clock and applies the README session fixture', async () => {
    const dir = fs.mkdtempSync(path.join(TMP_BASE, 'shot-fixed-scene-'));
    const browser = createFakeBrowser();
    let during = null;
    const scene = {
      id: 'fixed-scene',
      title: 'Fixed scene',
      seed: 'empty',
      fixedNow: DEMO_NOW,
      async run(ctx) {
        during = {
          now: Date.now(),
          iso: new Date().toISOString(),
          session: ctx.state.db.query('SELECT * FROM sessions').get(),
          user: ctx.state.db.query('SELECT * FROM users').get(),
        };
      },
    };
    try {
      await runCapture({
        browser,
        config: captureConfig(),
        target: {
          mode: 'scene',
          scene,
          outDir: dir,
          canonicalPath: path.join(dir, 'fixed-scene.png'),
          fullPage: false,
        },
      });
      expect(during.now).toBe(Date.parse(DEMO_NOW));
      expect(during.iso).toBe(DEMO_NOW);
      expect(during.session.user_agent).toBe(DEMO_USER_AGENT);
      expect(during.session.created_at).toBe(DEMO_SESSION_SIGNED_IN);
      expect(during.session.last_seen_at).toBe(DEMO_NOW);
      expect(during.session.expires_at).toBe('2026-04-14T09:30:00.000Z');
      expect(during.user.created_at).toBe(DEMO_SESSION_SIGNED_IN);
      expect(during.user.last_active_at).toBe(DEMO_NOW);
      expect(browser.contexts).toHaveLength(1);
      expect(browser.contexts[0].initScripts).toHaveLength(3);
      expect(browser.contexts[0].initScripts[1].arg).toBe(DEMO_NOW);
      expect(browser.contexts[0].initScripts[2].arg.key).toMatch(/^buujai\.seenRelease\.v1\.\d+$/);
      expect(typeof browser.contexts[0].initScripts[2].arg.version).toBe('string');
      expect(fs.existsSync(path.join(dir, 'fixed-scene.png'))).toBe(true);
      expect(new Date().toISOString()).not.toBe(DEMO_NOW);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('scene without fixedNow (or with fixedNow disabled) keeps the real clock and default session UA', async () => {
    for (const mode of ['no-fixed-now', 'disabled-fixed-now']) {
      const dir = fs.mkdtempSync(path.join(TMP_BASE, 'shot-plain-scene-'));
      const browser = createFakeBrowser();
      let during = null;
      const scene = {
        id: 'plain-scene',
        title: 'Plain scene',
        seed: 'empty',
        ...(mode === 'disabled-fixed-now' ? { fixedNow: DEMO_NOW } : {}),
        async run(ctx) {
          during = {
            now: Date.now(),
            iso: new Date().toISOString(),
            session: ctx.state.db.query('SELECT * FROM sessions').get(),
          };
        },
      };
      const before = Date.now();
      try {
        await runCapture({
          browser,
          config: captureConfig(),
          target: {
            mode: 'scene',
            scene,
            outDir: dir,
            canonicalPath: path.join(dir, 'plain-scene.png'),
            fullPage: false,
          },
          ...(mode === 'disabled-fixed-now' ? { fixedNow: null } : {}),
        });
        expect(during.now, mode).toBeGreaterThanOrEqual(before);
        expect(during.now - before, mode).toBeLessThan(60000);
        expect(during.iso, mode).not.toBe(DEMO_NOW);
        expect(during.session.user_agent, mode).toBe('Unknown browser');
        expect(during.session.created_at, mode).not.toBe(DEMO_SESSION_SIGNED_IN);
        expect(during.session.last_seen_at, mode).not.toBe(DEMO_NOW);
        expect(browser.contexts[0].initScripts, mode).toHaveLength(2);
        expect(browser.contexts[0].initScripts[1].arg.key, mode).toMatch(
          /^buujai\.seenRelease\.v1\.\d+$/
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  test('route and script captures never freeze the clock or replace the session user agent', async () => {
    const dir = fs.mkdtempSync(path.join(TMP_BASE, 'shot-plain-route-'));
    const before = Date.now();
    try {
      let scriptSeen = null;
      const script = {
        id: 'plain-script',
        title: 'Plain script',
        fullPage: false,
        async run(ctx) {
          scriptSeen = {
            now: Date.now(),
            iso: new Date().toISOString(),
            session: ctx.state.db.query('SELECT * FROM sessions').get(),
          };
        },
      };
      const scriptBrowser = createFakeBrowser();
      await runCapture({
        browser: scriptBrowser,
        config: captureConfig(),
        target: {
          mode: 'script',
          script,
          scriptId: 'plain-script',
          outDir: dir,
          fullPage: false,
        },
      });
      expect(scriptSeen.now).toBeGreaterThanOrEqual(before);
      expect(scriptSeen.now - before).toBeLessThan(60000);
      expect(scriptSeen.iso).not.toBe(DEMO_NOW);
      expect(scriptSeen.session.user_agent).toBe('Unknown browser');
      expect(scriptSeen.session.created_at).not.toBe(DEMO_SESSION_SIGNED_IN);
      expect(scriptSeen.session.last_seen_at).not.toBe(DEMO_NOW);
      expect(scriptBrowser.contexts[0].initScripts).toHaveLength(2);
      expect(scriptBrowser.contexts[0].initScripts[1].arg.key).toMatch(
        /^buujai\.seenRelease\.v1\.\d+$/
      );

      let routeShotTime = null;
      const routeBrowser = createFakeBrowser((context) => {
        context.page.onScreenshot = () => {
          routeShotTime = Date.now();
        };
      });
      const routeFile = path.join(dir, 'home.png');
      await runCapture({
        browser: routeBrowser,
        config: captureConfig(),
        target: {
          mode: 'route',
          hash: '#/',
          label: '#/',
          outFile: routeFile,
          fullPage: false,
        },
      });
      expect(routeShotTime).toBeGreaterThanOrEqual(before);
      expect(routeShotTime - before).toBeLessThan(60000);
      expect(routeShotTime).not.toBe(Date.parse(DEMO_NOW));
      expect(routeBrowser.contexts[0].initScripts).toHaveLength(2);
      expect(routeBrowser.contexts[0].initScripts[1].arg.key).toMatch(
        /^buujai\.seenRelease\.v1\.\d+$/
      );
      expect(fs.existsSync(routeFile)).toBe(true);
      expect(new Date().toISOString()).not.toBe(DEMO_NOW);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
