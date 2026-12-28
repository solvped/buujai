/**
 * Row action menus (036): closes an open `.app-row-menu` dropdown menu after
 * one of its action buttons is clicked.
 */
define(['bootstrap'], function (bootstrap) {
  'use strict';

  /** @param {HTMLElement} menu */
  function close(menu) {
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
   * Delegate action clicks inside `root` so the open row menu closes.
   * @param {HTMLElement} root
   */
  function wire(root) {
    if (!root || root.getAttribute('data-row-actions-wired') === '1') return;
    root.setAttribute('data-row-actions-wired', '1');
    root.addEventListener('click', function (event) {
      var target =
        event.target && event.target.closest
          ? event.target.closest('.app-row-menu [data-action]')
          : null;
      if (!target) return;
      var menu = target.closest('.app-row-menu');
      if (menu) close(menu);
    });
  }

  return { wire: wire };
});
