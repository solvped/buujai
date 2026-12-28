/**
 * Responsive breakpoint helpers (036).
 *
 * Breakpoints come from `window.matchMedia` queries only — never
 * `window.innerWidth` — so CSS and JS agree on the active tier.
 */
define(function () {
  'use strict';

  var PHONE_QUERY = '(max-width: 575.98px)';
  var NARROW_QUERY = '(max-width: 767.98px)';

  /**
   * @param {string} query
   * @returns {boolean}
   */
  function matches(query) {
    try {
      if (typeof window === 'undefined' || !window || typeof window.matchMedia !== 'function') {
        return false;
      }
      var mql = window.matchMedia(query);
      return !!(mql && mql.matches);
    } catch (err) {
      return false;
    }
  }

  /**
   * Attach a change listener to a media query and call `handler(matches)` only
   * when the match state changes.
   * @param {string} query
   * @param {(matches: boolean) => void} handler
   * @returns {() => void} unsubscribe function
   */
  function subscribe(query, handler) {
    var mql;
    try {
      if (typeof window === 'undefined' || !window || typeof window.matchMedia !== 'function') {
        return function () {};
      }
      mql = window.matchMedia(query);
    } catch (err) {
      return function () {};
    }
    if (!mql || typeof handler !== 'function') return function () {};
    var last = !!mql.matches;
    var listener = function (event) {
      var next = event && typeof event.matches === 'boolean' ? event.matches : !!mql.matches;
      if (next === last) return;
      last = next;
      handler(next);
    };
    var supportsAddEventListener = typeof mql.addEventListener === 'function';
    if (supportsAddEventListener) {
      mql.addEventListener('change', listener);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(listener);
    } else {
      return function () {};
    }
    return function () {
      if (supportsAddEventListener && typeof mql.removeEventListener === 'function') {
        mql.removeEventListener('change', listener);
      } else if (typeof mql.removeListener === 'function') {
        mql.removeListener(listener);
      }
    };
  }

  /** @returns {boolean} */
  function isPhone() {
    return matches(PHONE_QUERY);
  }

  /** @returns {boolean} */
  function isNarrow() {
    return matches(NARROW_QUERY);
  }

  /** Subscribe to phone breakpoint changes; returns an unsubscribe function. */
  function onPhoneChange(handler) {
    return subscribe(PHONE_QUERY, handler);
  }

  /** Subscribe to narrow (≤767.98px) changes; returns an unsubscribe function. */
  function onNarrowChange(handler) {
    return subscribe(NARROW_QUERY, handler);
  }

  return {
    PHONE_QUERY: PHONE_QUERY,
    NARROW_QUERY: NARROW_QUERY,
    isPhone: isPhone,
    isNarrow: isNarrow,
    onPhoneChange: onPhoneChange,
    onNarrowChange: onNarrowChange,
  };
});
