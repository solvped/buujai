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

  var SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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

  /**
   * @param {number} month 1-12
   * @returns {string} e.g. `3` → `"Mar"`
   */
  function formatMonthShortLabel(month) {
    return SHORT_MONTHS[month - 1] || String(month);
  }

  /**
   * Parse a plain dot-decimal amount string (no thousands separators) into
   * exact integer minor units, without floating point.
   * @param {unknown} text
   * @returns {{minor: number} | {error: string}}
   */
  function parseAmountInput(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) {
      return { error: 'Enter an amount like -42.10' };
    }
    var negative = raw.charAt(0) === '-';
    var unsigned = negative ? raw.slice(1) : raw;
    var parts = unsigned.split('.');
    var intPart = parts[0];
    var fracPart = parts[1] || '';
    var minor = parseInt(intPart, 10) * 100 + parseInt(fracPart.padEnd(2, '0') || '0', 10);
    if (!Number.isSafeInteger(minor)) return { error: 'Enter an amount like -42.10' };
    return { minor: negative && minor !== 0 ? -minor : minor };
  }

  /**
   * Format integer minor units as a plain dot-decimal input string.
   * @param {number} minor
   * @returns {string} e.g. `-4210` → `"-42.10"`
   */
  function minorToInput(minor) {
    var value = Number.isFinite(minor) ? Math.trunc(minor) : 0;
    var negative = value < 0;
    var abs = Math.abs(value);
    var intPart = Math.floor(abs / 100);
    var fracPart = abs % 100;
    return (negative ? '-' : '') + String(intPart) + '.' + String(fracPart).padStart(2, '0');
  }

  return {
    formatMinor: formatMinor,
    formatSignedMinor: formatSignedMinor,
    formatMonthLabel: formatMonthLabel,
    formatMonthShortLabel: formatMonthShortLabel,
    parseAmountInput: parseAmountInput,
    minorToInput: minorToInput,
  };
});
