/**
 * Rules view: ordered list, enable toggle, drag-and-drop reorder, create/edit/
 * delete and the manual re-apply dialog.
 */
define([
  '../api',
  '../util/toast',
  '../util/pagination',
  '../components/rule-editor',
  '../components/reapply-dialog',
  'bootstrap',
  'hbs!templates/rules-list',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/partials/pagination',
], function (api, toast, pagination, ruleEditor, reapplyDialog, bootstrap, listTpl) {
  'use strict';

  /** @type {HTMLElement|null} */
  var el = null;
  var state = { rules: [], tags: [], error: null, page: { limit: pagination.PAGE_SIZE, offset: 0 } };
  var dragId = null;

  /** @param {unknown} value @returns {string} */
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function mount(container) {
    el = container;
    state.error = null;
    state.page = { limit: pagination.PAGE_SIZE, offset: 0 };
    load();
  }

  function unmount() {
    el = null;
  }

  function load() {
    el.innerHTML = '<div class="text-center py-4"><span class="spinner-border" role="status"></span></div>';
    Promise.all([api.tagRules.list(), api.tags.list({ withCounts: false })])
      .then(function (results) {
        state.rules = results[0].items;
        state.tags = results[1].items;
        state.page.offset = pagination.clampOffset(
          state.rules.length,
          state.page.limit,
          state.page.offset
        );
        render();
      })
      .catch(showError);
  }

  function showError(err) {
    el.innerHTML =
      '<div class="alert alert-danger">' +
      escapeHtml(err.message) +
      '</div><button type="button" class="btn btn-outline-secondary" id="rules-retry">Retry</button>';
    var retry = el.querySelector('#rules-retry');
    if (retry) retry.addEventListener('click', load);
  }

  function render() {
    var slice = state.rules.slice(state.page.offset, state.page.offset + state.page.limit);
    var model = pagination.pageModel({
      total: state.rules.length,
      limit: state.page.limit,
      offset: state.page.offset,
      itemCount: slice.length,
    });
    el.innerHTML = listTpl(Object.assign({ rules: slice }, model));
    var newButton = el.querySelector('#new-rule');
    if (newButton) {
      newButton.addEventListener('click', function () {
        ruleEditor.open({ container: el.querySelector('#rules-modals'), tags: state.tags, onSaved: onSaved });
      });
    }
    var reapplyButton = el.querySelector('#reapply-button');
    if (reapplyButton) {
      reapplyButton.addEventListener('click', function () {
        reapplyDialog.open({ container: el.querySelector('#rules-modals'), onApplied: onApplied });
      });
    }

    Array.prototype.forEach.call(el.querySelectorAll('tr[data-rule-id]'), function (row) {
      var rule = findRule(Number(row.getAttribute('data-rule-id')));
      if (!rule) return;
      row.querySelector('[data-action=edit]').addEventListener('click', function () {
        ruleEditor.open({ container: el.querySelector('#rules-modals'), tags: state.tags, rule: rule, onSaved: onSaved });
      });
      row.querySelector('[data-action=delete]').addEventListener('click', function () { doDelete(rule); });
      row.querySelector('[data-action=toggle]').addEventListener('change', function (event) {
        toggle(rule, event.target.checked);
      });
      wireDrag(row);
    });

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

  function gotoPage(offset) {
    state.page.offset = Math.max(0, offset);
    render();
  }

  function findRule(id) {
    for (var i = 0; i < state.rules.length; i++) if (state.rules[i].id === id) return state.rules[i];
    return null;
  }

  function onSaved(result) {
    if (result && result.reapply) onApplied(result.reapply);
    load();
  }

  function onApplied(summary) {
    if (!summary) return;
    toast.show(
      summary.transactionsChanged + ' transaction(s) retagged (' + summary.assignmentsAdded + ' added, ' + summary.assignmentsRemoved + ' removed).'
    );
  }

  function toggle(rule, enabled) {
    api.tagRules
      .update({ id: rule.id, enabled: enabled })
      .then(function (result) {
        onApplied(result.reapply);
        load();
      })
      .catch(showError);
  }

  function doDelete(rule) {
    api.tagRules
      .delete({ id: rule.id })
      .then(function (result) {
        onApplied(result.reapply);
        load();
      })
      .catch(showError);
  }

  function wireDrag(row) {
    row.addEventListener('dragstart', function (event) {
      dragId = Number(row.getAttribute('data-rule-id'));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragover', function (event) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    });
    row.addEventListener('drop', function (event) {
      event.preventDefault();
      var targetId = Number(row.getAttribute('data-rule-id'));
      if (dragId === null || dragId === targetId) return;
      var from = dragId;
      dragId = null;
      reorder(from, targetId);
    });
  }

  function reorder(fromId, toId) {
    var ids = state.rules.map(function (rule) { return rule.id; });
    var fromIndex = ids.indexOf(fromId);
    var toIndex = ids.indexOf(toId);
    if (fromIndex === -1 || toIndex === -1) return;
    ids.splice(fromIndex, 1);
    ids.splice(toIndex, 0, fromId);
    api.tagRules
      .reorder({ ids: ids })
      .then(function (result) {
        onApplied(result.reapply);
        load();
      })
      .catch(showError);
  }

  return { mount: mount, unmount: unmount };
});
