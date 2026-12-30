/**
 * Bootstrap toast helper for post-save summaries.
 */
define(['bootstrap'], function (bootstrap) {
  'use strict';

  var DEFAULT_DURATION = 4000;

  /**
   * @param {string} message
   * @param {{duration?: number, action?: {label: string, className?: string, onClick: Function}}} [options]
   * @returns {{el: HTMLElement, hide: Function}}
   */
  function show(message, options) {
    var opts = options || {};
    var duration =
      typeof opts.duration === 'number' && Number.isFinite(opts.duration) && opts.duration > 0
        ? opts.duration
        : DEFAULT_DURATION;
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

    var wrapper = document.createElement('div');
    wrapper.className = 'd-flex';
    var body = document.createElement('div');
    body.className = 'toast-body';
    body.textContent = message;
    wrapper.appendChild(body);

    var action = opts.action;
    if (action && typeof action === 'object' && action.label) {
      var button = document.createElement('button');
      button.type = 'button';
      var className = 'btn btn-sm app-toast-action';
      var classNameText = action.className ? String(action.className) : '';
      classNameText.split(/\s+/).forEach(function (token) {
        if (token && (' ' + className + ' ').indexOf(' ' + token + ' ') === -1) {
          className += ' ' + token;
        }
      });
      button.className = className;
      if ((' ' + classNameText.split(/\s+/).join(' ') + ' ').indexOf(' app-toast-undo ') !== -1) {
        button.setAttribute('data-action', 'undo');
      }
      button.textContent = String(action.label);
      button.addEventListener('click', function (event) {
        if (typeof action.onClick === 'function') action.onClick(event, button);
      });
      wrapper.appendChild(button);
    }

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn-close btn-close-white me-2 m-auto';
    close.setAttribute('data-bs-dismiss', 'toast');
    close.setAttribute('aria-label', 'Close');
    wrapper.appendChild(close);

    el.appendChild(wrapper);
    container.appendChild(el);
    el.addEventListener('hidden.bs.toast', function () {
      el.remove();
    });
    var instance = new bootstrap.Toast(el, { delay: duration, autohide: true });
    instance.show();
    return {
      el: el,
      hide: function () {
        try {
          instance.hide();
        } catch (err) {
          /* ignore */
        }
      },
    };
  }

  return { show: show };
});
