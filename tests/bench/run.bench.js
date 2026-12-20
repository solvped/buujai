/**
 * Bun benchmark runner for spec 013 (`bun run bench` / `bun tests/bench/run.bench.js`).
 *
 * Runs the real client modules (real WebCrypto, real encrypted-store, pure
 * domain engines) against the real Bun REST handler and an in-memory SQLite DB.
 * Named `*.bench.js` so `bun test` does not collect it; `tests/benchData.test.js`
 * and `tests/benchHarness.test.js` run in the normal suite.
 */
import path from 'node:path';
import { createHarness, ROOT } from './lib/harness.js';
import { seedDataset, markersForDataset } from './lib/seeding.js';
import { createScenarios, SCENARIO_IDS, SCENARIOS_META } from './lib/scenarios.js';
import {
  runIdFor,
  buildEnv,
  summarizeScenario,
  buildScalingSection,
  renderMarkdown,
  writeArtifacts,
  determineExitCode,
} from './lib/report.js';
import { createAmdLoader } from '../browser/amd.js';

class UsageError extends Error {}

/** Default benchmark output directory under the project-local git-ignored `tmp/`. */
export const DEFAULT_OUT_DIR = path.resolve(ROOT, 'tmp', 'bench-results');

const PROFILE_DEFAULTS = {
  smoke: 1,
  year: 5,
  heavy: 3,
  extreme: 1,
  scaling: 1,
};

function defaultRepetitions(profileName) {
  return PROFILE_DEFAULTS[profileName] === undefined ? 1 : PROFILE_DEFAULTS[profileName];
}

/**
 * Load the pure bench modules once for CLI validation/reporting.
 */
function loadMetaModules() {
  const loader = createAmdLoader({
    jsDir: path.join(ROOT, 'src/client/js'),
    templatesDir: path.join(ROOT, 'src/client/templates'),
    handlebars: null,
  });
  return {
    profiles: loader.load('bench/profiles'),
    stats: loader.load('bench/stats'),
    budgets: loader.load('bench/budgets'),
  };
}

/**
 * Parse CLI flags. Throws UsageError for any invalid usage (exit 2).
 * @param {string[]} argv
 * @param {object} profilesModule
 */
