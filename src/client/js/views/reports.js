/**
 * Reporting views: the yearly overview (`#/reports/:year`) and the monthly
 * detail (`#/reports/:year/:month`). Filter state lives in the URL query string.
 *
 * The filter card is mounted once per visit and report interactions update the
 * affected regions (and Chart.js instances) in place (`016`).
 */
define([
  '../components/encrypted-store',
  '../components/account-settings',
  '../util/reports',
  '../util/money',
  '../util/query',
  '../util/report-window',
  '../util/tag-legend',
  '../util/pagination',
  '../util/viewport',
  '../util/scroll-container',
  '../components/chart',
  '../components/tag-filter',
  '../components/transaction-actions',
  'hbs!templates/reports-yearly',
  'hbs!templates/reports-monthly',
  'hbs!templates/partials/report-filters',
  'hbs!templates/partials/totals-cards',
  'hbs!templates/partials/month-table',
  'hbs!templates/partials/month-rows',
  'hbs!templates/partials/tag-legend',
  'hbs!templates/partials/transactions-table',
  'hbs!templates/partials/empty-state',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/partials/pagination',
], function (
  store,
  accountSettings,
  reportsUtil,
  money,
  query,
  reportWindow,
  tagLegend,
  pagination,
  viewport,
  scrollContainer,
  chart,
  tagFilter,
  transactionActions,
  yearlyTpl,
  monthlyTpl,
  reportFiltersTpl,
  totalsCardsTpl,
  monthTableTpl,
  monthRowsTpl,
  tagLegendTpl,
  transactionsTableTpl,
  emptyStateTpl,
  tagChipTpl,
  paginationTpl
) {
  'use strict';

  var PULSE_MS = 200;
  var REGION_ENTER_MS = 200;
  var UNKNOWN_TAG_MESSAGE = 'Some selected tags no longer exist; the filter was cleared.';

  /** @type {HTMLElement|null} */
  var el = null;
  var cache = { years: null, tags: null, transactions: null, currency: null };
  var state = {
    year: null,
    month: null,
    filter: { tags: [], untagged: false },
    yearly: null,
    monthly: null,
    series: 'expense',
    range: reportWindow.DEFAULT_RANGE,
    tagSeries: 'expense',
    dailySeries: 'expense',
    tagsExpanded: false,
    page: { limit: 50, offset: 0 },
    busy: false,
    error: null,
    pendingAlert: null,
    appliedHash: '',
    viewType: null,
    structureKey: '',
  };
  /** @type {HTMLCanvasElement[]} */
  var activeCanvases = [];
  /** @type {Map<HTMLElement, number>} */
  var pulseTimers = new Map();
  /** @type {number|null} */
  var regionEnterTimer = null;
  /** @type {(() => void)|null} */
  var monthsViewportUnsubscribe = null;
  /** @type {WeakSet<Element>|null} */
  var wiredMonthHosts = typeof WeakSet === 'function' ? new WeakSet() : null;
  /** @type {{host: Element, month: number}|null} */
  var monthHover = null;

  /** @param {unknown} value @returns {string} */
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /** @param {number} n @returns {string} */
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  // -------------------------------------------------------------------------
  // routing
  // -------------------------------------------------------------------------

  /**
   * @param {string} hash
   * @returns {{year: number|null, month: number|null, filter: {tags: string[], untagged: boolean}}}
   */
  function parseHash(hash) {
    var source = hash || '#/';
    var path = source.split('?')[0];
    var filter = query.parse(source);
    var match = /^#\/reports\/(\d{4})(?:\/(\d{1,2}))?/.exec(path);
    if (match) {
      var month = match[2] ? Number(match[2]) : null;
      if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) month = null;
      return { year: Number(match[1]), month: month, filter: filter };
    }
    return { year: null, month: null, filter: filter };
  }

  function parseRoute() {
    return parseHash(window.location.hash || '#/');
  }

  /**
   * @param {number} year
   * @param {number|null} month
   * @param {{tags?: string[], untagged?: boolean}} filter
   * @returns {string}
   */
  function hashFor(year, month, filter) {
    return '#/reports/' + year + (month ? '/' + pad2(month) : '') + query.serialize(filter);
  }

  function targetHash() {
    return hashFor(state.year, state.month, state.filter);
  }

  function replaceHash(hash) {
    if (window.history && window.history.replaceState) window.history.replaceState(null, '', hash);
    else window.location.hash = hash;
  }

  /**
   * Apply a new report URL without remounting the view (no hashchange in real
   * browsers; the router's `update(hash)` handles hash-only navigation).
   * @param {string} target
   */
  function pushHash(target) {
    if (window.location.hash === target) return;
    if (window.history && typeof window.history.pushState === 'function') {
      try {
        window.history.pushState(null, '', target);
        return;
      } catch (err) {
        /* fall back to a hash change below */
      }
    }
    window.location.hash = target;
  }

  /**
   * @param {{tags?: any[], untagged?: boolean}} a
   * @param {{tags?: any[], untagged?: boolean}} b
   * @returns {boolean}
   */
  function sameFilter(a, b) {
    var left = a || { tags: [], untagged: false };
    var right = b || { tags: [], untagged: false };
    if (Boolean(left.untagged) !== Boolean(right.untagged)) return false;
    var lt = left.tags || [];
    var rt = right.tags || [];
    if (lt.length !== rt.length) return false;
    for (var i = 0; i < lt.length; i++) {
      if (String(lt[i]) !== String(rt[i])) return false;
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // lifecycle
  // -------------------------------------------------------------------------

  function mount(container) {
    el = container;
    var route = parseRoute();
    state.year = route.year;
    state.month = route.month;
    state.filter = route.filter;
    state.yearly = null;
    state.monthly = null;
    state.series = 'expense';
    state.range = reportWindow.DEFAULT_RANGE;
    state.tagSeries = 'expense';
    state.dailySeries = 'expense';
    state.tagsExpanded = false;
    state.page = { limit: 50, offset: 0 };
    state.busy = false;
    state.error = null;
    state.pendingAlert = null;
    state.appliedHash = '';
    state.viewType = null;
    state.structureKey = '';

    ensureMonthsLayoutSubscription();
    load();
  }

  function unmount() {
    clearMonthHover();
    clearPulseTimers();
    destroyCharts();
    if (typeof monthsViewportUnsubscribe === 'function') {
      monthsViewportUnsubscribe();
      monthsViewportUnsubscribe = null;
    }
    el = null;
  }

  function ensureMonthsLayoutSubscription() {
    if (typeof monthsViewportUnsubscribe === 'function') {
      monthsViewportUnsubscribe();
      monthsViewportUnsubscribe = null;
    }
    monthsViewportUnsubscribe = viewport.onNarrowChange(function () {
      reapplyMonthsLayout();
    });
  }

  function clearPulseTimers() {
    pulseTimers.forEach(function (timer) {
      clearTimeout(timer);
    });
    pulseTimers.clear();
    if (regionEnterTimer !== null) {
      clearTimeout(regionEnterTimer);
      regionEnterTimer = null;
    }
  }

  function refreshStoreCache() {
    var transactions = store.getAll('transaction');
    var tags = store.getAll('tag');
    cache.years = reportsUtil.availableYears(transactions);
    cache.tags = tags;
    cache.transactions = transactions;
    cache.currency = accountSettings.get().currency;
  }

  function load() {
    renderLoading();
    clearPulseTimers();
    destroyCharts();
    state.viewType = null;
    state.structureKey = '';
    try {
      refreshStoreCache();
      if (state.year === null) {
        state.year = cache.years.default;
        replaceHash(targetHash());
      }
      state.appliedHash = targetHash();
      try {
        fetchReport();
      } catch (err) {
        if (err && err.code === 'UNKNOWN_TAG') {
          state.filter = { tags: [], untagged: false };
          state.tagsExpanded = false;
          state.page.offset = 0;
          state.pendingAlert = UNKNOWN_TAG_MESSAGE;
          replaceHash(targetHash());
          state.appliedHash = targetHash();
          fetchReport();
        } else {
          throw err;
        }
      }
      renderShell();
    } catch (err) {
      renderError(err);
    }
  }

  function fetchReport() {
    var filter = reportsUtil.resolveFilter(cache.tags || [], state.filter);
    var options = {
      year: state.year,
      filter: filter,
      currency: cache.currency || accountSettings.get().currency,
    };
    if (state.month) {
      options.month = state.month;
      options.limit = state.page.limit;
      options.offset = state.page.offset;
      var data = reportsUtil.monthlyReport(cache.transactions || [], cache.tags || [], options);
      if (
        data.transactions.length === 0 &&
        data.transactionsTotal > 0 &&
        state.page.offset >= data.transactionsTotal
      ) {
        state.page.offset = pagination.clampOffset(
          data.transactionsTotal,
          state.page.limit,
          state.page.offset
        );
        options.offset = state.page.offset;
        data = reportsUtil.monthlyReport(cache.transactions || [], cache.tags || [], options);
      }
      state.monthly = data;
      return;
    }
    state.yearly = reportsUtil.yearlyReport(cache.transactions || [], cache.tags || [], options);
  }

  function navigate() {
    if (!el) return;
    var target = targetHash();
    state.appliedHash = target;
    pushHash(target);
    applyReportUpdate({ animate: true, preserveScroll: true });
  }

  function gotoPage(offset) {
    state.page.offset = Math.max(0, offset);
    applyReportUpdate({ animate: false, preserveScroll: true, scope: 'transactions' });
  }

  /**
   * Router same-view hash delegation (`016`): apply a parsed report hash in
   * place without touching the URL or remounting.
   * @param {string} hash
   */
  function update(hash) {
    if (!el) return;
    var route = parseHash(hash);
    var nextYear = route.year;
    var nextMonth = route.month;
    var nextFilter = route.filter;
    if (nextYear === null) {
      if (!cache.years) refreshStoreCache();
      nextYear = cache.years.default;
    }
    var canonical = hashFor(nextYear, nextMonth, nextFilter);
    if (route.year === null && window.location.hash !== canonical) replaceHash(canonical);
    if (canonical === state.appliedHash) return;

    var changed =
      nextYear !== state.year ||
      nextMonth !== state.month ||
      !sameFilter(nextFilter, state.filter);
    state.year = nextYear;
    state.month = nextMonth;
    state.filter = nextFilter;
    if (changed) {
      state.tagsExpanded = false;
      state.page.offset = 0;
    }
    state.appliedHash = canonical;
    applyReportUpdate({ animate: true, preserveScroll: true });
  }

  // -------------------------------------------------------------------------
  // data view models
  // -------------------------------------------------------------------------

  function currentData() {
    return state.month ? state.monthly : state.yearly;
  }

  function structureKeyFor() {
    var type = state.month ? 'monthly' : 'yearly';
    var data = currentData();
    var empty = !data || !data.totals || data.totals.transactionCount === 0;
    return type + '|' + (empty ? 'empty' : 'full');
  }

  function signClass(minor) {
    if (minor > 0) return 'text-success';
    if (minor < 0) return 'text-danger';
    return '';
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
      netClass: signClass(totals.netMinor),
    };
  }

  /** @param {string} series @returns {string} */
  function seriesLabel(series) {
    if (series === 'income') return 'Income';
    if (series === 'net') return 'Net';
    return 'Expenses';
  }

  /** @param {string} series @returns {string} */
  function seriesWord(series) {
    if (series === 'income') return 'income';
    if (series === 'net') return 'net activity';
    return 'expenses';
  }

  /**
   * @param {string} series expense | income | net
   * @param {string} period
   * @returns {string}
   */
  function emptySeriesMessage(series, period) {
    return 'No ' + seriesWord(series) + ' in ' + period + '.';
  }

  /** @param {object} data @returns {string} */
  function reportPeriodLabel(data) {
    if (state.month) return money.formatMonthLabel(data.month) + ' ' + data.year;
    return String(data.year);
  }

  /**
   * @param {object} entry a report month or day bucket
   * @param {string} series expense | income | net
   * @returns {number}
   */
  function bucketSeriesValue(entry, series) {
    if (!entry) return 0;
    if (series === 'income') return entry.incomeMinor || 0;
    if (series === 'net') return entry.netMinor || 0;
    return entry.expenseMinor || 0;
  }

  /**
   * @param {object} data yearly report
   * @param {string} series
   * @param {number} range trailing month window
   * @returns {boolean}
   */
  function monthlyWindowHasData(data, series, range) {
    var windowed = reportWindow.trailingMonths(data.months, range);
    if (!windowed.length) return false;
    return windowed.some(function (entry) {
      return bucketSeriesValue(entry, series) !== 0;
    });
  }

  /**
   * @param {object} data yearly report
   * @param {string} series
   * @returns {boolean}
   */
  function monthlyYearHasData(data, series) {
    var months = Array.isArray(data.months) ? data.months : [];
    return months.some(function (entry) {
      return bucketSeriesValue(entry, series) !== 0;
    });
  }

  /**
   * @param {object} data monthly report
   * @param {string} series
   * @returns {boolean}
   */
  function dailyHasData(data, series) {
    var days = Array.isArray(data.days) ? data.days : [];
    if (!days.length) return false;
    return days.some(function (entry) {
      return bucketSeriesValue(entry, series) !== 0;
    });
  }

  /**
   * @param {object} legend by-tag legend view model
   * @returns {boolean}
   */
  function tagSeriesHasData(legend) {
    var slices = legend && Array.isArray(legend.slices) ? legend.slices : [];
    if (!slices.length) return false;
    var total = slices.reduce(function (sum, slice) {
      return sum + slice.value;
    }, 0);
    return total !== 0;
  }

  /**
   * @param {object} data yearly report
   * @param {string} series
   * @param {number} range
   * @returns {string}
   */
  function yearlyMonthlyEmptyMessage(data, series, range) {
    if (monthlyYearHasData(data, series)) {
      return emptySeriesMessage(series, 'the last ' + range + ' months of ' + data.year);
    }
    return emptySeriesMessage(series, String(data.year));
  }

  /** @returns {'expense'|'income'} */
  function currentTagSeries() {
    return state.tagSeries === 'income' ? 'income' : 'expense';
  }

  /** @param {string} series @returns {string} */
  function tagSeriesName(series) {
    return series === 'income' ? 'Income' : 'Expenses';
  }

  /**
   * Selected-series period total from a report `totals` object.
   * @param {object} totals
   * @param {string} series expense | income | net
   * @returns {number}
   */
  function seriesTotalValue(totals, series) {
    if (!totals) return 0;
    if (series === 'income') return totals.incomeMinor || 0;
    if (series === 'net') return totals.netMinor || 0;
    return totals.expenseMinor || 0;
  }

  /**
   * Selected-series value from a monthly `days` entry.
   * @param {object} entry
   * @param {string} series expense | income | net
   * @returns {number}
   */
  function dailyValue(entry, series) {
    if (!entry) return 0;
    if (series === 'income') return entry.incomeMinor || 0;
    if (series === 'net') return entry.netMinor || 0;
    return entry.expenseMinor || 0;
  }

  function filterView(transactionCount) {
    var years = cache.years && cache.years.years ? cache.years.years.slice() : [];
    if (state.year && years.indexOf(state.year) === -1) years.push(state.year);
    years.sort(function (a, b) {
      return b - a;
    });
    var months = [];
    for (var month = 1; month <= 12; month++) {
      months.push({
        month: month,
        label: money.formatMonthLabel(month),
        selected: state.month === month,
      });
    }
    return {
      years: years.map(function (year) {
        return { year: year, selected: year === state.year };
      }),
      tags: (cache.tags || []).map(function (tag) {
        return {
          id: tag.id,
          name: tag.name,
          color: tag.color,
          checked: state.filter.tags.indexOf(tag.id) !== -1,
        };
      }),
      untagged: state.filter.untagged,
      filterCount: state.filter.tags.length,
      transactionCount: transactionCount,
      months: months,
      selectedMonth: state.month || null,
    };
  }

  function contextLabel(data) {
    if (state.month) return money.formatMonthLabel(data.month) + ' ' + data.year;
    return 'Overview \u00b7 ' + data.year;
  }

  function monthsView(data) {
    var currency = data.currency;
    return data.months.map(function (m) {
      var empty = m.transactionCount === 0;
      return {
        month: m.month,
        label: money.formatMonthLabel(m.month),
        longLabel: money.formatMonthLabel(m.month),
        shortLabel: money.formatMonthShortLabel(m.month),
        ariaLabel: 'View ' + money.formatMonthLabel(m.month) + ' ' + data.year + ' transactions',
        transactionCount: m.transactionCount,
        expenseDisplay: money.formatMinor(m.expenseMinor, currency),
        incomeDisplay: money.formatMinor(m.incomeMinor, currency),
        netDisplay: money.formatSignedMinor(m.netMinor, currency),
        expenseClass: empty ? '' : 'text-danger',
        incomeClass: empty ? '' : 'text-success',
        netClass: empty ? '' : signClass(m.netMinor),
        empty: empty,
      };
    });
  }

  function legendRows(data) {
    return state.month ? data.byTag : data.tagTotals;
  }

  function legendModel(data) {
    return tagLegend.buildLegend(legendRows(data), data.untagged, {
      series: currentTagSeries(),
      currency: data.currency,
      expanded: state.tagsExpanded,
      filter: state.filter,
    });
  }

  function tagTotalDisplay(data) {
    var series = currentTagSeries();
    return tagLegend.formatValue(seriesTotalValue(data.totals, series), series, data.currency);
  }

  function transactionsModel(data) {
    return data.transactions.map(function (tx) {
      return {
        id: tx.id,
        occurredOn: tx.occurredOn,
        title: tx.title,
        comment: tx.comment || '',
        amountDisplay: money.formatMinor(tx.amountMinor, data.currency),
        income: tx.amountMinor > 0,
        expense: tx.amountMinor < 0,
        tags: tx.tags,
      };
    });
  }

  function pageModel(data) {
    return pagination.pageModel({
      total: data.transactionsTotal,
      limit: state.page.limit,
      offset: data.transactionsOffset,
      itemCount: data.transactions.length,
    });
  }

  function emptyMessage(data) {
    if (state.month) {
      return 'No transactions in ' + money.formatMonthLabel(data.month) + ' ' + data.year + '.';
    }
    return 'No transactions for ' + data.year + '.';
  }

  function yearlyViewModel(data) {
    var legend = legendModel(data);
    var tagSeries = currentTagSeries();
    var tagSeriesLabel = tagSeriesName(tagSeries);
    var hasMonthlySeries = monthlyWindowHasData(data, state.series, state.range);
    return {
      filter: filterView(data.totals.transactionCount),
      contextLabel: contextLabel(data),
      totals: totalsView(data.totals, data.currency),
      months: monthsView(data),
      narrowMonths: viewport.isNarrow(),
      legend: legend,
      isEmpty: data.totals.transactionCount === 0,
      hasMonthlySeries: hasMonthlySeries,
      monthlyEmptyMessage: yearlyMonthlyEmptyMessage(data, state.series, state.range),
      hasTagSeries: tagSeriesHasData(legend),
      tagEmptyMessage: emptySeriesMessage(tagSeries, String(data.year)),
      tagSeriesLabel: tagSeriesLabel,
      tagTotalDisplay: tagTotalDisplay(data),
      tagIsExpense: tagSeries === 'expense',
      tagIsIncome: tagSeries === 'income',
      year: data.year,
      isExpense: state.series === 'expense',
      isIncome: state.series === 'income',
      isNet: state.series === 'net',
      isRange3: state.range === 3,
      isRange6: state.range === 6,
      rangeLabel: 'Last ' + state.range + ' months',
      barAriaLabel: seriesLabel(state.series) + ' by month for ' + data.year,
      doughnutAriaLabel: tagSeriesLabel + ' by tag for ' + data.year,
      message: emptyMessage(data),
      linkHref: '#/import',
      linkLabel: 'Import a CSV',
    };
  }

  function monthlyViewModel(data) {
    var currency = data.currency;
    var monthLabel = money.formatMonthLabel(data.month);
    var period = monthLabel + ' ' + data.year;
    var legend = legendModel(data);
    var tagSeries = currentTagSeries();
    var tagSeriesLabel = tagSeriesName(tagSeries);
    var dailyLabel = seriesLabel(state.dailySeries);
    var hasDailySeries = dailyHasData(data, state.dailySeries);
    var page = pageModel(data);
    return {
      filter: filterView(data.totals.transactionCount),
      contextLabel: contextLabel(data),
      totals: totalsView(data.totals, currency),
      legend: legend,
      transactions: transactionsModel(data),
      transactionsTotal: data.transactionsTotal,
      pageStart: page.pageStart,
      pageEnd: page.pageEnd,
      total: page.total,
      hasPrev: page.hasPrev,
      hasNext: page.hasNext,
      year: data.year,
      monthLabel: monthLabel,
      yearlyHref: '#/reports/' + data.year + query.serialize(state.filter),
      isEmpty: data.totals.transactionCount === 0,
      hasTagSeries: tagSeriesHasData(legend),
      tagEmptyMessage: emptySeriesMessage(tagSeries, period),
      tagSeriesLabel: tagSeriesLabel,
      tagTotalDisplay: tagTotalDisplay(data),
      tagIsExpense: tagSeries === 'expense',
      tagIsIncome: tagSeries === 'income',
      hasDailySeries: hasDailySeries,
      dailyEmptyMessage: emptySeriesMessage(state.dailySeries, period),
      dailySeriesLabel: dailyLabel,
      dailyIsExpense: state.dailySeries === 'expense',
      dailyIsIncome: state.dailySeries === 'income',
      dailyIsNet: state.dailySeries === 'net',
      dailyAriaLabel: dailyLabel + ' by day for ' + period,
      doughnutAriaLabel: tagSeriesLabel + ' by tag for ' + period,
      message: emptyMessage(data),
      linkHref: '#/import',
      linkLabel: 'Import a CSV',
    };
  }

  // -------------------------------------------------------------------------
  // rendering
  // -------------------------------------------------------------------------

  function renderLoading() {
    clearMonthHover();
    if (!el) return;
    el.innerHTML = '<div class="text-center py-5"><span class="spinner-border" role="status"></span></div>';
  }

  function renderError(err) {
    clearMonthHover();
    if (!el) return;
    clearPulseTimers();
    destroyCharts();
    el.innerHTML =
      '<div class="alert alert-danger">' +
      escapeHtml(err && err.message ? err.message : 'Something went wrong') +
      '</div><button type="button" class="btn btn-outline-secondary" id="reports-retry">Retry</button>';
    var retry = el.querySelector('#reports-retry');
    if (retry) retry.addEventListener('click', load);
  }

  function renderShell() {
    clearMonthHover();
    if (!el) return;
    var data = currentData();
    if (!data) {
      renderLoading();
      return;
    }
    el.innerHTML = state.month ? monthlyTpl(monthlyViewModel(data)) : yearlyTpl(yearlyViewModel(data));
    state.viewType = state.month ? 'monthly' : 'yearly';
    state.structureKey = structureKeyFor();
    ensureMonthsLayoutSubscription();
    bindFilterControls();
    wireContent();
    renderContentCharts();
    syncAlert();
  }

  function bindFilterControls() {
    if (!el) return;
    tagFilter.bind(el, onFilterChange);
  }

  function wireContent() {
    wireLegend();
    wireMonths();
    wireSeriesToggle();
    wireRangeToggle();
    wireTagSeriesToggle();
    wireDailySeriesToggle();
    wirePagination();
    wireMonthlyActions();
  }

  function renderContentCharts() {
    if (!el) return;
    var data = currentData();
    if (!data || data.totals.transactionCount === 0) return;
    if (state.month) {
      renderDailyChart();
      renderDoughnutForCard();
    } else {
      renderBarChart();
      renderDoughnutForCard();
    }
  }

  // -------------------------------------------------------------------------
  // region updates
  // -------------------------------------------------------------------------

  /**
   * @param {HTMLElement|null} node
   */
  function pulse(node) {
    if (!node || !node.classList) return;
    var existing = pulseTimers.get(node);
    if (existing) clearTimeout(existing);
    node.classList.remove('app-value-pulse');
    // Restart the CSS animation on re-trigger.
    void node.offsetWidth;
    node.classList.add('app-value-pulse');
    var timer = setTimeout(function () {
      node.classList.remove('app-value-pulse');
      pulseTimers.delete(node);
    }, PULSE_MS);
    pulseTimers.set(node, timer);
  }

  /**
   * @param {HTMLElement} node
   */
  function applyRegionEnter(node) {
    if (!node) return;
    if (regionEnterTimer !== null) clearTimeout(regionEnterTimer);
    node.classList.remove('app-region-enter');
    void node.offsetWidth;
    node.classList.add('app-region-enter');
    regionEnterTimer = setTimeout(function () {
      node.classList.remove('app-region-enter');
      regionEnterTimer = null;
    }, REGION_ENTER_MS);
  }

  /**
   * @param {HTMLElement} select
   * @param {string} value
   */
  function setSelectValue(select, value) {
    select.value = value;
    Array.prototype.forEach.call(select.querySelectorAll('option'), function (option) {
      var selected = option.getAttribute('value') === value;
      option.selected = selected;
      if (selected) {
        if (!option.hasAttribute('selected')) option.setAttribute('selected', 'selected');
      } else if (option.hasAttribute('selected')) {
        option.removeAttribute('selected');
      }
    });
  }

  function syncFilterCard(data) {
    if (!el || !data) return;
    var contextEl = el.querySelector('#report-context');
    if (contextEl) {
      var context = contextLabel(data);
      if (contextEl.textContent !== context) contextEl.textContent = context;
    }

    var yearSelect = el.querySelector('#report-year');
    if (yearSelect) {
      var yearValue = String(state.year);
      var existing = null;
      Array.prototype.forEach.call(yearSelect.querySelectorAll('option'), function (option) {
        if (option.getAttribute('value') === yearValue) existing = option;
      });
      if (!existing) {
        existing = document.createElement('option');
        existing.setAttribute('value', yearValue);
        existing.textContent = yearValue;
        yearSelect.appendChild(existing);
      }
      setSelectValue(yearSelect, yearValue);
    }

    var monthSelect = el.querySelector('#report-month');
    if (monthSelect) {
      setSelectValue(monthSelect, state.month ? String(state.month) : 'all');
    }

    Array.prototype.forEach.call(el.querySelectorAll('input[data-tag-id]'), function (input) {
      var tagId = input.getAttribute('data-tag-id');
      var checked = state.filter.tags.indexOf(tagId) !== -1;
      if (input.checked !== checked) input.checked = checked;
    });
    var untagged = el.querySelector('#filter-untagged');
    if (untagged) {
      var wantUntagged = Boolean(state.filter.untagged);
      if (untagged.checked !== wantUntagged) untagged.checked = wantUntagged;
    }

    var tagsButton = el.querySelector('#filter-tags-toggle');
    if (tagsButton) {
      var label =
        'Tags' + (state.filter.tags.length ? ' (' + state.filter.tags.length + ')' : '');
      if (tagsButton.textContent.trim() !== label) tagsButton.textContent = label;
    }

    var countPill = el.querySelector('.app-count-pill');
    if (countPill) {
      var countText = data.totals.transactionCount + ' transaction(s)';
      if (countPill.textContent.trim() !== countText) countPill.textContent = countText;
    }
  }

  function syncAlert() {
    if (!el) return;
    var alertEl = el.querySelector('#reports-alert');
    if (!alertEl) return;
    var html = '';
    if (state.error) {
      html = '<div class="alert alert-danger">' + escapeHtml(state.error) + '</div>';
    } else if (state.pendingAlert) {
      html = '<div class="alert alert-warning">' + escapeHtml(state.pendingAlert) + '</div>';
    }
    if (alertEl.innerHTML !== html) alertEl.innerHTML = html;
    if (state.pendingAlert) state.pendingAlert = null;
  }

  function syncTotals(data) {
    if (!el || !data) return;
    var currency = data.currency;
    var totals = data.totals;
    var values = {
      expense: money.formatMinor(totals.expenseMinor, currency),
      income: money.formatMinor(totals.incomeMinor, currency),
      net: money.formatSignedMinor(totals.netMinor, currency),
    };
    Object.keys(values).forEach(function (key) {
      var node = el.querySelector('.stat-card[data-stat="' + key + '"] .display-6');
      if (!node) return;
      if (node.textContent !== values[key]) {
        node.textContent = values[key];
        pulse(node);
      }
    });
    var netNode = el.querySelector('.stat-card[data-stat="net"] .display-6');
    if (netNode) {
      var netClass = signClass(totals.netMinor);
      netNode.classList.toggle('text-success', netClass === 'text-success');
      netNode.classList.toggle('text-danger', netClass === 'text-danger');
    }
  }

  function syncEmptyState(data) {
    if (!el || !data) return;
    var messageEl = el.querySelector('.app-empty-state p');
    if (!messageEl) return;
    var message = emptyMessage(data);
    if (messageEl.textContent !== message) messageEl.textContent = message;
  }

  function syncTagTotal(data) {
    if (!el || !data) return;
    var totalEl = el.querySelector('#tag-total');
    if (!totalEl) return;
    var series = state.tagSeries;
    var label = 'Total ' + tagSeriesName(series);
    var display = tagTotalDisplay(data);
    var labelEl = totalEl.querySelector('.app-tag-total-label');
    if (labelEl && labelEl.textContent !== label) labelEl.textContent = label;
    var valueEl = totalEl.querySelector('.app-tag-total-value');
    if (valueEl && valueEl.textContent !== display) {
      valueEl.textContent = display;
      pulse(valueEl);
    }
  }

  function captureLegendFocus(legendEl) {
    var active = document.activeElement;
    if (!active || !legendEl || !legendEl.contains(active)) return null;
    var tagId = active.getAttribute('data-filter-tag');
    if (tagId !== null) return { selector: '[data-filter-tag="' + tagId + '"]' };
    if (active.getAttribute('data-filter-untagged') !== null) {
      return { selector: '[data-filter-untagged]' };
    }
    if (active.getAttribute('data-action') === 'toggle-tags') {
      return { selector: '[data-action="toggle-tags"]' };
    }
    return null;
  }

  function restoreLegendFocus(legendEl, focus) {
    if (!focus || !legendEl) return;
    var target = legendEl.querySelector(focus.selector);
    if (target && typeof target.focus === 'function') {
      try {
        target.focus();
      } catch (err) {
        /* best effort */
      }
    }
  }

  function rebuildLegend(legend) {
    if (!el) return;
    var old = el.querySelector('#tag-legend');
    if (!old) return;
    var focus = captureLegendFocus(old);
    var holder = document.createElement('div');
    holder.innerHTML = tagLegendTpl({ legend: legend });
    var next = holder.firstElementChild;
    if (!next) return;
    old.parentNode.replaceChild(next, old);
    pulse(next);
    wireLegend();
    restoreLegendFocus(next, focus);
  }

  function rebuildLegendFromData() {
    var data = currentData();
    if (!data) return;
    rebuildLegend(legendModel(data));
  }

  function setActiveButtons(selector, attribute, value) {
    if (!el) return;
    Array.prototype.forEach.call(el.querySelectorAll(selector), function (button) {
      var active = button.getAttribute(attribute) === value;
      if (button.classList.contains('active') !== active) button.classList.toggle('active', active);
    });
  }

  function updateBarCard() {
    if (!el || !state.yearly) return;
    setActiveButtons('#series-toggle [data-series]', 'data-series', state.series);
    var rangeLabel = 'Last ' + state.range + ' months';
    var toggle = el.querySelector('#range-toggle');
    if (toggle && toggle.textContent.trim() !== rangeLabel) toggle.textContent = rangeLabel;
    Array.prototype.forEach.call(el.querySelectorAll('#range-menu [data-range]'), function (item) {
      var active = Number(item.getAttribute('data-range')) === state.range;
      if (item.classList.contains('active') !== active) item.classList.toggle('active', active);
    });
    renderBarChart();
  }

  function updateDailyCard() {
    if (!el || !state.monthly) return;
    setActiveButtons(
      '#daily-series-toggle [data-daily-series]',
      'data-daily-series',
      state.dailySeries
    );
    renderDailyChart();
  }

  function monthsTableTemplate(months) {
    var tpl = viewport.isNarrow() ? monthRowsTpl : monthTableTpl;
    return tpl({ months: months });
  }

  function reapplyMonthsLayout() {
    if (!el || state.month) return;
    var card = el.querySelector('#months-card');
    if (!card) return;
    if (!state.yearly || !state.yearly.totals || state.yearly.totals.transactionCount === 0) return;
    var host = el.querySelector('#months-table-host');
    if (!host) return;
    var wantRows = viewport.isNarrow();
    var current = host.querySelector('table');
    if (
      current &&
      (wantRows
        ? current.classList.contains('app-month-rows-table')
        : current.classList.contains('app-month-table'))
    ) {
      return;
    }
    clearMonthHover();
    host.innerHTML = monthsTableTemplate(monthsView(state.yearly));
    wireMonths();
  }

  function updateMonthsCard(data) {
    if (!el || !data) return;
    var card = el.querySelector('#months-card');
    if (!card) return;
    var host = card.querySelector('#months-table-host') || card;
    var existing = host.querySelector('.table-responsive');
    var holder = document.createElement('div');
    holder.innerHTML = monthsTableTemplate(monthsView(data)).trim();
    var next = holder.firstElementChild;
    if (!next) return;
    if (existing && existing.innerHTML === next.innerHTML) return;
    clearMonthHover();
    if (existing) existing.parentNode.replaceChild(next, existing);
    else host.appendChild(next);
    pulse(next);
    wireMonths();
  }

  function renderTransactionsBody(data) {
    if (!el || !data) return;
    var body = el.querySelector('#monthly-transactions-body');
    if (!body) return;
    var html = transactionsTableTpl({ transactions: transactionsModel(data) });
    if (data.transactionsTotal) html += paginationTpl(pageModel(data));
    body.innerHTML = html;
    wirePagination();
    wireMonthlyActions();
  }

  function updateInPlace(data) {
    if (!data) return;
    if (state.month) {
      syncTotals(data);
      if (data.totals.transactionCount === 0) {
        syncEmptyState(data);
        return;
      }
      updateByTagCardInPlace();
      updateDailyCard();
      renderTransactionsBody(data);
      return;
    }
    syncTotals(data);
    if (data.totals.transactionCount === 0) {
      syncEmptyState(data);
      return;
    }
    updateBarCard();
    updateByTagCardInPlace();
    updateMonthsCard(data);
  }

  function updateByTagCardInPlace() {
    if (!el) return;
    var data = currentData();
    if (!data) return;
    setActiveButtons('#tag-series-toggle [data-tag-series]', 'data-tag-series', state.tagSeries);
    var card = el.querySelector(state.month ? '#monthly-by-tag-card' : '#by-tag-card');
    if (!card) return;
    var legend = legendModel(data);
    if (!tagSeriesHasData(legend)) {
      setByTagEmpty(card, emptySeriesMessage(currentTagSeries(), reportPeriodLabel(data)));
      return;
    }
    var hadRow = Boolean(card.querySelector('.row'));
    ensureByTagRow(card, data);
    if (hadRow) {
      rebuildLegend(legend);
      syncTagTotal(data);
    }
    renderDoughnutForCard();
  }

  function structuralReplace(data, newKey, opts) {
    var scrollBefore = scrollContainer.getTop();
    clearPulseTimers();
    destroyCharts();
    var oldContent = el.querySelector('#reports-content');
    var holder = document.createElement('div');
    holder.innerHTML = state.month
      ? monthlyTpl(monthlyViewModel(data))
      : yearlyTpl(yearlyViewModel(data));
    var newContent = holder.querySelector('#reports-content');
    if (!newContent || !oldContent || !oldContent.parentNode) return;
    oldContent.parentNode.replaceChild(newContent, oldContent);
    state.viewType = state.month ? 'monthly' : 'yearly';
    state.structureKey = newKey;
    ensureMonthsLayoutSubscription();
    wireContent();
    renderContentCharts();
    applyRegionEnter(newContent);
    if (opts && opts.preserveScroll !== false) {
      var scrollAfter = scrollContainer.getTop();
      if (scrollAfter !== scrollBefore) {
        scrollContainer.setTop(scrollBefore);
      }
    }
  }

  function handleReportError(err, opts) {
    if (err && err.code === 'UNKNOWN_TAG' && !(opts && opts.retried)) {
      state.filter = { tags: [], untagged: false };
      state.tagsExpanded = false;
      state.page.offset = 0;
      state.pendingAlert = UNKNOWN_TAG_MESSAGE;
      replaceHash(targetHash());
      state.appliedHash = targetHash();
      var retryOpts = {};
      Object.keys(opts || {}).forEach(function (key) {
        retryOpts[key] = opts[key];
      });
      retryOpts.retried = true;
      applyReportUpdate(retryOpts);
      return;
    }
    renderError(err);
  }

  function applyReportUpdate(options) {
    if (!el) return;
    var opts = options || {};
    if (opts.scope === 'transactions') {
      try {
        fetchReport();
      } catch (err) {
        handleReportError(err, opts);
        return;
      }
      renderTransactionsBody(state.monthly);
      return;
    }

    try {
      fetchReport();
    } catch (err) {
      handleReportError(err, opts);
      return;
    }

    var data = currentData();
    var newKey = structureKeyFor();
    if (!state.structureKey || state.structureKey !== newKey) {
      structuralReplace(data, newKey, opts);
    } else {
      state.viewType = state.month ? 'monthly' : 'yearly';
      updateInPlace(data);
    }

    syncFilterCard(data);
    if (!opts.keepError) state.error = null;
    syncAlert();
  }

  // -------------------------------------------------------------------------
  // charts
  // -------------------------------------------------------------------------

  function trackCanvas(canvas) {
    if (canvas && activeCanvases.indexOf(canvas) === -1) activeCanvases.push(canvas);
  }

  function untrackCanvas(canvas) {
    var index = activeCanvases.indexOf(canvas);
    if (index !== -1) activeCanvases.splice(index, 1);
  }

  function destroyCharts() {
    activeCanvases.forEach(function (canvas) {
      chart.destroy(canvas);
    });
    activeCanvases = [];
  }

  /**
   * Render or update the centered empty state inside a `.report-chart`
   * wrapper, removing any chart canvas and the wrapper's img role/label.
   * @param {HTMLElement} wrapper
   * @param {string} id
   * @param {string} message
   */
  function setChartEmpty(wrapper, id, message) {
    wrapper.removeAttribute('role');
    wrapper.removeAttribute('aria-label');
    var empty = wrapper.querySelector('.report-empty');
    if (empty && wrapper.children.length === 1) {
      var existing = empty.querySelector('p.report-empty-message');
      if (!existing || existing.id !== id) {
        empty.innerHTML = '<p class="report-empty-message" id="' + id + '"></p>';
        existing = empty.querySelector('p.report-empty-message');
      }
      if (existing.textContent !== message) existing.textContent = message;
      return;
    }
    wrapper.innerHTML =
      '<div class="report-empty" role="status">' +
      '<p class="report-empty-message" id="' +
      id +
      '">' +
      escapeHtml(message) +
      '</p>' +
      '</div>';
  }

  /**
   * Restore a chart canvas inside a `.report-chart` wrapper and drop any empty
   * state markup.
   * @param {HTMLElement} wrapper
   * @param {string} canvasId
   * @returns {HTMLCanvasElement|null}
   */
  function ensureChartCanvas(wrapper, canvasId) {
    var canvas = wrapper.querySelector('#' + canvasId);
    if (!canvas) {
      wrapper.innerHTML = '<canvas id="' + canvasId + '"></canvas>';
      canvas = wrapper.querySelector('#' + canvasId);
    } else {
      var empty = wrapper.querySelector('.report-empty');
      if (empty && empty.parentNode) empty.parentNode.removeChild(empty);
    }
    return canvas;
  }

  function renderBarChart() {
    if (!el || !state.yearly) return;
    var card = el.querySelector('#monthly-spending-card');
    if (!card) return;
    var wrapper = card.querySelector('.report-chart');
    if (!wrapper) return;
    var data = state.yearly;
    var series = state.series;
    var label = seriesLabel(series);

    if (!monthlyWindowHasData(data, series, state.range)) {
      var stale = wrapper.querySelector('#monthly-bar');
      if (stale) {
        chart.destroy(stale);
        untrackCanvas(stale);
      }
      setChartEmpty(
        wrapper,
        'monthly-series-empty',
        yearlyMonthlyEmptyMessage(data, series, state.range)
      );
      return;
    }

    var windowed = reportWindow.trailingMonths(data.months, state.range);
    var values = windowed.map(function (m) {
      return series === 'expense' ? m.expenseMinor : series === 'income' ? m.incomeMinor : m.netMinor;
    });
    var canvas = ensureChartCanvas(wrapper, 'monthly-bar');
    if (!canvas) return;
    wrapper.setAttribute('role', 'img');
    wrapper.setAttribute('aria-label', label + ' by month for ' + data.year);

    chart.bar(canvas, {
      labels: windowed.map(function (m) {
        return money.formatMonthLabel(m.month);
      }),
      values: values,
      currency: data.currency,
      color: chart.getPalette()[series],
      label: label,
      beginAtZero: series !== 'net',
    });
    trackCanvas(canvas);
  }

  function renderDailyChart() {
    if (!el || !state.monthly) return;
    var card = el.querySelector('#monthly-daily-card');
    if (!card) return;
    var data = state.monthly;
    var series = state.dailySeries;
    var label = seriesLabel(series);
    var monthLabel = money.formatMonthLabel(data.month);
    var period = monthLabel + ' ' + data.year;
    var days = Array.isArray(data.days) ? data.days : [];
    var area = card.querySelector('.report-chart');
    if (!area) return;

    if (!dailyHasData(data, series)) {
      var stale = area.querySelector('#daily-line');
      if (stale) {
        chart.destroy(stale);
        untrackCanvas(stale);
      }
      setChartEmpty(area, 'daily-series-empty', emptySeriesMessage(series, period));
      return;
    }

    var values = days.map(function (entry) {
      return dailyValue(entry, series);
    });
    var existing = ensureChartCanvas(area, 'daily-line');
    if (!existing) return;
    area.setAttribute('role', 'img');
    area.setAttribute('aria-label', label + ' by day for ' + period);
    chart.line(existing, {
      labels: days.map(function (entry) {
        return entry.day;
      }),
      values: values,
      currency: data.currency,
      color: chart.getPalette()[series],
      label: label,
      signed: series === 'net',
      beginAtZero: series !== 'net',
      tooltipTitle: function (context) {
        return monthLabel + ' ' + context.label;
      },
    });
    trackCanvas(existing);
  }

  /**
   * Markup for the non-empty By tag card body.
   * @param {object} data
   * @returns {string}
   */
  function byTagRowMarkup(data) {
    var series = currentTagSeries();
    var label = tagSeriesName(series);
    var contextText = reportPeriodLabel(data);
    var holder = document.createElement('div');
    holder.innerHTML = tagLegendTpl({ legend: legendModel(data) });
    return (
      '<div class="row g-3 align-items-center">' +
      '<div class="col-12 col-sm-5">' +
      '<div class="report-chart report-chart--doughnut" role="img" aria-label="' +
      escapeHtml(label + ' by tag for ' + contextText) +
      '">' +
      '<canvas id="tag-doughnut"></canvas>' +
      '</div>' +
      '<div class="app-tag-total" id="tag-total">' +
      '<span class="app-tag-total-label">Total ' +
      escapeHtml(label) +
      '</span>' +
      '<span class="app-tag-total-value">' +
      escapeHtml(tagTotalDisplay(data)) +
      '</span>' +
      '</div>' +
      '</div>' +
      '<div class="col-12 col-sm-7">' +
      holder.innerHTML +
      '</div>' +
      '</div>'
    );
  }

  /**
   * Ensure the By tag card has a non-empty body (`.row` with doughnut/legend/
   * total), replacing the empty state when needed.
   * @param {HTMLElement} card
   * @param {object} data
   */
  function ensureByTagRow(card, data) {
    if (card.querySelector('.row')) return;
    var holder = document.createElement('div');
    holder.innerHTML = byTagRowMarkup(data);
    var next = holder.firstElementChild;
    if (!next) return;
    var empty = card.querySelector('.report-empty--tag');
    if (empty && empty.parentNode) {
      empty.parentNode.replaceChild(next, empty);
    } else {
      var head = card.querySelector('.app-card-head');
      if (head && head.parentNode === card) card.insertBefore(next, head.nextSibling);
      else card.appendChild(next);
    }
    wireLegend();
  }

  /**
   * Replace the By tag card body with the centered empty state, destroying any
   * doughnut and removing the legend/total/row.
   * @param {HTMLElement} card
   * @param {string} message
   */
  function setByTagEmpty(card, message) {
    var stale = card.querySelector('#tag-doughnut');
    if (stale) {
      chart.destroy(stale);
      untrackCanvas(stale);
    }
    var row = card.querySelector('.row');
    var empty = card.querySelector('.report-empty--tag');
    if (!empty) {
      var holder = document.createElement('div');
      holder.innerHTML =
        '<div class="report-empty report-empty--tag" role="status">' +
        '<p class="report-empty-message" id="tag-series-empty"></p>' +
        '</div>';
      empty = holder.firstElementChild;
      if (row && row.parentNode) {
        row.parentNode.replaceChild(empty, row);
      } else {
        var head = card.querySelector('.app-card-head');
        if (head && head.parentNode === card) card.insertBefore(empty, head.nextSibling);
        else card.appendChild(empty);
      }
    } else if (row && row.parentNode) {
      row.parentNode.removeChild(row);
    }
    var messageEl = empty.querySelector('#tag-series-empty');
    if (!messageEl) {
      empty.innerHTML = '<p class="report-empty-message" id="tag-series-empty"></p>';
      messageEl = empty.querySelector('#tag-series-empty');
    }
    if (messageEl.textContent !== message) messageEl.textContent = message;
  }

  function renderDoughnutForCard() {
    if (!el) return;
    var data = currentData();
    if (!data) return;
    var cardSelector = state.month ? '#monthly-by-tag-card' : '#by-tag-card';
    var card = el.querySelector(cardSelector);
    if (!card) return;

    var legend = legendModel(data);
    if (!tagSeriesHasData(legend)) {
      setByTagEmpty(card, emptySeriesMessage(currentTagSeries(), reportPeriodLabel(data)));
      return;
    }
    ensureByTagRow(card, data);
    var wrapper = card.querySelector('.report-chart');
    if (!wrapper) return;

    var slices = Array.isArray(legend.slices) ? legend.slices : [];
    var label = tagSeriesName(currentTagSeries());
    var contextText = reportPeriodLabel(data);
    wrapper.setAttribute('role', 'img');
    wrapper.setAttribute('aria-label', label + ' by tag for ' + contextText);
    var canvas = wrapper.querySelector('#tag-doughnut');
    if (!canvas) {
      wrapper.innerHTML = '<canvas id="tag-doughnut"></canvas>';
      canvas = wrapper.querySelector('#tag-doughnut');
    }
    chart.doughnut(canvas, {
      slices: slices,
      currency: data.currency,
      showLegend: false,
      onClick: onDoughnutClick,
    });
    trackCanvas(canvas);
  }

  // -------------------------------------------------------------------------
  // events
  // -------------------------------------------------------------------------

  function findMonthlyTransaction(id) {
    if (!state.monthly || !state.monthly.transactions) return null;
    for (var i = 0; i < state.monthly.transactions.length; i++) {
      if (state.monthly.transactions[i].id === id) return state.monthly.transactions[i];
    }
    return null;
  }

  function showReportsAlert(err) {
    state.error = err && err.message ? err.message : 'Could not delete transaction';
    syncAlert();
  }

  function wireMonthlyActions() {
    if (!el) return;
    var modalContainer = el.querySelector('#reports-modals');
    if (!modalContainer) return;
    transactionActions.bindRowActions({
      root: el,
      modalContainer: modalContainer,
      findTransaction: findMonthlyTransaction,
      tags: cache.tags || [],
      onChanged: function () {
        refreshStoreCache();
        applyReportUpdate({ animate: true, preserveScroll: true });
      },
      onError: function (err) {
        showReportsAlert(err);
      },
    });
  }

  function onFilterChange(event) {
    if (!event) return;
    if (event.type === 'year') {
      state.year = event.year;
    } else if (event.type === 'month') {
      var month = event.month;
      if (month !== null && month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) return;
      state.month = month === undefined ? null : month;
    } else if (event.type === 'toggleTag') {
      var tags = state.filter.tags.slice();
      var index = tags.indexOf(event.tagId);
      if (event.checked && index === -1) tags.push(event.tagId);
      if (!event.checked && index !== -1) tags.splice(index, 1);
      state.filter = { tags: tags, untagged: state.filter.untagged };
    } else if (event.type === 'untagged') {
      state.filter = { tags: state.filter.tags, untagged: event.checked };
    } else if (event.type === 'clear') {
      state.filter = { tags: [], untagged: false };
      state.month = null;
    } else {
      return;
    }
    state.tagsExpanded = false;
    state.page.offset = 0;
    navigate();
  }

  function applyTagFilter(tagId) {
    var current = state.filter;
    var isActive = current.tags.length === 1 && current.tags[0] === tagId && !current.untagged;
    state.filter = isActive
      ? { tags: [], untagged: false }
      : { tags: [tagId], untagged: false };
    state.tagsExpanded = false;
    state.page.offset = 0;
    navigate();
  }

  function applyUntaggedFilter() {
    var current = state.filter;
    var isActive = current.untagged && current.tags.length === 0;
    state.filter = isActive
      ? { tags: [], untagged: false }
      : { tags: [], untagged: true };
    state.tagsExpanded = false;
    state.page.offset = 0;
    navigate();
  }

  function toggleTagsExpanded() {
    state.tagsExpanded = !state.tagsExpanded;
    rebuildLegendFromData();
  }

  function onDoughnutClick(meta) {
    if (!meta) return;
    if (meta.kind === 'tag') applyTagFilter(meta.tagId);
    else if (meta.kind === 'untagged') applyUntaggedFilter();
    else if (meta.kind === 'others') toggleTagsExpanded();
  }

  function wireLegend() {
    if (!el) return;
    var legend = el.querySelector('#tag-legend');
    if (!legend) return;

    Array.prototype.forEach.call(legend.querySelectorAll('[data-filter-tag]'), function (row) {
      var tagId = row.getAttribute('data-filter-tag');
      function apply() {
        applyTagFilter(tagId);
      }
      row.addEventListener('click', apply);
      row.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          apply();
        }
      });
    });

    Array.prototype.forEach.call(legend.querySelectorAll('[data-filter-untagged]'), function (row) {
      function apply() {
        applyUntaggedFilter();
      }
      row.addEventListener('click', apply);
      row.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          apply();
        }
      });
    });

    Array.prototype.forEach.call(legend.querySelectorAll('[data-action="toggle-tags"]'), function (row) {
      function toggle(event) {
        if (event) event.preventDefault();
        toggleTagsExpanded();
      }
      row.addEventListener('click', toggle);
      row.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggle();
        }
      });
    });
  }

  function parseMonthValue(value) {
    var month = Number(value);
    if (!Number.isInteger(month) || month < 1 || month > 12) return null;
    return month;
  }

  function goToMonth(month) {
    if (month === null) return;
    state.month = month;
    state.tagsExpanded = false;
    state.page.offset = 0;
    navigate();
  }

  function monthFromClickTarget(target) {
    if (!target || typeof target.closest !== 'function') return null;
    var cell = target.closest('[data-month]');
    if (cell) return parseMonthValue(cell.getAttribute('data-month'));
    var row = target.closest('tr[data-month-row]');
    if (row) return parseMonthValue(row.getAttribute('data-month-row'));
    return null;
  }

  function clearMonthHover() {
    if (monthHover && monthHover.host) {
      var marked = monthHover.host.querySelectorAll('.app-month-hover');
      Array.prototype.forEach.call(marked, function (node) {
        node.classList.remove('app-month-hover');
      });
    }
    monthHover = null;
  }

  function applyMonthHover(host, month) {
    if (month === null) {
      clearMonthHover();
      return;
    }
    if (monthHover && monthHover.host === host && monthHover.month === month) return;
    clearMonthHover();
    var table = host.querySelector('table.app-month-table');
    if (table) {
      var cells = table.querySelectorAll(
        'th[data-month="' + month + '"], td[data-month="' + month + '"]'
      );
      if (!cells.length) return;
      Array.prototype.forEach.call(cells, function (cell) {
        cell.classList.add('app-month-hover');
      });
      monthHover = { host: host, month: month };
      return;
    }
    var rows = host.querySelector('table.app-month-rows-table');
    if (!rows) return;
    var row = rows.querySelector('tr[data-month-row="' + month + '"]');
    if (!row) return;
    row.classList.add('app-month-hover');
    Array.prototype.forEach.call(row.querySelectorAll('th, td'), function (cell) {
      cell.classList.add('app-month-hover');
    });
    monthHover = { host: host, month: month };
  }

  function isMousePointerEvent(event) {
    if (!event) return true;
    if (typeof event.pointerType === 'string' && event.pointerType !== 'mouse') return false;
    if (event.sourceCapabilities && event.sourceCapabilities.firesTouchEvents) return false;
    return true;
  }

  function wireMonths() {
    if (!el) return;
    var host = el.querySelector('#months-table-host');
    if (!host) host = el.querySelector('table.app-month-table, table.app-month-rows-table');
    if (!host) return;
    if (wiredMonthHosts) {
      if (wiredMonthHosts.has(host)) return;
      wiredMonthHosts.add(host);
    } else {
      if (host.__buujaiMonthsWired) return;
      host.__buujaiMonthsWired = true;
    }
    host.addEventListener('click', function (event) {
      var month = monthFromClickTarget(event && event.target);
      if (month !== null) goToMonth(month);
    });
    host.addEventListener('keydown', function (event) {
      var target = event && event.target;
      if (!target || typeof target.closest !== 'function') return;
      var button = target.closest('button.app-month-link[data-month]');
      if (!button) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      var month = parseMonthValue(button.getAttribute('data-month'));
      if (month !== null) goToMonth(month);
    });
    host.addEventListener('mouseover', function (event) {
      if (!isMousePointerEvent(event)) return;
      applyMonthHover(host, monthFromClickTarget(event && event.target));
    });
    host.addEventListener('mouseout', function (event) {
      if (!isMousePointerEvent(event)) return;
      var related = event && event.relatedTarget;
      if (related && host.contains(related)) return;
      clearMonthHover();
    });
    host.addEventListener('focusin', function (event) {
      applyMonthHover(host, monthFromClickTarget(event && event.target));
    });
    host.addEventListener('focusout', function (event) {
      var related = event && event.relatedTarget;
      if (related && host.contains(related)) return;
      clearMonthHover();
    });
  }

  function wireSeriesToggle() {
    if (!el) return;
    Array.prototype.forEach.call(el.querySelectorAll('#series-toggle [data-series]'), function (button) {
      button.addEventListener('click', function () {
        var series = button.getAttribute('data-series');
        if (series !== 'expense' && series !== 'income' && series !== 'net') return;
        state.series = series;
        updateBarCard();
      });
    });
  }

  function wireRangeToggle() {
    if (!el) return;
    var items = el.querySelectorAll('#range-menu [data-range]');
    if (!items.length) return;
    Array.prototype.forEach.call(items, function (button) {
      button.addEventListener('click', function () {
        var range = Number(button.getAttribute('data-range'));
        if (reportWindow.RANGES.indexOf(range) === -1) return;
        state.range = range;
        updateBarCard();
      });
    });
  }

  function wireTagSeriesToggle() {
    if (!el) return;
    Array.prototype.forEach.call(el.querySelectorAll('#tag-series-toggle [data-tag-series]'), function (button) {
      button.addEventListener('click', function () {
        var series = button.getAttribute('data-tag-series');
        if (series !== 'expense' && series !== 'income') return;
        state.tagSeries = series;
        state.tagsExpanded = false;
        updateByTagCardInPlace();
      });
    });
  }

  function wireDailySeriesToggle() {
    if (!el) return;
    Array.prototype.forEach.call(el.querySelectorAll('#daily-series-toggle [data-daily-series]'), function (button) {
      button.addEventListener('click', function () {
        var series = button.getAttribute('data-daily-series');
        if (series !== 'expense' && series !== 'income' && series !== 'net') return;
        state.dailySeries = series;
        updateDailyCard();
      });
    });
  }

  function wirePagination() {
    if (!el) return;
    var prev = el.querySelector('#page-prev');
    var next = el.querySelector('#page-next');
    if (prev) {
      prev.addEventListener('click', function () {
        gotoPage(state.page.offset - state.page.limit);
      });
    }
    if (next) {
      next.addEventListener('click', function () {
        gotoPage(state.page.offset + state.page.limit);
      });
    }
  }

  return { mount: mount, unmount: unmount, update: update };
});
