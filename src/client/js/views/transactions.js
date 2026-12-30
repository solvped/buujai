/**
 * Transactions list backed by the decrypted local store: paginated list with
 * manual tag editing, edit, single delete and bulk delete.
 */
define([
  '../util/format',
  '../util/toast',
  '../util/pagination',
  '../util/transactions',
  '../util/undo',
  '../components/encrypted-store',
  '../components/account-settings',
  '../components/transaction-actions',
  '../components/bulk-tags-modal',
  '../components/data-transfer',
  '../components/row-actions',
  '../components/modal-focus',
  'bootstrap',
  'hbs!templates/transactions-list',
  'hbs!templates/transaction-delete-modal',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/partials/pagination',
], function (format, toast, pagination, transactionsUtil, undo, store, accountSettings, transactionActions, bulkTagsModal, dataTransfer, rowActions, modalFocus, bootstrap, listTpl, deleteTpl) {
  'use strict';

  /**
   * @param {object|null} view
   * @returns {{kind: string, id: string, payload: object}|null}
   */
  function snapshot(view) {
    if (!view) return null;
    return { kind: 'transaction', id: view.id, payload: JSON.parse(JSON.stringify(view)) };
  }

  /** @type {HTMLElement|null} */
  var el = null;
  var state = {
    transactions: [],
    tags: [],
    total: 0,
    page: { limit: pagination.PAGE_SIZE, offset: 0 },
    error: null,
    selected: new Set(),
    pendingDelete: null,
    busy: false,
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function mount(container) {
    el = container;
    state.error = null;
    state.selected = new Set();
    state.pendingDelete = null;
    state.busy = false;
    state.total = 0;
    state.page = { limit: pagination.PAGE_SIZE, offset: 0 };
    void load();
  }

  function unmount() {
    el = null;
  }

  function listParams() {
    var params = {};
    var queryIndex = window.location.hash.indexOf('?');
    if (queryIndex !== -1) {
      var search = new URLSearchParams(window.location.hash.slice(queryIndex + 1));
      ['year', 'month', 'tagIds', 'untagged', 'q'].forEach(function (key) {
        var value = search.get(key);
        if (value !== null && value !== '') params[key] = value;
      });
    }
    params.limit = state.page.limit;
    params.offset = state.page.offset;
    return params;
  }

  function load() {
    if (!el) return Promise.resolve();
    try {
      var tags = store.getAll('tag');
      tags.sort(function (a, b) {
        var an = String(a.name).toLowerCase();
        var bn = String(b.name).toLowerCase();
        return an < bn ? -1 : an > bn ? 1 : 0;
      });
      state.tags = tags;
      var result = transactionsUtil.list(store.getAll('transaction'), tags, listParams());
      state.total = result.total;
      if (result.items.length === 0 && state.total > 0 && state.page.offset >= state.total) {
        state.page.offset = pagination.clampOffset(state.total, state.page.limit, state.page.offset);
        return load();
      }
      var currency = accountSettings.get().currency;
      state.transactions = result.items.map(function (tx) {
        return Object.assign({}, tx, {
          comment: tx.comment || '',
          amountDisplay: format.formatMinor(tx.amountMinor, currency),
          income: tx.amountMinor > 0,
        });
      });
      pruneSelection();
      render();
    } catch (err) {
      showError(err);
    }
    return Promise.resolve();
  }

  function gotoPage(offset) {
    state.page.offset = Math.max(0, offset);
    state.selected = new Set();
    void load();
  }

  function pruneSelection() {
    var visible = new Set(
      state.transactions.map(function (tx) {
        return tx.id;
      })
    );
    var next = new Set();
    state.selected.forEach(function (id) {
      if (visible.has(id)) next.add(id);
    });
    state.selected = next;
  }

  function showError(err) {
    if (!el) return;
    el.innerHTML =
      '<div class="alert alert-danger">' +
      escapeHtml(err && err.message ? err.message : 'Something went wrong') +
      '</div><button type="button" class="btn btn-outline-secondary" id="transactions-retry">Retry</button>';
    var retry = el.querySelector('#transactions-retry');
    if (retry) retry.addEventListener('click', load);
  }

  function showListAlert(message) {
    if (!el) return;
    var alertEl = el.querySelector('#transactions-alert');
    if (!alertEl) return;
    alertEl.innerHTML = '<div class="alert alert-danger">' + escapeHtml(message) + '</div>';
  }

  function bindListEvents() {
    transactionActions.bindRowActions({
      root: el,
      modalContainer: el.querySelector('#transactions-modals'),
      findTransaction: findTransaction,
      tags: state.tags,
      onChanged: function () {
        void load();
      },
      onError: function (err) {
        showListAlert(err && err.message ? err.message : 'Could not delete transaction');
      },
    });

    Array.prototype.forEach.call(el.querySelectorAll('input[data-action=select-transaction]'), function (checkbox) {
      var id = checkbox.getAttribute('data-transaction-id');
      checkbox.addEventListener('change', function () {
        if (checkbox.checked) state.selected.add(id);
        else state.selected.delete(id);
        updateSelectionUi();
      });
    });

    var selectableBody = el.querySelector('table.app-selectable-table tbody');
    if (selectableBody) {
      selectableBody.addEventListener('click', function (event) {
        var target = event && event.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('button, a, input, label, select, textarea, .app-row-menu, [data-bs-toggle]')) return;
        var row = target.closest('tr[data-transaction-id]');
        if (!row) return;
        var id = row.getAttribute('data-transaction-id');
        if (!id) return;
        if (state.selected.has(id)) state.selected.delete(id);
        else state.selected.add(id);
        var checkbox = el.querySelector(
          'input[data-action="select-transaction"][data-transaction-id="' + id + '"]'
        );
        if (checkbox) checkbox.checked = state.selected.has(id);
        updateSelectionUi();
      });
    }

    var selectAll = el.querySelector('#select-all-transactions');
    if (selectAll) {
      selectAll.addEventListener('change', function () {
        var visibleIds = state.transactions.map(function (tx) {
          return tx.id;
        });
        if (selectAll.checked) {
          visibleIds.forEach(function (id) {
            state.selected.add(id);
          });
        } else {
          visibleIds.forEach(function (id) {
            state.selected.delete(id);
          });
        }
        updateSelectionUi();
      });
    }

    var exportCsvButton = el.querySelector('#export-csv-button');
    if (exportCsvButton) {
      exportCsvButton.addEventListener('click', function () {
        dataTransfer.exportCsv({ container: el.querySelector('#transactions-modals') });
      });
    }

    var bulkTagButton = el.querySelector('#bulk-tag-button');
    if (bulkTagButton) {
      bulkTagButton.addEventListener('click', function () {
        if (state.selected.size === 0) return;
        var ids = state.transactions
          .filter(function (tx) {
            return state.selected.has(tx.id);
          })
          .map(function (tx) {
            return tx.id;
          });
        if (ids.length === 0) ids = Array.from(state.selected);
        bulkTagsModal.open({
          container: el.querySelector('#transactions-modals'),
          ids: ids,
          onApplied: function () {
            void load();
          },
        });
      });
    }

    var bulkButton = el.querySelector('#bulk-delete-button');
    if (bulkButton) {
      bulkButton.addEventListener('click', function () {
        if (state.selected.size === 0) return;
        var ids = state.transactions
          .filter(function (tx) {
            return state.selected.has(tx.id);
          })
          .map(function (tx) {
            return tx.id;
          });
        if (ids.length === 0) ids = Array.from(state.selected);
        openDeleteModal({ kind: 'bulk', ids: ids });
      });
    }

    var prev = el.querySelector('#page-prev');
    if (prev) {
      prev.addEventListener('click', function () {
        gotoPage(state.page.offset - state.page.limit);
      });
    }
    var next = el.querySelector('#page-next');
    if (next) {
      next.addEventListener('click', function () {
        gotoPage(state.page.offset + state.page.limit);
      });
    }
  }

  function updateSelectionUi() {
    if (!el) return;
    var visibleIds = state.transactions.map(function (tx) {
      return tx.id;
    });
    var selectedVisible = visibleIds.filter(function (id) {
      return state.selected.has(id);
    }).length;

    Array.prototype.forEach.call(el.querySelectorAll('input[data-action=select-transaction]'), function (checkbox) {
      var id = checkbox.getAttribute('data-transaction-id');
      checkbox.checked = state.selected.has(id);
    });

    Array.prototype.forEach.call(el.querySelectorAll('tr[data-transaction-id]'), function (row) {
      var id = row.getAttribute('data-transaction-id');
      row.classList.toggle('app-row-selected', state.selected.has(id));
    });

    var selectAll = el.querySelector('#select-all-transactions');
    if (selectAll) {
      selectAll.checked = visibleIds.length > 0 && selectedVisible === visibleIds.length;
      selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length;
    }
    function updateBulkButton(button, label) {
      if (!button) return;
      button.disabled = state.selected.size === 0;
      button.textContent =
        state.selected.size > 0 ? label + ' (' + state.selected.size + ')' : label;
    }
    updateBulkButton(el.querySelector('#bulk-tag-button'), 'Tag selected');
    updateBulkButton(el.querySelector('#bulk-delete-button'), 'Delete selected');
  }

  function findTransaction(id) {
    for (var i = 0; i < state.transactions.length; i++) {
      if (state.transactions[i].id === id) return state.transactions[i];
    }
    return null;
  }

  function openDeleteModal(pending) {
    state.pendingDelete = pending;
    state.busy = false;
    var text = 'Delete ' + pending.ids.length + ' transactions? You can undo for 10 seconds.';
    var container = el.querySelector('#transactions-modals');
    container.innerHTML = deleteTpl({ text: text });
    var modalEl = container.firstElementChild;
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      if (container.firstElementChild === modalEl) container.innerHTML = '';
    });
    var cancel = modalEl.querySelector('#delete-cancel-button');
    if (cancel) {
      cancel.addEventListener('click', function () {
        state.pendingDelete = null;
        modal.hide();
      });
    }
    var confirm = modalEl.querySelector('#delete-confirm-button');
    if (confirm) {
      confirm.addEventListener('click', function () {
        confirmDelete(modalEl, modal);
      });
    }
    modalFocus.show(modal, modalEl);
  }

  function confirmDelete(modalEl, modal) {
    if (state.busy || !state.pendingDelete) return;
    var pending = state.pendingDelete;
    state.busy = true;
    var confirmButton = modalEl.querySelector('#delete-confirm-button');
    if (confirmButton) {
      confirmButton.disabled = true;
      if (!confirmButton.querySelector('.spinner-border')) {
        var spinner = document.createElement('span');
        spinner.className = 'spinner-border spinner-border-sm me-2';
        confirmButton.insertBefore(spinner, confirmButton.firstChild);
      }
    }
    var result;
    var beforeTransactions = store.getAll('transaction');
    try {
      result = transactionsUtil.deleteTransactions(beforeTransactions, pending.ids);
    } catch (err) {
      state.busy = false;
      state.pendingDelete = null;
      modal.hide();
      showListAlert(err && err.message ? err.message : 'Could not delete transaction');
      return;
    }
    var beforeById = {};
    beforeTransactions.forEach(function (tx) {
      beforeById[String(tx.id)] = tx;
    });
    var snapshots = result.deletedIds
      .map(function (id) {
        return snapshot(beforeById[String(id)]);
      })
      .filter(Boolean);
    store
      .removeMany(result.deletedIds)
      .then(function () {
        state.busy = false;
        state.pendingDelete = null;
        state.selected = new Set();
        modal.hide();
        undo.offer({
          message: (result.deleted || 0) + ' transactions deleted',
          run: function () {
            return store.applyBatch({ puts: snapshots, deletes: [] });
          },
          refresh: function () {
            return load();
          },
        });
        return load();
      })
      .catch(function (err) {
        state.busy = false;
        state.pendingDelete = null;
        modal.hide();
        showListAlert(err && err.message ? err.message : 'Could not delete transaction');
      });
  }

  function render() {
    var model = pagination.pageModel({
      total: state.total,
      limit: state.page.limit,
      offset: state.page.offset,
      itemCount: state.transactions.length,
    });
    el.innerHTML = listTpl(Object.assign({ transactions: state.transactions }, model));
    bindListEvents();
    rowActions.wire(el);
    updateSelectionUi();
  }

  return { mount: mount, unmount: unmount };
});
