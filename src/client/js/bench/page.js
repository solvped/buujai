/**
 * Standalone browser benchmark page (013, `[browser-manual]`).
 *
 * Runs the browser-side scenario subset on the real logged-in vault: unlocks
 * the DEK from the v2 device key store (migrating a legacy v1 record when
 * present), seeds a synthetic dataset through
 * `encrypted-store.saveRecords`, measures crypto/store/ui/domain/packed work,
 * renders real Handlebars templates for the `ui.*` scenarios into a detached
 * container, and downloads a JSON report with no plaintext or secrets.
 */
define([
  '../api',
  '../util/crypto',
  '../util/transactions',
  '../util/reports',
  '../util/tag-rules',
  '../util/redaction',
  '../util/money',
  '../util/tag-legend',
  '../util/pagination',
  '../components/encrypted-store',
  '../components/device-key-store',
  'bench/profiles',
  'bench/data',
  'bench/stats',
  'bench/budgets',
  'hbs!templates/reports-yearly',
  'hbs!templates/reports-monthly',
  'hbs!templates/transactions-list',
  'hbs!templates/tags-list',
  'hbs!templates/rules-list',
  'hbs!templates/privacy',
  'hbs!templates/partials/report-filters',
  'hbs!templates/partials/totals-cards',
  'hbs!templates/partials/month-table',
  'hbs!templates/partials/month-rows',
  'hbs!templates/partials/tag-legend',
  'hbs!templates/partials/transactions-table',
  'hbs!templates/partials/pagination',
  'hbs!templates/partials/empty-state',
  'hbs!templates/partials/tag-chip',
], function (
  api,
  crypto,
  transactionsUtil,
  reportsUtil,
  tagRules,
  redaction,
  money,
  tagLegend,
  pagination,
  store,
  deviceStore,
  profiles,
  data,
  stats,
  budgets,
  yearlyTpl,
  monthlyTpl,
  transactionsListTpl,
  tagsListTpl,
  rulesListTpl,
  privacyTpl
) {
  'use strict';

  var SIGN_IN_INSTRUCTION =
    "Sign in on the main app at / with 'Keep me unlocked on this device' first";
  var REPETITIONS = 1;
  var SEED_CHUNK = 1000;
  var CRYPTO_OPS = 500;

  var UI_STEPS = {
    'ui.ready.reports': [
      "store.getAll('transaction')",
      "store.getAll('tag')",
      'reportsUtil.availableYears',
      'reportsUtil.resolveFilter',
      'reportsUtil.yearlyReport',
    ],
    'ui.ready.reportsMonth': [
      "store.getAll('transaction')",
      "store.getAll('tag')",
      'reportsUtil.availableYears',
      'reportsUtil.resolveFilter',
      'reportsUtil.monthlyReport',
    ],
    'ui.ready.transactions': [
      "store.getAll('tag')",
      'tags.sortByName',
      "store.getAll('transaction')",
      'transactionsUtil.list',
    ],
    'ui.ready.tags': [
      "store.getAll('tag')",
      "store.getAll('transaction')",
      "store.getAll('tag_rule')",
      'tags.aggregateCounts',
      'tags.sortByName',
    ],
    'ui.ready.rules': [
      "store.getAll('tag')",
      'tags.sortByName',
      "store.getAll('tag_rule')",
      'rules.sortByPriorityId',
      'tagRules.ruleToView',
    ],
    'ui.ready.redaction': ["store.getAll('redaction_rule')", 'redactionRules.sortByPositionId'],
    'ui.action.transactions.search': [
      "store.getAll('tag')",
      'tags.sortByName',
      "store.getAll('transaction')",
      'transactionsUtil.list',
    ],
    'ui.action.transactions.page2': [
      "store.getAll('tag')",
      'tags.sortByName',
      "store.getAll('transaction')",
      'transactionsUtil.list',
    ],
    'ui.action.transactions.filterTag': [
      "store.getAll('tag')",
      'tags.sortByName',
      "store.getAll('transaction')",
      'transactionsUtil.list',
    ],
    'ui.action.reports.monthSwitch': [
      "store.getAll('transaction')",
      "store.getAll('tag')",
      'reportsUtil.availableYears',
      'reportsUtil.resolveFilter',
      'reportsUtil.monthlyReport',
    ],
    'ui.action.reports.prevYear': [
      "store.getAll('transaction')",
      "store.getAll('tag')",
      'reportsUtil.availableYears',
      'reportsUtil.resolveFilter',
      'reportsUtil.yearlyReport',
    ],
  };

  var UI_IDS = Object.keys(UI_STEPS);

  var META = {
    'crypto.encrypt.record': {
      layer: 'crypto',
      metric: 'encryptRecord per record (500-op batch)',
      unit: 'ms/record',
    },
    'crypto.decrypt.record': {
      layer: 'crypto',
      metric: 'decryptRecord per record (500-op batch)',
      unit: 'ms/record',
    },
    'crypto.sha256': {
      layer: 'crypto',
      metric: 'sha256Hex per hash (500-op batch)',
      unit: 'ms/hash',
    },
    'crypto.packed.load': {
      layer: 'crypto',
      metric: 'packed transaction-chunk load prototype (bench-only)',
      unit: 'ms',
    },
    'store.load.total': {
      layer: 'store',
      metric: 'encrypted-store.load() wall time',
      unit: 'ms',
    },
    'store.save.transaction': {
      layer: 'store',
      metric: 'encrypted-store.save("transaction", edited)',
      unit: 'ms',
    },
    'store.getAll.transactions': {
      layer: 'store',
      metric: 'encrypted-store.getAll("transaction") cached view array',
      unit: 'ms',
    },
    'domain.transactions.list': {
      layer: 'domain',
      metric: 'transactionsUtil.list(year, limit 50)',
      unit: 'ms',
    },
    'domain.reports.yearly': {
      layer: 'domain',
      metric: 'reportsUtil.yearlyReport(year)',
      unit: 'ms',
    },
    'domain.reports.monthly': {
      layer: 'domain',
      metric: 'reportsUtil.monthlyReport(year, month 1)',
      unit: 'ms',
    },
    'domain.tagRules.applyRules': {
      layer: 'domain',
      metric: 'tagRules.applyRules over all transactions and rules',
      unit: 'ms',
    },
    'domain.redaction.scrub': {
      layer: 'domain',
      metric: 'apply all redaction rules to every title',
      unit: 'ms',
    },
  };

  UI_IDS.forEach(function (id) {
    META[id] = {
      layer: 'ui',
      metric:
        id.indexOf('ui.ready.') === 0
          ? 'post-decrypt view readiness: ' + id.slice('ui.ready.'.length)
          : 'post-decrypt read interaction: ' + id.slice('ui.action.'.length),
      unit: 'ms',
    };
  });

  var state = {
    available: false,
    busy: false,
    dekKey: null,
    profileName: null,
    seedValue: null,
    counts: null,
    dataset: null,
    seedMs: null,
    report: null,
    runId: null,
  };

  /** @type {HTMLElement|null} */
  var container = null;

  function now() {
    return typeof performance !== 'undefined' && performance && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  function $(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  function setText(id, value) {
    var el = $(id);
    if (el) el.textContent = value;
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function runIdFor(date) {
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

  function round(value, digits) {
    var factor = Math.pow(10, digits === undefined ? 4 : digits);
    var rounded = Math.round(Number(value) * factor) / factor;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  function cleanDetails(value, depth) {
    var d = depth || 0;
    if (d > 10) return null;
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? round(value, 4) : null;
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (Array.isArray(value)) {
      var out = [];
      value.forEach(function (item) {
        var cleaned = cleanDetails(item, d + 1);
        if (cleaned !== undefined) out.push(cleaned);
      });
      return out;
    }
    if (typeof value === 'object') {
      var obj = {};
      Object.keys(value).forEach(function (key) {
        var cleaned = cleanDetails(value[key], d + 1);
        if (cleaned !== undefined) obj[key] = cleaned;
      });
      return obj;
    }
    return undefined;
  }

  // -------------------------------------------------------------------------
  // environment / trusted-device unlock
  // -------------------------------------------------------------------------

  function hasTrustedDevice() {
    try {
      if (deviceStore.hasMarker()) return true;
      var legacy = localStorage.getItem(crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY);
      if (!legacy) return false;
      return crypto.isValidLegacyTrustedDeviceRecord(JSON.parse(legacy));
    } catch (err) {
      return false;
    }
  }

  function clearLegacyTrustedDevice() {
    try {
      localStorage.removeItem(crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY);
    } catch (err) {
      /* ignore */
    }
  }

  function benchError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function isSignInError(err) {
    var code = err && err.code;
    return (
      code === 'TRUSTED_DEVICE_INVALID' ||
      code === 'TRUSTED_DEVICE_MISMATCH' ||
      code === 'UNAUTHENTICATED' ||
      code === 'SESSION_FORGOTTEN' ||
      code === 'VAULT_LOCKED'
    );
  }

  function showStatus(message, kind) {
    var el = $('bench-status');
    if (!el) return;
    el.textContent = '';
    if (!message) return;
    var box = document.createElement('div');
    box.className = 'alert alert-' + (kind || 'info') + ' mb-0';
    box.textContent = message;
    el.appendChild(box);
  }

  function showFailure(err) {
    if (isSignInError(err)) {
      showStatus(SIGN_IN_INSTRUCTION, 'warning');
      return;
    }
    var code = err && err.code ? err.code : 'ERROR';
    showStatus('Benchmark operation failed (' + code + ').', 'danger');
  }

  function updateControls() {
    var seedBtn = $('bench-seed-button');
    var runBtn = $('bench-run-button');
    var downloadBtn = $('bench-download-button');
    var profileSelect = $('bench-profile');
    var seedInput = $('bench-seed');
    var canSeed = state.available && !state.busy;
    if (seedBtn) seedBtn.disabled = !canSeed;
    if (runBtn) {
      runBtn.disabled = !state.available || state.busy || !state.dataset || !state.dekKey;
    }
    if (downloadBtn) downloadBtn.disabled = state.busy || !state.report;
    if (profileSelect) profileSelect.disabled = state.busy;
    if (seedInput) seedInput.disabled = state.busy;
  }

  function collectEnvironment() {
    var ua = '';
    try {
      ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    } catch (err) {
      ua = '';
    }
    setText('bench-env-user-agent', ua || 'unavailable');
    var hc = 'unknown';
    try {
      if (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) {
        hc = String(navigator.hardwareConcurrency);
      }
    } catch (err) {
      /* ignore */
    }
    setText('bench-env-hardware', hc);
    var sw = 0;
    var sh = 0;
    try {
      if (typeof screen !== 'undefined' && screen) {
        sw = Number(screen.width) || 0;
        sh = Number(screen.height) || 0;
      }
    } catch (err) {
      /* ignore */
    }
    setText('bench-env-screen', sw && sh ? sw + ' \u00d7 ' + sh : 'unavailable');
    setText('bench-env-trusted-device', hasTrustedDevice() ? 'yes' : 'no');
    updateControls();

    return api.session
      .get()
      .then(function (session) {
        var exists = !!(session && session.vaultExists);
        setText('bench-env-vault', exists ? 'yes' : 'no');
        state.available = !!(session && session.authenticated && exists && hasTrustedDevice());
        if (state.available) {
          showStatus('Ready. Seed a synthetic profile into the disposable vault.', 'info');
        } else {
          showStatus(SIGN_IN_INSTRUCTION, 'warning');
        }
        updateControls();
      })
      .catch(function () {
        setText('bench-env-vault', 'no');
        state.available = false;
        showStatus(SIGN_IN_INSTRUCTION, 'warning');
        updateControls();
      });
  }

  function unlockDek() {
    if (!hasTrustedDevice()) {
      return Promise.reject(benchError('TRUSTED_DEVICE_INVALID', SIGN_IN_INSTRUCTION));
    }
    return api.vault.get().then(function (envelope) {
      if (!envelope || envelope.exists === false) {
        return Promise.reject(benchError('VAULT_LOCKED', SIGN_IN_INSTRUCTION));
      }
      return crypto.vaultFingerprint(envelope).then(function (fingerprint) {
        if (deviceStore.hasMarker()) {
          return deviceStore.load(fingerprint).then(function (dekKey) {
            if (dekKey) return dekKey;
            return unlockFromLegacy(envelope, fingerprint);
          });
        }
        return unlockFromLegacy(envelope, fingerprint);
      });
    });
  }

  function unlockFromLegacy(envelope, fingerprint) {
    var legacy = null;
    try {
      var raw = localStorage.getItem(crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY);
      if (!raw) return Promise.reject(benchError('TRUSTED_DEVICE_INVALID', SIGN_IN_INSTRUCTION));
      legacy = JSON.parse(raw);
    } catch (err) {
      legacy = null;
    }
    if (!crypto.isValidLegacyTrustedDeviceRecord(legacy) || legacy.vaultFingerprint !== fingerprint) {
      clearLegacyTrustedDevice();
      return Promise.reject(benchError('TRUSTED_DEVICE_INVALID', SIGN_IN_INSTRUCTION));
    }
    return crypto.unwrapLegacyTrustedDek(legacy, envelope).then(function (dekKey) {
      return deviceStore.save(dekKey, fingerprint).then(function (saved) {
        clearLegacyTrustedDevice();
        if (!saved) {
          return Promise.reject(benchError('TRUSTED_DEVICE_INVALID', SIGN_IN_INSTRUCTION));
        }
        return dekKey;
      });
    });
  }

  // -------------------------------------------------------------------------
  // seeding
  // -------------------------------------------------------------------------

  function parseSeed() {
    var input = $('bench-seed');
    var raw = input ? String(input.value).trim() : '';
    if (!/^-?\d+$/.test(raw)) throw new Error('Seed must be an integer');
    var value = Number(raw);
    if (!Number.isSafeInteger(value)) throw new Error('Seed must be a safe integer');
    return value;
  }

  function collectSeedRecords(dataset) {
    // Order matters for cross-validation: tags and import batches must exist
    // before rules/transactions that reference them.
    var kinds = ['tag', 'import_batch', 'tag_rule', 'transaction', 'redaction_rule'];
    var out = [];
    kinds.forEach(function (kind) {
      (dataset.records[kind] || []).forEach(function (record) {
        out.push({ kind: kind, id: record.id, payload: record.payload });
      });
    });
    return out;
  }

  function writeSeedChunks(records, total) {
    var offset = 0;
    function next() {
      if (offset >= total) return Promise.resolve();
      var slice = records.slice(offset, offset + SEED_CHUNK);
      offset += slice.length;
      setText('bench-progress', 'Seeding ' + offset + ' / ' + total + ' records\u2026');
      return store.saveRecords(slice).then(next);
    }
    return next();
  }

  function onSeed() {
    if (state.busy) return;
    if (!state.available) {
      showStatus(SIGN_IN_INSTRUCTION, 'warning');
      return;
    }
    var profileSelect = $('bench-profile');
    var profileName = profileSelect ? profileSelect.value : 'year';
    var seedValue;
    try {
      seedValue = parseSeed();
    } catch (err) {
      showStatus(err.message || 'Invalid seed', 'danger');
      return;
    }
    state.busy = true;
    state.report = null;
    state.dataset = null;
    updateControls();
    showStatus('', 'info');
    setText('bench-progress', 'Unlocking vault\u2026');
    var started = now();

    unlockDek()
      .then(function (dekKey) {
        state.dekKey = dekKey;
        state.profileName = profileName;
        state.seedValue = seedValue;
        state.counts = profiles.getProfile(profileName);
        var dataset = data.buildDataset(profileName, { seed: seedValue });
        var records = collectSeedRecords(dataset);
        state.dataset = dataset;
        setText('bench-progress', 'Preparing store\u2026');
        var prepare = store.isReady() ? Promise.resolve() : store.load(dekKey);
        return prepare.then(function () {
          return writeSeedChunks(records, records.length);
        }).then(function () {
          state.seedMs = now() - started;
          setText(
            'bench-progress',
            'Seeding complete: ' +
              records.length +
              ' records in ' +
              stats.round(state.seedMs, 1) +
              ' ms (excluded from benchmark results).'
          );
          state.busy = false;
          updateControls();
        });
      })
      .catch(function (err) {
        state.busy = false;
        updateControls();
        showFailure(err);
      });
  }

  // -------------------------------------------------------------------------
  // view helpers / template rendering (mirrors views/* data paths)
  // -------------------------------------------------------------------------

  function sortTags(tags) {
    return tags.sort(function (a, b) {
      var an = String(a.name).toLowerCase();
      var bn = String(b.name).toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      return 0;
    });
  }

  function sortRulesByPriorityId(rules) {
    return rules.sort(function (a, b) {
      var pa = a.priority === undefined ? 100 : a.priority;
      var pb = b.priority === undefined ? 100 : b.priority;
      if (pa !== pb) return pa - pb;
      return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
    });
  }

  function sortRedactionRules(rules) {
    return rules.sort(function (a, b) {
      if (a.position !== b.position) return a.position - b.position;
      return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
    });
  }

  function filterView(tags, yearsInfo, year, month, filter, transactionCount) {
    var years = yearsInfo && yearsInfo.years ? yearsInfo.years.slice() : [];
    if (year && years.indexOf(year) === -1) years.push(year);
    years.sort(function (a, b) {
      return b - a;
    });
    var months = [];
    for (var m = 1; m <= 12; m++) {
      months.push({ month: m, label: money.formatMonthLabel(m), selected: month === m });
    }
    return {
      years: years.map(function (y) {
        return { year: y, selected: y === year };
      }),
      tags: (tags || []).map(function (tag) {
        return {
          id: tag.id,
          name: tag.name,
          color: tag.color,
          checked: filter && Array.isArray(filter.tags) ? filter.tags.indexOf(tag.id) !== -1 : false,
        };
      }),
      untagged: !!(filter && filter.untagged),
      filterCount: filter && Array.isArray(filter.tags) ? filter.tags.length : 0,
      transactionCount: transactionCount,
      months: months,
      selectedMonth: month || null,
    };
  }

  function totalsView(totals, currency) {
    return {
      expenseMinor: totals.expenseMinor,
      incomeMinor: totals.incomeMinor,
      netMinor: totals.netMinor,
      transactionCount: totals.transactionCount,
      expenseDisplay: money.formatMinor(totals.expenseMinor, currency),
      incomeDisplay: money.formatMinor(totals.incomeMinor, currency),
      netDisplay: money.formatSignedMinor(totals.netMinor, currency),
    };
  }

  function uiReportsData(year, month) {
    var steps = [];
    steps.push("store.getAll('transaction')");
    var transactions = store.getAll('transaction');
    steps.push("store.getAll('tag')");
    var tags = store.getAll('tag');
    steps.push('reportsUtil.availableYears');
    var years = reportsUtil.availableYears(transactions);
    steps.push('reportsUtil.resolveFilter');
    var filter = reportsUtil.resolveFilter(tags || [], {});
    if (month) {
      steps.push('reportsUtil.monthlyReport');
      var monthly = reportsUtil.monthlyReport(transactions || [], tags || [], {
        year: year,
        month: month,
        filter: filter,
        limit: 50,
        offset: 0,
      });
      return { steps: steps, kind: 'month', data: monthly, tags: tags, years: years, filter: filter };
    }
    steps.push('reportsUtil.yearlyReport');
    var yearly = reportsUtil.yearlyReport(transactions || [], tags || [], { year: year, filter: filter });
    return { steps: steps, kind: 'year', data: yearly, tags: tags, years: years, filter: filter };
  }

  function renderYearlyHtml(seq) {
    var dataObj = seq.data;
    var currency = dataObj.currency;
    var months = dataObj.months.map(function (m) {
      return {
        month: m.month,
        label: money.formatMonthLabel(m.month),
        shortLabel: money.formatMonthShortLabel(m.month),
        ariaLabel: 'View ' + money.formatMonthLabel(m.month) + ' ' + dataObj.year + ' transactions',
        transactionCount: m.transactionCount,
        expenseDisplay: money.formatMinor(m.expenseMinor, currency),
        incomeDisplay: money.formatMinor(m.incomeMinor, currency),
        netDisplay: money.formatSignedMinor(m.netMinor, currency),
        empty: m.transactionCount === 0,
      };
    });
    var legend = tagLegend.buildLegend(dataObj.tagTotals, dataObj.untagged, {
      series: 'expense',
      currency: currency,
      expanded: false,
      filter: seq.filter,
    });
    var totalDisplay = tagLegend.formatValue(dataObj.totals.expenseMinor, 'expense', currency);
    return yearlyTpl({
      filter: filterView(
        seq.tags,
        seq.years,
        dataObj.year,
        null,
        seq.filter,
        dataObj.totals.transactionCount
      ),
      contextLabel: 'Overview \u00b7 ' + dataObj.year,
      totals: totalsView(dataObj.totals, currency),
      months: months,
      legend: legend,
      isEmpty: dataObj.totals.transactionCount === 0,
      hasTagSeries: legend.total !== 0,
      tagSeriesLabel: 'Expenses',
      tagTotalDisplay: totalDisplay,
      tagIsExpense: true,
      tagIsIncome: false,
      tagIsNet: false,
      year: dataObj.year,
      isExpense: true,
      isIncome: false,
      isNet: false,
      isRange3: true,
      isRange6: false,
      rangeLabel: 'Last 3 months',
      barAriaLabel: 'Expenses by month for ' + dataObj.year,
      doughnutAriaLabel: 'Expenses by tag for ' + dataObj.year,
      message: 'No transactions for ' + dataObj.year + '.',
      linkHref: '#/import',
      linkLabel: 'Import a CSV',
    });
  }

  function renderMonthlyHtml(seq) {
    var dataObj = seq.data;
    var currency = dataObj.currency;
    var monthLabel = money.formatMonthLabel(dataObj.month);
    var transactions = dataObj.transactions.map(function (tx) {
      return {
        id: tx.id,
        occurredOn: tx.occurredOn,
        title: tx.title,
        amountDisplay: money.formatMinor(tx.amountMinor, currency),
        income: tx.amountMinor > 0,
        tags: tx.tags,
      };
    });
    var legend = tagLegend.buildLegend(dataObj.byTag, dataObj.untagged, {
      series: 'expense',
      currency: currency,
      expanded: false,
      filter: seq.filter,
    });
    var page = pagination.pageModel({
      total: dataObj.transactionsTotal,
      limit: 50,
      offset: dataObj.transactionsOffset,
      itemCount: dataObj.transactions.length,
    });
    var days = Array.isArray(dataObj.days) ? dataObj.days : [];
    var hasDailySeries = days.some(function (entry) {
      return entry.expenseMinor !== 0;
    });
    return monthlyTpl({
      filter: filterView(
        seq.tags,
        seq.years,
        dataObj.year,
        dataObj.month,
        seq.filter,
        dataObj.totals.transactionCount
      ),
      contextLabel: monthLabel + ' ' + dataObj.year,
      totals: totalsView(dataObj.totals, currency),
      legend: legend,
      transactions: transactions,
      transactionsTotal: dataObj.transactionsTotal,
      pageStart: page.pageStart,
      pageEnd: page.pageEnd,
      total: page.total,
      hasPrev: page.hasPrev,
      hasNext: page.hasNext,
      year: dataObj.year,
      monthLabel: monthLabel,
      yearlyHref: '#/reports/' + dataObj.year,
      isEmpty: dataObj.totals.transactionCount === 0,
      hasTagSeries: legend.total !== 0,
      tagSeriesLabel: 'Expenses',
      tagTotalDisplay: tagLegend.formatValue(dataObj.totals.expenseMinor, 'expense', currency),
      tagIsExpense: true,
      tagIsIncome: false,
      tagIsNet: false,
      hasDailySeries: hasDailySeries,
      dailySeriesLabel: 'Expenses',
      dailyIsExpense: true,
      dailyIsIncome: false,
      dailyIsNet: false,
      dailyAriaLabel: 'Expenses by day for ' + monthLabel + ' ' + dataObj.year,
      doughnutAriaLabel: 'Expenses by tag for ' + monthLabel + ' ' + dataObj.year,
      message: 'No transactions in ' + monthLabel + ' ' + dataObj.year + '.',
      linkHref: '#/import',
      linkLabel: 'Import a CSV',
    });
  }

  function uiTransactionsData(params, filterFirstTag) {
    var steps = [];
    steps.push("store.getAll('tag')");
    var tags = sortTags(store.getAll('tag'));
    var listParams = Object.assign({}, params);
    if (filterFirstTag) {
      var tagId = tags.length ? tags[0].id : null;
      listParams = tagId ? { tagIds: [tagId], limit: 50, offset: 0 } : { limit: 50, offset: 0 };
    }
    steps.push("store.getAll('transaction')");
    var transactions = store.getAll('transaction');
    steps.push('transactionsUtil.list');
    var result = transactionsUtil.list(transactions, tags, listParams);
    return { steps: steps, result: result, listParams: listParams };
  }

  function renderTransactionsHtml(seq) {
    var result = seq.result;
    var limit = seq.listParams.limit || 50;
    var offset = seq.listParams.offset || 0;
    var rows = result.items.map(function (tx) {
      return {
        id: tx.id,
        occurredOn: tx.occurredOn,
        title: tx.title,
        amountDisplay: money.formatMinor(tx.amountMinor, tx.currency || 'CAD'),
        income: tx.amountMinor > 0,
        tags: tx.tags,
      };
    });
    var page = pagination.pageModel({
      total: result.total,
      limit: limit,
      offset: offset,
      itemCount: rows.length,
    });
    return transactionsListTpl(Object.assign({ transactions: rows }, page));
  }

  function uiTagsData() {
    var steps = [];
    steps.push("store.getAll('tag')");
    var tags = store.getAll('tag');
    steps.push("store.getAll('transaction')");
    var transactions = store.getAll('transaction');
    steps.push("store.getAll('tag_rule')");
    var rules = store.getAll('tag_rule');
    steps.push('tags.aggregateCounts');
    var counts = {};
    transactions.forEach(function (tx) {
      var seen = {};
      (tx.tags || []).forEach(function (assignment) {
        var tagId = assignment.tagId !== undefined ? assignment.tagId : assignment.id;
        if (!tagId || seen[tagId]) return;
        seen[tagId] = true;
        counts[tagId] = (counts[tagId] || 0) + 1;
      });
    });
    var ruleCounts = {};
    rules.forEach(function (rule) {
      ruleCounts[rule.tagId] = (ruleCounts[rule.tagId] || 0) + 1;
    });
    steps.push('tags.sortByName');
    var views = tags
      .map(function (tag) {
        return Object.assign({}, tag, {
          transactionCount: counts[tag.id] || 0,
          ruleCount: ruleCounts[tag.id] || 0,
        });
      });
    sortTags(views);
    return { steps: steps, tags: views, transactionsCount: transactions.length, rulesCount: rules.length };
  }

  function renderTagsHtml(seq) {
    var slice = seq.tags.slice(0, 50);
    var page = pagination.pageModel({
      total: seq.tags.length,
      limit: 50,
      offset: 0,
      itemCount: slice.length,
    });
    return tagsListTpl(Object.assign({ tags: slice }, page));
  }

  function uiRulesData() {
    var steps = [];
    steps.push("store.getAll('tag')");
    var tags = sortTags(store.getAll('tag'));
    steps.push('tags.sortByName');
    steps.push("store.getAll('tag_rule')");
    var rules = sortRulesByPriorityId(store.getAll('tag_rule'));
    steps.push('rules.sortByPriorityId');
    steps.push('tagRules.ruleToView');
    var views = rules.map(function (rule) {
      return tagRules.ruleToView(rule, tags);
    });
    // Keep the recorded step list identical to the declared sequence.
    steps = UI_STEPS['ui.ready.rules'].slice();
    return { steps: steps, views: views, tags: tags };
  }

  function renderRulesHtml(seq) {
    var slice = seq.views.slice(0, 50);
    var page = pagination.pageModel({
      total: seq.views.length,
      limit: 50,
      offset: 0,
      itemCount: slice.length,
    });
    return rulesListTpl(Object.assign({ rules: slice }, page));
  }

  function uiRedactionData() {
    var steps = UI_STEPS['ui.ready.redaction'].slice();
    var rules = sortRedactionRules(store.getAll('redaction_rule'));
    return { steps: steps, rules: rules };
  }

  function renderRedactionHtml(seq) {
    var slice = seq.rules.slice(0, 50);
    var mapped = slice.map(function (rule, index) {
      var fullIndex = index;
      var isRegex = rule.match === 'regex';
      return {
        id: rule.id,
        match: rule.match,
        pattern: rule.pattern,
        replacement: rule.replacement,
        flags: isRegex ? (rule.flags == null ? 'i' : rule.flags) : '',
        isRegex: isRegex,
        isFirst: fullIndex === 0,
        isLast: fullIndex === seq.rules.length - 1,
      };
    });
    var page = pagination.pageModel({
      total: seq.rules.length,
      limit: 50,
      offset: 0,
      itemCount: slice.length,
    });
    return privacyTpl(
      Object.assign(
        {
          alert: null,
          showEmptyRow: seq.rules.length === 0,
          rules: mapped,
          scrubDisabled: seq.rules.length === 0,
        },
        page
      )
    );
  }

  function measureUi(id) {
    if (!container) container = document.createElement('div');
    container.innerHTML = '';
    var started = now();
    var seq;
    var html;
    var details = {};
    if (id === 'ui.ready.reports' || id === 'ui.action.reports.prevYear') {
      var year = id === 'ui.ready.reports' ? data.END_YEAR : data.END_YEAR - 1;
      seq = uiReportsData(year, null);
      html = renderYearlyHtml(seq);
      details = {
        steps: UI_STEPS[id].slice(),
        year: year,
        months: seq.data.months.length,
        transactions: seq.data.totals.transactionCount,
      };
    } else if (id === 'ui.ready.reportsMonth' || id === 'ui.action.reports.monthSwitch') {
      var month = id === 'ui.ready.reportsMonth' ? 1 : 6;
      seq = uiReportsData(data.END_YEAR, month);
      html = renderMonthlyHtml(seq);
      details = {
        steps: UI_STEPS[id].slice(),
        year: data.END_YEAR,
        month: month,
        transactions: seq.data.transactionsTotal,
      };
    } else if (id === 'ui.ready.transactions') {
      seq = uiTransactionsData({ limit: 50, offset: 0 });
      html = renderTransactionsHtml(seq);
      details = {
        steps: UI_STEPS[id].slice(),
        total: seq.result.total,
        items: seq.result.items.length,
      };
    } else if (id === 'ui.action.transactions.search') {
      seq = uiTransactionsData({ q: 'market', limit: 50, offset: 0 });
      html = renderTransactionsHtml(seq);
      details = {
        steps: UI_STEPS[id].slice(),
        total: seq.result.total,
        items: seq.result.items.length,
      };
    } else if (id === 'ui.action.transactions.page2') {
      seq = uiTransactionsData({ limit: 50, offset: 50 });
      html = renderTransactionsHtml(seq);
      details = {
        steps: UI_STEPS[id].slice(),
        total: seq.result.total,
        items: seq.result.items.length,
      };
    } else if (id === 'ui.action.transactions.filterTag') {
      seq = uiTransactionsData({}, true);
      html = renderTransactionsHtml(seq);
      details = {
        steps: UI_STEPS[id].slice(),
        total: seq.result.total,
        items: seq.result.items.length,
      };
    } else if (id === 'ui.ready.tags') {
      seq = uiTagsData();
      html = renderTagsHtml(seq);
      details = {
        steps: UI_STEPS[id].slice(),
        tags: seq.tags.length,
        transactions: seq.transactionsCount,
        rules: seq.rulesCount,
      };
    } else if (id === 'ui.ready.rules') {
      seq = uiRulesData();
      html = renderRulesHtml(seq);
      details = { steps: UI_STEPS[id].slice(), tags: seq.tags.length, rules: seq.views.length };
    } else if (id === 'ui.ready.redaction') {
      seq = uiRedactionData();
      html = renderRedactionHtml(seq);
      details = { steps: UI_STEPS[id].slice(), rules: seq.rules.length };
    } else {
      throw new Error('Unknown UI scenario: ' + id);
    }
    container.innerHTML = html;
    var ms = now() - started;
    container.innerHTML = '';
    return { sample: ms, details: details };
  }

  // -------------------------------------------------------------------------
  // browser scenario subset
  // -------------------------------------------------------------------------

  function pickSampleRecords(dataset) {
    var kinds = ['transaction', 'tag', 'tag_rule', 'redaction_rule', 'import_batch'];
    var pool = [];
    kinds.forEach(function (kind) {
      (dataset.records[kind] || []).forEach(function (record) {
        if (pool.length < CRYPTO_OPS) pool.push(record);
      });
    });
    if (pool.length === 0) throw new Error('Dataset has no records');
    return pool;
  }

  function packedLoadScenario(dataset, counts, dekKey) {
    return function () {
      var allTx = dataset.records.transaction || [];
      var N = Math.min(allTx.length, 5000);
      if (N === 0) throw new Error('No transactions for packed load');
      var txs = allTx.slice(0, N);
      var chunkSizes = [50, 100, 250];
      var chunkDetails = {};
      var best = null;
      var chain = Promise.resolve();

      chunkSizes.forEach(function (size) {
        chain = chain.then(function () {
          var chunks = [];
          for (var i = 0; i < txs.length; i += size) {
            var slice = txs.slice(i, i + size);
            chunks.push({
              id: (chunks.length + 1).toString(16).padStart(32, '0'),
              payload: {
                v: 1,
                kind: 'transaction_chunk',
                items: slice.map(function (rec) {
                  return rec.payload;
                }),
              },
            });
          }
          var startEnc = now();
          var envelopes = [];
          var encChain = Promise.resolve();
          chunks.forEach(function (chunk) {
            encChain = encChain.then(function () {
              return crypto.encryptRecord(chunk.id, chunk.payload, dekKey).then(function (env) {
                envelopes.push(env);
              });
            });
          });
          return encChain
            .then(function () {
              var encMs = now() - startEnc;
              var startDec = now();
              var decChain = Promise.resolve();
              chunks.forEach(function (chunk, index) {
                decChain = decChain.then(function () {
                  return crypto.decryptRecord(chunk.id, envelopes[index], dekKey);
                });
              });
              return decChain.then(function () {
                var decMs = now() - startDec;
                var packedMs = encMs + decMs;
                var projected = (packedMs / N) * counts.transactions;
                var detail = {
                  chunks: chunks.length,
                  packedMs: packedMs,
                  projectedFullProfileMs: projected,
                };
                chunkDetails['chunk' + size] = detail;
                if (!best || projected < best.projectedFullProfileMs) {
                  best = { chunkSize: size, projectedFullProfileMs: projected };
                }
              });
            });
        });
      });

      return chain
        .then(function () {
          var indivCount = Math.min(500, txs.length);
          var indivTxs = txs.slice(0, indivCount);
          var indivStart = now();
          var envs = [];
          var encChain = Promise.resolve();
          indivTxs.forEach(function (rec) {
            encChain = encChain.then(function () {
              return crypto.encryptRecord(rec.id, rec.payload, dekKey).then(function (env) {
                envs.push(env);
              });
            });
          });
          return encChain.then(function () {
            var decChain = Promise.resolve();
            indivTxs.forEach(function (rec, index) {
              decChain = decChain.then(function () {
                return crypto.decryptRecord(rec.id, envs[index], dekKey);
              });
            });
            return decChain.then(function () {
              var indivMs = now() - indivStart;
              var perTx = indivMs / indivCount;
              var individualProjected = perTx * counts.transactions;
              var speedup =
                best && best.projectedFullProfileMs > 0
                  ? individualProjected / best.projectedFullProfileMs
                  : 0;
              var details = {
                n: N,
                chunkSizes: chunkSizes,
                bestChunkSize: best ? best.chunkSize : null,
                individualSampleMs: indivMs,
                individualPerTxMs: perTx,
                individualProjectedMs: individualProjected,
                speedup: speedup,
              };
              chunkSizes.forEach(function (size) {
                var d = chunkDetails['chunk' + size];
                if (!d) return;
                details['chunk' + size] = {
                  chunks: d.chunks,
                  packedMs: d.packedMs,
                  projectedFullProfileMs: d.projectedFullProfileMs,
                  speedup: d.projectedFullProfileMs > 0 ? individualProjected / d.projectedFullProfileMs : 0,
                };
              });
              return {
                sample: best ? best.projectedFullProfileMs : 0,
                details: details,
              };
            });
          });
        });
    };
  }

  function buildBrowserScenarios(dataset, counts, dekKey) {
    var list = [];

    list.push({
      id: 'crypto.encrypt.record',
      run: function () {
        var sample = pickSampleRecords(dataset);
        var plaintextBytes = 0;
        sample.forEach(function (rec) {
          plaintextBytes += JSON.stringify(rec.payload).length;
        });
        var avg = plaintextBytes / sample.length;
        var started = now();
        var chain = Promise.resolve();
        for (var i = 0; i < CRYPTO_OPS; i++) {
          (function (index) {
            chain = chain.then(function () {
              var rec = sample[index % sample.length];
              return crypto.encryptRecord(rec.id, rec.payload, dekKey);
            });
          })(i);
        }
        return chain.then(function () {
          return {
            sample: (now() - started) / CRYPTO_OPS,
            details: { ops: CRYPTO_OPS, sampleRecords: sample.length, avgPlaintextBytes: avg },
          };
        });
      },
    });

    list.push({
      id: 'crypto.decrypt.record',
      run: function () {
        var sample = pickSampleRecords(dataset);
        var payloadBytes = 0;
        sample.forEach(function (rec) {
          payloadBytes += JSON.stringify(rec.payload).length;
        });
        var avg = payloadBytes / sample.length;
        var map = new Map();
        var encChain = Promise.resolve();
        sample.forEach(function (rec) {
          encChain = encChain.then(function () {
            return crypto.encryptRecord(rec.id, rec.payload, dekKey).then(function (env) {
              map.set(rec.id, env);
            });
          });
        });
        return encChain.then(function () {
          var started = now();
          var chain = Promise.resolve();
          for (var i = 0; i < CRYPTO_OPS; i++) {
            (function (index) {
              chain = chain.then(function () {
                var rec = sample[index % sample.length];
                return crypto.decryptRecord(rec.id, map.get(rec.id), dekKey);
              });
            })(i);
          }
          return chain.then(function () {
            return {
              sample: (now() - started) / CRYPTO_OPS,
              details: { ops: CRYPTO_OPS, sampleRecords: sample.length, avgPayloadBytes: avg },
            };
          });
        });
      },
    });

    list.push({
      id: 'crypto.sha256',
      run: function () {
        var txs = dataset.flat.transaction || [];
        if (txs.length === 0) throw new Error('Dataset has no transactions');
        var sample = txs.slice(0, Math.min(500, txs.length)).map(function (tx) {
          return tx.occurredOn + '\u0000' + tx.title + '\u0000' + String(tx.amountMinor) + '\u0000' + tx.currency;
        });
        var started = now();
        var chain = Promise.resolve();
        for (var i = 0; i < CRYPTO_OPS; i++) {
          (function (index) {
            chain = chain.then(function () {
              return crypto.sha256Hex(sample[index % sample.length]);
            });
          })(i);
        }
        return chain.then(function () {
          return {
            sample: (now() - started) / CRYPTO_OPS,
            details: { ops: CRYPTO_OPS, sampleCount: sample.length },
          };
        });
      },
    });

    list.push({ id: 'crypto.packed.load', run: packedLoadScenario(dataset, counts, dekKey) });

    list.push({
      id: 'store.load.total',
      run: function () {
        store.clear();
        var started = now();
        return store
          .load(dekKey)
          .then(function () {
            var ms = now() - started;
            var s = store.getLastLoadStats();
            return {
              sample: ms,
              details: {
                recordCount: s ? s.recordCount : 0,
                pageCount: s ? s.pageCount : 0,
                fetchMs: s ? s.fetchMs : 0,
                decryptMs: s ? s.decryptMs : 0,
                validateRecordMs: s ? s.validateRecordMs : 0,
                crossValidateMs: s ? s.crossValidateMs : 0,
                hydrateMs: s ? s.hydrateMs : 0,
                upgradePersistMs: s ? s.upgradePersistMs : 0,
                totalMs: s ? s.totalMs : ms,
              },
            };
          });
      },
    });

    list.push({
      id: 'store.save.transaction',
      run: function () {
        var ready = store.isReady() ? Promise.resolve() : store.load(dekKey);
        return ready.then(function () {
          var original = store.getAll('transaction')[0];
          if (!original) throw new Error('No transaction to edit');
          var edited = Object.assign({}, original, {
            title: 'BROWSER BENCH edited transaction',
            amountMinor: original.amountMinor + 100,
          });
          var started = now();
          return store
            .save('transaction', edited)
            .then(function () {
              var ms = now() - started;
              var s = store.getLastWriteStats();
              return { original: original, ms: ms, stats: s };
            });
        }).then(function (result) {
          return store.save('transaction', result.original).then(function () {
            var s = result.stats;
            return {
              sample: result.ms,
              details: {
                recordCount: s ? s.recordCount : store.count(),
                validateMs: s ? s.validateMs : 0,
                encryptMs: s ? s.encryptMs : 0,
                persistMs: s ? s.persistMs : 0,
              },
            };
          });
        });
      },
    });

    list.push({
      id: 'store.getAll.transactions',
      run: function () {
        var ready = store.isReady() ? Promise.resolve() : store.load(dekKey);
        return ready.then(function () {
          var started = now();
          var all = store.getAll('transaction');
          var ms = now() - started;
          return { sample: ms, details: { count: all.length, retained: false } };
        });
      },
    });

    UI_IDS.forEach(function (id) {
      list.push({ id: id, run: function () { return measureUi(id); } });
    });

    list.push({
      id: 'domain.transactions.list',
      run: function () {
        var txs = dataset.flat.transaction;
        var tags = dataset.flat.tag;
        var started = now();
        var result = transactionsUtil.list(txs, tags, {
          year: data.END_YEAR,
          limit: 50,
          offset: 0,
        });
        var ms = now() - started;
        return {
          sample: ms,
          details: { scanned: txs.length, total: result.total, items: result.items.length },
        };
      },
    });

    list.push({
      id: 'domain.reports.yearly',
      run: function () {
        var txs = dataset.flat.transaction;
        var tags = dataset.flat.tag;
        var filter = reportsUtil.resolveFilter(tags, {});
        var started = now();
        var report = reportsUtil.yearlyReport(txs, tags, { year: data.END_YEAR, filter: filter });
        var ms = now() - started;
        return {
          sample: ms,
          details: {
            transactions: txs.length,
            months: report.months.length,
            total: report.totals.transactionCount,
          },
        };
      },
    });

    list.push({
      id: 'domain.reports.monthly',
      run: function () {
        var txs = dataset.flat.transaction;
        var tags = dataset.flat.tag;
        var filter = reportsUtil.resolveFilter(tags, {});
        var started = now();
        var report = reportsUtil.monthlyReport(txs, tags, {
          year: data.END_YEAR,
          month: 1,
          filter: filter,
          limit: 50,
          offset: 0,
        });
        var ms = now() - started;
        return {
          sample: ms,
          details: {
            transactions: txs.length,
            months: 1,
            days: Array.isArray(report.days) ? report.days.length : 0,
            total: report.transactionsTotal,
          },
        };
      },
    });

    list.push({
      id: 'domain.tagRules.applyRules',
      run: function () {
        var transactions = dataset.flat.transaction;
        var rules = dataset.flat.tag_rule;
        var started = now();
        var tagMatches = 0;
        transactions.forEach(function (tx) {
          tagMatches += tagRules.applyRules(tx.title, rules).tagIds.length;
        });
        var ms = now() - started;
        return {
          sample: ms,
          details: {
            rules: rules.length,
            transactions: transactions.length,
            tagMatches: tagMatches,
          },
        };
      },
    });

    list.push({
      id: 'domain.redaction.scrub',
      run: function () {
        var txs = dataset.flat.transaction;
        var rules = dataset.flat.redaction_rule;
        var started = now();
        var changed = 0;
        txs.forEach(function (tx) {
          var out = redaction.redactTitle(tx.title, rules);
          if (out !== tx.title) changed += 1;
        });
        var ms = now() - started;
        return {
          sample: ms,
          details: { rules: rules.length, titles: txs.length, changed: changed },
        };
      },
    });

    return list;
  }

  // -------------------------------------------------------------------------
  // report / rendering / download
  // -------------------------------------------------------------------------

  function summarizeLocal(id, profileName, sample, details) {
    var meta = META[id];
    var summary = stats.summarize([sample]);
    var median = round(summary.median, 4);
    var p95 = round(summary.p95, 4);
    var budget = budgets.budgetFor(id, profileName, { budgetScale: 1 });
    var verdict = budgets.evaluate(id, profileName, median, { budgetScale: 1 });
    var flags = [];
    if (id.indexOf('ui.') === 0 && p95 > budgets.JANK_P95_MS) flags.push('jank');
    return {
      id: id,
      layer: meta.layer,
      metric: meta.metric,
      unit: meta.unit,
      samples: [round(sample, 4)],
      min: round(summary.min, 4),
      median: median,
      p95: p95,
      max: round(summary.max, 4),
      budget: budget,
      verdict: verdict,
      flags: flags,
      details: cleanDetails(details || {}) || {},
      datasetRestored: true,
    };
  }

  function blockingConcerns(report) {
    var concerns = [];
    (report.scenarios || []).forEach(function (entry) {
      if (entry.id.indexOf('ui.') === 0) {
        var medianBreach = Number(entry.median) > budgets.UI_BUDGET_MS;
        var jank = Array.isArray(entry.flags) && entry.flags.indexOf('jank') !== -1;
        if (medianBreach) {
          concerns.push(
            entry.id +
              ': median ' +
              stats.round(entry.median, 2) +
              ' ms exceeds the ' +
              budgets.UI_BUDGET_MS +
              ' ms no-perceptible-lag reference (p95 ' +
              stats.round(entry.p95, 2) +
              ' ms, jank ceiling ' +
              budgets.JANK_P95_MS +
              ' ms).'
          );
        } else if (jank) {
          concerns.push(
            entry.id +
              ': p95 ' +
              stats.round(entry.p95, 2) +
              ' ms exceeds the ' +
              budgets.JANK_P95_MS +
              ' ms jank ceiling (median ' +
              stats.round(entry.median, 2) +
              ' ms; reference ' +
              budgets.UI_BUDGET_MS +
              ' ms).'
          );
        }
        return;
      }
      var synchronous = entry.layer === 'store' || entry.layer === 'domain';
      if (synchronous && entry.unit === 'ms' && Number(entry.median) > 300) {
        concerns.push(
          entry.id +
            ': median ' +
            stats.round(entry.median, 2) +
            ' ms exceeds the 300 ms synchronous-work concern (verdict ' +
            entry.verdict +
            ').'
        );
      }
    });
    return concerns;
  }

  function formatBudget(entry) {
    if (entry.budget === null || entry.budget === undefined) return 'INFO';
    return stats.round(entry.budget, 4) + ' ' + entry.unit;
  }

  function renderResults(entries) {
    var body = $('bench-results-body');
    if (!body) return;
    body.textContent = '';
    if (!entries.length) {
      var empty = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 6;
      cell.className = 'text-body-secondary';
      cell.textContent = 'No benchmark run yet.';
      empty.appendChild(cell);
      body.appendChild(empty);
      return;
    }
    entries.forEach(function (entry) {
      var tr = document.createElement('tr');
      var values = [
        entry.id,
        entry.unit,
        stats.round(entry.median, 4) + (entry.flags.indexOf('jank') !== -1 ? ' (jank)' : ''),
        stats.round(entry.p95, 4),
        formatBudget(entry),
        entry.verdict,
      ];
      values.forEach(function (value, index) {
        var td = document.createElement('td');
        if (index >= 2 && index <= 4) td.className = 'text-end';
        if (index === 0) {
          var code = document.createElement('code');
          code.textContent = value;
          td.appendChild(code);
        } else if (index === 5) {
          td.className = 'bench-verdict bench-verdict--' + value;
          td.textContent = value;
        } else {
          td.textContent = value;
        }
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
  }

  function renderConcerns(report) {
    var el = $('bench-concerns');
    if (!el) return;
    el.textContent = '';
    var concerns = blockingConcerns(report);
    if (!concerns.length) {
      var p = document.createElement('p');
      p.className = 'text-body-secondary mb-0';
      p.textContent = 'None.';
      el.appendChild(p);
      return;
    }
    var ul = document.createElement('ul');
    concerns.forEach(function (text) {
      var li = document.createElement('li');
      li.textContent = text;
      ul.appendChild(li);
    });
    el.appendChild(ul);
  }

  function buildBrowserReport(runId, profileName, seedValue, entries) {
    var counts = profiles.getProfile(profileName);
    var env = {
      userAgent:
        typeof navigator !== 'undefined' && navigator.userAgent ? String(navigator.userAgent) : '',
      hardwareConcurrency:
        typeof navigator !== 'undefined' && navigator.hardwareConcurrency
          ? Number(navigator.hardwareConcurrency)
          : null,
      repetitions: REPETITIONS,
      profile: profileName,
      seed: seedValue,
      budgetScale: 1,
      gate: false,
    };
    try {
      if (typeof screen !== 'undefined' && screen) {
        env.screenWidth = Number(screen.width) || null;
        env.screenHeight = Number(screen.height) || null;
      }
    } catch (err) {
      /* ignore */
    }
    return {
      version: 1,
      runId: runId,
      date: new Date().toISOString(),
      env: env,
      counts: {
        transactions: counts.transactions,
        tags: counts.tags,
        tagRules: counts.tagRules,
        redactionRules: counts.redactionRules,
        importBatches: counts.importBatches,
        years: counts.years,
      },
      scenarios: entries,
      invariants: [],
      scaling: null,
    };
  }

  function onRun() {
    if (state.busy || !state.available || !state.dataset || !state.dekKey) return;
    state.busy = true;
    state.report = null;
    updateControls();
    showStatus('', 'info');
    setText('bench-progress', 'Running browser benchmarks\u2026');
    var dataset = state.dataset;
    var counts = state.counts;
    var dekKey = state.dekKey;
    var profileName = state.profileName;
    var seedValue = state.seedValue;
    var runId = runIdFor(new Date());
    var scenarios = buildBrowserScenarios(dataset, counts, dekKey);
    var entries = [];
    var chain = Promise.resolve();

    scenarios.forEach(function (scenario) {
      chain = chain.then(function () {
        setText('bench-progress', 'Running ' + scenario.id + '\u2026');
        return Promise.resolve()
          .then(function () {
            return scenario.run();
          })
          .then(function (out) {
            if (!out || !Number.isFinite(out.sample)) {
              throw new Error('Scenario ' + scenario.id + ' returned an invalid sample');
            }
            var entry = summarizeLocal(scenario.id, profileName, out.sample, out.details);
            entries.push(entry);
            renderResults(entries);
          });
      });
    });

    chain
      .then(function () {
        var report = buildBrowserReport(runId, profileName, seedValue, entries);
        state.report = report;
        state.runId = runId;
        renderConcerns(report);
        setText(
          'bench-progress',
          'Done: ' + entries.length + ' scenarios measured (seed ' + seedValue + ', profile ' + profileName + ').'
        );
        state.busy = false;
        updateControls();
      })
      .catch(function (err) {
        state.busy = false;
        updateControls();
        showFailure(err);
        setText('bench-progress', 'Benchmark run stopped.');
      });
  }

  function onDownload() {
    if (!state.report) return;
    var profileName = state.report.env.profile;
    var filename = 'bench-browser-' + profileName + '-' + state.runId + '.json';
    var json = JSON.stringify(state.report, null, 2);
    var blob = new Blob([json], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function start() {
    var seedBtn = $('bench-seed-button');
    var runBtn = $('bench-run-button');
    var downloadBtn = $('bench-download-button');
    if (seedBtn) seedBtn.addEventListener('click', onSeed);
    if (runBtn) runBtn.addEventListener('click', onRun);
    if (downloadBtn) downloadBtn.addEventListener('click', onDownload);
    collectEnvironment();
  }

  return {
    start: start,
  };
});
