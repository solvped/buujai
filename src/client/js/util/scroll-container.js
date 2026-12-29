/**
 * Active page-scroll container helper (042).
 *
 * At the phone tier the document is locked and `.app-main` is the single
 * scroll container; at wider tiers the window/document scrolls. The tier is
 * decided by `viewport.isPhone()` (matchMedia), never layout reads.
 */
define(['./viewport'], function (viewport) {
  'use strict';

  function mainElement() {
    if (typeof document === 'undefined' || !document) return null;
    return document.querySelector('.app-main');
  }

  /**
   * Current scroll offset of the active scroll container.
   * @returns {number}
   */
  function getTop() {
    if (viewport.isPhone()) {
      var main = mainElement();
      return main && typeof main.scrollTop === 'number' ? main.scrollTop : 0;
    }
    if (typeof window === 'undefined' || !window) return 0;
    return (
      window.scrollY ||
      window.pageYOffset ||
      (document.documentElement && document.documentElement.scrollTop) ||
      (document.body && document.body.scrollTop) ||
      0
    );
  }

  /**
   * Set the scroll offset of the active scroll container. No-op-safe when the
   * container is absent or `window.scrollTo` is unavailable.
   * @param {number} y
   */
  function setTop(y) {
    var value = typeof y === 'number' && Number.isFinite(y) ? y : 0;
    if (viewport.isPhone()) {
      var main = mainElement();
      if (main) main.scrollTop = value;
      return;
    }
    if (typeof window !== 'undefined' && window && typeof window.scrollTo === 'function') {
      window.scrollTo(0, value);
    }
  }

  /** Scroll the active scroll container back to the top. */
  function reset() {
    setTop(0);
  }

  return {
    getTop: getTop,
    setTop: setTop,
    reset: reset,
  };
});