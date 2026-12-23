/**
 * Pure inactivity/idle math and storage helpers (spec 017). No DOM or timers.
 */
define(function () {
  'use strict';

  var IDLE_WARNING_MS = 60000;
  var ACTIVITY_HEARTBEAT_INTERVAL_MS = 10000;
  var IDLE_TIMEOUT_OPTIONS = [2, 5, 15, 30, 60, 240, 480];
  var DEFAULT_IDLE_TIMEOUT_MINUTES = 30;
  var IDLE_ACTIVITY_STORAGE_KEY = 'buujai.activity.v1';
  var IDLE_LOGOUT_STORAGE_KEY = 'buujai.idleLogout.v1';

  /**
   * @param {unknown} minutes
   * @returns {boolean} true for an allowed timeout (null = Never)
   */
  function isValidTimeout(minutes) {
    if (minutes === null) return true;
    return typeof minutes === 'number' && Number.isInteger(minutes) && IDLE_TIMEOUT_OPTIONS.indexOf(minutes) !== -1;
  }

  /**
   * @param {{lastActivityAt: number, now: number, timeoutMinutes: number|null, warningMs?: number}} input
   * @returns {{phase: 'active'|'warning'|'expired', remainingMs: number}}
   */
  function computeIdleState(input) {
    var source = input || {};
    var warningMs = source.warningMs === undefined ? IDLE_WARNING_MS : source.warningMs;
    var timeoutMinutes = source.timeoutMinutes;
    if (timeoutMinutes === null || timeoutMinutes === undefined) {
      return { phase: 'active', remainingMs: Infinity };
    }
    var timeoutMs = timeoutMinutes * 60000;
    var elapsed = Math.max(0, Number(source.now) - Number(source.lastActivityAt));
    var remainingMs = timeoutMs - elapsed;
    if (remainingMs > warningMs) return { phase: 'active', remainingMs: remainingMs };
    if (remainingMs > 0) return { phase: 'warning', remainingMs: remainingMs };
    return { phase: 'expired', remainingMs: 0 };
  }

  /**
   * @param {Storage|null} storage
   * @param {string} key
   * @returns {number|null}
   */
  function readNumber(storage, key) {
    if (!storage) return null;
    try {
      var raw = storage.getItem(key);
      if (raw === null || raw === undefined || raw === '') return null;
      var value = Number(raw);
      return Number.isFinite(value) ? value : null;
    } catch (err) {
      return null;
    }
  }

  /**
   * @param {Storage|null} storage
   * @param {string} key
   * @param {number} value
   * @returns {boolean}
   */
  function writeNumber(storage, key, value) {
    if (!storage) return false;
    try {
      storage.setItem(key, String(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  return {
    IDLE_WARNING_MS: IDLE_WARNING_MS,
    ACTIVITY_HEARTBEAT_INTERVAL_MS: ACTIVITY_HEARTBEAT_INTERVAL_MS,
    IDLE_TIMEOUT_OPTIONS: IDLE_TIMEOUT_OPTIONS,
    DEFAULT_IDLE_TIMEOUT_MINUTES: DEFAULT_IDLE_TIMEOUT_MINUTES,
    IDLE_ACTIVITY_STORAGE_KEY: IDLE_ACTIVITY_STORAGE_KEY,
    IDLE_LOGOUT_STORAGE_KEY: IDLE_LOGOUT_STORAGE_KEY,
    isValidTimeout: isValidTimeout,
    computeIdleState: computeIdleState,
    readNumber: readNumber,
    writeNumber: writeNumber,
  };
});
