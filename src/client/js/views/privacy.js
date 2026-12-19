/**
 * Privacy view (009.2): password-protected redaction vault with locked/corrupt
 * warning cards, plaintext patterns while unlocked, single-modal first-rule
 * setup, paginated rules and client-side existing-title scrub.
 */
define([
  '../api',
  '../util/toast',
  '../util/redaction',
  '../util/pagination',
  '../components/redaction-vault',
  'bootstrap',
  'hbs!templates/privacy',
  'hbs!templates/redaction-rule-form',
  'hbs!templates/vault-password-modal',
  'hbs!templates/redaction-delete-modal',
  'hbs!templates/redaction-reset-modal',
  'hbs!templates/scrub-preview-modal',
  'hbs!templates/partials/pagination',
], function (
  api,
  toast,
  redaction,
  pagination,
  vault,
  bootstrap,
  privacyTpl,
  ruleFormTpl,
  vaultPasswordTpl,
  deleteModalTpl,
  resetModalTpl,
  scrubPreviewTpl
) {
  'use strict';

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
  var ruleSeq = 0;

  function freshState() {
    return {
      vault: 'loading',
      meta: null,
      rules: [],
      pageOffset: 0,
      editing: null,
      pendingDelete: null,
      unlock: { mode: null, busy: false, error: null },
      scrub: { busy: false, changes: [], truncated: false, nextIndex: 0, appliedUpdated: 0 },
      busy: false,
      error: null,
      info: null,
    };
  }

  /** @param {unknown} value @returns {string} */
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /** @param {unknown} err @returns {{code: string, message: string}} */
  function normalizeError(err) {
    if (err && err.code) return { code: err.code, message: err.message };
    return { code: 'ERROR', message: (err && err.message) || 'Something went wrong' };
  }

  function generateRuleId() {
    var id;
    do {
      ruleSeq++;
      id = 'rr-' + Date.now().toString(36) + '-' + ruleSeq + '-' + Math.random().toString(36).slice(2, 8);
    } while (findRule(id));
    return id;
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

  // -------------------------------------------------------------------------
  // rendering
  // -------------------------------------------------------------------------

  function viewModel() {
    var vaultState = state.vault;
    var loading = vaultState === 'loading';
    var locked = vaultState === 'locked';
    var corrupt = vaultState === 'corrupt';
    var showRules = vaultState === 'empty' || vaultState === 'ready';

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
    else if (state.info) alert = { kind: 'info', message: state.info };

    var model = pagination.pageModel({
      total: total,
      limit: pagination.PAGE_SIZE,
      offset: offset,
      itemCount: slice.length,
    });

    return Object.assign(
      {
        alert: alert,
        loading: loading,
        locked: locked,
        corrupt: corrupt,
        showRules: showRules,
        showEmptyRow: showRules && total === 0,
        rules: rules,
        scrubDisabled: showRules && (total === 0 || state.scrub.busy),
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
        if (state.vault === 'ready') {
          openRuleForm(null);
          return;
        }
        if (state.vault === 'empty') {
          openVaultPasswordModal('create', {
            onSuccess: function () {
              openRuleForm(null);
            },
          });
        }
      });
    }

    var unlockButton = el.querySelector('#unlock-vault-button');
    if (unlockButton) {
      unlockButton.addEventListener('click', function () {
        openVaultPasswordModal('unlock');
      });
    }

    var resetButton = el.querySelector('#reset-vault-button');
    if (resetButton) resetButton.addEventListener('click', openResetModal);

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
    modal.show();
    return { modalEl: modalEl, modal: modal };
  }

  // -------------------------------------------------------------------------
  // vault password modal (unlock / create)
  // -------------------------------------------------------------------------

  function openVaultPasswordModal(mode, opts) {
    var options = opts || {};
    var isCreate = mode === 'create';
    var view = {
      mode: mode,
      title: isCreate ? 'Protect redaction rules' : 'Unlock redaction rules',
      copy: isCreate
        ? 'Enter your account password to encrypt your redaction rules.'
        : 'Enter your account password to decrypt your redaction rules for this page.',
    };
    state.unlock = { mode: mode, busy: false, error: null };
    var succeeded = false;

    showModal(vaultPasswordTpl, view, function (modalEl, modal) {
      var input = modalEl.querySelector('#vault-password-input');
      var errorBox = modalEl.querySelector('#vault-password-error');
      var submit = modalEl.querySelector('#vault-password-submit');
      var cancel = modalEl.querySelector('#vault-password-cancel');

      function clearError() {
        errorBox.classList.add('d-none');
        errorBox.textContent = '';
      }
      function showError(message) {
        errorBox.textContent = message;
        errorBox.classList.remove('d-none');
      }
      function setBusy(busy) {
        state.unlock.busy = busy;
        submit.disabled = busy;
        submit.innerHTML = busy
          ? '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Unlock'
          : 'Unlock';
      }
      function closeThen(after) {
        var fired = false;
        var handler = function () {
          if (fired) return;
          fired = true;
          modalEl.removeEventListener('hidden.bs.modal', handler);
          if (after) after();
        };
        modalEl.addEventListener('hidden.bs.modal', handler);
        modal.hide();
      }
      function dismiss() {
        if (state.unlock.busy) return;
        input.value = '';
        clearError();
        modal.hide();
        state.unlock = { mode: null, busy: false, error: null };
        if (isCreate) vault.cancelCreate();
        if (options.onCancel) options.onCancel();
      }

      modalEl.addEventListener('hidden.bs.modal', function () {
        input.value = '';
        clearError();
        if (state.unlock && state.unlock.mode === mode) {
          state.unlock = { mode: null, busy: false, error: null };
        }
        if (isCreate && !succeeded) vault.cancelCreate();
      });
      cancel.addEventListener('click', dismiss);
      var closeBtn = modalEl.querySelector('.btn-close');
      if (closeBtn) closeBtn.addEventListener('click', dismiss);

      submit.addEventListener('click', function () {
        if (state.unlock.busy) return;
        var password = input.value;
        clearError();
        setBusy(true);

        if (isCreate) {
          vault
            .prepareCreate(password)
            .then(function () {
              succeeded = true;
              input.value = '';
              clearError();
              state.unlock = { mode: null, busy: false, error: null };
              closeThen(function () {
                render();
                if (options.onSuccess) options.onSuccess();
              });
            })
            .catch(function (err) {
              setBusy(false);
              var normalized = normalizeError(err);
              var message =
                normalized.code === 'INVALID_PASSWORD' || normalized.code === 'UNLOCK_FAILED'
                  ? 'Incorrect password.'
                  : normalized.message;
              showError(message);
              input.value = '';
            });
          return;
        }

        vault
          .unlock(password)
          .then(function (rules) {
            succeeded = true;
            state.vault = 'ready';
            state.rules = rules;
            state.meta = vault.getMeta();
            state.error = null;
            state.info = null;
            input.value = '';
            clearError();
            state.unlock = { mode: null, busy: false, error: null };
            closeThen(function () {
              render();
              if (options.onSuccess) options.onSuccess();
            });
          })
          .catch(function (err) {
            var normalized = normalizeError(err);
            if (normalized.code === 'VAULT_CORRUPT') {
              succeeded = true;
              input.value = '';
              clearError();
              state.unlock = { mode: null, busy: false, error: null };
              state.vault = 'corrupt';
              state.rules = [];
              state.meta = vault.getMeta();
              closeThen(function () {
                render();
              });
              return;
            }
            setBusy(false);
            var message = normalized.code === 'UNLOCK_FAILED' ? 'Incorrect password.' : normalized.message;
            showError(message);
            input.value = '';
          });
      });

      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          submit.click();
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  // rule CRUD / reorder
  // -------------------------------------------------------------------------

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
        if (state.vault === 'empty') vault.cancelCreate();
      });

      function cancelRuleForm() {
        modal.hide();
      }

      function toggleGroups() {
        var isRegex = matchSelect.value === 'regex';
        flagsGroup.classList.toggle('d-none', !isRegex);
        caseGroup.classList.toggle('d-none', isRegex);
      }
      matchSelect.addEventListener('change', toggleGroups);
      toggleGroups();

      modalEl.querySelector('#redaction-rule-cancel').addEventListener('click', cancelRuleForm);
      var closeBtn = modalEl.querySelector('.btn-close');
      if (closeBtn) closeBtn.addEventListener('click', cancelRuleForm);

      modalEl.querySelector('#redaction-rule-save').addEventListener('click', function () {
        var match = matchSelect.value;
        var rawPattern = modalEl.querySelector('#redaction-pattern').value;
        var pattern = match === 'regex' ? rawPattern : rawPattern.trim();
        var flags = match === 'regex' ? modalEl.querySelector('#redaction-flags').value : null;
        var caseSensitive = match === 'regex' ? false : modalEl.querySelector('#redaction-case-sensitive').checked;
        var replacement = modalEl.querySelector('#redaction-replacement').value.trim();
        var candidate = {
          id: isEdit ? rule.id : generateRuleId(),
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

        var nextRules = state.rules.slice();
        if (isEdit) {
          var idx = findRuleIndex(rule.id);
          if (idx === -1) nextRules.push(candidate);
          else nextRules[idx] = candidate;
        } else {
          nextRules.push(candidate);
        }

        vault
          .save(nextRules)
          .then(function () {
            state.rules = nextRules;
            state.vault = vault.getState() === 'ready' ? 'ready' : state.vault;
            state.meta = vault.getMeta();
            state.error = null;
            state.info = null;
            state.editing = null;
            modal.hide();
            toast.show(isEdit ? 'Redaction rule updated' : 'Redaction rule saved');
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

  function moveRule(id, delta) {
    if (state.busy) return;
    var from = findRuleIndex(id);
    if (from === -1) return;
    var to = from + delta;
    if (to < 0 || to >= state.rules.length) return;
    var nextRules = state.rules.slice();
    var moved = nextRules.splice(from, 1)[0];
    nextRules.splice(to, 0, moved);
    state.busy = true;
    state.error = null;
    state.info = null;
    vault
      .save(nextRules)
      .then(function () {
        state.busy = false;
        state.rules = nextRules;
        state.vault = 'ready';
        state.meta = vault.getMeta();
        render();
      })
      .catch(function (err) {
        state.busy = false;
        state.error = normalizeError(err);
        render();
      });
  }

  function openDeleteModal(rule) {
    showModal(deleteModalTpl, { pattern: rule.pattern }, function (modalEl, modal) {
      modalEl.querySelector('#redaction-delete-cancel').addEventListener('click', function () {
        modal.hide();
      });
      modalEl.querySelector('#redaction-delete-confirm').addEventListener('click', function () {
        var nextRules = state.rules.filter(function (item) {
          return item.id !== rule.id;
        });
        var deletingLast = nextRules.length === 0;
        var promise = deletingLast ? vault.reset() : vault.save(nextRules);
        promise
          .then(function () {
            state.rules = nextRules;
            state.vault = deletingLast ? 'empty' : 'ready';
            state.meta = deletingLast ? null : vault.getMeta();
            state.pageOffset = pagination.clampOffset(
              nextRules.length,
              pagination.PAGE_SIZE,
              state.pageOffset
            );
            state.error = null;
            state.info = null;
            modal.hide();
            toast.show('Redaction rule deleted');
            render();
          })
          .catch(function (err) {
            modalEl.querySelector('#redaction-delete-alert').innerHTML =
              '<div class="alert alert-danger py-2">' + escapeHtml(normalizeError(err).message) + '</div>';
          });
      });
    });
  }

  function openResetModal() {
    showModal(resetModalTpl, {}, function (modalEl, modal) {
      modalEl.querySelector('#redaction-reset-cancel').addEventListener('click', function () {
        modal.hide();
      });
      modalEl.querySelector('#redaction-reset-confirm').addEventListener('click', function () {
        vault
          .reset()
          .then(function () {
            state.vault = 'empty';
            state.meta = null;
            state.rules = [];
            state.pageOffset = 0;
            state.editing = null;
            state.error = null;
            state.info = null;
            state.scrub = { busy: false, changes: [], truncated: false, nextIndex: 0, appliedUpdated: 0 };
            modal.hide();
            render();
          })
          .catch(function (err) {
            modalEl.querySelector('#redaction-reset-alert').innerHTML =
              '<div class="alert alert-danger py-2">' + escapeHtml(normalizeError(err).message) + '</div>';
          });
      });
    });
  }

  // -------------------------------------------------------------------------
  // existing-transaction scrub
  // -------------------------------------------------------------------------

  function showNoMatchMessage() {
    var message = 'No transaction titles match the redaction rules.';
    state.info = message;
    state.error = null;
    render();
    toast.show(message);
  }

  function fetchAllTransactions() {
    var all = [];
    function page(offset) {
      return api.transactions.list({ limit: 200, offset: offset }).then(function (data) {
        var items = (data && data.items) || [];
        all = all.concat(items);
        var total = data && typeof data.total === 'number' ? data.total : all.length;
        if (items.length === 0 || all.length >= total) return all;
        return page(offset + items.length);
      });
    }
    return page(0);
  }

  function doScrub() {
    if (!state.rules.length || state.vault !== 'ready' || state.scrub.busy) return;
    state.error = null;
    state.info = null;
    state.scrub.busy = true;
    render();

    fetchAllTransactions()
      .then(function (transactions) {
        var changes = [];
        transactions.forEach(function (tx) {
          var after = redaction.redactTitle(tx.title, state.rules);
          if (after !== tx.title) {
            changes.push({ id: tx.id, before: tx.title, title: after });
          }
        });
        state.scrub.busy = false;
        if (changes.length === 0) {
          showNoMatchMessage();
          return;
        }
        state.scrub = {
          busy: false,
          changes: changes,
          truncated: transactions.length > 0 && changes.length >= transactions.length,
          nextIndex: 0,
          appliedUpdated: 0,
        };
        render();
        openScrubModal();
      })
      .catch(function (err) {
        state.scrub.busy = false;
        state.error = normalizeError(err);
        render();
      });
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
        state.scrub = { busy: false, changes: [], truncated: false, nextIndex: 0, appliedUpdated: 0 };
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

    function sendNext() {
      var start = state.scrub.nextIndex || 0;
      if (start >= changes.length) return Promise.resolve();
      var chunk = changes.slice(start, start + 500);
      var updates = chunk.map(function (change) {
        return { id: change.id, title: change.title };
      });
      return api.transactions.updateTitles({ updates: updates }).then(function (data) {
        state.scrub.nextIndex = start + chunk.length;
        state.scrub.appliedUpdated = (state.scrub.appliedUpdated || 0) + ((data && data.updated) || 0);
        if (state.scrub.nextIndex < changes.length) return sendNext();
        return undefined;
      });
    }

    sendNext()
      .then(function () {
        var total = state.scrub.appliedUpdated || 0;
        state.scrub = { busy: false, changes: [], truncated: false, nextIndex: 0, appliedUpdated: 0 };
        modal.hide();
        toast.show(total + ' transaction title(s) redacted');
        render();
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
    render();
    vault
      .load()
      .then(function (result) {
        if (!el) return;
        state.vault = result.state;
        state.meta = vault.getMeta();
        state.rules = result.rules || [];
        state.pageOffset = 0;
        render();
      })
      .catch(function (err) {
        if (!el) return;
        state.vault = 'empty';
        state.meta = vault.getMeta();
        state.error = normalizeError(err);
        render();
      });
  }

  function unmount() {
    el = null;
  }

  return { mount: mount, unmount: unmount };
});
