/**
 * Target budgets and verdict evaluation for the 013 benchmarks (pure AMD).
 *
 * Budgets are "aim high" targets evaluated against the median. `--budget-scale`
 * multiplies ms/MB budgets only; ratios and scaling ratio gates are never
 * scaled. `smoke` verdicts are always INFO.
 */
define(function () {
  'use strict';

  var GATED_PROFILES = ['year', 'heavy', 'extreme'];

  /** @type {Record<string, {metric: string, unit: string, year?: number|null, heavy?: number|null, extreme?: number|null, ratioGates?: Record<string, number>}>} */
  var BUDGETS = {
    'crypto.deriveKek': {
      metric: 'one 2SKD deriveKek (PBKDF2 + HKDF + XOR)',
      unit: 'ms',
      year: 2000,
      heavy: 2000,
      extreme: 2000,
    },
    'crypto.encrypt.record': {
      metric: 'encryptRecord per record (500-op batch)',
      unit: 'ms/record',
      year: 1.0,
      heavy: 1.0,
      extreme: 1.0,
    },
    'crypto.decrypt.record': {
      metric: 'decryptRecord per record (500-op batch)',
      unit: 'ms/record',
      year: 1.0,
      heavy: 1.0,
      extreme: 1.0,
    },
    'crypto.sha256': {
      metric: 'sha256Hex per hash (500-op batch)',
      unit: 'ms/hash',
      year: 1.0,
      heavy: 1.0,
      extreme: 1.0,
    },
    'crypto.packed.load': {
      metric: 'packed-chunk load prototype (bench-only)',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'crypto.packed.edit': {
      metric: 'packed-chunk single edit prototype (bench-only)',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'api.records.list.page1000': {
      metric: 'GET /api/records?limit=1000',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: 100,
    },
    'api.records.put.single': {
      metric: 'PUT /api/records/:id',
      unit: 'ms',
      year: 30,
      heavy: 30,
      extreme: 30,
    },
    'api.records.batch.200puts': {
      metric: 'POST /api/records/batch with 200 puts',
      unit: 'ms',
      year: 250,
      heavy: 250,
      extreme: 250,
    },
    'api.records.batch.500deletes': {
      metric: 'POST /api/records/batch with 500 deletes',
      unit: 'ms',
      year: 250,
      heavy: 250,
      extreme: 250,
    },
    'api.records.fullLoad.pages': {
      metric: 'fetch every /api/records page (handler only)',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'store.load.total': {
      metric: 'encrypted-store.load() wall time',
      unit: 'ms',
      year: 1500,
      heavy: 7500,
      extreme: 30000,
    },
    'store.load.fetch': {
      metric: 'load phase: fetch + envelope JSON parse',
      unit: 'ms',
      year: 400,
      heavy: 2500,
      extreme: null,
    },
    'store.load.decrypt': {
      metric: 'load phase: decryptRecord + JSON parse',
      unit: 'ms',
      year: 800,
      heavy: 3500,
      extreme: null,
    },
    'store.load.validate': {
      metric: 'load phase: per-record validate + cross-validate',
      unit: 'ms',
      year: 300,
      heavy: 1500,
      extreme: null,
    },
    'store.load.memory': {
      metric: 'heap growth after load',
      unit: 'MB',
      year: 30,
      heavy: 150,
      extreme: null,
    },
    'store.getAll.transactions': {
      metric: 'store.getAll("transaction") cached view array',
      unit: 'ms',
      year: 80,
      heavy: 600,
      extreme: null,
    },
    'store.save.transaction': {
      metric: 'store.save("transaction", edited existing)',
      unit: 'ms',
      year: 150,
      heavy: 250,
      extreme: 400,
    },
    'store.save.newTag': {
      metric: 'store.save("tag", new tag)',
      unit: 'ms',
      year: 120,
      heavy: 200,
      extreme: 350,
    },
    'store.remove.transaction': {
      metric: 'store.remove(id)',
      unit: 'ms',
      year: 120,
      heavy: 150,
      extreme: 200,
    },
    'store.applyBatch.200puts': {
      metric: 'store.applyBatch with 200 new transactions',
      unit: 'ms',
      year: 500,
      heavy: 800,
      extreme: 1500,
    },
    'store.applyBatch.5000puts': {
      metric: 'store.applyBatch with 5 000 new transactions',
      unit: 'ms',
      year: 6000,
      heavy: 8000,
      extreme: null,
    },
    'import.commit.500rows': {
      metric: 'import parse/build/fingerprint/tag/redact/commit (500 rows)',
      unit: 'ms',
      year: 3000,
      heavy: 5000,
      extreme: null,
    },
    'domain.transactions.list': {
      metric: 'transactions.list(year, limit 50)',
      unit: 'ms',
      year: 150,
      heavy: 700,
      extreme: null,
    },
    'domain.transactions.search': {
      metric: 'transactions.list(q="market", limit 50)',
      unit: 'ms',
      year: 150,
      heavy: 700,
      extreme: null,
    },
    'domain.reports.yearly': {
      metric: 'reports.yearlyReport(year)',
      unit: 'ms',
      year: 250,
      heavy: 1500,
      extreme: null,
    },
    'domain.reports.monthly': {
      metric: 'reports.monthlyReport(year, month 1)',
      unit: 'ms',
      year: 300,
      heavy: 1800,
      extreme: null,
    },
    'domain.tagRules.applyRules': {
      metric: 'tag-rules.applyRules over all transactions and rules',
      unit: 'ms',
      year: 1500,
      heavy: 15000,
      extreme: null,
    },
    'domain.redaction.scrub': {
      metric: 'apply all redaction rules to every title',
      unit: 'ms',
      year: 600,
      heavy: 4000,
      extreme: null,
    },
    'storage.expansion': {
      metric: 'encrypted envelope chars / plaintext JSON chars',
      unit: 'ratio',
      year: 2.0,
      heavy: 2.0,
      extreme: 2.0,
      ratioGates: {
        transaction: 2.0,
        tag: 2.5,
        tag_rule: 2.5,
        redaction_rule: 2.5,
        import_batch: 2.5,
        weighted: 2.0,
      },
    },
    'storage.db.bytes': {
      metric: 'SQLite page_count * page_size after seeding',
      unit: 'MB',
      year: 8,
      heavy: 64,
      extreme: null,
    },
    'storage.wire.ratio': {
      metric: 'JSON response chars / envelope chars',
      unit: 'ratio',
      year: 1.25,
      heavy: 1.25,
      extreme: 1.25,
    },
    'scaling.load.total': {
      metric: 'scaling curve: encrypted-store.load()',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'scaling.memory': {
      metric: 'scaling curve: heap growth after load',
      unit: 'MB',
      year: null,
      heavy: null,
      extreme: null,
    },
    'scaling.save.transaction': {
      metric: 'scaling curve: store.save("transaction")',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'scaling.getAll.transactions': {
      metric: 'scaling curve: store.getAll("transaction") cached view array',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'scaling.api.list.page1000': {
      metric: 'scaling curve: GET /api/records?limit=1000',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'scaling.domain.reports.yearly': {
      metric: 'scaling curve: reports.yearlyReport()',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'ui.ready.reports': {
      metric: 'post-decrypt view readiness: reports yearly (#/reports/<year>)',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.ready.reportsMonth': {
      metric: 'post-decrypt view readiness: reports monthly (#/reports/<year>/<month>)',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.ready.transactions': {
      metric: 'post-decrypt view readiness: transactions list (#/transactions)',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.ready.tags': {
      metric: 'post-decrypt view readiness: tags list with counts (#/tags)',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.ready.rules': {
      metric: 'post-decrypt view readiness: tag rules list (#/rules)',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.ready.redaction': {
      metric: 'post-decrypt view readiness: redaction rules list (#/redaction)',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.action.transactions.search': {
      metric: 'read interaction: transactions search (q="market")',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.action.transactions.page2': {
      metric: 'read interaction: transactions next page (offset 50)',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.action.transactions.filterTag': {
      metric: 'read interaction: transactions tag filter',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.action.reports.monthSwitch': {
      metric: 'read interaction: reports monthly switch',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'ui.action.reports.prevYear': {
      metric: 'read interaction: reports previous-year overview',
      unit: 'ms',
      year: 100,
      heavy: 100,
      extreme: null,
    },
    'scaling.ui.readyReports': {
      metric: 'scaling curve: ui.ready.reports sequence',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'scaling.ui.readyTransactions': {
      metric: 'scaling curve: ui.ready.transactions sequence',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
    'scaling.ui.actionSearch': {
      metric: 'scaling curve: ui.action.transactions.search sequence',
      unit: 'ms',
      year: null,
      heavy: null,
      extreme: null,
    },
  };

  var JANK_P95_MS = 150;
  var UI_BUDGET_MS = 100;

  function invalidScale() {
    var err = new Error('--budget-scale must be a positive number');
    err.code = 'INVALID_BUDGET_SCALE';
    return err;
  }

  /**
   * @param {{budgetScale?: number}} [options]
   * @returns {number}
   */
  function normalizeBudgetScale(options) {
    var opts = options || {};
    var scale = opts.budgetScale === undefined ? 1 : Number(opts.budgetScale);
    if (!Number.isFinite(scale) || scale <= 0) throw invalidScale();
    return scale;
  }

  /** @param {string} scenarioId @returns {object} */
  function entryFor(scenarioId) {
    var entry = BUDGETS[scenarioId];
    if (!entry) {
      var err = new Error('Unknown scenario budget: ' + String(scenarioId));
      err.code = 'UNKNOWN_SCENARIO';
      throw err;
    }
    return entry;
  }

  /** @param {string} profile @returns {boolean} */
  function isGatedProfile(profile) {
    return GATED_PROFILES.indexOf(profile) !== -1;
  }

  /**
   * Effective budget for a scenario/profile, or `null` for INFO/unbudgeted.
   * @param {string} scenarioId
   * @param {string} profile
   * @param {{budgetScale?: number}} [options]
   * @returns {number|null}
   */
  function budgetFor(scenarioId, profile, options) {
    var entry = entryFor(scenarioId);
    var scale = normalizeBudgetScale(options);
    if (!isGatedProfile(profile)) return null;
    var raw = entry[profile];
    if (raw === undefined || raw === null) return null;
    if (entry.unit === 'ratio') return raw;
    if (entry.unit === 'MB' || entry.unit.indexOf('ms') === 0) return raw * scale;
    return raw;
  }

  /**
   * Evaluate a measured value against its budget.
   * @param {string} scenarioId
   * @param {string} profile
   * @param {number|object} value numeric median (or ratio detail object)
   * @param {{budgetScale?: number}} [options]
   * @returns {'PASS'|'FAIL'|'INFO'}
   */
  function evaluate(scenarioId, profile, value, options) {
    var entry = entryFor(scenarioId);
    var budget = budgetFor(scenarioId, profile, options);
    if (budget === null) return 'INFO';

    if (entry.ratioGates && value && typeof value === 'object') {
      var weighted = Number(value.weighted);
      if (!Number.isFinite(weighted)) return 'FAIL';
      var verdict = weighted <= budget ? 'PASS' : 'FAIL';
      Object.keys(entry.ratioGates).forEach(function (key) {
        if (key === 'weighted') return;
        if (value[key] === undefined || value[key] === null) return;
        var ratio = Number(value[key]);
        if (!Number.isFinite(ratio) || ratio > entry.ratioGates[key]) verdict = 'FAIL';
      });
      return verdict;
    }

    var measured = Number(value);
    if (!Number.isFinite(measured)) return 'FAIL';
    return measured <= budget ? 'PASS' : 'FAIL';
  }

  return {
    BUDGETS: BUDGETS,
    GATED_PROFILES: GATED_PROFILES,
    UI_BUDGET_MS: UI_BUDGET_MS,
    JANK_P95_MS: JANK_P95_MS,
    normalizeBudgetScale: normalizeBudgetScale,
    entryFor: entryFor,
    isGatedProfile: isGatedProfile,
    budgetFor: budgetFor,
    evaluate: evaluate,
  };
});
