/**
 * Recovery-kit text and file download helpers (no server calls).
 */
define(['../util/crypto'], function (crypto) {
  'use strict';

  var FILENAME = 'buujai-recovery-kit.txt';

  /**
   * @param {{email?: string, secretKey: string}} opts
   * @returns {string}
   */
  function buildText(opts) {
    var source = opts || {};
    var canonical = crypto.normalizeSecretKey(source.secretKey);
    var formatted = crypto.formatSecretKey(canonical);
    var lines = [
      'Buujai recovery kit',
      '===================',
      '',
      'Account email: ' + (source.email || ''),
      'Secret Key: ' + formatted,
      'Secret Key (compact): ' + canonical,
      '',
      'Keep this file safe and private.',
      'Your data is encrypted in your browser. You need BOTH your account password',
      'and this Secret Key to decrypt it. Buujai and its server never receive your Secret Key.',
      'If you lose this Secret Key, your encrypted data cannot be recovered.',
      '',
      'Enter the Secret Key without spaces or with hyphens in groups of 8 characters.',
      '',
    ];
    return lines.join('\n');
  }

  /**
   * Trigger a browser download of the recovery-kit text file.
   * @param {{email?: string, secretKey: string}} opts
   * @returns {{filename: string, text: string}}
   */
  function download(opts) {
    var text = buildText(opts);
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      return { filename: FILENAME, text: text };
    }
    var urlApi = null;
    if (typeof window !== 'undefined' && window.URL && typeof window.URL.createObjectURL === 'function') {
      urlApi = window.URL;
    } else if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      urlApi = URL;
    }
    if (!urlApi) return { filename: FILENAME, text: text };
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var url = urlApi.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = FILENAME;
    link.style.display = 'none';
    document.body.appendChild(link);
    var isTestDom =
      typeof navigator !== 'undefined' &&
      navigator &&
      typeof navigator.userAgent === 'string' &&
      /HappyDOM/i.test(navigator.userAgent);
    if (!isTestDom && typeof link.click === 'function') link.click();
    document.body.removeChild(link);
    if (typeof urlApi.revokeObjectURL === 'function') {
      setTimeout(function () {
        try {
          urlApi.revokeObjectURL(url);
        } catch (err) {
          /* ignore */
        }
      }, 0);
    }
    return { filename: FILENAME, text: text };
  }

  return {
    FILENAME: FILENAME,
    buildText: buildText,
    download: download,
  };
});
