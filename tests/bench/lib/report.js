/**
 * Report building, JSON/Markdown serialization and exit codes for the 013
 * Bun benchmark runner. No plaintext, ciphertext, keys or secrets are ever
 * accepted into the report objects.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

/** @param {unknown} value @returns {string} */
function pad2(value) {
  return String(value).padStart(2, '0');
}

/**
 * UTC run id like `20261220T140512Z`.
 * @param {Date} [date]
 * @returns {string}
 */
export function runIdFor(date = new Date()) {
  return (
    date.getUTCFullYear() +
    pad2(date.getUTCMonth() + 1) +
    pad2(date.getUTCDate()) +
    'T' +
    pad2(date.getUTCHours()) +
    pad2(date.getUTCMinutes()) +
    pad2(date.getUTCSeconds()) +
    'Z'
  );
}

/**
 * Environment metadata for a report.
 * @param {{profile: string, seed: number, budgetScale: number, gate: boolean, repetitions: number, cwd?: string, extra?: object}} opts
 * @returns {object}
 */
export function buildEnv(opts) {
  const cpus = os.cpus() || [];
  let gitCommit = null;
  try {
    const res = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: opts.cwd || process.cwd(),
      encoding: 'utf8',
    });
    if (res && res.status === 0) gitCommit = String(res.stdout || '').trim() || null;
  } catch {
    gitCommit = null;
  }
  const env = {
    bunVersion:
      (typeof process !== 'undefined' && process.versions && process.versions.bun) ||
      (typeof Bun !== 'undefined' ? Bun.version : 'unknown'),
    platform: process.platform,
    arch: process.arch,
    cpuModel: cpus.length ? cpus[0].model || 'unknown' : 'unknown',
    cpuCount: cpus.length,
    totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
    seed: opts.seed,
    profile: opts.profile,
    budgetScale: opts.budgetScale,
    gate: !!opts.gate,
    repetitions: opts.repetitions,
    gitCommit,
  };
  if (opts.extra && typeof opts.extra === 'object') Object.assign(env, opts.extra);
  return env;
}

/**
 * Recursively round finite numbers (4 decimals) and drop undefined values.
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {unknown}
 */
export function cleanDetails(value, depth = 0) {
  if (depth > 12) return null;
  if (value === undefined) return undefined;
  if (value === null) return null;
  const type = typeof value;
  if (type === 'number') {
    if (!Number.isFinite(value)) return null;
    const rounded = Math.round(value * 10000) / 10000;
    return Object.is(rounded, -0) ? 0 : rounded;
  }
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'bigint') return Number(value);
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      const cleaned = cleanDetails(item, depth + 1);
      if (cleaned !== undefined) out.push(cleaned);
    }
    return out;
  }
  if (type === 'object') {
    const out = {};
    for (const key of Object.keys(value)) {
      const cleaned = cleanDetails(value[key], depth + 1);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  }
  return undefined;
}

