/**
 * Unit + harness tests for 013:
 * - encrypted-store timing hooks (getLastLoadStats/getLastWriteStats),
 * - bench page source-reference constraints,
 * - report/budget/scaling-gate helpers with synthetic data,
 * - runner CLI smoke, artifacts, zero-knowledge invariant scanning and
 *   `--only`/`--budget-scale` behaviour (short runs only).
 */
import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHarness, ROOT } from './bench/lib/harness.js';
import { seedDataset, markersForDataset } from './bench/lib/seeding.js';
import {
  UI_STEP_LISTS,
  SCENARIOS_META,
  SCENARIO_IDS,
  SCENARIO_META_BY_ID,
} from './bench/lib/scenarios.js';
import {
  summarizeScenario,
  buildScalingSection,
  blockingConcerns,
  renderMarkdown,
  writeArtifacts,
  determineExitCode,
} from './bench/lib/report.js';
import { createAmdLoader } from './browser/amd.js';
import { FIXED_SECRET_KEY } from './browser/crypto-fixtures.js';

const require = createRequire(import.meta.url);
const JS_DIR = path.join(ROOT, 'src/client/js');
const TEMPLATES_DIR = path.join(ROOT, 'src/client/templates');
const CLIENT_DIR = path.join(ROOT, 'src/client');

const pureLoader = createAmdLoader({
  jsDir: JS_DIR,
  templatesDir: TEMPLATES_DIR,
  handlebars: null,
});
const profiles = pureLoader.load('bench/profiles');
const data = pureLoader.load('bench/data');
const stats = pureLoader.load('bench/stats');
const budgets = pureLoader.load('bench/budgets');
const records = pureLoader.load('util/records');

const UI_IDS = Object.keys(UI_STEP_LISTS);
const TMP_BASE = fs.existsSync('/tmp/opencode') ? '/tmp/opencode' : os.tmpdir();

