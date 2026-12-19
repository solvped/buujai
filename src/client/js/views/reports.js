/**
 * Reporting views: the yearly overview (`#/reports/:year`) and the monthly
 * detail (`#/reports/:year/:month`). Filter state lives in the URL query string.
 */
define([
  '../api',
  '../util/money',
  '../util/query',
  '../util/report-window',
  '../util/pagination',
  '../components/chart',
  '../components/tag-filter',
  '../components/transaction-actions',
  'hbs!templates/reports-yearly',
  'hbs!templates/reports-monthly',
  'hbs!templates/partials/report-filters',
  'hbs!templates/partials/totals-cards',
  'hbs!templates/partials/month-table',
  'hbs!templates/partials/tag-breakdown-table',
  'hbs!templates/partials/transactions-table',
  'hbs!templates/partials/empty-state',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/partials/pagination',
], function (api, money, query, reportWindow, pagination, chart, tagFilter, transactionActions, yearlyTpl, monthlyTpl) {
  'use strict';

  /** @type {HTMLElement|null} */
  var el = null;
  var cache = { years: null, tags: null };
  var state = {
    year: null,
    month: null,
    filter: { tags: [], untagged: false },
    yearly: null,
    monthly: null,
    series: 'expense',
    tagsExpanded: false,
    page: { limit: 50, offset: 0 },
    busy: false,
    error: null,
    pendingAlert: null,
  };
  /** @type {HTMLCanvasElement[]} */
  var activeCanvases = [];
  /** @type {Window|null} */
  var resizeWindow = null;
  /** @type {Function|null} */
  var resizeHandler = null;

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
    state.tagsExpanded = false;
    state.page.offset = 0;
    state.error = null;

    if (resizeWindow && resizeHandler) resizeWindow.removeEventListener('resize', resizeHandler);
    resizeWindow = window;
    resizeHandler = function () {
      if (!el) return;
      renderBarChart();
    };
    resizeWindow.addEventListener('resize', resizeHandler);

    load();
  }

  function unmount() {
    destroyCharts();
    if (resizeWindow && resizeHandler) resizeWindow.removeEventListener('resize', resizeHandler);
    resizeWindow = null;
    resizeHandler = null;
    el = null;
  }

  function load() {
    renderLoading();
    Promise.all([api.reports.years(), api.tags.list({ withCounts: false })])
      .then(function (results) {
        cache.years = results[0];
        cache.tags = results[1].items;
        if (state.year === null) {
          state.year = cache.years.default;
          replaceHash(targetHash());
        }
        return fetchReport();
      })
      .then(function () {
        render();
      })
      .catch(showError);
  }

  function fetchReport() {
    var params = { year: state.year };
    if (state.filter.tags.length) params.tags = state.filter.tags.join(',');
    if (state.filter.untagged) params.untagged = 'true';
    if (state.month) {
      params.month = state.month;
      params.limit = state.page.limit;
      params.offset = state.page.offset;
      return api.reports.monthly(params).then(function (data) {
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
          params.offset = state.page.offset;
          return api.reports.monthly(params).then(function (retry) {
            state.monthly = retry;
          });
        }
        state.monthly = data;
      });
    }
    return api.reports.yearly(params).then(function (data) {
      state.yearly = data;
    });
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
    fetchReport()
      .then(function () {
        render();
      })
      .catch(renderError);
  }

  function gotoPage(offset) {
    state.page.offset = Math.max(0, offset);
    state.monthly = null;
    renderLoading();
    fetchReport()
      .then(function () {
        render();
      })
      .catch(renderError);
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

  function tagRowView(row, currency) {
    return {
      tagId: row.tagId,
      name: row.name,
      color: row.color,
      transactionCount: row.transactionCount,
      expenseDisplay: money.formatMinor(row.expenseMinor, currency),
      incomeDisplay: money.formatMinor(row.incomeMinor, currency),
      netDisplay: money.formatSignedMinor(row.netMinor, currency),
    };
  }

  function untaggedView(row, currency) {
    return {
      transactionCount: row.transactionCount,
      expenseDisplay: money.formatMinor(row.expenseMinor, currency),
      incomeDisplay: money.formatMinor(row.incomeMinor, currency),
      netDisplay: money.formatSignedMinor(row.netMinor, currency),
    };
  }

  function tagTableView(rows, untaggedRow, currency) {
    var all = rows.map(function (row) {
      return tagRowView(row, currency);
    });
    var expanded = state.tagsExpanded && all.length > 5;
    var visible = all;
    var others = {
      expenseDisplay: money.formatMinor(0, currency),
      incomeDisplay: money.formatMinor(0, currency),
      netDisplay: money.formatSignedMinor(0, currency),
      transactionCount: 0,
    };
    if (!expanded && all.length > 5) {
      visible = all.slice(0, 5);
      var sum = rows.slice(5).reduce(
        function (acc, row) {
          acc.expenseMinor += row.expenseMinor;
          acc.incomeMinor += row.incomeMinor;
          acc.netMinor += row.netMinor;
          acc.transactionCount += row.transactionCount;
          return acc;
        },
        { expenseMinor: 0, incomeMinor: 0, netMinor: 0, transactionCount: 0 }
      );
      others = {
        expenseDisplay: money.formatMinor(sum.expenseMinor, currency),
        incomeDisplay: money.formatMinor(sum.incomeMinor, currency),
        netDisplay: money.formatSignedMinor(sum.netMinor, currency),
        transactionCount: sum.transactionCount,
      };
    }
    return {
      tagTotals: visible,
      untagged: untaggedView(untaggedRow, currency),
      showOthers: !expanded && all.length > 5,
      showCollapse: expanded,
      others: others,
    };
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
    var tagExpense = data.tagTotals.reduce(function (sum, t) {
      return sum + t.expenseMinor;
    }, 0);
    var hasTagExpense = tagExpense + data.untagged.expenseMinor > 0;
    var tags = tagTableView(data.tagTotals, data.untagged, currency);

    el.innerHTML = yearlyTpl({
      filter: filterView(data.totals.transactionCount),
      contextLabel: contextLabel(data),
      totals: totalsView(data.totals, currency),
      months: months,
      tagTotals: tags.tagTotals,
      untagged: tags.untagged,
      showOthers: tags.showOthers,
      showCollapse: tags.showCollapse,
      others: tags.others,
      isEmpty: data.totals.transactionCount === 0,
      hasTagExpense: hasTagExpense,
      year: data.year,
      isExpense: state.series === 'expense',
      isIncome: state.series === 'income',
      isNet: state.series === 'net',
      barAriaLabel: 'Expenses by month for ' + data.year,
      doughnutAriaLabel: 'Expenses by tag for ' + data.year,
      message: 'No transactions for ' + data.year + '.',
      linkHref: '#/import',
      linkLabel: 'Import a CSV',
    });

    wireCommon();
    wireMonths(data.year);
    wireSeriesToggle();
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
    var tagExpense = data.byTag.reduce(function (sum, t) {
      return sum + t.expenseMinor;
    }, 0);
    var tags = tagTableView(data.byTag, data.untagged, currency);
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
      tagTotals: tags.tagTotals,
      untagged: tags.untagged,
      showOthers: tags.showOthers,
      showCollapse: tags.showCollapse,
      others: tags.others,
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
      hasTagExpense: tagExpense + data.untagged.expenseMinor > 0,
      doughnutAriaLabel: 'Expenses by tag for ' + monthLabel + ' ' + data.year,
      message: 'No transactions in ' + monthLabel + ' ' + data.year + '.',
      linkHref: '#/import',
      linkLabel: 'Import a CSV',
    });

    wireCommon();
    wireMonths(data.year);
    wirePagination();
    wireMonthlyActions();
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

  function chartWidth() {
    var card = el ? el.querySelector('#monthly-spending-card') : null;
    if (!card) return 0;
    var width = card.clientWidth;
    return typeof width === 'number' ? width : 0;
  }

  function renderBarChart() {
    if (!el) return;
    var canvas = el.querySelector('#monthly-bar');
    if (!canvas || !state.yearly) return;
    var data = state.yearly;
    var series = state.series;
    var windowed = reportWindow.trailingMonths(data.months, reportWindow.monthCount(chartWidth()));
    var values = windowed.map(function (m) {
      return series === 'expense' ? m.expenseMinor : series === 'income' ? m.incomeMinor : m.netMinor;
    });
    var label = series === 'expense' ? 'Expenses' : series === 'income' ? 'Income' : 'Net';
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

  function renderDoughnut(selector, rows, untagged, currency) {
    var canvas = el.querySelector(selector);
    if (!canvas) return;
    var labels = rows.map(function (row) {
      return row.name;
    });
    var values = rows.map(function (row) {
      return row.expenseMinor;
    });
    var colors = rows.map(function (row) {
      return row.color || chart.PALETTE.untagged;
    });
    if (untagged && untagged.expenseMinor > 0) {
      labels.push('Untagged');
      values.push(untagged.expenseMinor);
      colors.push(chart.PALETTE.untagged);
    }
    var total = values.reduce(function (sum, value) {
      return sum + value;
    }, 0);
    if (!values.length || total <= 0) return;
    chart.doughnut(canvas, { labels: labels, values: values, colors: colors, currency: currency });
    trackCanvas(canvas);
  }

  // -------------------------------------------------------------------------
  // events
  // -------------------------------------------------------------------------

  function wireCommon() {
    tagFilter.bind(el, onFilterChange);

    Array.prototype.forEach.call(el.querySelectorAll('[data-filter-tag]'), function (row) {
      var tagId = Number(row.getAttribute('data-filter-tag'));
      function apply() {
        state.filter = { tags: [tagId], untagged: false };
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
        state.filter = { tags: [], untagged: true };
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