/** @param {unknown} value @param {number} digits @returns {number} */
function roundTo(value, digits) {
  const factor = Math.pow(10, digits);
  const rounded = Math.round(Number(value) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Build one report scenario entry from raw samples.
 * @param {{scenario: {id: string, layer: string, metric: string, unit: string}, profile: string, samples: number[], details?: object, evaluateValue?: object, datasetRestored?: boolean, stats: object, budgets: object, budgetScale?: number}} opts
 * @returns {object}
 */
export function summarizeScenario(opts) {
  const { scenario, profile, samples, stats, budgets } = opts;
  const budgetScale = opts.budgetScale === undefined ? 1 : opts.budgetScale;
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error('Cannot summarize scenario without samples: ' + scenario.id);
  }
  const summary = stats.summarize(samples);
  const roundedSamples = samples.map((v) => roundTo(v, 4));
  const min = roundTo(summary.min, 4);
  const median = roundTo(summary.median, 4);
  const p95 = roundTo(summary.p95, 4);
  const max = roundTo(summary.max, 4);
  const budget = budgets.budgetFor(scenario.id, profile, { budgetScale });
  let verdict;
  if (scenario.id === 'storage.expansion' && opts.evaluateValue && typeof opts.evaluateValue === 'object') {
    const evalObj = Object.assign({}, opts.evaluateValue, { weighted: median });
    verdict = budgets.evaluate(scenario.id, profile, evalObj, { budgetScale });
  } else {
    verdict = budgets.evaluate(scenario.id, profile, median, { budgetScale });
  }
  const flags = [];
  if (scenario.id.indexOf('ui.') === 0 && p95 > budgets.JANK_P95_MS) flags.push('jank');
  return {
    id: scenario.id,
    layer: scenario.layer,
    metric: scenario.metric,
    unit: scenario.unit,
    samples: roundedSamples,
    min,
    median,
    p95,
    max,
    budget,
    verdict,
    flags,
    details: cleanDetails(opts.details || {}) || {},
    datasetRestored: opts.datasetRestored !== false,
  };
}

/**
 * Percentile/median lookup for a scenario in a scaling run.
 * @param {Array<{n: number, scenarios: Array<object>}>} runs
 * @param {number} n
 * @param {string} scenarioId
 * @returns {number|null}
 */
function medianAt(runs, n, scenarioId) {
  const run = runs.find((r) => r.n === n);
  if (!run) return null;
  const entry = run.scenarios.find((s) => s.id === scenarioId);
  if (!entry) return null;
  return Number.isFinite(entry.median) ? entry.median : null;
}

/**
 * Build the scaling section (runs, growth ratios, gates) from per-N runs.
 * @param {Array<{n: number, counts: object, scenarios: object[]}>} runs
 * @param {{budgetScale?: number, uiBudgetMs?: number}} [opts]
 * @returns {object}
 */
export function buildScalingSection(runs, opts = {}) {
  const budgetScale = opts.budgetScale === undefined ? 1 : opts.budgetScale;
  const uiBudgetMs = opts.uiBudgetMs === undefined ? 100 : opts.uiBudgetMs;
  const ns = runs.map((r) => r.n);
  const scenarioIds = [];
  for (const run of runs) {
    for (const entry of run.scenarios) {
      if (scenarioIds.indexOf(entry.id) === -1) scenarioIds.push(entry.id);
    }
  }

  const ratios = [];
  for (const scenarioId of scenarioIds) {
    for (let i = 1; i < runs.length; i++) {
      const prev = runs[i - 1];
      const curr = runs[i];
      const prevMed = medianAt(runs, prev.n, scenarioId);
      const currMed = medianAt(runs, curr.n, scenarioId);
      ratios.push({
        scenario: scenarioId,
        fromN: prev.n,
        toN: curr.n,
        ratio: prevMed && prevMed > 0 && currMed !== null ? roundTo(currMed / prevMed, 4) : null,
        expectedLinearRatio: roundTo(curr.n / prev.n, 4),
      });
    }
  }

  const doubling = [];
  for (const scenarioId of scenarioIds) {
    for (const run of runs) {
      if (run.n <= 0 || run.n % 2 !== 0) continue;
      const half = run.n / 2;
      if (ns.indexOf(half) === -1) continue;
      const med = medianAt(runs, run.n, scenarioId);
      const halfMed = medianAt(runs, half, scenarioId);
      doubling.push({
        scenario: scenarioId,
        n: run.n,
        halfN: half,
        ratio: halfMed && halfMed > 0 && med !== null ? roundTo(med / halfMed, 4) : null,
      });
    }
  }

  const gates = [];

  // scaling.gate.apiPage: t(100000) <= 2 * t(1000)
  const apiT1000 = medianAt(runs, 1000, 'scaling.api.list.page1000');
  const apiT100000 = medianAt(runs, 100000, 'scaling.api.list.page1000');
  let apiVerdict = 'INFO';
  if (apiT1000 !== null && apiT100000 !== null) {
    apiVerdict = apiT100000 <= 2 * apiT1000 ? 'PASS' : 'FAIL';
  }
  gates.push({
    id: 'scaling.gate.apiPage',
    verdict: apiVerdict,
    t1000: apiT1000,
    t100000: apiT100000,
    maxRatio: 2,
    allowedT100000: apiT1000 !== null ? roundTo(2 * apiT1000, 4) : null,
    summary:
      apiT1000 !== null && apiT100000 !== null
        ? `t(100000)=${roundTo(apiT100000, 2)} ms <= 2 x t(1000)=${roundTo(2 * apiT1000, 2)} ms (t(1000)=${roundTo(apiT1000, 2)} ms)`
        : 'missing measurement',
  });

  // scaling.gate.singleSave: t(100000) <= 300 ms * scale AND <= 3 * t(2000)
  const saveT2000 = medianAt(runs, 2000, 'scaling.save.transaction');
  const saveT100000 = medianAt(runs, 100000, 'scaling.save.transaction');
  const saveAbsBudget = 300 * budgetScale;
  let saveVerdict = 'INFO';
  if (saveT2000 !== null && saveT100000 !== null) {
    saveVerdict = saveT100000 <= saveAbsBudget && saveT100000 <= 3 * saveT2000 ? 'PASS' : 'FAIL';
  }
  gates.push({
    id: 'scaling.gate.singleSave',
    verdict: saveVerdict,
    t2000: saveT2000,
    t100000: saveT100000,
    absoluteBudgetMs: roundTo(saveAbsBudget, 4),
    maxRatio: 3,
    allowedByRatio: saveT2000 !== null ? roundTo(3 * saveT2000, 4) : null,
    summary:
      saveT2000 !== null && saveT100000 !== null
        ? `t(100000)=${roundTo(saveT100000, 2)} ms <= ${roundTo(saveAbsBudget, 2)} ms and <= 3 x t(2000)=${roundTo(3 * saveT2000, 2)} ms (t(2000)=${roundTo(saveT2000, 2)} ms)`
        : 'missing measurement',
  });

  // scaling.gate.uiReady: t(25000) <= 100 ms * scale for readyTransactions & actionSearch
  const uiScenarioIds = ['scaling.ui.readyTransactions', 'scaling.ui.actionSearch'];
  const uiBudget = uiBudgetMs * budgetScale;
  const uiChecks = [];
  let uiAnyMeasured = false;
  let uiAllPass = true;
  for (const scenarioId of uiScenarioIds) {
    const med = medianAt(runs, 25000, scenarioId);
    let p95 = null;
    const run25 = runs.find((r) => r.n === 25000);
    if (run25) {
      const entry = run25.scenarios.find((s) => s.id === scenarioId);
      if (entry) p95 = entry.p95;
    }
    let verdict = 'INFO';
    if (med !== null) {
      uiAnyMeasured = true;
      verdict = med <= uiBudget ? 'PASS' : 'FAIL';
      if (verdict !== 'PASS') uiAllPass = false;
    }
    uiChecks.push({
      scenario: scenarioId,
      n: 25000,
      median: med,
      p95,
      referenceMs: uiBudgetMs,
      budgetMs: roundTo(uiBudget, 4),
      verdict,
    });
  }
  const observed = [];
  for (const scenarioId of uiScenarioIds) {
    for (const n of [50000, 100000]) {
      const med = medianAt(runs, n, scenarioId);
      if (med === null) continue;
      const run = runs.find((r) => r.n === n);
      const entry = run.scenarios.find((s) => s.id === scenarioId);
      observed.push({
        scenario: scenarioId,
        n,
        median: med,
        p95: entry ? entry.p95 : null,
        referenceMs: uiBudgetMs,
        verdict: 'INFO',
      });
    }
  }
  gates.push({
    id: 'scaling.gate.uiReady',
    verdict: uiAnyMeasured ? (uiAllPass ? 'PASS' : 'FAIL') : 'INFO',
    referenceMs: uiBudgetMs,
    budgetMs: roundTo(uiBudget, 4),
    checks: uiChecks,
    observed,
    summary:
      'reference: ui.* median <= ' +
      uiBudgetMs +
      ' ms (p95 <= 150 ms); gate at N=25000 scaled to ' +
      roundTo(uiBudget, 2) +
      ' ms',
  });

  // 100000 load.total ceiling <= 30000 ms * scale
  const loadT100000 = medianAt(runs, 100000, 'scaling.load.total');
  const loadBudget = 30000 * budgetScale;
  const loadVerdict =
    loadT100000 === null ? 'INFO' : loadT100000 <= loadBudget ? 'PASS' : 'FAIL';
  gates.push({
    id: 'scaling.gate.loadTotal',
    verdict: loadVerdict,
    n: 100000,
    median: loadT100000,
    budgetMs: roundTo(loadBudget, 4),
    summary:
      loadT100000 !== null
        ? `t(100000)=${roundTo(loadT100000, 2)} ms <= ${roundTo(loadBudget, 2)} ms`
        : 'missing measurement',
  });

  return { ns, runs, ratios, doubling, gates };
}

/** @param {unknown} value @returns {string} */
function fmt(value, digits = 2) {
  if (value === null || value === undefined) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  const rounded = roundTo(num, digits);
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

/** @param {string} text @returns {string} */
function escapeCell(text) {
  return String(text == null ? '' : text)
      .replace(/\\/g, '\\\\')
      .replace(/\|/g, '\\|');
}

/** @param {object} scenario @returns {string} */
function verdictCell(scenario) {
  const flags = Array.isArray(scenario.flags) && scenario.flags.length ? ' (' + scenario.flags.join(', ') + ')' : '';
  return String(scenario.verdict) + flags;
}

/**
 * All scenario entries in a report (including scaling runs).
 * @param {object} report
 * @returns {object[]}
 */
export function allScenarioEntries(report) {
  if (report && report.scaling && Array.isArray(report.scaling.runs)) {
    const out = [];
    for (const run of report.scaling.runs) out.push(...(run.scenarios || []));
    return out;
  }
  return (report && report.scenarios) || [];
}

/**
 * Blocking-concern strings for the Markdown report (deterministic order).
 * @param {object} report
 * @param {{uiBudgetMs?: number, jankP95Ms?: number, syncConcernMs?: number}} [opts]
 * @returns {string[]}
 */
export function blockingConcerns(report, opts = {}) {
  const uiBudgetMs = opts.uiBudgetMs === undefined ? 100 : opts.uiBudgetMs;
  const jankP95Ms = opts.jankP95Ms === undefined ? 150 : opts.jankP95Ms;
  const syncConcernMs = opts.syncConcernMs === undefined ? 300 : opts.syncConcernMs;
  const concerns = [];
  const entries = [];
  if (report && report.scaling && Array.isArray(report.scaling.runs)) {
    for (const run of report.scaling.runs) {
      for (const entry of run.scenarios || []) entries.push({ entry, suffix: ' @ N=' + run.n });
    }
  } else if (report && Array.isArray(report.scenarios)) {
    for (const entry of report.scenarios) entries.push({ entry, suffix: '' });
  }
  for (const { entry, suffix } of entries) {
    const label = '`' + entry.id + '`' + suffix;
    if (entry.id.indexOf('ui.') === 0) {
      const medianBreach = Number(entry.median) > uiBudgetMs;
      const jank = Array.isArray(entry.flags) && entry.flags.indexOf('jank') !== -1;
      if (medianBreach || jank) {
        if (medianBreach) {
          concerns.push(
            label +
              ': median ' +
              fmt(entry.median) +
              ' ' +
              (entry.unit || 'ms') +
              ' exceeds the ' +
              uiBudgetMs +
              ' ms no-perceptible-lag reference (p95 ' +
              fmt(entry.p95) +
              ' ' +
              (entry.unit || 'ms') +
              ', jank ceiling ' +
              jankP95Ms +
              ' ms).'
          );
        } else {
          concerns.push(
            label +
              ': p95 ' +
              fmt(entry.p95) +
              ' ' +
              (entry.unit || 'ms') +
              ' exceeds the ' +
              jankP95Ms +
              ' ms jank ceiling (median ' +
              fmt(entry.median) +
              ' ' +
              (entry.unit || 'ms') +
              '; reference ' +
              uiBudgetMs +
              ' ms).'
          );
        }
      }
      continue;
    }
    const synchronous = entry.layer === 'store' || entry.layer === 'domain';
    if (synchronous && entry.unit === 'ms' && Number(entry.median) > syncConcernMs) {
      concerns.push(
        label +
          ': median ' +
          fmt(entry.median) +
          ' ms exceeds the ' +
          syncConcernMs +
          ' ms synchronous-work concern (verdict ' +
          entry.verdict +
          ').'
      );
    }
  }
  return concerns;
}

/**
 * Render the report Markdown artifact.
 * @param {object} report
 * @returns {string}
 */
export function renderMarkdown(report) {
  const lines = [];
  const env = report.env || {};
  lines.push('# Buujai encryption benchmark report — ' + (env.profile || 'unknown'));
  lines.push('');
  lines.push('- Run ID: `' + report.runId + '`');
  lines.push('- Date: ' + report.date);
  lines.push(
    '- Bun: ' +
      (env.bunVersion || 'unknown') +
      ' (' +
      (env.platform || 'unknown') +
      '/' +
      (env.arch || 'unknown') +
      ')'
  );
  lines.push('- CPU: ' + (env.cpuModel || 'unknown') + ' ×' + (env.cpuCount || 0));
  lines.push('- Memory: ' + fmt(env.totalMemMb, 0) + ' MB');
  lines.push('- Seed: ' + env.seed + ' | Profile: ' + env.profile);
  lines.push(
    '- Budget scale: ' +
      fmt(env.budgetScale, 4) +
      ' | Gate: ' +
      (env.gate ? 'on' : 'off (--no-gate)') +
      ' | Repetitions: ' +
      env.repetitions
  );
  lines.push('- Git commit: ' + (env.gitCommit ? '`' + env.gitCommit + '`' : 'unknown'));
  lines.push('');
  if (report.counts && typeof report.counts === 'object') {
    const c = report.counts;
    lines.push(
      '**Counts:** transactions=' +
        c.transactions +
        ', tags=' +
        c.tags +
        ', tagRules=' +
        c.tagRules +
        ', redactionRules=' +
        c.redactionRules +
        ', importBatches=' +
        c.importBatches +
        ', years=' +
        c.years
    );
    lines.push('');
  } else if (report.scaling) {
    lines.push('**Counts:** per-N (see Scaling section)');
    lines.push('');
  }

  const scenarios = Array.isArray(report.scenarios) ? report.scenarios : [];
  if (scenarios.length > 0) {
    lines.push('## Scenarios');
    lines.push('');
    const layerOrder = [];
    for (const entry of scenarios) {
      if (layerOrder.indexOf(entry.layer) === -1) layerOrder.push(entry.layer);
    }
    const preferred = ['crypto', 'api', 'store', 'ui', 'domain', 'storage', 'packed', 'scaling'];
    layerOrder.sort((a, b) => {
      const ai = preferred.indexOf(a);
      const bi = preferred.indexOf(b);
      if (ai === -1 && bi === -1) return 0;
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
    for (const layer of layerOrder) {
      lines.push('### ' + layer);
      lines.push('');
      lines.push('| Scenario | Unit | Median | p95 | Budget | Verdict |');
      lines.push('| -------- | ---- | -----: | --: | -----: | ------- |');
      for (const entry of scenarios) {
        if (entry.layer !== layer) continue;
        lines.push(
          '| `' +
            entry.id +
            '` | ' +
            escapeCell(entry.unit) +
            ' | ' +
            fmt(entry.median, 4) +
            ' | ' +
            fmt(entry.p95, 4) +
            ' | ' +
            (entry.budget === null || entry.budget === undefined ? '—' : fmt(entry.budget, 4)) +
            ' | ' +
            verdictCell(entry) +
            ' |'
        );
      }
      lines.push('');
    }
  }

  if (report.scaling) {
    const scaling = report.scaling;
    lines.push('## Scaling');
    lines.push('');
    lines.push('### Counts per N');
    lines.push('');
    lines.push('| N | transactions | tags | tagRules | redactionRules | importBatches | years |');
    lines.push('| --: | --: | --: | --: | --: | --: | --: |');
    for (const run of scaling.runs || []) {
      const c = run.counts || {};
      lines.push(
        '| ' +
          run.n +
          ' | ' +
          c.transactions +
          ' | ' +
          c.tags +
          ' | ' +
          c.tagRules +
          ' | ' +
          c.redactionRules +
          ' | ' +
          c.importBatches +
          ' | ' +
          c.years +
          ' |'
      );
    }
    lines.push('');
    const scenarioIds = [];
    const units = {};
    for (const run of scaling.runs || []) {
      for (const entry of run.scenarios || []) {
        if (scenarioIds.indexOf(entry.id) === -1) scenarioIds.push(entry.id);
        if (!units[entry.id]) units[entry.id] = entry.unit;
      }
    }
    lines.push('### Scenario medians by N');
    lines.push('');
    lines.push('| N | ' + scenarioIds.map((id) => '`' + id + '` (' + units[id] + ')').join(' | ') + ' |');
    lines.push('| --: | ' + scenarioIds.map(() => '--:').join(' | ') + ' |');
    for (const run of scaling.runs || []) {
      const cells = [];
      for (const id of scenarioIds) {
        const entry = (run.scenarios || []).find((s) => s.id === id);
        cells.push(entry ? fmt(entry.median, 4) : '—');
      }
      lines.push('| ' + run.n + ' | ' + cells.join(' | ') + ' |');
    }
    lines.push('');
    lines.push('### Growth ratios (median(N) / median(previous N))');
    lines.push('');
    lines.push('| Scenario | From N | To N | Ratio | Linear expectation |');
    lines.push('| -------- | -----: | ---: | ----: | -----------------: |');
    for (const row of scaling.ratios || []) {
      lines.push(
        '| `' +
          row.scenario +
          '` | ' +
          row.fromN +
          ' | ' +
          row.toN +
          ' | ' +
          fmt(row.ratio, 4) +
          ' | ' +
          fmt(row.expectedLinearRatio, 4) +
          ' |'
      );
    }
    lines.push('');
    lines.push('### Doubling ratios (median(N) / median(N/2))');
    lines.push('');
    lines.push('| Scenario | N | N/2 | Ratio |');
    lines.push('| -------- | --: | --: | ----: |');
    for (const row of scaling.doubling || []) {
      lines.push(
        '| `' +
          row.scenario +
          '` | ' +
          row.n +
          ' | ' +
          row.halfN +
          ' | ' +
          fmt(row.ratio, 4) +
          ' |'
      );
    }
    lines.push('');
    lines.push('### Scaling gates');
    lines.push('');
    lines.push('| Gate | Verdict | Details |');
    lines.push('| ---- | ------- | ------- |');
    for (const gate of scaling.gates || []) {
      let detail = gate.summary || '';
      if (gate.id === 'scaling.gate.uiReady') {
        const parts = [];
        for (const check of gate.checks || []) {
          parts.push(
            check.scenario +
              ' @ ' +
              check.n +
              ': ' +
              fmt(check.median, 4) +
              ' ms (p95 ' +
              fmt(check.p95, 4) +
              ' ms; reference ' +
              (gate.referenceMs === undefined ? 100 : gate.referenceMs) +
              ' ms) -> ' +
              check.verdict
          );
        }
        for (const obs of gate.observed || []) {
          parts.push(
            obs.scenario +
              ' @ ' +
              obs.n +
              ': ' +
              fmt(obs.median, 4) +
              ' ms (p95 ' +
              fmt(obs.p95, 4) +
              ' ms; reference ' +
              (gate.referenceMs === undefined ? 100 : gate.referenceMs) +
              ' ms, diagnostic)'
          );
        }
        if (parts.length) detail = parts.join('; ');
      }
      lines.push('| `' + gate.id + '` | ' + gate.verdict + ' | ' + escapeCell(detail) + ' |');
    }
    lines.push('');
  }

  const invariants = Array.isArray(report.invariants) ? report.invariants : [];
  lines.push('## Zero-knowledge invariant');
  lines.push('');
  lines.push('| Invariant | Verdict | Requests checked | Markers checked |');
  lines.push('| --------- | ------- | ----------------: | --------------: |');
  for (const inv of invariants) {
    lines.push(
      '| `' +
        inv.id +
        '` | ' +
        inv.verdict +
        (inv.reason ? ' (' + inv.reason + ')' : '') +
        ' | ' +
        inv.requestsChecked +
        ' | ' +
        inv.markersChecked +
        ' |'
    );
  }
  lines.push('');

  const concerns = blockingConcerns(report);
  lines.push('## Blocking concerns');
  lines.push('');
  if (concerns.length === 0) {
    lines.push('- None.');
  } else {
    for (const concern of concerns) lines.push('- ' + concern);
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Write JSON and/or Markdown artifacts plus `latest` copies.
 * @param {object} report
 * @param {{outDir: string, runId: string, profile: string, jsonOnly?: boolean, mdOnly?: boolean}} opts
 * @returns {{jsonPath: string|null, mdPath: string|null}}
 */
export function writeArtifacts(report, opts) {
  const outDir = path.resolve(opts.outDir || 'tmp/bench-results');
  fs.mkdirSync(outDir, { recursive: true });
  const base = opts.profile + '-' + opts.runId;
  let jsonPath = null;
  let mdPath = null;
  if (!opts.mdOnly) {
    const text = JSON.stringify(report, null, 2) + '\n';
    jsonPath = path.join(outDir, base + '.json');
    fs.writeFileSync(jsonPath, text);
    fs.writeFileSync(path.join(outDir, 'latest.json'), text);
  }
  if (!opts.jsonOnly) {
    const markdown = renderMarkdown(report);
    mdPath = path.join(outDir, base + '.md');
    fs.writeFileSync(mdPath, markdown);
    fs.writeFileSync(path.join(outDir, 'latest.md'), markdown);
  }
  return { jsonPath, mdPath };
}

/**
 * Exit code per 013: 0 all gated pass (or --no-gate), 1 any gate/verdict or
 * invariant/dataset restoration failure.
 * @param {object} report
 * @param {{noGate?: boolean}} [opts]
 * @returns {number}
 */
export function determineExitCode(report, opts = {}) {
  const invariants = Array.isArray(report.invariants) ? report.invariants : [];
  for (const inv of invariants) {
    if (inv.verdict === 'FAIL') return 1;
  }
  const entries = allScenarioEntries(report);
  for (const entry of entries) {
    if (entry.datasetRestored === false) return 1;
  }
  if (opts.noGate) return 0;
  for (const entry of entries) {
    if (entry.verdict === 'FAIL') return 1;
  }
  if (report.scaling && Array.isArray(report.scaling.gates)) {
    for (const gate of report.scaling.gates) {
      if (gate.verdict === 'FAIL') return 1;
    }
  }
  return 0;
}
