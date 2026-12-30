/**
 * Shared modal autofocus helper (020 / 020.1).
 *
 * Focuses a modal's primary typeable/choice field when it opens: the first
 * usable `[data-autofocus]` element, otherwise the first usable
 * text/select/textarea field in DOM order. Checkbox/radio-only and field-less
 * modals are a no-op.
 */
define(['./modal-history'], function (modalHistory) {
  'use strict';

  var AUTOFOCUS_ATTRIBUTE = 'data-autofocus';
  var TEXT_FIELD_SELECTOR =
    'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="color"]):not([type="file"]):not([type="range"]):not([type="checkbox"]):not([type="radio"]), select, textarea';

  function hasClass(node, name) {
    if (!node) return false;
    if (node.classList && typeof node.classList.contains === 'function') {
      return node.classList.contains(name);
    }
    if (typeof node.className === 'string') {
      return (' ' + node.className + ' ').indexOf(' ' + name + ' ') !== -1;
    }
    return false;
  }

  function hasHiddenAttribute(node) {
    if (!node) return false;
    if (typeof node.hasAttribute === 'function' && node.hasAttribute('hidden')) return true;
    if (node.hidden === true) return true;
    return false;
  }

  function isInlineHidden(node) {
    if (!node || !node.style) return false;
    var display = node.style.display;
    if ((display === undefined || display === '') && typeof node.style.getPropertyValue === 'function') {
      display = node.style.getPropertyValue('display');
    }
    return String(display).toLowerCase() === 'none';
  }

  /**
   * Whether an element can receive modal autofocus.
   * @param {Element|null} element
   * @param {Element|null} modalEl
   * @returns {boolean}
   */
  function isUsable(element, modalEl) {
    if (!element) return false;
    if (element.disabled === true) return false;
    if (typeof element.hasAttribute === 'function' && element.hasAttribute('disabled')) return false;

    var explicit = false;
    if (typeof element.hasAttribute === 'function') {
      explicit = element.hasAttribute(AUTOFOCUS_ATTRIBUTE);
    }
    var isButton = String(element.tagName || '').toUpperCase() === 'BUTTON';
    var current = element;
    while (current && current !== modalEl) {
      if (hasClass(current, 'modal-footer')) {
        // 039: a footer action button explicitly marked [data-autofocus]
        // (the session details Close button) is an intentional focus target.
        if (!(explicit && isButton)) return false;
      }
      if (hasHiddenAttribute(current)) return false;
      if (hasClass(current, 'd-none')) return false;
      if (isInlineHidden(current)) return false;
      current = current.parentElement || current.parentNode || null;
    }
    return true;
  }

  function queryAll(modalEl, selector) {
    if (!modalEl || typeof modalEl.querySelectorAll !== 'function') return [];
    var result = modalEl.querySelectorAll(selector);
    if (!result) return [];
    return Array.prototype.slice.call(result);
  }

  function firstUsable(modalEl, selector) {
    var elements = queryAll(modalEl, selector);
    for (var i = 0; i < elements.length; i++) {
      if (isUsable(elements[i], modalEl)) return elements[i];
    }
    return null;
  }

  /**
   * Resolve the modal field that should receive focus on open.
   * @param {Element|null} modalEl
   * @returns {Element|null}
   */
  function findTarget(modalEl) {
    if (!modalEl) return null;
    var target = firstUsable(modalEl, '[' + AUTOFOCUS_ATTRIBUTE + ']');
    if (target) return target;
    target = firstUsable(modalEl, TEXT_FIELD_SELECTOR);
    if (target) return target;
    return null;
  }

  /**
   * Focus the modal's primary field. Silent no-op when there is no target or
   * focus fails.
   * @param {Element|null} modalEl
   * @returns {Element|null}
   */
  function focus(modalEl) {
    var target = findTarget(modalEl);
    if (!target || typeof target.focus !== 'function') return null;
    try {
      try {
        target.focus({ preventScroll: true });
      } catch (err) {
        target.focus();
      }
      return target;
    } catch (err) {
      return null;
    }
  }

  /**
   * Show a Bootstrap modal and focus its primary field immediately and once
   * more when `shown.bs.modal` fires (real Bootstrap transitions can steal
   * focus while the modal is shown).
   * @param {{show: Function}|null} modal
   * @param {Element|null} modalEl
   * @returns {{show: Function}|null}
   */
  function show(modal, modalEl) {
    if (modal && modalEl) modalHistory.attach(modalEl, modal);
    if (modalEl && typeof modalEl.addEventListener === 'function') {
      var onShown = function () {
        if (typeof modalEl.removeEventListener === 'function') {
          modalEl.removeEventListener('shown.bs.modal', onShown);
        }
        focus(modalEl);
      };
      modalEl.addEventListener('shown.bs.modal', onShown);
    }
    if (modal && typeof modal.show === 'function') modal.show();
    focus(modalEl);
    return modal;
  }

  return {
    AUTOFOCUS_ATTRIBUTE: AUTOFOCUS_ATTRIBUTE,
    TEXT_FIELD_SELECTOR: TEXT_FIELD_SELECTOR,
    isUsable: isUsable,
    findTarget: findTarget,
    focus: focus,
    show: show,
  };
});
