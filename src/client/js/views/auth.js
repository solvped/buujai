/**
 * Auth views: `#/login` (always-rendered password/passkey/recovery form) and
 * `#/join` (invite-only account creation) with zero-knowledge promotion,
 * Secret Key entry, mandatory recovery-kit modal and legacy migration.
 */
define(
  [
    '../api',
    '../util/crypto',
    '../util/format',
    '../util/session',
    '../util/toast',
    '../util/password-policy',
    '../util/auth-busy',
    '../util/webauthn',
    '../components/vault',
    '../components/account-settings',
    '../components/recovery-kit',
    '../components/device-key-store',
    '../components/step-up',
    '../components/vault-reset-modal',
    '../components/passkey-waiting',
    '../components/modal-focus',
    '../components/whats-new',
    'bootstrap',
    'hbs!templates/partials/source-link',
    'hbs!templates/partials/footer-links',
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
    authBusy,
    webauthn,
    vault,
    accountSettings,
    recoveryKit,
    deviceKeyStore,
    stepUp,
    vaultResetModal,
    passkeyWaiting,
    modalFocus,
    whatsNew,
    bootstrap,
    sourceLinkTpl,
    footerLinksTpl,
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
    var viewAuthMode = null;
    var inviteCode = '';
    var emailPrefill = '';
    var loginEmail = '';
    var rememberedEmail = null;
    var secretKeyHidden = false;
    var busy = authBusy.create();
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
      var path = hash.split('?')[0];
      mode = path === '#/join' || path === '#/setup' ? 'join' : 'login';
      viewState = 'login';
      viewAuthMode = null;
      inviteCode = '';
      emailPrefill = '';
      loginEmail = '';
      rememberedEmail = null;
      secretKeyHidden = false;
      var queryIndex = hash.indexOf('?');
      if (queryIndex !== -1) {
        var params = new URLSearchParams(hash.slice(queryIndex + 1));
        inviteCode = params.get('code') || '';
        emailPrefill = params.get('email') || '';
      }
      if (mode === 'login') {
        var remembered = vault.getRememberedAccount();
        if (remembered && remembered.email) {
          rememberedEmail = remembered.email;
          loginEmail = remembered.email;
          secretKeyHidden = true;
        }
      }
      busy.clear();
      error = null;
      resetLinkVisible = false;
      recoveryOpen = false;
      recovery = null;
      pendingLogin = null;
      render();
    }

    function unmount() {
      el = null;
      busy.clear();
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
      if (path === '/login' || path === '/setup' || path === '/join') return '#/';
      return '#' + value;
    }

    function readNext() {
      var hash = window.location.hash || '';
      var queryIndex = hash.indexOf('?');
      if (queryIndex === -1) return '#/';
      var params = new URLSearchParams(hash.slice(queryIndex + 1));
      return safeNext(params.get('next') || '');
    }

    function render() {
      if (!el) return;
      var state = session.getState();
      var unlockView = mode === 'login' && viewState === 'unlock';
      var createView = mode === 'login' && viewState === 'create';
      var loginView = mode === 'login' && viewState === 'login';
      var busyFlags = busy.flags();
      var view = {
        error: error,
        notice: mode === 'login' ? state.notice : null,
        noticeRetry: mode === 'login' && !!state.noticeRetry,
        rememberSupported: deviceKeyStore.isSupported(),
        resetLinkVisible: mode === 'login' && resetLinkVisible,
        showZk: mode === 'login',
        loginView: loginView,
        unlockView: unlockView,
        createView: createView,
        recoveryOpen: recoveryOpen && loginView,
        email: mode === 'join' ? emailPrefill : loginEmail,
        secretKeyHidden: mode === 'login' && secretKeyHidden,
        showUnlockSecretKey: true,
        unlockRememberSupported: deviceKeyStore.isSupported(),
        passwordBusy: busyFlags.passwordBusy,
        passkeyBusy: busyFlags.passkeyBusy,
        recoveryBusy: busyFlags.recoveryBusy,
        setupBusy: busyFlags.setupBusy,
        unlockBusy: busyFlags.unlockBusy,
        createBusy: busyFlags.createBusy,
        loginBusy:
          busyFlags.passwordBusy || busyFlags.passkeyBusy || busyFlags.recoveryBusy,
      };
      el.innerHTML = (mode === 'join' ? setupTpl : loginTpl)(view);
      bind();
    }

    function bind() {
      var form = el.querySelector(mode === 'join' ? '#setup-form' : '#login-form');
      if (form) {
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          submit();
        });
      }
      var button = el.querySelector(mode === 'join' ? '#setup-submit' : '#login-submit');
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
          if (busy.isBusy()) return;
          recoveryOpen = true;
          error = null;
          clearAuthError();
          applyRecoveryVisibility();
        });
      }
      var recoveryBack = el.querySelector('#login-recovery-back');
      if (recoveryBack) {
        recoveryBack.addEventListener('click', function (event) {
          event.preventDefault();
          if (busy.isBusy()) return;
          recoveryOpen = false;
          error = null;
          clearAuthError();
          var codeInput = el.querySelector('#login-recovery-code');
          if (codeInput) codeInput.value = '';
          applyRecoveryVisibility();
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
      var noticeRetry = el.querySelector('#auth-notice-retry');
      if (noticeRetry) {
        noticeRetry.addEventListener('click', function (event) {
          event.preventDefault();
          retryLocalCleanup();
        });
      }
      if (mode === 'login') {
        var loginEmailInput = el.querySelector('#login-email');
        if (loginEmailInput) {
          loginEmailInput.addEventListener('input', function () {
            loginEmail = loginEmailInput.value;
            applyRememberedVisibility();
          });
        }
      }
    }

    function setHidden(element, hidden) {
      if (!element) return;
      if (hidden) element.classList.add('d-none');
      else element.classList.remove('d-none');
    }

    function applyRecoveryVisibility() {
      if (!el) return;
      setHidden(el.querySelector('#login-form'), recoveryOpen);
      setHidden(el.querySelector('#login-passkey-panel'), recoveryOpen);
      setHidden(el.querySelector('#login-recovery-form'), !recoveryOpen);
    }

    function clearAuthError() {
      if (!el) return;
      var box = el.querySelector('#auth-error');
      if (box && box.parentNode) box.parentNode.removeChild(box);
    }

    function renderErrorInPlace(message) {
      error = message || null;
      if (!el) return;
      if (!message) {
        clearAuthError();
        return;
      }
      var box = el.querySelector('#auth-error');
      if (!box) {
        box = document.createElement('div');
        box.id = 'auth-error';
        box.className = 'alert alert-danger';
        box.setAttribute('role', 'alert');
        var anchor =
          el.querySelector('#login-form') ||
          el.querySelector('#login-recovery-form') ||
          el.querySelector('#vault-unlock-form') ||
          el.querySelector('#vault-create-form') ||
          el.querySelector('#setup-form');
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor);
        else el.appendChild(box);
      }
      box.textContent = message;
    }

    var SPINNER_HTML =
      '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>';

    function setBusyButton(button, disabled, spinning, label) {
      if (!button) return;
      button.disabled = !!disabled;
      if (spinning) button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
      var hasSpinner = !!button.querySelector('.spinner-border');
      if (spinning && !hasSpinner) {
        button.innerHTML = SPINNER_HTML + label;
      } else if (!spinning && hasSpinner) {
        button.textContent = label;
      } else if (!spinning && button.textContent.trim() !== label) {
        button.textContent = label;
      }
    }

    function updateBusyUi() {
      if (!el) return;
      var passwordBusy = busy.is('password');
      var passkeyBusy = busy.is('passkey');
      var recoveryBusy = busy.is('recovery');
      var loginBusy = passwordBusy || passkeyBusy || recoveryBusy;
      setBusyButton(el.querySelector('#login-submit'), loginBusy, passwordBusy, 'Sign in');
      setBusyButton(
        el.querySelector('#login-passkey-button'),
        loginBusy,
        passkeyBusy,
        'Sign in with passkey'
      );
      var recoveryLink = el.querySelector('#login-recovery-link');
      if (recoveryLink) recoveryLink.disabled = loginBusy;
      setBusyButton(
        el.querySelector('#login-recovery-submit'),
        recoveryBusy,
        recoveryBusy,
        'Sign in with recovery code'
      );
      var recoveryBack = el.querySelector('#login-recovery-back');
      if (recoveryBack) recoveryBack.disabled = recoveryBusy;
      var setupBusy = busy.is('setup');
      setBusyButton(el.querySelector('#setup-submit'), setupBusy, setupBusy, 'Create account');
      var unlockBusy = busy.is('unlock');
      setBusyButton(el.querySelector('#vault-unlock-submit'), unlockBusy, unlockBusy, 'Unlock');
      var createBusy = busy.is('create');
      setBusyButton(
        el.querySelector('#vault-create-submit'),
        createBusy,
        createBusy,
        'Create vault'
      );
    }

    function ensureResetLink() {
      if (!el || el.querySelector('#login-reset-data')) return;
      var card = el.querySelector('.auth-card');
      if (!card) return;
      var button = document.createElement('button');
      button.type = 'button';
      button.id = 'login-reset-data';
      button.className = 'btn btn-link btn-sm p-0 mt-3';
      button.textContent = 'Lost your Secret Key? Delete encrypted data';
      button.addEventListener('click', openResetModal);
      card.appendChild(button);
    }

    function hideResetLink() {
      if (!el) return;
      var existing = el.querySelector('#login-reset-data');
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    }

    function clearBusy() {
      busy.clear();
      updateBusyUi();
    }

    function applyRememberedVisibility() {
      if (mode !== 'login' || !el) return;
      var emailInput = el.querySelector('#login-email');
      var normalized = crypto.normalizeAccountEmail(emailInput ? emailInput.value : '');
      var shouldHide = !!rememberedEmail && normalized === rememberedEmail;
      if (shouldHide === secretKeyHidden) return;
      secretKeyHidden = shouldHide;
      setHidden(el.querySelector('#login-secret-key-group'), shouldHide);
      setHidden(el.querySelector('#login-remembered-note'), !shouldHide);
      setHidden(el.querySelector('#login-remember-device-group'), shouldHide);
      setHidden(el.querySelector('#login-remember-device'), shouldHide);
      if (shouldHide) {
        var secretInput = el.querySelector('#login-secret-key');
        if (secretInput) secretInput.value = '';
      }
    }

    function fail(message) {
      error = message || null;
      clearBusy();
      renderErrorInPlace(error);
    }

    function retryLocalCleanup() {
      if (!el) return;
      var notice = session.getState().notice;
      vault
        .forgetDevice()
        .catch(function () {
          return false;
        })
        .then(function (cleared) {
          if (!el) return;
          if (cleared) {
            session.setNotice('Local cleanup completed.');
            error = null;
            render();
            return;
          }
          session.setNotice(
            notice ||
              'Server access was revoked, but local cleanup could not be confirmed. Retry local cleanup before signing in again.',
            { retry: true }
          );
          render();
        });
    }

    function submit() {
      if (busy.isBusy() || !el) return;
      var emailInput = el.querySelector(mode === 'join' ? '#setup-email' : '#login-email');
      var passwordInput = el.querySelector(mode === 'join' ? '#setup-password' : '#login-password');
      var email = emailInput ? emailInput.value : '';
      var password = passwordInput ? passwordInput.value : '';
      error = null;
      if (mode === 'login') loginEmail = email;

      if (mode === 'join') {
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
        submitSetup(email, password);
        return;
      }

      var secretGroup = el.querySelector('#login-secret-key-group');
      var secretHidden =
        secretKeyHidden || (secretGroup && secretGroup.classList.contains('d-none'));
      var rawSecret = '';
      if (!secretHidden) {
        var secretInput = el.querySelector('#login-secret-key');
        rawSecret = secretInput ? secretInput.value : '';
      }
      var canonicalSecretKey = null;
      if (String(rawSecret).trim() !== '') {
        try {
          canonicalSecretKey = crypto.normalizeSecretKey(rawSecret);
        } catch (err) {
          fail(err.message || 'Secret Key must be 32 hexadecimal characters.');
          return;
        }
      }
      var rememberInput = el.querySelector('#login-remember-device');
      var rememberDevice = !secretHidden &&
        canonicalSecretKey !== null &&
        deviceKeyStore.isSupported() &&
        rememberInput &&
        !rememberInput.disabled &&
        !!rememberInput.checked;
      viewAuthMode = 'password';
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

    function submitSetup(email, password) {
      if (!busy.start('setup')) return;
      resetLinkVisible = false;
      error = null;
      clearAuthError();
      updateBusyUi();
      api.session
        .setup({ email: email, password: password, invite: inviteCode, userAgent: browserUserAgent() })
        .then(function (data) {
          var user = data && data.user ? data.user : null;
          var accountEmail = user && user.email ? user.email : email;
          return vault.prepareCreate(password, accountEmail).then(function (result) {
            clearBusy();
            var idleTimeoutMinutes = data && data.idleTimeoutMinutes !== undefined ? data.idleTimeoutMinutes : 30;
            var initialSettings = {
              currency: format.DEFAULT_CURRENCY,
              idleTimeoutMinutes: 30,
            };
            openRecoveryKitModal(
              Object.assign({ status: 'create' }, result),
              function () {
                accountSettings.ensure(initialSettings).catch(function () {});
                whatsNew.markCurrentSeen(user && user.id);
                session.setUser(user, data ? data.expiresAt : null, idleTimeoutMinutes, 'password');
                session.clearNotice();
                window.location.hash = readNext();
              },
              { initialSettings: initialSettings }
            );
          });
        })
        .catch(function (err) {
          clearBusy();
          error = err && err.message ? err.message : 'Something went wrong';
          renderErrorInPlace(error);
        });
    }

    function submitLogin(email, password, secretKey, rememberDevice) {
      if (!busy.start('password')) return;
      resetLinkVisible = false;
      hideResetLink();
      error = null;
      clearAuthError();
      updateBusyUi();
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
          clearBusy();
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
          error = 'Something went wrong';
          renderErrorInPlace(error);
        })
        .catch(function (err) {
          var code = err && err.code;
          if (code === 'UNLOCK_FAILED' || code === 'INVALID_SECRET_KEY') {
            loginEmail = email;
            rememberedEmail = null;
            applyRememberedVisibility();
            return api.session
              .logout()
              .catch(function () {})
              .then(function () {
                return vault.forgetDevice().catch(function () {});
              })
              .then(function () {
                session.clear();
                clearBusy();
                resetLinkVisible = true;
                ensureResetLink();
                error = 'Incorrect password or Secret Key.';
                renderErrorInPlace(error);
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
                clearBusy();
                error = cryptoMessage;
                resetLinkVisible = false;
                hideResetLink();
                renderErrorInPlace(error);
              });
          }
          if (
            code === 'DEVICE_CLEANUP_FAILED' ||
            code === 'DEVICE_STATUS_UNAVAILABLE' ||
            code === 'DEVICE_ASSOCIATION_FAILED' ||
            code === 'DEVICE_SAVE_FAILED' ||
            code === 'DEVICE_REGISTER_FAILED'
          ) {
            var deviceMessage = err && err.message ? err.message : 'Could not verify this device.';
            return api.session
              .logout()
              .catch(function () {})
              .then(function () {
                session.clear();
                clearBusy();
                resetLinkVisible = false;
                hideResetLink();
                if (code === 'DEVICE_CLEANUP_FAILED') {
                  session.setNotice(deviceMessage, { retry: true });
                  error = null;
                  render();
                  return;
                }
                error = deviceMessage;
                renderErrorInPlace(error);
              });
          }
          if ((code === 'DATA_CORRUPT' || code === 'VAULT_CORRUPT') && loginData) {
            clearBusy();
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
                clearBusy();
                error = message;
                resetLinkVisible = false;
                hideResetLink();
                renderErrorInPlace(error);
              });
          }
          clearBusy();
          resetLinkVisible = false;
          hideResetLink();
          error = message;
          renderErrorInPlace(error);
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
      clearBusy();
      window.location.hash = readNext();
    }

    function handlePasskeyLoginData(loginData) {
      viewAuthMode = 'passkey';
      pendingLogin = loginData;
      return vault
        .afterPasskeyLogin(loginData)
        .then(function (result) {
          clearBusy();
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
            error = result.error || null;
            if (result.cleanupFailed && result.error) {
              session.setNotice(result.error, { retry: true });
              error = null;
            }
            resetLinkVisible = true;
            render();
            return;
          }
          if (result && result.status === 'migration') {
            error = 'Sign in to migrate existing data before using passkeys.';
            renderErrorInPlace(error);
            return;
          }
          error = 'Something went wrong';
          renderErrorInPlace(error);
        })
        .catch(function (err) {
          clearBusy();
          error = err && err.message ? err.message : 'Something went wrong';
          renderErrorInPlace(error);
        });
    }

    function submitPasskeyLogin() {
      if (busy.isBusy() || !el) return;
      var emailInput = el.querySelector('#login-email');
      loginEmail = emailInput ? String(emailInput.value || '') : '';
      var email = emailInput ? String(emailInput.value || '').trim() : '';
      if (email === '') {
        error = 'Enter your email address first.';
        renderErrorInPlace(error);
        return;
      }
      if (!webauthn.isSupported()) {
        fail('Passkeys are not supported in this browser.');
        return;
      }
      error = null;
      recoveryOpen = false;
      stepUp.clearRecoveryGrant();
      if (!busy.start('passkey')) return;
      clearAuthError();
      updateBusyUi();
      passkeyWaiting
        .withWaiting(function () {
          var challengeId = null;
          return api.session
            .passkeyOptions({ email: email })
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
          clearBusy();
          error = err && err.message ? err.message : 'Something went wrong';
          renderErrorInPlace(error);
        });
    }

    function submitRecovery() {
      if (busy.isBusy() || !el) return;
      var codeInput = el.querySelector('#login-recovery-code');
      var code = codeInput ? codeInput.value : '';
      if (String(code).trim() === '') {
        clearBusy();
        renderErrorInPlace('Recovery code is required');
        return;
      }
      error = null;
      clearAuthError();
      if (!busy.start('recovery')) return;
      updateBusyUi();
      api.session
        .recoveryLogin({ code: code })
        .then(function (loginData) {
          session.setNotice('Recovery code used. Add a new passkey in Settings.');
          stepUp.noteRecoveryLogin();
          return handlePasskeyLoginData(loginData);
        })
        .catch(function (err) {
          clearBusy();
          renderErrorInPlace(err && err.message ? err.message : 'Something went wrong');
        });
    }

    function submitUnlock() {
      if (busy.isBusy() || !el) return;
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
      clearAuthError();
      if (!busy.start('unlock')) return;
      updateBusyUi();
      vault
        .unlockWithSecrets(password, secretKey, { rememberDevice: rememberDevice })
        .then(function (result) {
          clearBusy();
          if (result && result.status === 'ready') {
            finishPasskeyLogin(pendingLogin);
            return;
          }
          error = 'Something went wrong';
          renderErrorInPlace(error);
        })
        .catch(function (err) {
          clearBusy();
          var code = err && err.code;
          if (code === 'UNLOCK_FAILED' || code === 'INVALID_SECRET_KEY') {
            error = 'Incorrect password or Secret Key.';
            resetLinkVisible = true;
            ensureResetLink();
          } else if (code === 'DEVICE_CLEANUP_FAILED') {
            session.setNotice(err.message, { retry: true });
            error = null;
            render();
            return;
          } else {
            error = err && err.message ? err.message : 'Something went wrong';
          }
          renderErrorInPlace(error);
        });
    }

    function submitVaultCreate() {
      if (busy.isBusy() || !el) return;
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
      clearAuthError();
      if (!busy.start('create')) return;
      updateBusyUi();
      vault
        .prepareCreateForPasskey(password, email)
        .then(function (result) {
          clearBusy();
          openRecoveryKitModal(
            result,
            function () {
              finishPasskeyLogin(pendingLogin);
            },
            { initialSettings: { currency: format.DEFAULT_CURRENCY, idleTimeoutMinutes: 30 } }
          );
        })
        .catch(function (err) {
          clearBusy();
          error = err && err.message ? err.message : 'Something went wrong';
          renderErrorInPlace(error);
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
                    busy.clear();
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
      var passkeyMode = viewAuthMode === 'passkey';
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
          busy.clear();
          error = null;
          resetLinkVisible = false;
          recoveryOpen = false;
          viewState = 'login';
          viewAuthMode = null;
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
