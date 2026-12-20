/**
 * Reporting views: the yearly overview (`#/reports/:year`) and the monthly
 * detail (`#/reports/:year/:month`). Filter state lives in the URL query string.
 */
define([
  '../components/encrypted-store',
  '../util/reports',
  '../util/money',
  '../util/query',
  '../util/report-window',
  '../util/tag-legend',
  '../util/pagination',
  '../components/chart',
  '../components/tag-filter',
  '../components/transaction-actions',
  'hbs!templates/reports-yearly',
  'hbs!templates/reports-monthly',
  'hbs!templates/partials/report-filters',
  'hbs!templates/partials/totals-cards',
  'hbs!templates/partials/month-table',
  'hbs!templates/partials/tag-legend',
  'hbs!templates/partials/transactions-table',
  'hbs!templates/partials/empty-state',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/partials/pagination',
], function (
  store,
  reportsUtil,
  money,
  query,
  reportWindow,
  tagLegend,
  pagination,
  chart,
  tagFilter,
  transactionActions,
  yearlyTpl,
  monthlyTpl
) {
  'use strict';

  /** @type {HTMLElement|null} */
  var el = null;
  var cache = { years: null, tags: null, transactions: null };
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
  };
  /** @type {HTMLCanvasElement[]} */
  var activeCanvases = [];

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

  function parseRoute() {
    var hash = window.location.hash || '#/';
    var path = hash.split('?')[0];
    var filter = query.parse(hash);
    var match = /^#\/reports\/(\d{4})(?:\/(\d{1,2}))?/.exec(path);
    if (match) {
      var month = match[2] ? Number(match[2]) : null;
      if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) month = null;
      return { year: Number(match[1]), month: month, filter: filter };
    }
    return { year: null, month: null, filter: filter };
  }

  function targetHash() {
    return '#/reports/' + state.year + (state.month ? '/' + pad2(state.month) : '') + query.serialize(state.filter);
  }

  function replaceHash(hash) {
    if (window.history && window.history.replaceState) window.history.replaceState(null, '', hash);
    else window.location.hash = hash;
  }

  // -------------------------------------------------------------------------
  // data loading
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
    state.page.offset = 0;
    state.error = null;

    load();
  }

  function unmount() {
    destroyCharts();
    el = null;
  }

  function load() {
    renderLoading();
    try {
      var transactions = store.getAll('transaction');
      var tags = store.getAll('tag');
      cache.years = reportsUtil.availableYears(transactions);
      cache.tags = tags;
      cache.transactions = transactions;
      if (state.year === null) {
        state.year = cache.years.default;
        replaceHash(targetHash());
      }
      fetchReport();
      render();
    } catch (err) {
      showError(err);
    }
  }

  function fetchReport() {
    cache.transactions = store.getAll('transaction');
    cache.tags = store.getAll('tag');
    cache.years = reportsUtil.availableYears(cache.transactions);
    var filter = reportsUtil.resolveFilter(cache.tags || [], state.filter);
    var options = { year: state.year, filter: filter };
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
    var target = targetHash();
    if (window.location.hash === target) {
      refetch();
      return;
    }
    window.location.hash = target; // hashchange -> router remounts this view
  }

  function refetch() {
    renderLoading();
    try {
      fetchReport();
      render();
    } catch (err) {
      renderError(err);
    }
  }

  function gotoPage(offset) {
    state.page.offset = Math.max(0, offset);
    state.monthly = null;
    renderLoading();
    try {
      fetchReport();
      render();
    } catch (err) {
      renderError(err);
    }
  }

  // -------------------------------------------------------------------------
  // rendering
  // -------------------------------------------------------------------------

  function renderLoading() {
    if (!el) return;
    el.innerHTML = '<div class="text-center py-5"><span class="spinner-border" role="status"></span></div>';
  }

  function renderError(err) {
    if (!el) return;
    destroyCharts();
    el.innerHTML =
      '<div class="alert alert-danger">' +
      escapeHtml(err && err.message ? err.message : 'Something went wrong') +
      '</div><button type="button" class="btn btn-outline-secondary" id="reports-retry">Retry</button>';
    var retry = el.querySelector('#reports-retry');
    if (retry) retry.addEventListener('click', load);
  }

  function showError(err) {
    if (err && err.code === 'UNKNOWN_TAG') {
      state.filter = { tags: [], untagged: false };
      state.tagsExpanded = false;
      state.pendingAlert = 'Some selected tags no longer exist; the filter was cleared.';
      replaceHash(targetHash());
      refetch();
      return;
    }
    renderError(err);
  }

  function render() {
    if (!el) return;
    destroyCharts();
    if (state.month) renderMonthly();
    else renderYearly();

    var alertEl = el.querySelector('#reports-alert');
    if (alertEl && state.pendingAlert) {
      alertEl.innerHTML = '<div class="alert alert-warning">' + escapeHtml(state.pendingAlert) + '</div>';
    }
    state.pendingAlert = null;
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

  /** @param {string} series @returns {string} */
  function seriesLabel(series) {
    if (series === 'income') return 'Income';
    if (series === 'net') return 'Net';
    return 'Expenses';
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
        return { id: tag.id, name: tag.name, color: tag.color, checked: state.filter.tags.indexOf(tag.id) !== -1 };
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

  function renderYearly() {
    var data = state.yearly;
    if (!data) {
      renderLoading();
      return;
    }
    var currency = data.currency;
    var months = data.months.map(function (m) {
      return {
        month: m.month,
        label: money.formatMonthLabel(m.month),
        shortLabel: money.formatMonthShortLabel(m.month),
        ariaLabel: 'View ' + money.formatMonthLabel(m.month) + ' ' + data.year + ' transactions',
        transactionCount: m.transactionCount,
        expenseDisplay: money.formatMinor(m.expenseMinor, currency),
        incomeDisplay: money.formatMinor(m.incomeMinor, currency),
        netDisplay: money.formatSignedMinor(m.netMinor, currency),
        empty: m.transactionCount === 0,
      };
    });
    var legend = tagLegend.buildLegend(data.tagTotals, data.untagged, {
      series: state.tagSeries,
      currency: currency,
      expanded: state.tagsExpanded,
      filter: state.filter,
    });
    var tagSeriesLabel = seriesLabel(state.tagSeries);
    var tagTotalDisplay = tagLegend.formatValue(
      seriesTotalValue(data.totals, state.tagSeries),
      state.tagSeries,
      currency
    );

    el.innerHTML = yearlyTpl({
      filter: filterView(data.totals.transactionCount),
      contextLabel: contextLabel(data),
      totals: totalsView(data.totals, currency),
      months: months,
      legend: legend,
      isEmpty: data.totals.transactionCount === 0,
      hasTagSeries: legend.total !== 0,
      tagSeriesLabel: tagSeriesLabel,
      tagTotalDisplay: tagTotalDisplay,
      tagIsExpense: state.tagSeries === 'expense',
      tagIsIncome: state.tagSeries === 'income',
      tagIsNet: state.tagSeries === 'net',
      year: data.year,
      isExpense: state.series === 'expense',
      isIncome: state.series === 'income',
      isNet: state.series === 'net',
      isRange3: state.range === 3,
      isRange6: state.range === 6,
      rangeLabel: 'Last ' + state.range + ' months',
      barAriaLabel: seriesLabel(state.series) + ' by month for ' + data.year,
      doughnutAriaLabel: tagSeriesLabel + ' by tag for ' + data.year,
      message: 'No transactions for ' + data.year + '.',
      linkHref: '#/import',
      linkLabel: 'Import a CSV',
    });

    wireCommon();
    wireMonths(data.year);
    wireSeriesToggle();
    wireRangeToggle();
    wireTagSeriesToggle();
    renderBarChart();
    renderDoughnut('#tag-doughnut', data.tagTotals, data.untagged, currency);
  }

  function renderMonthly() {
    var data = state.monthly;
    if (!data) {
      renderLoading();
      return;
    }
    var currency = data.currency;
    var monthLabel = money.formatMonthLabel(data.month);
    var transactions = data.transactions.map(function (tx) {
      return {
        id: tx.id,
        occurredOn: tx.occurredOn,
        title: tx.title,
        amountDisplay: money.formatMinor(tx.amountMinor, currency),
        income: tx.amountMinor > 0,
        tags: tx.tags,
      };
    });
    var legend = tagLegend.buildLegend(data.byTag, data.untagged, {
      series: state.tagSeries,
      currency: currency,
      expanded: state.tagsExpanded,
      filter: state.filter,
    });
    var tagSeriesLabel = seriesLabel(state.tagSeries);
    var tagTotalDisplay = tagLegend.formatValue(
      seriesTotalValue(data.totals, state.tagSeries),
      state.tagSeries,
      currency
    );
    var dailyLabel = seriesLabel(state.dailySeries);
    var days = Array.isArray(data.days) ? data.days : [];
    var hasDailySeries =
      days.length > 0 &&
      days.some(function (entry) {
        return dailyValue(entry, state.dailySeries) !== 0;
      });
    var page = pagination.pageModel({
      total: data.transactionsTotal,
      limit: state.page.limit,
      offset: data.transactionsOffset,
      itemCount: data.transactions.length,
    });

    el.innerHTML = monthlyTpl({
      filter: filterView(data.totals.transactionCount),
      contextLabel: contextLabel(data),
      totals: totalsView(data.totals, currency),
      legend: legend,
      transactions: transactions,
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
      hasTagSeries: legend.total !== 0,
      tagSeriesLabel: tagSeriesLabel,
      tagTotalDisplay: tagTotalDisplay,
      tagIsExpense: state.tagSeries === 'expense',
      tagIsIncome: state.tagSeries === 'income',
      tagIsNet: state.tagSeries === 'net',
      hasDailySeries: hasDailySeries,
      dailySeriesLabel: dailyLabel,
      dailyIsExpense: state.dailySeries === 'expense',
      dailyIsIncome: state.dailySeries === 'income',
      dailyIsNet: state.dailySeries === 'net',
      dailyAriaLabel: dailyLabel + ' by day for ' + monthLabel + ' ' + data.year,
      doughnutAriaLabel: tagSeriesLabel + ' by tag for ' + monthLabel + ' ' + data.year,
      message: 'No transactions in ' + monthLabel + ' ' + data.year + '.',
      linkHref: '#/import',
      linkLabel: 'Import a CSV',
    });

    wireCommon();
    wireMonths(data.year);
    wirePagination();
    wireMonthlyActions();
    wireDailySeriesToggle();
    wireTagSeriesToggle();
    renderDailyChart();
    renderDoughnut('#tag-doughnut', data.byTag, data.untagged, currency);
  }

  function findMonthlyTransaction(id) {
    if (!state.monthly || !state.monthly.transactions) return null;
    for (var i = 0; i < state.monthly.transactions.length; i++) {
      if (state.monthly.transactions[i].id === id) return state.monthly.transactions[i];
    }
    return null;
  }

  function showReportsAlert(err) {
    if (!el) return;
    var alertEl = el.querySelector('#reports-alert');
    if (!alertEl) return;
    alertEl.innerHTML =
      '<div class="alert alert-danger">' +
      escapeHtml(err && err.message ? err.message : 'Could not delete transaction') +
      '</div>';
  }

  function wireMonthlyActions() {
    var modalContainer = el.querySelector('#reports-modals');
    if (!modalContainer) return;
    transactionActions.bindRowActions({
      root: el,
      modalContainer: modalContainer,
      findTransaction: findMonthlyTransaction,
      tags: cache.tags || [],
      onChanged: function () {
        refetch();
      },
      onError: function (err) {
        showReportsAlert(err);
      },
    });
  }

  // -------------------------------------------------------------------------
  // charts
  // -------------------------------------------------------------------------

  function trackCanvas(canvas) {
    if (activeCanvases.indexOf(canvas) === -1) activeCanvases.push(canvas);
  }

  function destroyCharts() {
    activeCanvases.forEach(function (canvas) {
      chart.destroy(canvas);
    });
    activeCanvases = [];
  }

  function renderBarChart() {
    if (!el) return;
    var canvas = el.querySelector('#monthly-bar');
    if (!canvas || !state.yearly) return;
    var data = state.yearly;
    var series = state.series;
    var windowed = reportWindow.trailingMonths(data.months, state.range);
    var values = windowed.map(function (m) {
      return series === 'expense' ? m.expenseMinor : series === 'income' ? m.incomeMinor : m.netMinor;
    });
    var label = seriesLabel(series);
    var color = chart.PALETTE[series];

    chart.bar(canvas, {
      labels: windowed.map(function (m) {
        return money.formatMonthLabel(m.month);
      }),
      values: values,
      currency: data.currency,
      color: color,
      label: label,
      beginAtZero: series !== 'net',
    });
    trackCanvas(canvas);

    var wrapper = canvas.closest('[role=img]');
    if (wrapper) wrapper.setAttribute('aria-label', label + ' by month for ' + data.year);
  }

  function renderDailyChart() {
    if (!el || !state.monthly) return;
    var card = el.querySelector('#monthly-daily-card');
    if (!card) return;
    var data = state.monthly;
    var series = state.dailySeries;
    var label = seriesLabel(series);
    var monthLabel = money.formatMonthLabel(data.month);
    var days = Array.isArray(data.days) ? data.days : [];
    var values = days.map(function (entry) {
      return dailyValue(entry, series);
    });
    var hasData =
      days.length > 0 &&
      values.some(function (value) {
        return value !== 0;
      });
    var area = card.querySelector('.report-chart');
    if (!area) return;
    var existing = area.querySelector('#daily-line');
    if (existing) chart.destroy(existing);

    if (!hasData) {
      area.innerHTML = '<p id="daily-series-empty" class="text-body-secondary"></p>';
      area.querySelector('#daily-series-empty').textContent = 'No ' + label + ' by day.';
    } else {
      if (!existing) {
        area.innerHTML = '<canvas id="daily-line"></canvas>';
        existing = area.querySelector('#daily-line');
      }
      chart.line(existing, {
        labels: days.map(function (entry) {
          return entry.day;
        }),
        values: values,
        currency: data.currency,
        color: chart.PALETTE[series],
        label: label,
        signed: series === 'net',
        beginAtZero: series !== 'net',
        tooltipTitle: function (context) {
          return monthLabel + ' ' + context.label;
        },
      });
      trackCanvas(existing);
    }

    area.setAttribute('aria-label', label + ' by day for ' + monthLabel + ' ' + data.year);
  }

  function renderDoughnut(selector, rows, untagged, currency) {
    var canvas = el.querySelector(selector);
    if (!canvas) return;
    var series = state.tagSeries;
    var labels = rows.map(function (row) {
      return row.name;
    });
    var values = rows.map(function (row) {
      return tagLegend.seriesValue(row, series);
    });
    var colors = rows.map(function (row) {
      return row.color || chart.PALETTE.untagged;
    });
    var untaggedValue = tagLegend.seriesValue(untagged, series);
    if (untagged && untaggedValue !== 0) {
      labels.push('Untagged');
      values.push(untaggedValue);
      colors.push(chart.PALETTE.untagged);
    }
    var total = values.reduce(function (sum, value) {
      return sum + value;
    }, 0);
    if (!values.length || total === 0) {
      chart.destroy(canvas);
      return;
    }
    chart.doughnut(canvas, {
      labels: labels,
      values: values,
      colors: colors,
      currency: currency,
      showLegend: false,
      signed: series === 'net',
    });
    trackCanvas(canvas);
  }

  // -------------------------------------------------------------------------
  // events
  // -------------------------------------------------------------------------

  function wireCommon() {
    tagFilter.bind(el, onFilterChange);

    Array.prototype.forEach.call(el.querySelectorAll('[data-filter-tag]'), function (row) {
      var tagId = row.getAttribute('data-filter-tag');
      function apply() {
        var current = state.filter;
        var isActive = current.tags.length === 1 && current.tags[0] === tagId && !current.untagged;
        state.filter = isActive ? { tags: [], untagged: false } : { tags: [tagId], untagged: false };
        state.tagsExpanded = false;
        state.page.offset = 0;
        navigate();
      }
      row.addEventListener('click', apply);
      row.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          apply();
        }
      });
    });

    Array.prototype.forEach.call(el.querySelectorAll('[data-filter-untagged]'), function (row) {
      function apply() {
        var current = state.filter;
        var isActive = current.untagged && current.tags.length === 0;
        state.filter = isActive ? { tags: [], untagged: false } : { tags: [], untagged: true };
        state.tagsExpanded = false;
        state.page.offset = 0;
        navigate();
      }
      row.addEventListener('click', apply);
      row.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          apply();
        }
      });
    });

    Array.prototype.forEach.call(el.querySelectorAll('[data-action="toggle-tags"]'), function (row) {
      function toggle(event) {
        if (event) event.preventDefault();
        state.tagsExpanded = !state.tagsExpanded;
        render();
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

  function onFilterChange(event) {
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

  function wireMonths(year) {
    Array.prototype.forEach.call(el.querySelectorAll('.app-month-link[data-month]'), function (button) {
      function go() {
        var month = Number(button.getAttribute('data-month'));
        if (!Number.isInteger(month) || month < 1 || month > 12) return;
        window.location.hash = '#/reports/' + year + '/' + pad2(month) + query.serialize(state.filter);
      }
      button.addEventListener('click', go);
      button.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          go();
        }
      });
    });
  }

  function wireSeriesToggle() {
    Array.prototype.forEach.call(el.querySelectorAll('#series-toggle [data-series]'), function (button) {
      button.addEventListener('click', function () {
        state.series = button.getAttribute('data-series');
        Array.prototype.forEach.call(el.querySelectorAll('#series-toggle [data-series]'), function (other) {
          other.classList.toggle('active', other.getAttribute('data-series') === state.series);
        });
        renderBarChart();
      });
    });
  }

  function wireRangeToggle() {
    var toggle = el.querySelector('#range-toggle');
    if (!toggle) return;
    var items = el.querySelectorAll('#range-menu [data-range]');
    Array.prototype.forEach.call(items, function (button) {
      button.addEventListener('click', function () {
        var range = Number(button.getAttribute('data-range'));
        if (reportWindow.RANGES.indexOf(range) === -1) return;
        state.range = range;
        toggle.textContent = 'Last ' + range + ' months';
        Array.prototype.forEach.call(items, function (item) {
          item.classList.toggle('active', Number(item.getAttribute('data-range')) === state.range);
        });
        renderBarChart();
      });
    });
  }

  function wireTagSeriesToggle() {
    Array.prototype.forEach.call(el.querySelectorAll('#tag-series-toggle [data-tag-series]'), function (button) {
      button.addEventListener('click', function () {
        var series = button.getAttribute('data-tag-series');
        if (series !== 'expense' && series !== 'income' && series !== 'net') return;
        state.tagSeries = series;
        state.tagsExpanded = false;
        render();
      });
    });
  }

  function wireDailySeriesToggle() {
    Array.prototype.forEach.call(el.querySelectorAll('#daily-series-toggle [data-daily-series]'), function (button) {
      button.addEventListener('click', function () {
        var series = button.getAttribute('data-daily-series');
        if (series !== 'expense' && series !== 'income' && series !== 'net') return;
        state.dailySeries = series;
        Array.prototype.forEach.call(el.querySelectorAll('#daily-series-toggle [data-daily-series]'), function (other) {
          other.classList.toggle('active', other.getAttribute('data-daily-series') === state.dailySeries);
        });
        renderDailyChart();
      });
    });
  }

  function wirePagination() {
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

  return { mount: mount, unmount: unmount };
});
