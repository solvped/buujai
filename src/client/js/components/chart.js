/**
 * Thin Chart.js wrapper. This is the **only** module that imports Chart.js;
 * views never touch `Chart` directly.
 *
 * Every chart is destroyed before it is (re)created, so switching year/month/
 * filter never leaks a canvas context.
 */
define(['chart', '../util/money'], function (Chart, money) {
  'use strict';

  var MAX_SLICES = 8;
  var OTHER_COLOR = '#adb5bd';
  var UNTAGGED_COLOR = '#6c757d';

  /** @type {WeakMap<HTMLCanvasElement, object>} */
  var instances = new WeakMap();

  /**
   * @param {HTMLCanvasElement} canvas
   */
  function destroy(canvas) {
    var instance = instances.get(canvas);
    if (instance) {
      instance.destroy();
      instances.delete(canvas);
    }
  }

  /**
   * Keep the `max` largest entries and aggregate the rest into an "Other" slice.
   * @param {Array<{label: string, value: number, color: string}>} items
   * @param {number} [max=MAX_SLICES]
   * @returns {Array<{label: string, value: number, color: string}>}
   */
  function bucket(items, max) {
    var limit = max || MAX_SLICES;
    var sorted = items.slice().sort(function (a, b) {
      return b.value - a.value;
    });
    if (sorted.length <= limit) return sorted;
    var head = sorted.slice(0, limit);
    var other = sorted.slice(limit).reduce(function (sum, item) {
      return sum + item.value;
    }, 0);
    head.push({ label: 'Other', value: other, color: OTHER_COLOR });
    return head;
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: string[], values: number[], currency: string, color?: string, label?: string, beginAtZero?: boolean}} opts
   */
  function bar(canvas, opts) {
    destroy(canvas);
    var instance = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: opts.labels,
        datasets: [
          {
            label: opts.label || '',
            data: opts.values,
            backgroundColor: opts.color || '#0d6efd',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: function (context) {
                return money.formatMinor(context.parsed.y, opts.currency);
              },
            },
          },
        },
        scales: {
          y: {
            beginAtZero: opts.beginAtZero !== false,
            ticks: {
              callback: function (value) {
                return money.formatMinor(value, opts.currency);
              },
            },
          },
        },
      },
    });
    instances.set(canvas, instance);
    return instance;
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: string[], values: number[], colors: string[], currency: string}} opts
   */
  function doughnut(canvas, opts) {
    destroy(canvas);
    var items = opts.labels.map(function (label, i) {
      return { label: label, value: opts.values[i], color: opts.colors[i] || UNTAGGED_COLOR };
    });
    var sliced = bucket(items);
    var instance = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: sliced.map(function (item) {
          return item.label;
        }),
        datasets: [
          {
            data: sliced.map(function (item) {
              return item.value;
            }),
            backgroundColor: sliced.map(function (item) {
              return item.color;
            }),
            borderWidth: 1,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom' },
          tooltip: {
            callbacks: {
              label: function (context) {
                return context.label + ': ' + money.formatMinor(context.parsed, opts.currency);
              },
            },
          },
        },
      },
    });
    instances.set(canvas, instance);
    return instance;
  }

  return { bar: bar, doughnut: doughnut, destroy: destroy, bucket: bucket, UNTAGGED_COLOR: UNTAGGED_COLOR };
});
