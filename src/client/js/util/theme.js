/**
 * Per-device light/dark theme preference (spec 017).
 *
 * Preference is `system` (default), `light` or `dark`, stored in
 * `localStorage['buujai.theme.v1']`; the effective theme is applied as
 * `<html data-bs-theme="light|dark">`.
 */
define(function () {
  'use strict';

  var THEME_STORAGE_KEY = 'buujai.theme.v1';
  var PREFERENCES = ['system', 'light', 'dark'];

  /** @type {Array<function({preference: string, theme: string}): void>} */
  var listeners = [];
  var initialized = false;
  var mediaQuery = null;
  var mediaListener = null;
  var storageListener = null;

  function getWindow() {
    return typeof window !== 'undefined' ? window : null;
  }

  function getDocument() {
    if (typeof document !== 'undefined' && document) return document;
    var win = getWindow();
    return win && win.document ? win.document : null;
  }

  function getStorage() {
    var win = getWindow();
    if (win && win.localStorage) return win.localStorage;
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (err) {
      /* ignore */
    }
    return null;
  }

  /** @returns {'system'|'light'|'dark'} */
  function getPreference() {
    var storage = getStorage();
    if (!storage) return 'system';
    var raw = null;
    try {
      raw = storage.getItem(THEME_STORAGE_KEY);
    } catch (err) {
      return 'system';
    }
    return PREFERENCES.indexOf(raw) !== -1 ? raw : 'system';
  }

  function systemPrefersDark() {
    var win = getWindow();
    if (!win || typeof win.matchMedia !== 'function') return false;
    try {
      var query = win.matchMedia('(prefers-color-scheme: dark)');
      return !!(query && query.matches);
    } catch (err) {
      return false;
    }
  }

  function resolveTheme(preference) {
    var pref = PREFERENCES.indexOf(preference) !== -1 ? preference : 'system';
    if (pref === 'dark') return 'dark';
    if (pref === 'light') return 'light';
    return systemPrefersDark() ? 'dark' : 'light';
  }

  /** @returns {'light'|'dark'} */
  function getResolved() {
    return resolveTheme(getPreference());
  }

  /** @returns {boolean} */
  function isDark() {
    return getResolved() === 'dark';
  }

  function apply() {
    var doc = getDocument();
    if (!doc || !doc.documentElement) return getResolved();
    var theme = getResolved();
    doc.documentElement.setAttribute('data-bs-theme', theme);
    return theme;
  }

  function emit(theme, previous) {
    var info = { preference: getPreference(), theme: theme, previous: previous };
    listeners.slice().forEach(function (fn) {
      try {
        fn(info);
      } catch (err) {
        /* listener errors must not break theme updates */
      }
    });
  }

  /**
   * Save the preference, apply it immediately and notify subscribers when the
   * resolved theme changes.
   * @param {string} value
   * @returns {'system'|'light'|'dark'}
   */
  function setPreference(value) {
    var next = PREFERENCES.indexOf(value) !== -1 ? value : 'system';
    var previous = getResolved();
    var storage = getStorage();
    if (storage) {
      try {
        storage.setItem(THEME_STORAGE_KEY, next);
      } catch (err) {
        /* storage blocked: still apply best effort */
      }
    }
    var theme = apply();
    if (theme !== previous) emit(theme, previous);
    return next;
  }

  /**
   * Apply the preference and attach matchMedia/storage listeners once.
   */
  function init() {
    apply();
    if (initialized) return;
    initialized = true;
    var win = getWindow();
    var doc = getDocument();
    if (win && typeof win.matchMedia === 'function') {
      try {
        mediaQuery = win.matchMedia('(prefers-color-scheme: dark)');
        if (mediaQuery && typeof mediaQuery.addEventListener === 'function') {
          mediaListener = function () {
            if (getPreference() !== 'system') return;
            var previous = (doc && doc.documentElement && doc.documentElement.getAttribute('data-bs-theme')) || 'light';
            var theme = apply();
            if (theme !== previous) emit(theme, previous);
          };
          mediaQuery.addEventListener('change', mediaListener);
        }
      } catch (err) {
        /* ignore */
      }
    }
    if (win && typeof win.addEventListener === 'function') {
      storageListener = function (event) {
        if (!event || event.key !== THEME_STORAGE_KEY) return;
        var previous = (doc && doc.documentElement && doc.documentElement.getAttribute('data-bs-theme')) || 'light';
        var theme = apply();
        if (theme !== previous) emit(theme, previous);
      };
      win.addEventListener('storage', storageListener);
    }
  }

  /**
   * @param {function({preference: string, theme: string}): void} fn
   * @returns {function(): void} unsubscribe
   */
  function onChange(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function () {
      listeners = listeners.filter(function (listener) {
        return listener !== fn;
      });
    };
  }

  return {
    THEME_STORAGE_KEY: THEME_STORAGE_KEY,
    PREFERENCES: PREFERENCES,
    getPreference: getPreference,
    getResolved: getResolved,
    isDark: isDark,
    resolveTheme: resolveTheme,
    apply: apply,
    setPreference: setPreference,
    init: init,
    onChange: onChange,
  };
});
