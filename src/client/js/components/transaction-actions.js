/**
 * Shared transaction row actions (Edit / Edit tags / Delete) backed by the
 * local encrypted store + pure transaction utilities.
 */
define([
  '../components/encrypted-store',
  '../components/account-settings',
  '../util/transactions',
  '../util/money',
  '../util/calendar',
  '../util/toast',
  '../util/undo',
  './tag-chips',
  './date-picker',
  './row-actions',
  './modal-focus',
  'bootstrap',
  'hbs!templates/transaction-edit-modal',
  'hbs!templates/transaction-delete-modal',
], function (store, accountSettings, transactionsUtil, money, calendar, toast, undo, tagChips, datePicker, rowActions, modalFocus, bootstrap, editTpl, deleteTpl) {
  'use strict';

  /**
   * Deep-clone a cached view into an undo record snapshot.
   * @param {string} kind
   * @param {object|null} view
   * @returns {{kind: string, id: string, payload: object}|null}
   */
  function snapshot(kind, view) {
    if (!view) return null;
    return { kind: kind, id: view.id, payload: JSON.parse(JSON.stringify(view)) };
  }

  /** @param {unknown} value @returns {string} */
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /**
   * Wire transaction row action buttons inside `root`.
   * @param {{
   *   root: HTMLElement,
   *   modalContainer: HTMLElement,
   *   findTransaction: (id: string) => object|null,
   *   tags: Array<{id:string,name:string,color?:string}>,
   *   onChanged?: (change: {kind: 'updated'|'deleted'|'tags', id: string}) => void,
   *   onError?: (err: {code?: string, message?: string}) => void
   * }} opts
   */
  function bindRowActions(opts) {
    var container = opts.modalContainer;
    if (!opts.root || !container) return;
    var editBusy = false;
    var deleteBusy = false;

    function notifyChanged(change) {
      if (opts.onChanged) opts.onChanged(change);
    }

    function showEditError(errorEl, message) {
      if (!errorEl) return;
      errorEl.innerHTML = '<div class="alert alert-danger mb-2">' + escapeHtml(message) + '</div>';
    }

    function addSpinner(button) {
      if (!button) return;
      button.disabled = true;
      if (!button.querySelector('.spinner-border')) {
        var spinner = document.createElement('span');
        spinner.className = 'spinner-border spinner-border-sm me-2';
        button.insertBefore(spinner, button.firstChild);
      }
    }

    function submitEdit(modalEl, modal, transaction) {
      if (editBusy) return;
      var errorEl = modalEl.querySelector('#edit-error');
      var dateValue = String(modalEl.querySelector('#edit-occurred-on').value || '');
      var titleValue = String(modalEl.querySelector('#edit-title').value || '');
      var amountValue = String(modalEl.querySelector('#edit-amount').value || '');
      var commentValue = String(modalEl.querySelector('#edit-comment').value || '');
      if (errorEl) errorEl.innerHTML = '';
      if (titleValue.trim() === '') {
        showEditError(errorEl, 'Title is required');
        return;
      }
      var currency = accountSettings.get().currency;
      var parsed = money.parseAmountInput(amountValue, currency);
      if (parsed.error) {
        showEditError(errorEl, parsed.error);
        return;
      }
      if (dateValue.trim() === '') {
        showEditError(errorEl, 'Date is required');
        return;
      }
      if (!calendar.parseIsoDate(dateValue.trim())) {
        showEditError(errorEl, 'Enter a valid date (YYYY-MM-DD)');
        return;
      }
      editBusy = true;
      var submit = modalEl.querySelector('#edit-submit');
      addSpinner(submit);

      var current = store.get(transaction.id);
      if (!current) {
        editBusy = false;
        if (submit) submit.disabled = false;
        showEditError(errorEl, 'Transaction not found');
        return;
      }
      var beforeSnapshot = snapshot('transaction', current);
      function resetEditBusy() {
        editBusy = false;
        if (submit) submit.disabled = false;
        var spinner = submit ? submit.querySelector('.spinner-border') : null;
        if (spinner) spinner.remove();
      }
      var updatedPromise;
      try {
        updatedPromise = transactionsUtil.updateTransaction(
          current,
          {
            occurredOn: dateValue.trim(),
            title: titleValue.trim(),
            amountMinor: parsed.minor,
            comment: commentValue,
          },
          new Date().toISOString(),
          currency
        );
      } catch (err) {
        resetEditBusy();
        showEditError(errorEl, err && err.message ? err.message : 'Could not update transaction');
        return;
      }
      updatedPromise
        .then(function (updated) {
          return store.save('transaction', updated);
        })
        .then(function () {
          editBusy = false;
          modal.hide();
          if (beforeSnapshot) {
            undo.offer({
              message: 'Transaction updated',
              run: function () {
                return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
              },
              refresh: function () {
                notifyChanged({ kind: 'updated', id: transaction.id });
              },
            });
          } else {
            toast.show('Transaction updated');
          }
          notifyChanged({ kind: 'updated', id: transaction.id });
        })
        .catch(function (err) {
          resetEditBusy();
          showEditError(errorEl, err && err.message ? err.message : 'Could not update transaction');
        });
    }

    function openEditModal(transaction) {
      editBusy = false;
      var amountText = money.minorToInput(transaction.amountMinor, accountSettings.get().currency);
      var commentText = transaction.comment || '';
      container.innerHTML = editTpl({
        occurredOn: transaction.occurredOn,
        title: transaction.title,
        amount: amountText,
        comment: commentText,
      });
      var modalEl = container.firstElementChild;
      var dateInput = modalEl.querySelector('#edit-occurred-on');
      var titleInput = modalEl.querySelector('#edit-title');
      var amountInput = modalEl.querySelector('#edit-amount');
      var commentInput = modalEl.querySelector('#edit-comment');
      if (dateInput) dateInput.value = transaction.occurredOn;
      if (titleInput) titleInput.value = transaction.title;
      if (amountInput) amountInput.value = amountText;
      if (commentInput) commentInput.value = commentText;
      var modal = new bootstrap.Modal(modalEl);
      var picker = datePicker.attach(modalEl);
      modalEl.addEventListener('hidden.bs.modal', function () {
        if (picker) picker.destroy();
        if (container.firstElementChild === modalEl) container.innerHTML = '';
      });
      var cancel = modalEl.querySelector('#edit-cancel');
      if (cancel) cancel.addEventListener('click', function () { modal.hide(); });
      var form = modalEl.querySelector('#transaction-edit-form');
      if (form) {
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          submitEdit(modalEl, modal, transaction);
        });
        form.addEventListener('keydown', function (event) {
          if (event.key !== 'Enter') return;
          var target = event.target;
          if (!target || target.tagName !== 'INPUT') return;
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
      modalFocus.show(modal, modalEl);
    }

    function openTagEditor(transaction) {
      tagChips.openEditor({
        container: container,
        transaction: transaction,
        allTags: opts.tags || [],
        onSaved: function () {
          notifyChanged({ kind: 'tags', id: transaction.id });
        },
      });
    }

    function confirmDelete(modalEl, modal, id) {
      if (deleteBusy) return;
      deleteBusy = true;
      var confirmButton = modalEl.querySelector('#delete-confirm-button');
      addSpinner(confirmButton);
      var beforeSnapshot = snapshot('transaction', store.get(id));
      store
        .remove(id)
        .then(function () {
          deleteBusy = false;
          modal.hide();
          if (beforeSnapshot) {
            undo.offer({
              message: 'Transaction deleted',
              run: function () {
                return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
              },
              refresh: function () {
                notifyChanged({ kind: 'deleted', id: id });
              },
            });
          } else {
            toast.show('Transaction deleted');
          }
          notifyChanged({ kind: 'deleted', id: id });
        })
        .catch(function (err) {
          deleteBusy = false;
          modal.hide();
          if (opts.onError) opts.onError(err);
        });
    }

    function openDeleteModal(transaction) {
      deleteBusy = false;
      container.innerHTML = deleteTpl({ text: 'Delete this transaction? You can undo for 10 seconds.' });
      var modalEl = container.firstElementChild;
      var modal = new bootstrap.Modal(modalEl);
      modalEl.addEventListener('hidden.bs.modal', function () {
        if (container.firstElementChild === modalEl) container.innerHTML = '';
      });
      var cancel = modalEl.querySelector('#delete-cancel-button');
      if (cancel) cancel.addEventListener('click', function () { modal.hide(); });
      var confirm = modalEl.querySelector('#delete-confirm-button');
      if (confirm) {
        confirm.addEventListener('click', function () {
          confirmDelete(modalEl, modal, transaction.id);
        });
      }
      modalFocus.show(modal, modalEl);
    }

    Array.prototype.forEach.call(opts.root.querySelectorAll('[data-action="edit-tags"]'), function (button) {
      var id = button.getAttribute('data-transaction-id');
      button.addEventListener('click', function () {
        var transaction = opts.findTransaction(id);
        if (transaction) openTagEditor(transaction);
      });
    });
    Array.prototype.forEach.call(opts.root.querySelectorAll('[data-action="edit-transaction"]'), function (button) {
      var id = button.getAttribute('data-transaction-id');
      button.addEventListener('click', function () {
        var transaction = opts.findTransaction(id);
        if (transaction) openEditModal(transaction);
      });
    });
    Array.prototype.forEach.call(opts.root.querySelectorAll('[data-action="delete-transaction"]'), function (button) {
      var id = button.getAttribute('data-transaction-id');
      button.addEventListener('click', function () {
        var transaction = opts.findTransaction(id);
        if (transaction) openDeleteModal(transaction);
      });
    });
    rowActions.wire(opts.root);
  }

  return { bindRowActions: bindRowActions };
});
