/**
 * Shared transaction row actions (Edit / Edit tags / Delete).
 *
 * Used by the Transactions list and the monthly report so both lists open the
 * same modals, validate identically, show the same toasts, and call the same
 * `api.transactions.*` endpoints.
 */
define([
  '../api',
  '../util/money',
  '../util/toast',
  './tag-chips',
  'bootstrap',
  'hbs!templates/transaction-edit-modal',
  'hbs!templates/transaction-delete-modal',
], function (api, money, toast, tagChips, bootstrap, editTpl, deleteTpl) {
  'use strict';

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
   *   findTransaction: (id: number) => object|null,
   *   tags: Array<{id:number,name:string,color?:string}>,
   *   onChanged?: (change: {kind: 'updated'|'deleted'|'tags', id: number}) => void,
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

    // -----------------------------------------------------------------------
    // Edit modal
    // -----------------------------------------------------------------------

    function submitEdit(modalEl, modal, transaction) {
      if (editBusy) return;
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

      editBusy = true;
      var submit = modalEl.querySelector('#edit-submit');
      addSpinner(submit);

      api.transactions
        .update({
          id: transaction.id,
          occurredOn: dateValue.trim(),
          title: titleValue.trim(),
          amountMinor: parsed.minor,
        })
        .then(function () {
          editBusy = false;
          modal.hide();
          toast.show('Transaction updated');
          notifyChanged({ kind: 'updated', id: transaction.id });
        })
        .catch(function (err) {
          editBusy = false;
          if (submit) submit.disabled = false;
          showEditError(errorEl, err && err.message ? err.message : 'Could not update transaction');
        });
    }

    function openEditModal(transaction) {
      editBusy = false;
      var amountText = money.minorToInput(transaction.amountMinor);
      container.innerHTML = editTpl({
        occurredOn: transaction.occurredOn,
        title: transaction.title,
        amount: amountText,
      });
      var modalEl = container.firstElementChild;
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

    // -----------------------------------------------------------------------
    // Tag editor
    // -----------------------------------------------------------------------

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

    // -----------------------------------------------------------------------
    // Delete confirmation modal
    // -----------------------------------------------------------------------

    function confirmDelete(modalEl, modal, id) {
      if (deleteBusy) return;
      deleteBusy = true;
      var confirmButton = modalEl.querySelector('#delete-confirm-button');
      addSpinner(confirmButton);

      api.transactions
        .delete({ id: id })
        .then(function () {
          deleteBusy = false;
          modal.hide();
          toast.show('Transaction deleted');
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
      container.innerHTML = deleteTpl({ text: 'Delete this transaction? This cannot be undone.' });
      var modalEl = container.firstElementChild;
      var modal = new bootstrap.Modal(modalEl);
      modalEl.addEventListener('hidden.bs.modal', function () {
        if (container.firstElementChild === modalEl) container.innerHTML = '';
      });

      var cancel = modalEl.querySelector('#delete-cancel-button');
      if (cancel) {
        cancel.addEventListener('click', function () {
          modal.hide();
        });
      }

      var confirm = modalEl.querySelector('#delete-confirm-button');
      if (confirm) {
        confirm.addEventListener('click', function () {
          confirmDelete(modalEl, modal, transaction.id);
        });
      }

      modal.show();
    }

    // -----------------------------------------------------------------------
    // Row action delegation
    // -----------------------------------------------------------------------

    Array.prototype.forEach.call(opts.root.querySelectorAll('[data-action="edit-tags"]'), function (button) {
      var id = Number(button.getAttribute('data-transaction-id'));
      button.addEventListener('click', function () {
        var transaction = opts.findTransaction(id);
        if (transaction) openTagEditor(transaction);
      });
    });

    Array.prototype.forEach.call(opts.root.querySelectorAll('[data-action="edit-transaction"]'), function (button) {
      var id = Number(button.getAttribute('data-transaction-id'));
      button.addEventListener('click', function () {
        var transaction = opts.findTransaction(id);
        if (transaction) openEditModal(transaction);
      });
    });

    Array.prototype.forEach.call(opts.root.querySelectorAll('[data-action="delete-transaction"]'), function (button) {
      var id = Number(button.getAttribute('data-transaction-id'));
      button.addEventListener('click', function () {
        var transaction = opts.findTransaction(id);
        if (transaction) openDeleteModal(transaction);
      });
    });
  }

  return { bindRowActions: bindRowActions };
});
