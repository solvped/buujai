/**
 * Parse/serialise the report filter stored in the hash query string
 * (`#/reports/2026?tags=3,5&untagged=1`).
 */
define(function () {
  'use strict';

  /**
   * @param {string} [hash] defaults to `window.location.hash`
   * @returns {{tags: number[], untagged: boolean}}
   */
  function parse(hash) {
    var source = hash === undefined ? window.location.hash || '' : hash;
    var queryIndex = source.indexOf('?');
    var query = queryIndex === -1 ? '' : source.slice(queryIndex + 1);
    var params = new URLSearchParams(query);

    /** @type {number[]} */
    var tags = [];
    var rawTags = params.get('tags');
    if (rawTags) {
      rawTags.split(',').forEach(function (part) {
        var id = Number(part.trim());
        if (Number.isInteger(id) && id > 0 && tags.indexOf(id) === -1) tags.push(id);
      });
    }
    var rawUntagged = params.get('untagged');
    return { tags: tags, untagged: rawUntagged === '1' || rawUntagged === 'true' };
  }

  /**
   * @param {{tags?: number[], untagged?: boolean}} filter
   * @returns {string} `?tags=3,5&untagged=1` or `''`
   */
  function serialize(filter) {
    var parts = [];
    if (filter && filter.tags && filter.tags.length) parts.push('tags=' + filter.tags.join(','));
    if (filter && filter.untagged) parts.push('untagged=1');
    return parts.length ? '?' + parts.join('&') : '';
  }

  return { parse: parse, serialize: serialize };
});
