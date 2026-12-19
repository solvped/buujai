/**
 * Hash router with the session guard. Mounts a view per route.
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
    './views/reports',
    './views/auth',
    './util/session',
    './api',
    'hbs!templates/partials/app-nav',
  ],
  function (
    importView,
    transactionsView,
    tagsView,
    rulesView,
    reportsView,
    authView,
    session,
    api,
    appNavTpl
  ) {
    'use strict';

    var IMPORT_HASH = '#/import';

    // Order matters: auth routes before `#/`; the catch-all `#/` must come last.
    var ROUTES = [
      { hash: '#/login', view: authView },
      { hash: '#/setup', view: authView },
      { hash: '#/import', view: importView },
      { hash: '#/transactions', view: transactionsView },
      { hash: '#/tags', view: tagsView },
      { hash: '#/rules', view: rulesView },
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

    function matchRoute(hash) {
      for (var i = 0; i < ROUTES.length; i++) {
        if (hash.indexOf(ROUTES[i].hash) === 0) return ROUTES[i];
      }
      return null;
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

    function renderNav() {
      var navEl = document.getElementById('app-nav');
      if (!navEl) return;
      var state = session.getState();
      navEl.innerHTML = appNavTpl({ authenticated: state.authenticated, user: state.user });
      var logout = navEl.querySelector('#logout-button');
      if (logout) logout.addEventListener('click', handleLogout);
    }

    function handleLogout() {
      api.session
        .logout()
        .catch(function () {})
        .then(function () {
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
      renderNav();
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
