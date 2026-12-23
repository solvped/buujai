/**
 * Inline SVG icon system.
 *
 * `ensureSprite()` injects a single hidden `<svg>` sprite into `document.body`
 * containing `<symbol>` definitions; templates reference them with
 * `<svg class="app-icon" aria-hidden="true" focusable="false"><use href="#icon-…"></use></svg>`.
 * No icon font, no extra network request, and re-calling is a no-op.
 */
define(function () {
  'use strict';

  var spriteId = 'app-icon-sprite';

  var ICON_NAMES = [
    'brand',
    'overview',
    'transactions',
    'import',
    'tags',
    'rules',
    'privacy',
    'upload',
    'expense',
    'income',
    'net',
    'logout',
    'inbox',
    'calendar',
  ];

  var STROKE_ATTRS =
    'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

  /** @type {Record<string, string>} */
  var SYMBOLS = {
    brand:
      '<symbol id="icon-brand" viewBox="0 0 24 24">' +
      '<rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor" stroke="none"/>' +
      '<path d="M8 7h4.4a2.5 2.5 0 0 1 0 5H8zM8 12h4.9a2.7 2.7 0 0 1 0 5.4H8z" fill="#ffffff" stroke="none"/>' +
      '</symbol>',
    overview:
      '<symbol id="icon-overview" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<rect x="3" y="3" width="7" height="7" rx="2"/>' +
      '<rect x="14" y="3" width="7" height="7" rx="2"/>' +
      '<rect x="3" y="14" width="7" height="7" rx="2"/>' +
      '<rect x="14" y="14" width="7" height="7" rx="2"/>' +
      '</symbol>',
    transactions:
      '<symbol id="icon-transactions" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M4 8h15"/><polyline points="15 4 19 8 15 12"/>' +
      '<path d="M20 16H5"/><polyline points="9 12 5 16 9 20"/>' +
      '</symbol>',
    import:
      '<symbol id="icon-import" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M12 3v12"/><polyline points="8 7 12 3 16 7"/>' +
      '<path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>' +
      '</symbol>',
    tags:
      '<symbol id="icon-tags" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/>' +
      '<circle cx="7.5" cy="7.5" r="1.5"/>' +
      '</symbol>',
    rules:
      '<symbol id="icon-rules" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>' +
      '<circle cx="9" cy="6" r="2"/>' +
      '<circle cx="15" cy="12" r="2"/>' +
      '<circle cx="8" cy="18" r="2"/>' +
      '</symbol>',
    privacy:
      '<symbol id="icon-privacy" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M12 3l7 3v5c0 4.4-2.9 8.2-7 10-4.1-1.8-7-5.6-7-10V6z"/>' +
      '<rect x="9.5" y="11" width="5" height="4" rx="1"/>' +
      '<path d="M10.5 11V9.5a1.5 1.5 0 0 1 3 0V11"/>' +
      '</symbol>',
    upload:
      '<symbol id="icon-upload" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M12 16V4"/><polyline points="7 9 12 4 17 9"/>' +
      '<path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>' +
      '</symbol>',
    expense:
      '<symbol id="icon-expense" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M12 4v16"/><polyline points="6 14 12 20 18 14"/>' +
      '</symbol>',
    income:
      '<symbol id="icon-income" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M12 20V4"/><polyline points="6 10 12 4 18 10"/>' +
      '</symbol>',
    net:
      '<symbol id="icon-net" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M3 12h4l2-7 4 14 2-7h6"/>' +
      '</symbol>',
    logout:
      '<symbol id="icon-logout" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>' +
      '<polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>' +
      '</symbol>',
    inbox:
      '<symbol id="icon-inbox" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/>' +
      '<path d="M5.5 5h13l3.5 7v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>' +
      '</symbol>',
    calendar:
      '<symbol id="icon-calendar" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<rect x="3" y="5" width="18" height="16" rx="2"/>' +
      '<path d="M3 10h18"/><path d="M8 3v4"/><path d="M16 3v4"/>' +
      '</symbol>',
  };

  /**
   * Insert the hidden icon sprite into `document.body` once.
   * @returns {SVGElement} the sprite element
   */
  function ensureSprite() {
    var existing = document.getElementById(spriteId);
    if (existing) return existing;
    var markup = ICON_NAMES.map(function (name) {
      return SYMBOLS[name] || '';
    }).join('');
    var holder = document.createElement('div');
    holder.innerHTML =
      '<svg id="' +
      spriteId +
      '" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">' +
      markup +
      '</svg>';
    var sprite = holder.firstElementChild;
    document.body.appendChild(sprite);
    return sprite;
  }

  return { ensureSprite: ensureSprite, ICON_NAMES: ICON_NAMES, spriteId: spriteId };
});
