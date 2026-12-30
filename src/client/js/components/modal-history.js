/**
 * Browser-history integration for Bootstrap modals (044).
 *
 * Every modal shown through `modalFocus.show()` (and the idle warning modal)
 * pushes a same-URL history sentinel carrying a `__buujaiModal` token. Browser
 * Back pops the sentinel and closes a dismissible modal without changing the
 * route; closing a modal via its own controls removes the sentinel with one
 * guarded `history.back()`. Static-backdrop modals refuse Back by re-arming
 * the sentinel, and any `hashchange` cleans up tracked modals and leftover
 * backdrop/body classes.
 */
define(function () {
  'use strict';

  var MODAL_STATE_KEY = '__buujaiModal';

  /** @type {Array<{token: string, modalEl: Element, modal: object, dismissible: boolean, closedByHistory: boolean, closedByRoute: boolean, closed: boolean}>} */
  var entries = [];
  /** @type {WeakMap<Element, object>|null} */
  var tracked = typeof WeakMap === 'function' ? new WeakMap() : null;
  var suppressNextPop = 0;
  var tokenSeq = 0;
  var listeners = null;

  function getWindow() {
    return typeof window !== 'undefined' && window ? window : null;
  }

  function getDocument(win) {
    if (win && win.document) return win.document;
    return typeof document !== 'undefined' && document ? document : null;
  }

  /**
   * Whether a value is a plain object suitable for preserving history state.
   * @param {unknown} value
   * @returns {boolean}
   */
  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  /**
   * Build a history state that preserves plain-object keys and adds the token.
   * @param {unknown} existing
   * @param {string} token
   * @returns {object}
   */
  function stateWithToken(existing, token) {
    var next = {};
    if (isPlainObject(existing)) {
      Object.keys(existing).forEach(function (key) {
        next[key] = existing[key];
      });
    }
    next[MODAL_STATE_KEY] = token;
    return next;
  }

  function nextToken() {
    tokenSeq += 1;
    return 'buujai-modal-' + Date.now().toString(36) + '-' + tokenSeq;
  }

  /**
   * Push a same-URL sentinel history entry carrying `token`.
   * @param {Window} win
   * @param {string} token
   * @returns {boolean}
   */
  function pushSentinel(win, token) {
    if (!win || !win.history || typeof win.history.pushState !== 'function') return false;
    var next = stateWithToken(win.history.state, token);
    try {
      win.history.pushState(next, '', win.location.href);
      return true;
    } catch (err) {
      return false;
    }
  }

  function removeEntry(entry) {
    var index = entries.indexOf(entry);
    if (index !== -1) entries.splice(index, 1);
  }

  function releaseEntry(entry) {
    removeEntry(entry);
    if (tracked && entry && entry.modalEl) {
      if (tracked.get(entry.modalEl) === entry) tracked.delete(entry.modalEl);
    }
  }

  /**
   * Remove any modal backdrop left in the DOM and the body scroll lock.
   * @param {Document|null} doc
   */
  function cleanupBackdrops(doc) {
    if (!doc) return;
    if (typeof doc.querySelectorAll === 'function') {
      var backdrops = doc.querySelectorAll('.modal-backdrop');
      Array.prototype.forEach.call(backdrops || [], function (node) {
        if (node && node.parentNode) node.parentNode.removeChild(node);
      });
    }
    if (doc.body && doc.body.classList) doc.body.classList.remove('modal-open');
  }

  /**
   * Drop entries whose modal element has been detached from the document
   * without firing `hidden.bs.modal`.
   * @param {Document|null} doc
   */
  function pruneDetached(doc) {
    for (var i = entries.length - 1; i >= 0; i--) {
      var entry = entries[i];
      var modalEl = entry && entry.modalEl;
      var detached = false;
      if (!modalEl) detached = true;
      else if (modalEl.isConnected === false) detached = true;
      else if (doc && typeof doc.contains === 'function' && !doc.contains(modalEl)) detached = true;
      if (detached) {
        entry.closed = true;
        releaseEntry(entry);
      }
    }
  }

  /**
   * Hide a tracked modal. If Bootstrap ignores `hide()` because the show
   * transition is still running, retry once the modal has finished showing.
   * @param {object} entry
   */
  function hideEntryModal(entry) {
    if (!entry || !entry.modal || typeof entry.modal.hide !== 'function') return;
    try {
      entry.modal.hide();
    } catch (err) {
      return;
    }
    var stillShown = false;
    try {
      stillShown = entry.modal._isShown === true || entry.modal.shown === true;
    } catch (err) {
      stillShown = false;
    }
    if (!stillShown || entry.retryShown) return;
    if (!entry.modalEl || typeof entry.modalEl.addEventListener !== 'function') return;
    var retry = function () {
      if (typeof entry.modalEl.removeEventListener === 'function') {
        entry.modalEl.removeEventListener('shown.bs.modal', retry);
      }
      entry.retryShown = null;
      if (entry.modal && typeof entry.modal.hide === 'function') {
        try {
          entry.modal.hide();
        } catch (err) {
          /* ignore */
        }
      }
    };
    entry.retryShown = retry;
    entry.modalEl.addEventListener('shown.bs.modal', retry);
  }

  function handleHidden(entry) {
    if (!entry || entry.closed) {
      releaseEntry(entry);
      return;
    }
    entry.closed = true;
    releaseEntry(entry);
    if (entry.closedByHistory || entry.closedByRoute) return;
    var win = entry.win || getWindow();
    if (!win || !win.history) return;
    var state = win.history.state;
    if (!isPlainObject(state) || state[MODAL_STATE_KEY] !== entry.token) return;
    suppressNextPop += 1;
    try {
      win.history.back();
    } catch (err) {
      suppressNextPop = Math.max(0, suppressNextPop - 1);
    }
  }

  function handlePopState(win) {
    if (suppressNextPop > 0) {
      suppressNextPop -= 1;
      return;
    }
    var doc = getDocument(win);
    pruneDetached(doc);
    if (entries.length === 0) return;
    var entry = entries[entries.length - 1];
    if (!entry) return;
    if (entry.dismissible) {
      entry.closedByHistory = true;
      entry.closed = true;
      releaseEntry(entry);
      hideEntryModal(entry);
      return;
    }
    // Static-backdrop modal: keep it open and restore the top-of-history guard.
    pushSentinel(win, entry.token);
  }

  function handleHashChange(win) {
    var doc = getDocument(win);
    var list = entries.slice();
    for (var i = list.length - 1; i >= 0; i--) {
      var entry = list[i];
      if (!entry || entry.closed) continue;
      entry.closedByRoute = true;
      entry.closed = true;
      releaseEntry(entry);
      hideEntryModal(entry);
    }
    cleanupBackdrops(doc);
  }

  function ensureListeners(win) {
    if (!win || typeof win.addEventListener !== 'function') return;
    if (listeners && listeners.win === win) return;
    if (listeners && listeners.win && typeof listeners.win.removeEventListener === 'function') {
      listeners.win.removeEventListener('popstate', listeners.popstate);
      listeners.win.removeEventListener('hashchange', listeners.hashchange);
    }
    var popstate = function () {
      handlePopState(win);
    };
    var hashchange = function () {
      handleHashChange(win);
    };
    win.addEventListener('popstate', popstate);
    win.addEventListener('hashchange', hashchange);
    listeners = { win: win, popstate: popstate, hashchange: hashchange };
  }

  /**
   * Track an opening modal: push a history sentinel for it (once per open)
   * and bind popstate/hashchange + hidden.bs.modal handling.
   * @param {Element} modalEl the `.modal` root element
   * @param {{show: Function, hide: Function}} modal Bootstrap modal instance
   * @returns {boolean} true when tracked (false for invalid input/already-tracked)
   */
  function attach(modalEl, modal) {
    if (!modalEl || !modal || typeof modal.show !== 'function' || typeof modal.hide !== 'function') {
      return false;
    }
    if (!modalEl.getAttribute || typeof modalEl.addEventListener !== 'function') return false;
    var win = getWindow();
    if (!win || !win.history || typeof win.history.pushState !== 'function') return false;
    ensureListeners(win);

    var existing = tracked ? tracked.get(modalEl) : null;
    if (existing && entries.indexOf(existing) !== -1 && !existing.closed) return false;

    var token = nextToken();
    var dismissible = modalEl.getAttribute('data-bs-backdrop') !== 'static';
    if (!pushSentinel(win, token)) return false;

    var entry = {
      token: token,
      modalEl: modalEl,
      modal: modal,
      dismissible: dismissible,
      closedByHistory: false,
      closedByRoute: false,
      closed: false,
      win: win,
      onHidden: null,
    };
    var onHidden = function () {
      if (typeof modalEl.removeEventListener === 'function') {
        modalEl.removeEventListener('hidden.bs.modal', onHidden);
        if (entry.retryShown) {
          modalEl.removeEventListener('shown.bs.modal', entry.retryShown);
          entry.retryShown = null;
        }
      }
      handleHidden(entry);
    };
    entry.onHidden = onHidden;
    entries.push(entry);
    if (tracked) tracked.set(modalEl, entry);
    modalEl.addEventListener('hidden.bs.modal', onHidden);
    return true;
  }

  // Install listeners at module evaluation so modal cleanup runs before the
  // router's own `hashchange` listener.
  ensureListeners(getWindow());

  return { attach: attach };
});
