/**
 * Renders tag chips and opens the manual tag editor for a transaction.
 */
define([
  '../components/encrypted-store',
  '../util/transactions',
  '../util/undo',
  './modal-focus',
  'bootstrap',
  'hbs!templates/transaction-tags-editor',
  'hbs!templates/partials/tag-chip',
], function (store, transactionsUtil, undo, modalFocus, bootstrap, editorTpl) {
  'use strict';

  /**
   * @param {object|null} view
   * @returns {{kind: string, id: string, payload: object}|null}
   */
  function snapshot(view) {
    if (!view) return null;
    return { kind: 'transaction', id: view.id, payload: JSON.parse(JSON.stringify(view)) };
  }

  /** @param {unknown} value @returns {string} */
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /**
   * @param {{id: string, name: string, color: string|null}} tag
   * @returns {string}
   */
  function chipHtml(tag) {
    return (
      '<span class="badge rounded-pill app-tag">' +
      '<span class="app-tag-dot" style="background-color: ' +
      escapeHtml(tag.color || '#9aa1ac') +
      '"></span>' +
      escapeHtml(tag.name) +
      '</span>'
    );
  }

  /**
   * Open the manual tag editor for a transaction.
   * @param {{container: HTMLElement, transaction: object, allTags: Array<object>, onSaved?: Function}} opts
   */
  function openEditor(opts) {
    var transaction = opts.transaction;
    /** @type {Record<string, string>} */
    var selected = {};
    (transaction.tags || []).forEach(function (tag) {
      selected[tag.id] = true;
    });
    var view = {
      title: transaction.title,
      tags: (opts.allTags || []).map(function (tag) {
        return {
          id: tag.id,
          name: tag.name,
          color: tag.color,
          checked: !!selected[tag.id],
        };
      }),
    };
    var container = opts.container;
    container.innerHTML = editorTpl(view);
    var modalEl = container.firstElementChild;
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      container.innerHTML = '';
    });

    var saving = false;
    var saveButton = modalEl.querySelector('#transaction-tags-save');
    saveButton.addEventListener('click', function () {
      if (saving) return;
      saving = true;
      saveButton.disabled = true;
      if (!saveButton.querySelector('.spinner-border')) {
        var spinner = document.createElement('span');
        spinner.className = 'spinner-border spinner-border-sm me-2';
        saveButton.insertBefore(spinner, saveButton.firstChild);
      }
      var tagIds = [];
      Array.prototype.forEach.call(modalEl.querySelectorAll('input[data-tag-id]:checked'), function (input) {
        tagIds.push(input.getAttribute('data-tag-id'));
      });
      var current = store.get(transaction.id);
      var beforeSnapshot = snapshot(current);
      var allTags = store.getAll('tag');
      var updated;
      try {
        updated = transactionsUtil.applySetTags(
          current,
          tagIds,
          allTags,
          new Date().toISOString()
        );
      } catch (err) {
        saving = false;
        saveButton.disabled = false;
        var spinnerErr = saveButton.querySelector('.spinner-border');
        if (spinnerErr) spinnerErr.remove();
        modalEl.querySelector('#transaction-tags-alert').innerHTML =
          '<div class="alert alert-danger py-2">' + escapeHtml(err && err.message ? err.message : 'Could not save tags') + '</div>';
        return;
      }
      store
        .save('transaction', updated)
        .then(function (data) {
          saving = false;
          modal.hide();
          if (beforeSnapshot) {
            undo.offer({
              message: 'Transaction tags updated',
              run: function () {
                return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
              },
              refresh: function () {
                if (opts.onSaved) opts.onSaved();
              },
            });
          }
          if (opts.onSaved) opts.onSaved(data);
        })
        .catch(function (err) {
          saving = false;
          saveButton.disabled = false;
          var spinnerEl = saveButton.querySelector('.spinner-border');
          if (spinnerEl) spinnerEl.remove();
          modalEl.querySelector('#transaction-tags-alert').innerHTML =
            '<div class="alert alert-danger py-2">' + escapeHtml(err && err.message ? err.message : 'Could not save tags') + '</div>';
        });
    });
    modalFocus.show(modal, modalEl);
  }

  return { openEditor: openEditor, chipHtml: chipHtml };
});
