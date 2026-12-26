/**
 * Shared "Delete encrypted data" modal (021/023): legacy password-confirmed
 * (email + password) or passkey step-up confirmed (no password fields).
 */
define(
  [
    'bootstrap',
    './modal-focus',
    './step-up',
    './vault',
    'hbs!templates/vault-reset-modal',
  ],
  function (bootstrap, modalFocus, stepUp, vault, template) {
    'use strict';

    /**
     * @param {{container?: Element, passkey?: boolean, prefilledEmail?: string, onReset?: Function}} opts
     * @returns {{modalEl: Element, modal: object}|null}
     */
    function open(opts) {
      var options = opts || {};
      var container = options.container || document.body;
      if (!container) return null;
      var passkey = !!options.passkey;
      var holder = document.createElement('div');
      holder.innerHTML = template({
        email: options.prefilledEmail || '',
        passkey: passkey,
      });
      var modalEl = holder.firstElementChild;
      container.appendChild(modalEl);
      var modal = new bootstrap.Modal(modalEl);
      modalEl.addEventListener('hidden.bs.modal', function () {
        if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
      });

      var emailInput = modalEl.querySelector('#vault-reset-email');
      var passwordInput = modalEl.querySelector('#vault-reset-password');
      var errorBox = modalEl.querySelector('#vault-reset-error');
      var cancel = modalEl.querySelector('#vault-reset-cancel');
      var confirm = modalEl.querySelector('#vault-reset-confirm');
      var busy = false;

      function setError(message) {
        if (!errorBox) return;
        if (message) {
          errorBox.textContent = message;
          errorBox.classList.remove('d-none');
        } else {
          errorBox.textContent = '';
          errorBox.classList.add('d-none');
        }
      }

      function updateConfirm() {
        if (!confirm) return;
        if (passkey) {
          confirm.disabled = busy;
          return;
        }
        var hasEmail = !!(emailInput && emailInput.value.trim() !== '');
        var hasPassword = !!(passwordInput && passwordInput.value !== '');
        confirm.disabled = busy || !hasEmail || !hasPassword;
      }

      function setBusy(nextBusy) {
        busy = nextBusy;
        if (!confirm) return;
        if (nextBusy) {
          confirm.disabled = true;
          confirm.innerHTML =
            '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Delete encrypted data';
        } else {
          confirm.textContent = 'Delete encrypted data';
          updateConfirm();
        }
      }

      if (emailInput) {
        emailInput.addEventListener('input', updateConfirm);
        emailInput.addEventListener('change', updateConfirm);
      }
      if (passwordInput) {
        passwordInput.addEventListener('input', updateConfirm);
        passwordInput.addEventListener('change', updateConfirm);
      }
      updateConfirm();

      if (cancel) {
        cancel.addEventListener('click', function () {
          if (!busy) modal.hide();
        });
      }

      if (confirm) {
        confirm.addEventListener('click', function () {
          if (busy || confirm.disabled) return;
          setError('');
          setBusy(true);
          var promise;
          if (passkey) {
            promise = stepUp.confirm({ purpose: 'vault-reset' }).then(function (grant) {
              return vault.resetPasskey(stepUp.tokenPayload(grant));
            });
          } else {
            var email = emailInput ? emailInput.value.trim() : '';
            var password = passwordInput ? passwordInput.value : '';
            promise = vault.reset(email, password);
          }
          promise
            .then(function () {
              busy = false;
              var callback = options.onReset;
              if (modal && typeof modal.hide === 'function') modal.hide();
              if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
              if (typeof callback === 'function') callback();
            })
            .catch(function (err) {
              setBusy(false);
              setError(err && err.message ? err.message : 'Could not delete encrypted data');
            });
        });
      }

      modalFocus.show(modal, modalEl);
      return { modalEl: modalEl, modal: modal };
    }

    return { open: open };
  }
);
