/**
 * Thin Chart.js wrapper. This is the **only** module that imports Chart.js;
 * views never touch `Chart` directly.
 *
 * Charts are updated **in place** when the same canvas already holds an
 * instance of the same type, so Chart.js animates from the previous state.
 * An instance is destroyed only when the chart becomes empty/hidden, its
 * canvas is replaced or the view unmounts.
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
  /** @type {WeakMap<HTMLCanvasElement, {opts: object, sliced?: Array<object>}>} */
  var states = new WeakMap();

  /**
   * Whether the browser requests reduced motion.
   * @returns {boolean}
   */
  function prefersReducedMotion() {
    try {
      return !!(
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    } catch (err) {
      return false;
    }
  }

  /**
   * Shared Chart.js animation configuration.
   * @returns {{duration: number, easing: string}}
   */
  function animationOptions() {
    return {
      duration: prefersReducedMotion() ? 0 : 350,
      easing: 'easeOutQuart',
    };
  }

  /**
   * Mutate an options object's animation config in place.
   * @param {object} options
   */
  function applyAnimation(options) {
    if (!options || typeof options !== 'object') return;
    var current = options.animation && typeof options.animation === 'object' ? options.animation : {};
    var next = animationOptions();
    current.duration = next.duration;
    current.easing = next.easing;
    options.animation = current;
  }

  /**
   * @param {HTMLCanvasElement} canvas
   */
  function destroy(canvas) {
    var instance = instances.get(canvas);
    if (instance) {
      instance.destroy();
      instances.delete(canvas);
    }
    states.delete(canvas);
  }

  /**
   * Return the existing instance when its type matches, destroying a mismatched
   * instance (e.g. if a canvas is unexpectedly reused for another chart type).
   * @param {HTMLCanvasElement} canvas
   * @param {string} type
   * @returns {object|null}
   */
  function prepare(canvas, type) {
    var instance = instances.get(canvas);
    if (instance && instance.type !== type) {
      destroy(canvas);
      return null;
    }
    return instance || null;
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
   * Copy tooltip fields onto an existing options object when present so
   * Chart.js keeps one mutable option object across updates.
   * @param {object|undefined} target
   * @param {object} source
   * @returns {object}
   */
  function applyTooltip(target, source) {
    if (!target || typeof target !== 'object') return source;
    target.backgroundColor = source.backgroundColor;
    target.titleColor = source.titleColor;
    target.bodyColor = source.bodyColor;
    target.cornerRadius = source.cornerRadius;
    target.padding = source.padding;
    target.callbacks = source.callbacks;
    return target;
  }

  /**
   * @param {{opts: object}} state
   * @returns {object}
   */
  function barTooltip(state) {
    var tooltip = tooltipStyle();
    tooltip.callbacks = {
      label: function (context) {
        return money.formatMinor(context.parsed.y, state.opts.currency);
      },
    };
    return tooltip;
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: string[], values: number[], currency: string, color?: string, label?: string, beginAtZero?: boolean}} opts
   */
  function bar(canvas, opts) {
    var existing = prepare(canvas, 'bar');
    var state = existing ? states.get(canvas) : null;
    if (!state) {
      state = { opts: opts };
      states.set(canvas, state);
    } else {
      state.opts = opts;
    }
    var tooltip = barTooltip(state);

    if (existing) {
      var data = existing.data || (existing.data = {});
      data.labels = opts.labels;
      if (!Array.isArray(data.datasets) || !data.datasets.length) data.datasets = [{}];
      var ds = data.datasets[0];
      ds.label = opts.label || '';
      ds.data = opts.values;
      ds.backgroundColor = opts.color || PALETTE.expense;
      ds.borderRadius = 8;
      ds.borderSkipped = false;
      ds.maxBarThickness = 28;

      var options = existing.options || (existing.options = {});
      applyAnimation(options);
      if (!options.plugins) options.plugins = {};
      if (!options.plugins.legend) options.plugins.legend = {};
      options.plugins.legend.display = false;
      options.plugins.tooltip = applyTooltip(options.plugins.tooltip, tooltip);
      if (!options.scales) options.scales = {};
      if (!options.scales.x) options.scales.x = {};
      if (!options.scales.y) options.scales.y = {};
      options.scales.y.beginAtZero = opts.beginAtZero !== false;
      if (!options.scales.y.ticks) options.scales.y.ticks = {};
      options.scales.y.ticks.callback = function (value) {
        return money.formatMinor(value, state.opts.currency);
      };
      existing.update();
      return existing;
    }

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
        animation: animationOptions(),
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
                return money.formatMinor(value, state.opts.currency);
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
   * @param {{opts: object}} state
   * @returns {object}
   */
  function lineTooltip(state) {
    var tooltip = tooltipStyle();
    tooltip.callbacks = {
      title: function (items) {
        var context = Array.isArray(items) ? items[0] : items;
        if (!context) return '';
        var opts = state.opts;
        if (typeof opts.tooltipTitle === 'function') return opts.tooltipTitle(context);
        return context.label;
      },
      label: function (context) {
        var opts = state.opts;
        var value =
          context.parsed && typeof context.parsed.y === 'number' ? context.parsed.y : context.raw;
        return opts.signed
          ? money.formatSignedMinor(value, opts.currency)
          : money.formatMinor(value, opts.currency);
      },
    };
    return tooltip;
  }

  /**
   * Smooth line/area chart, used for the monthly Daily spending card.
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: Array<string|number>, values: number[], currency: string,
   *   color?: string, label?: string, signed?: boolean, beginAtZero?: boolean,
   *   tooltipTitle?: function(object): string, height?: number}} opts
   */
  function line(canvas, opts) {
    var existing = prepare(canvas, 'line');
    var state = existing ? states.get(canvas) : null;
    if (!state) {
      state = { opts: opts };
      states.set(canvas, state);
    } else {
      state.opts = opts;
    }
    var ctx = canvas.getContext('2d');
    var color = opts.color || PALETTE.expense;
    var tooltip = lineTooltip(state);

    if (existing) {
      var height = opts.height || canvas.clientHeight || 300;
      var data = existing.data || (existing.data = {});
      data.labels = opts.labels;
      if (!Array.isArray(data.datasets) || !data.datasets.length) data.datasets = [{}];
      var ds = data.datasets[0];
      ds.label = opts.label || '';
      ds.data = opts.values;
      ds.borderColor = color;
      ds.backgroundColor = areaFill(ctx, color, height);
      ds.fill = true;
      ds.tension = 0.35;
      ds.cubicInterpolationMode = 'monotone';
      ds.borderWidth = 2.5;
      ds.pointRadius = 3;
      ds.pointHoverRadius = 5;
      ds.pointBackgroundColor = color;
      ds.pointBorderColor = PALETTE.surface;
      ds.pointBorderWidth = 2;
      ds.pointHitRadius = 12;

      var options = existing.options || (existing.options = {});
      applyAnimation(options);
      if (!options.plugins) options.plugins = {};
      if (!options.plugins.legend) options.plugins.legend = {};
      options.plugins.legend.display = false;
      options.plugins.tooltip = applyTooltip(options.plugins.tooltip, tooltip);
      if (!options.scales) options.scales = {};
      if (!options.scales.x) options.scales.x = {};
      if (!options.scales.y) options.scales.y = {};
      options.scales.y.beginAtZero = opts.beginAtZero !== false;
      if (!options.scales.y.ticks) options.scales.y.ticks = {};
      options.scales.y.ticks.callback = function (value) {
        var current = state.opts;
        return current.signed
          ? money.formatSignedMinor(value, current.currency)
          : money.formatMinor(value, current.currency);
      };
      existing.update();
      return existing;
    }

    var initialHeight = opts.height || canvas.clientHeight || 300;
    var instance = new Chart(ctx, {
      type: 'line',
      data: {
        labels: opts.labels,
        datasets: [
          {
            label: opts.label || '',
            data: opts.values,
            borderColor: color,
            backgroundColor: areaFill(ctx, color, initialHeight),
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
        animation: animationOptions(),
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
                var current = state.opts;
                return current.signed
                  ? money.formatSignedMinor(value, current.currency)
                  : money.formatMinor(value, current.currency);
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
   * @param {{opts: object, sliced?: Array<object>}} state
   * @returns {object}
   */
  function doughnutTooltip(state) {
    var tooltip = tooltipStyle();
    tooltip.callbacks = {
      label: function (context) {
        var opts = state.opts;
        var item = state.sliced ? state.sliced[context.dataIndex] : null;
        var value = item ? item.value : context.parsed;
        var formatted = opts.signed
          ? money.formatSignedMinor(value, opts.currency)
          : money.formatMinor(value, opts.currency);
        return context.label + ': ' + formatted;
      },
    };
    return tooltip;
  }

  /**
   * @param {object} opts
   * @returns {object}
   */
  function doughnutLegend(opts) {
    if (opts.showLegend === false) return { display: false };
    return {
      position: 'bottom',
      labels: {
        usePointStyle: true,
        boxWidth: 8,
        color: '#4b5260',
        padding: 16,
      },
    };
  }

  /**
   * @param {object} opts
   * @returns {{sliced: Array<object>, labels: string[], values: number[], colors: string[]}}
   */
  function doughnutData(opts) {
    var signed = Boolean(opts.signed);
    var items = opts.labels.map(function (label, i) {
      return {
        label: label,
        value: opts.values[i],
        color: opts.colors[i] || PALETTE.untagged,
      };
    });
    var sliced = bucket(items);
    return {
      sliced: sliced,
      labels: sliced.map(function (item) {
        return item.label;
      }),
      values: sliced.map(function (item) {
        return signed ? Math.abs(item.value) : item.value;
      }),
      colors: sliced.map(function (item) {
        return item.color;
      }),
    };
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: string[], values: number[], colors: string[], currency: string,
   *   showLegend?: boolean, signed?: boolean}} opts
   */
  function doughnut(canvas, opts) {
    var existing = prepare(canvas, 'doughnut');
    var state = existing ? states.get(canvas) : null;
    if (!state) {
      state = { opts: opts, sliced: [] };
      states.set(canvas, state);
    } else {
      state.opts = opts;
    }
    var computed = doughnutData(opts);
    state.sliced = computed.sliced;
    var tooltip = doughnutTooltip(state);

    if (existing) {
      var data = existing.data || (existing.data = {});
      data.labels = computed.labels;
      if (!Array.isArray(data.datasets) || !data.datasets.length) data.datasets = [{}];
      var ds = data.datasets[0];
      ds.data = computed.values;
      ds.backgroundColor = computed.colors;
      ds.borderColor = PALETTE.surface;
      ds.borderWidth = 2;

      var options = existing.options || (existing.options = {});
      applyAnimation(options);
      options.cutout = '70%';
      options.responsive = true;
      options.maintainAspectRatio = false;
      if (!options.plugins) options.plugins = {};
      var nextLegend = doughnutLegend(opts);
      var currentLegend =
        options.plugins.legend && typeof options.plugins.legend === 'object'
          ? options.plugins.legend
          : {};
      currentLegend.display = nextLegend.display;
      if (nextLegend.position) {
        currentLegend.position = nextLegend.position;
        currentLegend.labels = currentLegend.labels || {};
        Object.assign(currentLegend.labels, nextLegend.labels);
      }
      options.plugins.legend = currentLegend;
      options.plugins.tooltip = applyTooltip(options.plugins.tooltip, tooltip);
      existing.update();
      return existing;
    }

    var instance = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: computed.labels,
        datasets: [
          {
            data: computed.values,
            backgroundColor: computed.colors,
            borderColor: PALETTE.surface,
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '70%',
        animation: animationOptions(),
        plugins: {
          legend: doughnutLegend(opts),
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
