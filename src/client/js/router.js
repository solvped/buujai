/**
 * Hash router. Mounts a view per route.
 */
define(['./views/import', './views/transactions', './views/tags', './views/rules', './views/reports'], function (
  importView,
  transactionsView,
  tagsView,
  rulesView,
  reportsView
) {
  'use strict';

  var IMPORT_HASH = '#/import';

  // Order matters: the catch-all `#/` must come last.
  var ROUTES = [
    { hash: '#/import', view: importView },
    { hash: '#/transactions', view: transactionsView },
    { hash: '#/tags', view: tagsView },
    { hash: '#/rules', view: rulesView },
    { hash: '#/reports', view: reportsView },
    { hash: '#/', view: reportsView },
  ];

  /** @type {{mount: Function, unmount?: Function}|null} */
  var current = null;

  function normalizeHash() {
    var hash = window.location.hash;
    if (!hash || hash === '#' || hash === '#/') return '#/';
    return hash;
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

  function render(mountEl) {
    var hash = normalizeHash();
    var route = matchRoute(hash);

    if (current && current.unmount) current.unmount();
    current = route ? route.view : null;

    if (current) {
      current.mount(mountEl);
      return;
    }
    mountEl.innerHTML = '<div class="alert alert-secondary">Nothing here yet. Go to <a href="#/import">Import</a>.</div>';
  }

  function start(mountEl) {
    window.addEventListener('hashchange', function () {
      var hash = normalizeHash();

      if (!isImportHash(hash) && importView.hasStagedBatch()) {
        importView.confirmDiscard(
          function () {
            render(mountEl);
          },
          function () {
            window.location.hash = IMPORT_HASH;
          }
        );
        return;
      }
      render(mountEl);
    });

    render(mountEl);
  }

  return { start: start };
});
