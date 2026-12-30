/**
 * Bulk tag modal for selected transactions with tri-state tag checkboxes.
 */
define([
  '../util/transactions',
  '../util/undo',
  './encrypted-store',
  './modal-focus',
  'bootstrap',
  'hbs!templates/bulk-tags-modal',
  'hbs!templates/partials/tag-chip',
], function (transactionsUtil, undo, store, modalFocus, bootstrap, modalTpl) {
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
   * @param {{container: HTMLElement, ids: any[], onApplied?: Function}} opts
   */
  function open(opts) {
    var container = opts.container;
    var ids = (opts.ids || []).slice();
    var allTransactions = store.getAll('transaction');
    var allTags = store.getAll('tag');
    var byId = {};
    allTransactions.forEach(function (tx) {
      byId[String(tx.id)] = tx;
    });
    var selected = [];
    ids.forEach(function (id) {
      var tx = byId[String(id)];
      if (tx && selected.indexOf(tx) === -1) selected.push(tx);
    });
    var states = transactionsUtil.bulkTagStates(selected, allTags);
    var tagStates = {};
    var viewTags = states.map(function (entry) {
      tagStates[String(entry.id)] = {
        id: entry.id,
        initialState: entry.state,
        state: entry.state,
      };
      return {
        id: entry.id,
        name: entry.name,
        color: entry.color,
        state: entry.state,
        initialState: entry.state,
        checked: entry.state === 'all',
        mixed: entry.state === 'mixed',
      };
    });
    var title = 'Tag ' + ids.length + ' transaction' + (ids.length === 1 ? '' : 's');
    container.innerHTML = modalTpl({ title: title, tags: viewTags });
    var modalEl = container.firstElementChild;
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      if (container.firstElementChild === modalEl) container.innerHTML = '';
    });

    var alertEl = modalEl.querySelector('#bulk-tags-alert');
    var saveButton = modalEl.querySelector('#bulk-tags-save');
    var cancelButton = modalEl.querySelector('#bulk-tags-cancel');
    var closeButton = modalEl.querySelector('.btn-close');
    var inputs = Array.prototype.slice.call(modalEl.querySelectorAll('input[data-tag-id]'));
    var saving = false;

    function hasChanges() {
      return Object.keys(tagStates).some(function (key) {
        var st = tagStates[key];
        return st.state !== st.initialState;
      });
    }

    function updateSaveState() {
      if (saveButton) saveButton.disabled = saving || !hasChanges();
    }

    function applyInputState(input, st) {
      input.setAttribute('data-state', st.state);
      if (st.state === 'all') {
        input.checked = true;
        input.indeterminate = false;
        input.setAttribute('aria-checked', 'true');
      } else if (st.state === 'none') {
        input.checked = false;
        input.indeterminate = false;
        input.setAttribute('aria-checked', 'false');
      } else {
        input.checked = false;
        input.indeterminate = true;
        input.setAttribute('aria-checked', 'mixed');
      }
    }

    inputs.forEach(function (input) {
      var tagId = input.getAttribute('data-tag-id');
      var st = tagStates[String(tagId)];
      if (st) applyInputState(input, st);
      input.addEventListener('change', function () {
        if (saving) return;
        var current = tagStates[String(tagId)];
        if (!current) return;
        current.state = current.state === 'all' ? 'none' : 'all';
        applyInputState(input, current);
        if (alertEl) alertEl.innerHTML = '';
        updateSaveState();
      });
    });

    function setBusy(busy) {
      saving = busy;
      if (!saveButton) return;
      if (busy) {
        saveButton.disabled = true;
        if (!saveButton.querySelector('.spinner-border')) {
          var spinner = document.createElement('span');
          spinner.className = 'spinner-border spinner-border-sm me-2';
          saveButton.insertBefore(spinner, saveButton.firstChild);
        }
      } else {
        var existing = saveButton.querySelector('.spinner-border');
        if (existing) existing.remove();
        updateSaveState();
      }
    }

    function showSaveError(err) {
      if (!alertEl) return;
      alertEl.innerHTML =
        '<div class="alert alert-danger py-2">' +
        escapeHtml(err && err.message ? err.message : 'Could not save tags') +
        '</div>';
    }

    function hide() {
      if (!saving) modal.hide();
    }

    if (cancelButton) cancelButton.addEventListener('click', hide);
    if (closeButton) closeButton.addEventListener('click', hide);

    if (saveButton) {
      saveButton.addEventListener('click', function () {
        if (saving) return;
        var changes = [];
        Object.keys(tagStates).forEach(function (key) {
          var st = tagStates[key];
          if (st.state !== st.initialState) {
            changes.push({ tagId: st.id, state: st.state });
          }
        });
        if (!changes.length) return;
        if (alertEl) alertEl.innerHTML = '';
        var transactionsNow = store.getAll('transaction');
        var tagsNow = store.getAll('tag');
        var result;
        try {
          result = transactionsUtil.applyBulkTags(
            transactionsNow,
            ids,
            changes,
            tagsNow,
            new Date().toISOString()
          );
        } catch (err) {
          showSaveError(err);
          updateSaveState();
          return;
        }
        var beforeById = {};
        transactionsNow.forEach(function (tx) {
          beforeById[String(tx.id)] = tx;
        });
        var beforeSnapshots = result.updatedIds
          .map(function (id) {
            return snapshot(beforeById[String(id)]);
          })
          .filter(Boolean);
        setBusy(true);
        store
          .saveMany('transaction', result.updatedTransactions)
          .then(function () {
            saving = false;
            modal.hide();
            undo.offer({
              message:
                result.updated === 1
                  ? '1 transaction updated'
                  : result.updated + ' transactions updated',
              run: function () {
                return store.applyBatch({ puts: beforeSnapshots, deletes: [] });
              },
              refresh: function () {
                if (opts.onApplied) opts.onApplied(result);
              },
            });
            if (opts.onApplied) opts.onApplied(result);
          })
          .catch(function (err) {
            setBusy(false);
            showSaveError(err);
          });
      });
    }

    updateSaveState();
    modalFocus.show(modal, modalEl);
  }

  return { open: open };
});
