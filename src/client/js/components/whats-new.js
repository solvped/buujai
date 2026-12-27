/**
 * Release notices (spec 032): loads the constrained-Markdown `CHANGELOG.md`
 * with the RequireJS text plugin, shows the "What's new" modal after sign-in/reload when unseen
 * releases exist, opens the full history from the footer icon, and shows the
 * reload banner when the server reports a different version.
 */
define(
  [
    'require',
    './modal-focus',
    'bootstrap',
    '../util/release',
    '../util/session',
    'hbs!templates/whats-new-modal',
    'hbs!templates/update-banner',
  ],
  function (require, modalFocus, bootstrap, release, session, whatsNewTpl, updateBannerTpl) {
    'use strict';

    var state = {
      initialized: false,
      loading: false,
      loaded: false,
      releases: [],
      changelogVersion: null,
      lastSession: null,
      autoHandledUsers: {},
      memorySeen: {},
      pendingSeenUsers: {},
      blockedAutoShown: false,
      pendingAuto: false,
      pendingManualOpen: false,
      modalEl: null,
      modal: null,
      currentUserId: null,
      bannerEl: null,
      dismissedVersion: null,
      modalListenerDoc: null,
      hiddenHandler: null,
      clickListenerDoc: null,
      clickHandler: null,
      unsubscribeSession: null,
      canAutoOpen: null,
      suppressAutoOpen: null,
      retryTimer: null,
    };

    function getWindow() {
      return typeof window !== 'undefined' ? window : null;
    }

    function getDocument() {
      if (typeof document !== 'undefined' && document) return document;
      var win = getWindow();
      return win && win.document ? win.document : null;
    }

    function getStorage() {
      var win = getWindow();
      try {
        if (win && win.localStorage) return win.localStorage;
      } catch (err) {
        /* storage blocked */
      }
      try {
        if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
      } catch (err) {
        /* storage blocked */
      }
      return null;
    }

    function userKey(userId) {
      return userId === null || userId === undefined ? '' : String(userId);
    }

    function currentUserId() {
      var current = session.getState();
      if (!current || !current.authenticated || !current.user) return null;
      if (current.user.id === undefined || current.user.id === null) return null;
      return userKey(current.user.id);
    }

    function getSeenVersion(userId) {
      var key = userKey(userId);
      if (!key) return null;
      if (Object.prototype.hasOwnProperty.call(state.memorySeen, key)) {
        return state.memorySeen[key];
      }
      return release.readSeenVersion(getStorage(), key);
    }

    function markSeen(userId, version) {
      var key = userKey(userId);
      if (!key || !release.isValidVersion(version)) return;
      state.memorySeen[key] = version;
      var written = release.writeSeenVersion(getStorage(), key, version);
      if (!written && getStorage() === null) {
        state.blockedAutoShown = true;
      } else if (!written) {
        state.blockedAutoShown = true;
      }
    }

    function markCurrentSeen(userId) {
      if (userId === null || userId === undefined || userId === '') return;
      var key = userKey(userId);
      state.autoHandledUsers[key] = true;
      if (state.loaded && state.changelogVersion) {
        markSeen(key, state.changelogVersion);
      } else {
        state.pendingSeenUsers[key] = true;
      }
    }

    function onChangelogLoaded() {
      Object.keys(state.pendingSeenUsers).forEach(function (key) {
        if (state.changelogVersion) markSeen(key, state.changelogVersion);
      });
      state.pendingSeenUsers = {};
      updateBanner(state.lastSession || session.getState());
      if (state.pendingManualOpen) {
        state.pendingManualOpen = false;
        openAll();
        return;
      }
      maybeAutoOpen();
    }

    function loadChangelog() {
      if (state.loading || state.loaded) return;
      state.loading = true;
      var settle = function (text) {
        state.loading = false;
        state.loaded = true;
        var parsed = text ? release.parseChangelog(text) : null;
        if (parsed && parsed.releases.length > 0) {
          state.releases = parsed.releases;
          state.changelogVersion = release.latestVersion(parsed.releases);
        } else {
          state.releases = [];
          state.changelogVersion = null;
        }
        onChangelogLoaded();
      };
      try {
        require(
          ['text!../../CHANGELOG.md'],
          function (text) {
            settle(text);
          },
          function () {
            // Missing/unreadable changelog: silently disable release notices.
            settle(null);
          }
        );
      } catch (err) {
        settle(null);
      }
    }

    function removeElement(el) {
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }

    function closeBanner() {
      if (state.bannerEl && state.bannerEl.parentNode) {
        state.bannerEl.parentNode.removeChild(state.bannerEl);
      }
      state.bannerEl = null;
    }

    function bannerHost() {
      var doc = getDocument();
      if (!doc) return null;
      var app = doc.getElementById('app');
      if (app && app.parentNode) return { host: app.parentNode, before: app };
      var main = doc.querySelector('.app-main');
      if (main) return { host: main, before: main.firstChild || null };
      return doc.body ? { host: doc.body, before: null } : null;
    }

    function showBanner() {
      var doc = getDocument();
      if (!doc) return null;
      if (state.bannerEl && state.bannerEl.parentNode) return state.bannerEl;
      var place = bannerHost();
      if (!place) return null;
      var holder = doc.createElement('div');
      holder.innerHTML = updateBannerTpl({});
      var bannerEl = holder.firstElementChild;
      if (!bannerEl) return null;
      place.host.insertBefore(bannerEl, place.before || null);
      state.bannerEl = bannerEl;
      var reloadButton = bannerEl.querySelector('#update-reload');
      if (reloadButton) {
        reloadButton.addEventListener('click', function () {
          try {
            window.location.reload();
          } catch (err) {
            /* ignore */
          }
        });
      }
      var dismissButton = bannerEl.querySelector('#update-dismiss');
      if (dismissButton) {
        dismissButton.addEventListener('click', function () {
          var current = session.getState();
          state.dismissedVersion =
            current && current.version ? String(current.version) : null;
          closeBanner();
        });
      }
      return bannerEl;
    }

    function updateBanner(sessionState) {
      var version = sessionState && sessionState.version ? String(sessionState.version) : '';
      var changelogVersion = state.changelogVersion;
      if (!version || !changelogVersion || version === changelogVersion) {
        closeBanner();
        return;
      }
      if (state.dismissedVersion && state.dismissedVersion === version) {
        closeBanner();
        return;
      }
      showBanner();
    }

    function hasOpenModal() {
      if (state.modalEl) return true;
      var doc = getDocument();
      if (!doc) return false;
      if (doc.getElementById('recovery-kit-modal')) return true;
      if (doc.getElementById('about-modal')) return true;
      if (doc.getElementById('whats-new-modal')) return true;
      if (doc.querySelector('.modal.show')) return true;
      return false;
    }

    function findFooterTrigger(node, action) {
      var current = node;
      while (current) {
        if (typeof current.getAttribute === 'function') {
          if (current.getAttribute('data-footer-action') === action) return current;
        }
        current = current.parentNode || current.parentElement || null;
      }
      return null;
    }

    function ensureClickListener() {
      var doc = getDocument();
      if (!doc || state.clickListenerDoc === doc) return;
      state.clickListenerDoc = doc;
      state.clickHandler = function (event) {
        var trigger = findFooterTrigger(event && event.target, 'whats-new');
        if (!trigger) return;
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        openAll();
      };
      doc.addEventListener('click', state.clickHandler);
    }

    function ensureHiddenListener() {
      var doc = getDocument();
      if (!doc || state.modalListenerDoc === doc) return;
      state.modalListenerDoc = doc;
      state.hiddenHandler = function () {
        if (state.retryTimer !== null) {
          clearTimeout(state.retryTimer);
          state.retryTimer = null;
        }
        state.retryTimer = setTimeout(function () {
          state.retryTimer = null;
          if (state.pendingAuto) {
            state.pendingAuto = false;
            maybeAutoOpen();
          }
        }, 0);
      };
      doc.addEventListener('hidden.bs.modal', state.hiddenHandler, true);
    }

    function cleanupModal(modalEl, userId) {
      removeElement(modalEl);
      state.modalEl = null;
      state.modal = null;
      state.currentUserId = null;
      if (state.changelogVersion) {
        markSeen(userId, state.changelogVersion);
      }
    }

    function openModal(releases, userId) {
      var doc = getDocument();
      if (!doc || !doc.body || state.modalEl) return null;
      var holder = doc.createElement('div');
      holder.innerHTML = whatsNewTpl({ releases: releases });
      var modalEl = holder.firstElementChild;
      if (!modalEl) return null;
      doc.body.appendChild(modalEl);
      var modal = new bootstrap.Modal(modalEl);
      state.modalEl = modalEl;
      state.modal = modal;
      state.currentUserId = userId;
      var closed = false;
      function close() {
        if (closed) return;
        closed = true;
        var targetUser = state.currentUserId;
        cleanupModal(modalEl, targetUser);
      }
      modalEl.addEventListener('hidden.bs.modal', close);
      var closeButton = modalEl.querySelector('.btn-close');
      if (closeButton) {
        closeButton.addEventListener('click', function () {
          if (modal && typeof modal.hide === 'function') modal.hide();
        });
      }
      var footerClose = modalEl.querySelector('#whats-new-close');
      if (footerClose) {
        footerClose.addEventListener('click', function () {
          if (modal && typeof modal.hide === 'function') modal.hide();
        });
      }
      modalFocus.show(modal, modalEl);
      return { modalEl: modalEl, modal: modal };
    }

    function maybeAutoOpen() {
      if (!state.loaded || !state.changelogVersion) return;
      if (state.modalEl) return;
      if (state.canAutoOpen && !state.canAutoOpen()) return;
      var current = session.getState();
      if (!current || !current.authenticated) return;
      var userId = currentUserId();
      if (!userId) return;
      if (state.autoHandledUsers[userId]) return;
      if (state.blockedAutoShown) return;
      var unread = release.selectUnreadReleases(state.releases, getSeenVersion(userId));
      if (unread.length === 0) {
        state.autoHandledUsers[userId] = true;
        return;
      }
      if (state.suppressAutoOpen && state.suppressAutoOpen()) {
        return;
      }
      ensureHiddenListener();
      if (hasOpenModal()) {
        state.pendingAuto = true;
        return;
      }
      state.autoHandledUsers[userId] = true;
      state.pendingAuto = false;
      openModal(unread, userId);
    }

    function openAll() {
      if (!state.loaded) {
        if (state.loading) state.pendingManualOpen = true;
        return null;
      }
      if (!state.changelogVersion || state.releases.length === 0) return null;
      if (state.modalEl || hasOpenModal()) return null;
      return openModal(release.selectAllReleases(state.releases), currentUserId());
    }

    /**
     * Initialise release notices once: load the changelog and subscribe to
     * session updates for the update banner check.
     * @param {{canAutoOpen?: () => boolean, suppressAutoOpen?: () => boolean}} [options]
     */
    function init(options) {
      var opts = options || {};
      state.canAutoOpen = typeof opts.canAutoOpen === 'function' ? opts.canAutoOpen : null;
      state.suppressAutoOpen =
        typeof opts.suppressAutoOpen === 'function' ? opts.suppressAutoOpen : null;
      ensureHiddenListener();
      ensureClickListener();
      if (state.initialized) return;
      state.initialized = true;
      state.lastSession = session.getState();
      state.unsubscribeSession = session.subscribe(function (next) {
        state.lastSession = next;
        updateBanner(next);
      });
      loadChangelog();
    }

    /**
     * @returns {string|null} the newest version in the loaded changelog
     */
    function getLatestVersion() {
      return state.changelogVersion;
    }

    /** Stop timers/listeners and remove DOM owned by this component (tests). */
    function stop() {
      if (state.retryTimer !== null) {
        clearTimeout(state.retryTimer);
        state.retryTimer = null;
      }
      if (state.modalListenerDoc && state.hiddenHandler) {
        try {
          state.modalListenerDoc.removeEventListener('hidden.bs.modal', state.hiddenHandler, true);
        } catch (err) {
          /* ignore */
        }
      }
      state.modalListenerDoc = null;
      state.hiddenHandler = null;
      if (state.clickListenerDoc && state.clickHandler) {
        try {
          state.clickListenerDoc.removeEventListener('click', state.clickHandler);
        } catch (err) {
          /* ignore */
        }
      }
      state.clickListenerDoc = null;
      state.clickHandler = null;
      if (typeof state.unsubscribeSession === 'function') {
        state.unsubscribeSession();
      }
      state.unsubscribeSession = null;
      if (state.modal && typeof state.modal.hide === 'function') {
        try {
          state.modal.hide();
        } catch (err) {
          /* ignore */
        }
      }
      removeElement(state.modalEl);
      state.modalEl = null;
      state.modal = null;
      closeBanner();
      state.initialized = false;
    }

    return {
      init: init,
      maybeAutoOpen: maybeAutoOpen,
      openAll: openAll,
      markCurrentSeen: markCurrentSeen,
      getLatestVersion: getLatestVersion,
      stop: stop,
    };
  }
);
