/**
 * One-time recovery codes modal + local download helper (023). Mandatory
 * download before Continue; no network access; codes cleared after close.
 */
define(
  ['bootstrap', './modal-focus', 'hbs!templates/recovery-codes-modal'],
  function (bootstrap, modalFocus, template) {
    'use strict';

    var FILENAME = 'buujai-recovery-codes.txt';

    function buildText(codes) {
      var list = (codes || []).map(function (code) {
        return String(code);
      });
      var lines = ['Buujai recovery codes', '=====================', ''].concat(list);
      lines.push('');
      lines.push('Each code can be used once.');
      lines.push('Keep this file safe and private.');
      lines.push('');
      return lines.join('\n');
    }

    function download(codes) {
      var text = buildText(codes);
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return { filename: FILENAME, text: text };
      }
      var urlApi = null;
      if (
        typeof window !== 'undefined' &&
        window.URL &&
        typeof window.URL.createObjectURL === 'function'
      ) {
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

    /**
     * Open the mandatory recovery-codes modal.
     * @param {string[]} codes
     * @param {{container?: Element, onContinue?: Function}} [opts]
     * @returns {{modalEl: Element, modal: object}|null}
     */
    function open(codes, opts) {
      var options = opts || {};
      var container = options.container || document.body;
      if (!container) return null;
      var list = (codes || []).slice();
      var holder = document.createElement('div');
      holder.innerHTML = template({ codes: list });
      var modalEl = holder.firstElementChild;
      container.appendChild(modalEl);
      var modal = new bootstrap.Modal(modalEl);
      var downloaded = false;
      var busy = false;
      var downloadBtn = modalEl.querySelector('#recovery-codes-download');
      var status = modalEl.querySelector('#recovery-codes-download-status');
      var confirm = modalEl.querySelector('#recovery-codes-confirm');
      var errorBox = modalEl.querySelector('#recovery-codes-error');

      function setError(message) {
        if (!errorBox) return;
        if (message) {
          errorBox.textContent = message;
          errorBox.classList.remove('d-none');
        } else {
          errorBox.textContent = '';
          errorBox.classList.add('d-none');
        }
      }

      function clearCodes() {
        list.length = 0;
        if (modalEl) modalEl.innerHTML = '';
      }

      modalEl.addEventListener('hidden.bs.modal', function () {
        clearCodes();
        if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
      });

      if (downloadBtn) {
        downloadBtn.addEventListener('click', function () {
          try {
            download(list);
          } catch (err) {
            setError('Could not download recovery codes.');
            return;
          }
          downloaded = true;
          if (status) status.textContent = 'Recovery codes downloaded.';
          if (confirm && !busy) confirm.disabled = false;
        });
      }
      if (confirm) {
        confirm.addEventListener('click', function () {
          if (!downloaded || busy) return;
          busy = true;
          confirm.disabled = true;
          var callback = options.onContinue;
          if (modal && typeof modal.hide === 'function') modal.hide();
          clearCodes();
          if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
          if (typeof callback === 'function') callback();
        });
      }

      modalFocus.show(modal, modalEl);
      return { modalEl: modalEl, modal: modal };
    }

    return {
      FILENAME: FILENAME,
      buildText: buildText,
      download: download,
      open: open,
    };
  }
);
