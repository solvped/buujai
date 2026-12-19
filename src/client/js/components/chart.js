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

  var PALETTE = {
    expense: '#f26422',
    income: '#1f9d7a',
    net: '#16181d',
    untagged: '#9aa1ac',
    other: '#d1d5db',
    grid: '#eceef2',
    tick: '#7c8492',
    surface: '#ffffff',
  };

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
    head.push({ label: 'Other', value: other, color: PALETTE.other });
    return head;
  }

  /**
   * @returns {object} shared dark tooltip styling
   */
  function tooltipStyle() {
    return {
      backgroundColor: PALETTE.net,
      titleColor: PALETTE.surface,
      bodyColor: PALETTE.surface,
      cornerRadius: 10,
      padding: 12,
    };
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: string[], values: number[], currency: string, color?: string, label?: string, beginAtZero?: boolean}} opts
   */
  function bar(canvas, opts) {
    destroy(canvas);
    var tooltip = tooltipStyle();
    tooltip.callbacks = {
      label: function (context) {
        return money.formatMinor(context.parsed.y, opts.currency);
      },
    };
    var instance = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: opts.labels,
        datasets: [
          {
            label: opts.label || '',
            data: opts.values,
            backgroundColor: opts.color || PALETTE.expense,
            borderRadius: 8,
            borderSkipped: false,
            maxBarThickness: 28,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: tooltip,
        },
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: { color: PALETTE.tick },
          },
          y: {
            beginAtZero: opts.beginAtZero !== false,
            grid: { color: PALETTE.grid },
            border: { display: false },
            ticks: {
              color: PALETTE.tick,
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
   * Convert a `#RRGGBB` colour to an `rgba()` string at the given alpha.
   * Falls back to the input when it is not a 6-digit hex colour.
   * @param {string} color
   * @param {number} alpha
   * @returns {string}
   */
  function withAlpha(color, alpha) {
    var match = /^#([0-9a-f]{6})$/i.exec(String(color || ''));
    if (!match) return color;
    var hex = match[1];
    var r = parseInt(hex.slice(0, 2), 16);
    var g = parseInt(hex.slice(2, 4), 16);
    var b = parseInt(hex.slice(4, 6), 16);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  /**
   * Build the translucent area fill for a line chart. Prefers a top-to-bottom
   * canvas gradient; falls back to a flat translucent colour when the context
   * has no gradient support (e.g. the DOM test double).
   * @param {CanvasRenderingContext2D} ctx
   * @param {string} color
   * @param {number} height
   * @returns {string|CanvasGradient}
   */
  function areaFill(ctx, color, height) {
    var translucent = withAlpha(color, 0.12);
    if (ctx && typeof ctx.createLinearGradient === 'function') {
      try {
        var gradient = ctx.createLinearGradient(0, 0, 0, height || 300);
        gradient.addColorStop(0, withAlpha(color, 0.12));
        gradient.addColorStop(1, withAlpha(color, 0));
        return gradient;
      } catch (err) {
        return translucent;
      }
    }
    return translucent;
  }

  /**
   * Smooth line/area chart, used for the monthly Daily spending card.
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: Array<string|number>, values: number[], currency: string,
   *   color?: string, label?: string, signed?: boolean, beginAtZero?: boolean,
   *   tooltipTitle?: function(object): string, height?: number}} opts
   */
  function line(canvas, opts) {
    destroy(canvas);
    var ctx = canvas.getContext('2d');
    var color = opts.color || PALETTE.expense;
    var signed = Boolean(opts.signed);
    var tooltip = tooltipStyle();
    tooltip.callbacks = {
      title: function (items) {
        var context = Array.isArray(items) ? items[0] : items;
        if (!context) return '';
        if (typeof opts.tooltipTitle === 'function') return opts.tooltipTitle(context);
        return context.label;
      },
      label: function (context) {
        var value = context.parsed && typeof context.parsed.y === 'number' ? context.parsed.y : context.raw;
        return signed ? money.formatSignedMinor(value, opts.currency) : money.formatMinor(value, opts.currency);
      },
    };
    var height = opts.height || (canvas.clientHeight || 300);
    var instance = new Chart(ctx, {
      type: 'line',
      data: {
        labels: opts.labels,
        datasets: [
          {
            label: opts.label || '',
            data: opts.values,
            borderColor: color,
            backgroundColor: areaFill(ctx, color, height),
            fill: true,
            tension: 0.35,
            cubicInterpolationMode: 'monotone',
            borderWidth: 2.5,
            pointRadius: 3,
            pointHoverRadius: 5,
            pointBackgroundColor: color,
            pointBorderColor: PALETTE.surface,
            pointBorderWidth: 2,
            pointHitRadius: 12,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: tooltip,
        },
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: {
              color: PALETTE.tick,
              autoSkip: true,
              maxTicksLimit: 8,
              maxRotation: 0,
            },
          },
          y: {
            beginAtZero: opts.beginAtZero !== false,
            grid: { color: PALETTE.grid },
            border: { display: false },
            ticks: {
              color: PALETTE.tick,
              callback: function (value) {
                return signed ? money.formatSignedMinor(value, opts.currency) : money.formatMinor(value, opts.currency);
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
   * @param {{labels: string[], values: number[], colors: string[], currency: string,
   *   showLegend?: boolean, signed?: boolean}} opts
   */
  function doughnut(canvas, opts) {
    destroy(canvas);
    var signed = Boolean(opts.signed);
    var items = opts.labels.map(function (label, i) {
      return { label: label, value: opts.values[i], color: opts.colors[i] || PALETTE.untagged };
    });
    var sliced = bucket(items);
    var tooltip = tooltipStyle();
    tooltip.callbacks = {
      label: function (context) {
        var item = sliced[context.dataIndex];
        var value = item ? item.value : context.parsed;
        var formatted = signed
          ? money.formatSignedMinor(value, opts.currency)
          : money.formatMinor(value, opts.currency);
        return context.label + ': ' + formatted;
      },
    };
    var legend =
      opts.showLegend === false
        ? { display: false }
        : {
            position: 'bottom',
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              color: '#4b5260',
              padding: 16,
            },
          };
    var instance = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: sliced.map(function (item) {
          return item.label;
        }),
        datasets: [
          {
            data: sliced.map(function (item) {
              return signed ? Math.abs(item.value) : item.value;
            }),
            backgroundColor: sliced.map(function (item) {
              return item.color;
            }),
            borderColor: PALETTE.surface,
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '70%',
        plugins: {
          legend: legend,
          tooltip: tooltip,
        },
      },
    });
    instances.set(canvas, instance);
    return instance;
  }

  return {
    bar: bar,
    line: line,
    doughnut: doughnut,
    destroy: destroy,
    bucket: bucket,
    PALETTE: PALETTE,
    UNTAGGED_COLOR: PALETTE.untagged,
  };
});
