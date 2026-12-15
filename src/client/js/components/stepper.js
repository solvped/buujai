/**
 * Wizard step indicator (Bootstrap nav-pills).
 */
define(function () {
  'use strict';

  var ORDER = ['file', 'map', 'preview', 'result'];
  var LABELS = { file: 'File', map: 'Map', preview: 'Preview', result: 'Done' };

  /**
   * Build the view model for the stepper.
   * @param {string} current
   * @returns {Array<{key: string, label: string, index: number, active: boolean, done: boolean}>}
   */
  function steps(current) {
    var currentIndex = ORDER.indexOf(current);
    return ORDER.map(function (key, i) {
      return {
        key: key,
        label: LABELS[key],
        index: i + 1,
        active: i === currentIndex,
        done: i < currentIndex,
      };
    });
  }

  /**
   * Highlight the active/completed steps in a rendered container.
   * @param {HTMLElement} container
   * @param {string} current
   */
  function render(container, current) {
    if (!container) return;
    var currentIndex = ORDER.indexOf(current);
    var nodes = container.querySelectorAll('[data-step]');
    Array.prototype.forEach.call(nodes, function (node) {
      var index = ORDER.indexOf(node.getAttribute('data-step'));
      node.classList.toggle('active', index === currentIndex);
      node.classList.toggle('done', index < currentIndex);
    });
  }

  return { ORDER: ORDER, steps: steps, render: render };
});
