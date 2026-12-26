/**
 * Auth views: `#/login` and `#/setup` with zero-knowledge promotion, Secret
 * Key entry, mandatory recovery-kit modal and legacy migration orchestration.
 */
define(
  [
    '../api',
    '../util/crypto',
    '../util/format',
    '../util/session',
    '../util/toast',
    '../components/vault',
    '../components/account-settings',
    '../components/recovery-kit',
    '../components/device-key-store',
    '../components/modal-focus',
    'bootstrap',
    'hbs!templates/partials/source-link',
    'hbs!templates/partials/auth-hero',
    'hbs!templates/login',
    'hbs!templates/setup',
    'hbs!templates/recovery-kit-modal',
    'hbs!templates/vault-reset-modal',
  ],
  function (
    api,
    crypto,
    format,
    session,
    toast,
    vault,
    accountSettings,
    recoveryKit,
    deviceKeyStore,
    modalFocus,
    bootstrap,
    sourceLinkTpl,
    authHeroTpl,
    loginTpl,
    setupTpl,
    recoveryKitTpl,
    resetModalTpl
  ) {
    'use strict';

    /** @type {HTMLElement|null} */
    var el = null;
    var mode = 'login';
    var busy = false;
    var error = null;
    var resetLinkVisible = false;
    /** @type {object|null} */
    var recovery = null;

    function mount(container) {
      el = container;
      var hash = window.location.hash || '';
      mode = hash.indexOf('#/setup') === 0 ? 'setup' : 'login';
      busy = false;
      error = null;
      resetLinkVisible = false;
      recovery = null;
      render();
    }

    function unmount() {
      el = null;
      recovery = null;
    }

    /**
     * Turn a `next` query value into a safe internal hash, or `#/`.
     * @param {string} raw
     * @returns {string}
     */
    function safeNext(raw) {
      var value = String(raw || '');
      if (value.charAt(0) === '#') value = value.slice(1);
      if (value.charAt(0) !== '/') return '#/';
      if (value.charAt(1) === '/') return '#/';
      var path = value.split('?')[0];
      if (path === '/login' || path === '/setup') return '#/';
      return '#' + value;
    }

    function readNext() {
      var hash = window.location.hash || '';
      var queryIndex = hash.indexOf('?');
      if (queryIndex === -1) return '#/';
      var params = new URLSearchParams(hash.slice(queryIndex + 1));
      return safeNext(params.get('next') || '');
    }

    function showSecretKeyField() {
      if (mode !== 'login') return false;
      var state = session.getState();
      return !!state.vaultExists && !vault.hasTrustedDevice();
    }

    function render() {
      if (!el) return;
      var state = session.getState();
      var view = {
        busy: busy,
        error: error,
        notice: mode === 'login' ? state.notice : null,
        showSecretKey: showSecretKeyField(),
        rememberSupported: deviceKeyStore.isSupported(),
        resetLinkVisible: mode === 'login' && resetLinkVisible,
        showZk: mode === 'login',
      };
      el.innerHTML = (mode === 'setup' ? setupTpl : loginTpl)(view);
      bind();
    }

    function bind() {
      var form = el.querySelector(mode === 'setup' ? '#setup-form' : '#login-form');
      if (form) {
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          submit();
        });
      }
      var button = el.querySelector(mode === 'setup' ? '#setup-submit' : '#login-submit');
      if (button) {
        button.addEventListener('click', function (event) {
          event.preventDefault();
          submit();
        });
      }
      var resetLink = el.querySelector('#login-reset-data');
      if (resetLink) resetLink.addEventListener('click', openResetModal);
    }

    function codePointLength(value) {
      return Array.from(String(value === undefined || value === null ? '' : value)).length;
    }

    function fail(message) {
      error = message;
      busy = false;
      render();
    }

    function submit() {
      if (busy || !el) return;
      var emailInput = el.querySelector(mode === 'setup' ? '#setup-email' : '#login-email');
      var passwordInput = el.querySelector(mode === 'setup' ? '#setup-password' : '#login-password');
      var email = emailInput ? emailInput.value : '';
      var password = passwordInput ? passwordInput.value : '';
      error = null;

      if (mode === 'setup') {
        var confirmInput = el.querySelector('#setup-password-confirm');
        var confirm = confirmInput ? confirmInput.value : '';
        if (String(email).trim() === '') {
          fail('Email is required');
          return;
        }
        if (password !== confirm) {
          fail('Passwords do not match');
          return;
        }
        if (codePointLength(password) < 15) {
          fail('Password must be at least 15 characters');
          return;
        }
        var currencyInput = el.querySelector('#setup-currency');
        var currency =
          currencyInput && format.isSupportedCurrency(currencyInput.value)
            ? currencyInput.value
            : format.DEFAULT_CURRENCY;
        submitSetup(email, password, currency);
        return;
      }

      var showSecret = showSecretKeyField();
      var canonicalSecretKey = null;
      if (showSecret) {
        var secretInput = el.querySelector('#login-secret-key');
        try {
          canonicalSecretKey = crypto.normalizeSecretKey(secretInput ? secretInput.value : '');
        } catch (err) {
          fail(err.message || 'Secret Key must be 32 hexadecimal characters.');
          return;
        }
      }
      var rememberInput = el.querySelector('#login-remember-device');
      var rememberDevice =
        showSecret &&
        deviceKeyStore.isSupported() &&
        rememberInput &&
        !rememberInput.disabled &&
        !!rememberInput.checked;
      submitLogin(email, password, canonicalSecretKey, rememberDevice);
    }

    function browserUserAgent() {
      try {
        if (typeof navigator !== 'undefined' && navigator && typeof navigator.userAgent === 'string') {
          return navigator.userAgent.slice(0, 512);
        }
      } catch (err) {
        /* ignore */
      }
      return '';
    }

    function submitSetup(email, password, currency) {
      busy = true;
      resetLinkVisible = false;
      render();
      api.session
        .setup({ email: email, password: password, userAgent: browserUserAgent() })
        .then(function (data) {
          var user = data && data.user ? data.user : null;
          var accountEmail = user && user.email ? user.email : email;
          return vault.prepareCreate(password, accountEmail).then(function (result) {
            busy = false;
            var idleTimeoutMinutes = data && data.idleTimeoutMinutes !== undefined ? data.idleTimeoutMinutes : 30;
            openRecoveryKitModal(
              Object.assign({ status: 'create' }, result),
              function () {
                accountSettings
                  .ensure({ currency: currency || format.DEFAULT_CURRENCY, idleTimeoutMinutes: 30 })
                  .catch(function () {});
                session.setUser(user, data ? data.expiresAt : null, idleTimeoutMinutes);
                session.clearNotice();
                window.location.hash = readNext();
              },
              { initialSettings: { currency: currency || format.DEFAULT_CURRENCY, idleTimeoutMinutes: 30 } }
            );
          });
        })
        .catch(function (err) {
          busy = false;
          error = err && err.message ? err.message : 'Something went wrong';
          render();
        });
    }

    function submitLogin(email, password, secretKey, rememberDevice) {
      busy = true;
      resetLinkVisible = false;
      render();
      var loginData = null;
      api.session
        .login({ email: email, password: password, userAgent: browserUserAgent() })
        .then(function (data) {
          loginData = data;
          var user = data && data.user ? data.user : null;
          var accountEmail = user && user.email ? user.email : email;
          return vault.afterLogin(password, {
            secretKey: secretKey,
            rememberDevice: rememberDevice,
            email: accountEmail,
          });
        })
        .then(function (result) {
          busy = false;
          var user = loginData && loginData.user ? loginData.user : null;
          var idleTimeoutMinutes =
            loginData && loginData.idleTimeoutMinutes !== undefined ? loginData.idleTimeoutMinutes : 30;
          if (result.status === 'ready') {
            session.setUser(user, loginData ? loginData.expiresAt : null, idleTimeoutMinutes);
            session.clearNotice();
            window.location.hash = readNext();
            return;
          }
          if (result.status === 'corrupt' || result.status === 'unsupported') {
            session.setUser(user, loginData ? loginData.expiresAt : null, idleTimeoutMinutes);
            session.clearNotice();
            window.location.hash = readNext();
            return;
          }
          if (result.status === 'create' || result.status === 'migration') {
            openRecoveryKitModal(
              result,
              function (commitResult) {
                session.setUser(user, loginData ? loginData.expiresAt : null, idleTimeoutMinutes);
                session.clearNotice();
                if (result.status === 'migration' && (result.legacyRulesSkipped || (commitResult && commitResult.legacyRulesSkipped))) {
                  toast.show('Legacy redaction rules could not be decrypted and were skipped.');
                }
                window.location.hash = readNext();
              },
              result.status === 'create'
                ? { initialSettings: { currency: format.DEFAULT_CURRENCY, idleTimeoutMinutes: 30 } }
                : null
            );
            return;
          }
          busy = false;
          error = 'Something went wrong';
          render();
        })
        .catch(function (err) {
          busy = false;
          var code = err && err.code;
          if (code === 'UNLOCK_FAILED' || code === 'INVALID_SECRET_KEY') {
            busy = false;
            error = 'Incorrect password or Secret Key.';
            resetLinkVisible = true;
            return api.session
              .logout()
              .catch(function () {})
              .then(function () {
                session.clear();
                busy = false;
                render();
              });
          }
          if (code === 'CRYPTO_UNAVAILABLE') {
            var cryptoMessage =
              err.message || 'Encryption is not available in this browser (WebCrypto missing)';
            return api.session
              .logout()
              .catch(function () {})
              .then(function () {
                session.clear();
                busy = false;
                error = cryptoMessage;
                resetLinkVisible = false;
                render();
              });
          }
          if ((code === 'DATA_CORRUPT' || code === 'VAULT_CORRUPT') && loginData) {
            session.setUser(
              loginData.user || null,
              loginData.expiresAt || null,
              loginData.idleTimeoutMinutes
            );
            session.clearNotice();
            window.location.hash = readNext();
            return;
          }
          var message = err && err.message ? err.message : 'Something went wrong';
          if (loginData) {
            return api.session
              .logout()
              .catch(function () {})
              .then(function () {
                session.clear();
                busy = false;
                error = message;
                resetLinkVisible = false;
                render();
              });
          }
          busy = false;
          error = message;
          render();
        });
    }

    function removeModal(modalEl) {
      if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
    }

    function showModalError(modalEl, message) {
      var box = modalEl.querySelector('#recovery-kit-error');
      if (!box) return;
      box.textContent = message || '';
      if (message) box.classList.remove('d-none');
      else box.classList.add('d-none');
    }

    function setConfirmBusy(modalEl, isBusy) {
      var confirm = modalEl.querySelector('#recovery-kit-confirm');
      if (!confirm) return;
      confirm.disabled = !!isBusy;
      if (isBusy) {
        confirm.innerHTML =
          '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Continue';
      } else {
        confirm.textContent = 'Continue';
      }
    }

    function openRecoveryKitModal(result, onCommitted, commitOptions) {
      if (!el) return;
      var email = result.email || vault.getEmail() || '';
      var formatted = result.secretKeyFormatted || vault.getSecretKeyFormatted() || '';
      var secretKey = result.secretKey || vault.getSecretKey() || formatted;
      var current = {
        kind: result.status,
        email: email,
        secretKey: secretKey,
        secretKeyFormatted: formatted,
        legacyRulesSkipped: !!result.legacyRulesSkipped,
        downloaded: false,
        busy: false,
        modalEl: null,
        modal: null,
        onCommitted: onCommitted,
      };
      recovery = current;

      var rememberSupported = deviceKeyStore.isSupported();
      var holder = document.createElement('div');
      holder.innerHTML = recoveryKitTpl({
        email: email,
        secretKeyFormatted: formatted,
        rememberSupported: rememberSupported,
      });
      var modalEl = holder.firstElementChild;
      el.appendChild(modalEl);
      var modal = new bootstrap.Modal(modalEl);
      current.modalEl = modalEl;
      current.modal = modal;
      modalEl.addEventListener('hidden.bs.modal', function () {
        removeModal(modalEl);
      });

      var remember = modalEl.querySelector('#recovery-kit-remember');
      if (remember) {
        remember.checked = rememberSupported;
        remember.disabled = !rememberSupported;
      }
      var download = modalEl.querySelector('#recovery-kit-download');
      var downloadStatus = modalEl.querySelector('#recovery-kit-download-status');
      var confirm = modalEl.querySelector('#recovery-kit-confirm');
      if (confirm) confirm.disabled = true;
      if (download) {
        download.addEventListener('click', function () {
          try {
            recoveryKit.download({ email: current.email, secretKey: current.secretKey });
          } catch (err) {
            return;
          }
          current.downloaded = true;
          if (downloadStatus) downloadStatus.textContent = 'Recovery kit downloaded.';
          if (confirm && !current.busy) confirm.disabled = false;
        });
      }
      if (confirm) {
        confirm.addEventListener('click', function () {
          if (!current.downloaded) return;
          if (confirm.disabled) return;
          if (current.busy) return;
          var rememberDevice =
            rememberSupported && remember && !remember.disabled ? !!remember.checked : false;
          current.busy = true;
          showModalError(modalEl, '');
          setConfirmBusy(modalEl, true);
          var promise =
            current.kind === 'migration'
              ? vault.commitMigration({ rememberDevice: rememberDevice })
              : vault.commitCreate(
                  Object.assign({}, commitOptions || {}, { rememberDevice: rememberDevice })
                );
          promise
            .then(function (commitResult) {
              current.busy = false;
              setConfirmBusy(modalEl, false);
              var callback = current.onCommitted;
              var skipped = current.legacyRulesSkipped;
              if (modal) modal.hide();
              removeModal(modalEl);
              recovery = null;
              if (callback) callback(Object.assign({ legacyRulesSkipped: skipped }, commitResult || {}));
            })
            .catch(function (err) {
              if (current.kind === 'migration' && err && err.code === 'MIGRATION_FAILED') {
                current.busy = false;
                var message = err.message || 'Migration failed';
                if (modal) modal.hide();
                removeModal(modalEl);
                recovery = null;
                session
                  .refresh()
                  .catch(function () {})
                  .then(function () {
                    busy = false;
                    error = message;
                    resetLinkVisible = false;
                    render();
                  });
                return;
              }
              current.busy = false;
              setConfirmBusy(modalEl, false);
              showModalError(modalEl, err && err.message ? err.message : 'Something went wrong');
            });
        });
      }
      modalFocus.show(modal, modalEl);
    }

    function openResetModal() {
      if (!el || el.querySelector('#vault-reset-modal')) return;
      var loginEmailInput = el.querySelector('#login-email');
      var prefilledEmail =
        (loginEmailInput && loginEmailInput.value) || vault.getEmail() || '';
      var holder = document.createElement('div');
      holder.innerHTML = resetModalTpl({ email: prefilledEmail });
      var modalEl = holder.firstElementChild;
      el.appendChild(modalEl);
      var modal = new bootstrap.Modal(modalEl);
      modalEl.addEventListener('hidden.bs.modal', function () {
        removeModal(modalEl);
      });
      var emailInput = modalEl.querySelector('#vault-reset-email');
      var passwordInput = modalEl.querySelector('#vault-reset-password');
      var errorBox = modalEl.querySelector('#vault-reset-error');
      var cancel = modalEl.querySelector('#vault-reset-cancel');
      var confirm = modalEl.querySelector('#vault-reset-confirm');
      var resetBusy = false;

      function setModalError(message) {
        if (!errorBox) return;
        if (message) {
          errorBox.textContent = message;
          errorBox.classList.remove('d-none');
        } else {
          errorBox.textContent = '';
          errorBox.classList.add('d-none');
        }
      }
      function updateResetConfirm() {
        if (!confirm) return;
        var hasEmail = !!(emailInput && emailInput.value.trim() !== '');
        var hasPassword = !!(passwordInput && passwordInput.value !== '');
        confirm.disabled = resetBusy || !hasEmail || !hasPassword;
      }
      function setResetBusy(nextBusy) {
        resetBusy = nextBusy;
        if (!confirm) return;
        if (nextBusy) {
          confirm.disabled = true;
          confirm.innerHTML =
            '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Delete encrypted data';
        } else {
          confirm.textContent = 'Delete encrypted data';
          updateResetConfirm();
        }
      }
      if (emailInput) {
        emailInput.addEventListener('input', updateResetConfirm);
        emailInput.addEventListener('change', updateResetConfirm);
      }
      if (passwordInput) {
        passwordInput.addEventListener('input', updateResetConfirm);
        passwordInput.addEventListener('change', updateResetConfirm);
      }
      updateResetConfirm();
      if (cancel) {
        cancel.addEventListener('click', function () {
          if (!resetBusy) modal.hide();
        });
      }
      if (confirm) {
        confirm.addEventListener('click', function () {
          if (resetBusy || confirm.disabled) return;
          var email = emailInput ? emailInput.value.trim() : '';
          var password = passwordInput ? passwordInput.value : '';
          setModalError('');
          setResetBusy(true);
          vault
            .reset(email, password)
            .then(function () {
              modal.hide();
              removeModal(modalEl);
              session.setNotice('Encrypted data was deleted. Sign in to create a new vault.');
              return session.refresh().catch(function () {});
            })
            .then(function () {
              resetBusy = false;
              busy = false;
              error = null;
              resetLinkVisible = false;
              if (window.location.hash && window.location.hash !== '#/login') {
                window.location.hash = '#/login';
              } else {
                render();
              }
            })
            .catch(function (err) {
              resetBusy = false;
              setResetBusy(false);
              setModalError(
                err && err.message ? err.message : 'Could not delete encrypted data'
              );
            });
        });
      }
      modalFocus.show(modal, modalEl);
    }

    return { mount: mount, unmount: unmount };
  }
);
