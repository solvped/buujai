/**
 * Display-only formatting helpers. Money is stored as integer minor units.
 * Currency formatting is deterministic (fixed symbols/separators, never browser
 * locale) per spec 017.
 */
define(function () {
  'use strict';

  var DEFAULT_CURRENCY = 'CAD';

  var CURRENCIES = {
    CAD: { code: 'CAD', name: 'Canadian dollar', symbol: '$', decimals: 2 },
    USD: { code: 'USD', name: 'US dollar', symbol: '$', decimals: 2 },
    AUD: { code: 'AUD', name: 'Australian dollar', symbol: '$', decimals: 2 },
    EUR: { code: 'EUR', name: 'Euro', symbol: '\u20ac', decimals: 2 },
    GBP: { code: 'GBP', name: 'British pound', symbol: '\u00a3', decimals: 2 },
    JPY: { code: 'JPY', name: 'Japanese yen', symbol: '\u00a5', decimals: 0 },
  };

  var SUPPORTED_CURRENCIES = ['CAD', 'USD', 'AUD', 'EUR', 'GBP', 'JPY'];

  /**
   * @param {unknown} code
   * @returns {boolean}
   */
  function isSupportedCurrency(code) {
    return typeof code === 'string' && SUPPORTED_CURRENCIES.indexOf(code) !== -1;
  }

  /**
   * Resolve a currency code to its metadata, falling back to CAD.
   * @param {unknown} currency
   * @returns {{code: string, name: string, symbol: string, decimals: number}}
   */
  function getCurrency(currency) {
    if (typeof currency === 'string' && Object.prototype.hasOwnProperty.call(CURRENCIES, currency)) {
      return CURRENCIES[currency];
    }
    return CURRENCIES[DEFAULT_CURRENCY];
  }

  /**
   * Insert thousands separators into a non-negative integer string.
   * @param {number|string} value
   * @returns {string}
   */
  function groupThousands(value) {
    var text = String(value);
    var first = text.length % 3 || 3;
    var out = text.slice(0, first);
    for (var i = first; i < text.length; i += 3) {
      out += ',' + text.slice(i, i + 3);
    }
    return out;
  }

  /**
   * Format integer minor units for display, e.g. `123456, 'CAD'` -> `$1,234.56`,
   * `1234, 'JPY'` -> `¥1,234`, `-123456, 'EUR'` -> `−€1,234.56`.
   * Unsupported/missing currency falls back to CAD formatting.
   * @param {number} minor
   * @param {string} [currency]
   * @returns {string}
   */
  function formatMinor(minor, currency) {
    var meta = getCurrency(currency);
    var value = Number.isFinite(minor) ? Math.trunc(minor) : 0;
    var negative = value < 0;
    var abs = Math.abs(value);
    var whole;
    var fraction = '';
    if (meta.decimals > 0) {
      var scale = Math.pow(10, meta.decimals);
      whole = Math.floor(abs / scale);
      fraction = String(abs % scale).padStart(meta.decimals, '0');
    } else {
      whole = abs;
    }
    var grouped = groupThousands(whole);
    return (
      (negative ? '\u2212' : '') +
      meta.symbol +
      grouped +
      (meta.decimals > 0 ? '.' + fraction : '')
    );
  }

  /**
   * Render a non-negative count with comma thousands separators, e.g.
   * `1234567` -> `1,234,567`. Non-finite input falls back to 0.
   * @param {unknown} value
   * @returns {string}
   */
  function formatCount(value) {
    var count = Number.isFinite(value) ? Math.trunc(value) : 0;
    var negative = count < 0;
    var grouped = String(Math.abs(count)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (negative ? '-' : '') + grouped;
  }

  /**
   * Format a binary byte size, e.g. `1024` -> `1 KB`, `1572864` -> `1.5 MB`.
   * Non-finite or negative input clamps to `0 B`.
   * @param {unknown} value
   * @returns {string}
   */
  function formatStorageBytes(value) {
    var bytes = Number.isFinite(value) ? Math.trunc(value) : 0;
    if (bytes < 0) bytes = 0;
    if (bytes < 1024) return bytes + ' B';
    var units = ['KB', 'MB', 'GB', 'TB'];
    var scaled = bytes / 1024;
    var unitIndex = 0;
    while (scaled >= 1024 && unitIndex < units.length - 1) {
      scaled = scaled / 1024;
      unitIndex += 1;
    }
    var rounded = Math.round(scaled * 10) / 10;
    var text = String(rounded);
    if (text.slice(-2) === '.0') text = text.slice(0, -2);
    return text + ' ' + units[unitIndex];
  }

  /**
   * Human label for a warning/error code.
   * @param {string} code
   * @returns {string}
   */
  function codeLabel(code) {
    return String(code || '').split('_').join(' ');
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

  return {
    DEFAULT_CURRENCY: DEFAULT_CURRENCY,
    CURRENCIES: CURRENCIES,
    SUPPORTED_CURRENCIES: SUPPORTED_CURRENCIES,
    isSupportedCurrency: isSupportedCurrency,
    getCurrency: getCurrency,
    formatMinor: formatMinor,
    formatCount: formatCount,
    formatStorageBytes: formatStorageBytes,
    codeLabel: codeLabel,
    formatDateTime: formatDateTime,
  };
});
