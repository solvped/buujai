/**
 * About modal (spec 035): public version/app/software/license panel backed by
 * `src/client/licenses/manifest.json` (loaded once with the RequireJS text
 * plugin) and the footer About trigger.
 */
define(
  [
    'require',
    './modal-focus',
    'bootstrap',
    '../util/session',
    './whats-new',
    'hbs!templates/about-modal',
  ],
  function (require, modalFocus, bootstrap, session, whatsNew, aboutTpl) {
    'use strict';

    var state = {
      initialized: false,
      loading: false,
      loaded: false,
      software: [],
      modalEl: null,
      modal: null,
      clickListenerDoc: null,
      clickHandler: null,
    };

    function getDocument() {
      if (typeof document !== 'undefined' && document) return document;
      if (typeof window !== 'undefined' && window && window.document) return window.document;
      return null;
    }

    /**
     * Parse the generated `{ package: version }` map.
     * @param {unknown} raw
     * @returns {object}
     */
    function parseVersions(raw) {
      try {
        var parsed = JSON.parse(String(raw));
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch (err) {
        return {};
      }
    }

    /**
     * Parse and sanitize the license manifest document.
     * @param {unknown} raw
     * @param {object} versions package name to version
     * @returns {Array<object>}
     */
    function parseManifest(raw, versions) {
      var parsed = raw;
      if (typeof raw === 'string') {
        try {
          parsed = JSON.parse(raw);
        } catch (err) {
          return [];
        }
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
      if (!Array.isArray(parsed.software)) return [];
      var rows = [];
      for (var i = 0; i < parsed.software.length; i++) {
        var entry = parsed.software[i];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        if (
          typeof entry.name !== 'string' ||
          !entry.name.trim() ||
          typeof entry.role !== 'string' ||
          !entry.role.trim() ||
          typeof entry.license !== 'string' ||
          !entry.license.trim() ||
          typeof entry.licenseFile !== 'string' ||
          !entry.licenseFile.trim()
        ) {
          continue;
        }
        var appVersion = entry.appVersion === true;
        var pinned = typeof entry.package === 'string' ? versions[entry.package] : null;
        var version = typeof pinned === 'string' ? pinned.trim() : '';
        rows.push({
          name: entry.name.trim(),
          role: entry.role.trim(),
          license: entry.license.trim(),
          licenseFile: entry.licenseFile.trim(),
          version: version,
          appVersion: appVersion,
        });
      }
      return rows;
    }

    function loadManifest() {
      if (state.loading || state.loaded) return;
      state.loading = true;
      var settle = function (text, versionsText) {
        state.loading = false;
        state.loaded = true;
        state.software = text ? parseManifest(text, parseVersions(versionsText)) : [];
      };
      var loadVersions = function (text) {
        require(
          ['text!../../vendor/versions.json'],
          function (versionsText) {
            settle(text, versionsText);
          },
          function () {
            // Missing versions: list the software without version numbers.
            settle(text, null);
          }
        );
      };
      try {
        require(
          ['text!../../licenses/manifest.json'],
          function (text) {
            loadVersions(text);
          },
          function () {
            // Missing/unreadable manifest: About still opens with app info.
            settle(null);
          }
        );
      } catch (err) {
        settle(null);
      }
    }

    function resolveVersion() {
      var current = session.getState();
      if (current && typeof current.version === 'string' && current.version) {
        return current.version;
      }
      if (whatsNew && typeof whatsNew.getLatestVersion === 'function') {
        var latest = whatsNew.getLatestVersion();
        if (typeof latest === 'string' && latest) return latest;
      }
      return null;
    }

    function buildViewModel() {
      var version = resolveVersion();
      var software = state.software.map(function (entry) {
        var versionText = '';
        if (entry.appVersion) versionText = version ? 'v' + version : '';
        else if (entry.version) versionText = entry.version;
        return {
          name: entry.name,
          role: entry.role,
          license: entry.license,
          licenseFile: entry.licenseFile,
          versionText: versionText,
        };
      });
      return {
        version: version || '',
        software: software,
      };
    }

    function hasOpenModal(doc) {
      if (state.modalEl) return true;
      if (!doc) return false;
      if (doc.getElementById('recovery-kit-modal')) return true;
      if (doc.getElementById('whats-new-modal')) return true;
      if (doc.getElementById('about-modal')) return true;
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

    /**
     * Open the About modal (no-op while another modal is open).
     * @returns {{modalEl: Element, modal: object}|null}
     */
    function open() {
      var doc = getDocument();
      if (!doc || !doc.body || hasOpenModal(doc)) return null;
      var holder = doc.createElement('div');
      holder.innerHTML = aboutTpl(buildViewModel());
      var modalEl = holder.firstElementChild;
      if (!modalEl) return null;
      doc.body.appendChild(modalEl);
      var modal = new bootstrap.Modal(modalEl);
      state.modalEl = modalEl;
      state.modal = modal;
      modalEl.addEventListener('hidden.bs.modal', function () {
        if (state.modalEl === modalEl) {
          state.modalEl = null;
          state.modal = null;
        }
        if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
      });
      var closeButton = modalEl.querySelector('.btn-close');
      if (closeButton) {
        closeButton.addEventListener('click', function () {
          if (modal && typeof modal.hide === 'function') modal.hide();
        });
      }
      var footerClose = modalEl.querySelector('#about-close');
      if (footerClose) {
        footerClose.addEventListener('click', function () {
          if (modal && typeof modal.hide === 'function') modal.hide();
        });
      }
      modalFocus.show(modal, modalEl);
      return { modalEl: modalEl, modal: modal };
    }

    function ensureClickListener() {
      var doc = getDocument();
      if (!doc || state.clickListenerDoc === doc) return;
      state.clickListenerDoc = doc;
      state.clickHandler = function (event) {
        var trigger = findFooterTrigger(event && event.target, 'about');
        if (!trigger) return;
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        open();
      };
      doc.addEventListener('click', state.clickHandler);
    }

    /** Initialise the public About trigger and load the license manifest once. */
    function init() {
      ensureClickListener();
      if (state.initialized) return;
      state.initialized = true;
      loadManifest();
    }

    /** Stop listeners and remove DOM owned by this component (tests). */
    function stop() {
      if (state.clickListenerDoc && state.clickHandler) {
        try {
          state.clickListenerDoc.removeEventListener('click', state.clickHandler);
        } catch (err) {
          /* ignore */
        }
      }
      state.clickListenerDoc = null;
      state.clickHandler = null;
      if (state.modal && typeof state.modal.hide === 'function') {
        try {
          state.modal.hide();
        } catch (err) {
          /* ignore */
        }
      }
      if (state.modalEl && state.modalEl.parentNode) {
        state.modalEl.parentNode.removeChild(state.modalEl);
      }
      state.modalEl = null;
      state.modal = null;
      state.initialized = false;
    }

    return {
      init: init,
      open: open,
      parseManifest: parseManifest,
      stop: stop,
    };
  }
);
