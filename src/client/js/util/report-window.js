/**
 * Adaptive month window for the yearly bar chart.
 *
 * The chart shows the trailing N months of the selected year, where N adapts
 * to the Monthly spending card width (3–12, default 6 when width is unknown).
 */
define(function () {
  'use strict';

  var MIN_MONTHS = 3;
  var MAX_MONTHS = 12;
  var DEFAULT_MONTHS = 6;
  var PX_PER_MONTH = 56;

  /**
   * @param {number} width card width in pixels
   * @returns {number} month count in 3..12 (6 for non-positive/non-finite width)
   */
  function monthCount(width) {
    if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return DEFAULT_MONTHS;
    return Math.min(MAX_MONTHS, Math.max(MIN_MONTHS, Math.floor(width / PX_PER_MONTH)));
  }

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
    if (!Number.isFinite(n)) n = DEFAULT_MONTHS;
    n = Math.min(list.length, Math.max(1, n));
    return list.slice(-n);
  }

  return {
    MIN_MONTHS: MIN_MONTHS,
    MAX_MONTHS: MAX_MONTHS,
    DEFAULT_MONTHS: DEFAULT_MONTHS,
    PX_PER_MONTH: PX_PER_MONTH,
    monthCount: monthCount,
    trailingMonths: trailingMonths,
  };
});
