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
    '../util/password-policy',
    '../util/webauthn',
    '../components/vault',
    '../components/account-settings',
    '../components/recovery-kit',
    '../components/device-key-store',
    '../components/step-up',
    '../components/vault-reset-modal',
    '../components/passkey-waiting',
    '../components/modal-focus',
    'bootstrap',
    'hbs!templates/partials/source-link',
    'hbs!templates/partials/auth-hero',
    'hbs!templates/login',
    'hbs!templates/setup',
    'hbs!templates/recovery-kit-modal',
  ],
  function (
    api,
    crypto,
    format,
    session,
    toast,
    passwordPolicy,
    webauthn,
    vault,
    accountSettings,
    recoveryKit,
    deviceKeyStore,
    stepUp,
    vaultResetModal,
    passkeyWaiting,
    modalFocus,
    bootstrap,
    sourceLinkTpl,
    authHeroTpl,
    loginTpl,
    setupTpl,
    recoveryKitTpl
  ) {
    'use strict';

    /** @type {HTMLElement|null} */
    var el = null;
    var mode = 'login';
    var viewState = 'login';
    var busy = false;
    var error = null;
    var resetLinkVisible = false;
    var recoveryOpen = false;
    /** @type {object|null} */
    var recovery = null;
    /** @type {object|null} */
    var pendingLogin = null;

    function mount(container) {
      el = container;
      var hash = window.location.hash || '';
      mode = hash.indexOf('#/setup') === 0 ? 'setup' : 'login';
      viewState = 'login';
      busy = false;
      error = null;
      resetLinkVisible = false;
      recoveryOpen = false;
      recovery = null;
      pendingLogin = null;
      render();
    }

    function unmount() {
      el = null;
      recovery = null;
      pendingLogin = null;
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
      var passkeyMode = mode === 'login' && state.authMode === 'passkey';
      var passkeyUnlock = passkeyMode && viewState === 'unlock';
      var passkeyCreate = passkeyMode && viewState === 'create';
      var passkeyPanel = passkeyMode && viewState === 'login';
      var view = {
        busy: busy,
        error: error,
        notice: mode === 'login' ? state.notice : null,
        showSecretKey: !passkeyMode && showSecretKeyField(),
        rememberSupported: deviceKeyStore.isSupported(),
        resetLinkVisible: mode === 'login' && resetLinkVisible,
        showZk: mode === 'login',
        passkeyMode: passkeyMode,
        passkeyPanel: passkeyPanel,
        passkeyUnlock: passkeyUnlock,
        passkeyCreate: passkeyCreate,
        recoveryOpen: recoveryOpen,
        showUnlockSecretKey: passkeyUnlock ? !vault.hasTrustedDevice() : true,
        unlockRememberSupported: deviceKeyStore.isSupported(),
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
      var passkeyButton = el.querySelector('#login-passkey-button');
      if (passkeyButton) {
        passkeyButton.addEventListener('click', function (event) {
          event.preventDefault();
          submitPasskeyLogin();
        });
      }
      var recoveryLink = el.querySelector('#login-recovery-link');
      if (recoveryLink) {
        recoveryLink.addEventListener('click', function (event) {
          event.preventDefault();
          if (busy) return;
          recoveryOpen = true;
          error = null;
          render();
        });
      }
      var recoveryBack = el.querySelector('#login-recovery-back');
      if (recoveryBack) {
        recoveryBack.addEventListener('click', function (event) {
          event.preventDefault();
          if (busy) return;
          recoveryOpen = false;
          error = null;
          render();
        });
      }
      var recoveryForm = el.querySelector('#login-recovery-form');
      if (recoveryForm) {
        recoveryForm.addEventListener('submit', function (event) {
          event.preventDefault();
          submitRecovery();
        });
      }
      var recoverySubmit = el.querySelector('#login-recovery-submit');
      if (recoverySubmit) {
        recoverySubmit.addEventListener('click', function (event) {
          event.preventDefault();
          submitRecovery();
        });
      }
      var unlockForm = el.querySelector('#vault-unlock-form');
      if (unlockForm) {
        unlockForm.addEventListener('submit', function (event) {
          event.preventDefault();
          submitUnlock();
        });
      }
      var unlockSubmit = el.querySelector('#vault-unlock-submit');
      if (unlockSubmit) {
        unlockSubmit.addEventListener('click', function (event) {
          event.preventDefault();
          submitUnlock();
        });
      }
      var createForm = el.querySelector('#vault-create-form');
      if (createForm) {
        createForm.addEventListener('submit', function (event) {
          event.preventDefault();
          submitVaultCreate();
        });
      }
      var createSubmit = el.querySelector('#vault-create-submit');
      if (createSubmit) {
        createSubmit.addEventListener('click', function (event) {
          event.preventDefault();
          submitVaultCreate();
        });
      }
      var resetLink = el.querySelector('#login-reset-data');
      if (resetLink) resetLink.addEventListener('click', openResetModal);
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
        var policyResult = passwordPolicy.validateNewPassword(password, {
          email: String(email).trim(),
        });
        if (!policyResult.ok) {
          fail(policyResult.message);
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
                session.setUser(user, data ? data.expiresAt : null, idleTimeoutMinutes, 'password');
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
            session.setUser(user, loginData ? loginData.expiresAt : null, idleTimeoutMinutes, 'password');
            session.clearNotice();
            window.location.hash = readNext();
            return;
          }
          if (result.status === 'corrupt' || result.status === 'unsupported') {
            session.setUser(user, loginData ? loginData.expiresAt : null, idleTimeoutMinutes, 'password');
            session.clearNotice();
            window.location.hash = readNext();
            return;
          }
          if (result.status === 'create' || result.status === 'migration') {
            openRecoveryKitModal(
              result,
              function (commitResult) {
                session.setUser(user, loginData ? loginData.expiresAt : null, idleTimeoutMinutes, 'password');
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
              loginData.idleTimeoutMinutes,
              'password'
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

    function finishPasskeyLogin(loginData) {
      var user = loginData && loginData.user ? loginData.user : null;
      var idleTimeoutMinutes =
        loginData && loginData.idleTimeoutMinutes !== undefined ? loginData.idleTimeoutMinutes : 30;
      session.setUser(user, loginData ? loginData.expiresAt : null, idleTimeoutMinutes, 'passkey');
      if (loginData && loginData.recoveryCodeUsed) {
        toast.show('Recovery code used. Add a new passkey in Settings.');
      }
      session.clearNotice();
      pendingLogin = null;
      busy = false;
      window.location.hash = readNext();
    }

    function handlePasskeyLoginData(loginData) {
      pendingLogin = loginData;
      return vault
        .afterPasskeyLogin(loginData)
        .then(function (result) {
          busy = false;
          if (result && result.status === 'ready') {
            finishPasskeyLogin(loginData);
            return;
          }
          if (result && (result.status === 'corrupt' || result.status === 'unsupported')) {
            finishPasskeyLogin(loginData);
            return;
          }
          if (result && result.status === 'create') {
            viewState = 'create';
            error = null;
            resetLinkVisible = false;
            render();
            return;
          }
          if (result && result.status === 'unlock') {
            viewState = 'unlock';
            error = null;
            resetLinkVisible = true;
            render();
            return;
          }
          if (result && result.status === 'migration') {
            error = 'Sign in to migrate existing data before using passkeys.';
            render();
            return;
          }
          error = 'Something went wrong';
          render();
        })
        .catch(function (err) {
          busy = false;
          error = err && err.message ? err.message : 'Something went wrong';
          render();
        });
    }

    function submitPasskeyLogin() {
      if (busy || !el) return;
      if (!webauthn.isSupported()) {
        fail('Passkeys are not supported in this browser.');
        return;
      }
      error = null;
      recoveryOpen = false;
      stepUp.clearRecoveryGrant();
      busy = true;
      render();
      passkeyWaiting
        .withWaiting(function () {
          var challengeId = null;
          return api.session
            .passkeyOptions()
            .then(function (data) {
              challengeId = data && data.challengeId;
              return webauthn.getCredential(data && data.publicKey);
            })
            .then(function (response) {
              return api.session.passkeyVerify({ challengeId: challengeId, response: response });
            });
        })
        .then(function (loginData) {
          return handlePasskeyLoginData(loginData);
        })
        .catch(function (err) {
          busy = false;
          error = err && err.message ? err.message : 'Something went wrong';
          render();
        });
    }

    function submitRecovery() {
      if (busy || !el) return;
      var codeInput = el.querySelector('#login-recovery-code');
      var code = codeInput ? codeInput.value : '';
      if (String(code).trim() === '') {
        fail('Recovery code is required');
        return;
      }
      error = null;
      busy = true;
      render();
      api.session
        .recoveryLogin({ code: code })
        .then(function (loginData) {
          session.setNotice('Recovery code used. Add a new passkey in Settings.');
          stepUp.noteRecoveryLogin();
          return handlePasskeyLoginData(loginData);
        })
        .catch(function (err) {
          busy = false;
          error = err && err.message ? err.message : 'Something went wrong';
          render();
        });
    }

    function submitUnlock() {
      if (busy || !el) return;
      var passwordInput = el.querySelector('#vault-unlock-password');
      var secretInput = el.querySelector('#vault-unlock-secret-key');
      var rememberInput = el.querySelector('#vault-unlock-remember-device');
      var password = passwordInput ? passwordInput.value : '';
      var secretKey = secretInput ? secretInput.value : '';
      if (password === '') {
        fail('Password is required');
        return;
      }
      var rememberDevice =
        deviceKeyStore.isSupported() &&
        rememberInput &&
        !rememberInput.disabled &&
        !!rememberInput.checked;
      error = null;
      busy = true;
      render();
      vault
        .unlockWithSecrets(password, secretKey, { rememberDevice: rememberDevice })
        .then(function (result) {
          busy = false;
          if (result && result.status === 'ready') {
            finishPasskeyLogin(pendingLogin);
            return;
          }
          error = 'Something went wrong';
          render();
        })
        .catch(function (err) {
          busy = false;
          var code = err && err.code;
          if (code === 'UNLOCK_FAILED' || code === 'INVALID_SECRET_KEY') {
            error = 'Incorrect password or Secret Key.';
            resetLinkVisible = true;
          } else {
            error = err && err.message ? err.message : 'Something went wrong';
          }
          render();
        });
    }

    function submitVaultCreate() {
      if (busy || !el) return;
      var passwordInput = el.querySelector('#vault-create-password');
      var confirmInput = el.querySelector('#vault-create-password-confirm');
      var password = passwordInput ? passwordInput.value : '';
      var confirm = confirmInput ? confirmInput.value : '';
      if (password !== confirm) {
        fail('Passwords do not match');
        return;
      }
      var user = pendingLogin && pendingLogin.user ? pendingLogin.user : null;
      var email = user && user.email ? user.email : '';
      var policyResult = passwordPolicy.validateNewPassword(password, { email: email });
      if (!policyResult.ok) {
        fail(policyResult.message);
        return;
      }
      error = null;
      busy = true;
      render();
      vault
        .prepareCreateForPasskey(password, email)
        .then(function (result) {
          busy = false;
          openRecoveryKitModal(
            result,
            function () {
              finishPasskeyLogin(pendingLogin);
            },
            { initialSettings: { currency: format.DEFAULT_CURRENCY, idleTimeoutMinutes: 30 } }
          );
        })
        .catch(function (err) {
          busy = false;
          error = err && err.message ? err.message : 'Something went wrong';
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
      var passkeyMode = session.getState().authMode === 'passkey';
      var loginEmailInput = el.querySelector('#login-email');
      var prefilledEmail =
        (loginEmailInput && loginEmailInput.value) || vault.getEmail() || '';
      vaultResetModal.open({
        container: el,
        passkey: passkeyMode,
        prefilledEmail: prefilledEmail,
        onReset: function () {
          stepUp.clearRecoveryGrant();
          session.setNotice('Encrypted data was deleted. Sign in to create a new vault.');
          busy = false;
          error = null;
          resetLinkVisible = false;
          recoveryOpen = false;
          viewState = 'login';
          pendingLogin = null;
          return session
            .refresh()
            .catch(function () {})
            .then(function () {
              if (window.location.hash && window.location.hash !== '#/login') {
                window.location.hash = '#/login';
              } else {
                render();
              }
            });
        },
      });
    }

    return { mount: mount, unmount: unmount };
  }
);
