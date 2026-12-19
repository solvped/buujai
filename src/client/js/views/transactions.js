/**
 * Transactions list: manual tag editing (002) plus edit / single delete /
 * bulk delete (005).
 */
define([
  '../api',
  '../util/format',
  '../util/money',
  '../util/toast',
  '../components/tag-chips',
  'bootstrap',
  'hbs!templates/transactions-list',
  'hbs!templates/transaction-edit-modal',
  'hbs!templates/transaction-delete-modal',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/transaction-tags-editor',
], function (api, format, money, toast, tagChips, bootstrap, listTpl, editTpl, deleteTpl) {
  'use strict';

  /** @type {HTMLElement|null} */
  var el = null;
  var state = {
    transactions: [],
    tags: [],
    error: null,
    selected: new Set(),
    editing: null,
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
    state.editing = null;
    state.pendingDelete = null;
    state.busy = false;
    load();
  }

  function unmount() {
    el = null;
  }

  function listParams() {
    var params = { limit: 100 };
    var queryIndex = window.location.hash.indexOf('?');
    if (queryIndex !== -1) {
      var search = new URLSearchParams(window.location.hash.slice(queryIndex + 1));
      ['year', 'month', 'tagIds', 'untagged', 'q'].forEach(function (key) {
        var value = search.get(key);
        if (value !== null && value !== '') params[key] = value;
      });
    }
    return params;
  }

  function load() {
    if (!el) return Promise.resolve();
    el.innerHTML = '<div class="text-center py-4"><span class="spinner-border" role="status"></span></div>';
    return Promise.all([api.transactions.list(listParams()), api.tags.list({ withCounts: false })])
      .then(function (results) {
        state.tags = results[1].items;
        state.transactions = results[0].items.map(function (tx) {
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

  function render() {
    el.innerHTML = listTpl({ transactions: state.transactions });
    bindListEvents();
    updateSelectionUi();
  }

  function bindListEvents() {
    Array.prototype.forEach.call(el.querySelectorAll('[data-action=edit-tags]'), function (button) {
      var id = Number(button.getAttribute('data-transaction-id'));
      button.addEventListener('click', function () {
        var transaction = findTransaction(id);
        if (transaction) openTagEditor(transaction);
      });
    });

    Array.prototype.forEach.call(el.querySelectorAll('[data-action=edit-transaction]'), function (button) {
      var id = Number(button.getAttribute('data-transaction-id'));
      button.addEventListener('click', function () {
        var transaction = findTransaction(id);
        if (transaction) openEditModal(transaction);
      });
    });

    Array.prototype.forEach.call(el.querySelectorAll('[data-action=delete-transaction]'), function (button) {
      var id = Number(button.getAttribute('data-transaction-id'));
      button.addEventListener('click', function () {
        openDeleteModal({ kind: 'single', id: id });
      });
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
  // manual tag editor (002)
  // -------------------------------------------------------------------------

  function openTagEditor(transaction) {
    tagChips.openEditor({
      container: el.querySelector('#transactions-modals'),
      transaction: transaction,
      allTags: state.tags,
      onSaved: function (data) {
        transaction.tags = data.tags;
        var span = el.querySelector('[data-tags-for="' + transaction.id + '"]');
        if (span) {
          span.innerHTML = (data.tags || []).map(tagChips.chipHtml).join('');
        }
      },
    });
  }

  // -------------------------------------------------------------------------
  // edit modal (005)
  // -------------------------------------------------------------------------

  function showEditError(errorEl, message) {
    if (!errorEl) return;
    errorEl.innerHTML = '<div class="alert alert-danger mb-2">' + escapeHtml(message) + '</div>';
  }

  function openEditModal(transaction) {
    state.editing = transaction;
    state.busy = false;
    var container = el.querySelector('#transactions-modals');
    var amountText = money.minorToInput(transaction.amountMinor);
    container.innerHTML = editTpl({
      occurredOn: transaction.occurredOn,
      title: transaction.title,
      amount: amountText,
    });
    var modalEl = container.firstElementChild;
    // Set values explicitly as well as via the template attributes.
    var dateInput = modalEl.querySelector('#edit-occurred-on');
    var titleInput = modalEl.querySelector('#edit-title');
    var amountInput = modalEl.querySelector('#edit-amount');
    if (dateInput) dateInput.value = transaction.occurredOn;
    if (titleInput) titleInput.value = transaction.title;
    if (amountInput) amountInput.value = amountText;

    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      if (container.firstElementChild === modalEl) container.innerHTML = '';
    });

    var cancel = modalEl.querySelector('#edit-cancel');
    if (cancel) {
      cancel.addEventListener('click', function () {
        state.editing = null;
        modal.hide();
      });
    }

    var form = modalEl.querySelector('#transaction-edit-form');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        submitEdit(modalEl, modal, transaction);
      });
    }

    var submit = modalEl.querySelector('#edit-submit');
    if (submit) {
      submit.addEventListener('click', function (event) {
        event.preventDefault();
        submitEdit(modalEl, modal, transaction);
      });
    }

    modal.show();
  }

  function submitEdit(modalEl, modal, transaction) {
    if (state.busy) return;
    var errorEl = modalEl.querySelector('#edit-error');
    var dateValue = String(modalEl.querySelector('#edit-occurred-on').value || '');
    var titleValue = String(modalEl.querySelector('#edit-title').value || '');
    var amountValue = String(modalEl.querySelector('#edit-amount').value || '');

    if (errorEl) errorEl.innerHTML = '';

    if (titleValue.trim() === '') {
      showEditError(errorEl, 'Title is required');
      return;
    }
    var parsed = money.parseAmountInput(amountValue);
    if (parsed.error) {
      showEditError(errorEl, parsed.error);
      return;
    }
    if (dateValue.trim() === '') {
      showEditError(errorEl, 'Date is required');
      return;
    }

    state.busy = true;
    var submit = modalEl.querySelector('#edit-submit');
    if (submit) {
      submit.disabled = true;
      if (!submit.querySelector('.spinner-border')) {
        var spinner = document.createElement('span');
        spinner.className = 'spinner-border spinner-border-sm me-2';
        submit.insertBefore(spinner, submit.firstChild);
      }
    }

    api.transactions
      .update({
        id: transaction.id,
        occurredOn: dateValue.trim(),
        title: titleValue.trim(),
        amountMinor: parsed.minor,
      })
      .then(function () {
        state.busy = false;
        state.editing = null;
        modal.hide();
        return load().then(function () {
          toast.show('Transaction updated');
        });
      })
      .catch(function (err) {
        state.busy = false;
        if (submit) submit.disabled = false;
        showEditError(errorEl, err && err.message ? err.message : 'Could not update transaction');
      });
  }

  // -------------------------------------------------------------------------
  // delete confirm modal (single + bulk) (005)
  // -------------------------------------------------------------------------

  function openDeleteModal(pending) {
    state.pendingDelete = pending;
    state.busy = false;
    var text =
      pending.kind === 'single'
        ? 'Delete this transaction? This cannot be undone.'
        : 'Delete ' + pending.ids.length + ' transactions? This cannot be undone.';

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

    var request =
      pending.kind === 'single'
        ? api.transactions.delete({ id: pending.id })
        : api.transactions.bulkDelete({ ids: pending.ids });

    request
      .then(function (result) {
        state.busy = false;
        state.pendingDelete = null;
        modal.hide();
        if (pending.kind === 'bulk') state.selected = new Set();
        return load().then(function () {
          if (pending.kind === 'single') {
            toast.show('Transaction deleted');
          } else {
            var count = result && typeof result.deleted === 'number' ? result.deleted : pending.ids.length;
            toast.show(count + ' transactions deleted');
          }
        });
      })
      .catch(function (err) {
        state.busy = false;
        state.pendingDelete = null;
        modal.hide();
        showListAlert(err && err.message ? err.message : 'Could not delete transaction');
      });
  }

  return { mount: mount, unmount: unmount };
});
