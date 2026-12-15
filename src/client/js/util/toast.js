/**
 * Bootstrap toast helper for post-save summaries.
 */
define(['bootstrap'], function (bootstrap) {
  'use strict';

  /**
   * @param {string} message
   */
  function show(message) {
    var container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container position-fixed bottom-0 end-0 p-3';
      document.body.appendChild(container);
    }
    var el = document.createElement('div');
    el.className = 'toast align-items-center text-bg-dark border-0';
    el.setAttribute('role', 'status');
    el.innerHTML =
      '<div class="d-flex"><div class="toast-body"></div>' +
      '<button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Close"></button></div>';
    el.querySelector('.toast-body').textContent = message;
    container.appendChild(el);
    el.addEventListener('hidden.bs.toast', function () {
      el.remove();
    });
    new bootstrap.Toast(el, { delay: 4000 }).show();
  }

  return { show: show };
});
