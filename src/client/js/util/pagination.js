/**
 * Shared list pagination math (50 rows per page).
 */
define(function () {
  'use strict';

  var PAGE_SIZE = 50;

  /**
   * Clamp an offset into a valid page start for `total` items.
   * @param {number} total
   * @param {number} limit
   * @param {number} offset
   * @returns {number}
   */
  function clampOffset(total, limit, offset) {
    var t = Number(total) || 0;
    var l = Number(limit) > 0 ? Number(limit) : PAGE_SIZE;
    var o = Number(offset) || 0;
    if (t <= 0) return 0;
    if (o >= t) return Math.floor((t - 1) / l) * l;
    return Math.max(0, o);
  }

  /**
   * Build the view model consumed by `partials/pagination.hbs`.
   * @param {{total: number, limit: number, offset: number, itemCount: number}} opts
   * @returns {{pageStart: number, pageEnd: number, hasPrev: boolean, hasNext: boolean, total: number}}
   */
  function pageModel(opts) {
    var source = opts || {};
    var total = Number(source.total) || 0;
    var offset = Number(source.offset) || 0;
    var itemCount = Number(source.itemCount) || 0;
    return {
      pageStart: itemCount ? offset + 1 : 0,
      pageEnd: offset + itemCount,
      hasPrev: offset > 0,
      hasNext: offset + itemCount < total,
      total: total,
    };
  }

  return { PAGE_SIZE: PAGE_SIZE, clampOffset: clampOffset, pageModel: pageModel };
});
