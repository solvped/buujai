/**
 * Pure view-model helpers for the compact clickable By tag legend (018).
 *
 * Only Expenses / Income series are supported; zero-value rows are hidden
 * except rows that belong to the active tag filter. Collapsed shows the top 4
 * tags + Others + Untagged; expanded shows at most the top 6 tags; the
 * doughnut slices always use the collapsed grouping.
 */
define(['./money'], function (money) {
  'use strict';

  var TOP_N = 4;
  var MAX_EXPANDED_TAGS = 6;
  var OTHER_COLOR = '#d1d5db';
  var UNTAGGED_COLOR = '#9aa1ac';

  /**
   * Resolve a tag row's exact stored colour with a fallback for legacy rows.
   * @param {object} row
   * @returns {string}
   */
  function tagColor(row) {
    return (row && row.color) || UNTAGGED_COLOR;
  }

  /** @param {unknown} series @returns {'expense'|'income'} */
  function normalizeSeries(series) {
    return series === 'income' ? 'income' : 'expense';
  }

  /**
   * @param {object} row a tag total or untagged bucket
   * @param {string} series expense | income
   * @returns {number}
   */
  function seriesValue(row, series) {
    if (!row) return 0;
    if (normalizeSeries(series) === 'income') return row.incomeMinor || 0;
    return row.expenseMinor || 0;
  }

  /**
   * @param {number} minor
   * @param {string} series expense | income
   * @param {string} currency
   * @returns {string}
   */
  function formatValue(minor, series, currency) {
    return money.formatMinor(minor, currency);
  }

  /**
   * Sort tag rows by the selected series descending, then name ascending
   * (case-insensitive).
   * @param {Array<object>} rows
   * @param {string} series
   * @returns {Array<object>}
   */
  function sortRows(rows, series) {
    var key = normalizeSeries(series);
    return (Array.isArray(rows) ? rows.slice() : []).sort(function (a, b) {
      var diff = seriesValue(b, key) - seriesValue(a, key);
      if (diff !== 0) return diff;
      var an = String(a.name == null ? '' : a.name).toLowerCase();
      var bn = String(b.name == null ? '' : b.name).toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      return 0;
    });
  }

  /**
   * Build the compact legend view model and doughnut slices.
   * @param {Array<object>} rows tag totals
   * @param {object|null} untagged untagged bucket
   * @param {{series?: string, currency?: string, expanded?: boolean,
   *   filter?: {tags?: any[], untagged?: boolean}}} [opts]
   * @returns {{tags: Array<object>, showOthers: boolean, showCollapse: boolean,
   *   others: {valueDisplay: string},
   *   untagged: {show: boolean, transactionCount: number, valueDisplay: string, active: boolean},
   *   total: number, slices: Array<{label: string, value: number, color: string,
   *   role?: string, meta: object}>}}
   */
  function buildLegend(rows, untagged, opts) {
    var options = opts || {};
    var series = normalizeSeries(options.series);
    var currency = options.currency;
    var filter = options.filter || { tags: [], untagged: false };
    var activeTags = Array.isArray(filter.tags) ? filter.tags.slice() : [];
    var activeUntagged = Boolean(filter.untagged) && activeTags.length === 0;
    var allRows = Array.isArray(rows) ? rows.slice() : [];
    var qualifying = allRows.filter(function (row) {
      return seriesValue(row, series) !== 0 || activeTags.indexOf(row.tagId) !== -1;
    });
    var sorted = sortRows(qualifying, series);
    var canExpand = sorted.length > TOP_N;
    var expanded = Boolean(options.expanded) && canExpand;

    function pickVisible(limit) {
      var visible = sorted.slice(0, limit);
      activeTags.forEach(function (tagId) {
        var present = visible.some(function (row) { return row.tagId === tagId; });
        if (present) return;
        var matchRow = null;
        for (var i = 0; i < sorted.length; i++) {
          if (sorted[i].tagId === tagId) {
            matchRow = sorted[i];
            break;
          }
        }
        if (!matchRow) return;
        if (visible.length < limit) {
          visible.push(matchRow);
          return;
        }
        var replaceIndex = -1;
        for (var j = visible.length - 1; j >= 0; j--) {
          if (activeTags.indexOf(visible[j].tagId) === -1) {
            replaceIndex = j;
            break;
          }
        }
        if (replaceIndex === -1) replaceIndex = visible.length - 1;
        visible[replaceIndex] = matchRow;
      });
      return visible;
    }

    var collapsedVisible = pickVisible(TOP_N);
    var visible = expanded ? pickVisible(MAX_EXPANDED_TAGS) : collapsedVisible;
    var collapsedIds = {};
    collapsedVisible.forEach(function (row) { collapsedIds[row.tagId] = true; });
    var hidden = sorted.filter(function (row) { return !collapsedIds[row.tagId]; });
    var hiddenSum = hidden.reduce(function (sum, row) {
      return sum + seriesValue(row, series);
    }, 0);
    var untaggedValue = seriesValue(untagged, series);
    var total = qualifying.reduce(function (sum, row) {
      return sum + seriesValue(row, series);
    }, untaggedValue);
    var untaggedShow = untaggedValue !== 0 || activeUntagged;

    var slices = [];
    collapsedVisible.forEach(function (row) {
      var value = seriesValue(row, series);
      if (value === 0) return;
      slices.push({
        label: row.name,
        value: value,
        color: tagColor(row),
        meta: { kind: 'tag', tagId: row.tagId },
      });
    });
    if (hidden.length > 0 && hiddenSum !== 0) {
      slices.push({
        label: 'Others',
        value: hiddenSum,
        color: OTHER_COLOR,
        role: 'other',
        meta: { kind: 'others' },
      });
    }
    if (untaggedValue !== 0) {
      slices.push({
        label: 'Untagged',
        value: untaggedValue,
        color: UNTAGGED_COLOR,
        role: 'untagged',
        meta: { kind: 'untagged' },
      });
    }

    return {
      tags: visible.map(function (row) {
        return {
          tagId: row.tagId,
          name: row.name,
          color: tagColor(row),
          valueDisplay: formatValue(seriesValue(row, series), series, currency),
          active: activeTags.length === 1 && activeTags[0] === row.tagId && !filter.untagged,
        };
      }),
      showOthers: !expanded && canExpand,
      showCollapse: expanded,
      others: { valueDisplay: formatValue(hiddenSum, series, currency) },
      untagged: {
        show: untaggedShow,
        transactionCount: untagged ? untagged.transactionCount : 0,
        valueDisplay: formatValue(untaggedValue, series, currency),
        active: activeUntagged,
      },
      total: total,
      slices: slices,
    };
  }

  return {
    TOP_N: TOP_N,
    MAX_EXPANDED_TAGS: MAX_EXPANDED_TAGS,
    seriesValue: seriesValue,
    formatValue: formatValue,
    sortRows: sortRows,
    buildLegend: buildLegend,
  };
});
