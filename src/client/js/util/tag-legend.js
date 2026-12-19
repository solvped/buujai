/**
 * Pure view-model helpers for the compact clickable By tag legend.
 */
define(['./money'], function (money) {
  'use strict';

  var TOP_N = 5;

  function isSeries(series) {
    return series === 'expense' || series === 'income' || series === 'net';
  }

  /**
   * @param {object} row a tag total or untagged bucket
   * @param {string} series expense | income | net
   * @returns {number}
   */
  function seriesValue(row, series) {
    if (!row) return 0;
    if (series === 'income') return row.incomeMinor || 0;
    if (series === 'net') return row.netMinor || 0;
    return row.expenseMinor || 0;
  }

  /**
   * @param {number} minor
   * @param {string} series expense | income | net
   * @param {string} currency
   * @returns {string}
   */
  function formatValue(minor, series, currency) {
    return series === 'net' ? money.formatSignedMinor(minor, currency) : money.formatMinor(minor, currency);
  }

  /**
   * Sort tag rows by the selected series descending, then name ascending
   * (case-insensitive).
   * @param {Array<object>} rows
   * @param {string} series
   * @returns {Array<object>}
   */
  function sortRows(rows, series) {
    var key = isSeries(series) ? series : 'expense';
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
   * Build the compact legend view model: top 5 tags, Others aggregate for the
   * hidden rows, expand/collapse state, untagged bucket and selected-series total.
   * @param {Array<object>} rows tag totals
   * @param {object|null} untagged untagged bucket
   * @param {{series?: string, currency?: string, expanded?: boolean,
   *   filter?: {tags?: number[], untagged?: boolean}}} [opts]
   * @returns {{tags: Array<object>, showOthers: boolean, showCollapse: boolean,
   *   others: {valueDisplay: string},
   *   untagged: {transactionCount: number, valueDisplay: string, active: boolean},
   *   total: number}}
   */
  function buildLegend(rows, untagged, opts) {
    var options = opts || {};
    var series = isSeries(options.series) ? options.series : 'expense';
    var currency = options.currency;
    var filter = options.filter || { tags: [], untagged: false };
    var activeTags = Array.isArray(filter.tags) ? filter.tags : [];
    var activeUntagged = Boolean(filter.untagged) && activeTags.length === 0;
    var sorted = sortRows(rows, series);
    var canExpand = sorted.length > TOP_N;
    var expanded = Boolean(options.expanded) && canExpand;
    var visible = expanded ? sorted : sorted.slice(0, TOP_N);
    var hidden = expanded ? [] : sorted.slice(TOP_N);

    var hiddenSum = hidden.reduce(function (sum, row) {
      return sum + seriesValue(row, series);
    }, 0);
    var total = sorted.reduce(function (sum, row) {
      return sum + seriesValue(row, series);
    }, seriesValue(untagged, series));

    return {
      tags: visible.map(function (row) {
        return {
          tagId: row.tagId,
          name: row.name,
          color: row.color,
          valueDisplay: formatValue(seriesValue(row, series), series, currency),
          active: activeTags.length === 1 && activeTags[0] === row.tagId && !filter.untagged,
        };
      }),
      showOthers: !expanded && canExpand,
      showCollapse: expanded,
      others: { valueDisplay: formatValue(hiddenSum, series, currency) },
      untagged: {
        transactionCount: untagged ? untagged.transactionCount : 0,
        valueDisplay: formatValue(seriesValue(untagged, series), series, currency),
        active: activeUntagged,
      },
      total: total,
    };
  }

  return {
    TOP_N: TOP_N,
    seriesValue: seriesValue,
    formatValue: formatValue,
    sortRows: sortRows,
    buildLegend: buildLegend,
  };
});
