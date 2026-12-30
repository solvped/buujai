/**
 * Encrypted account settings (`account_settings` record kind): currency and
 * inactivity timeout. The encrypted record is the source of truth; the server
 * mirrors only `idleTimeoutMinutes` for enforcement.
 */
define([
  '../api',
  '../util/crypto',
  '../util/format',
  '../util/session',
  '../util/idle',
  '../util/theme',
  '../util/upgrades',
  '../util/undo',
  './encrypted-store',
], function (api, crypto, format, session, idleUtil, theme, upgrades, undo, store) {
  'use strict';

  var SUPPORTED_CURRENCIES = format.SUPPORTED_CURRENCIES;
  var DEFAULT_CURRENCY = format.DEFAULT_CURRENCY;
  var IDLE_TIMEOUT_OPTIONS = idleUtil.IDLE_TIMEOUT_OPTIONS;
  var DEFAULT_IDLE_TIMEOUT_MINUTES = idleUtil.DEFAULT_IDLE_TIMEOUT_MINUTES;
  var IDLE_WARNING_MS = idleUtil.IDLE_WARNING_MS;
  var ACTIVITY_HEARTBEAT_INTERVAL_MS = idleUtil.ACTIVITY_HEARTBEAT_INTERVAL_MS;
  var IDLE_ACTIVITY_STORAGE_KEY = idleUtil.IDLE_ACTIVITY_STORAGE_KEY;
  var IDLE_LOGOUT_STORAGE_KEY = idleUtil.IDLE_LOGOUT_STORAGE_KEY;
  var THEME_STORAGE_KEY = theme.THEME_STORAGE_KEY;

  /** @type {Array<function({currency: string, idleTimeoutMinutes: number|null}): void>} */
  var listeners = [];

  function settingsError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function findRecord() {
    var list = store.getAll('account_settings');
    return list.length ? list[0] : null;
  }

  /**
   * Effective account settings (defaults CAD / 30 when no record exists).
   * @returns {{currency: string, idleTimeoutMinutes: number|null}}
   */
  function get() {
    var record = findRecord();
    if (!record) {
      return { currency: DEFAULT_CURRENCY, idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES };
    }
    return {
      currency: format.isSupportedCurrency(record.currency) ? record.currency : DEFAULT_CURRENCY,
      idleTimeoutMinutes:
        record.idleTimeoutMinutes === undefined
          ? DEFAULT_IDLE_TIMEOUT_MINUTES
          : record.idleTimeoutMinutes,
    };
  }

  function validateCurrency(code) {
    if (!format.isSupportedCurrency(code)) {
      throw settingsError('INVALID_CURRENCY', 'Unsupported currency');
    }
    return code;
  }

  function validateMinutes(minutes) {
    if (!(minutes === null || (Number.isInteger(minutes) && IDLE_TIMEOUT_OPTIONS.indexOf(minutes) !== -1))) {
      throw settingsError(
        'INVALID_IDLE_TIMEOUT',
        'idle timeout must be one of ' + IDLE_TIMEOUT_OPTIONS.join(', ') + ' or null'
      );
    }
    return minutes;
  }

  function emit() {
    var next = get();
    listeners.slice().forEach(function (fn) {
      try {
        fn(next);
      } catch (err) {
        /* listener errors must not break settings updates */
      }
    });
    return next;
  }

  function writeSettings(settings) {
    var existing = findRecord();
    var id = existing ? existing.id : crypto.generateRecordId();
    var payload = {
      v: upgrades.CURRENT_RECORD_VERSION,
      kind: 'account_settings',
      currency: settings.currency,
      idleTimeoutMinutes: settings.idleTimeoutMinutes,
      updatedAt: new Date().toISOString(),
    };
    undo.clear();
    return store
      .applyBatch({ puts: [{ id: id, kind: 'account_settings', payload: payload }], deletes: [] })
      .then(function () {
        return emit();
      });
  }

  /**
   * Update the account currency (encrypted record only, no server call).
   * @param {string} code
   * @returns {Promise<{currency: string, idleTimeoutMinutes: number|null}>}
   */
  function setCurrency(code) {
    var currency;
    try {
      currency = validateCurrency(code);
    } catch (err) {
      return Promise.reject(err);
    }
    var current = get();
    return writeSettings({
      currency: currency,
      idleTimeoutMinutes: current.idleTimeoutMinutes,
    });
  }

  /**
   * Update the inactivity timeout: server mirror first, then encrypted record;
   * best-effort server revert if the encrypted save fails.
   * @param {number|null} minutes
   * @returns {Promise<{currency: string, idleTimeoutMinutes: number|null}>}
   */
  function setIdleTimeout(minutes) {
    var normalized;
    try {
      normalized = validateMinutes(minutes);
    } catch (err) {
      return Promise.reject(err);
    }
    var previous = get();
    return api.account
      .setIdleTimeout({ minutes: normalized })
      .then(function () {
        return writeSettings({
          currency: previous.currency,
          idleTimeoutMinutes: normalized,
        }).catch(function (err) {
          return api.account
            .setIdleTimeout({ minutes: previous.idleTimeoutMinutes })
            .catch(function () {})
            .then(function () {
              throw err;
            });
        });
      })
      .then(function (next) {
        session.setIdleTimeout(normalized);
        return next;
      });
  }

  /**
   * Ensure an `account_settings` record exists (defaults when absent); an
   * existing record is never overwritten.
   * @param {{currency?: string, idleTimeoutMinutes?: number|null}} [settings]
   * @returns {Promise<{currency: string, idleTimeoutMinutes: number|null}>}
   */
  function ensure(settings) {
    return Promise.resolve().then(function () {
      if (findRecord()) return get();
      var source = settings || {};
      var currency =
        source.currency === undefined ? DEFAULT_CURRENCY : validateCurrency(source.currency);
      var minutes =
        source.idleTimeoutMinutes === undefined
          ? DEFAULT_IDLE_TIMEOUT_MINUTES
          : validateMinutes(source.idleTimeoutMinutes);
      return writeSettings({ currency: currency, idleTimeoutMinutes: minutes });
    });
  }

  /**
   * Reconcile the server mirror with the encrypted record after the vault
   * becomes ready (encrypted record wins).
   * @returns {Promise<{currency: string, idleTimeoutMinutes: number|null}>}
   */
  function syncIdleTimeout() {
    var current = get();
    var state = session.getState();
    if (state && state.idleTimeoutMinutes === current.idleTimeoutMinutes) {
      return Promise.resolve(current);
    }
    return api.account.setIdleTimeout({ minutes: current.idleTimeoutMinutes }).then(function () {
      session.setIdleTimeout(current.idleTimeoutMinutes);
      return get();
    });
  }

  /**
   * @param {function({currency: string, idleTimeoutMinutes: number|null}): void} fn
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
    SUPPORTED_CURRENCIES: SUPPORTED_CURRENCIES,
    DEFAULT_CURRENCY: DEFAULT_CURRENCY,
    IDLE_TIMEOUT_OPTIONS: IDLE_TIMEOUT_OPTIONS,
    DEFAULT_IDLE_TIMEOUT_MINUTES: DEFAULT_IDLE_TIMEOUT_MINUTES,
    IDLE_WARNING_MS: IDLE_WARNING_MS,
    ACTIVITY_HEARTBEAT_INTERVAL_MS: ACTIVITY_HEARTBEAT_INTERVAL_MS,
    IDLE_ACTIVITY_STORAGE_KEY: IDLE_ACTIVITY_STORAGE_KEY,
    IDLE_LOGOUT_STORAGE_KEY: IDLE_LOGOUT_STORAGE_KEY,
    THEME_STORAGE_KEY: THEME_STORAGE_KEY,
    get: get,
    setCurrency: setCurrency,
    setIdleTimeout: setIdleTimeout,
    ensure: ensure,
    syncIdleTimeout: syncIdleTimeout,
    onChange: onChange,
  };
});
