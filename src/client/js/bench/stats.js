/**
 * Sample statistics for the 013 benchmark report (pure AMD module).
 */
define(function () {
  'use strict';

  /**
   * Round a finite number to a fixed number of decimal digits.
   * @param {number} value
   * @param {number} [digits=2]
   * @returns {number}
   */
  function round(value, digits) {
    var n = Number(value);
    if (!Number.isFinite(n)) throw new TypeError('round(value): value must be a finite number');
    var d = digits === undefined ? 2 : Number(digits);
    if (!Number.isInteger(d) || d < 0 || d > 12) {
      throw new TypeError('round(value, digits): digits must be an integer in 0-12');
    }
    var factor = Math.pow(10, d);
    return Math.round(n * factor) / factor;
  }

  /**
   * Nearest-rank percentile of an ascending numeric array.
   * @param {number[]} sorted
   * @param {number} p in (0, 1]
   * @returns {number}
   */
  function nearestRank(sorted, p) {
    var index = Math.ceil(p * sorted.length) - 1;
    if (index < 0) index = 0;
    if (index >= sorted.length) index = sorted.length - 1;
    return sorted[index];
  }

  /**
   * Summarise numeric samples.
   * @param {number[]} samples
   * @returns {{n: number, min: number, median: number, p95: number, max: number, mean: number}}
   */
  function summarize(samples) {
    if (!Array.isArray(samples) || samples.length === 0) {
      throw new Error('summarize(samples): at least one sample is required');
    }
    var values = samples.map(function (value, index) {
      var n = Number(value);
      if (!Number.isFinite(n)) throw new TypeError('summarize(samples): sample ' + index + ' is not a finite number');
      return n;
    });
    var sorted = values.slice().sort(function (a, b) {
      return a - b;
    });
    var n = sorted.length;
    var median;
    if (n % 2 === 1) {
      median = sorted[(n - 1) / 2];
    } else {
      median = (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    }
    var sum = 0;
    for (var i = 0; i < n; i++) sum += sorted[i];
    return {
      n: n,
      min: sorted[0],
      median: median,
      p95: nearestRank(sorted, 0.95),
      max: sorted[n - 1],
      mean: sum / n,
    };
  }

  /**
   * Format a millisecond value as a stable string.
   * @param {number} value
   * @param {number} [digits=2]
   * @returns {string}
   */
  function formatMs(value, digits) {
    var d = digits === undefined ? 2 : digits;
    return round(value, d).toFixed(d) + ' ms';
  }

  return {
    summarize: summarize,
    round: round,
    formatMs: formatMs,
  };
});
