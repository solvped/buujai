/**
 * Money/label formatting for reports, extending `001`'s `util/format.js`.
 */
define(['./format'], function (format) {
  'use strict';

  var MONTHS = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  /**
   * @param {number} minor
   * @param {string} [currency]
   * @returns {string}
   */
  function formatMinor(minor, currency) {
    return format.formatMinor(minor, currency);
  }

  /**
   * Signed money: always shows `+` for positive amounts (the minus sign is
   * already part of the base formatter).
   * @param {number} minor
   * @param {string} [currency]
   * @returns {string}
   */
  function formatSignedMinor(minor, currency) {
    var text = format.formatMinor(minor, currency);
    return minor > 0 ? '+' + text : text;
  }

  /**
   * @param {number} month 1-12
   * @returns {string}
   */
  function formatMonthLabel(month) {
    return MONTHS[month - 1] || String(month);
  }

  return { formatMinor: formatMinor, formatSignedMinor: formatSignedMinor, formatMonthLabel: formatMonthLabel };
});
