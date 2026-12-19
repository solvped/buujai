/**
 * Transactions list: paginated list with manual tag editing (002), edit /
 * single delete / bulk delete (005) via the shared transaction-actions
 * component.
 */
define([
  '../api',
  '../util/format',
  '../util/toast',
  '../util/pagination',
  '../components/transaction-actions',
  'bootstrap',
  'hbs!templates/transactions-list',
  'hbs!templates/transaction-delete-modal',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/partials/pagination',
], function (api, format, toast, pagination, transactionActions, bootstrap, listTpl, deleteTpl) {
  'use strict';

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

  /** @param {unknown} value @returns {string} */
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
    load();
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
    el.innerHTML = '<div class="text-center py-4"><span class="spinner-border" role="status"></span></div>';
    return Promise.all([api.transactions.list(listParams()), api.tags.list({ withCounts: false })])
      .then(function (results) {
        var data = results[0];
        state.tags = results[1].items;
        state.total = data.total;
        if (data.items.length === 0 && state.total > 0 && state.page.offset >= state.total) {
          state.page.offset = pagination.clampOffset(state.total, state.page.limit, state.page.offset);
          return load();
        }
        state.transactions = data.items.map(function (tx) {
          return Object.assign({}, tx, {
            amountDisplay: format.formatMinor(tx.amountMinor, tx.currency),
            income: tx.amountMinor > 0,
          });
        });
        pruneSelection();
        render();
      })
      .catch(showError);
  }

  function gotoPage(offset) {
    state.page.offset = Math.max(0, offset);
    state.selected = new Set();
    load();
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
      escapeHtml(err.message) +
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
        load();
      },
      onError: function (err) {
        showListAlert(err && err.message ? err.message : 'Could not delete transaction');
      },
    });

    Array.prototype.forEach.call(el.querySelectorAll('input[data-action=select-transaction]'), function (checkbox) {
      var id = Number(checkbox.getAttribute('data-transaction-id'));
      checkbox.addEventListener('change', function () {
        if (checkbox.checked) state.selected.add(id);
        else state.selected.delete(id);
        updateSelectionUi();
      });
    });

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
      var id = Number(checkbox.getAttribute('data-transaction-id'));
      checkbox.checked = state.selected.has(id);
    });

    var selectAll = el.querySelector('#select-all-transactions');
    if (selectAll) {
      selectAll.checked = visibleIds.length > 0 && selectedVisible === visibleIds.length;
      selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length;
    }

    var bulkButton = el.querySelector('#bulk-delete-button');
    if (bulkButton) {
      bulkButton.disabled = state.selected.size === 0;
      bulkButton.textContent =
        state.selected.size > 0 ? 'Delete selected (' + state.selected.size + ')' : 'Delete selected';
    }
  }

  function findTransaction(id) {
    for (var i = 0; i < state.transactions.length; i++) {
      if (state.transactions[i].id === id) return state.transactions[i];
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // bulk delete confirm modal (005) — single-row actions live in the shared
  // transaction-actions component.
  // -------------------------------------------------------------------------

  function openDeleteModal(pending) {
    state.pendingDelete = pending;
    state.busy = false;
    var text = 'Delete ' + pending.ids.length + ' transactions? This cannot be undone.';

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

    modal.show();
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

    api.transactions
      .bulkDelete({ ids: pending.ids })
      .then(function (result) {
        state.busy = false;
        state.pendingDelete = null;
        state.selected = new Set();
        modal.hide();
        var count = result && typeof result.deleted === 'number' ? result.deleted : pending.ids.length;
        toast.show(count + ' transactions deleted');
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
    updateSelectionUi();
  }

  return { mount: mount, unmount: unmount };
});
