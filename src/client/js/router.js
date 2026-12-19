/**
 * Hash router with the session guard. Mounts a view per route and renders the
 * authenticated app shell (sidebar + topbar) or the split auth layout.
 *
 * Boot waits for `GET /api/session` (via the session util) before rendering the
 * first view. Every route runs the guard: `#/setup` when no account exists,
 * `#/login?next=…` when unauthenticated, `#/` when already authenticated and
 * visiting an auth route.
 */
define(
  [
    './views/import',
    './views/transactions',
    './views/tags',
    './views/rules',
    './views/privacy',
    './views/reports',
    './views/auth',
    './util/session',
    './components/redaction-vault',
    './api',
    'hbs!templates/partials/app-nav',
    'hbs!templates/partials/app-topbar',
  ],
  function (
    importView,
    transactionsView,
    tagsView,
    rulesView,
    privacyView,
    reportsView,
    authView,
    session,
    vault,
    api,
    appNavTpl,
    appTopbarTpl
  ) {
    'use strict';

    var IMPORT_HASH = '#/import';

    var NAV_ITEMS = [
      { key: 'overview', label: 'Overview', href: '#/reports', icon: 'overview' },
      { key: 'transactions', label: 'Transactions', href: '#/transactions', icon: 'transactions' },
      { key: 'import', label: 'Import', href: '#/import', icon: 'import' },
      { key: 'tags', label: 'Tags', href: '#/tags', icon: 'tags' },
      { key: 'rules', label: 'Rules', href: '#/rules', icon: 'rules' },
      { key: 'privacy', label: 'Privacy', href: '#/privacy', icon: 'privacy' },
    ];

    // Order matters: auth routes before `#/`; the catch-all `#/` must come last.
    var ROUTES = [
      { hash: '#/login', view: authView },
      { hash: '#/setup', view: authView },
      { hash: '#/import', view: importView },
      { hash: '#/transactions', view: transactionsView },
      { hash: '#/tags', view: tagsView },
      { hash: '#/rules', view: rulesView },
      { hash: '#/privacy', view: privacyView },
      { hash: '#/reports', view: reportsView },
      { hash: '#/', view: reportsView },
    ];

    /** @type {{mount: Function, unmount?: Function}|null} */
    var current = null;
    var lastRendered = null;
    var rendering = false;
    var handlingUnauthenticated = false;
    var mountElRef = null;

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
     * Derive the active nav key and topbar title from the hash path. Query
     * strings are ignored; longest-specific prefix wins.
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
        { prefix: '#/privacy', key: 'privacy', title: 'Privacy' },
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
     * @returns {string|null} a redirect target, or `null` when the hash is allowed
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
      }
    }

    function handleLogout() {
      api.session
        .logout()
        .catch(function () {})
        .then(function () {
          vault.clearMemory();
          session.clear();
          session.clearNotice();
          window.location.hash = '#/login';
        });
    }

    function handleUnauthenticated() {
      if (handlingUnauthenticated) return;
      handlingUnauthenticated = true;
      // Defer so an in-flight view's catch runs first; the auth view then wins.
      setTimeout(function () {
        handlingUnauthenticated = false;
        if (!session.getState().authenticated) return;
        vault.clearMemory();
        session.clear();
        session.setNotice('Your session expired. Please sign in again.');
        var hash = normalizeHash();
        if (pathOf(hash) === '#/login') {
          if (mountElRef) resolveAndRender(mountElRef);
          return;
        }
        window.location.hash = '#/login?next=' + encodeURIComponent(hash.replace(/^#/, ''));
      }, 0);
    }

    function renderView(mountEl, hash) {
      var route = matchRoute(hash);
      if (current && current.unmount) current.unmount();
      current = route ? route.view : null;
      renderChrome(hash);
      if (current) {
        current.mount(mountEl);
        return;
      }
      mountEl.innerHTML = '<div class="alert alert-secondary">Nothing here yet. Go to <a href="#/import">Import</a>.</div>';
    }

    function resolveAndRender(mountEl) {
      if (rendering) return;
      rendering = true;
      try {
        if (!session.getState().loaded) return;

        var hash = normalizeHash();
        var target = guardTarget(hash);
        if (target && target !== hash) {
          window.location.hash = target;
          hash = target;
        }
        if (hash === lastRendered) return;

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

        lastRendered = hash;
        renderView(mountEl, hash);
      } finally {
        rendering = false;
      }
    }

    function start(mountEl) {
      mountElRef = mountEl;
      api.onUnauthenticated(handleUnauthenticated);
      window.addEventListener('hashchange', function () {
        resolveAndRender(mountEl);
      });
      return session.refresh().then(
        function () {
          resolveAndRender(mountEl);
        },
        function () {
          session.getState().loaded = true;
          session.clear();
          resolveAndRender(mountEl);
        }
      );
    }

    return { start: start };
  }
);
