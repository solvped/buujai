/**
 * Row action menus (036, refined by 039): closes an open `.app-row-menu`
 * dropdown menu after an action is clicked, and opens a row's menu on a
 * hold/long-press at stacked-card widths (`<= 767.98px`).
 */
define(['../util/viewport', 'bootstrap'], function (viewport, bootstrap) {
  'use strict';

  var HOLD_MS = 500;
  var MOVE_TOLERANCE = 10;
  var CLICK_SUPPRESS_MS = 700;
  var INTERACTIVE_SELECTOR =
    'button, a, input, label, select, textarea, .app-row-menu, [data-bs-toggle]';

  /** @param {HTMLElement} menu */
  function close(menu) {
    if (!menu) return;
    var toggle = menu.querySelector('.app-row-menu-toggle');
    var inst =
      bootstrap && bootstrap.Dropdown && toggle
        ? bootstrap.Dropdown.getInstance(toggle)
        : null;
    if (inst) inst.hide();
    var list = menu.querySelector('.app-row-menu-list');
    if (list) list.classList.remove('show');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }

  /**
   * Blur a toggle only when it currently holds focus (039, 0.8.1).
   * @param {HTMLElement} toggle
   */
  function blurToggle(toggle) {
    if (!toggle) return;
    var doc = toggle.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (doc && doc.activeElement === toggle && typeof toggle.blur === 'function') {
      toggle.blur();
    }
  }

  /**
   * Open one row menu, closing any other open row menus first.
   * @param {HTMLElement} menu
   * @param {{ fromHold?: boolean }} [opts] hold/long-press opens blur the
   *   toggle so the sr-only phone toggle stays hidden (039, 0.8.1).
   */
  function open(menu, opts) {
    if (!menu) return;
    if (typeof document !== 'undefined' && document.querySelectorAll) {
      var openLists = document.querySelectorAll('.app-row-menu-list.show');
      for (var i = 0; i < openLists.length; i++) {
        var other = openLists[i].closest('.app-row-menu');
        if (other && other !== menu) close(other);
      }
    }
    var toggle = menu.querySelector('.app-row-menu-toggle');
    var list = menu.querySelector('.app-row-menu-list');
    if (
      bootstrap &&
      bootstrap.Dropdown &&
      toggle &&
      typeof bootstrap.Dropdown.getOrCreateInstance === 'function'
    ) {
      bootstrap.Dropdown.getOrCreateInstance(toggle).show();
    }
    if (list && !list.classList.contains('show')) list.classList.add('show');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
    if (opts && opts.fromHold && toggle) {
      blurToggle(toggle);
      setTimeout(function () {
        blurToggle(toggle);
      }, 0);
    }
  }

  /**
   * Delegate action clicks and hold-to-open gestures inside `root`.
   * @param {HTMLElement} root
   */
  function wire(root) {
    if (!root || root.getAttribute('data-row-actions-wired') === '1') return;
    root.setAttribute('data-row-actions-wired', '1');

    // Close the open menu after one of its action buttons is clicked.
    root.addEventListener('click', function (event) {
      var target =
        event.target && event.target.closest
          ? event.target.closest('.app-row-menu [data-action]')
          : null;
      if (!target) return;
      var menu = target.closest('.app-row-menu');
      if (menu) close(menu);
    });

    var suppressClickUntil = 0;
    var holdTimer = null;
    var holdRow = null;
    var startX = 0;
    var startY = 0;

    function cancelHold() {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      holdRow = null;
    }

    // Suppress the click that follows a hold that opened the popup.
    root.addEventListener(
      'click',
      function (event) {
        if (suppressClickUntil && Date.now() <= suppressClickUntil) {
          suppressClickUntil = 0;
          event.stopPropagation();
          event.preventDefault();
        }
      },
      true
    );

    root.addEventListener(
      'contextmenu',
      function (event) {
        if (!viewport.isNarrow()) return;
        var target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        var row = target.closest('tr');
        if (!row || !row.querySelector('.app-row-menu')) return;
        if (!row.closest('table.app-stack-table')) return;
        event.preventDefault();
      },
      true
    );

    root.addEventListener('pointerdown', function (event) {
      suppressClickUntil = 0;
      if (!viewport.isNarrow()) return;
      var pointerType = event.pointerType;
      var touchLike = pointerType === 'touch' || pointerType === 'pen';
      if (!touchLike && event.button !== 0 && event.button !== undefined) return;
      var target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest(INTERACTIVE_SELECTOR)) return;
      var row = target.closest('tr');
      if (!row || !root.contains(row)) return;
      if (!row.querySelector('.app-row-menu')) return;
      cancelHold();
      startX = typeof event.clientX === 'number' ? event.clientX : 0;
      startY = typeof event.clientY === 'number' ? event.clientY : 0;
      holdRow = row;
      holdTimer = setTimeout(function () {
        holdTimer = null;
        var activeRow = holdRow;
        holdRow = null;
        if (!activeRow || !root.contains(activeRow)) return;
        var menu = activeRow.querySelector('.app-row-menu');
        if (!menu) return;
        suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS;
        open(menu, { fromHold: true });
      }, HOLD_MS);
    });

    root.addEventListener('pointermove', function (event) {
      if (!holdTimer) return;
      var x = typeof event.clientX === 'number' ? event.clientX : startX;
      var y = typeof event.clientY === 'number' ? event.clientY : startY;
      var dx = x - startX;
      var dy = y - startY;
      if (dx * dx + dy * dy > MOVE_TOLERANCE * MOVE_TOLERANCE) cancelHold();
    });

    root.addEventListener('pointerup', cancelHold);
    root.addEventListener('pointercancel', cancelHold);
    root.addEventListener('pointerleave', cancelHold);
  }

  return { HOLD_MS: HOLD_MS, close: close, open: open, wire: wire };
});
