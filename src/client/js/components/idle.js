/**
 * Client inactivity tracker (spec 017): document/window activity listeners,
 * throttled `POST /api/session/activity` heartbeats, static warning modal with
 * countdown, expiry callback, and cross-tab storage synchronisation.
 */
define(['../api', '../util/idle', 'bootstrap', './modal-history', 'hbs!templates/idle-warning-modal'], function (
  api,
  idleUtil,
  bootstrap,
  modalHistory,
  warningTpl
) {
  'use strict';

  var IDLE_WARNING_MS = idleUtil.IDLE_WARNING_MS;
  var ACTIVITY_HEARTBEAT_INTERVAL_MS = idleUtil.ACTIVITY_HEARTBEAT_INTERVAL_MS;
  var ACTIVITY_EVENTS = ['pointerdown', 'click', 'keydown', 'touchstart', 'scroll'];

  var state = {
    active: false,
    timeoutMinutes: idleUtil.DEFAULT_IDLE_TIMEOUT_MINUTES,
    lastActivityAt: 0,
    lastHeartbeatAt: null,
    lastActivityWriteAt: null,
    warningOpen: false,
    expired: false,
    intervalId: null,
    onExpire: null,
    clock: null,
    listenersAttached: false,
    doc: null,
    win: null,
    handlers: null,
    modal: null,
    modalEl: null,
    ownLogoutValue: null,
    activityUnsubscribe: null,
  };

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

  function now() {
    if (typeof state.clock === 'function') return Number(state.clock());
    return Date.now();
  }

  function updateCountdown(seconds) {
    if (!state.modalEl) return;
    var node = state.modalEl.querySelector('#idle-warning-countdown');
    if (node) node.textContent = String(seconds);
  }

  function closeWarning() {
    var modalEl = state.modalEl;
    var modal = state.modal;
    state.warningOpen = false;
    state.modalEl = null;
    state.modal = null;
    if (modal && typeof modal.hide === 'function') {
      try {
        modal.hide();
      } catch (err) {
        /* ignore */
      }
    }
    if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
  }

  function stay(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    var n = now();
    closeWarning();
    if (!state.active) return;
    state.lastActivityAt = n;
    state.lastActivityWriteAt = n;
    idleUtil.writeNumber(getStorage(), idleUtil.IDLE_ACTIVITY_STORAGE_KEY, n);
    state.lastHeartbeatAt = n;
    try {
      api.session.activity().catch(function () {});
    } catch (err) {
      /* ignore */
    }
    tick(n);
  }

  function openWarning(seconds) {
    var doc = getDocument();
    if (!doc || !doc.body) return;
    var holder = doc.createElement('div');
    holder.innerHTML = warningTpl({});
    var modalEl = holder.firstElementChild;
    if (!modalEl) return;
    doc.body.appendChild(modalEl);
    var modal = new bootstrap.Modal(modalEl, { backdrop: 'static', keyboard: false });
    state.modalEl = modalEl;
    state.modal = modal;
    state.warningOpen = true;
    updateCountdown(seconds);
    modalEl.addEventListener('hidden.bs.modal', function () {
      if (state.modalEl === modalEl) {
        state.warningOpen = false;
        state.modalEl = null;
        state.modal = null;
      }
      if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
    });
    var stayButton = modalEl.querySelector('#idle-stay-button');
    if (stayButton) stayButton.addEventListener('click', stay);
    modalHistory.attach(modalEl, modal);
    try {
      modal.show();
    } catch (err) {
      /* ignore */
    }
    if (stayButton && typeof stayButton.focus === 'function') {
      try {
        stayButton.focus();
      } catch (err) {
        /* ignore */
      }
    }
  }

  function expire(at) {
    if (state.expired) return;
    state.expired = true;
    var stamp = at === undefined ? now() : at;
    if (state.warningOpen) closeWarning();
    var callback = state.onExpire;
    detach();
    var value = String(stamp);
    state.ownLogoutValue = value;
    idleUtil.writeNumber(getStorage(), idleUtil.IDLE_LOGOUT_STORAGE_KEY, stamp);
    if (typeof callback === 'function') {
      try {
        callback({ remote: false, at: stamp });
      } catch (err) {
        /* ignore */
      }
    }
  }

  function tick(nowMs) {
    if (!state.active) return;
    if (state.timeoutMinutes === null) {
      if (state.warningOpen) closeWarning();
      return;
    }
    var n = nowMs === undefined ? now() : Number(nowMs);
    var computed = idleUtil.computeIdleState({
      lastActivityAt: state.lastActivityAt,
      now: n,
      timeoutMinutes: state.timeoutMinutes,
      warningMs: IDLE_WARNING_MS,
    });
    if (computed.phase === 'expired') {
      expire(n);
      return;
    }
    if (computed.phase === 'warning') {
      var seconds = Math.max(1, Math.ceil(computed.remainingMs / 1000));
      if (!state.warningOpen) openWarning(seconds);
      else updateCountdown(seconds);
      return;
    }
    if (state.warningOpen) closeWarning();
  }

  function recordActivity() {
    if (!state.active || state.warningOpen) return;
    if (state.timeoutMinutes === null) return;
    var n = now();
    state.lastActivityAt = n;
    if (state.lastActivityWriteAt === null || n - state.lastActivityWriteAt >= 1000) {
      idleUtil.writeNumber(getStorage(), idleUtil.IDLE_ACTIVITY_STORAGE_KEY, n);
      state.lastActivityWriteAt = n;
    }
    if (
      state.lastHeartbeatAt === null ||
      n - state.lastHeartbeatAt >= ACTIVITY_HEARTBEAT_INTERVAL_MS
    ) {
      state.lastHeartbeatAt = n;
      try {
        api.session.activity().catch(function () {});
      } catch (err) {
        /* ignore */
      }
    }
  }

  function handleStorage(event) {
    if (!state.active || !event) return;
    if (event.key === idleUtil.IDLE_ACTIVITY_STORAGE_KEY) {
      var stored = Number(event.newValue);
      if (!Number.isFinite(stored)) return;
      if (stored > state.lastActivityAt) {
        state.lastActivityAt = stored;
        if (state.warningOpen) {
          var computed = idleUtil.computeIdleState({
            lastActivityAt: state.lastActivityAt,
            now: now(),
            timeoutMinutes: state.timeoutMinutes,
            warningMs: IDLE_WARNING_MS,
          });
          if (computed.remainingMs > IDLE_WARNING_MS) closeWarning();
        }
      }
      tick(now());
      return;
    }
    if (event.key === idleUtil.IDLE_LOGOUT_STORAGE_KEY && event.newValue) {
      if (event.newValue === state.ownLogoutValue) return;
      state.expired = true;
      if (state.warningOpen) closeWarning();
      var callback = state.onExpire;
      detach();
      if (typeof callback === 'function') {
        try {
          callback({ remote: true, at: Number(event.newValue) || now() });
        } catch (err) {
          /* ignore */
        }
      }
    }
  }

  function attachListeners() {
    if (state.listenersAttached) return;
    var doc = getDocument();
    var win = getWindow();
    state.doc = doc;
    state.win = win;
    state.handlers = {
      activity: function () {
        recordActivity();
      },
      visibility: function () {
        var n = now();
        if (doc && doc.visibilityState === 'visible') recordActivity();
        tick(n);
      },
      focus: function () {
        recordActivity();
        tick(now());
      },
      hash: function () {
        recordActivity();
      },
      storage: function (event) {
        handleStorage(event);
      },
    };
    if (doc && doc.addEventListener) {
      ACTIVITY_EVENTS.forEach(function (name) {
        doc.addEventListener(name, state.handlers.activity, true);
      });
      doc.addEventListener('visibilitychange', state.handlers.visibility);
    }
    if (win && win.addEventListener) {
      win.addEventListener('focus', state.handlers.focus);
      win.addEventListener('hashchange', state.handlers.hash);
      win.addEventListener('storage', state.handlers.storage);
    }
    state.listenersAttached = true;
    state.activityUnsubscribe = api.onActivity(function () {
      recordActivity();
    });
  }

  function detach() {
    if (state.intervalId !== null && state.intervalId !== undefined) {
      clearInterval(state.intervalId);
      state.intervalId = null;
    }
    if (state.listenersAttached) {
      var doc = state.doc;
      var win = state.win;
      var handlers = state.handlers;
      if (doc && handlers && doc.removeEventListener) {
        ACTIVITY_EVENTS.forEach(function (name) {
          doc.removeEventListener(name, handlers.activity, true);
        });
        doc.removeEventListener('visibilitychange', handlers.visibility);
      }
      if (win && handlers && win.removeEventListener) {
        win.removeEventListener('focus', handlers.focus);
        win.removeEventListener('hashchange', handlers.hash);
        win.removeEventListener('storage', handlers.storage);
      }
      state.listenersAttached = false;
      state.doc = null;
      state.win = null;
      state.handlers = null;
    }
    if (typeof state.activityUnsubscribe === 'function') {
      try {
        state.activityUnsubscribe();
      } catch (err) {
        /* ignore */
      }
      state.activityUnsubscribe = null;
    } else {
      try {
        api.onActivity(null);
      } catch (err) {
        /* ignore */
      }
    }
    state.active = false;
  }

  /**
   * Start tracking inactivity for the current session.
   * @param {{timeoutMinutes: number|null, onExpire?: function({remote: boolean, at: number}): void}} opts
   */
  function start(opts) {
    var options = opts || {};
    if (state.active) detach();
    if (state.warningOpen) closeWarning();
    state.active = true;
    state.expired = false;
    state.timeoutMinutes = idleUtil.isValidTimeout(options.timeoutMinutes)
      ? options.timeoutMinutes
      : idleUtil.DEFAULT_IDLE_TIMEOUT_MINUTES;
    state.onExpire = typeof options.onExpire === 'function' ? options.onExpire : null;
    var n = now();
    state.lastActivityAt = n;
    state.lastActivityWriteAt = n;
    state.lastHeartbeatAt = null;
    state.ownLogoutValue = null;
    idleUtil.writeNumber(getStorage(), idleUtil.IDLE_ACTIVITY_STORAGE_KEY, n);
    attachListeners();
    var id = setInterval(function () {
      tick(now());
    }, 1000);
    if (id && typeof id.unref === 'function') id.unref();
    state.intervalId = id;
  }

  /** Stop tracking and detach listeners (no expiry callback). */
  function stop() {
    detach();
    state.onExpire = null;
    if (state.warningOpen) closeWarning();
  }

  /**
   * Change the active timeout without resetting activity (unless coming from
   * Never, which starts from the current time).
   * @param {number|null} minutes
   */
  function setTimeoutMinutes(minutes) {
    var next = idleUtil.isValidTimeout(minutes)
      ? minutes
      : idleUtil.DEFAULT_IDLE_TIMEOUT_MINUTES;
    var wasNever = state.timeoutMinutes === null;
    state.timeoutMinutes = next;
    if (!state.active) return;
    if (wasNever && next !== null) {
      var n = now();
      state.lastActivityAt = n;
      state.lastActivityWriteAt = n;
      idleUtil.writeNumber(getStorage(), idleUtil.IDLE_ACTIVITY_STORAGE_KEY, n);
    }
    if (next === null && state.warningOpen) closeWarning();
  }

  /**
   * Override the clock for deterministic tests (`null` restores Date.now).
   * @param {function(): number|null} fn
   */
  function setClock(fn) {
    state.clock = typeof fn === 'function' ? fn : null;
  }

  function getState() {
    return {
      active: state.active,
      timeoutMinutes: state.timeoutMinutes,
      lastActivityAt: state.lastActivityAt,
      lastHeartbeatAt: state.lastHeartbeatAt,
      warningOpen: state.warningOpen,
      expired: state.expired,
    };
  }

  return {
    IDLE_WARNING_MS: IDLE_WARNING_MS,
    start: start,
    stop: stop,
    recordActivity: recordActivity,
    setTimeoutMinutes: setTimeoutMinutes,
    tick: tick,
    setClock: setClock,
    getState: getState,
  };
});