function parseArgs(argv, profilesModule) {
  const config = {
    profile: 'all',
    seed: profilesModule.DEFAULT_SEED,
    repetitions: null,
    only: null,
    out: DEFAULT_OUT_DIR,
    noGate: false,
    budgetScale: 1,
    jsonOnly: false,
    mdOnly: false,
    verbose: false,
    list: false,
  };

  for (const arg of argv) {
    if (arg === '--list') {
      config.list = true;
      continue;
    }
    if (arg === '--no-gate') {
      config.noGate = true;
      continue;
    }
    if (arg === '--json-only') {
      config.jsonOnly = true;
      continue;
    }
    if (arg === '--md-only') {
      config.mdOnly = true;
      continue;
    }
    if (arg === '--verbose') {
      config.verbose = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      throw new UsageError('Unexpected argument: ' + arg);
    }
    const eq = arg.indexOf('=');
    if (eq === -1) throw new UsageError('Unknown flag or missing value: ' + arg);
    const key = arg.slice(2, eq);
    const value = arg.slice(eq + 1);
    if (key === 'profile') {
      if (value !== 'all' && !profilesModule.isProfileName(value)) {
        throw new UsageError(
          'Unknown profile: "' + value + '" (valid: all, ' + profilesModule.PROFILE_NAMES.join(', ') + ')'
        );
      }
      config.profile = value;
    } else if (key === 'seed') {
      if (!/^-?\d+$/.test(value)) throw new UsageError('--seed must be an integer: "' + value + '"');
      const seed = Number(value);
      if (!Number.isSafeInteger(seed)) throw new UsageError('--seed must be a safe integer: "' + value + '"');
      config.seed = seed;
    } else if (key === 'repetitions') {
      if (!/^[1-9]\d*$/.test(value)) {
        throw new UsageError('--repetitions must be a positive integer: "' + value + '"');
      }
      const reps = Number(value);
      if (!Number.isSafeInteger(reps)) throw new UsageError('--repetitions must be a safe integer: "' + value + '"');
      config.repetitions = reps;
    } else if (key === 'only') {
      if (value === '') throw new UsageError('--only requires at least one scenario id');
      const parts = value.split(',');
      const seen = new Set();
      const ids = [];
      for (const raw of parts) {
        const id = raw.trim();
        if (!id) throw new UsageError('--only contains an empty scenario id');
        if (SCENARIO_IDS.indexOf(id) === -1) {
          throw new UsageError(
            'Unknown scenario id in --only: "' +
              id +
              '". Valid scenario ids: ' +
              SCENARIO_IDS.join(', ')
          );
        }
        if (!seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
      config.only = ids;
    } else if (key === 'out') {
      if (value === '') throw new UsageError('--out requires a directory path');
      config.out = value;
    } else if (key === 'budget-scale') {
      if (value === '') throw new UsageError('--budget-scale must be a positive number');
      const scale = Number(value);
      if (!Number.isFinite(scale) || scale <= 0) {
        throw new UsageError('--budget-scale must be a positive number: "' + value + '"');
      }
      config.budgetScale = scale;
    } else {
      throw new UsageError('Unknown flag: --' + key);
    }
  }

  if (config.jsonOnly && config.mdOnly) {
    throw new UsageError('--json-only and --md-only cannot be combined');
  }
  return config;
}

function printList(profilesModule) {
  const out = [];
  out.push('Profiles: ' + profilesModule.PROFILE_NAMES.join(', '));
  out.push('Scenarios (' + SCENARIOS_META.length + '):');
  for (const meta of SCENARIOS_META) {
    out.push(
      '  ' +
        meta.id +
        ' [' +
        meta.layer +
        '] (' +
        meta.unit +
        ') profiles=' +
        meta.profiles.join('|')
    );
  }
  process.stdout.write(out.join('\n') + '\n');
}

/**
 * Create the scenario context bound to one harness/dataset.
 */
function buildContext(harness, opts) {
  const ctx = {
    harness,
    db: harness.db,
    fixture: harness.fixture,
    seed: opts.seed,
    profileName: opts.profileName,
    profileCounts: opts.profileCounts,
    dataset: opts.dataset,
    crypto: harness.modules.crypto,
    records: harness.modules.records,
    store: harness.modules.store,
    api: harness.modules.api,
    transactions: harness.modules.transactions,
    reports: harness.modules.reports,
    tagRules: harness.modules.tagRules,
    importUtil: harness.modules.importUtil,
    redaction: harness.modules.redaction,
    csvScrub: harness.modules.csvScrub,
    profiles: harness.modules.profiles,
    data: harness.modules.data,
    stats: harness.modules.stats,
    budgets: harness.modules.budgets,
    shared: {},
    cleanups: [],
    onCleanup(fn) {
      if (typeof fn === 'function') ctx.cleanups.push(fn);
    },
  };
  return ctx;
}

async function runPendingCleanups(ctx) {
  const fns = ctx.cleanups.splice(0, ctx.cleanups.length);
  let firstError = null;
  for (const fn of fns) {
    try {
      await fn();
    } catch (err) {
      if (!firstError) firstError = err;
    }
  }
  return firstError;
}

/**
 * Run, summarize and clean up one scenario for the current context.
 * @returns {Promise<object>} report scenario entry
 */
async function runScenarioForProfile(ctx, scenario, opts) {
  const { profileName, budgetScale, reps, warmup, stats, budgets } = opts;
  let datasetRestored = true;
  try {
    for (let i = 0; i < warmup; i++) {
      await scenario.run(i);
    }
    const samples = [];
    let last = null;
    for (let i = 0; i < reps; i++) {
      const res = await scenario.run(i);
      if (!res || typeof res.sample !== 'number' || !Number.isFinite(res.sample)) {
        throw new Error('Scenario ' + scenario.id + ' returned an invalid sample');
      }
      samples.push(res.sample);
      last = res;
    }
    const cleanupError = await runPendingCleanups(ctx);
    if (cleanupError) {
      datasetRestored = false;
      console.error('Cleanup failed for scenario ' + scenario.id + ': ' + (cleanupError.message || cleanupError));
    }
    const entry = summarizeScenario({
      scenario,
      profile: profileName,
      samples,
      details: last.details,
      evaluateValue: last.evaluateValue,
      datasetRestored,
      stats,
      budgets,
      budgetScale,
    });
    entry.datasetRestored = datasetRestored;
    return entry;
  } catch (err) {
    try {
      await runPendingCleanups(ctx);
    } catch {
      /* ignore secondary cleanup error */
    }
    throw err;
  } finally {
    ctx.shared = {};
  }
}

function selectScenarios(scenarios, profileName, config) {
  const available = scenarios.filter(
    (scenario) => Array.isArray(scenario.profiles) && scenario.profiles.indexOf(profileName) !== -1
  );
  if (!config.only) return available;
  const selected = [];
  for (const id of config.only) {
    const found = available.find((scenario) => scenario.id === id);
    if (found) {
      selected.push(found);
      continue;
    }
    const known = scenarios.find((scenario) => scenario.id === id);
    if (known) {
      console.error('Skipping ' + id + ': not applicable to profile ' + profileName);
      continue;
    }
  }
  return selected;
}

function emitReport(report, config, profileName, runId) {
  writeArtifacts(report, {
    outDir: config.out,
    runId,
    profile: profileName,
    jsonOnly: config.jsonOnly,
    mdOnly: config.mdOnly,
  });
  const md = renderMarkdown(report);
  process.stdout.write(md.endsWith('\n') ? md : md + '\n');
}

async function runNormalProfile(profileName, config, meta) {
  const harness = await createHarness();
  try {
    const modules = harness.modules;
    const profileCounts = modules.profiles.getProfile(profileName);
    const dataset = modules.data.buildDataset(profileName, { seed: config.seed });
    if (config.verbose) {
      console.error(
        'Profile ' +
          profileName +
          ': ' +
          profileCounts.transactions +
          ' transactions, ' +
          profileCounts.tagRules +
          ' rules; seeding...'
      );
    }
    await seedDataset({
      db: harness.db,
      crypto: modules.crypto,
      fixture: harness.fixture,
      dataset,
    });
    const ctx = buildContext(harness, {
      profileName,
      profileCounts,
      dataset,
      seed: config.seed,
    });
    const scenarios = createScenarios(ctx);
    const selected = selectScenarios(scenarios, profileName, config);
    const reps = config.repetitions === null ? defaultRepetitions(profileName) : config.repetitions;
    const warmup = profileName === 'year' || profileName === 'heavy' ? 1 : 0;
    const entries = [];
    for (const scenario of selected) {
      if (config.verbose) {
        console.error('Running ' + scenario.id + ' (' + reps + ' rep' + (reps === 1 ? '' : 's') + ')');
      }
      const entry = await runScenarioForProfile(ctx, scenario, {
        profileName,
        budgetScale: config.budgetScale,
        reps,
        warmup,
        stats: modules.stats,
        budgets: modules.budgets,
      });
      entries.push(entry);
      if (config.verbose) {
        console.error(
          '  ' +
            scenario.id +
            ' -> median=' +
            entry.median +
            ' ' +
            entry.unit +
            ' p95=' +
            entry.p95 +
            ' ' +
            entry.verdict +
            (entry.flags.length ? ' [' + entry.flags.join(',') + ']' : '')
        );
      }
    }
    const markers = markersForDataset(dataset, harness.fixture);
    const invariant = harness.checkZeroKnowledge(markers);
    const report = {
      version: 1,
      runId: meta.runId,
      date: meta.date,
      env: buildEnv({
        profile: profileName,
        seed: config.seed,
        budgetScale: config.budgetScale,
        gate: !config.noGate,
        repetitions: reps,
        cwd: ROOT,
      }),
      counts: {
        transactions: profileCounts.transactions,
        tags: profileCounts.tags,
        tagRules: profileCounts.tagRules,
        redactionRules: profileCounts.redactionRules,
        importBatches: profileCounts.importBatches,
        years: profileCounts.years,
      },
      scenarios: entries,
      invariants: [invariant],
      scaling: null,
    };
    emitReport(report, config, profileName, meta.runId);
    return {
      report,
      exitCode: determineExitCode(report, { noGate: config.noGate }),
    };
  } finally {
    try {
      harness.modules.store.clear();
    } catch {
      /* ignore */
    }
    harness.restoreGlobals();
  }
}

async function runScalingProfile(config, meta) {
  const profilesModule = meta.profilesModule;
  const ns = profilesModule.SCALING_NS.slice();
  const reps = config.repetitions === null ? defaultRepetitions('scaling') : config.repetitions;
  const runs = [];
  const aggregateInvariant = {
    id: 'invariant.zeroKnowledge',
    verdict: 'PASS',
    requestsChecked: 0,
    markersChecked: 0,
  };

  for (const N of ns) {
    const harness = await createHarness();
    try {
      const modules = harness.modules;
      const counts = modules.profiles.scalingProfile(N);
      const dataset = modules.data.buildDataset(Object.assign({ name: 'scaling' }, counts), {
        seed: config.seed,
      });
      if (config.verbose) {
        console.error(
          'Scaling N=' +
            N +
            ': ' +
            counts.transactions +
            ' transactions, ' +
            counts.tagRules +
            ' rules; seeding...'
        );
      }
      await seedDataset({
        db: harness.db,
        crypto: modules.crypto,
        fixture: harness.fixture,
        dataset,
      });
      const ctx = buildContext(harness, {
        profileName: 'scaling',
        profileCounts: counts,
        dataset,
        seed: config.seed,
      });
      const scenarios = createScenarios(ctx);
      const selected = selectScenarios(scenarios, 'scaling', config);
      const entries = [];
      for (const scenario of selected) {
        if (config.verbose) console.error('  running ' + scenario.id + ' N=' + N);
        const entry = await runScenarioForProfile(ctx, scenario, {
          profileName: 'scaling',
          budgetScale: config.budgetScale,
          reps,
          warmup: 0,
          stats: modules.stats,
          budgets: modules.budgets,
        });
        entries.push(entry);
        if (config.verbose) {
          console.error(
            '    ' +
              scenario.id +
              ' -> median=' +
              entry.median +
              ' ' +
              entry.unit +
              ' p95=' +
              entry.p95 +
              ' ' +
              entry.verdict
          );
        }
      }
      const markers = markersForDataset(dataset, harness.fixture);
      const invariant = harness.checkZeroKnowledge(markers);
      aggregateInvariant.requestsChecked += invariant.requestsChecked;
      aggregateInvariant.markersChecked += invariant.markersChecked;
      if (invariant.verdict !== 'PASS') {
        aggregateInvariant.verdict = 'FAIL';
        if (invariant.reason) aggregateInvariant.reason = invariant.reason;
      }
      runs.push({
        n: N,
        counts: {
          transactions: counts.transactions,
          tags: counts.tags,
          tagRules: counts.tagRules,
          redactionRules: counts.redactionRules,
          importBatches: counts.importBatches,
          years: counts.years,
        },
        scenarios: entries,
      });
    } finally {
      try {
        harness.modules.store.clear();
      } catch {
        /* ignore */
      }
      harness.restoreGlobals();
    }
    if (typeof Bun !== 'undefined' && typeof Bun.gc === 'function') {
      try {
        Bun.gc(true);
      } catch {
        /* ignore */
      }
    }
  }

  const scaling = buildScalingSection(runs, {
    budgetScale: config.budgetScale,
    uiBudgetMs: meta.budgetsModule.UI_BUDGET_MS,
  });
  const report = {
    version: 1,
    runId: meta.runId,
    date: meta.date,
    env: buildEnv({
      profile: 'scaling',
      seed: config.seed,
      budgetScale: config.budgetScale,
      gate: !config.noGate,
      repetitions: reps,
      cwd: ROOT,
    }),
    counts: null,
    scenarios: [],
    invariants: [aggregateInvariant],
    scaling,
  };
  emitReport(report, config, 'scaling', meta.runId);
  return {
    report,
    exitCode: determineExitCode(report, { noGate: config.noGate }),
  };
}

async function runProfile(profileName, config, context) {
  const meta = {
    runId: context.runId,
    date: context.date,
    profilesModule: context.profilesModule,
    budgetsModule: context.budgetsModule,
  };
  if (profileName === 'scaling') return runScalingProfile(config, meta);
  return runNormalProfile(profileName, config, meta);
}

/**
 * CLI entry. Returns process exit code (0/1/2).
 * @param {string[]} [argv]
 * @returns {Promise<number>}
 */
export async function main(argv = process.argv.slice(2)) {
  const modules = loadMetaModules();
  let config;
  try {
    config = parseArgs(argv, modules.profiles);
  } catch (err) {
    if (err instanceof UsageError) {
      console.error('Usage error: ' + err.message);
      return 2;
    }
    throw err;
  }
  if (config.list) {
    printList(modules.profiles);
    return 0;
  }
  const now = new Date();
  const runId = runIdFor(now);
  const date = now.toISOString();
  const context = {
    runId,
    date,
    profilesModule: modules.profiles,
    statsModule: modules.stats,
    budgetsModule: modules.budgets,
  };

  const profilesToRun =
    config.profile === 'all' ? ['year', 'heavy', 'extreme', 'scaling'] : [config.profile];
  let exitCode = 0;
  for (const profileName of profilesToRun) {
    try {
      const result = await runProfile(profileName, config, context);
      if (result.exitCode !== 0) exitCode = 1;
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      console.error('Benchmark error (' + profileName + '): ' + message);
      exitCode = 1;
      if (typeof Bun !== 'undefined' && typeof Bun.gc === 'function') {
        try {
          Bun.gc(true);
        } catch {
          /* ignore */
        }
      }
    }
  }
  return exitCode;
}

if (import.meta.main) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error('Benchmark failed: ' + (err && err.message ? err.message : String(err)));
      process.exitCode = 1;
    });
}
