/**
 * Application bootstrap.
 */
define(['./router', './util/icons', './util/theme'], function (router, icons, theme) {
  'use strict';

  function start() {
    theme.init();
    icons.ensureSprite();
    var mountEl = document.getElementById('app');
    if (mountEl) return router.start(mountEl);
  }

  return { start: start };
});
