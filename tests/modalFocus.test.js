import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { Window } from 'happy-dom';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const modalFocus = loader.load('components/modal-focus');

function makeDoc(html) {
  const win = new Window();
  const document = win.document;
  document.body.innerHTML = html;
  return { win, document };
}

describe('020 modal-focus helper — unit acceptance', () => {
  test('exports the documented constants', () => {
    expect(modalFocus.AUTOFOCUS_ATTRIBUTE).toBe('data-autofocus');
    expect(modalFocus.TEXT_FIELD_SELECTOR).toBe(
      'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="color"]):not([type="file"]):not([type="range"]):not([type="checkbox"]):not([type="radio"]), select, textarea'
    );
    expect(modalFocus.CHECK_FIELD_SELECTOR).toBeUndefined();
  });

  test('findTarget prefers [data-autofocus] over a text input and checkbox', () => {
    const { document } = makeDoc(
      '<div id="modal">' +
        '<input id="check" type="checkbox">' +
        '<input id="text">' +
        '<select id="marked" data-autofocus><option>One</option></select>' +
        '</div>'
    );
    const modalEl = document.querySelector('#modal');
    expect(modalFocus.findTarget(modalEl)).toBe(document.querySelector('#marked'));
  });

  test('findTarget skips hidden fields and prefers text/select over checkbox', () => {
    const first = makeDoc(
      '<div id="modal">' +
        '<input id="check" type="checkbox">' +
        '<div class="d-none"><input id="hidden" /></div>' +
        '<input id="text" />' +
        '</div>'
    );
    const firstModal = first.document.querySelector('#modal');
    expect(modalFocus.findTarget(firstModal)).toBe(first.document.querySelector('#text'));

    const second = makeDoc(
      '<div id="modal">' +
        '<input id="check" type="checkbox">' +
        '<select id="select"><option>One</option></select>' +
        '</div>'
    );
    const secondModal = second.document.querySelector('#modal');
    expect(modalFocus.findTarget(secondModal)).toBe(second.document.querySelector('#select'));
  });

  test('findTarget returns null for checkbox/radio-only modals and non-fields', () => {
    const checkboxes = makeDoc(
      '<div id="modal">' +
        '<input id="first" type="checkbox" disabled>' +
        '<input id="second" type="checkbox">' +
        '</div>'
    );
    expect(modalFocus.findTarget(checkboxes.document.querySelector('#modal'))).toBeNull();

    const radioOnly = makeDoc('<div id="modal"><input type="radio" id="r"></div>');
    expect(modalFocus.findTarget(radioOnly.document.querySelector('#modal'))).toBeNull();

    const disabledText = makeDoc('<div id="modal"><input id="text" disabled /></div>');
    expect(modalFocus.findTarget(disabledText.document.querySelector('#modal'))).toBeNull();

    const hiddenOnly = makeDoc('<div id="modal"><input type="hidden" id="h"></div>');
    expect(modalFocus.findTarget(hiddenOnly.document.querySelector('#modal'))).toBeNull();

    const buttonsOnly = makeDoc(
      '<div id="modal">' +
        '<input type="button" value="A">' +
        '<input type="submit" value="B">' +
        '<button type="button">C</button>' +
        '</div>'
    );
    expect(modalFocus.findTarget(buttonsOnly.document.querySelector('#modal'))).toBeNull();
  });

  test('hidden ancestors are skipped but modal root aria-hidden is ignored', () => {
    const hiddenPanel = makeDoc(
      '<div id="modal">' +
        '<div id="panel" hidden><select id="select"><option>One</option></select></div>' +
        '<div class="d-none"><input id="d-none-input" /></div>' +
        '<div style="display: none"><input id="display-none-input" /></div>' +
        '<input id="visible" />' +
        '</div>'
    );
    expect(modalFocus.findTarget(hiddenPanel.document.querySelector('#modal'))).toBe(
      hiddenPanel.document.querySelector('#visible')
    );

    const ariaRoot = makeDoc(
      '<div id="modal" aria-hidden="true">' +
        '<input id="remember" type="checkbox">' +
        '<input id="typed" />' +
        '</div>'
    );
    const ariaModal = ariaRoot.document.querySelector('#modal');
    expect(modalFocus.findTarget(ariaModal)).toBe(ariaRoot.document.querySelector('#typed'));
  });

  test('elements inside .modal-footer are not usable', () => {
    const { document } = makeDoc(
      '<div id="modal">' +
        '<div class="modal-footer"><input id="footer-input" data-autofocus /></div>' +
        '<input id="body-input" />' +
        '</div>'
    );
    expect(modalFocus.findTarget(document.querySelector('#modal'))).toBe(document.querySelector('#body-input'));
  });

  test('show() focuses immediately, refocuses once on shown.bs.modal and removes the listener', () => {
    const { win, document } = makeDoc(
      '<div id="modal"><input id="field" /></div><button id="other">Other</button>'
    );
    const modalEl = document.querySelector('#modal');
    const field = document.querySelector('#field');
    const other = document.querySelector('#other');

    let showCalls = 0;
    let focusCalls = 0;
    const originalFocus = field.focus.bind(field);
    field.focus = function (options) {
      focusCalls++;
      return originalFocus(options);
    };
    const modal = {
      show() {
        showCalls++;
        modalEl.classList.add('show');
      },
    };

    modalFocus.show(modal, modalEl);
    expect(showCalls).toBe(1);
    expect(focusCalls).toBe(1);
    expect(document.activeElement).toBe(field);

    other.focus();
    expect(document.activeElement).toBe(other);
    modalEl.dispatchEvent(new win.Event('shown.bs.modal'));
    expect(focusCalls).toBe(2);
    expect(document.activeElement).toBe(field);

    other.focus();
    modalEl.dispatchEvent(new win.Event('shown.bs.modal'));
    expect(focusCalls).toBe(2);
    expect(document.activeElement).toBe(other);
  });

  test('focus() and show() are safe no-ops without targets, elements or documents', () => {
    const { document } = makeDoc('<div id="modal"><button id="btn">Go</button></div>');
    const modalEl = document.querySelector('#modal');
    expect(modalFocus.focus(modalEl)).toBeNull();
    const checkboxOnly = makeDoc('<div id="modal"><input id="check" type="checkbox" /></div>');
    expect(modalFocus.focus(checkboxOnly.document.querySelector('#modal'))).toBeNull();
    expect(checkboxOnly.document.activeElement).not.toBe(checkboxOnly.document.querySelector('#check'));
    expect(modalFocus.focus(null)).toBeNull();
    expect(() => modalFocus.focus(undefined)).not.toThrow();

    const throwing = makeDoc('<div id="modal"><input id="field" data-autofocus /></div>');
    const throwEl = throwing.document.querySelector('#field');
    throwEl.focus = function () {
      throw new Error('detached');
    };
    expect(modalFocus.focus(throwing.document.querySelector('#modal'))).toBeNull();

    let shown = false;
    const modal = { show() { shown = true; } };
    expect(modalFocus.show(modal, null)).toBe(modal);
    expect(shown).toBe(true);
    expect(modalFocus.show(null, null)).toBeNull();
  });
});
