/**
 * Client-side session state.
 *
 * Single source of truth for "is the user signed in / does setup exist yet".
 * The router guard reads `state`; `refresh()` asks `GET /api/session` at boot.
 */
define(['../api'], function (api) {
  'use strict';

  var state = {
    user: null,
    authenticated: false,
    setupRequired: false,
    loaded: false,
    expiresAt: null,
    notice: null,
    vaultExists: false,
    migrationRequired: false,
    forgotten: false,
  };

  var SESSION_CHECK_INTERVAL_MS = 60000;

  /** @type {Array<function(object): void>} */
  var listeners = [];

  function emit() {
    listeners.forEach(function (fn) {
      try {
        fn(state);
      } catch (err) {
        /* listener errors must not break state updates */
      }
    });
  }

  /**
   * @returns {object} the current session state
   */
  function getState() {
    return state;
  }

  /**
   * Fetch `GET /api/session` and update the local state.
   * @returns {Promise<object>}
   */
  function refresh() {
    return api.session.get().then(function (data) {
      state.user = data && data.user ? data.user : null;
      state.authenticated = !!(data && data.authenticated);
      state.setupRequired = !!(data && data.setupRequired);
      state.expiresAt = data && data.expiresAt ? data.expiresAt : null;
      state.vaultExists = !!(data && data.vaultExists);
      state.migrationRequired = !!(data && data.migrationRequired);
      state.forgotten = !!(data && data.forgotten);
      state.loaded = true;
      emit();
      return state;
    });
  }

  /**
   * Record a successful setup/login without another round-trip.
   * @param {{id: number, email: string, createdAt?: string}} user
   * @param {string|null} expiresAt
   */
  function setUser(user, expiresAt) {
    state.user = user || null;
    state.authenticated = !!user;
    state.setupRequired = false;
    state.expiresAt = expiresAt || null;
    state.forgotten = false;
    state.loaded = true;
    emit();
  }

  /**
   * Update the non-secret vault status flags returned by GET /api/session.
   * @param {{vaultExists?: boolean, migrationRequired?: boolean}} flags
   */
  function setVaultFlags(flags) {
    var source = flags || {};
    if (source.vaultExists !== undefined) state.vaultExists = !!source.vaultExists;
    if (source.migrationRequired !== undefined) state.migrationRequired = !!source.migrationRequired;
    emit();
  }

  /** Clear the in-memory user (logout or session expiry). Vault flags remain. */
  function clear() {
    state.user = null;
    state.authenticated = false;
    state.expiresAt = null;
    state.forgotten = false;
    emit();
  }

  /** @param {string|null} message */
  function setNotice(message) {
    state.notice = message || null;
  }

  function clearNotice() {
    state.notice = null;
  }

  /**
   * @param {function(object): void} fn
   * @returns {function(): void} unsubscribe
   */
  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      listeners = listeners.filter(function (listener) {
        return listener !== fn;
      });
    };
  }

  return {
    SESSION_CHECK_INTERVAL_MS: SESSION_CHECK_INTERVAL_MS,
    getState: getState,
    refresh: refresh,
    setUser: setUser,
    setVaultFlags: setVaultFlags,
    clear: clear,
    setNotice: setNotice,
    clearNotice: clearNotice,
    subscribe: subscribe,
  };
});
