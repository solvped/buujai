/**
 * Client-side redaction engine (009). Pure module used by the Privacy view and
 * the import wizard. Rules are validated and applied only in the browser.
 */
define(function () {
  'use strict';

  var MATCH_MODES = ['word', 'contains', 'starts_with', 'ends_with', 'equals', 'regex'];
  var ALLOWED_FLAGS = ['i', 'm', 's', 'u'];
  var MAX_PATTERN_LENGTH = 256;
  var MAX_REPLACEMENT_LENGTH = 64;
  var MAX_ID_LENGTH = 64;

  /** @param {string} value @returns {string} */
  function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Validate a plaintext redaction rule.
   * @param {unknown} rule
   * @returns {{ok: true} | {ok: false, code: string, message: string}}
   */
  function validateRule(rule) {
    var fail = function (code, message) {
      return { ok: false, code: code, message: message };
    };
    if (rule === null || typeof rule !== 'object' || Array.isArray(rule)) {
      return fail('INVALID_MATCH', 'Rule must be an object');
    }
    if (typeof rule.id !== 'string' || rule.id.length < 1 || rule.id.length > MAX_ID_LENGTH) {
      return fail('INVALID_ID', 'Rule id must be a string of 1-' + MAX_ID_LENGTH + ' characters');
    }
    if (MATCH_MODES.indexOf(rule.match) === -1) {
      return fail('INVALID_MATCH', 'Match must be one of ' + MATCH_MODES.join(', '));
    }
    if (typeof rule.pattern !== 'string') {
      return fail('INVALID_PATTERN', 'Pattern must be a string');
    }
    var patternLength = rule.match === 'regex' ? rule.pattern.length : rule.pattern.trim().length;
    if (patternLength < 1 || patternLength > MAX_PATTERN_LENGTH) {
      return fail('INVALID_PATTERN', 'Pattern must be 1-' + MAX_PATTERN_LENGTH + ' characters');
    }

    if (rule.match === 'regex') {
      var flags = rule.flags === null || rule.flags === undefined ? 'i' : rule.flags;
      if (typeof flags !== 'string') {
        return fail('UNSUPPORTED_FLAG', 'Regex flags must be a string');
      }
      for (var i = 0; i < flags.length; i++) {
        if (ALLOWED_FLAGS.indexOf(flags[i]) === -1) {
          return fail('UNSUPPORTED_FLAG', 'Unsupported regex flag: ' + flags[i]);
        }
      }
      try {
        new RegExp(rule.pattern, flags);
      } catch (err) {
        return fail('INVALID_REGEX', 'Invalid regular expression: ' + (err && err.message ? err.message : String(err)));
      }
    }

    if (typeof rule.replacement !== 'string') {
      return fail('INVALID_REPLACEMENT', 'Replacement must be a string');
    }
    var replacementTrimmed = rule.replacement.trim();
    if (replacementTrimmed.length < 1 || replacementTrimmed.length > MAX_REPLACEMENT_LENGTH) {
      return fail('INVALID_REPLACEMENT', 'Replacement must be 1-' + MAX_REPLACEMENT_LENGTH + ' characters');
    }
    return { ok: true };
  }

  /**
   * Build the per-rule transform function for an already-validated rule.
   * @param {object} rule
   * @returns {(title: string) => string}
   */
  function buildTransform(rule) {
    var pattern = String(rule.pattern);
    var replacement = String(rule.replacement);
    var literal = function () {
      return replacement;
    };

    switch (rule.match) {
      case 'word': {
        var wordFlags = 'gu' + (rule.caseSensitive === true ? '' : 'i');
        var wordRe = new RegExp(
          '(?<![\\p{L}\\p{N}])' + escapeRegex(pattern) + '(?![\\p{L}\\p{N}])',
          wordFlags
        );
        return function (title) {
          return title.replace(wordRe, literal);
        };
      }
      case 'contains': {
        var containsRe = new RegExp(escapeRegex(pattern), 'g' + (rule.caseSensitive === true ? '' : 'i'));
        return function (title) {
          return title.replace(containsRe, literal);
        };
      }
      case 'starts_with': {
        var startRe = new RegExp('^' + escapeRegex(pattern), rule.caseSensitive === true ? '' : 'i');
        return function (title) {
          return title.replace(startRe, literal);
        };
      }
      case 'ends_with': {
        var endRe = new RegExp(escapeRegex(pattern) + '$', rule.caseSensitive === true ? '' : 'i');
        return function (title) {
          return title.replace(endRe, literal);
        };
      }
      case 'equals': {
        var lowerPattern = pattern.toLowerCase();
        var caseSensitive = rule.caseSensitive === true;
        return function (title) {
          if (caseSensitive) return title === pattern ? replacement : title;
          return title.toLowerCase() === lowerPattern ? replacement : title;
        };
      }
      case 'regex': {
        var flags = rule.flags === null || rule.flags === undefined ? 'i' : String(rule.flags);
        if (flags.indexOf('g') === -1) flags += 'g';
        var regexRe = new RegExp(pattern, flags);
        return function (title) {
          return title.replace(regexRe, literal);
        };
      }
      default:
        return function (title) {
          return title;
        };
    }
  }

  /**
   * Compile one rule into a title transform function.
   * @param {object} rule
   * @returns {(title: string) => string}
   * @throws {Error} with `code` when the rule is invalid
   */
  function compileRule(rule) {
    var validation = validateRule(rule);
    if (!validation.ok) {
      var err = new Error(validation.message);
      err.code = validation.code;
      throw err;
    }
    return buildTransform(rule);
  }

  /** @type {WeakMap<object, {sig: string, transform: Function|null}>|null} */
  var cache = typeof WeakMap === 'function' ? new WeakMap() : null;

  /**
   * Whether the engine can meaningfully apply a rule. Length limits are
   * boundary validation (`validateRule`); the engine still applies a long
   * replacement so resulting-title validation stays a server concern.
   * @param {object} rule
   * @returns {boolean}
   */
  function isApplicable(rule) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return false;
    if (typeof rule.id !== 'string' || rule.id.length < 1 || rule.id.length > MAX_ID_LENGTH) return false;
    if (MATCH_MODES.indexOf(rule.match) === -1) return false;
    if (typeof rule.pattern !== 'string') return false;
    var patternLength = rule.match === 'regex' ? rule.pattern.length : rule.pattern.trim().length;
    if (patternLength < 1 || patternLength > MAX_PATTERN_LENGTH) return false;
    if (typeof rule.replacement !== 'string' || rule.replacement.trim().length < 1) return false;
    if (rule.match === 'regex') {
      var flags = rule.flags === null || rule.flags === undefined ? 'i' : rule.flags;
      if (typeof flags !== 'string') return false;
      for (var i = 0; i < flags.length; i++) {
        if (ALLOWED_FLAGS.indexOf(flags[i]) === -1) return false;
      }
    }
    return true;
  }

  /**
   * @param {object} rule
   * @returns {Function|null} null when the rule cannot be compiled (skipped)
   */
  function compiledFor(rule) {
    if (!rule || typeof rule !== 'object') return null;
    var sig = [
      rule.match,
      rule.pattern,
      rule.flags === undefined ? null : rule.flags,
      rule.caseSensitive === true,
      rule.replacement,
    ].join('\u0000');
    if (cache) {
      var hit = cache.get(rule);
      if (hit && hit.sig === sig) return hit.transform;
    }
    var transform = null;
    if (isApplicable(rule)) {
      try {
        transform = buildTransform(rule);
      } catch (err) {
        transform = null;
      }
    }
    if (cache) cache.set(rule, { sig: sig, transform: transform });
    return transform;
  }

  /**
   * Apply every valid rule sequentially to a title. Invalid rules are skipped.
   * @param {string} title
   * @param {Array<object>} rules
   * @returns {string}
   */
  function redactTitle(title, rules) {
    var result = String(title === null || title === undefined ? '' : title).trim();
    if (!Array.isArray(rules)) return result;
    for (var i = 0; i < rules.length; i++) {
      var transform = compiledFor(rules[i]);
      if (transform) result = transform(result);
    }
    return result;
  }

  return {
    MATCH_MODES: MATCH_MODES,
    validateRule: validateRule,
    compileRule: compileRule,
    redactTitle: redactTitle,
  };
});
