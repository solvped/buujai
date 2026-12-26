/**
 * Hash router with the session + vault guard. Mounts a view per route and
 * renders the authenticated app shell (sidebar + topbar) or the split auth
 * layout.
 *
 * Before mounting a data view the router calls `vault.ensureReady()` (which
 * decrypts from the trusted-device record on reload) and shows the global
 * corrupt / unsupported error cards when needed.
 */
define(
  [
    './views/import',
    './views/transactions',
    './views/tags',
    './views/rules',
    './views/privacy',
    './views/settings',
    './views/reports',
    './views/auth',
    './util/session',
    './util/idle',
    './components/vault',
    './components/encrypted-store',
    './components/account-settings',
    './components/modal-focus',
    './components/idle',
    './api',
    'bootstrap',
    'hbs!templates/partials/source-link',
    'hbs!templates/partials/app-nav',
    'hbs!templates/partials/app-topbar',
    'hbs!templates/vault-corrupt',
    'hbs!templates/vault-unsupported',
    'hbs!templates/vault-reset-modal',
  ],
  function (
    importView,
    transactionsView,
    tagsView,
    rulesView,
    privacyView,
    settingsView,
    reportsView,
    authView,
    session,
    idleUtil,
    vault,
    store,
    accountSettings,
    modalFocus,
    idle,
    api,
    bootstrap,
    sourceLinkTpl,
    appNavTpl,
    appTopbarTpl,
    corruptTpl,
    unsupportedTpl,
    resetModalTpl
  ) {
    'use strict';

    var IMPORT_HASH = '#/import';
    var SESSION_CHECK_INTERVAL_MS = 60000;
    var FORGOTTEN_NOTICE =
      'This device was forgotten by another session. Sign in with your recovery kit.';
    var SESSION_ENDED_NOTICE = 'Your session ended. Please sign in again.';
    var IDLE_EXPIRED_NOTICE = 'Your session expired due to inactivity. Please sign in again.';

    var NAV_ITEMS = [
      { key: 'overview', label: 'Overview', href: '#/reports', icon: 'overview' },
      { key: 'transactions', label: 'Transactions', href: '#/transactions', icon: 'transactions' },
      { key: 'import', label: 'Import', href: '#/import', icon: 'import' },
      { key: 'tags', label: 'Tags', href: '#/tags', icon: 'tags' },
      { key: 'rules', label: 'Rules', href: '#/rules', icon: 'rules' },
      { key: 'redaction', label: 'Redaction', href: '#/redaction', icon: 'privacy' },
    ];

    // Order matters: auth routes before `#/`; the catch-all `#/` must come last.
    var ROUTES = [
      { hash: '#/login', view: authView },
      { hash: '#/setup', view: authView },
      { hash: '#/import', view: importView },
      { hash: '#/transactions', view: transactionsView },
      { hash: '#/tags', view: tagsView },
      { hash: '#/rules', view: rulesView },
      { hash: '#/redaction', view: privacyView },
      { hash: '#/settings', view: settingsView },
      { hash: '#/reports', view: reportsView },
      { hash: '#/', view: reportsView },
    ];

    /** @type {{mount: Function, unmount?: Function}|null} */
    var current = null;
    var lastRendered = null;
    var renderSeq = 0;
    var handlingUnauthenticated = false;
    var mountElRef = null;
    var watcher = {
      active: false,
      intervalId: null,
      focusHandler: null,
      visibilityHandler: null,
      checking: null,
      generation: 0,
      win: null,
      doc: null,
    };

    function normalizeHash() {
      var hash = window.location.hash;
      if (!hash || hash === '#' || hash === '#/') return '#/';
      return hash;
    }

    function pathOf(hash) {
      return hash.split('?')[0];
    }

    function isImportHash(hash) {
      return hash.indexOf(IMPORT_HASH) === 0;
    }

    function isAuthPath(hash) {
      var path = pathOf(hash);
      return path === '#/login' || path === '#/setup';
    }

    function matchRoute(hash) {
      for (var i = 0; i < ROUTES.length; i++) {
        var route = ROUTES[i];
        if (route.hash === '#/') {
          if (hash === '#/' || hash.indexOf('#/?') === 0) return route;
        } else if (hash.indexOf(route.hash) === 0) {
          return route;
        }
      }
      return null;
    }

    /**
     * Derive the active nav key and topbar title from the hash path.
     * @param {string} hash
     * @returns {{key: string|null, title: string}}
     */
    function navMeta(hash) {
      var path = pathOf(hash);
      if (path === '' || path === '#' || path === '#/') return { key: 'overview', title: 'Overview' };
      var candidates = [
        { prefix: '#/transactions', key: 'transactions', title: 'Transactions' },
        { prefix: '#/import', key: 'import', title: 'Import' },
        { prefix: '#/tags', key: 'tags', title: 'Tags' },
        { prefix: '#/rules', key: 'rules', title: 'Rules' },
        { prefix: '#/redaction', key: 'redaction', title: 'Redaction' },
        { prefix: '#/privacy', key: 'redaction', title: 'Redaction' },
        { prefix: '#/settings', key: null, title: 'Settings' },
        { prefix: '#/reports', key: 'overview', title: 'Overview' },
      ];
      candidates.sort(function (a, b) {
        return b.prefix.length - a.prefix.length;
      });
      for (var i = 0; i < candidates.length; i++) {
        if (path.indexOf(candidates[i].prefix) === 0) {
          return { key: candidates[i].key, title: candidates[i].title };
        }
      }
      return { key: null, title: 'Buujai' };
    }

    /**
     * Decide where an authenticated/unauthenticated user may be.
     * @param {string} hash
     * @returns {string|null}
     */
    function guardTarget(hash) {
      var path = pathOf(hash);
      var state = session.getState();

      if (state.setupRequired) {
        return path === '#/setup' ? null : '#/setup';
      }
      if (!state.authenticated) {
        if (path === '#/login') return null;
        if (path === '#/setup') return '#/login';
        return '#/login?next=' + encodeURIComponent(hash.replace(/^#/, ''));
      }
      if (path === '#/login' || path === '#/setup') return '#/';
      return null;
    }

    function renderChrome(hash) {
      var shell = document.getElementById('app-shell');
      var navEl = document.getElementById('app-nav');
      var topbarEl = document.getElementById('app-topbar');
      var authRoute = isAuthPath(hash);

      if (shell) shell.classList.toggle('app-shell--auth', authRoute);

      if (authRoute) {
        if (navEl) navEl.innerHTML = '';
        if (topbarEl) topbarEl.innerHTML = '';
        return;
      }

      var state = session.getState();
      var meta = navMeta(hash);

      if (navEl) {
        navEl.innerHTML = appNavTpl({
          items: NAV_ITEMS.map(function (item) {
            return {
              key: item.key,
              label: item.label,
              href: item.href,
              icon: item.icon,
              active: item.key === meta.key,
            };
          }),
        });
      }

      if (topbarEl) {
        var user = state.user || {};
        var email = user.email ? String(user.email) : '';
        topbarEl.innerHTML = appTopbarTpl({
          title: meta.title,
          authenticated: state.authenticated,
          user: user,
          avatarInitial: email ? email.charAt(0).toUpperCase() : 'B',
        });
        var logout = topbarEl.querySelector('#logout-button');
        if (logout) logout.addEventListener('click', handleLogout);
        var settingsLink = topbarEl.querySelector('#nav-settings-link');
        if (settingsLink) {
          settingsLink.addEventListener('click', function (event) {
            if (event) event.preventDefault();
            var menuButton = topbarEl.querySelector('#nav-user-menu');
            if (menuButton) menuButton.setAttribute('aria-expanded', 'false');
            var menu = topbarEl.querySelector('.dropdown-menu');
            if (menu) menu.classList.remove('show');
            window.location.hash = '#/settings';
          });
        }
      }
    }

    function writeLogoutStorage(at) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(
            idleUtil.IDLE_LOGOUT_STORAGE_KEY,
            String(at === undefined ? Date.now() : at)
          );
        }
      } catch (err) {
        /* storage blocked */
      }
    }

    function stopIdle() {
      try {
        idle.stop();
      } catch (err) {
        /* ignore */
      }
    }

    function startIdle() {
      var minutes = session.getState().idleTimeoutMinutes;
      if (idle.getState().active) {
        idle.setTimeoutMinutes(minutes);
        return;
      }
      idle.start({
        timeoutMinutes: minutes,
        onExpire: handleIdleExpire,
      });
    }

    function syncIdle(hash) {
      var state = session.getState();
      if (state.authenticated && !isAuthPath(hash)) startIdle();
      else stopIdle();
    }

    function handleIdleExpire(info) {
      var remote = !!(info && info.remote);
      stopWatcher();
      try {
        idle.stop();
      } catch (err) {
        /* ignore */
      }
      if (!remote) writeLogoutStorage(info && info.at !== undefined ? info.at : Date.now());
      function finish() {
        vault.lock();
        store.clear();
        session.clear();
        var hash = normalizeHash();
        var path = pathOf(hash);
        var target = '#/login';
        if (path !== '#/login' && path !== '#/setup') {
          target += '?next=' + encodeURIComponent(hash.replace(/^#/, ''));
        }
        session.setNotice(IDLE_EXPIRED_NOTICE);
        lastRendered = null;
        if (window.location.hash === target) {
          if (mountElRef) resolveAndRender(mountElRef);
        } else {
          window.location.hash = target;
        }
      }
      if (remote) {
        finish();
        return;
      }
      api.session
        .logout()
        .catch(function () {})
        .then(finish);
    }

    function handleLogout() {
      stopWatcher();
      stopIdle();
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

    function forgetLocalDeviceBestEffort() {
      try {
        var promise = vault.forgetDevice();
        if (promise && typeof promise.catch === 'function') promise.catch(function () {});
      } catch (err) {
        /* best effort */
      }
    }

    function redirectToLoginWithNotice(notice) {
      session.setNotice(notice);
      var hash = normalizeHash();
      if (pathOf(hash) === '#/login') {
        lastRendered = null;
        if (mountElRef) resolveAndRender(mountElRef);
        return;
      }
      lastRendered = null;
      window.location.hash = '#/login?next=' + encodeURIComponent(hash.replace(/^#/, ''));
    }

    function handleForgotten() {
      stopWatcher();
      stopIdle();
      forgetLocalDeviceBestEffort();
      vault.lock();
      store.clear();
      session.clear();
      redirectToLoginWithNotice(FORGOTTEN_NOTICE);
    }

    function handleSessionEnded() {
      stopWatcher();
      stopIdle();
      vault.lock();
      store.clear();
      session.clear();
      redirectToLoginWithNotice(SESSION_ENDED_NOTICE);
    }

    function handleSetupRequired() {
      stopWatcher();
      stopIdle();
      forgetLocalDeviceBestEffort();
      vault.lock();
      store.clear();
      session.clear();
      lastRendered = null;
      if (window.location.hash !== '#/setup') {
        window.location.hash = '#/setup';
      }
      if (mountElRef) resolveAndRender(mountElRef);
    }

    function reconcileIdleTimeout() {
      try {
        accountSettings.syncIdleTimeout().catch(function () {});
      } catch (err) {
        /* ignore */
      }
    }

    function handleUnauthenticated(code) {
      if (handlingUnauthenticated) return;
      handlingUnauthenticated = true;
      setTimeout(function () {
        handlingUnauthenticated = false;
        if (code === 'SESSION_FORGOTTEN') {
          handleForgotten();
          return;
        }
        if (!session.getState().authenticated) return;
        stopWatcher();
        stopIdle();
        vault.lock();
        store.clear();
        session.clear();
        redirectToLoginWithNotice('Your session expired. Please sign in again.');
      }, 0);
    }

    function startWatcher() {
      if (watcher.active) return;
      var win = typeof window !== 'undefined' ? window : null;
      var doc = typeof document !== 'undefined' ? document : win && win.document ? win.document : null;
      watcher.active = true;
      watcher.win = win;
      watcher.doc = doc;
      watcher.generation++;
      watcher.focusHandler = function () {
        checkSession();
      };
      watcher.visibilityHandler = function () {
        if (watcher.doc && watcher.doc.visibilityState === 'visible') {
          checkSession();
        }
      };
      if (win && win.addEventListener) win.addEventListener('focus', watcher.focusHandler);
      if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', watcher.visibilityHandler);
      var id = setInterval(function () {
        checkSession();
      }, SESSION_CHECK_INTERVAL_MS);
      if (id && typeof id.unref === 'function') id.unref();
      watcher.intervalId = id;
    }

    function stopWatcher() {
      watcher.generation++;
      if (watcher.intervalId !== null && watcher.intervalId !== undefined) {
        clearInterval(watcher.intervalId);
        watcher.intervalId = null;
      }
      if (watcher.win && watcher.focusHandler && watcher.win.removeEventListener) {
        watcher.win.removeEventListener('focus', watcher.focusHandler);
      }
      if (watcher.doc && watcher.visibilityHandler && watcher.doc.removeEventListener) {
        watcher.doc.removeEventListener('visibilitychange', watcher.visibilityHandler);
      }
      watcher.win = null;
      watcher.doc = null;
      watcher.focusHandler = null;
      watcher.visibilityHandler = null;
      watcher.checking = null;
      watcher.active = false;
    }

    function syncWatcher(hash) {
      var state = session.getState();
      if (state.authenticated && !isAuthPath(hash)) startWatcher();
      else stopWatcher();
    }

    function checkSession() {
      if (watcher.checking) return watcher.checking;
      if (!watcher.active) return Promise.resolve(null);
      var state = session.getState();
      if (!state.authenticated || isAuthPath(normalizeHash())) return Promise.resolve(state);
      var generation = watcher.generation;
      var wasAuthenticated = state.authenticated;
      var promise = session.refresh().then(
        function (next) {
          if (watcher.checking === promise) watcher.checking = null;
          if (generation !== watcher.generation || !watcher.active) return next;
          if (!wasAuthenticated) return next;
          if (next && next.setupRequired) {
            handleSetupRequired();
            return next;
          }
          if (next && next.forgotten) {
            handleForgotten();
            return next;
          }
          if (next && !next.authenticated) {
            handleSessionEnded();
            return next;
          }
          return next;
        },
        function () {
          if (watcher.checking === promise) watcher.checking = null;
          return null;
        }
      );
      watcher.checking = promise;
      return promise;
    }

    function renderView(mountEl, hash) {
      if (current && current.unmount) current.unmount();
      var route = matchRoute(hash);
      current = route ? route.view : null;
      renderChrome(hash);
      if (current) {
        current.mount(mountEl);
        return;
      }
      mountEl.innerHTML =
        '<div class="alert alert-secondary">Nothing here yet. Go to <a href="#/import">Import</a>.</div>';
    }

    function renderGlobalCard(mountEl, hash, kind) {
      if (current && current.unmount) current.unmount();
      current = null;
      renderChrome(hash);
      mountEl.innerHTML = kind === 'corrupt' ? corruptTpl({}) : unsupportedTpl({});
      if (kind !== 'corrupt') return;

      var resetButton = mountEl.querySelector('#reset-vault-button');
      if (!resetButton) return;
      resetButton.addEventListener('click', function () {
        var state = session.getState();
        var prefilledEmail =
          (state && state.user && state.user.email) || vault.getEmail() || '';
        var holder = document.createElement('div');
        holder.innerHTML = resetModalTpl({ email: prefilledEmail });
        var modalEl = holder.firstElementChild;
        document.body.appendChild(modalEl);
        var modal = new bootstrap.Modal(modalEl);
        modalEl.addEventListener('hidden.bs.modal', function () {
          if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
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
                session.setNotice('Encrypted data was deleted. Sign in to create a new vault.');
                return session.refresh().catch(function () {});
              })
              .then(function () {
                resetBusy = false;
                lastRendered = null;
                window.location.hash = '#/login';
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
      });
    }

    function resolveAndRender(mountEl) {
      if (!session.getState().loaded) return;

      var hash = normalizeHash();
      if (hash === '#/privacy' || hash.indexOf('#/privacy?') === 0 || hash.indexOf('#/privacy/') === 0) {
        var redirected = '#/redaction' + hash.slice('#/privacy'.length);
        if (window.history && window.history.replaceState) {
          window.history.replaceState(null, '', redirected);
        } else {
          window.location.hash = redirected;
        }
        hash = redirected;
      }
      var target = guardTarget(hash);
      if (target && target !== hash) {
        window.location.hash = target;
        hash = target;
      }
      syncWatcher(hash);
      syncIdle(hash);

      if (!isImportHash(hash) && importView.hasStagedBatch()) {
        importView.confirmDiscard(
          function () {
            lastRendered = null;
            resolveAndRender(mountEl);
          },
          function () {
            window.location.hash = IMPORT_HASH;
          }
        );
        return;
      }

      if (session.getState().authenticated && vault.isReady()) {
        var updatedRoute = matchRoute(hash);
        if (
          updatedRoute &&
          current === updatedRoute.view &&
          typeof current.update === 'function'
        ) {
          current.update(hash);
          lastRendered = hash;
          renderChrome(hash);
          return;
        }
      }

      if (hash === lastRendered) return;

      var seq = ++renderSeq;

      if (isAuthPath(hash) || !session.getState().authenticated) {
        lastRendered = hash;
        renderView(mountEl, hash);
        return;
      }

      if (vault.isReady()) {
        lastRendered = hash;
        reconcileIdleTimeout();
        renderView(mountEl, hash);
        return;
      }

      renderChrome(hash);
      mountEl.innerHTML =
        '<div class="text-center py-5"><span class="spinner-border" role="status" aria-label="Loading"></span></div>';

      vault
        .ensureReady()
        .then(function (result) {
          if (seq !== renderSeq) return;
          if (result.status === 'ready') {
            lastRendered = hash;
            reconcileIdleTimeout();
            renderView(mountEl, hash);
            return;
          }
          if (result.status === 'login') {
            lastRendered = null;
            var nextHash = '#/login?next=' + encodeURIComponent(hash.replace(/^#/, ''));
            if (window.location.hash === nextHash) {
              resolveAndRender(mountEl);
            } else {
              window.location.hash = nextHash;
            }
            return;
          }
          if (result.status === 'corrupt' || result.status === 'unsupported') {
            lastRendered = hash;
            renderGlobalCard(mountEl, hash, result.status);
            return;
          }
          lastRendered = hash;
          renderView(mountEl, hash);
        })
        .catch(function () {
          if (seq !== renderSeq) return;
          lastRendered = hash;
          renderGlobalCard(mountEl, hash, 'corrupt');
        });
    }

    function start(mountEl) {
      mountElRef = mountEl;
      api.onUnauthenticated(handleUnauthenticated);
      session.subscribe(function (state) {
        if (state.authenticated && idle.getState().active) {
          idle.setTimeoutMinutes(state.idleTimeoutMinutes);
        }
      });
      window.addEventListener('hashchange', function () {
        resolveAndRender(mountEl);
      });
      return session.refresh().then(
        function (state) {
          if (state && state.setupRequired) {
            handleSetupRequired();
            return;
          }
          if (state && state.forgotten) {
            handleForgotten();
            return;
          }
          resolveAndRender(mountEl);
        },
        function () {
          session.getState().loaded = true;
          session.clear();
          resolveAndRender(mountEl);
        }
      );
    }

    return {
      start: start,
      checkSession: checkSession,
      stopWatcher: stopWatcher,
      SESSION_CHECK_INTERVAL_MS: SESSION_CHECK_INTERVAL_MS,
    };
  }
);
