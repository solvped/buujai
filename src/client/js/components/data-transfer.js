/**
 * Client-side data transfer UI (`043`): transactions CSV export, JSON backup
 * export, and the Settings JSON backup import modal. All files are built and
 * read locally; only encrypted records are written via the encrypted store.
 */
define([
  '../util/data-transfer',
  '../util/format',
  '../util/toast',
  '../util/undo',
  '../components/encrypted-store',
  '../components/account-settings',
  '../components/export-confirm',
  '../components/file-drop',
  '../components/modal-focus',
  'bootstrap',
  'hbs!templates/backup-import-modal',
], function (dataTransferUtil, format, toast, undo, store, accountSettings, exportConfirm, fileDrop, modalFocus, bootstrap, backupImportTpl) {
  'use strict';

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function transferError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function errorMessage(err, fallback) {
    if (err && err.message) return String(err.message);
    return fallback || 'Something went wrong';
  }

  /**
   * Download a text file locally via a Blob URL and temporary link, mirroring
   * `components/recovery-kit.js#download`. Never clicks under HappyDOM and
   * returns `{ filename, text }` when download APIs are unavailable.
   * @param {{filename: string, text: string, mime?: string}} opts
   * @returns {{filename: string, text: string}}
   */
  function downloadFile(opts) {
    var options = opts || {};
    var filename = String(options.filename || '');
    var text = String(options.text == null ? '' : options.text);
    var mime = options.mime || 'text/plain;charset=utf-8';
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      return { filename: filename, text: text };
    }
    var urlApi = null;
    if (typeof window !== 'undefined' && window.URL && typeof window.URL.createObjectURL === 'function') {
      urlApi = window.URL;
    } else if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      urlApi = URL;
    }
    if (!urlApi) return { filename: filename, text: text };
    var blob = new Blob([text], { type: mime });
    var url = urlApi.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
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
    return { filename: filename, text: text };
  }

  /**
   * Confirm then export all transactions as CSV to the user's device.
   * @param {{container: HTMLElement}} [opts]
   * @returns {object|null}
   */
  function exportCsv(opts) {
    var options = opts || {};
    var container =
      options.container || (typeof document !== 'undefined' ? document.body : null);
    if (!container) return null;
    return exportConfirm.confirm({
      container: container,
      kind: 'csv',
      onConfirmed: function () {
        var built = dataTransferUtil.buildExportCsv({
          transactions: store.getAll('transaction'),
          tags: store.getAll('tag'),
          currency: accountSettings.get().currency,
          now: new Date().toISOString(),
        });
        dataTransfer.downloadFile({
          filename: built.filename,
          text: built.text,
          mime: 'text/csv;charset=utf-8',
        });
        toast.show('Exported ' + built.count + ' transactions');
      },
    });
  }

  /**
   * Confirm then export the full JSON backup to the user's device.
   * @param {{container: HTMLElement}} [opts]
   * @returns {object|null}
   */
  function exportBackup(opts) {
    var options = opts || {};
    var container =
      options.container || (typeof document !== 'undefined' ? document.body : null);
    if (!container) return null;
    return exportConfirm.confirm({
      container: container,
      kind: 'backup',
      onConfirmed: function () {
        var built = dataTransferUtil.buildBackupJson({
          transactions: store.getAll('transaction'),
          tags: store.getAll('tag'),
          tagRules: store.getAll('tag_rule'),
          redactionRules: store.getAll('redaction_rule'),
          now: new Date().toISOString(),
        });
        dataTransfer.downloadFile({
          filename: built.filename,
          text: built.text,
          mime: 'application/json',
        });
        toast.show('Backup exported');
      },
    });
  }

  function previewTableHtml(plan, currency) {
    var rows = (plan && plan.preview && plan.preview.transactions) || [];
    if (rows.length === 0) return '';
    var body = rows
      .map(function (row) {
        var tags = (row.tags || [])
          .filter(function (name) {
            return name !== undefined && name !== null && name !== '';
          })
          .join(', ');
        return (
          '<tr>' +
          '<td class="text-nowrap">' + escapeHtml(row.occurredOn) + '</td>' +
          '<td>' + escapeHtml(row.title) + '</td>' +
          '<td class="text-end text-nowrap">' + escapeHtml(format.formatMinor(row.amountMinor, currency)) + '</td>' +
          '<td>' + escapeHtml(row.comment || '') + '</td>' +
          '<td>' + escapeHtml(tags) + '</td>' +
          '</tr>'
        );
      })
      .join('');
    return (
      '<table class="table table-sm table-hover align-middle mb-0">' +
      '<thead><tr>' +
      '<th>Date</th><th>Title</th><th class="text-end">Amount</th><th>Comment</th><th>Tags</th>' +
      '</tr></thead>' +
      '<tbody>' + body + '</tbody>' +
      '</table>'
    );
  }

  /**
   * Open the Settings backup import modal.
   * @param {{container: HTMLElement, onImported?: () => void}} opts
   * @returns {{modalEl: HTMLElement, modal: object}|null}
   */
  function openBackupImportModal(opts) {
    var options = opts || {};
    var container = options.container;
    if (!container) return null;

    var existing = container.querySelector('#backup-import-modal');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var holder = document.createElement('div');
    holder.innerHTML = backupImportTpl({});
    var modalEl = holder.firstElementChild;
    container.appendChild(modalEl);

    var modal = new bootstrap.Modal(modalEl, { backdrop: 'static', keyboard: false });
    var fileInput = modalEl.querySelector('#backup-import-file');
    var dropZone = modalEl.querySelector('#backup-import-drop');
    var statusEl = modalEl.querySelector('#backup-import-status');
    var errorEl = modalEl.querySelector('#backup-import-error');
    var summaryEl = modalEl.querySelector('#backup-import-summary');
    var summaryTx = modalEl.querySelector('#backup-import-summary-transactions');
    var summaryTags = modalEl.querySelector('#backup-import-summary-tags');
    var summaryTagRules = modalEl.querySelector('#backup-import-summary-tag-rules');
    var summaryRedactionRules = modalEl.querySelector('#backup-import-summary-redaction-rules');
    var previewEl = modalEl.querySelector('#backup-import-preview-table');
    var cancelButton = modalEl.querySelector('#backup-import-cancel');
    var closeButton = modalEl.querySelector('.btn-close');
    var confirmButton = modalEl.querySelector('#backup-import-confirm');

    var closed = false;
    var closing = false;
    var reading = false;
    var applying = false;
    var plan = null;

    function setStatus(text) {
      if (!statusEl) return;
      statusEl.textContent = text || '';
    }

    function setError(message) {
      if (!errorEl) return;
      if (message) {
        errorEl.textContent = message;
        errorEl.classList.remove('d-none');
      } else {
        errorEl.textContent = '';
        errorEl.classList.add('d-none');
      }
    }

    function renderConfirm() {
      if (!confirmButton) return;
      if (applying) {
        confirmButton.disabled = true;
        confirmButton.innerHTML =
          '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>' +
          escapeHtml('Import backup');
      } else {
        confirmButton.disabled = reading || !plan || !plan.canImport;
        confirmButton.textContent = 'Import backup';
      }
    }

    function setCloseDisabled(disabled) {
      if (cancelButton) cancelButton.disabled = disabled;
      if (closeButton) closeButton.disabled = disabled;
      if (fileInput) fileInput.disabled = disabled;
    }

    function clearPlanView() {
      if (summaryEl) summaryEl.classList.add('d-none');
      if (summaryTx) summaryTx.textContent = '';
      if (summaryTags) summaryTags.textContent = '';
      if (summaryTagRules) summaryTagRules.textContent = '';
      if (summaryRedactionRules) summaryRedactionRules.textContent = '';
      if (previewEl) previewEl.innerHTML = '';
    }

    function renderPlanView(nextPlan) {
      if (!nextPlan) {
        clearPlanView();
        renderConfirm();
        return;
      }
      var currency = accountSettings.get().currency;
      if (summaryEl) summaryEl.classList.remove('d-none');
      if (summaryTx) summaryTx.textContent = nextPlan.summaryLines[0];
      if (summaryTags) summaryTags.textContent = nextPlan.summaryLines[1];
      if (summaryTagRules) summaryTagRules.textContent = nextPlan.summaryLines[2];
      if (summaryRedactionRules) summaryRedactionRules.textContent = nextPlan.summaryLines[3];
      if (previewEl) previewEl.innerHTML = previewTableHtml(nextPlan, currency);
      renderConfirm();
    }

    function resetInput() {
      if (!fileInput) return;
      try {
        fileInput.value = '';
      } catch (err) {
        /* some test DOMs reject clearing file inputs */
      }
    }

    function onKeyDown(event) {
      if (!event) return;
      var key = event.key;
      if (key !== 'Escape' && key !== 'Esc') return;
      if (closed) return;
      if (applying) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        return;
      }
      if (typeof event.preventDefault === 'function') event.preventDefault();
      finalizeClose();
    }

    function cleanup() {
      if (closed) return;
      closed = true;
      if (typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('keydown', onKeyDown);
      }
      if (modalEl && modalEl.removeEventListener) {
        modalEl.removeEventListener('keydown', onKeyDown);
      }
      if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
      plan = null;
    }

    function finalizeClose(after) {
      if (closed || closing) return;
      closing = true;
      var done = false;
      function run() {
        if (done) return;
        done = true;
        cleanup();
        if (typeof after === 'function') after();
      }
      if (modalEl && typeof modalEl.addEventListener === 'function') {
        modalEl.addEventListener('hidden.bs.modal', run);
      }
      if (modal && typeof modal.hide === 'function') {
        try {
          modal.hide();
        } catch (err) {
          run();
        }
      } else {
        run();
      }
    }

    function handleFile(file) {
      if (!file || closed || reading || applying) return;
      reading = true;
      plan = null;
      setError('');
      setStatus('Reading file…');
      clearPlanView();
      renderConfirm();
      var maxBytes = dataTransferUtil.MAX_DATA_IMPORT_BYTES;
      Promise.resolve()
        .then(function () {
          if (typeof file.size === 'number' && file.size > maxBytes) {
            throw transferError(
              'IMPORT_TOO_LARGE',
              'Backup file exceeds the ' + maxBytes + ' byte limit'
            );
          }
          return fileDrop.readFile(file);
        })
        .then(function (read) {
          if (closed) return null;
          var byteSize = new TextEncoder().encode(read.content).length;
          if (byteSize > maxBytes) {
            throw transferError(
              'IMPORT_TOO_LARGE',
              'Backup file exceeds the ' + maxBytes + ' byte limit'
            );
          }
          var backup = dataTransferUtil.parseBackupFile(read.content);
          return dataTransferUtil
            .planBackupImport(backup, {
              existingTags: store.getAll('tag'),
              existingTagRules: store.getAll('tag_rule'),
              existingRedactionRules: store.getAll('redaction_rule'),
              currency: accountSettings.get().currency,
              now: new Date().toISOString(),
              filename: read.filename,
              byteSize: byteSize,
              encoding: read.encoding,
              text: read.content,
            })
            .then(function (planned) {
              return { planned: planned };
            });
        })
        .then(function (result) {
          if (closed || !result) return;
          reading = false;
          plan = result.planned;
          setError('');
          setStatus(plan.canImport ? '' : 'Nothing to import');
          renderPlanView(plan);
          resetInput();
        })
        .catch(function (err) {
          if (closed) return;
          reading = false;
          plan = null;
          setStatus('');
          clearPlanView();
          setError(errorMessage(err, 'Could not read backup file'));
          renderConfirm();
          resetInput();
        });
    }

    function confirmImport() {
      if (closed || applying || reading || !plan || !plan.canImport) return;
      var currentPlan = plan;
      applying = true;
      setError('');
      setStatus('');
      setCloseDisabled(true);
      renderConfirm();
      undo.clear();
      store
        .applyBatch({ puts: currentPlan.puts, deletes: [] })
        .then(function () {
          if (closed) return;
          applying = false;
          finalizeClose(function () {
            toast.show('Backup imported');
            if (typeof options.onImported === 'function') options.onImported();
          });
        })
        .catch(function (err) {
          if (closed) return;
          applying = false;
          setCloseDisabled(false);
          setError(errorMessage(err, 'Could not import backup'));
          renderConfirm();
        });
    }

    fileDrop.bind({ dropZone: dropZone, input: fileInput, status: statusEl }, handleFile);
    if (cancelButton) {
      cancelButton.addEventListener('click', function () {
        if (applying) return;
        finalizeClose();
      });
    }
    if (closeButton) {
      closeButton.addEventListener('click', function () {
        if (applying) return;
        finalizeClose();
      });
    }
    if (confirmButton) {
      confirmButton.addEventListener('click', confirmImport);
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('keydown', onKeyDown);
    }
    if (modalEl && modalEl.addEventListener) {
      modalEl.addEventListener('keydown', onKeyDown);
      modalEl.addEventListener('hidden.bs.modal', function () {
        if (!closed) cleanup();
      });
    }

    renderConfirm();
    modalFocus.show(modal, modalEl);
    return { modalEl: modalEl, modal: modal };
  }

  var dataTransfer = {
    downloadFile: downloadFile,
    exportCsv: exportCsv,
    exportBackup: exportBackup,
    openBackupImportModal: openBackupImportModal,
  };

  return dataTransfer;
});
