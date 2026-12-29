/**
 * Handlebars template loader.
 *
 * A thin RequireJS plugin that wraps the vendored `text` plugin: it fetches a
 * `.hbs` resource, compiles it with Handlebars once, caches the compiled
 * function, and registers it as a Handlebars partial under its basename (so
 * `{{> row-errors}}` and `{{> import-preview-row}}` resolve).
 *
 * Usage: `define(['hbs!templates/import-wizard'], function (tpl) { ... })`
 */
define(['text', 'handlebars'], function (text, Handlebars) {
  'use strict';

  /** @type {Object<string, Function>} */
  var cache = {};

  /**
   * @param {string} name resource name, with or without the `.hbs` extension
   * @returns {string}
   */
  function withExtension(name) {
    return /\.hbs$/.test(name) ? name : name + '.hbs';
  }

  /**
   * @param {string} name
   * @returns {string} partial name, e.g. `templates/partials/row-errors.hbs` -> `row-errors`
   */
  function partialName(name) {
    return String(name)
      .replace(/^.*[\\/]/, '')
      .replace(/\.hbs$/, '');
  }

  return {
    /**
     * Normalise a resource id, resolving relative names and appending `.hbs`.
     * @param {string} name
     * @param {(name: string) => string} normalize
     * @returns {string}
     */
    normalize: function (name, normalize) {
      return normalize(withExtension(name));
    },

    /**
     * @param {string} name normalised resource id
     * @param {Function} req
     * @param {Function} onload
     */
    load: function (name, req, onload) {
      text.load(name, req, function (source) {
        var fn = cache[name];
        if (!fn) {
          fn = Handlebars.compile(source, { preventIndent: true });
          cache[name] = fn;
          Handlebars.registerPartial(partialName(name), fn);
        }
        onload(fn);
      });
    },
  };
});
