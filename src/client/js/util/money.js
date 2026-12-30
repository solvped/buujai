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
   * exact integer minor units, without floating point. Uses the currency's
   * minor-unit exponent (JPY has 0 decimals, default CAD has 2).
   * @param {unknown} text
   * @param {string} [currency]
   * @returns {{minor: number} | {error: string}}
   */
  function parseAmountInput(text, currency) {
    var meta = format.getCurrency(currency);
    var decimals = meta.decimals;
    var raw = String(text == null ? '' : text).trim();
    var errorText =
      decimals === 0 ? 'Enter a whole yen amount like -42' : 'Enter an amount like -42.10';
    var pattern = decimals > 0 ? new RegExp('^-?\\d+(\\.\\d{1,' + decimals + '})?$') : /^-?\d+$/;
    if (!pattern.test(raw)) {
      return { error: errorText };
    }
    var negative = raw.charAt(0) === '-';
    var unsigned = negative ? raw.slice(1) : raw;
    var parts = unsigned.split('.');
    var intPart = parts[0];
    var fracPart = parts[1] || '';
    var scale = decimals > 0 ? Math.pow(10, decimals) : 1;
    var minor =
      Number.parseInt(intPart, 10) * scale +
      (decimals > 0 ? Number.parseInt(fracPart.padEnd(decimals, '0') || '0', 10) : 0);
    if (!Number.isSafeInteger(minor)) return { error: errorText };
    return { minor: negative && minor !== 0 ? -minor : minor };
  }

  /**
   * Format integer minor units as a plain dot-decimal input string.
   * @param {number} minor
   * @param {string} [currency]
   * @returns {string} e.g. `-4210, 'CAD'` → `"-42.10"`, `42, 'JPY'` → `"42"`
   */
  function minorToInput(minor, currency) {
    var meta = format.getCurrency(currency);
    var decimals = meta.decimals;
    var value = Number.isFinite(minor) ? Math.trunc(minor) : 0;
    var negative = value < 0;
    var abs = Math.abs(value);
    if (decimals === 0) {
      return (negative ? '-' : '') + String(abs);
    }
    var scale = Math.pow(10, decimals);
    var intPart = Math.floor(abs / scale);
    var fracPart = abs % scale;
    return (
      (negative ? '-' : '') +
      String(intPart) +
      '.' +
      String(fracPart).padStart(decimals, '0')
    );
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
