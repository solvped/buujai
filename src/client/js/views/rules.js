/**
 * Rules view: ordered list, enable toggle, Move up/Move down reorder and
 * create/edit/delete confirmation against the local encrypted store.
 */
define([
  '../util/toast',
  '../util/undo',
  '../util/pagination',
  '../util/tag-rules',
  '../components/encrypted-store',
  '../components/rule-actions',
  '../components/rule-editor',
  '../components/row-actions',
  '../components/modal-focus',
  'bootstrap',
  'hbs!templates/rules-list',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/partials/pagination',
  'hbs!templates/rule-delete-modal',
], function (
  toast,
  undo,
  pagination,
  tagRules,
  store,
  ruleActions,
  ruleEditor,
  rowActions,
  modalFocus,
  bootstrap,
  listTpl,
  tagChipTpl,
  paginationTpl,
  ruleDeleteTpl
) {
  'use strict';

  /**
   * @param {object|null} view
   * @returns {{kind: string, id: string, payload: object}|null}
   */
  function snapshot(view) {
    if (!view) return null;
    return { kind: 'tag_rule', id: view.id, payload: JSON.parse(JSON.stringify(view)) };
  }

  /** @type {HTMLElement|null} */
  var el = null;
  var state = { rules: [], tags: [], error: null, page: { limit: pagination.PAGE_SIZE, offset: 0 }, busy: false };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function mount(container) {
    el = container;
    state.error = null;
    state.busy = false;
    state.page = { limit: pagination.PAGE_SIZE, offset: 0 };
    load();
  }

  function unmount() {
    el = null;
    state.busy = false;
  }

  function load() {
    if (!el) return;
    try {
      var tags = store.getAll('tag');
      tags.sort(function (a, b) {
        var an = String(a.name).toLowerCase();
        var bn = String(b.name).toLowerCase();
        return an < bn ? -1 : an > bn ? 1 : 0;
      });
      state.tags = tags;
      var rules = store.getAll('tag_rule');
      rules.sort(function (a, b) {
        var pa = a.priority === undefined ? 100 : a.priority;
        var pb = b.priority === undefined ? 100 : b.priority;
        if (pa !== pb) return pa - pb;
        return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
      });
      state.rules = rules.map(function (rule, index) {
        var view = tagRules.ruleToView(rule, tags);
        view.isFirst = index === 0;
        view.isLast = index === rules.length - 1;
        return view;
      });
      state.page.offset = pagination.clampOffset(state.rules.length, state.page.limit, state.page.offset);
      render();
    } catch (err) {
      showError(err);
    }
  }

  function showError(err) {
    if (!el) return;
    el.innerHTML =
      '<div class="alert alert-danger">' +
      escapeHtml(err && err.message ? err.message : 'Something went wrong') +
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
    Array.prototype.forEach.call(el.querySelectorAll('tr[data-rule-id]'), function (row) {
      var rule = findRule(row.getAttribute('data-rule-id'));
      if (!rule) return;
      var up = row.querySelector('[data-action="up"]');
      if (up) up.addEventListener('click', function () { moveRule(rule.id, -1); });
      var down = row.querySelector('[data-action="down"]');
      if (down) down.addEventListener('click', function () { moveRule(rule.id, 1); });
      var edit = row.querySelector('[data-action="edit"]');
      if (edit) {
        edit.addEventListener('click', function () {
          ruleEditor.open({ container: el.querySelector('#rules-modals'), tags: state.tags, rule: rule, onSaved: onSaved });
        });
      }
      var del = row.querySelector('[data-action="delete"]');
      if (del) del.addEventListener('click', function () { openDeleteModal(rule); });
      var toggleInput = row.querySelector('[data-action="toggle"]');
      if (toggleInput) {
        toggleInput.addEventListener('change', function (event) {
          toggle(rule, event.target.checked);
        });
      }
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
    rowActions.wire(el);
  }

  function gotoPage(offset) {
    state.page.offset = Math.max(0, offset);
    render();
  }

  function findRule(id) {
    for (var i = 0; i < state.rules.length; i++) if (state.rules[i].id === id) return state.rules[i];
    return null;
  }

  function findRuleIndex(id) {
    for (var i = 0; i < state.rules.length; i++) if (state.rules[i].id === id) return i;
    return -1;
  }

  function onSaved() {
    load();
  }

  function toggle(rule, enabled) {
    var beforeSnapshot = snapshot(store.get(rule.id));
    ruleActions
      .setRuleEnabled(rule.id, enabled)
      .then(function () {
        var message = enabled ? 'Rule enabled' : 'Rule disabled';
        if (beforeSnapshot) {
          undo.offer({
            message: message,
            run: function () {
              return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
            },
            refresh: load,
          });
        } else {
          toast.show(message);
        }
        load();
      })
      .catch(showError);
  }

  function moveRule(id, delta) {
    if (state.busy) return;
    var from = findRuleIndex(id);
    if (from === -1) return;
    var to = from + delta;
    if (to < 0 || to >= state.rules.length) return;
    var ids = state.rules.map(function (rule) { return rule.id; });
    var moved = ids.splice(from, 1)[0];
    ids.splice(to, 0, moved);
    var snapshots = [];
    ids.forEach(function (ruleId, index) {
      var raw = store.get(ruleId);
      if (!raw) return;
      var priority = (index + 1) * 100;
      if (raw.priority === priority) return;
      var item = snapshot(raw);
      if (item) snapshots.push(item);
    });
    state.busy = true;
    ruleActions
      .reorderRules(ids)
      .then(function () {
        state.busy = false;
        undo.offer({
          message: 'Rules reordered',
          run: function () {
            return store.applyBatch({ puts: snapshots, deletes: [] });
          },
          refresh: load,
        });
        load();
      })
      .catch(function (err) {
        state.busy = false;
        toast.show(err && err.message ? err.message : 'Could not reorder rules');
        load();
      });
  }

  function openDeleteModal(rule) {
    if (!el) return;
    var container = el.querySelector('#rules-modals');
    if (!container) return;
    var isRegex = rule.match === 'regex';
    container.innerHTML = ruleDeleteTpl({
      tag: rule.tag,
      match: rule.match,
      pattern: rule.pattern,
      isRegex: isRegex,
      flags: isRegex ? (rule.flags == null ? 'i' : rule.flags) : '',
    });
    var modalEl = container.firstElementChild;
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      if (typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('keydown', onKeydown);
      }
      if (container.firstElementChild === modalEl) container.innerHTML = '';
    });
    var errorBox = modalEl.querySelector('#rule-delete-alert');
    var cancel = modalEl.querySelector('#rule-delete-cancel');
    var confirm = modalEl.querySelector('#rule-delete-confirm');
    var closeBtn = modalEl.querySelector('.btn-close');
    var busy = false;
    function close() {
      if (!busy) modal.hide();
    }
    function onKeydown(event) {
      if (event && event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('keydown', onKeydown);
    }
    if (cancel) cancel.addEventListener('click', close);
    if (closeBtn) closeBtn.addEventListener('click', close);
    if (confirm) {
      confirm.addEventListener('click', function () {
        if (busy) return;
        busy = true;
        if (errorBox) errorBox.innerHTML = '';
        confirm.disabled = true;
        confirm.innerHTML =
          '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Delete';
        var beforeSnapshot = snapshot(store.get(rule.id));
        ruleActions
          .deleteRule(rule.id)
          .then(function () {
            busy = false;
            modal.hide();
            if (beforeSnapshot) {
              undo.offer({
                message: 'Rule deleted',
                run: function () {
                  return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
                },
                refresh: load,
              });
            } else {
              toast.show('Rule deleted');
            }
            load();
          })
          .catch(function (err) {
            busy = false;
            confirm.disabled = false;
            confirm.textContent = 'Delete';
            if (errorBox) {
              errorBox.innerHTML =
                '<div class="alert alert-danger py-2">' +
                escapeHtml(err && err.message ? err.message : 'Could not delete rule') +
                '</div>';
            }
          });
      });
    }
    modalFocus.show(modal, modalEl);
  }

  return { mount: mount, unmount: unmount };
});
