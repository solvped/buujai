/**
 * Transactions list (minimal) with manual tag editing.
 */
define([
  '../api',
  '../util/format',
  '../components/tag-chips',
  'hbs!templates/transactions-list',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/transaction-tags-editor',
], function (api, format, tagChips, listTpl) {
  'use strict';

  /** @type {HTMLElement|null} */
  var el = null;
  var state = { transactions: [], tags: [], error: null };

  /** @param {unknown} value @returns {string} */
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function mount(container) {
    el = container;
    state.error = null;
    load();
  }

  function unmount() {
    el = null;
  }

  function load() {
    el.innerHTML = '<div class="text-center py-4"><span class="spinner-border" role="status"></span></div>';
    var params = { limit: 100 };
    var queryIndex = window.location.hash.indexOf('?');
    if (queryIndex !== -1) {
      var search = new URLSearchParams(window.location.hash.slice(queryIndex + 1));
      ['year', 'month', 'tagIds', 'untagged', 'q'].forEach(function (key) {
        var value = search.get(key);
        if (value !== null && value !== '') params[key] = value;
      });
    }
    Promise.all([api.transactions.list(params), api.tags.list({ withCounts: false })])
      .then(function (results) {
        state.tags = results[1].items;
        state.transactions = results[0].items.map(function (tx) {
          return Object.assign({}, tx, { amountDisplay: format.formatMinor(tx.amountMinor, tx.currency) });
        });
        render();
      })
      .catch(showError);
  }

  function showError(err) {
    el.innerHTML =
      '<div class="alert alert-danger">' +
      escapeHtml(err.message) +
      '</div><button type="button" class="btn btn-outline-secondary" id="transactions-retry">Retry</button>';
    var retry = el.querySelector('#transactions-retry');
    if (retry) retry.addEventListener('click', load);
  }

  function render() {
    el.innerHTML = listTpl({ transactions: state.transactions });
    Array.prototype.forEach.call(el.querySelectorAll('[data-action=edit-tags]'), function (button) {
      var id = Number(button.getAttribute('data-transaction-id'));
      button.addEventListener('click', function () {
        var transaction = findTransaction(id);
        if (transaction) openEditor(transaction);
      });
    });
  }

  function findTransaction(id) {
    for (var i = 0; i < state.transactions.length; i++) if (state.transactions[i].id === id) return state.transactions[i];
    return null;
  }

  function openEditor(transaction) {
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

  return { mount: mount, unmount: unmount };
});
