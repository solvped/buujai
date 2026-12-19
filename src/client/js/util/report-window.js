/**
 * Trailing month window for the yearly bar chart.
 *
 * The Monthly spending card offers explicit Last 3 / Last 6 months ranges;
 * `trailingMonths` returns the last `count` entries of the 12-month year.
 */
define(function () {
  'use strict';

  var RANGES = [3, 6];
  var DEFAULT_RANGE = 6;

  /**
   * Return the trailing `count` entries of `months` (clamped to 1..length).
   * @param {Array<object>} months
   * @param {number} count
   * @returns {Array<object>}
   */
  function trailingMonths(months, count) {
    var list = Array.isArray(months) ? months : [];
    if (!list.length) return [];
    var n = Math.floor(Number(count));
    if (!Number.isFinite(n)) n = DEFAULT_RANGE;
    n = Math.min(list.length, Math.max(1, n));
    return list.slice(-n);
  }

  return {
    RANGES: RANGES,
    DEFAULT_RANGE: DEFAULT_RANGE,
    trailingMonths: trailingMonths,
  };
});
