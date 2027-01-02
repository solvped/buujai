/**
 * Transactions-page filter state in the hash query string (`050`).
 * Pure AMD module with no store or DOM dependencies beyond URL/calendar
 * helpers.
 */
define(['./calendar'], function (calendar) {
  'use strict';

  var ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var YEAR_RE = /^\d{4}$/;

  /**
   * Build a normalized, empty filter object.
   * @param {number|null} [year] effective year; defaults to current local year
   * @returns {{year: number|null, month: number|null, from: string|null, to: string|null, tagIds: string[], untagged: boolean, q: string}}
   */
  function emptyFilters(year) {
    return {
      year: year === undefined ? currentLocalYear() : year,
      month: null,
      from: null,
      to: null,
      tagIds: [],
      untagged: false,
      q: '',
    };
  }

  /**
   * Current local year derived from `calendar.todayIso()`.
   * @returns {number}
   */
  function currentLocalYear() {
    var iso = calendar.todayIso();
    var year = Number(String(iso).slice(0, 4));
    if (Number.isInteger(year) && year >= 1000 && year <= 9999) return year;
    return new Date().getFullYear();
  }

  /**
   * @param {unknown} value
   * @returns {number|null}
   */
  function validYear(value) {
    if (typeof value === 'number') {
      return Number.isInteger(value) && value >= 1000 && value <= 9999 ? value : null;
    }
    if (typeof value === 'string' && YEAR_RE.test(value)) {
      var parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= 1000 && parsed <= 9999 ? parsed : null;
    }
    return null;
  }

  /**
   * Validate an ISO `YYYY-MM-DD` real calendar date string.
   * @param {unknown} value
   * @returns {string|null}
   */
  function validIsoDate(value) {
    if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return null;
    if (!calendar.parseIsoDate(value)) return null;
    return value;
  }

  /**
   * Parse a transactions hash query into a normalized filter object.
   * Missing/invalid `year` falls back to `options.defaultYear` (current local
   * year by default); `year=all` resolves to `null`. Invalid values are
   * dropped; never throws.
   * @param {string} [hash] defaults to `window.location.hash`
   * @param {{defaultYear?: number}} [options]
   * @returns {{year: number|null, month: number|null, from: string|null, to: string|null, tagIds: string[], untagged: boolean, q: string}}
   */
  function parse(hash, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var fallbackYear = validYear(opts.defaultYear);
    if (fallbackYear === null) fallbackYear = currentLocalYear();
    var filters = emptyFilters(fallbackYear);

    var source =
      hash === undefined
        ? typeof window !== 'undefined'
          ? window.location.hash || ''
          : ''
        : String(hash == null ? '' : hash);
    var queryIndex = source.indexOf('?');
    if (queryIndex === -1) return filters;
    var params;
    try {
      params = new URLSearchParams(source.slice(queryIndex + 1));
    } catch (err) {
      return filters;
    }

    var rawYear = params.get('year');
    if (rawYear === 'all') {
      filters.year = null;
    } else if (rawYear !== null) {
      var parsedYear = validYear(rawYear);
      if (parsedYear !== null) {
        filters.year = parsedYear;
      }
    }

    var rawMonth = params.get('month');
    // `serialize` omits the default year, so a month alone belongs to it. A year
    // that is present but invalid, or `all`, still drops the month.
    if (
      (rawYear === null || validYear(rawYear) !== null) &&
      rawMonth !== null &&
      /^\d{1,2}$/.test(rawMonth)
    ) {
      var month = Number(rawMonth);
      if (Number.isInteger(month) && month >= 1 && month <= 12) filters.month = month;
    }

    filters.from = validIsoDate(params.get('from'));
    filters.to = validIsoDate(params.get('to'));

    var rawTagIds = params.get('tagIds');
    if (rawTagIds) {
      rawTagIds.split(',').forEach(function (part) {
        var id = part.trim();
        if (id !== '' && filters.tagIds.indexOf(id) === -1) filters.tagIds.push(id);
      });
    }

    var rawUntagged = params.get('untagged');
    filters.untagged = rawUntagged === '1' || rawUntagged === 'true';

    var rawQ = params.get('q');
    filters.q = rawQ === null ? '' : rawQ;
    return filters;
  }

  /**
   * Serialize a filter object into a hash query string.
   * Keys are emitted in order `year`, `month`, `from`, `to`, `tagIds`,
   * `untagged`, `q`, omitting inactive values. With `options.defaultYear` a
   * year equal to the default is omitted; `year: null` writes `year=all`.
   * @param {object} [filters]
   * @param {{defaultYear?: number}} [options]
   * @returns {string} `?…` or `''`
   */
  function serialize(filters, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var f = filters || {};
    var params = new URLSearchParams();
    var defaultYear = validYear(opts.defaultYear);
    if (f.year === null) {
      params.append('year', 'all');
    } else if (f.year !== undefined && f.year !== '') {
      var yearValue = validYear(f.year);
      if (yearValue !== null && (defaultYear === null || yearValue !== defaultYear)) {
        params.append('year', String(yearValue));
      }
    }
    if (f.month !== null && f.month !== undefined && f.month !== '' && Number.isInteger(Number(f.month))) {
      params.append('month', String(f.month));
    }
    if (typeof f.from === 'string' && f.from !== '') params.append('from', f.from);
    if (typeof f.to === 'string' && f.to !== '') params.append('to', f.to);
    if (Array.isArray(f.tagIds) && f.tagIds.length) {
      var ids = [];
      f.tagIds.forEach(function (id) {
        var value = String(id).trim();
        if (value !== '' && ids.indexOf(value) === -1) ids.push(value);
      });
      if (ids.length) params.append('tagIds', ids.join(','));
    }
    if (f.untagged) params.append('untagged', '1');
    if (typeof f.q === 'string' && f.q !== '') params.append('q', f.q);
    var query = params.toString();
    return query ? '?' + query : '';
  }

  /**
   * Whether no filter field is active relative to the default state.
   * @param {object} [filters]
   * @param {{defaultYear?: number}} [options]
   * @returns {boolean}
   */
  function isEmpty(filters, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var defaultYear = validYear(opts.defaultYear);
    if (defaultYear === null) defaultYear = currentLocalYear();
    return !hasNonDefaultFilters(filters, defaultYear);
  }

  /**
   * Whether any field differs from the default state (year === defaultYear,
   * month null, from/to null, tagIds empty, untagged false, q '').
   * @param {object} [filters]
   * @param {number} [defaultYear] defaults to current local year
   * @returns {boolean}
   */
  function hasNonDefaultFilters(filters, defaultYear) {
    var f = filters || {};
    var resolvedDefault = validYear(defaultYear);
    if (resolvedDefault === null) resolvedDefault = currentLocalYear();
    if (f.year !== resolvedDefault) return true;
    if (f.month !== null && f.month !== undefined) return true;
    if (typeof f.from === 'string' && f.from !== '') return true;
    if (typeof f.to === 'string' && f.to !== '') return true;
    if (Array.isArray(f.tagIds) && f.tagIds.length) return true;
    if (f.untagged) return true;
    if (typeof f.q === 'string' && f.q !== '') return true;
    return false;
  }

  /**
   * Build the active keys accepted by `transactionsUtil.list`.
   * @param {object} [filters]
   * @returns {object}
   */
  function toListParams(filters) {
    var f = filters || {};
    var out = {};
    if (typeof f.year === 'number' && Number.isInteger(f.year)) out.year = f.year;
    if (f.month !== null && f.month !== undefined) out.month = f.month;
    if (typeof f.from === 'string' && f.from !== '') out.from = f.from;
    if (typeof f.to === 'string' && f.to !== '') out.to = f.to;
    if (Array.isArray(f.tagIds) && f.tagIds.length) out.tagIds = f.tagIds.join(',');
    if (f.untagged) out.untagged = true;
    if (typeof f.q === 'string' && f.q !== '') out.q = f.q;
    return out;
  }

  return {
    parse: parse,
    serialize: serialize,
    isEmpty: isEmpty,
    hasNonDefaultFilters: hasNonDefaultFilters,
    toListParams: toListParams,
  };
});
