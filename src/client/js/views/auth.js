/**
 * Auth views: `#/login` and `#/setup`.
 */
define(
  [
    '../api',
    '../util/session',
    '../components/redaction-vault',
    'hbs!templates/partials/auth-hero',
    'hbs!templates/login',
    'hbs!templates/setup',
  ],
  function (api, session, vault, authHeroTpl, loginTpl, setupTpl) {
  'use strict';

  /** @type {HTMLElement|null} */
  var el = null;
  var mode = 'login';
  var busy = false;
  var error = null;

  function mount(container) {
    el = container;
    var hash = window.location.hash || '';
    mode = hash.indexOf('#/setup') === 0 ? 'setup' : 'login';
    busy = false;
    error = null;
    render();
  }

  function unmount() {
    el = null;
  }

  /**
   * Turn a `next` query value into a safe internal hash, or `#/`.
   * Accepts either `#/path` or `/path`; rejects absolute URLs, protocol-relative
   * paths, and the auth routes themselves.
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

  function render() {
    if (!el) return;
    var view = {
      busy: busy,
      error: error,
      notice: mode === 'login' ? session.getState().notice : null,
    };
    el.innerHTML = (mode === 'setup' ? setupTpl : loginTpl)(view);
    bind();
  }

  function bind() {
    var form = el.querySelector(mode === 'setup' ? '#setup-form' : '#login-form');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      submit();
    });
    var button = el.querySelector(mode === 'setup' ? '#setup-submit' : '#login-submit');
    if (button) {
      button.addEventListener('click', function (event) {
        event.preventDefault();
        submit();
      });
    }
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
      if (password.length < 8) {
        fail('Password must be at least 8 characters');
        return;
      }
      startRequest(api.session.setup({ email: email, password: password }), password);
      return;
    }

    startRequest(api.session.login({ email: email, password: password }), password);
  }

  function startRequest(promise, password) {
    busy = true;
    render();
    promise
      .then(function (data) {
        // Auto-unlock the password-derived redaction vault before navigating;
        // failures resolve without blocking login.
        return vault.autoUnlock(password).catch(function () {
          return null;
        }).then(function () {
          busy = false;
          session.setUser(data && data.user ? data.user : null, data ? data.expiresAt : null);
          session.clearNotice();
          window.location.hash = readNext();
        });
      })
      .catch(function (err) {
        busy = false;
        error = err && err.message ? err.message : 'Something went wrong';
        render();
      });
  }

  return { mount: mount, unmount: unmount };
});