function makeTmp(prefix) {
  return fs.mkdtempSync(path.join(TMP_BASE, 'buujai-bench-' + prefix + '-'));
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function findArtifacts(dir, profile) {
  const files = fs.readdirSync(dir);
  const pattern = new RegExp('^' + profile + '-\\d{8}T\\d{6}Z\\.json$');
  const jsonFiles = files.filter((name) => pattern.test(name));
  expect(jsonFiles.length).toBe(1);
  const base = jsonFiles[0].replace(/\.json$/, '');
  expect(files).toContain(base + '.md');
  expect(files).toContain('latest.json');
  expect(files).toContain('latest.md');
  return {
    files,
    base,
    jsonPath: path.join(dir, base + '.json'),
    mdPath: path.join(dir, base + '.md'),
    latestJsonPath: path.join(dir, 'latest.json'),
    latestMdPath: path.join(dir, 'latest.md'),
  };
}

function runBench(args, timeout = 120000) {
  return spawnSync(process.execPath, ['tests/bench/run.bench.js', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function assertScenarioShape(entry, meta) {
  expect(entry.id).toBe(meta.id);
  expect(entry.layer).toBe(meta.layer);
  expect(typeof entry.metric).toBe('string');
  expect(entry.metric.length).toBeGreaterThan(0);
  expect(entry.unit).toBe(meta.unit);
  expect(Array.isArray(entry.samples)).toBe(true);
  expect(entry.samples.length).toBeGreaterThan(0);
  for (const value of entry.samples) {
    expect(typeof value).toBe('number');
    expect(Number.isFinite(value)).toBe(true);
  }
  for (const field of ['min', 'median', 'p95', 'max']) {
    expect(typeof entry[field]).toBe('number');
    expect(Number.isFinite(entry[field])).toBe(true);
  }
  expect(Object.prototype.hasOwnProperty.call(entry, 'budget')).toBe(true);
  expect(['PASS', 'FAIL', 'INFO']).toContain(entry.verdict);
  expect(entry.details && typeof entry.details === 'object' && !Array.isArray(entry.details)).toBe(true);
  expect(entry.datasetRestored).toBe(true);
}

function scanArtifactsForLeaks(text, markers) {
  for (const marker of markers) {
    expect(text.includes(marker)).toBe(false);
  }
  const base64Runs = text.match(/[A-Za-z0-9+/]{64,}={0,2}/g) || [];
  expect(base64Runs).toEqual([]);
}

// ---------------------------------------------------------------------------
// Store timing hooks
// ---------------------------------------------------------------------------

async function withHarness(fn) {
  const harness = await createHarness();
  try {
    return await fn(harness);
  } finally {
    try {
      harness.modules.store.clear();
    } catch {
      /* ignore */
    }
    harness.restoreGlobals();
  }
}

async function seedProfile(harness, profileName, seed = profiles.DEFAULT_SEED) {
  const modules = harness.modules;
  const profile = profileName === 'scaling1000' ? modules.profiles.scalingProfile(1000) : profileName;
  const dataset = modules.data.buildDataset(profile, { seed, name: profileName });
  await seedDataset({
    db: harness.db,
    crypto: modules.crypto,
    fixture: harness.fixture,
    dataset,
  });
  return dataset;
}

function recordTotal(dataset) {
  let total = 0;
  for (const kind of ['tag', 'tag_rule', 'transaction', 'redaction_rule', 'import_batch']) {
    total += (dataset.records[kind] || []).length;
  }
  return total;
}

describe('encrypted-store timing hooks', () => {
  test('fresh, cleared and initEmpty stores expose null stats', async () => {
    await withHarness(async (harness) => {
      const store = harness.modules.store;
      expect(store.getLastLoadStats()).toBeNull();
      expect(store.getLastWriteStats()).toBeNull();
      store.clear();
      expect(store.getLastLoadStats()).toBeNull();
      expect(store.getLastWriteStats()).toBeNull();
      store.initEmpty(harness.fixture.dekKey);
      expect(store.isReady()).toBe(true);
      expect(store.getLastLoadStats()).toBeNull();
      expect(store.getLastWriteStats()).toBeNull();
    });
  });

  test('load() records non-negative phase timings and leaves the cache unchanged', async () => {
    await withHarness(async (harness) => {
      const dataset = await seedProfile(harness, 'smoke');
      const total = recordTotal(dataset);
      const store = harness.modules.store;
      const result = await store.load(harness.fixture.dekKey);
      expect(result).toEqual({ count: total });

      const loadStats = store.getLastLoadStats();
      expect(loadStats).not.toBeNull();
      for (const field of [
        'totalMs',
        'fetchMs',
        'decryptMs',
        'validateRecordMs',
        'crossValidateMs',
        'hydrateMs',
        'upgradePersistMs',
      ]) {
        expect(typeof loadStats[field]).toBe('number');
        expect(Number.isFinite(loadStats[field])).toBe(true);
        expect(loadStats[field]).toBeGreaterThanOrEqual(0);
      }
      expect(loadStats.recordCount).toBe(total);
      expect(loadStats.pageCount).toBe(Math.ceil(total / 1000));
      expect(loadStats.pageCount).toBeGreaterThanOrEqual(1);
      expect(loadStats.upgradePersistMs).toBe(0);

      // Timing is behaviour-neutral: cache contents and load result are unchanged.
      expect(store.count()).toBe(total);
      expect(store.getAll('tag').length).toBe(dataset.records.tag.length);
      expect(store.getAll('transaction').length).toBe(dataset.records.transaction.length);
      const firstTx = dataset.records.transaction[0];
      const cached = store.get(firstTx.id);
      expect(cached).not.toBeNull();
      expect(cached.title).toBe(firstTx.payload.title);
      expect(cached.amountMinor).toBe(firstTx.payload.amountMinor);
      expect(cached.occurredOn).toBe(firstTx.payload.occurredOn);

      // The returned stats object is a copy.
      loadStats.totalMs = -1;
      expect(store.getLastLoadStats().totalMs).toBeGreaterThanOrEqual(0);
    });
  });

  test('load() reports pageCount === ceil(recordCount / 1000) for multi-page sets', async () => {
    await withHarness(async (harness) => {
      const dataset = await seedProfile(harness, 'scaling1000');
      const total = recordTotal(dataset);
      expect(total).toBe(1044);
      const store = harness.modules.store;
      const result = await store.load(harness.fixture.dekKey);
      expect(result).toEqual({ count: total });
      const loadStats = store.getLastLoadStats();
      expect(loadStats.recordCount).toBe(1044);
      expect(loadStats.pageCount).toBe(Math.ceil(1044 / 1000));
      expect(loadStats.pageCount).toBe(2);
      expect(loadStats.upgradePersistMs).toBe(0);
      for (const field of ['totalMs', 'fetchMs', 'decryptMs', 'validateRecordMs', 'crossValidateMs', 'hydrateMs']) {
        expect(loadStats[field]).toBeGreaterThanOrEqual(0);
      }
    });
  });

  test('write timing hooks cover save, applyBatch, remove, removeMany, validation failure and clear', async () => {
    await withHarness(async (harness) => {
      const dataset = await seedProfile(harness, 'smoke');
      const baseCount = recordTotal(dataset);
      const store = harness.modules.store;
      const crypto = harness.modules.crypto;
      const upgrades = harness.modules.upgrades;
      await store.load(harness.fixture.dekKey);
      expect(store.count()).toBe(baseCount);
      const stamp = '2026-11-30T12:00:00.000Z';

      // save(): new tag
      const savedTag = await store.save('tag', {
        name: 'Bench Timing Tag',
        color: '#112233',
        createdAt: stamp,
      });
      expect(typeof savedTag.id).toBe('string');
      expect(store.get(savedTag.id).name).toBe('Bench Timing Tag');
      expect(store.count()).toBe(baseCount + 1);
      let writeStats = store.getLastWriteStats();
      expect(writeStats).not.toBeNull();
      expect(writeStats.putCount).toBe(1);
      expect(writeStats.deleteCount).toBe(0);
      expect(writeStats.recordCount).toBe(store.count());
      for (const field of ['validateMs', 'encryptMs', 'persistMs', 'totalMs']) {
        expect(typeof writeStats[field]).toBe('number');
        expect(Number.isFinite(writeStats[field])).toBe(true);
        expect(writeStats[field]).toBeGreaterThanOrEqual(0);
      }

      // applyBatch(): two puts, no deletes
      const batchApplied = await store.applyBatch({
        puts: [
          { kind: 'tag', payload: { name: 'Bench Applied One', color: '#223344', createdAt: stamp } },
          { kind: 'tag', payload: { name: 'Bench Applied Two', color: '#334455', createdAt: stamp } },
        ],
        deletes: [],
      });
      expect(batchApplied).toEqual({ put: 2, deleted: 0 });
      expect(store.count()).toBe(baseCount + 3);
      writeStats = store.getLastWriteStats();
      expect(writeStats.putCount).toBe(2);
      expect(writeStats.deleteCount).toBe(0);
      expect(writeStats.recordCount).toBe(store.count());

      const appliedTags = store.getAll('tag').filter((tag) => tag.name.indexOf('Bench Applied') === 0);
      expect(appliedTags.length).toBe(2);
      const appliedIds = appliedTags.map((tag) => tag.id);

      // remove(): one delete
      await store.remove(appliedIds[0]);
      expect(store.count()).toBe(baseCount + 2);
      expect(store.get(appliedIds[0])).toBeNull();
      writeStats = store.getLastWriteStats();
      expect(writeStats.putCount).toBe(0);
      expect(writeStats.deleteCount).toBe(1);
      expect(writeStats.recordCount).toBe(store.count());

      // removeMany(): two deletes
      const removed = await store.removeMany([appliedIds[1], savedTag.id]);
      expect(removed).toEqual({ put: 0, deleted: 2 });
      expect(store.count()).toBe(baseCount);
      writeStats = store.getLastWriteStats();
      expect(writeStats.putCount).toBe(0);
      expect(writeStats.deleteCount).toBe(2);
      expect(writeStats.recordCount).toBe(store.count());

      // Failed validation rejects with the same error as direct validation and
      // no timing error; stats reset to null and the cache is untouched.
      const badFields = { name: '', color: '#112233', createdAt: stamp };
      const badPayload = Object.assign(
        { v: upgrades.CURRENT_RECORD_VERSION, kind: 'tag' },
        badFields
      );
      let directError = null;
      try {
        records.validateRecord('tag', badPayload, {
          id: 'a'.repeat(32),
          version: upgrades.CURRENT_RECORD_VERSION,
        });
      } catch (err) {
        directError = err;
      }
      expect(directError).not.toBeNull();
      const beforeFailed = store.count();
      let saveError = null;
      try {
        await store.save('tag', badFields);
      } catch (err) {
        saveError = err;
      }
      expect(saveError).not.toBeNull();
      expect(saveError.code).toBe(directError.code);
      expect(saveError.message).toBe(directError.message);
      expect(store.getLastWriteStats()).toBeNull();
      expect(store.count()).toBe(beforeFailed);

      const dbRowsBefore = harness.db.query('SELECT COUNT(*) AS n FROM encrypted_records').get().n;
      let batchError = null;
      try {
        await store.applyBatch({
          puts: [
            { kind: 'tag', payload: { name: 'Bench Duplicate', color: '#445566', createdAt: stamp } },
            { kind: 'tag', payload: { name: 'Bench Duplicate', color: '#556677', createdAt: stamp } },
          ],
          deletes: [],
        });
      } catch (err) {
        batchError = err;
      }
      expect(batchError).not.toBeNull();
      expect(batchError.code).toBe('DATA_CORRUPT');
      expect(batchError.message).toMatch(/Duplicate tag name/);
      expect(store.getLastWriteStats()).toBeNull();
      expect(store.count()).toBe(beforeFailed);
      const dbRowsAfter = harness.db.query('SELECT COUNT(*) AS n FROM encrypted_records').get().n;
      expect(dbRowsAfter).toBe(dbRowsBefore);

      // clear() resets both hooks to null.
      expect(store.getLastLoadStats()).not.toBeNull();
      store.clear();
      expect(store.getLastLoadStats()).toBeNull();
      expect(store.getLastWriteStats()).toBeNull();

      // Silence unused-variable lint for crypto (fixture key already validated).
      expect(typeof crypto.generateRecordId()).toBe('string');
    });
  });

  test('harness zero-knowledge scanner passes on encrypted traffic and detects leaks', async () => {
    await withHarness(async (harness) => {
      const dataset = await seedProfile(harness, 'smoke');
      const store = harness.modules.store;
      await store.load(harness.fixture.dekKey);
      const markers = markersForDataset(dataset, harness.fixture);
      expect(markers.length).toBeGreaterThanOrEqual(4);
      expect(markers).toContain(FIXED_SECRET_KEY);
      expect(markers).toContain(harness.fixture.secretKey);

      const clean = harness.checkZeroKnowledge(markers);
      expect(clean.id).toBe('invariant.zeroKnowledge');
      expect(clean.verdict).toBe('PASS');
      expect(clean.requestsChecked).toBeGreaterThan(0);
      expect(clean.markersChecked).toBeGreaterThan(0);
      expect(clean.reason).toBeUndefined();
      for (const entry of harness.fetchLog) {
        const hay = [entry.url, entry.method, entry.body || ''].join('\n');
        expect(hay.includes(harness.fixture.secretKey)).toBe(false);
      }

      // A plaintext marker in a captured request body is detected.
      await harness.rawRequest('POST', '/api/records/batch', {
        puts: [],
        deletes: [],
        leak: markers[0],
      });
      const requestLeak = harness.checkZeroKnowledge(markers);
      expect(requestLeak.verdict).toBe('FAIL');
      expect(requestLeak.reason).toBe('PLAINTEXT_IN_REQUEST');
      harness.fetchLog.pop();
      expect(harness.checkZeroKnowledge(markers).verdict).toBe('PASS');

      // A plaintext marker written into the DB row is detected.
      const leakId = 'e'.repeat(32);
      harness.db
        .query(
          'INSERT OR REPLACE INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(harness.auth.userId, leakId, 'AAAAAAAAAAAAAAAA', markers[0], '2026-12-01T00:00:00.000Z');
      const dbLeak = harness.checkZeroKnowledge(markers);
      expect(dbLeak.verdict).toBe('FAIL');
      expect(dbLeak.reason).toBe('PLAINTEXT_IN_DB');
      harness.deleteRows([leakId]);
      expect(harness.checkZeroKnowledge(markers).verdict).toBe('PASS');
    });
  });
});

// ---------------------------------------------------------------------------
// Bench page source / no app-shell linkage
// ---------------------------------------------------------------------------

describe('bench page source constraints', () => {
  function walkFiles(dir, predicate) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkFiles(full, predicate));
      else if (predicate(full)) out.push(full);
    }
    return out;
  }

  test('app sources never reference the bench page', () => {
    const sources = [];
    for (const rel of ['index.html', 'js/main.js', 'js/router.js']) {
      const file = path.join(CLIENT_DIR, rel);
      expect(fs.existsSync(file)).toBe(true);
      sources.push(file);
    }
    for (const file of walkFiles(path.join(CLIENT_DIR, 'js/views'), (f) => f.endsWith('.js'))) {
      sources.push(file);
    }
    for (const file of walkFiles(path.join(CLIENT_DIR, 'templates'), (f) => f.endsWith('.hbs'))) {
      sources.push(file);
    }
    expect(sources.length).toBeGreaterThan(10);
    const forbidden = /bench\.html|bench\/|bench-page/;
    for (const file of sources) {
      const text = fs.readFileSync(file, 'utf8');
      expect({ file: path.relative(ROOT, file), bad: forbidden.test(text) }).toEqual({
        file: path.relative(ROOT, file),
        bad: false,
      });
    }
  });

  test('bench.html, bench.css and bench/page.js exist with the required content', () => {
    const htmlPath = path.join(CLIENT_DIR, 'bench.html');
    const cssPath = path.join(CLIENT_DIR, 'css/bench.css');
    const pagePath = path.join(CLIENT_DIR, 'js/bench/page.js');
    expect(fs.existsSync(htmlPath)).toBe(true);
    expect(fs.existsSync(cssPath)).toBe(true);
    expect(fs.existsSync(pagePath)).toBe(true);

    const html = fs.readFileSync(htmlPath, 'utf8');
    expect(html).toContain('/vendor/bootstrap.min.css');
    expect(html).toContain('/css/app.css');
    expect(html).toContain('/css/bench.css');
    expect(html).toContain('/vendor/require.js');
    expect(html).toMatch(/baseUrl:\s*'\/js'/);
    expect(html).toContain('bench/page');
    expect(html).toContain('js/bench/page');
    expect(html).not.toContain('app-nav');
    expect(html).not.toContain('app-shell');
    expect(html).not.toContain('app-topbar');

    // Exact warning banner text (ignoring the inline <strong> wrapper).
    const bannerText = html
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    expect(bannerText).toContain(
      "Benchmark page — run against a disposable database. It writes synthetic benchmark records into the current account's vault."
    );

    // Controls and environment panel hooks.
    for (const id of [
      'bench-profile',
      'bench-seed',
      'bench-seed-button',
      'bench-run-button',
      'bench-download-button',
      'bench-results-table',
      'bench-concerns',
    ]) {
      expect(html).toContain('id="' + id + '"');
    }
    for (const profile of ['smoke', 'year', 'heavy', 'extreme']) {
      expect(html).toContain('<option value="' + profile + '"');
    }
    expect(html).toMatch(/id="bench-seed"[^>]*value="20261220"|value="20261220"[^>]*id="bench-seed"/);

    const css = fs.readFileSync(cssPath, 'utf8');
    expect(css).toContain('var(--buu-');
    expect(css).not.toMatch(/https?:\/\//);

    const pageSource = fs.readFileSync(pagePath, 'utf8');
    expect(pageSource).toContain('api.vault.get()');
    expect(pageSource).toContain('../components/device-key-store');
    expect(pageSource).toContain('deviceStore.load');
    expect(pageSource).toContain('unwrapLegacyTrustedDek');
    expect(pageSource).toContain('LEGACY_TRUSTED_DEVICE_STORAGE_KEY');
    expect(pageSource).toContain('saveRecords');
    expect(pageSource).toContain('bench-browser-');
    expect(pageSource).toContain('userAgent');
    expect(pageSource).toContain('hardwareConcurrency');
    expect(pageSource).toContain('gate: false');
    expect(pageSource).toContain('repetitions:');
    expect(pageSource).toContain('getLastLoadStats');
    expect(pageSource).toContain('hbs!templates/');
    expect(pageSource).toContain('Blob');
    expect(pageSource).not.toMatch(/\bfetch\s*\(/);
    for (const id of UI_IDS) {
      expect(pageSource).toContain(id);
      for (const step of UI_STEP_LISTS[id]) {
        expect(pageSource).toContain(step);
      }
    }
    // The page signs in with the exact trusted-device instruction.
    expect(pageSource).toContain(
      "Sign in on the main app at / with 'Keep me unlocked on this device' first"
    );
  });

  test('bench/page.js loads through the AMD loader with the real templates', () => {
    const handlebars = require(path.join(CLIENT_DIR, 'vendor/handlebars.min.js'));
    const loader = createAmdLoader({
      jsDir: JS_DIR,
      templatesDir: TEMPLATES_DIR,
      handlebars,
    });
    const page = loader.load('bench/page');
    expect(typeof page.start).toBe('function');
    expect(loader.loadedTemplates).toContain('reports-yearly.hbs');
    expect(loader.loadedTemplates).toContain('reports-monthly.hbs');
    expect(loader.loadedTemplates).toContain('transactions-list.hbs');
    expect(loader.loadedTemplates).toContain('tags-list.hbs');
    expect(loader.loadedTemplates).toContain('rules-list.hbs');
    expect(loader.loadedTemplates).toContain('privacy.hbs');
    expect(loader.loadedTemplates).toContain('partials/pagination.hbs');
  });

  test('UI scenario step lists are declared and match the view data paths', () => {
    expect(UI_IDS).toEqual([
      'ui.ready.reports',
      'ui.ready.reportsMonth',
      'ui.ready.transactions',
      'ui.ready.tags',
      'ui.ready.rules',
      'ui.ready.redaction',
      'ui.action.transactions.search',
      'ui.action.transactions.page2',
      'ui.action.transactions.filterTag',
      'ui.action.reports.monthSwitch',
      'ui.action.reports.prevYear',
    ]);
    for (const id of UI_IDS) {
      const meta = SCENARIO_META_BY_ID[id];
      expect(meta).toBeDefined();
      expect(meta.layer).toBe('ui');
      expect(meta.unit).toBe('ms');
      expect(meta.profiles).toEqual(['smoke', 'year', 'heavy', 'extreme']);
      expect(Array.isArray(UI_STEP_LISTS[id])).toBe(true);
      expect(UI_STEP_LISTS[id].length).toBeGreaterThan(0);
    }
    expect(UI_STEP_LISTS['ui.ready.reports']).toContain("store.getAll('transaction')");
    expect(UI_STEP_LISTS['ui.ready.reports']).toContain('reportsUtil.yearlyReport');
    expect(UI_STEP_LISTS['ui.ready.reportsMonth']).toContain('reportsUtil.monthlyReport');
    expect(UI_STEP_LISTS['ui.ready.transactions']).toContain('transactionsUtil.list');
    expect(UI_STEP_LISTS['ui.ready.tags']).toContain("store.getAll('tag_rule')");
    expect(UI_STEP_LISTS['ui.ready.rules']).toContain('tagRules.ruleToView');
    expect(UI_STEP_LISTS['ui.ready.redaction']).toEqual([
      "store.getAll('redaction_rule')",
      'redactionRules.sortByPositionId',
    ]);
    // 014: reports load reads the store once (no duplicate fetchReport getAll).
    for (const id of [
      'ui.ready.reports',
      'ui.ready.reportsMonth',
      'ui.action.reports.monthSwitch',
      'ui.action.reports.prevYear',
    ]) {
      const steps = UI_STEP_LISTS[id];
      expect(steps.filter((step) => step === "store.getAll('transaction')").length).toBe(1);
      expect(steps.filter((step) => step === "store.getAll('tag')").length).toBe(1);
      expect(steps.filter((step) => step === 'reportsUtil.availableYears').length).toBe(1);
    }
    expect(UI_STEP_LISTS['ui.ready.tags']).toEqual([
      "store.getAll('tag')",
      "store.getAll('transaction')",
      "store.getAll('tag_rule')",
      'tags.aggregateCounts',
      'tags.sortByName',
    ]);

    const scenariosSource = fs.readFileSync(path.join(ROOT, 'tests/bench/lib/scenarios.js'), 'utf8');
    expect(scenariosSource).toContain('UI_STEP_LISTS');
    expect(scenariosSource).toContain('runUiSequence');
    for (const id of UI_IDS) expect(scenariosSource).toContain(id);
  });
});

// ---------------------------------------------------------------------------
// Report / budgets / scaling helpers (synthetic data)
// ---------------------------------------------------------------------------

describe('report and scaling helpers', () => {
  const uiScenario = {
    id: 'ui.ready.transactions',
    layer: 'ui',
    metric: 'post-decrypt view readiness: transactions',
    unit: 'ms',
  };

  test('summarizeScenario computes ui verdict from median and jank flag from p95', () => {
    const passJank = summarizeScenario({
      scenario: uiScenario,
      profile: 'year',
      samples: [10, 20, 30, 160],
      details: { steps: UI_STEP_LISTS['ui.ready.transactions'] },
      stats,
      budgets,
      budgetScale: 1,
    });
    expect(passJank.median).toBe(25);
    expect(passJank.p95).toBe(160);
    expect(passJank.budget).toBe(100);
    expect(passJank.verdict).toBe('PASS');
    expect(passJank.flags).toEqual(['jank']);

    const failNoJank = summarizeScenario({
      scenario: uiScenario,
      profile: 'year',
      samples: [120, 130, 140],
      details: {},
      stats,
      budgets,
      budgetScale: 1,
    });
    expect(failNoJank.median).toBe(130);
    expect(failNoJank.p95).toBe(140);
    expect(failNoJank.verdict).toBe('FAIL');
    expect(failNoJank.flags).toEqual([]);

    // --budget-scale scales the ui median gate as well.
    const scaled = summarizeScenario({
      scenario: uiScenario,
      profile: 'year',
      samples: [25],
      details: {},
      stats,
      budgets,
      budgetScale: 0.1,
    });
    expect(scaled.budget).toBeCloseTo(10, 10);
    expect(scaled.verdict).toBe('FAIL');

    // extreme ui is INFO but still carries the jank flag.
    const extreme = summarizeScenario({
      scenario: uiScenario,
      profile: 'extreme',
      samples: [150],
      details: {},
      stats,
      budgets,
      budgetScale: 1,
    });
    expect(extreme.budget).toBeNull();
    expect(extreme.verdict).toBe('INFO');
  });

  test('blockingConcerns and Markdown name the 100 ms / 150 ms ui reference', () => {
    const breach = summarizeScenario({
      scenario: uiScenario,
      profile: 'year',
      samples: [120, 160],
      details: { steps: UI_STEP_LISTS['ui.ready.transactions'] },
      stats,
      budgets,
      budgetScale: 1,
    });
    const report = {
      version: 1,
      runId: '20261220T120000Z',
      date: '2026-12-20T12:00:00.000Z',
      env: {
        bunVersion: '1.4.5',
        platform: 'linux',
        arch: 'x64',
        cpuModel: 'Test CPU',
        cpuCount: 8,
        totalMemMb: 1024,
        seed: 20261220,
        profile: 'year',
        budgetScale: 1,
        gate: true,
        repetitions: 1,
        gitCommit: null,
      },
      counts: null,
      scenarios: [breach],
      invariants: [
        { id: 'invariant.zeroKnowledge', verdict: 'PASS', requestsChecked: 1, markersChecked: 1 },
      ],
      scaling: null,
    };
    const concerns = blockingConcerns(report);
    expect(concerns.length).toBeGreaterThan(0);
    expect(concerns.some((line) => line.includes('100 ms'))).toBe(true);
    expect(concerns.some((line) => line.includes('150 ms'))).toBe(true);
    const md = renderMarkdown(report);
    const section = md.split('## Blocking concerns')[1] || '';
    expect(section).toContain('100 ms');
    expect(section).toContain('ui.ready.transactions');
  });

  function scalingEntry(id, median, p95 = median) {
    return {
      id,
      layer: 'scaling',
      metric: 'scaling curve',
      unit: 'ms',
      samples: [median],
      min: median,
      median,
      p95,
      max: p95,
      budget: null,
      verdict: 'INFO',
      flags: [],
      details: {},
      datasetRestored: true,
    };
  }

  function makeScalingRuns(values = {}) {
    const v = Object.assign(
      {
        api1000: 10,
        api2000: 12,
        api25000: 14,
        api100000: 15,
        save2000: 20,
        save100000: 50,
        uiReadyTx25000: 20,
        uiReadyTx100000: 30,
        uiSearch25000: 30,
        uiSearch100000: 40,
        load100000: 1000,
      },
      values
    );
    const byN = {
      1000: [scalingEntry('scaling.api.list.page1000', v.api1000)],
      2000: [
        scalingEntry('scaling.api.list.page1000', v.api2000),
        scalingEntry('scaling.save.transaction', v.save2000),
      ],
      25000: [
        scalingEntry('scaling.api.list.page1000', v.api25000),
        scalingEntry('scaling.ui.readyTransactions', v.uiReadyTx25000),
        scalingEntry('scaling.ui.actionSearch', v.uiSearch25000),
      ],
      100000: [
        scalingEntry('scaling.api.list.page1000', v.api100000),
        scalingEntry('scaling.save.transaction', v.save100000),
        scalingEntry('scaling.ui.readyTransactions', v.uiReadyTx100000),
        scalingEntry('scaling.ui.actionSearch', v.uiSearch100000),
        scalingEntry('scaling.load.total', v.load100000),
      ],
    };
    return [1000, 2000, 25000, 100000].map((n) => ({ n, counts: {}, scenarios: byN[n] }));
  }

  test('buildScalingSection exposes ratios, doubling ratios and all four gates', () => {
    const section = buildScalingSection(makeScalingRuns(), { budgetScale: 1, uiBudgetMs: 100 });
    expect(section.ns).toEqual([1000, 2000, 25000, 100000]);
    expect(section.runs.length).toBe(4);
    expect(section.ratios.length).toBeGreaterThan(0);
    const apiRatio = section.ratios.find(
      (r) =>
        r.scenario === 'scaling.api.list.page1000' && r.fromN === 1000 && r.toN === 2000
    );
    expect(apiRatio).toBeDefined();
    expect(apiRatio.ratio).toBe(1.2);
    expect(apiRatio.expectedLinearRatio).toBe(2);
    expect(section.doubling.some((r) => r.scenario === 'scaling.api.list.page1000' && r.n === 2000 && r.halfN === 1000)).toBe(true);

    const gates = Object.fromEntries(section.gates.map((g) => [g.id, g]));
    expect(Object.keys(gates).sort()).toEqual([
      'scaling.gate.apiPage',
      'scaling.gate.loadTotal',
      'scaling.gate.singleSave',
      'scaling.gate.uiReady',
    ]);
    expect(gates['scaling.gate.apiPage'].verdict).toBe('PASS');
    expect(gates['scaling.gate.singleSave'].verdict).toBe('PASS');
    expect(gates['scaling.gate.singleSave'].absoluteBudgetMs).toBe(300);
    expect(gates['scaling.gate.singleSave'].maxRatio).toBe(3);
    expect(gates['scaling.gate.uiReady'].verdict).toBe('PASS');
    expect(gates['scaling.gate.uiReady'].referenceMs).toBe(100);
    expect(gates['scaling.gate.uiReady'].budgetMs).toBe(100);
    expect(gates['scaling.gate.uiReady'].checks.map((c) => c.scenario)).toEqual([
      'scaling.ui.readyTransactions',
      'scaling.ui.actionSearch',
    ]);
    expect(gates['scaling.gate.uiReady'].checks.every((c) => c.verdict === 'PASS')).toBe(true);
    expect(gates['scaling.gate.uiReady'].observed.map((o) => [o.scenario, o.n])).toEqual([
      ['scaling.ui.readyTransactions', 100000],
      ['scaling.ui.actionSearch', 100000],
    ]);
    expect(gates['scaling.gate.loadTotal'].verdict).toBe('PASS');
    expect(gates['scaling.gate.loadTotal'].budgetMs).toBe(30000);
  });

  test('scaling ratio gates ignore --budget-scale while absolute budgets scale', () => {
    const tiny = buildScalingSection(makeScalingRuns(), { budgetScale: 0.001, uiBudgetMs: 100 });
    const tinyGates = Object.fromEntries(tiny.gates.map((g) => [g.id, g]));
    // apiPage is a pure ratio gate: never scaled.
    expect(tinyGates['scaling.gate.apiPage'].verdict).toBe('PASS');
    // Absolute budgets do scale.
    expect(tinyGates['scaling.gate.singleSave'].absoluteBudgetMs).toBeCloseTo(0.3, 10);
    expect(tinyGates['scaling.gate.singleSave'].verdict).toBe('FAIL');
    expect(tinyGates['scaling.gate.uiReady'].budgetMs).toBeCloseTo(0.1, 10);
    expect(tinyGates['scaling.gate.uiReady'].verdict).toBe('FAIL');
    expect(tinyGates['scaling.gate.loadTotal'].budgetMs).toBeCloseTo(30, 10);
    expect(tinyGates['scaling.gate.loadTotal'].verdict).toBe('FAIL');

    // A huge scale still cannot rescue a singleSave ratio breach.
    const ratioBreach = buildScalingSection(
      makeScalingRuns({ save2000: 10, save100000: 50 }),
      { budgetScale: 1000, uiBudgetMs: 100 }
    );
    const breachGate = ratioBreach.gates.find((g) => g.id === 'scaling.gate.singleSave');
    expect(breachGate.absoluteBudgetMs).toBe(300000);
    expect(breachGate.verdict).toBe('FAIL');

    // apiPage ratio breach is independent of budgetScale.
    const apiBreach = buildScalingSection(
      makeScalingRuns({ api1000: 10, api100000: 21 }),
      { budgetScale: 1000, uiBudgetMs: 100 }
    );
    expect(apiBreach.gates.find((g) => g.id === 'scaling.gate.apiPage').verdict).toBe('FAIL');
  });

  test('writeArtifacts creates nested output directories recursively', () => {
    const base = makeTmp('nested-out');
    try {
      const outDir = path.join(base, 'nested', 'deeper', 'results');
      const report = {
        version: 1,
        runId: '20261220T120000Z',
        date: '2026-12-20T12:00:00.000Z',
        env: {
          bunVersion: '1.4.5',
          platform: 'linux',
          arch: 'x64',
          cpuModel: 'Test CPU',
          cpuCount: 8,
          totalMemMb: 1024,
          seed: 20261220,
          profile: 'smoke',
          budgetScale: 1,
          gate: false,
          repetitions: 1,
          gitCommit: null,
        },
        counts: null,
        scenarios: [],
        invariants: [],
        scaling: null,
      };
      const result = writeArtifacts(report, {
        outDir,
        runId: report.runId,
        profile: 'smoke',
      });
      expect(result.jsonPath).toBe(path.join(outDir, 'smoke-20261220T120000Z.json'));
      expect(result.mdPath).toBe(path.join(outDir, 'smoke-20261220T120000Z.md'));
      expect(fs.existsSync(result.jsonPath)).toBe(true);
      expect(fs.existsSync(result.mdPath)).toBe(true);
      expect(fs.existsSync(path.join(outDir, 'latest.json'))).toBe(true);
      expect(fs.existsSync(path.join(outDir, 'latest.md'))).toBe(true);
      expect(readJson(result.jsonPath)).toEqual(report);
      expect(fs.readFileSync(path.join(outDir, 'latest.md'), 'utf8')).toContain(
        '## Blocking concerns'
      );
    } finally {
      removeDir(base);
    }
  });

  test('determineExitCode follows gate/invariant/datasetRestored/no-gate rules', () => {
    const passEntry = { id: 'x', layer: 'store', verdict: 'PASS', datasetRestored: true };
    const failEntry = { id: 'x', layer: 'store', verdict: 'FAIL', datasetRestored: true };
    const passInv = { id: 'invariant.zeroKnowledge', verdict: 'PASS' };
    const failInv = { id: 'invariant.zeroKnowledge', verdict: 'FAIL', reason: 'PLAINTEXT_IN_REQUEST' };

    expect(determineExitCode({ scenarios: [passEntry], invariants: [passInv], scaling: null })).toBe(0);
    expect(determineExitCode({ scenarios: [failEntry], invariants: [passInv], scaling: null })).toBe(1);
    expect(determineExitCode({ scenarios: [failEntry], invariants: [passInv], scaling: null }, { noGate: true })).toBe(0);
    expect(determineExitCode({ scenarios: [passEntry], invariants: [failInv], scaling: null })).toBe(1);
    expect(determineExitCode({ scenarios: [passEntry], invariants: [failInv], scaling: null }, { noGate: true })).toBe(1);
    expect(
      determineExitCode(
        {
          scenarios: [{ id: 'x', layer: 'store', verdict: 'PASS', datasetRestored: false }],
          invariants: [passInv],
          scaling: null,
        },
        { noGate: true }
      )
    ).toBe(1);
    const scalingGateFail = {
      scenarios: [],
      invariants: [passInv],
      scaling: {
        runs: [{ n: 1, scenarios: [passEntry] }],
        gates: [{ id: 'scaling.gate.apiPage', verdict: 'FAIL' }],
      },
    };
    expect(determineExitCode(scalingGateFail)).toBe(1);
    expect(determineExitCode(scalingGateFail, { noGate: true })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Runner CLI / artifacts / zero-knowledge invariants
// ---------------------------------------------------------------------------

describe('runner CLI and artifacts', () => {
  test('--list prints profiles and every scenario id and exits 0', () => {
    const res = runBench(['--list'], 30000);
    expect(res.error).toBeUndefined();
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Profiles: smoke, year, heavy, extreme, scaling');
    for (const profile of ['smoke', 'year', 'heavy', 'extreme', 'scaling']) {
      expect(res.stdout).toContain(profile);
    }
    for (const id of SCENARIO_IDS) {
      expect(res.stdout).toContain(id);
    }
    expect(SCENARIO_IDS.length).toBe(SCENARIOS_META.length);
    expect(new Set(SCENARIO_IDS).size).toBe(SCENARIO_IDS.length);
  }, 30000);

  test('usage errors exit 2 with clear messages', () => {
    const badOnly = runBench(['--profile=year', '--only=not.a.real.scenario'], 30000);
    expect(badOnly.status).toBe(2);
    expect(badOnly.stderr).toContain('Unknown scenario id');
    expect(badOnly.stderr).toContain('crypto.encrypt.record');
    expect(badOnly.stderr).toContain('not.a.real.scenario');

    const badProfile = runBench(['--profile=bogus'], 30000);
    expect(badProfile.status).toBe(2);
    expect(badProfile.stderr).toContain('Unknown profile');
    expect(badProfile.stderr).toContain('smoke');

    const badScale = runBench(['--profile=year', '--budget-scale=0'], 30000);
    expect(badScale.status).toBe(2);
    expect(badScale.stderr).toContain('positive number');

    const negativeScale = runBench(['--profile=year', '--budget-scale=-2'], 30000);
    expect(negativeScale.status).toBe(2);

    const badFlag = runBench(['--nope=1'], 30000);
    expect(badFlag.status).toBe(2);
  }, 60000);

  test('skip note for a known scenario not applicable to the chosen profile', () => {
    const dir = makeTmp('skip');
    try {
      const res = runBench(
        [
          '--profile=smoke',
          '--only=store.applyBatch.5000puts',
          '--repetitions=1',
          '--out=' + dir,
        ],
        60000
      );
      expect(res.status).toBe(0);
      expect(res.stderr).toContain('Skipping store.applyBatch.5000puts: not applicable to profile smoke');
      const artifacts = findArtifacts(dir, 'smoke');
      const report = readJson(artifacts.jsonPath);
      expect(report.scenarios).toEqual([]);
    } finally {
      removeDir(dir);
    }
  }, 60000);

  test('default output dir is <project>/tmp/bench-results and never repo-root bench-results', () => {
    const defaultDir = path.join(ROOT, 'tmp', 'bench-results');
    const rootBenchDir = path.join(ROOT, 'bench-results');
    const dirExisted = fs.existsSync(defaultDir);
    const beforeSet = new Set(dirExisted ? fs.readdirSync(defaultDir) : []);
    const latestJsonPath = path.join(defaultDir, 'latest.json');
    const latestMdPath = path.join(defaultDir, 'latest.md');
    const latestJsonBackup = fs.existsSync(latestJsonPath) ? fs.readFileSync(latestJsonPath) : null;
    const latestMdBackup = fs.existsSync(latestMdPath) ? fs.readFileSync(latestMdPath) : null;
    const rootBenchBefore = fs.existsSync(rootBenchDir) ? new Set(fs.readdirSync(rootBenchDir)) : null;
    const created = [];
    try {
      const res = runBench(
        ['--profile=smoke', '--only=crypto.encrypt.record', '--repetitions=1'],
        60000
      );
      expect(res.error).toBeUndefined();
      expect(res.status).toBe(0);
      expect(fs.existsSync(defaultDir)).toBe(true);
      const after = fs.readdirSync(defaultDir);
      for (const name of after) {
        if (!beforeSet.has(name)) created.push(name);
      }
      const newJson = created.filter((name) => /^smoke-\d{8}T\d{6}Z\.json$/.test(name));
      expect(newJson.length).toBe(1);
      const base = newJson[0].replace(/\.json$/, '');
      expect(after).toContain(base + '.md');
      expect(after).toContain('latest.json');
      expect(after).toContain('latest.md');
      const report = readJson(path.join(defaultDir, newJson[0]));
      expect(report.env.profile).toBe('smoke');
      expect(report.env.seed).toBe(profiles.DEFAULT_SEED);
      expect(readJson(latestJsonPath).env.profile).toBe('smoke');
      expect(fs.readFileSync(latestMdPath, 'utf8')).toContain(
        '# Buujai encryption benchmark report — smoke'
      );
      if (rootBenchBefore === null) {
        expect(fs.existsSync(rootBenchDir)).toBe(false);
      } else {
        expect(new Set(fs.readdirSync(rootBenchDir))).toEqual(rootBenchBefore);
      }
    } finally {
      for (const name of created) {
        fs.rmSync(path.join(defaultDir, name), { force: true });
      }
      if (latestJsonBackup !== null) fs.writeFileSync(latestJsonPath, latestJsonBackup);
      else fs.rmSync(latestJsonPath, { force: true });
      if (latestMdBackup !== null) fs.writeFileSync(latestMdPath, latestMdBackup);
      else fs.rmSync(latestMdPath, { force: true });
      if (!dirExisted) {
        try {
          if (fs.existsSync(defaultDir) && fs.readdirSync(defaultDir).length === 0) {
            fs.rmdirSync(defaultDir);
          }
        } catch {
          /* ignore */
        }
      }
    }
  }, 60000);

  test('smoke run exits 0 under 30s, writes complete artifacts and leaks no plaintext', () => {
    const dir = makeTmp('smoke');
    try {
      const started = Date.now();
      const res = runBench(['--profile=smoke', '--repetitions=1', '--out=' + dir], 60000);
      const elapsed = Date.now() - started;
      expect(res.error).toBeUndefined();
      expect(res.status).toBe(0);
      expect(elapsed).toBeLessThan(30000);

      const artifacts = findArtifacts(dir, 'smoke');
      expect(fs.readFileSync(artifacts.latestJsonPath, 'utf8')).toBe(
        fs.readFileSync(artifacts.jsonPath, 'utf8')
      );
      expect(fs.readFileSync(artifacts.latestMdPath, 'utf8')).toBe(
        fs.readFileSync(artifacts.mdPath, 'utf8')
      );
      const report = readJson(artifacts.jsonPath);
      const jsonText = fs.readFileSync(artifacts.jsonPath, 'utf8');
      const mdText = fs.readFileSync(artifacts.mdPath, 'utf8');

      expect(report.version).toBe(1);
      expect(typeof report.runId).toBe('string');
      expect(report.runId).toMatch(/^\d{8}T\d{6}Z$/);
      expect(typeof report.date).toBe('string');
      expect(Number.isNaN(Date.parse(report.date))).toBe(false);

      const env = report.env;
      expect(typeof env.bunVersion).toBe('string');
      expect(env.bunVersion.length).toBeGreaterThan(0);
      expect(typeof env.platform).toBe('string');
      expect(env.platform.length).toBeGreaterThan(0);
      expect(typeof env.arch).toBe('string');
      expect(typeof env.cpuModel).toBe('string');
      expect(env.cpuModel.length).toBeGreaterThan(0);
      expect(env.cpuCount).toBeGreaterThan(0);
      expect(env.totalMemMb).toBeGreaterThan(0);
      expect(env.seed).toBe(profiles.DEFAULT_SEED);
      expect(env.profile).toBe('smoke');
      expect(env.budgetScale).toBe(1);
      expect(env.gate).toBe(true);
      expect(env.repetitions).toBe(1);

      expect(report.counts).toEqual({
        transactions: 50,
        tags: 5,
        tagRules: 5,
        redactionRules: 2,
        importBatches: 1,
        years: 1,
      });

      const expectedMeta = SCENARIOS_META.filter((meta) => meta.profiles.indexOf('smoke') !== -1);
      expect(report.scenarios.length).toBe(expectedMeta.length);
      expect(new Set(report.scenarios.map((s) => s.id)).size).toBe(expectedMeta.length);
      const byId = new Map(report.scenarios.map((entry) => [entry.id, entry]));
      for (const meta of expectedMeta) {
        const entry = byId.get(meta.id);
        expect(entry).toBeDefined();
        assertScenarioShape(entry, meta);
        expect(entry.budget).toBeNull();
        expect(entry.verdict).toBe('INFO');
      }

      const invariant = report.invariants.find((inv) => inv.id === 'invariant.zeroKnowledge');
      expect(invariant).toBeDefined();
      expect(invariant.verdict).toBe('PASS');
      expect(invariant.requestsChecked).toBeGreaterThan(0);
      expect(invariant.markersChecked).toBeGreaterThan(0);
      expect(invariant.reason).toBeUndefined();

      const smokeDataset = data.buildDataset('smoke', { seed: profiles.DEFAULT_SEED });
      const markers = markersForDataset(smokeDataset, { secretKey: FIXED_SECRET_KEY });
      expect(markers).toContain(FIXED_SECRET_KEY);
      scanArtifactsForLeaks(jsonText, markers);
      scanArtifactsForLeaks(mdText, markers);
      expect(mdText).toContain('# Buujai encryption benchmark report — smoke');
      expect(mdText).toContain('## Zero-knowledge invariant');
    } finally {
      removeDir(dir);
    }
  }, 60000);

  test('--only selects just those scenarios and --budget-scale gates with consistent verdicts', () => {
    const dirFail = makeTmp('only-fail');
    const dirNoGate = makeTmp('only-nogate');
    try {
      const onlyArgs = [
        '--profile=year',
        '--only=crypto.encrypt.record,api.records.batch.200puts',
        '--repetitions=1',
        '--budget-scale=0.000001',
        '--out=' + dirFail,
      ];
      const gated = runBench(onlyArgs, 120000);
      expect(gated.error).toBeUndefined();
      expect(gated.status).toBe(1);
      const artifacts = findArtifacts(dirFail, 'year');
      const report = readJson(artifacts.jsonPath);
      expect(report.scenarios.map((s) => s.id)).toEqual([
        'crypto.encrypt.record',
        'api.records.batch.200puts',
      ]);
      expect(report.env.budgetScale).toBe(0.000001);
      expect(report.env.gate).toBe(true);
      for (const entry of report.scenarios) {
        expect(entry.verdict).toBe('FAIL');
        const expectedBudget = budgets.budgetFor(entry.id, 'year', { budgetScale: 0.000001 });
        expect(entry.budget).toBeCloseTo(expectedBudget, 10);
        expect(entry.median).toBeGreaterThan(entry.budget);
        expect(entry.verdict).toBe(entry.median <= entry.budget ? 'PASS' : 'FAIL');
      }
      expect(gated.stdout).toContain('FAIL');
      const md = fs.readFileSync(artifacts.mdPath, 'utf8');
      expect(md).toContain('FAIL');

      const noGate = runBench(
        onlyArgs.map((arg) => (arg.startsWith('--out=') ? '--out=' + dirNoGate : arg)).concat('--no-gate'),
        120000
      );
      expect(noGate.error).toBeUndefined();
      expect(noGate.status).toBe(0);
      const noGateArtifacts = findArtifacts(dirNoGate, 'year');
      const noGateReport = readJson(noGateArtifacts.jsonPath);
      expect(noGateReport.env.gate).toBe(false);
      expect(noGateReport.scenarios.map((s) => s.id)).toEqual([
        'crypto.encrypt.record',
        'api.records.batch.200puts',
      ]);
      for (const entry of noGateReport.scenarios) {
        expect(entry.verdict).toBe('FAIL');
      }
      expect(noGate.stdout).toContain('FAIL');
      expect(fs.readFileSync(noGateArtifacts.mdPath, 'utf8')).toContain('FAIL');
    } finally {
      removeDir(dirFail);
      removeDir(dirNoGate);
    }
  }, 180000);

  test('year report contains every applicable scenario with details and ui 100 ms metadata', () => {
    const dir = makeTmp('year');
    try {
      const res = runBench(
        ['--profile=year', '--repetitions=1', '--no-gate', '--out=' + dir],
        180000
      );
      expect(res.error).toBeUndefined();
      expect(res.status).toBe(0);

      const artifacts = findArtifacts(dir, 'year');
      const report = readJson(artifacts.jsonPath);
      const jsonText = fs.readFileSync(artifacts.jsonPath, 'utf8');
      const mdText = fs.readFileSync(artifacts.mdPath, 'utf8');

      expect(report.env.profile).toBe('year');
      expect(report.env.seed).toBe(profiles.DEFAULT_SEED);
      expect(report.env.repetitions).toBe(1);
      expect(report.env.gate).toBe(false);
      expect(report.counts).toEqual({
        transactions: 2000,
        tags: 30,
        tagRules: 60,
        redactionRules: 5,
        importBatches: 12,
        years: 1,
      });

      const expectedMeta = SCENARIOS_META.filter((meta) => meta.profiles.indexOf('year') !== -1);
      expect(report.scenarios.length).toBe(expectedMeta.length);
      const ids = report.scenarios.map((entry) => entry.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const meta of expectedMeta) expect(ids).toContain(meta.id);
      const byId = new Map(report.scenarios.map((entry) => [entry.id, entry]));
      for (const meta of expectedMeta) {
        assertScenarioShape(byId.get(meta.id), meta);
      }

      // store.load.total phase breakdown matches the seeded set.
      const loadEntry = byId.get('store.load.total');
      const loadDetails = loadEntry.details;
      for (const field of [
        'fetchMs',
        'decryptMs',
        'validateRecordMs',
        'crossValidateMs',
        'hydrateMs',
        'upgradePersistMs',
        'totalMs',
      ]) {
        expect(typeof loadDetails[field]).toBe('number');
        expect(Number.isFinite(loadDetails[field])).toBe(true);
        expect(loadDetails[field]).toBeGreaterThanOrEqual(0);
      }
      expect(loadDetails.recordCount).toBe(2107);
      expect(loadDetails.pageCount).toBe(3);
      expect(loadEntry.budget).toBe(1500);
      expect(loadEntry.verdict).toBe(loadEntry.median <= 1500 ? 'PASS' : 'FAIL');

      // storage.expansion carries per-kind + weighted ratios evaluated by budgets.js.
      const expansion = byId.get('storage.expansion');
      const expansionDetails = expansion.details;
      for (const key of [
        'transaction',
        'tag',
        'tag_rule',
        'redaction_rule',
        'import_batch',
        'weighted',
      ]) {
        expect(typeof expansionDetails[key]).toBe('number');
        expect(Number.isFinite(expansionDetails[key])).toBe(true);
        expect(expansionDetails[key]).toBeGreaterThan(0);
      }
      expect(Math.abs(expansion.median - expansionDetails.weighted)).toBeLessThan(1e-4);
      expect(expansion.budget).toBe(2);
      expect(expansion.verdict).toBe(
        budgets.evaluate('storage.expansion', 'year', expansionDetails, { budgetScale: 1 })
      );

      // api.records.fullLoad.pages carries pageCount + response chars.
      const fullLoad = byId.get('api.records.fullLoad.pages');
      expect(fullLoad.details.pageCount).toBe(3);
      expect(fullLoad.details.responseChars).toBeGreaterThan(0);
      if (fullLoad.details.totalResponseChars !== undefined) {
        expect(fullLoad.details.totalResponseChars).toBe(fullLoad.details.responseChars);
      }

      // Packed prototype reports a positive speedup.
      const packed = byId.get('crypto.packed.load');
      expect(packed.details.speedup).toBeGreaterThan(0);
      expect(typeof packed.details.bestChunkSize).toBe('number');
      expect(packed.verdict).toBe('INFO');

      // ui.* scenarios: layer, declared steps, 100 ms budget, jank flag, concern text.
      const uiEntries = report.scenarios.filter((entry) => entry.id.indexOf('ui.') === 0);
      expect(uiEntries.length).toBe(UI_IDS.length);
      for (const entry of uiEntries) {
        expect(entry.layer).toBe('ui');
        expect(entry.unit).toBe('ms');
        expect(entry.details.steps).toEqual(UI_STEP_LISTS[entry.id]);
        expect(entry.budget).toBe(100);
        expect(typeof entry.median).toBe('number');
        expect(typeof entry.p95).toBe('number');
        expect(entry.verdict).toBe(entry.median <= 100 ? 'PASS' : 'FAIL');
        expect(entry.flags.includes('jank')).toBe(entry.p95 > 150);
      }
      const uiBreach = uiEntries.some((entry) => entry.median > 100 || entry.p95 > 150);
      if (uiBreach) {
        const concerns = blockingConcerns(report);
        expect(concerns.some((line) => line.includes('100 ms'))).toBe(true);
        const concernSection = mdText.split('## Blocking concerns')[1] || '';
        expect(concernSection).toContain('100 ms');
      }

      const invariant = report.invariants.find((inv) => inv.id === 'invariant.zeroKnowledge');
      expect(invariant).toBeDefined();
      expect(invariant.verdict).toBe('PASS');
      expect(invariant.requestsChecked).toBeGreaterThan(0);
      expect(invariant.markersChecked).toBeGreaterThan(0);

      const yearDataset = data.buildDataset('year', { seed: profiles.DEFAULT_SEED });
      const markers = markersForDataset(yearDataset, { secretKey: FIXED_SECRET_KEY });
      expect(markers).toContain(FIXED_SECRET_KEY);
      scanArtifactsForLeaks(jsonText, markers);
      scanArtifactsForLeaks(mdText, markers);
      expect(mdText).toContain('## Scenarios');
      expect(mdText).toContain('## Blocking concerns');
    } finally {
      removeDir(dir);
    }
  }, 240000);
});
