/**
 * Settings view: account sessions, device controls and recovery-kit download.
 */
define([
  '../api',
  '../util/session',
  '../util/toast',
  '../util/format',
  '../components/vault',
  '../components/encrypted-store',
  '../components/recovery-kit',
  'bootstrap',
  'hbs!templates/settings',
  'hbs!templates/forget-device-modal',
  'hbs!templates/session-revoke-modal',
  'hbs!templates/session-forget-modal',
], function (
  api,
  session,
  toast,
  format,
  vault,
  store,
  recoveryKit,
  bootstrap,
  settingsTpl,
  forgetDeviceTpl,
  sessionRevokeTpl,
  sessionForgetTpl
) {
  'use strict';

  var REMEMBERED_STATUS = 'This browser is remembered and unlocks automatically after a reload.';
  var NOT_REMEMBERED_STATUS =
    'This browser is not remembered. You will need your recovery kit (Secret Key) after signing in again.';

  /** @type {HTMLElement|null} */
  var el = null;
  var state = {
    loading: true,
    error: null,
    sessions: [],
    remembered: false,
    email: '',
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

  function render() {
    if (!el) return;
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
    modal.show();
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
      if (cancel) cancel.addEventListener('click', function () { modal.hide(); });
      var closeBtn = modalEl.querySelector('.btn-close');
      if (closeBtn) closeBtn.addEventListener('click', function () { modal.hide(); });
      if (!confirm) return;
      confirm.addEventListener('click', function () {
        var removed = vault.forgetDevice();
        if (!removed) {
          if (errorBox) {
            errorBox.innerHTML =
              '<div class="alert alert-danger py-2">Could not forget this device. Check browser storage settings and try again.</div>';
          }
          toast.show('Could not forget this device.');
          return;
        }
        state.remembered = false;
        modal.hide();
        render();
        toast.show('This device was forgotten');
      });
    });
  }

  function wire() {
    var retry = el.querySelector('#settings-retry');
    if (retry) retry.addEventListener('click', load);
    var download = el.querySelector('#download-recovery-kit-button');
    if (download) {
      download.addEventListener('click', function () {
        var secretKey = vault.getSecretKey();
        if (!secretKey) {
          toast.show('Secret Key is not available.');
          return;
        }
        try {
          recoveryKit.download({
            email: state.email || vault.getEmail(),
            secretKey: secretKey,
          });
          toast.show('Recovery kit downloaded');
        } catch (err) {
          toast.show('Could not download recovery kit.');
        }
      });
    }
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
    };
    load();
  }

  function unmount() {
    el = null;
  }

  return { mount: mount, unmount: unmount };
});
