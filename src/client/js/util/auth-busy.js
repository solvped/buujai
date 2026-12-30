/**
 * Scoped auth action busy state (045). Only one auth action may be in flight
 * at a time; templates and in-place button updates read the derived flags so
 * only the active action's button shows a spinner.
 */
define([], function () {
  'use strict';

  var ACTIONS = ['password', 'passkey', 'recovery', 'setup', 'unlock', 'create'];

  /**
   * @returns {{
   *   start: function(string): boolean,
   *   clear: function(): void,
   *   current: function(): string|null,
   *   isBusy: function(): boolean,
   *   is: function(string): boolean,
   *   flags: function(): Record<string, boolean>
   * }}
   */
  function create() {
    var active = null;

    function start(action) {
      if (active !== null) return false;
      if (ACTIONS.indexOf(action) === -1) return false;
      active = action;
      return true;
    }

    function clear() {
      active = null;
    }

    function current() {
      return active;
    }

    function isBusy() {
      return active !== null;
    }

    function is(action) {
      return active === action;
    }

    function flags() {
      return {
        passwordBusy: active === 'password',
        passkeyBusy: active === 'passkey',
        recoveryBusy: active === 'recovery',
        setupBusy: active === 'setup',
        unlockBusy: active === 'unlock',
        createBusy: active === 'create',
      };
    }

    return {
      start: start,
      clear: clear,
      current: current,
      isBusy: isBusy,
      is: is,
      flags: flags,
    };
  }

  return { ACTIONS: ACTIONS, create: create };
});
