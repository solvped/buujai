/**
 * Responsive shell layout (036): moves the single `#nav-footer-links` node
 * between the sidebar/rail (≥ 576px) and the account dropdown on phones
 * (≤ 575.98px). One node only — never cloned.
 */
define(['../util/viewport'], function (viewport) {
  'use strict';

  var unsubscribe = null;

  function getDocument() {
    return typeof document !== 'undefined' ? document : null;
  }

  /**
   * Re-apply the footer-links placement for the current viewport width.
   * Idempotent; a no-op on auth routes where `#app-nav` / the footer node is
   * absent.
   */
  function sync() {
    var doc = getDocument();
    if (!doc) return;
    var nav = doc.getElementById('app-nav');
    var footer = doc.getElementById('nav-footer-links');
    if (!nav || !footer) return;

    var accountItem = doc.querySelector('#app-topbar .dropdown-menu > li.app-account-footer-item');

    if (viewport.isPhone()) {
      var menu = doc.querySelector('#app-topbar .dropdown-menu');
      if (!menu) return;
      if (!accountItem) {
        accountItem = doc.createElement('li');
        accountItem.className = 'app-account-footer-item';
      }
      if (footer.parentNode !== accountItem) accountItem.appendChild(footer);
      if (accountItem.parentNode !== menu || menu.lastElementChild !== accountItem) {
        menu.appendChild(accountItem);
      }
      return;
    }

    if (accountItem) {
      nav.appendChild(footer);
      if (accountItem.parentNode) accountItem.parentNode.removeChild(accountItem);
    }
  }

  /**
   * Subscribe to phone breakpoint changes while the authenticated shell is
   * active. Returns an unsubscribe function.
   * @returns {() => void}
   */
  function start() {
    stop();
    unsubscribe = viewport.onPhoneChange(function () {
      sync();
    });
    return stop;
  }

  /** Remove the viewport subscription (also called by stopWatcher). */
  function stop() {
    if (typeof unsubscribe === 'function') {
      var fn = unsubscribe;
      unsubscribe = null;
      fn();
    }
  }

  return { sync: sync, start: start, stop: stop };
});
