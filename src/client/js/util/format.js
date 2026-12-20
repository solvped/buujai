/**
 * Display-only formatting helpers. Money is stored as integer minor units.
 */
define(function () {
  'use strict';

  var SYMBOLS = { EUR: '\u20ac', USD: '$', GBP: '\u00a3', JPY: '\u00a5' };

  /**
   * Format integer minor units for display, e.g. `-4210` -> `−42,10 €`.
   * @param {number} minor
   * @param {string} [currency]
   * @returns {string}
   */
  function formatMinor(minor, currency) {
    var negative = minor < 0;
    var abs = Math.abs(minor);
    var units = Math.floor(abs / 100);
    var cents = abs % 100;
    var grouped = String(units).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    var symbol = SYMBOLS[currency] || (currency ? currency + ' ' : '');
    return (negative ? '\u2212' : '') + grouped + ',' + String(cents).padStart(2, '0') + ' ' + symbol;
  }

  /**
   * Human label for a warning/error code.
   * @param {string} code
   * @returns {string}
   */
  function codeLabel(code) {
    return String(code || '').replace(/_/g, ' ');
  }

  /**
   * Format an ISO-8601 timestamp for compact display (UTC `YYYY-MM-DD HH:mm`).
   * @param {unknown} value
   * @returns {string}
   */
  function formatDateTime(value) {
    if (!value) return '';
    var date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return String(value);
    function pad(n) {
      return String(n).padStart(2, '0');
    }
    return (
      date.getUTCFullYear() +
      '-' +
      pad(date.getUTCMonth() + 1) +
      '-' +
      pad(date.getUTCDate()) +
      ' ' +
      pad(date.getUTCHours()) +
      ':' +
      pad(date.getUTCMinutes())
    );
  }

  return { formatMinor: formatMinor, codeLabel: codeLabel, formatDateTime: formatDateTime };
});
