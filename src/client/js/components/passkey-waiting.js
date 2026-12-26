/**
 * Shared passkey waiting overlay (023).
 *
 * A single `#passkey-waiting` status element on `document.body` is shown
 * whenever a WebAuthn ceremony is active. Calls are ref-counted so nested
 * wraps (caller flow + util/webauthn / step-up) stay visible until the
 * outermost ceremony finishes, then hide on success/cancel/error.
 */
define(function () {
  'use strict';

  var count = 0;
  /** @type {HTMLElement|null} */
  var element = null;

  function currentDocument() {
    if (typeof document !== 'undefined' && document) return document;
    if (typeof window !== 'undefined' && window && window.document) return window.document;
    return null;
  }

  function ensureElement() {
    var doc = currentDocument();
    if (!doc || !doc.body) return null;
    var existing = doc.getElementById ? doc.getElementById('passkey-waiting') : null;
    if (existing) {
      if (doc.body.lastElementChild !== existing) doc.body.appendChild(existing);
      element = existing;
      return element;
    }
    if (element && element.ownerDocument === doc && doc.body.contains(element)) return element;
    var el = doc.createElement('div');
    el.id = 'passkey-waiting';
    el.className = 'app-passkey-waiting d-none';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML =
      '<span id="passkey-waiting-spinner" class="spinner-border spinner-border-sm" aria-hidden="true"></span>' +
      '<div class="app-passkey-waiting-copy">' +
      '<div id="passkey-waiting-text">Waiting for your passkey\u2026</div>' +
      '<div id="passkey-waiting-hint">Complete the passkey prompt in your browser or device.</div>' +
      '</div>';
    doc.body.appendChild(el);
    element = el;
    return element;
  }

  function getElement() {
    var doc = currentDocument();
    var existing = doc && doc.getElementById ? doc.getElementById('passkey-waiting') : null;
    if (existing) {
      element = existing;
      return existing;
    }
    if (element && doc && element.ownerDocument === doc && doc.body && doc.body.contains(element)) {
      return element;
    }
    return null;
  }

  /** Increment the active ceremony count and show the overlay. */
  function show() {
    count += 1;
    var el = ensureElement();
    if (el) el.classList.remove('d-none');
  }

  /** Decrement the active ceremony count and hide at zero. */
  function hide() {
    count = Math.max(0, count - 1);
    if (count > 0) return;
    var el = getElement();
    if (el) el.classList.add('d-none');
  }

  /**
   * Run `fn` with the waiting overlay visible; always hides on sync throw,
   * rejection or success.
   * @template T
   * @param {() => T|Promise<T>} fn
   * @returns {T|Promise<T>}
   */
  function withWaiting(fn) {
    show();
    var result;
    try {
      result = fn();
    } catch (err) {
      hide();
      throw err;
    }
    if (result && typeof result.then === 'function') {
      return result.then(
        function (value) {
          hide();
          return value;
        },
        function (err) {
          hide();
          throw err;
        }
      );
    }
    hide();
    return result;
  }

  /** Whether the overlay is currently visible in the DOM. */
  function isVisible() {
    var el = getElement();
    return !!(el && !el.classList.contains('d-none'));
  }

  /** Reset module state and remove the overlay (tests). */
  function reset() {
    count = 0;
    var doc = currentDocument();
    var existing = doc && doc.getElementById ? doc.getElementById('passkey-waiting') : null;
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    if (element && element.parentNode) element.parentNode.removeChild(element);
    element = null;
  }

  return {
    show: show,
    hide: hide,
    withWaiting: withWaiting,
    isVisible: isVisible,
    reset: reset,
  };
});
