/**
 * Thin Chart.js wrapper. This is the **only** module that imports Chart.js;
 * views never touch `Chart` directly.
 *
 * Charts are updated **in place** when the same canvas already holds an
 * instance of the same type, so Chart.js animates from the previous state.
 * An instance is destroyed only when the chart becomes empty/hidden, its
 * canvas is replaced or the view unmounts.
 *
 * Theme-aware (017): the palette follows `util/theme` (system/light/dark) and
 * every live chart is re-coloured in place when the resolved theme changes.
 */
define(['chart', '../util/money', '../util/theme'], function (Chart, money, theme) {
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

  var DARK_PALETTE = {
    expense: '#ff8a50',
    income: '#3ecf9f',
    net: '#f2f4f7',
    untagged: '#98a2b3',
    other: '#4b5260',
    grid: '#2c313a',
    tick: '#8f98a8',
    surface: '#1b1e24',
  };

  var PALETTE_ROLES = ['expense', 'income', 'net', 'untagged', 'other', 'grid', 'tick', 'surface'];

  /** @returns {object} current palette based on the effective theme */
  function getPalette() {
    try {
      return theme.isDark() ? DARK_PALETTE : PALETTE;
    } catch (err) {
      return PALETTE;
    }
  }

  function getLegendTextColor() {
    try {
      return theme.isDark() ? '#c3c9d4' : '#4b5260';
    } catch (err) {
      return '#4b5260';
    }
  }

  /**
   * Determine which palette role a colour corresponds to (checking both
   * light and dark palettes), so views that pass `chart.PALETTE[series]` keep
   * working across theme switches.
   * @param {unknown} color
   * @returns {string|null}
   */
  function paletteRoleOf(color) {
    if (typeof color !== 'string') return null;
    for (var i = 0; i < PALETTE_ROLES.length; i++) {
      var role = PALETTE_ROLES[i];
      if (PALETTE[role] === color || DARK_PALETTE[role] === color) return role;
    }
    return null;
  }

  /** @type {WeakMap<HTMLCanvasElement, object>} */
  var instances = new WeakMap();
  /** @type {WeakMap<HTMLCanvasElement, object>} */
  var states = new WeakMap();
  /** @type {Map<HTMLCanvasElement, object>} */
  var live = new Map();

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
    live.delete(canvas);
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
   * @param {object} [palette]
   * @returns {Array<{label: string, value: number, color: string}>}
   */
  function bucket(items, max, palette) {
    var limit = max || MAX_SLICES;
    var pal = palette || getPalette();
    var sorted = items.slice().sort(function (a, b) {
      return b.value - a.value;
    });
    if (sorted.length <= limit) return sorted;
    var head = sorted.slice(0, limit);
    var other = sorted.slice(limit).reduce(function (sum, item) {
      return sum + item.value;
    }, 0);
    head.push({ label: 'Other', value: other, color: pal.other });
    return head;
  }

  /**
   * @param {object} palette
   * @returns {object} shared tooltip styling
   */
  function tooltipStyle(palette) {
    return {
      backgroundColor: palette.net,
      titleColor: palette.surface,
      bodyColor: palette.surface,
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
   * @param {object} palette
   * @returns {object}
   */
  function barTooltip(state, palette) {
    var tooltip = tooltipStyle(palette);
    tooltip.callbacks = {
      label: function (context) {
        return money.formatMinor(context.parsed.y, state.opts.currency);
      },
    };
    return tooltip;
  }

  function resolveColor(input, defaultRole, palette) {
    var role = paletteRoleOf(input);
    if (role) {
      return { role: role, color: palette[role] };
    }
    if (typeof input === 'string' && input.length > 0) {
      return { role: null, color: input };
    }
    return { role: defaultRole || 'expense', color: palette[defaultRole || 'expense'] };
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: string[], values: number[], currency: string, color?: string, label?: string, beginAtZero?: boolean}} opts
   */
  function bar(canvas, opts) {
    var palette = getPalette();
    var existing = prepare(canvas, 'bar');
    var state = existing ? states.get(canvas) : null;
    if (!state) {
      state = { type: 'bar', opts: opts };
      states.set(canvas, state);
    } else {
      state.opts = opts;
    }
    var resolved = resolveColor(opts.color, 'expense', palette);
    state.colorRole = resolved.role;
    state.baseColor = resolved.role ? null : resolved.color;
    var color = resolved.color;
    var tooltip = barTooltip(state, palette);

    if (existing) {
      var data = existing.data || (existing.data = {});
      data.labels = opts.labels;
      if (!Array.isArray(data.datasets) || !data.datasets.length) data.datasets = [{}];
      var ds = data.datasets[0];
      ds.label = opts.label || '';
      ds.data = opts.values;
      ds.backgroundColor = color;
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
      options.scales.x.ticks = options.scales.x.ticks || {};
      options.scales.x.ticks.color = palette.tick;
      options.scales.y.beginAtZero = opts.beginAtZero !== false;
      options.scales.y.grid = options.scales.y.grid || {};
      options.scales.y.grid.color = palette.grid;
      if (!options.scales.y.ticks) options.scales.y.ticks = {};
      options.scales.y.ticks.color = palette.tick;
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
            backgroundColor: color,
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
            ticks: { color: palette.tick },
          },
          y: {
            beginAtZero: opts.beginAtZero !== false,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              color: palette.tick,
              callback: function (value) {
                return money.formatMinor(value, state.opts.currency);
              },
            },
          },
        },
      },
    });
    instances.set(canvas, instance);
    live.set(canvas, state);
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
    var r = Number.parseInt(hex.slice(0, 2), 16);
    var g = Number.parseInt(hex.slice(2, 4), 16);
    var b = Number.parseInt(hex.slice(4, 6), 16);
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
   * @param {object} palette
   * @returns {object}
   */
  function lineTooltip(state, palette) {
    var tooltip = tooltipStyle(palette);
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
    var palette = getPalette();
    var existing = prepare(canvas, 'line');
    var state = existing ? states.get(canvas) : null;
    if (!state) {
      state = { type: 'line', opts: opts };
      states.set(canvas, state);
    } else {
      state.opts = opts;
    }
    var ctx = canvas.getContext('2d');
    var resolved = resolveColor(opts.color, 'expense', palette);
    state.colorRole = resolved.role;
    state.baseColor = resolved.role ? null : resolved.color;
    var color = resolved.color;
    var tooltip = lineTooltip(state, palette);
    state.height = opts.height || canvas.clientHeight || 300;

    if (existing) {
      var height = opts.height || canvas.clientHeight || 300;
      state.height = height;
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
      ds.pointBorderColor = palette.surface;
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
      options.scales.x.ticks = options.scales.x.ticks || {};
      options.scales.x.ticks.color = palette.tick;
      options.scales.y.beginAtZero = opts.beginAtZero !== false;
      options.scales.y.grid = options.scales.y.grid || {};
      options.scales.y.grid.color = palette.grid;
      if (!options.scales.y.ticks) options.scales.y.ticks = {};
      options.scales.y.ticks.color = palette.tick;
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
    state.height = initialHeight;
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
            pointBorderColor: palette.surface,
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
              color: palette.tick,
              autoSkip: true,
              maxTicksLimit: 8,
              maxRotation: 0,
            },
          },
          y: {
            beginAtZero: opts.beginAtZero !== false,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              color: palette.tick,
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
    live.set(canvas, state);
    return instance;
  }

  /**
   * @param {{opts: object, sliced?: Array<object>}} state
   * @param {object} palette
   * @returns {object}
   */
  function doughnutTooltip(state, palette) {
    var tooltip = tooltipStyle(palette);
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
        color: getLegendTextColor(),
        padding: 16,
      },
    };
  }

  /**
   * @param {object} opts
   * @param {object} palette
   * @returns {{sliced: Array<object>, labels: string[], values: number[], colors: string[]}}
   */
  function doughnutData(opts, palette) {
    var signed = Boolean(opts.signed);
    var items;
    if (Array.isArray(opts.slices)) {
      items = opts.slices.map(function (slice) {
        var color =
          slice.role && palette[slice.role]
            ? palette[slice.role]
            : typeof slice.color === 'string' && slice.color
              ? slice.color
              : palette.untagged;
        return {
          label: slice.label,
          value: slice.value,
          color: color,
          meta: slice.meta,
        };
      });
      return {
        sliced: items,
        labels: items.map(function (item) {
          return item.label;
        }),
        values: items.map(function (item) {
          return signed ? Math.abs(item.value) : item.value;
        }),
        colors: items.map(function (item) {
          return item.color;
        }),
      };
    }
    items = (opts.labels || []).map(function (label, i) {
      var rawColor = (opts.colors && opts.colors[i]) || palette.untagged;
      var role = paletteRoleOf(rawColor);
      var color = role ? palette[role] : rawColor;
      return {
        label: label,
        value: opts.values ? opts.values[i] : 0,
        color: color,
      };
    });
    var sliced = bucket(items, undefined, palette);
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
   * @param {object} state
   * @returns {function(object, Array<object>): void}
   */
  function doughnutClickHandler(state) {
    return function (event, elements) {
      if (!Array.isArray(elements) || elements.length === 0) return;
      var first = elements[0];
      var index =
        first && first.index !== undefined
          ? first.index
          : first && first.dataIndex !== undefined
            ? first.dataIndex
            : undefined;
      if (index === undefined || index === null) return;
      var item = state.sliced ? state.sliced[index] : null;
      if (!item) return;
      var callback = state.opts && state.opts.onClick;
      if (typeof callback === 'function') callback(item.meta, item);
    };
  }

  /**
   * @param {object} state
   * @returns {function(object, Array<object>, object): void}
   */
  function doughnutHoverHandler(state) {
    return function (event, elements, chart) {
      var canvas = chart && chart.canvas ? chart.canvas : state.canvas;
      if (!canvas || !canvas.style) return;
      var over = Array.isArray(elements) && elements.length > 0;
      canvas.style.cursor = over ? 'pointer' : '';
    };
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{labels: string[], values: number[], colors: string[], currency: string,
   *   showLegend?: boolean, signed?: boolean}} opts
   */
  function doughnut(canvas, opts) {
    var palette = getPalette();
    var existing = prepare(canvas, 'doughnut');
    var state = existing ? states.get(canvas) : null;
    if (!state) {
      state = { type: 'doughnut', opts: opts, sliced: [], canvas: canvas };
      states.set(canvas, state);
    } else {
      state.opts = opts;
      state.canvas = canvas;
    }
    var computed = doughnutData(opts, palette);
    state.sliced = computed.sliced;
    var tooltip = doughnutTooltip(state, palette);

    if (existing) {
      var data = existing.data || (existing.data = {});
      data.labels = computed.labels;
      if (!Array.isArray(data.datasets) || !data.datasets.length) data.datasets = [{}];
      var ds = data.datasets[0];
      ds.data = computed.values;
      ds.backgroundColor = computed.colors;
      ds.borderColor = palette.surface;
      ds.borderWidth = 2;

      var options = existing.options || (existing.options = {});
      applyAnimation(options);
      options.cutout = '70%';
      options.responsive = true;
      options.maintainAspectRatio = false;
      options.onHover = doughnutHoverHandler(state);
      if (typeof opts.onClick === 'function') {
        options.onClick = doughnutClickHandler(state);
      } else if ('onClick' in options) {
        delete options.onClick;
      }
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

    var instanceOptions = {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '70%',
      animation: animationOptions(),
      onHover: doughnutHoverHandler(state),
      plugins: {
        legend: doughnutLegend(opts),
        tooltip: tooltip,
      },
    };
    if (typeof opts.onClick === 'function') {
      instanceOptions.onClick = doughnutClickHandler(state);
    }
    var instance = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: computed.labels,
        datasets: [
          {
            data: computed.values,
            backgroundColor: computed.colors,
            borderColor: palette.surface,
            borderWidth: 2,
          },
        ],
      },
      options: instanceOptions,
    });
    instances.set(canvas, instance);
    live.set(canvas, state);
    return instance;
  }

  /**
   * Re-colour one live chart instance in place for the current palette.
   * @param {HTMLCanvasElement} canvas
   * @param {object} state
   */
  function applyPaletteToLive(canvas, state) {
    var instance = instances.get(canvas);
    if (!instance || instance.destroyed) return;
    var palette = getPalette();
    if (state.type === 'bar') {
      var barColor = state.colorRole ? palette[state.colorRole] : state.baseColor || palette.expense;
      var data = instance.data || {};
      if (Array.isArray(data.datasets) && data.datasets.length) {
        data.datasets[0].backgroundColor = barColor;
      }
      var options = instance.options || {};
      applyAnimation(options);
      if (options.scales) {
        if (options.scales.x && options.scales.x.ticks) options.scales.x.ticks.color = palette.tick;
        if (options.scales.y) {
          if (options.scales.y.grid) options.scales.y.grid.color = palette.grid;
          if (options.scales.y.ticks) options.scales.y.ticks.color = palette.tick;
        }
      }
      if (options.plugins) {
        options.plugins.tooltip = applyTooltip(options.plugins.tooltip, barTooltip(state, palette));
      }
      instance.update();
      return;
    }
    if (state.type === 'line') {
      var lineColor = state.colorRole ? palette[state.colorRole] : state.baseColor || palette.expense;
      var ctx = canvas.getContext('2d');
      var lineData = instance.data || {};
      if (Array.isArray(lineData.datasets) && lineData.datasets.length) {
        var ds = lineData.datasets[0];
        ds.borderColor = lineColor;
        ds.backgroundColor = areaFill(ctx, lineColor, state.height || 300);
        ds.pointBackgroundColor = lineColor;
        ds.pointBorderColor = palette.surface;
      }
      var lineOptions = instance.options || {};
      applyAnimation(lineOptions);
      if (lineOptions.scales) {
        if (lineOptions.scales.x && lineOptions.scales.x.ticks) lineOptions.scales.x.ticks.color = palette.tick;
        if (lineOptions.scales.y) {
          if (lineOptions.scales.y.grid) lineOptions.scales.y.grid.color = palette.grid;
          if (lineOptions.scales.y.ticks) lineOptions.scales.y.ticks.color = palette.tick;
        }
      }
      if (lineOptions.plugins) {
        lineOptions.plugins.tooltip = applyTooltip(lineOptions.plugins.tooltip, lineTooltip(state, palette));
      }
      instance.update();
      return;
    }
    if (state.type === 'doughnut') {
      var computed = doughnutData(state.opts, palette);
      state.sliced = computed.sliced;
      var doughData = instance.data || {};
      doughData.labels = computed.labels;
      if (Array.isArray(doughData.datasets) && doughData.datasets.length) {
        doughData.datasets[0].data = computed.values;
        doughData.datasets[0].backgroundColor = computed.colors;
        doughData.datasets[0].borderColor = palette.surface;
      }
      var doughOptions = instance.options || {};
      applyAnimation(doughOptions);
      if (doughOptions.plugins) {
        if (doughOptions.plugins.legend && doughOptions.plugins.legend.display !== false) {
          doughOptions.plugins.legend.labels = doughOptions.plugins.legend.labels || {};
          doughOptions.plugins.legend.labels.color = getLegendTextColor();
        }
        doughOptions.plugins.tooltip = applyTooltip(
          doughOptions.plugins.tooltip,
          doughnutTooltip(state, palette)
        );
      }
      instance.update();
    }
  }

  theme.onChange(function () {
    live.forEach(function (state, canvas) {
      applyPaletteToLive(canvas, state);
    });
  });

  return {
    bar: bar,
    line: line,
    doughnut: doughnut,
    destroy: destroy,
    bucket: bucket,
    getPalette: getPalette,
    PALETTE: PALETTE,
    DARK_PALETTE: DARK_PALETTE,
    UNTAGGED_COLOR: PALETTE.untagged,
  };
});
