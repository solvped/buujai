/**
 * Application bootstrap.
 */
define(['./router', './util/icons'], function (router, icons) {
  'use strict';

  function start() {
    icons.ensureSprite();
    var mountEl = document.getElementById('app');
    if (mountEl) return router.start(mountEl);
  }

  return { start: start };
});
