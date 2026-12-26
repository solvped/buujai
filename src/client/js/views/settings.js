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
  '../util/format',
  '../util/delete-data',
  '../util/crypto',
  '../components/vault',
  '../components/encrypted-store',
  '../components/account-settings',
  '../components/modal-focus',
  '../util/theme',
  'bootstrap',
  'hbs!templates/settings',
  'hbs!templates/forget-device-modal',
  'hbs!templates/session-revoke-modal',
  'hbs!templates/session-forget-modal',
  'hbs!templates/delete-data-modal',
  'hbs!templates/delete-account-modal',
], function (
  api,
  session,
  toast,
  format,
  deleteDataUtil,
  crypto,
  vault,
  store,
  accountSettings,
  modalFocus,
  theme,
  bootstrap,
  settingsTpl,
  forgetDeviceTpl,
  sessionRevokeTpl,
  sessionForgetTpl,
  deleteDataTpl,
  deleteAccountTpl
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
    remembered: false,
    email: '',
    passwordBusy: false,
  };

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

  function render() {
    if (!el) return;
    var settings = accountSettings.get();
    var themePref = theme.getPreference();
    var sessions = state.sessions.map(function (item) {
      return {
        id: item.id,
        current: !!item.current,
        userAgent: item.userAgent || 'Unknown browser',
        createdAt: item.createdAt,
        lastSeenAt: item.lastSeenAt,
        createdAtDisplay: format.formatDateTime(item.createdAt),
        lastSeenAtDisplay: format.formatDateTime(item.lastSeenAt),
      };
    });
    el.innerHTML = settingsTpl({
      loading: state.loading,
      error: state.error,
      sessions: sessions,
      forgetDisabled: !state.remembered,
      deviceStatus: state.remembered ? REMEMBERED_STATUS : NOT_REMEMBERED_STATUS,
      needsSecretKey: !vault.getSecretKey(),
      currencyOptions: currencyOptions(settings.currency),
      idleTimeoutOptions: idleTimeoutOptions(settings.idleTimeoutMinutes),
      themeOptions: themeOptions(themePref),
    });
    wire();
  }

  function load() {
    if (!el) return Promise.resolve();
    state.loading = true;
    state.error = null;
    render();
    return Promise.all([api.sessions.list(), session.refresh()])
      .then(function (results) {
        if (!el) return;
        state.loading = false;
        var data = results[0] || {};
        state.sessions = Array.isArray(data.items) ? data.items : [];
        var current = session.getState();
        state.email = current && current.user && current.user.email ? current.user.email : '';
        state.remembered = vault.hasTrustedDevice();
        render();
      })
      .catch(function (err) {
        if (!el) return;
        state.loading = false;
        state.error = normalizeError(err);
        render();
      });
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

  function removeSession(id) {
    state.sessions = state.sessions.filter(function (item) {
      return String(item.id) !== String(id);
    });
    render();
  }

  function logoutCurrent() {
    api.session
      .logout()
      .catch(function () {})
      .then(function () {
        vault.lock();
        store.clear();
        session.clear();
        session.clearNotice();
        window.location.hash = '#/login';
      });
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
            busy = false;
            modal.hide();
            removeSession(target.id);
            toast.show('Session signed out');
          })
          .catch(function (err) {
            if (err && err.code === 'SESSION_NOT_FOUND') {
              busy = false;
              modal.hide();
              removeSession(target.id);
              toast.show('Session signed out');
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

  function openForgetRemoteModal(target) {
    showModal(sessionForgetTpl, { userAgent: target.userAgent || 'Unknown browser' }, function (modalEl, modal) {
      var errorBox = modalEl.querySelector('#session-forget-error');
      var cancel = modalEl.querySelector('#session-forget-cancel');
      var confirm = modalEl.querySelector('#session-forget-confirm');
      var busy = false;
      if (cancel) cancel.addEventListener('click', function () { if (!busy) modal.hide(); });
      var closeBtn = modalEl.querySelector('.btn-close');
      if (closeBtn) closeBtn.addEventListener('click', function () { if (!busy) modal.hide(); });
      if (!confirm) return;
      function finishGone() {
        busy = false;
        modal.hide();
        removeSession(target.id);
        toast.show('Device forgotten');
      }
      confirm.addEventListener('click', function () {
        if (busy) return;
        busy = true;
        errorBox.innerHTML = '';
        confirm.disabled = true;
        confirm.innerHTML =
          '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Forget device';
        api.sessions
          .forget({ id: target.id })
          .then(function () {
            finishGone();
          })
          .catch(function (err) {
            if (err && err.code === 'SESSION_NOT_FOUND') {
              finishGone();
              return;
            }
            busy = false;
            confirm.disabled = false;
            confirm.textContent = 'Forget device';
            errorBox.innerHTML =
              '<div class="alert alert-danger py-2">' +
              escapeHtml(err && err.message ? err.message : 'Could not forget device') +
              '</div>';
          });
      });
    });
  }

  function openForgetModal() {
    showModal(forgetDeviceTpl, {}, function (modalEl, modal) {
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

      function finishFailure() {
        busy = false;
        setButtonBusy(confirm, 'Forget device', false);
        showError('Could not forget this device. Check browser storage settings and try again.');
        toast.show('Could not forget this device.');
      }

      confirm.addEventListener('click', function () {
        if (busy) return;
        busy = true;
        if (errorBox) errorBox.innerHTML = '';
        setButtonBusy(confirm, 'Forget device', true);
        var promise;
        try {
          promise = Promise.resolve(vault.forgetDevice());
        } catch (err) {
          promise = Promise.resolve(false);
        }
        promise.then(
          function (removed) {
            if (!removed) {
              finishFailure();
              return;
            }
            busy = false;
            state.remembered = false;
            modal.hide();
            render();
            toast.show('This device was forgotten');
          },
          function () {
            finishFailure();
          }
        );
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
    var nextLength = Array.from(String(next)).length;
    if (nextLength < 15 || nextLength > 200) {
      fail('Password must be between 15 and 200 characters');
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

    state.passwordBusy = true;
    setButtonBusy(submit, 'Change password', true);
    var envelope = null;
    vault
      .preparePasswordChange(current, next, secretKey)
      .then(function (env) {
        envelope = env;
        return api.account.changePassword({
          currentPassword: current,
          newPassword: next,
          vault: env,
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
        if (code === 'UNLOCK_FAILED') {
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
    showModal(deleteDataTpl, { categories: categories }, function (modalEl, modal) {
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
        api.session
          .verify({ password: password })
          .then(function () {
            var batch = deleteDataUtil.buildBatch(records, selected);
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
    showModal(deleteAccountTpl, {}, function (modalEl, modal) {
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
          confirm.disabled = busy || !passwordInput || passwordInput.value === '';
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
        api.account
          .delete({ password: password })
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

    var deleteDataButton = el.querySelector('#delete-data-button');
    if (deleteDataButton) {
      deleteDataButton.addEventListener('click', openDeleteDataModal);
    }
    var deleteAccountButton = el.querySelector('#delete-account-button');
    if (deleteAccountButton) {
      deleteAccountButton.addEventListener('click', openDeleteAccountModal);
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
      var signout = row.querySelector('[data-action="signout"]');
      if (signout) {
        signout.addEventListener('click', function () {
          if (target.current) logoutCurrent();
          else openRevokeModal(target);
        });
      }
      if (target.current) {
        var forget = row.querySelector('#forget-device-button');
        if (forget) {
          forget.addEventListener('click', function () {
            if (forget.disabled) return;
            openForgetModal();
          });
        }
      } else {
        var remoteForget = row.querySelector('[data-action="forget-device-remote"]');
        if (remoteForget) {
          remoteForget.addEventListener('click', function () {
            openForgetRemoteModal(target);
          });
        }
      }
    });
  }

  function mount(container) {
    el = container;
    state = {
      loading: true,
      error: null,
      sessions: [],
      remembered: false,
      email: '',
      passwordBusy: false,
    };
    load();
  }

  function unmount() {
    el = null;
    state.passwordBusy = false;
  }

  return { mount: mount, unmount: unmount };
});
