/**
 * Multi-select tag filter with an "untagged" pseudo-entry. Emits change events
 * to the owning view; it never fetches anything itself.
 */
define(function () {
  'use strict';

  /**
   * Wire the filter controls rendered by `partials/report-filters.hbs`.
   * @param {HTMLElement} root
   * @param {(event: {type: string, [key: string]: unknown}) => void} onChange
   */
  function bind(root, onChange) {
    var year = root.querySelector('#report-year');
    if (year) {
      year.addEventListener('change', function () {
        onChange({ type: 'year', year: Number(year.value) });
      });
    }

    var month = root.querySelector('#report-month');
    if (month) {
      month.addEventListener('change', function () {
        var raw = month.value;
        var value = raw === 'all' || raw === '' ? null : Number(raw);
        if (value !== null && (!Number.isInteger(value) || value < 1 || value > 12)) value = null;
        onChange({ type: 'month', month: value });
      });
    }

    Array.prototype.forEach.call(root.querySelectorAll('input[data-tag-id]'), function (input) {
      input.addEventListener('change', function () {
        onChange({ type: 'toggleTag', tagId: Number(input.getAttribute('data-tag-id')), checked: input.checked });
      });
    });

    var untagged = root.querySelector('#filter-untagged');
    if (untagged) {
      untagged.addEventListener('change', function () {
        onChange({ type: 'untagged', checked: untagged.checked });
      });
    }

    var clear = root.querySelector('#clear-filters');
    if (clear) {
      clear.addEventListener('click', function () {
        onChange({ type: 'clear' });
      });
    }
  }

  return { bind: bind };
});
