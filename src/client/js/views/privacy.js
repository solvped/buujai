/**
 * Redaction view (route #/redaction, mounted on the legacy #privacy-view root):
 * redaction rules CRUD/reorder/pagination and local title scrub.
 */
define([
  '../util/toast',
  '../util/undo',
  '../util/redaction',
  '../util/pagination',
  '../util/crypto',
  '../util/transactions',
  '../components/encrypted-store',
  '../components/account-settings',
  '../components/row-actions',
  '../components/modal-focus',
  'bootstrap',
  'hbs!templates/privacy',
  'hbs!templates/redaction-rule-form',
  'hbs!templates/redaction-delete-modal',
  'hbs!templates/scrub-preview-modal',
  'hbs!templates/partials/pagination',
], function (
  toast,
  undo,
  redaction,
  pagination,
  crypto,
  transactionsUtil,
  store,
  accountSettings,
  rowActions,
  modalFocus,
  bootstrap,
  privacyTpl,
  ruleFormTpl,
  deleteModalTpl,
  scrubPreviewTpl
) {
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

  var MATCH_OPTIONS = [
    { value: 'word', label: 'Word / phrase' },
    { value: 'contains', label: 'Contains' },
    { value: 'starts_with', label: 'Starts with' },
    { value: 'ends_with', label: 'Ends with' },
    { value: 'equals', label: 'Equals' },
    { value: 'regex', label: 'Regex' },
  ];

  /** @type {HTMLElement|null} */
  var el = null;
  var state = null;

  function freshState() {
    return {
      rules: [],
      pageOffset: 0,
      editing: null,
      scrub: { busy: false, changes: [] },
      busy: false,
      error: null,
    };
  }

  function normalizeError(err) {
    if (err && err.code) return { code: err.code, message: err.message };
    return { code: 'ERROR', message: (err && err.message) || 'Something went wrong' };
  }

  function loadRulesFromStore() {
    var rules = store.getAll('redaction_rule');
    rules.sort(function (a, b) {
      if (a.position !== b.position) return a.position - b.position;
      return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
    });
    return rules;
  }

  function reloadRulesView() {
    if (!el) return;
    state.rules = loadRulesFromStore();
    state.pageOffset = pagination.clampOffset(
      state.rules.length,
      pagination.PAGE_SIZE,
      state.pageOffset
    );
    state.error = null;
    render();
  }

  function findRule(id) {
    for (var i = 0; i < state.rules.length; i++) {
      if (state.rules[i].id === id) return state.rules[i];
    }
    return null;
  }

  function findRuleIndex(id) {
    for (var i = 0; i < state.rules.length; i++) {
      if (state.rules[i].id === id) return i;
    }
    return -1;
  }

  function truncate(value, max) {
    var text = String(value == null ? '' : value);
    return text.length > max ? text.slice(0, max) : text;
  }

  function nextPosition() {
    var max = -1;
    state.rules.forEach(function (rule) {
      if (rule.position > max) max = rule.position;
    });
    return max + 1;
  }

  function viewModel() {
    var total = state.rules.length;
    state.pageOffset = pagination.clampOffset(total, pagination.PAGE_SIZE, state.pageOffset);
    var offset = state.pageOffset;
    var slice = state.rules.slice(offset, offset + pagination.PAGE_SIZE);
    var rules = slice.map(function (rule, index) {
      var fullIndex = offset + index;
      var isRegex = rule.match === 'regex';
      return {
        id: rule.id,
        match: rule.match,
        pattern: rule.pattern,
        replacement: rule.replacement,
        flags: isRegex ? (rule.flags == null ? 'i' : rule.flags) : '',
        isRegex: isRegex,
        isFirst: fullIndex === 0,
        isLast: fullIndex === total - 1,
      };
    });
    var alert = null;
    if (state.error) alert = { kind: 'danger', message: state.error.message };
    var model = pagination.pageModel({
      total: total,
      limit: pagination.PAGE_SIZE,
      offset: offset,
      itemCount: slice.length,
    });
    return Object.assign(
      {
        alert: alert,
        showEmptyRow: total === 0,
        rules: rules,
        scrubDisabled: total === 0 || state.scrub.busy,
      },
      model
    );
  }

  function render() {
    if (!el) return;
    el.innerHTML = privacyTpl(viewModel());
    wireEvents();
  }

  function wireEvents() {
    var newButton = el.querySelector('#new-redaction-rule');
    if (newButton) {
      newButton.addEventListener('click', function () {
        openRuleForm(null);
      });
    }
    var scrubButton = el.querySelector('#scrub-existing-button');
    if (scrubButton) {
      scrubButton.addEventListener('click', function () {
        if (scrubButton.disabled) return;
        doScrub();
      });
    }
    Array.prototype.forEach.call(el.querySelectorAll('tr[data-redaction-rule-id]'), function (row) {
      var id = row.getAttribute('data-redaction-rule-id');
      var rule = findRule(id);
      if (!rule) return;
      var up = row.querySelector('[data-action="up"]');
      if (up) up.addEventListener('click', function () { moveRule(id, -1); });
      var down = row.querySelector('[data-action="down"]');
      if (down) down.addEventListener('click', function () { moveRule(id, 1); });
      var edit = row.querySelector('[data-action="edit"]');
      if (edit) edit.addEventListener('click', function () { openRuleForm(rule); });
      var del = row.querySelector('[data-action="delete"]');
      if (del) del.addEventListener('click', function () { openDeleteModal(rule); });
    });
    var prev = el.querySelector('#page-prev');
    if (prev) {
      prev.addEventListener('click', function () {
        if (prev.disabled) return;
        state.pageOffset = pagination.clampOffset(
          state.rules.length,
          pagination.PAGE_SIZE,
          state.pageOffset - pagination.PAGE_SIZE
        );
        render();
      });
    }
    var next = el.querySelector('#page-next');
    if (next) {
      next.addEventListener('click', function () {
        if (next.disabled) return;
        state.pageOffset = pagination.clampOffset(
          state.rules.length,
          pagination.PAGE_SIZE,
          state.pageOffset + pagination.PAGE_SIZE
        );
        render();
      });
    }
    rowActions.wire(el);
  }

  function showModal(template, view, wire) {
    var container = el.querySelector('#privacy-modals');
    var holder = document.createElement('div');
    holder.innerHTML = template(view);
    var modalEl = holder.firstElementChild;
    container.appendChild(modalEl);
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      if (modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
    });
    if (wire) wire(modalEl, modal);
    modalFocus.show(modal, modalEl);
    return { modalEl: modalEl, modal: modal };
  }

  function openRuleForm(rule) {
    var isEdit = !!rule;
    state.editing = rule || null;
    var defaultMatch = isEdit ? rule.match : 'word';
    var showFlags = defaultMatch === 'regex';
    var view = {
      title: isEdit ? 'Edit redaction rule' : 'New redaction rule',
      matches: MATCH_OPTIONS.map(function (option) {
        return { value: option.value, label: option.label, selected: option.value === defaultMatch };
      }),
      pattern: isEdit ? rule.pattern : '',
      flags: isEdit && showFlags ? (rule.flags == null ? 'i' : rule.flags) : 'i',
      isRegex: showFlags,
      caseSensitive: isEdit ? rule.caseSensitive === true : false,
      replacement: isEdit ? rule.replacement : '***',
    };

    showModal(ruleFormTpl, view, function (modalEl, modal) {
      var matchSelect = modalEl.querySelector('#redaction-match');
      var flagsGroup = modalEl.querySelector('#redaction-flags-group');
      var caseGroup = modalEl.querySelector('#redaction-case-group');
      var errorBox = modalEl.querySelector('#redaction-error');
      matchSelect.value = defaultMatch;

      modalEl.addEventListener('hidden.bs.modal', function () {
        state.editing = null;
      });
      function toggleGroups() {
        var isRegex = matchSelect.value === 'regex';
        flagsGroup.classList.toggle('d-none', !isRegex);
        caseGroup.classList.toggle('d-none', isRegex);
      }
      matchSelect.addEventListener('change', toggleGroups);
      toggleGroups();
      modalEl.querySelector('#redaction-rule-cancel').addEventListener('click', function () { modal.hide(); });
      var closeBtn = modalEl.querySelector('.btn-close');
      if (closeBtn) closeBtn.addEventListener('click', function () { modal.hide(); });

      modalEl.querySelector('#redaction-rule-save').addEventListener('click', function () {
        var match = matchSelect.value;
        var rawPattern = modalEl.querySelector('#redaction-pattern').value;
        var pattern = match === 'regex' ? rawPattern : rawPattern.trim();
        var flags = match === 'regex' ? modalEl.querySelector('#redaction-flags').value : null;
        var caseSensitive = match === 'regex' ? false : modalEl.querySelector('#redaction-case-sensitive').checked;
        var replacement = modalEl.querySelector('#redaction-replacement').value.trim();
        var recordId = isEdit ? rule.id : crypto.generateRecordId();
        var candidate = {
          id: recordId,
          match: match,
          pattern: pattern,
          caseSensitive: caseSensitive,
          flags: flags,
          replacement: replacement,
        };
        var validation = redaction.validateRule(candidate);
        if (!validation.ok) {
          errorBox.innerHTML =
            '<div class="alert alert-danger py-2">' +
            escapeHtml(validation.message) +
            ' <span class="text-muted small">(' +
            escapeHtml(validation.code) +
            ')</span></div>';
          return;
        }
        errorBox.innerHTML = '';
        var now = new Date().toISOString();
        var payload = {
          id: recordId,
          match: match,
          pattern: pattern,
          caseSensitive: caseSensitive,
          flags: flags,
          replacement: replacement,
          position: isEdit ? rule.position : nextPosition(),
          createdAt: isEdit ? rule.createdAt : now,
          updatedAt: now,
        };
        var beforeSnapshot = isEdit ? snapshot('redaction_rule', store.get(rule.id)) : null;
        store
          .save('redaction_rule', payload)
          .then(function () {
            state.rules = loadRulesFromStore();
            state.error = null;
            state.editing = null;
            modal.hide();
            var message = isEdit ? 'Redaction rule updated' : 'Redaction rule saved';
            if (isEdit) {
              if (beforeSnapshot) {
                undo.offer({
                  message: message,
                  run: function () {
                    return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
                  },
                  refresh: reloadRulesView,
                });
              } else {
                toast.show(message);
              }
            } else {
              undo.offer({
                message: message,
                run: function () {
                  return store.applyBatch({ puts: [], deletes: [recordId] });
                },
                refresh: reloadRulesView,
              });
            }
            render();
          })
          .catch(function (err) {
            var normalized = normalizeError(err);
            errorBox.innerHTML =
              '<div class="alert alert-danger py-2">' + escapeHtml(normalized.message) + '</div>';
          });
      });
    });
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function moveRule(id, delta) {
    if (state.busy) return;
    var from = findRuleIndex(id);
    if (from === -1) return;
    var to = from + delta;
    if (to < 0 || to >= state.rules.length) return;
    var nextRules = state.rules.slice();
    var moved = nextRules.splice(from, 1)[0];
    nextRules.splice(to, 0, moved);
    // Re-assign sequential positions globally while preserving current array order.
    var now = new Date().toISOString();
    var updates = nextRules.map(function (rule, index) {
      if (rule.position === index) return rule;
      return Object.assign({}, rule, { position: index, updatedAt: now });
    });
    var snapshots = [];
    updates.forEach(function (updatedRule, index) {
      if (updatedRule === nextRules[index]) return;
      var original = store.get(updatedRule.id) || nextRules[index];
      var item = snapshot('redaction_rule', original);
      if (item) snapshots.push(item);
    });
    state.busy = true;
    state.error = null;
    store
      .saveMany('redaction_rule', updates)
      .then(function () {
        state.busy = false;
        state.rules = loadRulesFromStore();
        undo.offer({
          message: 'Redaction rules reordered',
          run: function () {
            return store.applyBatch({ puts: snapshots, deletes: [] });
          },
          refresh: reloadRulesView,
        });
        render();
      })
      .catch(function (err) {
        state.busy = false;
        toast.show(normalizeError(err).message);
        render();
      });
  }

  function openDeleteModal(rule) {
    showModal(deleteModalTpl, { pattern: rule.pattern }, function (modalEl, modal) {
      modalEl.querySelector('#redaction-delete-cancel').addEventListener('click', function () { modal.hide(); });
      modalEl.querySelector('#redaction-delete-confirm').addEventListener('click', function () {
        var beforeSnapshot = snapshot('redaction_rule', store.get(rule.id));
        store
          .remove(rule.id)
          .then(function () {
            state.rules = loadRulesFromStore();
            state.pageOffset = pagination.clampOffset(
              state.rules.length,
              pagination.PAGE_SIZE,
              state.pageOffset
            );
            state.error = null;
            modal.hide();
            if (beforeSnapshot) {
              undo.offer({
                message: 'Redaction rule deleted',
                run: function () {
                  return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
                },
                refresh: reloadRulesView,
              });
            } else {
              toast.show('Redaction rule deleted');
            }
            render();
          })
          .catch(function (err) {
            modalEl.querySelector('#redaction-delete-alert').innerHTML =
              '<div class="alert alert-danger py-2">' + escapeHtml(normalizeError(err).message) + '</div>';
          });
      });
    });
  }

  // -------------------------------------------------------------------------
  // existing-transaction scrub
  // -------------------------------------------------------------------------

  function doScrub() {
    if (!state.rules.length || state.scrub.busy) return;
    state.error = null;
    state.scrub.busy = true;
    render();
    try {
      var transactions = store.getAll('transaction');
      var rules = state.rules.map(function (rule, index) {
        return {
          id: rule.id,
          match: rule.match,
          pattern: rule.pattern,
          caseSensitive: rule.caseSensitive === true,
          flags: rule.flags == null ? null : rule.flags,
          replacement: rule.replacement,
          position: index,
        };
      });
      var changes = [];
      transactions.forEach(function (tx) {
        var after = redaction.redactTitle(tx.title, rules);
        if (after !== tx.title) changes.push({ id: tx.id, before: tx.title, title: after });
      });
      state.scrub.busy = false;
      if (changes.length === 0) {
        toast.show('No transaction titles match the redaction rules.');
        render();
        return;
      }
      state.scrub = { busy: false, changes: changes };
      render();
      openScrubModal();
    } catch (err) {
      state.scrub.busy = false;
      toast.show(normalizeError(err).message);
      render();
    }
  }

  function openScrubModal() {
    var changes = state.scrub.changes;
    var view = {
      count: changes.length,
      total: changes.length,
      note: changes.length > 10,
      rows: changes.slice(0, 10).map(function (change) {
        return {
          id: change.id,
          before: truncate(change.before, 120),
          title: truncate(change.title, 120),
        };
      }),
    };
    showModal(scrubPreviewTpl, view, function (modalEl, modal) {
      modalEl.querySelector('#scrub-cancel-button').addEventListener('click', function () {
        if (state.scrub.busy) return;
        state.scrub = { busy: false, changes: [] };
        modal.hide();
      });
      modalEl.querySelector('#scrub-confirm-button').addEventListener('click', function () {
        applyScrub(modalEl, modal);
      });
    });
  }

  function applyScrub(modalEl, modal) {
    if (state.scrub.busy) return;
    var changes = state.scrub.changes;
    if (!changes.length) return;
    var confirm = modalEl.querySelector('#scrub-confirm-button');
    var alertBox = modalEl.querySelector('#scrub-preview-alert');
    state.scrub.busy = true;
    alertBox.innerHTML = '';
    confirm.disabled = true;
    confirm.innerHTML =
      '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Confirm';

    var allTransactions = store.getAll('transaction');
    var beforeById = {};
    allTransactions.forEach(function (tx) {
      beforeById[String(tx.id)] = tx;
    });
    var updates = changes.map(function (change) {
      return { id: change.id, title: change.title };
    });
    transactionsUtil
      .updateTransactionTitles(
        allTransactions,
        updates,
        new Date().toISOString(),
        accountSettings.get().currency
      )
      .then(function (result) {
        var updated = result.updatedTransactions || [];
        var snapshots = (result.updatedIds || [])
          .map(function (id) {
            return snapshot('transaction', beforeById[String(id)]);
          })
          .filter(Boolean);
        return store.saveMany('transaction', updated).then(function () {
          state.scrub = { busy: false, changes: [] };
          modal.hide();
          undo.offer({
            message: (result.updated || 0) + ' transaction title(s) redacted',
            run: function () {
              return store.applyBatch({ puts: snapshots, deletes: [] });
            },
            refresh: function () {
              if (!el) return;
              render();
            },
          });
          render();
        });
      })
      .catch(function (err) {
        state.scrub.busy = false;
        confirm.disabled = false;
        confirm.textContent = 'Confirm';
        alertBox.innerHTML =
          '<div class="alert alert-danger py-2">' + escapeHtml(normalizeError(err).message) + '</div>';
      });
  }

  // -------------------------------------------------------------------------
  // public API
  // -------------------------------------------------------------------------

  function mount(container) {
    el = container;
    state = freshState();
    try {
      state.rules = loadRulesFromStore();
    } catch (err) {
      state.error = normalizeError(err);
    }
    render();
  }

  function unmount() {
    el = null;
  }

  return { mount: mount, unmount: unmount };
});
