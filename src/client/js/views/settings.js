/**
 * Settings view: account sessions, device controls, account settings
 * (currency + inactivity), appearance, password change and the danger zone
 * (delete data / delete account). The recovery kit is only shown/downloaded
 * once in the setup/migration modal.
 */
define([
  '../api',
  '../util/session',
  '../util/toast',
  '../util/undo',
  '../util/format',
  '../util/delete-data',
  '../util/crypto',
  '../util/password-policy',
  '../util/webauthn',
  '../components/vault',
  '../components/encrypted-store',
  '../components/account-settings',
  '../components/step-up',
  '../components/passkey-waiting',
  '../components/recovery-codes-modal',
  '../components/data-transfer',
  '../components/row-actions',
  '../components/modal-focus',
  '../util/theme',
  '../util/browser-label',
  '../util/scroll-container',
  'bootstrap',
  'hbs!templates/settings',
  'hbs!templates/forget-device-modal',
  'hbs!templates/session-revoke-modal',
  'hbs!templates/session-details-modal',
  'hbs!templates/device-details-modal',
  'hbs!templates/delete-data-modal',
  'hbs!templates/delete-account-modal',
  'hbs!templates/passkey-add-modal',
  'hbs!templates/passkey-remove-modal',
  'hbs!templates/recovery-codes-regenerate-modal',
  'hbs!templates/backup-import-modal',
], function (
  api,
  session,
  toast,
  undo,
  format,
  deleteDataUtil,
  crypto,
  passwordPolicy,
  webauthn,
  vault,
  store,
  accountSettings,
  stepUp,
  passkeyWaiting,
  recoveryCodesModal,
  dataTransfer,
  rowActions,
  modalFocus,
  theme,
  browserLabelUtil,
  scrollContainer,
  bootstrap,
  settingsTpl,
  forgetDeviceTpl,
  sessionRevokeTpl,
  sessionDetailsTpl,
  deviceDetailsTpl,
  deleteDataTpl,
  deleteAccountTpl,
  passkeyAddTpl,
  passkeyRemovetpl,
  recoveryCodesRegenerateTpl
) {
  'use strict';

  var REMEMBERED_STATUS = 'This browser is remembered and unlocks automatically after a reload.';
  var NOT_REMEMBERED_STATUS =
    'This browser is not remembered. You will need your recovery kit (Secret Key) after signing in again.';
  var IDLE_LABELS = {
    2: '2 minutes',
    5: '5 minutes',
    15: '15 minutes',
    30: '30 minutes',
    60: '1 hour',
    240: '4 hours',
    480: '8 hours',
  };

  /** @type {HTMLElement|null} */
  var el = null;
  var state = {
    loading: true,
    error: null,
    sessions: [],
    devices: [],
    passkeys: [],
    authMode: null,
    recoveryCodesRemaining: 0,
    remembered: false,
    email: '',
    passwordBusy: false,
    section: 'account',
    quotaLoading: false,
    quota: null,
    quotaError: null,
  };

  /**
   * Map a settings hash to its section. Bare `#/settings` or any unknown
   * section falls back to `account`.
   * @param {string} hash
   * @returns {'account'|'security'}
   */
  function sectionFromHash(hash) {
    if (typeof hash !== 'string') return 'account';
    var value = hash;
    var query = value.indexOf('?');
    if (query !== -1) value = value.slice(0, query);
    if (value.length > 1 && value.charAt(value.length - 1) === '/') {
      value = value.slice(0, -1);
    }
    return value === '#/settings/security' ? 'security' : 'account';
  }

  function applySection() {
    if (!el) return;
    var accountSection = el.querySelector('#settings-section-account');
    var securitySection = el.querySelector('#settings-section-security');
    var security = state.section === 'security';
    if (accountSection) {
      if (security) accountSection.setAttribute('hidden', '');
      else accountSection.removeAttribute('hidden');
    }
    if (securitySection) {
      if (security) securitySection.removeAttribute('hidden');
      else securitySection.setAttribute('hidden', '');
    }
    Array.prototype.forEach.call(
      el.querySelectorAll('#settings-subnav .app-settings-nav-link'),
      function (link) {
        var active = link.getAttribute('data-settings-section') === state.section;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
    );
  }

  function currentEmail() {
    if (state.email) return state.email;
    var current = session.getState();
    return current && current.user && current.user.email ? String(current.user.email) : '';
  }

  function normalizeError(err) {
    if (err && err.code) return { code: err.code, message: err.message };
    return { code: 'ERROR', message: (err && err.message) || 'Something went wrong' };
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function currencyOptions(selected) {
    return accountSettings.SUPPORTED_CURRENCIES.map(function (code) {
      var meta = format.CURRENCIES[code];
      return {
        value: code,
        label: code + ' \u2014 ' + meta.name + ' (' + meta.symbol + ')',
        selected: code === selected,
      };
    });
  }

  function idleTimeoutOptions(selected) {
    var values = accountSettings.IDLE_TIMEOUT_OPTIONS.concat([null]);
    return values.map(function (minutes) {
      return {
        value: minutes === null ? 'never' : String(minutes),
        label: minutes === null ? 'Never' : IDLE_LABELS[minutes] || String(minutes) + ' minutes',
        selected: minutes === selected,
      };
    });
  }

  function themeOptions(selected) {
    return [
      { value: 'system', label: 'System (default)', selected: selected === 'system' },
      { value: 'light', label: 'Light', selected: selected === 'light' },
      { value: 'dark', label: 'Dark', selected: selected === 'dark' },
    ];
  }

  function setSelectValue(select, value) {
    if (!select) return;
    select.value = value;
    Array.prototype.forEach.call(select.querySelectorAll('option'), function (option) {
      var selected = option.getAttribute('value') === value;
      option.selected = selected;
      if (selected) {
        if (!option.hasAttribute('selected')) option.setAttribute('selected', 'selected');
      } else if (option.hasAttribute('selected')) {
        option.removeAttribute('selected');
      }
    });
  }

  function setButtonBusy(button, label, busy) {
    if (!button) return;
    if (!busy) {
      button.disabled = false;
      button.textContent = label;
      return;
    }
    button.disabled = true;
    button.innerHTML =
      '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>' +
      escapeHtml(label);
  }

  function showAccountSettingsError(message) {
    if (!el) return;
    var box = el.querySelector('#account-settings-error');
    if (!box) return;
    box.innerHTML = message
      ? '<div class="alert alert-danger py-2" role="alert">' + escapeHtml(message) + '</div>'
      : '';
  }

  function storageMetric(usedText, limitText, percent) {
    var clamped = Math.max(0, Math.min(100, percent));
    var toneClass =
      percent >= 95
        ? 'app-storage-bar--danger'
        : percent >= 80
          ? 'app-storage-bar--warning'
          : '';
    return {
      valueText: usedText + ' of ' + limitText + ' used (' + percent + '%)',
      clampedPercent: clamped,
      toneClass: toneClass,
    };
  }

  function buildStorageModel() {
    if (state.quotaLoading) return { loading: true, error: null };
    if (state.quotaError) return { loading: false, error: state.quotaError };
    if (!state.quota) return { loading: true, error: null };
    var used = state.quota.used || {};
    var limits = state.quota.limits || {};
    var sizeUsed = format.formatStorageBytes(used.ciphertextChars);
    var sizeLimit = format.formatStorageBytes(limits.ciphertextChars);
    var sizePercent =
      limits.ciphertextChars > 0
        ? Math.round((used.ciphertextChars / limits.ciphertextChars) * 100)
        : 0;
    var recordsUsed = format.formatCount(used.records);
    var recordsLimit = format.formatCount(limits.records);
    var recordsPercent =
      limits.records > 0 ? Math.round((used.records / limits.records) * 100) : 0;
    return {
      loading: false,
      error: null,
      size: storageMetric(sizeUsed, sizeLimit, sizePercent),
      records: storageMetric(recordsUsed, recordsLimit, recordsPercent),
    };
  }

  function render() {
    if (!el) return;
    // Keep an open backup import or export confirmation modal alive across re-renders.
    var openBackupModal = el.querySelector('#settings-modals #backup-import-modal');
    var openExportModal = el.querySelector('#settings-modals #export-confirm-modal');
    var settings = accountSettings.get();
    var themePref = theme.getPreference();
    var sessions = state.sessions.map(function (item) {
      var userAgent = item.userAgent || 'Unknown browser';
      return {
        id: item.id,
        current: !!item.current,
        userAgent: userAgent,
        browserLabel: browserLabelUtil.browserLabel(userAgent),
        createdAt: item.createdAt,
        lastSeenAt: item.lastSeenAt,
        createdAtDisplay: format.formatDateTime(item.createdAt),
        lastSeenAtDisplay: format.formatDateTime(item.lastSeenAt),
      };
    });
    var devices = state.devices.map(function (item) {
      var userAgent = item.userAgent || 'Unknown browser';
      return {
        id: item.id,
        current: !!item.current,
        userAgent: userAgent,
        browserLabel: browserLabelUtil.browserLabel(userAgent),
        createdAt: item.createdAt,
        lastSeenAt: item.lastSeenAt,
        createdAtDisplay: format.formatDateTime(item.createdAt),
        lastSeenAtDisplay: format.formatDateTime(item.lastSeenAt),
      };
    });
    var passkeys = state.passkeys.map(function (item) {
      return {
        id: item.id,
        name: item.name,
        createdAtDisplay: format.formatDateTime(item.createdAt),
        lastUsedAtDisplay: item.lastUsedAt ? format.formatDateTime(item.lastUsedAt) : 'Never',
      };
    });
    var passkeyMode = state.authMode === 'passkey';
    el.innerHTML = settingsTpl({
      loading: state.loading,
      error: state.error,
      accountActive: state.section !== 'security',
      securityActive: state.section === 'security',
      email: currentEmail(),
      sessions: sessions,
      devices: devices,
      passkeys: passkeys,
      passkeyMode: passkeyMode,
      recoveryCodesRemaining: state.recoveryCodesRemaining,
      passkeysModeStatus: passkeyMode
        ? 'Passkeys are enabled. Sign in with a passkey or a recovery code.'
        : 'Passkeys are not enabled. You sign in with your password.',
      forgetDisabled: !state.remembered,
      deviceStatus: state.remembered ? REMEMBERED_STATUS : NOT_REMEMBERED_STATUS,
      needsSecretKey: !vault.getSecretKey(),
      currencyOptions: currencyOptions(settings.currency),
      idleTimeoutOptions: idleTimeoutOptions(settings.idleTimeoutMinutes),
      themeOptions: themeOptions(themePref),
      storage: buildStorageModel(),
    });
    if (openBackupModal || openExportModal) {
      var modalsContainer = el.querySelector('#settings-modals');
      if (modalsContainer) {
        if (openBackupModal) modalsContainer.appendChild(openBackupModal);
        if (openExportModal) modalsContainer.appendChild(openExportModal);
      }
    }
    wire();
  }

  function requestQuota() {
    if (!el) return Promise.resolve();
    return api.records.quota().then(
      function (data) {
        if (!el) return;
        state.quotaLoading = false;
        if (data && data.used && data.limits) {
          state.quota = { used: data.used, limits: data.limits };
          state.quotaError = null;
        } else {
          state.quota = null;
          state.quotaError = 'Could not load storage usage';
        }
        render();
      },
      function () {
        if (!el) return;
        state.quotaLoading = false;
        state.quotaError = 'Could not load storage usage';
        render();
      }
    );
  }

  function loadQuota() {
    if (!el) return Promise.resolve();
    state.quotaLoading = true;
    state.quotaError = null;
    render();
    return requestQuota();
  }

  function load() {
    if (!el) return Promise.resolve();
    state.loading = true;
    state.error = null;
    state.quotaLoading = true;
    state.quotaError = null;
    render();
    var quotaPromise = requestQuota();
    var corePromise = Promise.all([
      api.sessions.list(),
      api.trustedDevices.list(),
      api.passkeys.list(),
      session.refresh(),
    ])
      .then(function (results) {
        if (!el) return;
        state.loading = false;
        var data = results[0] || {};
        state.sessions = Array.isArray(data.items) ? data.items : [];
        var deviceData = results[1] || {};
        state.devices = Array.isArray(deviceData.items) ? deviceData.items : [];
        var passkeyData = results[2] || {};
        state.passkeys = Array.isArray(passkeyData.items) ? passkeyData.items : [];
        state.recoveryCodesRemaining =
          typeof passkeyData.recoveryCodesRemaining === 'number'
            ? passkeyData.recoveryCodesRemaining
            : 0;
        var current = session.getState();
        state.authMode = current && current.authMode ? current.authMode : passkeyData.authMode || null;
        state.email = current && current.user && current.user.email ? current.user.email : '';
        state.remembered = state.devices.some(function (device) {
          return !!device.current;
        });
        render();
      })
      .catch(function (err) {
        if (!el) return;
        state.loading = false;
        state.error = normalizeError(err);
        render();
      });
    return Promise.all([corePromise, quotaPromise]);
  }

  function refreshSessions() {
    return api.sessions
      .list()
      .then(function (data) {
        if (!el) return;
        state.sessions = Array.isArray(data && data.items) ? data.items : [];
        state.loading = false;
        render();
      })
      .catch(function () {
        /* session refresh is best effort after password change */
      });
  }

  function showModal(template, view, wire) {
    var container = el.querySelector('#settings-modals');
    var holder = document.createElement('div');
    holder.innerHTML = template(view);
    var modalEl = holder.firstElementChild;
    container.appendChild(modalEl);
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
    });
    if (wire) wire(modalEl, modal);
    modalFocus.show(modal, modalEl);
    return { modalEl: modalEl, modal: modal };
  }

  function findSession(id) {
    for (var i = 0; i < state.sessions.length; i++) {
      if (String(state.sessions[i].id) === String(id)) return state.sessions[i];
    }
    return null;
  }

  function findDevice(id) {
    for (var i = 0; i < state.devices.length; i++) {
      if (String(state.devices[i].id) === String(id)) return state.devices[i];
    }
    return null;
  }

  function removeSession(id) {
    state.sessions = state.sessions.filter(function (item) {
      return String(item.id) !== String(id);
    });
    render();
  }

  function removeDevice(id) {
    state.devices = state.devices.filter(function (item) {
      return String(item.id) !== String(id);
    });
    state.remembered = state.devices.some(function (device) {
      return !!device.current;
    });
    render();
  }

  function exitAuthenticatedUi() {
    stepUp.clearRecoveryGrant();
    vault.lock();
    store.clear();
    session.clear();
    session.clearNotice();
    window.location.hash = '#/login';
  }

  function openRevokeModal(target) {
    showModal(sessionRevokeTpl, { userAgent: target.userAgent || 'Unknown browser' }, function (modalEl, modal) {
      var errorBox = modalEl.querySelector('#session-revoke-error');
      var cancel = modalEl.querySelector('#session-revoke-cancel');
      var confirm = modalEl.querySelector('#session-revoke-confirm');
      var busy = false;
      if (cancel) cancel.addEventListener('click', function () { if (!busy) modal.hide(); });
      var closeBtn = modalEl.querySelector('.btn-close');
      if (closeBtn) closeBtn.addEventListener('click', function () { if (!busy) modal.hide(); });
      if (!confirm) return;
      function finishSignedOut() {
        busy = false;
        modal.hide();
        if (target.current) {
          exitAuthenticatedUi();
          toast.show('Session signed out');
          return;
        }
        removeSession(target.id);
        toast.show('Session signed out');
      }
      confirm.addEventListener('click', function () {
        if (busy) return;
        busy = true;
        errorBox.innerHTML = '';
        confirm.disabled = true;
        confirm.innerHTML =
          '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Sign out';
        api.sessions
          .delete({ id: target.id })
          .then(function () {
            finishSignedOut();
          })
          .catch(function (err) {
            if (err && err.code === 'SESSION_NOT_FOUND') {
              finishSignedOut();
              return;
            }
            busy = false;
            confirm.disabled = false;
            confirm.textContent = 'Sign out';
            errorBox.innerHTML =
              '<div class="alert alert-danger py-2">' +
              escapeHtml(err && err.message ? err.message : 'Could not sign out session') +
              '</div>';
          });
      });
    });
  }

  function openSessionDetailsModal(target) {
    showModal(
      sessionDetailsTpl,
      {
        browserLabel: browserLabelUtil.browserLabel(target.userAgent || 'Unknown browser'),
        userAgent: target.userAgent || 'Unknown browser',
        createdAtDisplay: format.formatDateTime(target.createdAt),
        lastSeenAtDisplay: format.formatDateTime(target.lastSeenAt),
        current: !!target.current,
        extraRows: [], // future: push { label: 'IP address', value: ... } when provided
      },
      function (modalEl, modal) {
        var closeBtn = modalEl.querySelector('#session-details-close');
        if (closeBtn) closeBtn.addEventListener('click', function () { modal.hide(); });
        var x = modalEl.querySelector('.btn-close');
        if (x) x.addEventListener('click', function () { modal.hide(); });
      }
    );
  }

  function openDeviceDetailsModal(target) {
    showModal(
      deviceDetailsTpl,
      {
        browserLabel: browserLabelUtil.browserLabel(target.userAgent || 'Unknown browser'),
        userAgent: target.userAgent || 'Unknown browser',
        createdAtDisplay: format.formatDateTime(target.createdAt),
        lastSeenAtDisplay: format.formatDateTime(target.lastSeenAt),
        current: !!target.current,
      },
      function (modalEl, modal) {
        var closeBtn = modalEl.querySelector('#device-details-close');
        if (closeBtn) closeBtn.addEventListener('click', function () { modal.hide(); });
        var x = modalEl.querySelector('.btn-close');
        if (x) x.addEventListener('click', function () { modal.hide(); });
      }
    );
  }

  function openForgetModal(target) {
    showModal(
      forgetDeviceTpl,
      {
        userAgent: target.userAgent || 'Unknown browser',
        current: !!target.current,
      },
      function (modalEl, modal) {
        var cancel = modalEl.querySelector('#forget-device-cancel');
        var confirm = modalEl.querySelector('#forget-device-confirm');
        var errorBox = modalEl.querySelector('#forget-device-error');
        var busy = false;
        if (cancel) {
          cancel.addEventListener('click', function () {
            if (!busy) modal.hide();
          });
        }
        var closeBtn = modalEl.querySelector('.btn-close');
        if (closeBtn) {
          closeBtn.addEventListener('click', function () {
            if (!busy) modal.hide();
          });
        }
        if (!confirm) return;

        function showError(message) {
          if (!errorBox) return;
          errorBox.innerHTML =
            '<div class="alert alert-danger py-2">' + escapeHtml(message) + '</div>';
        }

        function finishCurrentForget() {
          busy = false;
          modal.hide();
          stepUp.clearRecoveryGrant();
          vault.lock();
          store.clear();
          session.clear();
          session.clearNotice();
          var cleanup;
          try {
            cleanup = Promise.resolve(vault.forgetDevice());
          } catch (err) {
            cleanup = Promise.resolve(false);
          }
          cleanup
            .catch(function () {
              return false;
            })
            .then(function (cleared) {
              if (cleared === false) {
                session.setNotice(
                  'Server access was revoked, but local cleanup could not be confirmed. Retry local cleanup before signing in again.',
                  { retry: true }
                );
              } else {
                toast.show('This device was forgotten');
              }
              window.location.hash = '#/login';
            })
            .catch(function () {
              /* login redirect handles the completed cleanup */
            });
        }

        function finishRemoteForget() {
          busy = false;
          modal.hide();
          removeDevice(target.id);
          toast.show('Device forgotten');
          refreshSessions();
        }

        confirm.addEventListener('click', function () {
          if (busy) return;
          busy = true;
          if (errorBox) errorBox.innerHTML = '';
          setButtonBusy(confirm, 'Forget device', true);
          api.trustedDevices
            .forget({ id: target.id })
            .then(function (result) {
              if (result && result.current) {
                finishCurrentForget();
                return;
              }
              finishRemoteForget();
            })
            .catch(function (err) {
              if (err && err.code === 'DEVICE_NOT_FOUND') {
                return api.trustedDevices
                  .list()
                  .then(function (data) {
                    var items = Array.isArray(data && data.items) ? data.items : [];
                    var stillThere = items.some(function (item) {
                      return String(item.id) === String(target.id);
                    });
                    if (!stillThere) {
                      finishRemoteForget();
                      return;
                    }
                    busy = false;
                    setButtonBusy(confirm, 'Forget device', false);
                    showError('Could not forget this device. Try again.');
                  })
                  .catch(function () {
                    busy = false;
                    setButtonBusy(confirm, 'Forget device', false);
                    showError('Could not forget this device. Try again.');
                  });
              }
              busy = false;
              setButtonBusy(confirm, 'Forget device', false);
              showError(err && err.message ? err.message : 'Could not forget this device.');
            });
        });
      }
    );
  }

  function hideModalThen(modal, modalEl, fn) {
    var ran = false;
    function run() {
      if (ran) return;
      ran = true;
      fn();
    }
    if (modalEl && typeof modalEl.addEventListener === 'function') {
      modalEl.addEventListener('hidden.bs.modal', run);
    }
    if (modal && typeof modal.hide === 'function') modal.hide();
    else run();
  }

  function refreshAfterPasskeyChange() {
    if (!el) return;
    void load();
  }

  function openAddPasskeyModal() {
    var passkeyMode = state.authMode === 'passkey';
    showModal(passkeyAddTpl, { passwordMode: !passkeyMode }, function (modalEl, modal) {
      var errorBox = modalEl.querySelector('#passkey-add-error');
      var confirm = modalEl.querySelector('#passkey-add-confirm');
      var cancel = modalEl.querySelector('#passkey-add-cancel');
      var closeBtn = modalEl.querySelector('.btn-close');
      var nameInput = modalEl.querySelector('#passkey-name-input');
      var passwordInput = modalEl.querySelector('#passkey-current-password');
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
      function setBusy(nextBusy) {
        busy = nextBusy;
        if (!confirm) return;
        confirm.disabled = busy;
        if (busy) {
          confirm.innerHTML =
            '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Add passkey';
        } else {
          confirm.textContent = 'Add passkey';
        }
      }
      function close() {
        if (!busy) modal.hide();
      }
      if (cancel) cancel.addEventListener('click', close);
      if (closeBtn) closeBtn.addEventListener('click', close);
      if (!confirm) return;
      confirm.addEventListener('click', function () {
        if (busy) return;
        setError('');
        var name = nameInput ? nameInput.value.trim() : '';
        if (name.length < 1 || name.length > 80) {
          setError('Passkey name must be 1 to 80 characters');
          return;
        }
        if (!webauthn.isSupported()) {
          setError('Passkeys are not supported in this browser.');
          return;
        }
        var currentPassword = passwordInput ? passwordInput.value : '';
        if (!passkeyMode && currentPassword === '') {
          setError('Password is required');
          return;
        }
        setBusy(true);
        passkeyWaiting
          .withWaiting(function () {
            var challengeId = null;
            var optionsPayload = null;
            var stepPromise = passkeyMode
              ? stepUp.confirm({ purpose: 'add-passkey' }).then(function (grant) {
                  optionsPayload = stepUp.tokenPayload(grant);
                })
              : Promise.resolve(null);
            return stepPromise
              .then(function () {
                if (!passkeyMode) optionsPayload = { currentPassword: currentPassword };
                return api.passkeys.registerOptions(optionsPayload);
              })
              .then(function (data) {
                challengeId = data && data.challengeId;
                return webauthn.createCredential(data && data.publicKey);
              })
              .then(function (response) {
                return api.passkeys.registerVerify({
                  challengeId: challengeId,
                  response: response,
                  name: name,
                });
              });
          })
          .then(function (result) {
            busy = false;
            var codes = result && Array.isArray(result.recoveryCodes) ? result.recoveryCodes : null;
            if (codes && codes.length > 0) {
              hideModalThen(modal, modalEl, function () {
                recoveryCodesModal.open(codes, {
                  container: el.querySelector('#settings-modals') || document.body,
                  onContinue: function () {
                    session.setAuthMode('passkey');
                    state.authMode = 'passkey';
                    toast.show('Passkey added');
                    refreshAfterPasskeyChange();
                  },
                });
              });
              return;
            }
            hideModalThen(modal, modalEl, function () {
              session.setAuthMode('passkey');
              state.authMode = 'passkey';
              toast.show('Passkey added');
              refreshAfterPasskeyChange();
            });
          })
          .catch(function (err) {
            setBusy(false);
            var code = err && err.code;
            var message = err && err.message ? err.message : 'Could not add passkey';
            if (code === 'CREDENTIAL_EXISTS') message = 'This passkey is already registered.';
            setError(message);
          });
      });
    });
  }

  function openRemovePasskeyModal(target) {
    var lastPasskey = state.authMode === 'passkey' && state.passkeys.length === 1;
    showModal(
      passkeyRemovetpl,
      {
        name: target.name,
        lastPasskey: lastPasskey,
        secretKeyInMemory: !!vault.getSecretKey(),
      },
      function (modalEl, modal) {
        var errorBox = modalEl.querySelector('#passkey-remove-error');
        var confirm = modalEl.querySelector('#passkey-remove-confirm');
        var cancel = modalEl.querySelector('#passkey-remove-cancel');
        var closeBtn = modalEl.querySelector('.btn-close');
        var passwordInput = modalEl.querySelector('#passkey-remove-password');
        var secretInput = modalEl.querySelector('#passkey-remove-secret-key');
        var busy = false;
        var confirmLabel = lastPasskey ? 'Remove last passkey' : 'Remove passkey';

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
        function setBusy(nextBusy) {
          busy = nextBusy;
          if (confirm) {
            confirm.disabled = busy;
            if (busy) {
              confirm.innerHTML =
                '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>' +
                escapeHtml(confirmLabel);
            } else {
              confirm.textContent = confirmLabel;
            }
          }
          if (cancel) cancel.disabled = busy;
          if (closeBtn) closeBtn.disabled = busy;
        }
        function close() {
          if (!busy) modal.hide();
        }
        if (cancel) cancel.addEventListener('click', close);
        if (closeBtn) closeBtn.addEventListener('click', close);
        if (!confirm) return;
        confirm.addEventListener('click', function () {
          if (busy) return;
          setError('');
          if (!lastPasskey) {
            setBusy(true);
            stepUp
              .confirm({ purpose: 'remove-passkey' })
              .then(function (grant) {
                var payload = stepUp.tokenPayload(grant);
                payload.id = target.id;
                return api.passkeys.delete(payload);
              })
              .then(function () {
                busy = false;
                hideModalThen(modal, modalEl, function () {
                  toast.show('Passkey removed');
                  refreshAfterPasskeyChange();
                });
              })
              .catch(function (err) {
                setBusy(false);
                setError(err && err.message ? err.message : 'Could not remove passkey');
              });
            return;
          }

          var password = passwordInput ? passwordInput.value : '';
          if (password === '') {
            setError('Vault password is required');
            return;
          }
          var policyResult = passwordPolicy.validateNewPassword(password, { email: state.email });
          if (!policyResult.ok) {
            setError(policyResult.message);
            return;
          }
          var secretKey = vault.getSecretKey();
          if (!secretKey) {
            try {
              secretKey = crypto.normalizeSecretKey(secretInput ? secretInput.value : '');
            } catch (err) {
              setError('Secret Key must be 32 hexadecimal characters.');
              return;
            }
          }
          setBusy(true);
          vault
            .verifyVaultSecrets(password, secretKey)
            .catch(function (err) {
              var code = err && err.code;
              if (code === 'UNLOCK_FAILED' || code === 'INVALID_SECRET_KEY') {
                throw { code: code, message: 'Current password or Secret Key is incorrect.' };
              }
              throw err;
            })
            .then(function () {
              return stepUp.confirm({ purpose: 'remove-passkey' });
            })
            .then(function (grant) {
              var payload = stepUp.tokenPayload(grant);
              payload.id = target.id;
              payload.newPassword = password;
              return api.passkeys.delete(payload);
            })
            .then(function () {
              busy = false;
              hideModalThen(modal, modalEl, function () {
                session.setAuthMode('password');
                state.authMode = 'password';
                state.passkeys = [];
                state.recoveryCodesRemaining = 0;
                toast.show('Passkey removed. Password sign-in is enabled again.');
                refreshAfterPasskeyChange();
              });
            })
            .catch(function (err) {
              setBusy(false);
              setError(err && err.message ? err.message : 'Could not remove passkey');
            });
        });
      }
    );
  }

  function openRegenerateRecoveryCodesModal() {
    showModal(recoveryCodesRegenerateTpl, {}, function (modalEl, modal) {
      var errorBox = modalEl.querySelector('#recovery-codes-regenerate-error');
      var confirm = modalEl.querySelector('#recovery-codes-regenerate-confirm');
      var cancel = modalEl.querySelector('#recovery-codes-regenerate-cancel');
      var closeBtn = modalEl.querySelector('.btn-close');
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
      function setBusy(nextBusy) {
        busy = nextBusy;
        if (confirm) {
          confirm.disabled = busy;
          if (busy) {
            confirm.innerHTML =
              '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>' +
              'Regenerate recovery codes';
          } else {
            confirm.textContent = 'Regenerate recovery codes';
          }
        }
        if (cancel) cancel.disabled = busy;
        if (closeBtn) closeBtn.disabled = busy;
      }
      function close() {
        if (!busy) modal.hide();
      }
      if (cancel) cancel.addEventListener('click', close);
      if (closeBtn) closeBtn.addEventListener('click', close);
      if (!confirm) return;
      confirm.addEventListener('click', function () {
        if (busy) return;
        setError('');
        setBusy(true);
        stepUp
          .confirm({ purpose: 'regenerate-recovery-codes' })
          .then(function (grant) {
            return api.passkeys.regenerateRecoveryCodes(stepUp.tokenPayload(grant));
          })
          .then(function (result) {
            busy = false;
            setBusy(false);
            var codes = result && Array.isArray(result.recoveryCodes) ? result.recoveryCodes : [];
            hideModalThen(modal, modalEl, function () {
              recoveryCodesModal.open(codes, {
                container: el.querySelector('#settings-modals') || document.body,
                onContinue: function () {
                  state.recoveryCodesRemaining = codes.length;
                  toast.show('Recovery codes regenerated');
                  render();
                },
              });
            });
          })
          .catch(function (err) {
            setBusy(false);
            setError(err && err.message ? err.message : 'Could not regenerate recovery codes');
          });
      });
    });
  }

  function submitPasswordChange() {
    if (!el || state.passwordBusy) return;
    var currentInput = el.querySelector('#current-password');
    var newInput = el.querySelector('#new-password');
    var confirmInput = el.querySelector('#confirm-password');
    var secretInput = el.querySelector('#change-password-secret-key');
    var errorBox = el.querySelector('#change-password-error');
    var submit = el.querySelector('#change-password-submit');
    var current = currentInput ? currentInput.value : '';
    var next = newInput ? newInput.value : '';
    var confirm = confirmInput ? confirmInput.value : '';
    function fail(message) {
      if (errorBox) {
        errorBox.innerHTML =
          '<div class="alert alert-danger py-2" role="alert">' + escapeHtml(message) + '</div>';
      }
    }
    if (errorBox) errorBox.innerHTML = '';
    if (current === '') {
      fail('Current password is required');
      return;
    }
    var policyResult = passwordPolicy.validateNewPassword(next, { email: state.email });
    if (!policyResult.ok) {
      fail(policyResult.message);
      return;
    }
    if (next !== confirm) {
      fail('Passwords do not match');
      return;
    }
    if (next === current) {
      fail('New password must be different from the current password');
      return;
    }

    var secretKey = vault.getSecretKey();
    if (!secretKey) {
      try {
        secretKey = crypto.normalizeSecretKey(secretInput ? secretInput.value : '');
      } catch (err) {
        fail('Secret Key must be 32 hexadecimal characters.');
        return;
      }
    }

    var passkeyMode = state.authMode === 'passkey';
    state.passwordBusy = true;
    setButtonBusy(submit, 'Change password', true);
    var envelope = null;
    vault
      .preparePasswordChange(current, next, secretKey)
      .then(function (env) {
        envelope = env;
        if (!passkeyMode) {
          return api.account.changePassword({
            currentPassword: current,
            newPassword: next,
            vault: env,
          });
        }
        return stepUp.confirm({ purpose: 'change-password' }).then(function (grant) {
          var payload = stepUp.tokenPayload(grant);
          payload.vault = env;
          return api.account.changePassword(payload);
        });
      })
      .then(function () {
        return vault.applyPasswordChange(envelope);
      })
      .then(function () {
        state.passwordBusy = false;
        setButtonBusy(submit, 'Change password', false);
        if (currentInput) currentInput.value = '';
        if (newInput) newInput.value = '';
        if (confirmInput) confirmInput.value = '';
        if (secretInput) secretInput.value = '';
        if (errorBox) errorBox.innerHTML = '';
        toast.show('Password changed');
        return refreshSessions();
      })
      .catch(function (err) {
        state.passwordBusy = false;
        setButtonBusy(submit, 'Change password', false);
        var code = err && err.code;
        var message = err && err.message ? err.message : 'Could not change password';
        if (code === 'UNLOCK_FAILED' || code === 'INVALID_SECRET_KEY') {
          message = 'Current password or Secret Key is incorrect.';
        } else if (code === 'INVALID_PASSWORD' && /current password/i.test(message)) {
          message = 'Current password is incorrect.';
        }
        fail(message);
      });
  }

  function openDeleteDataModal() {
    var records = {
      transactions: store.getAll('transaction'),
      tags: store.getAll('tag'),
      tagRules: store.getAll('tag_rule'),
      redactionRules: store.getAll('redaction_rule'),
      importBatches: store.getAll('import_batch'),
    };
    function cat(list) {
      return { count: list.length, disabled: list.length === 0 };
    }
    var categories = {
      transactions: cat(records.transactions),
      tags: cat(records.tags),
      tagRules: cat(records.tagRules),
      redactionRules: cat(records.redactionRules),
      importBatches: cat(records.importBatches),
    };
    var passkeyMode = state.authMode === 'passkey';
    showModal(deleteDataTpl, { categories: categories, passkey: passkeyMode }, function (modalEl, modal) {
      var busy = false;
      var errorBox = modalEl.querySelector('#delete-data-error');
      var confirm = modalEl.querySelector('#delete-data-confirm');
      var passwordInput = modalEl.querySelector('#delete-data-password');
      var cancel = modalEl.querySelector('#delete-data-cancel');
      var closeBtn = modalEl.querySelector('.btn-close');
      var checkboxes = [
        modalEl.querySelector('#delete-data-transactions'),
        modalEl.querySelector('#delete-data-tags'),
        modalEl.querySelector('#delete-data-tag-rules'),
        modalEl.querySelector('#delete-data-redaction-rules'),
        modalEl.querySelector('#delete-data-import-batches'),
      ];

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
        var anyChecked = checkboxes.some(function (box) {
          return box && !box.disabled && box.checked;
        });
        if (passkeyMode) {
          if (confirm) confirm.disabled = busy || !anyChecked;
          return;
        }
        var hasPassword = passwordInput && passwordInput.value !== '';
        if (confirm) confirm.disabled = busy || !anyChecked || !hasPassword;
      }
      checkboxes.forEach(function (box) {
        if (box) box.addEventListener('change', updateConfirm);
      });
      if (passwordInput) {
        passwordInput.addEventListener('input', updateConfirm);
        passwordInput.addEventListener('change', updateConfirm);
      }
      updateConfirm();
      function close() {
        if (!busy) modal.hide();
      }
      if (cancel) cancel.addEventListener('click', close);
      if (closeBtn) closeBtn.addEventListener('click', close);
      if (!confirm) return;
      confirm.addEventListener('click', function () {
        if (busy || confirm.disabled) return;
        var selected = {
          transactions: modalEl.querySelector('#delete-data-transactions').checked,
          tags: modalEl.querySelector('#delete-data-tags').checked,
          tagRules: modalEl.querySelector('#delete-data-tag-rules').checked,
          redactionRules: modalEl.querySelector('#delete-data-redaction-rules').checked,
          importBatches: modalEl.querySelector('#delete-data-import-batches').checked,
        };
        var password = passwordInput ? passwordInput.value : '';
        busy = true;
        setError('');
        setButtonBusy(confirm, 'Delete selected data', true);
        var verifyPromise;
        if (passkeyMode) {
          verifyPromise = stepUp.confirm({ purpose: 'delete-data' });
        } else {
          verifyPromise = api.session.verify({ password: password });
        }
        verifyPromise
          .then(function () {
            var batch = deleteDataUtil.buildBatch(records, selected);
            undo.clear();
            return store.applyBatch(batch);
          })
          .then(function () {
            busy = false;
            modal.hide();
            toast.show('Selected data deleted');
            render();
          })
          .catch(function (err) {
            busy = false;
            setButtonBusy(confirm, 'Delete selected data', false);
            var code = err && err.code;
            var message =
              code === 'INVALID_PASSWORD'
                ? 'Incorrect password'
                : err && err.message
                  ? err.message
                  : 'Could not delete data';
            setError(message);
            updateConfirm();
          });
      });
    });
  }

  function openDeleteAccountModal() {
    var passkeyMode = state.authMode === 'passkey';
    showModal(deleteAccountTpl, { passkey: passkeyMode }, function (modalEl, modal) {
      var busy = false;
      var errorBox = modalEl.querySelector('#delete-account-error');
      var confirm = modalEl.querySelector('#delete-account-confirm');
      var passwordInput = modalEl.querySelector('#delete-account-password');
      var cancel = modalEl.querySelector('#delete-account-cancel');
      var closeBtn = modalEl.querySelector('.btn-close');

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
        if (confirm) {
          if (passkeyMode) confirm.disabled = busy;
          else confirm.disabled = busy || !passwordInput || passwordInput.value === '';
        }
      }
      if (passwordInput) {
        passwordInput.addEventListener('input', updateConfirm);
        passwordInput.addEventListener('change', updateConfirm);
      }
      updateConfirm();
      function close() {
        if (!busy) modal.hide();
      }
      if (cancel) cancel.addEventListener('click', close);
      if (closeBtn) closeBtn.addEventListener('click', close);
      if (!confirm) return;
      confirm.addEventListener('click', function () {
        if (busy || confirm.disabled) return;
        var password = passwordInput ? passwordInput.value : '';
        busy = true;
        setError('');
        setButtonBusy(confirm, 'Delete account', true);
        var deletePromise;
        if (passkeyMode) {
          deletePromise = stepUp
            .confirm({ purpose: 'delete-account' })
            .then(function (grant) {
              return api.account.delete(stepUp.tokenPayload(grant));
            });
        } else {
          deletePromise = api.account.delete({ password: password });
        }
        deletePromise
          .then(function () {
            var forgetPromise;
            try {
              forgetPromise = Promise.resolve(vault.forgetDevice());
            } catch (err) {
              forgetPromise = Promise.resolve(false);
            }
            return forgetPromise
              .catch(function () {})
              .then(function () {
                stepUp.clearRecoveryGrant();
                vault.lock();
                store.clear();
                session.clear();
                session.clearNotice();
                return session.refresh().catch(function () {});
              });
          })
          .then(function () {
            busy = false;
            modal.hide();
            if (window.history && typeof window.history.replaceState === 'function') {
              window.history.replaceState(null, '', '#/setup');
              if (typeof window.Event === 'function') {
                window.dispatchEvent(new window.Event('hashchange'));
              }
            } else {
              window.location.hash = '#/setup';
            }
            toast.show('Account deleted');
          })
          .catch(function (err) {
            busy = false;
            setButtonBusy(confirm, 'Delete account', false);
            var code = err && err.code;
            var message =
              code === 'INVALID_PASSWORD'
                ? 'Incorrect password'
                : err && err.message
                  ? err.message
                  : 'Could not delete account';
            setError(message);
            updateConfirm();
          });
      });
    });
  }

  function wireNewCards() {
    var themeSelect = el.querySelector('#theme-select');
    if (themeSelect) {
      themeSelect.addEventListener('change', function () {
        theme.setPreference(themeSelect.value);
        setSelectValue(themeSelect, theme.getPreference());
      });
    }

    var currencySelect = el.querySelector('#currency-select');
    if (currencySelect) {
      currencySelect.addEventListener('change', function () {
        var previous = accountSettings.get().currency;
        showAccountSettingsError('');
        accountSettings
          .setCurrency(currencySelect.value)
          .then(function (next) {
            setSelectValue(currencySelect, next.currency);
            toast.show('Currency updated');
          })
          .catch(function (err) {
            setSelectValue(currencySelect, previous);
            var message = normalizeError(err).message;
            showAccountSettingsError(message);
            toast.show(message);
          });
      });
    }

    var idleSelect = el.querySelector('#idle-timeout-select');
    if (idleSelect) {
      idleSelect.addEventListener('change', function () {
        var previous = accountSettings.get().idleTimeoutMinutes;
        var raw = idleSelect.value;
        var minutes = raw === 'never' ? null : Number(raw);
        showAccountSettingsError('');
        accountSettings
          .setIdleTimeout(minutes)
          .then(function (next) {
            setSelectValue(
              idleSelect,
              next.idleTimeoutMinutes === null ? 'never' : String(next.idleTimeoutMinutes)
            );
            toast.show('Inactivity timeout updated');
          })
          .catch(function (err) {
            setSelectValue(idleSelect, previous === null ? 'never' : String(previous));
            var message = normalizeError(err).message;
            showAccountSettingsError(message);
          });
      });
    }

    var passwordForm = el.querySelector('#change-password-form');
    if (passwordForm) {
      passwordForm.addEventListener('submit', function (event) {
        event.preventDefault();
        submitPasswordChange();
      });
    }
    var passwordSubmit = el.querySelector('#change-password-submit');
    if (passwordSubmit) {
      passwordSubmit.addEventListener('click', function (event) {
        event.preventDefault();
        submitPasswordChange();
      });
    }

    var exportBackupButton = el.querySelector('#export-backup-button');
    if (exportBackupButton) {
      exportBackupButton.addEventListener('click', function () {
        dataTransfer.exportBackup({ container: el.querySelector('#settings-modals') });
      });
    }
    var importBackupButton = el.querySelector('#import-backup-button');
    if (importBackupButton) {
      importBackupButton.addEventListener('click', function () {
        dataTransfer.openBackupImportModal({
          container: el.querySelector('#settings-modals'),
          onImported: render,
        });
      });
    }

    var deleteDataButton = el.querySelector('#delete-data-button');
    if (deleteDataButton) {
      deleteDataButton.addEventListener('click', openDeleteDataModal);
    }
    var deleteAccountButton = el.querySelector('#delete-account-button');
    if (deleteAccountButton) {
      deleteAccountButton.addEventListener('click', openDeleteAccountModal);
    }
    var storageRetry = el.querySelector('#storage-retry');
    if (storageRetry) {
      storageRetry.addEventListener('click', function () {
        loadQuota();
      });
    }
    var addPasskeyButton = el.querySelector('#add-passkey-button');
    if (addPasskeyButton) {
      addPasskeyButton.addEventListener('click', openAddPasskeyModal);
    }
    var regenerateButton = el.querySelector('#regenerate-recovery-codes-button');
    if (regenerateButton) {
      regenerateButton.addEventListener('click', openRegenerateRecoveryCodesModal);
    }
  }

  function wire() {
    wireNewCards();
    var retry = el.querySelector('#settings-retry');
    if (retry) retry.addEventListener('click', load);
    Array.prototype.forEach.call(el.querySelectorAll('tr[data-session-id]'), function (row) {
      var id = row.getAttribute('data-session-id');
      var target = findSession(id);
      if (!target) return;
      var details = row.querySelector('[data-action="session-details"]');
      if (details) {
        details.addEventListener('click', function () {
          openSessionDetailsModal(target);
        });
      }
      var signout = row.querySelector('[data-action="signout"]');
      if (signout) {
        signout.addEventListener('click', function () {
          openRevokeModal(target);
        });
      }
    });
    Array.prototype.forEach.call(el.querySelectorAll('tr[data-device-id]'), function (row) {
      var id = row.getAttribute('data-device-id');
      var target = findDevice(id);
      if (!target) return;
      var details = row.querySelector('[data-action="device-details"]');
      if (details) {
        details.addEventListener('click', function () {
          openDeviceDetailsModal(target);
        });
      }
      var forget = row.querySelector('[data-action="forget-device"]');
      if (forget) {
        forget.addEventListener('click', function () {
          openForgetModal(target);
        });
      }
    });
    Array.prototype.forEach.call(el.querySelectorAll('#passkeys-table tr[data-passkey-id]'), function (row) {
      var id = row.getAttribute('data-passkey-id');
      var target = null;
      for (var i = 0; i < state.passkeys.length; i++) {
        if (String(state.passkeys[i].id) === String(id)) {
          target = state.passkeys[i];
          break;
        }
      }
      if (!target) return;
      var removeButton = row.querySelector('[data-action="remove-passkey"]');
      if (removeButton) {
        removeButton.addEventListener('click', function () {
          if (removeButton.disabled) return;
          openRemovePasskeyModal(target);
        });
      }
    });
    rowActions.wire(el);
  }

  function mount(container) {
    el = container;
    state = {
      loading: true,
      error: null,
      sessions: [],
      devices: [],
      passkeys: [],
      authMode: null,
      recoveryCodesRemaining: 0,
      remembered: false,
      email: '',
      passwordBusy: false,
      section: sectionFromHash(window.location.hash),
      quotaLoading: false,
      quota: null,
      quotaError: null,
    };
    var current = session.getState();
    state.email = current && current.user && current.user.email ? String(current.user.email) : '';
    void load();
  }

  function unmount() {
    el = null;
    state.passwordBusy = false;
  }

  function update(hash) {
    var next = sectionFromHash(hash);
    if (next === state.section) return;
    state.section = next;
    applySection();
    scrollContainer.reset();
  }

  return { mount: mount, unmount: unmount, update: update };
});
