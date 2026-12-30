/**
 * Single-level, in-memory undo of the last reversible data action.
 */
define(['./toast'], function (toast) {
  'use strict';

  var DEFAULT_TTL_MS = 10000;
  var RESULT_TOAST_MS = 4000;

  /** @type {object|null} */
  var current = null;
  var nextToken = 1;
  var listenersBound = false;

  function normalizeError(err) {
    if (err && typeof err === 'object') {
      return {
        code: err.code ? String(err.code) : 'ERROR',
        message: err.message ? String(err.message) : 'Something went wrong',
      };
    }
    if (typeof err === 'string' && err) return { code: 'ERROR', message: err };
    return { code: 'ERROR', message: 'Something went wrong' };
  }

  /**
   * Invalidate the active undo, clear its timer and hide its toast.
   */
  function clear() {
    var entry = current;
    if (!entry) return;
    current = null;
    if (entry.timer !== null && entry.timer !== undefined) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (entry.toast && typeof entry.toast.hide === 'function') {
      try {
        entry.toast.hide();
      } catch (err) {
        /* ignore */
      }
    }
    entry.toast = null;
    entry.run = null;
    entry.refresh = null;
  }

  /**
   * @returns {boolean}
   */
  function isPending() {
    return current !== null;
  }

  function finishSuccess(entry) {
    if (current !== entry) return;
    var refresh = entry.refresh;
    clear();
    if (typeof refresh === 'function') {
      try {
        var result = refresh();
        if (result && typeof result.then === 'function') {
          result.then(null, function () {});
        }
      } catch (err) {
        /* refresh is best-effort */
      }
    }
    toast.show('Undone', { duration: RESULT_TOAST_MS });
  }

  function finishFailure(entry, err) {
    if (current !== entry) return;
    var normalized = normalizeError(err);
    clear();
    toast.show('Could not undo: ' + normalized.message, { duration: RESULT_TOAST_MS });
  }

  function runUndo(entry, event, button) {
    if (entry !== current || entry.busy) return;
    entry.busy = true;
    var btn =
      button ||
      (entry.toast && entry.toast.el ? entry.toast.el.querySelector('[data-action="undo"]') : null);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Undoing\u2026';
    }
    var run = entry.run;
    var result;
    try {
      result = run();
    } catch (err) {
      result = Promise.reject(err);
    }
    Promise.resolve(result).then(
      function () {
        finishSuccess(entry);
      },
      function (err) {
        finishFailure(entry, err);
      }
    );
  }

  /**
   * Show `message` in a toast with an Undo button for `ttlMs` (default 10000).
   * Replaces and invalidates any previous undo.
   * @param {{message: string, run: () => Promise<any>, refresh?: () => void, ttlMs?: number}} options
   * @returns {number|null} token, or null for invalid input
   */
  function offer(options) {
    if (!options || typeof options !== 'object') return null;
    if (typeof options.message !== 'string' || options.message === '') return null;
    if (typeof options.run !== 'function') return null;
    var ttlMs =
      typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
        ? options.ttlMs
        : DEFAULT_TTL_MS;
    clear();
    var token = nextToken++;
    var entry = {
      token: token,
      message: options.message,
      run: options.run,
      refresh: typeof options.refresh === 'function' ? options.refresh : null,
      busy: false,
      timer: null,
      toast: null,
    };
    current = entry;
    var handle = toast.show(entry.message, {
      duration: ttlMs,
      action: {
        label: 'Undo',
        className: 'app-toast-undo',
        onClick: function (event, button) {
          runUndo(entry, event, button);
        },
      },
    });
    entry.toast = handle;
    if (handle && handle.el && typeof handle.el.addEventListener === 'function') {
      handle.el.addEventListener('hidden.bs.toast', function () {
        if (current === entry) clear();
      });
    }
    entry.timer = setTimeout(function () {
      if (current === entry) clear();
    }, ttlMs);
    if (entry.timer && typeof entry.timer.unref === 'function') entry.timer.unref();
    return token;
  }

  function bindListeners() {
    if (listenersBound) return;
    listenersBound = true;
    if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
      window.addEventListener('hashchange', clear);
    }
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('buujai:store-cleared', clear);
    }
  }

  bindListeners();

  return { DEFAULT_TTL_MS: DEFAULT_TTL_MS, offer: offer, clear: clear, isPending: isPending };
});
