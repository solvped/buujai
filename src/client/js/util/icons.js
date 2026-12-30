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
    'info',
    'whats-new',
    'github',
    'edit',
    'trash',
    'arrow-up',
    'arrow-down',
    'more',
    'merge',
    'link-off',
    'account',
    'lock',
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
    info:
      '<symbol id="icon-info" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<circle cx="12" cy="12" r="9"/>' +
      '<path d="M12 11v5"/>' +
      '<path d="M12 7.5v.01"/>' +
      '</symbol>',
    'whats-new':
      '<symbol id="icon-whats-new" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="m3 11 18-5v12L3 14v-3z"/>' +
      '<path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>' +
      '</symbol>',
    github:
      '<symbol id="icon-github" viewBox="0 0 98 96">' +
      '<path d="M41.4395 69.3848C28.8066 67.8535 19.9062 58.7617 19.9062 46.9902C19.9062 42.2051 21.6289 37.0371 24.5 33.5918C23.2559 30.4336 23.4473 23.7344 24.8828 20.959C28.7109 20.4805 33.8789 22.4902 36.9414 25.2656C40.5781 24.1172 44.4062 23.543 49.0957 23.543C53.7852 23.543 57.6133 24.1172 61.0586 25.1699C64.0254 22.4902 69.2891 20.4805 73.1172 20.959C74.457 23.543 74.6484 30.2422 73.4043 33.4961C76.4668 37.1328 78.0937 42.0137 78.0937 46.9902C78.0937 58.7617 69.1934 67.6621 56.3691 69.2891C59.623 71.3945 61.8242 75.9883 61.8242 81.252L61.8242 91.2051C61.8242 94.0762 64.2168 95.7031 67.0879 94.5547C84.4102 87.9512 98 70.6289 98 49.1914C98 22.1074 75.9883 6.69539e-07 48.9043 4.309e-07C21.8203 1.92261e-07 -1.9479e-07 22.1074 -4.3343e-07 49.1914C-6.20631e-07 70.4375 13.4941 88.0469 31.6777 94.6504C34.2617 95.6074 36.75 93.8848 36.75 91.3008L36.75 83.6445C35.4102 84.2188 33.6875 84.6016 32.1562 84.6016C25.8398 84.6016 22.1074 81.1563 19.4277 74.7441C18.375 72.1602 17.2266 70.6289 15.0254 70.3418C13.877 70.2461 13.4941 69.7676 13.4941 69.1934C13.4941 68.0449 15.4082 67.1836 17.3223 67.1836C20.0977 67.1836 22.4902 68.9063 24.9785 72.4473C26.8926 75.2227 28.9023 76.4668 31.2949 76.4668C33.6875 76.4668 35.2187 75.6055 37.4199 73.4043C39.0469 71.7773 40.291 70.3418 41.4395 69.3848Z" fill="currentColor"/>' +
      '</symbol>',
    edit:
      '<symbol id="icon-edit" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z"/>' +
      '<path d="M13.5 6.5l3 3"/>' +
      '</symbol>',
    trash:
      '<symbol id="icon-trash" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M4 7h16"/>' +
      '<path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>' +
      '<path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/>' +
      '<path d="M10 11v6"/><path d="M14 11v6"/>' +
      '</symbol>',
    'arrow-up':
      '<symbol id="icon-arrow-up" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M6 15l6-6 6 6"/>' +
      '</symbol>',
    'arrow-down':
      '<symbol id="icon-arrow-down" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M6 9l6 6 6-6"/>' +
      '</symbol>',
    more:
      '<symbol id="icon-more" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<circle cx="5" cy="12" r="1.5"/>' +
      '<circle cx="12" cy="12" r="1.5"/>' +
      '<circle cx="19" cy="12" r="1.5"/>' +
      '</symbol>',
    merge:
      '<symbol id="icon-merge" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M5 5l5 7"/><path d="M5 19l5-7"/>' +
      '<path d="M10 12h7"/><polyline points="14 9 17 12 14 15"/>' +
      '</symbol>',
    'link-off':
      '<symbol id="icon-link-off" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1 1"/>' +
      '<path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1-1"/>' +
      '<path d="M4 4l16 16"/>' +
      '</symbol>',
    account:
      '<symbol id="icon-account" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<circle cx="12" cy="8" r="4"/>' +
      '<path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/>' +
      '</symbol>',
    lock:
      '<symbol id="icon-lock" viewBox="0 0 24 24" ' +
      STROKE_ATTRS +
      '>' +
      '<rect x="4" y="10" width="16" height="10" rx="2"/>' +
      '<path d="M8 10V7a4 4 0 0 1 8 0v3"/>' +
      '<path d="M12 14v2"/>' +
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
