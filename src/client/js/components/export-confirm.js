/**
 * Shared plaintext-export confirmation modal (`043`).
 *
 * Password accounts confirm with `api.session.verify({ password })`; passkey
 * accounts confirm with `stepUp.confirm({ purpose: 'export-data' })` (recovery
 * grants resolve without a prompt). Cancel/close/errors never call
 * `onConfirmed`.
 */
define([
  '../api',
  '../util/session',
  '../components/step-up',
  '../components/modal-focus',
  'bootstrap',
  'hbs!templates/export-confirm-modal',
], function (api, session, stepUp, modalFocus, bootstrap, exportConfirmTpl) {
  'use strict';

  var EXPORT_COPY = {
    csv: {
      title: 'Export transactions CSV',
      copy: 'This downloads a plaintext CSV file of all transactions. Keep it somewhere safe.',
    },
    backup: {
      title: 'Export backup',
      copy: 'This downloads a plaintext JSON backup of your transactions, tags, tagging rules and redaction rules. Keep it somewhere safe.',
    },
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function errorMessage(err) {
    var code = err && err.code;
    if (code === 'INVALID_PASSWORD') return 'Incorrect password';
    if (err && err.message) return String(err.message);
    return 'Could not confirm export';
  }

  /**
   * Open the shared export confirmation modal.
   * @param {{container: HTMLElement, kind: 'csv'|'backup', onConfirmed?: () => void}} opts
   * @returns {{modalEl: HTMLElement, modal: object}|null}
   */
  function confirm(opts) {
    var options = opts || {};
    var container = options.container;
    if (!container) return null;
    if (container.querySelector('#export-confirm-modal')) return null;

    var state = session.getState();
    var passkeyMode = !!(state && state.authMode === 'passkey');
    var email = state && state.user && state.user.email ? String(state.user.email) : '';
    var kindCopy = EXPORT_COPY[options.kind] || EXPORT_COPY.csv;

    var holder = document.createElement('div');
    holder.innerHTML = exportConfirmTpl({
      title: kindCopy.title,
      copy: kindCopy.copy,
      passkey: passkeyMode,
      email: email,
    });
    var modalEl = holder.firstElementChild;
    container.appendChild(modalEl);

    var modal = new bootstrap.Modal(modalEl, { backdrop: 'static', keyboard: false });
    var form = modalEl.querySelector('#export-confirm-form');
    var usernameInput = modalEl.querySelector('#export-username');
    var passwordInput = modalEl.querySelector('#export-password');
    var errorEl = modalEl.querySelector('#export-confirm-error');
    var cancelButton = modalEl.querySelector('#export-confirm-cancel');
    var closeButton = modalEl.querySelector('.btn-close');
    var submitButton = modalEl.querySelector('#export-confirm-submit');
    if (usernameInput) usernameInput.value = email;

    var closed = false;
    var closing = false;
    var busy = false;

    function setError(message) {
      if (!errorEl) return;
      if (message) {
        errorEl.textContent = message;
        errorEl.classList.remove('d-none');
      } else {
        errorEl.textContent = '';
        errorEl.classList.add('d-none');
      }
    }

    function renderSubmit() {
      if (!submitButton) return;
      if (busy) {
        submitButton.disabled = true;
        submitButton.innerHTML =
          '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>' +
          escapeHtml('Export');
        return;
      }
      submitButton.textContent = 'Export';
      if (passkeyMode) {
        submitButton.disabled = false;
      } else {
        submitButton.disabled = !passwordInput || passwordInput.value === '';
      }
    }

    function setBusy(nextBusy) {
      busy = nextBusy;
      if (cancelButton) cancelButton.disabled = busy;
      if (closeButton) closeButton.disabled = busy;
      if (passwordInput) passwordInput.disabled = busy;
      renderSubmit();
    }

    function cleanup() {
      if (closed) return;
      closed = true;
      if (typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('keydown', onKeyDown);
      }
      if (modalEl && modalEl.removeEventListener) {
        modalEl.removeEventListener('keydown', onKeyDown);
      }
      if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
    }

    function finalizeClose(after) {
      if (closed || closing) return;
      closing = true;
      var done = false;
      function run() {
        if (done) return;
        done = true;
        cleanup();
        if (typeof after === 'function') after();
      }
      if (modalEl && typeof modalEl.addEventListener === 'function') {
        modalEl.addEventListener('hidden.bs.modal', run);
      }
      if (modal && typeof modal.hide === 'function') {
        try {
          modal.hide();
        } catch (err) {
          run();
        }
      } else {
        run();
      }
    }

    function onKeyDown(event) {
      if (!event) return;
      var key = event.key;
      if (key !== 'Escape' && key !== 'Esc') return;
      if (closed) return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (busy) return;
      finalizeClose();
    }

    function handleSuccess() {
      if (closed) return;
      finalizeClose(options.onConfirmed);
    }

    function handleFailure(err) {
      if (closed) return;
      setBusy(false);
      setError(errorMessage(err));
    }

    function submit() {
      if (closed || busy) return;
      if (passkeyMode) {
        setError('');
        setBusy(true);
        var grantPromise;
        try {
          grantPromise = stepUp.confirm({ purpose: 'export-data' });
        } catch (err) {
          handleFailure(err);
          return;
        }
        Promise.resolve(grantPromise).then(handleSuccess, handleFailure);
        return;
      }
      var password = passwordInput ? passwordInput.value : '';
      if (password === '') return;
      setError('');
      setBusy(true);
      var verifyPromise;
      try {
        verifyPromise = api.session.verify({ password: password });
      } catch (err) {
        handleFailure(err);
        return;
      }
      Promise.resolve(verifyPromise).then(handleSuccess, handleFailure);
    }

    if (passwordInput) {
      passwordInput.addEventListener('input', function () {
        if (busy) return;
        renderSubmit();
      });
      passwordInput.addEventListener('change', function () {
        if (busy) return;
        renderSubmit();
      });
      passwordInput.addEventListener('keydown', function (event) {
        if (!event || event.key !== 'Enter') return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (!busy) submit();
      });
    }
    if (form) {
      form.addEventListener('submit', function (event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        submit();
      });
    }
    if (cancelButton) {
      cancelButton.addEventListener('click', function () {
        if (busy) return;
        finalizeClose();
      });
    }
    if (closeButton) {
      closeButton.addEventListener('click', function () {
        if (busy) return;
        finalizeClose();
      });
    }
    if (submitButton) {
      submitButton.addEventListener('click', function (event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        submit();
      });
    }
    if (modalEl && modalEl.addEventListener) {
      modalEl.addEventListener('keydown', onKeyDown);
      modalEl.addEventListener('click', function (event) {
        if (closed || busy) return;
        if (event && event.target === modalEl) finalizeClose();
      });
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('keydown', onKeyDown);
    }

    renderSubmit();
    modalFocus.show(modal, modalEl);
    return { modalEl: modalEl, modal: modal };
  }

  return { confirm: confirm };
});
