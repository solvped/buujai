/**
 * Application bootstrap.
 */
define(['./router'], function (router) {
  'use strict';

  function start() {
    var mountEl = document.getElementById('app');
    if (mountEl) return router.start(mountEl);
  }

  return { start: start };
});
