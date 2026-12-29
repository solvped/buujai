/**
 * Friendly browser/OS labels (038). Pure, no dependencies.
 */
define(function () {
  'use strict';

  var MAX_FALLBACK_LENGTH = 48;

  /**
   * Build a short friendly label from a raw user-agent string.
   * @param {string} userAgent
   * @returns {string}
   */
  function browserLabel(userAgent) {
    var raw = typeof userAgent === 'string' ? userAgent : '';
    var text = raw.trim();
    if (!text) return 'Unknown browser';

    var lower = text.toLowerCase();
    var browser = null;
    if (lower.indexOf('edg/') !== -1 || lower.indexOf('edge/') !== -1) browser = 'Edge';
    else if (lower.indexOf('opr/') !== -1 || lower.indexOf('opera') !== -1) browser = 'Opera';
    else if (lower.indexOf('fxios/') !== -1 || lower.indexOf('firefox/') !== -1) browser = 'Firefox';
    else if (lower.indexOf('samsungbrowser/') !== -1) browser = 'Samsung Internet';
    else if (
      lower.indexOf('crios/') !== -1 ||
      lower.indexOf('chrome/') !== -1 ||
      lower.indexOf('chromium/') !== -1
    ) {
      browser = 'Chrome';
    } else if (lower.indexOf('safari/') !== -1) browser = 'Safari';

    if (!browser) {
      return text.length > MAX_FALLBACK_LENGTH ? text.slice(0, MAX_FALLBACK_LENGTH - 1) + '\u2026' : text;
    }

    var os = null;
    if (lower.indexOf('android') !== -1) os = 'Android';
    else if (/iphone|ipad|ipod/.test(lower)) os = 'iOS';
    else if (lower.indexOf('windows') !== -1) os = 'Windows';
    else if (lower.indexOf('cros') !== -1) os = 'ChromeOS';
    else if (lower.indexOf('mac os x') !== -1 || lower.indexOf('macintosh') !== -1) os = 'macOS';
    else if (lower.indexOf('linux') !== -1) os = 'Linux';

    return os ? browser + ' on ' + os : browser;
  }

  return { browserLabel: browserLabel };
});
