/**
 * Trailing-edge debounce.
 * @param {Function} fn
 * @param {number} wait milliseconds
 * @returns {Function}
 */
define(function () {
  'use strict';
  return function debounce(fn, wait) {
    var timer = null;
    return function () {
      var context = this;
      var args = arguments;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        fn.apply(context, args);
      }, wait);
    };
  };
});
