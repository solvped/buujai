/**
 * Tags view: list, create/edit/delete (with in-use confirmation) and merge
 * against the local encrypted store.
 */
define([
  '../util/toast',
  '../util/undo',
  '../util/pagination',
  '../util/crypto',
  '../util/tag-rules',
  '../components/encrypted-store',
  '../components/row-actions',
  '../components/modal-focus',
  'bootstrap',
  'hbs!templates/tags-list',
  'hbs!templates/tag-form',
  'hbs!templates/tag-delete-modal',
  'hbs!templates/tag-merge-modal',
  'hbs!templates/partials/pagination',
], function (toast, undo, pagination, crypto, tagRules, store, rowActions, modalFocus, bootstrap, listTpl, formTpl, deleteTpl, mergeTpl) {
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

  var MAX_NAME_LENGTH = 64;
  var DEFAULT_COLOR = '#6c757d';
  var COLOR_RE = /^#[0-9a-fA-F]{6}$/;

  /** @type {HTMLElement|null} */
  var el = null;
  var state = { tags: [], error: null, page: { limit: pagination.PAGE_SIZE, offset: 0 } };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function tagError(code, message, status, details) {
    var err = new Error(message);
    err.code = code;
    if (status !== undefined) err.status = status;
    if (details) err.details = details;
    return err;
  }

  function mount(container) {
    el = container;
    state.error = null;
    state.page = { limit: pagination.PAGE_SIZE, offset: 0 };
    refresh();
  }

  function unmount() {
    el = null;
  }

  function loadTagsWithCounts() {
    var tags = store.getAll('tag');
    var transactions = store.getAll('transaction');
    var rules = store.getAll('tag_rule');
    var counts = {};
    transactions.forEach(function (tx) {
      var seen = {};
      (tx.tags || []).forEach(function (assignment) {
        var tagId = assignment.tagId !== undefined ? assignment.tagId : assignment.id;
        if (seen[tagId]) return;
        seen[tagId] = true;
        counts[tagId] = (counts[tagId] || 0) + 1;
      });
    });
    var ruleCounts = {};
    rules.forEach(function (rule) {
      ruleCounts[rule.tagId] = (ruleCounts[rule.tagId] || 0) + 1;
    });
    var views = tags.map(function (tag) {
      var transactionCount = counts[tag.id] || 0;
      var ruleCount = ruleCounts[tag.id] || 0;
      return Object.assign({}, tag, {
        transactionCount: transactionCount,
        ruleCount: ruleCount,
        statsLabel:
          transactionCount +
          (transactionCount === 1 ? ' transaction' : ' transactions') +
          ' \u00b7 ' +
          ruleCount +
          (ruleCount === 1 ? ' rule' : ' rules'),
      });
    });
    views.sort(function (a, b) {
      var an = String(a.name).toLowerCase();
      var bn = String(b.name).toLowerCase();
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
    return views;
  }

  function refresh() {
    if (!el) return;
    try {
      state.tags = loadTagsWithCounts();
      state.page.offset = pagination.clampOffset(state.tags.length, state.page.limit, state.page.offset);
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
      '</div><button type="button" class="btn btn-outline-secondary" id="tags-retry">Retry</button>';
    var retry = el.querySelector('#tags-retry');
    if (retry) retry.addEventListener('click', refresh);
  }

  function render() {
    var slice = state.tags.slice(state.page.offset, state.page.offset + state.page.limit);
    var model = pagination.pageModel({
      total: state.tags.length,
      limit: state.page.limit,
      offset: state.page.offset,
      itemCount: slice.length,
    });
    el.innerHTML = listTpl(Object.assign({ tags: slice }, model));
    var newButton = el.querySelector('#new-tag');
    if (newButton) newButton.addEventListener('click', function () { openForm(null); });
    Array.prototype.forEach.call(el.querySelectorAll('tr[data-tag-id]'), function (row) {
      var tag = findTag(row.getAttribute('data-tag-id'));
      if (!tag) return;
      row.querySelector('[data-action=edit]').addEventListener('click', function () { openForm(tag); });
      row.querySelector('[data-action=delete]').addEventListener('click', function () { doDelete(tag); });
      row.querySelector('[data-action=merge]').addEventListener('click', function () { openMerge(tag); });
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

  function findTag(id) {
    for (var i = 0; i < state.tags.length; i++) if (state.tags[i].id === id) return state.tags[i];
    return null;
  }

  function showModal(template, view, wire) {
    var container = el.querySelector('#tags-modals');
    container.innerHTML = template(view);
    var modalEl = container.firstElementChild;
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () { container.innerHTML = ''; });
    if (wire) wire(modalEl, modal);
    modalFocus.show(modal, modalEl);
  }

  function normalizeName(raw) {
    if (typeof raw !== 'string') throw tagError('NAME_REQUIRED', 'name is required', 422);
    var name = raw.trim();
    if (name.length === 0) throw tagError('NAME_REQUIRED', 'name is required', 422);
    if (name.length > MAX_NAME_LENGTH) {
      throw tagError('NAME_TOO_LONG', 'name must be at most ' + MAX_NAME_LENGTH + ' characters', 422);
    }
    return name;
  }

  function normalizeColor(raw) {
    if (raw === undefined || raw === null || raw === '') return DEFAULT_COLOR;
    if (typeof raw !== 'string' || !COLOR_RE.test(raw)) {
      throw tagError('INVALID_COLOR', 'color must be a #RRGGBB hex value', 422);
    }
    return raw;
  }

  function ensureNameFree(name, excludeId) {
    var lower = name.toLowerCase();
    var clash = store.getAll('tag').some(function (tag) {
      return tag.id !== excludeId && String(tag.name).toLowerCase() === lower;
    });
    if (clash) {
      throw tagError('DUPLICATE_TAG_NAME', 'A tag named "' + name + '" already exists', 409);
    }
  }

  function openForm(tag) {
    showModal(
      formTpl,
      {
        title: tag ? 'Edit tag' : 'New tag',
        name: tag ? tag.name : '',
        color: tag ? tag.color : DEFAULT_COLOR,
      },
      function (modalEl, modal) {
        var alertBox = modalEl.querySelector('#tag-form-alert');
        var nameInput = modalEl.querySelector('#tag-name');
        var colorInput = modalEl.querySelector('#tag-color');
        var saveButton = modalEl.querySelector('#tag-save');
        var form = modalEl.querySelector('#tag-form');
        var saving = false;

        function setBusy(busy) {
          if (!saveButton) return;
          if (busy) {
            saveButton.disabled = true;
            saveButton.innerHTML =
              '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Save';
          } else {
            saveButton.disabled = false;
            saveButton.textContent = 'Save';
          }
        }

        function showFormError(message) {
          if (!alertBox) return;
          alertBox.innerHTML =
            '<div class="alert alert-danger py-2">' +
            escapeHtml(message || 'Could not save tag') +
            '</div>';
        }

        function save() {
          if (saving) return;
          if (alertBox) alertBox.innerHTML = '';
          var name;
          var color;
          try {
            name = normalizeName(nameInput ? nameInput.value : '');
            color = normalizeColor(colorInput ? colorInput.value : '');
            ensureNameFree(name, tag ? tag.id : null);
          } catch (err) {
            showFormError(err && err.message ? err.message : 'Invalid tag');
            return;
          }
          var now = new Date().toISOString();
          var payload = tag
            ? { id: tag.id, name: name, color: color, createdAt: tag.createdAt }
            : { id: crypto.generateRecordId(), name: name, color: color, createdAt: now };
          var beforeSnapshot = tag ? snapshot('tag', store.get(tag.id)) : null;
          saving = true;
          setBusy(true);
          var result;
          try {
            result = store.save('tag', payload);
          } catch (err) {
            saving = false;
            setBusy(false);
            showFormError(err && err.message ? err.message : 'Could not save tag');
            return;
          }
          result
            .then(function () {
              modal.hide();
              if (tag) {
                if (beforeSnapshot) {
                  undo.offer({
                    message: 'Tag updated',
                    run: function () {
                      return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
                    },
                    refresh: refresh,
                  });
                } else {
                  toast.show('Tag updated');
                }
              } else {
                undo.offer({
                  message: 'Tag created',
                  run: function () {
                    return store.applyBatch({ puts: [], deletes: [payload.id] });
                  },
                  refresh: refresh,
                });
              }
              refresh();
            })
            .catch(function (err) {
              saving = false;
              setBusy(false);
              showFormError(err && err.message ? err.message : 'Could not save tag');
            });
        }

        if (saveButton) {
          saveButton.addEventListener('click', function (event) {
            if (event) event.preventDefault();
            save();
          });
        }
        if (nameInput) {
          nameInput.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') {
              event.preventDefault();
              save();
            }
          });
        }
        if (form) {
          form.addEventListener('submit', function (event) {
            event.preventDefault();
            save();
          });
        }
      }
    );
  }

  function deleteTag(tag, force) {
    var rules = store.getAll('tag_rule').filter(function (rule) { return rule.tagId === tag.id; });
    if (rules.length > 0 && !force) {
      return Promise.reject(
        tagError('TAG_IN_USE', 'Tag ' + tag.id + ' is referenced by ' + rules.length + ' rule(s)', 409, {
          ruleIds: rules.map(function (rule) { return rule.id; }),
        })
      );
    }
    var snapshots = [];
    var tagSnapshot = snapshot('tag', store.get(tag.id));
    if (tagSnapshot) snapshots.push(tagSnapshot);
    rules.forEach(function (rule) {
      var ruleSnapshot = snapshot('tag_rule', store.get(rule.id) || rule);
      if (ruleSnapshot) snapshots.push(ruleSnapshot);
    });
    var puts = [];
    store.getAll('transaction').forEach(function (tx) {
      var had = (tx.tags || []).some(function (assignment) {
        return (assignment.tagId !== undefined ? assignment.tagId : assignment.id) === tag.id;
      });
      if (!had) return;
      var txSnapshot = snapshot('transaction', tx);
      if (txSnapshot) snapshots.push(txSnapshot);
      var next = Object.assign({}, tx, {
        tags: (tx.tags || []).filter(function (assignment) {
          return (assignment.tagId !== undefined ? assignment.tagId : assignment.id) !== tag.id;
        }),
      });
      puts.push({ kind: 'transaction', id: tx.id, payload: next });
    });
    var deletes = rules.map(function (rule) { return rule.id; });
    deletes.push(tag.id);
    return store.applyBatch({ puts: puts, deletes: deletes }).then(function () {
      undo.offer({
        message: 'Tag deleted',
        run: function () {
          return store.applyBatch({ puts: snapshots, deletes: [] });
        },
        refresh: refresh,
      });
      refresh();
    });
  }

  function doDelete(tag) {
    var ruleIds = store
      .getAll('tag_rule')
      .filter(function (rule) { return rule.tagId === tag.id; })
      .map(function (rule) { return rule.id; });
    showModal(deleteTpl, { name: tag.name, ruleIds: ruleIds }, function (modalEl, modal) {
      var busy = false;
      var errorBox = modalEl.querySelector('#tag-delete-alert');
      var confirm = modalEl.querySelector('#tag-delete-confirm');
      var cancel = modalEl.querySelector('.modal-footer .btn-secondary');
      var closeBtn = modalEl.querySelector('.btn-close');
      function close() {
        if (!busy) modal.hide();
      }
      function onKeydown(event) {
        if (event && event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }
      modalEl.addEventListener('hidden.bs.modal', function () {
        if (typeof document !== 'undefined' && document.removeEventListener) {
          document.removeEventListener('keydown', onKeydown);
        }
      });
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('keydown', onKeydown);
      }
      if (cancel) cancel.addEventListener('click', close);
      if (closeBtn) closeBtn.addEventListener('click', close);
      if (!confirm) return;
      confirm.addEventListener('click', function () {
        if (busy) return;
        busy = true;
        if (errorBox) errorBox.innerHTML = '';
        confirm.disabled = true;
        confirm.innerHTML =
          '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Delete';
        deleteTag(tag, ruleIds.length > 0)
          .then(function () {
            busy = false;
            modal.hide();
          })
          .catch(function (err) {
            busy = false;
            confirm.disabled = false;
            confirm.textContent = ruleIds.length > 0 ? 'Delete and its rules' : 'Delete';
            if (errorBox) {
              errorBox.innerHTML =
                '<div class="alert alert-danger py-2">' +
                escapeHtml(err && err.message ? err.message : 'Could not delete tag') +
                '</div>';
            }
          });
      });
    });
  }

  function openMerge(source) {
    var targets = state.tags.filter(function (tag) { return tag.id !== source.id; });
    showModal(mergeTpl, { source: source, targets: targets }, function (modalEl, modal) {
      var select = modalEl.querySelector('#merge-target');
      var preview = modalEl.querySelector('#merge-preview');
      var confirm = modalEl.querySelector('#merge-confirm');
      var currentTarget = null;
      select.addEventListener('change', function () {
        currentTarget = select.value ? select.value : null;
        confirm.disabled = true;
        preview.innerHTML = '';
        if (!currentTarget) return;
        preview.innerHTML = '<div class="text-muted"><span class="spinner-border spinner-border-sm"></span></div>';
        try {
          var result = tagRules.mergeTagState({
            transactions: store.getAll('transaction'),
            tags: store.getAll('tag'),
            rules: store.getAll('tag_rule'),
            sourceId: source.id,
            targetId: currentTarget,
            dryRun: true,
            limit: 50,
            now: new Date().toISOString(),
          });
          preview.innerHTML = mergePreview(result);
          confirm.disabled = false;
        } catch (err) {
          preview.innerHTML =
            '<div class="alert alert-danger py-2">' + escapeHtml(err.message) + '</div>';
        }
      });
      confirm.addEventListener('click', function () {
        if (!currentTarget) return;
        try {
          var now = new Date().toISOString();
          var beforeTransactions = store.getAll('transaction');
          var beforeTags = store.getAll('tag');
          var beforeRules = store.getAll('tag_rule');
          var result = tagRules.mergeTagState({
            transactions: beforeTransactions,
            tags: beforeTags,
            rules: beforeRules,
            sourceId: source.id,
            targetId: currentTarget,
            dryRun: false,
            limit: 50,
            now: now,
          });
          var changedTx = new Set(result.changedTransactionIds);
          var changedRules = new Set(result.changedRuleIds);
          var puts = result.transactions
            .filter(function (tx) { return changedTx.has(tx.id); })
            .map(function (tx) { return { kind: 'transaction', id: tx.id, payload: tx }; });
          result.rules
            .filter(function (rule) { return changedRules.has(rule.id); })
            .forEach(function (rule) {
              puts.push({ kind: 'tag_rule', id: rule.id, payload: rule });
            });
          var deletes = result.deletedRuleIds.slice();
          deletes.push(result.deletedTagId);
          var snapshots = [];
          var seenSnapshots = {};
          function addSnapshot(kind, view) {
            if (!view) return;
            var key = kind + ':' + String(view.id);
            if (seenSnapshots[key]) return;
            var item = snapshot(kind, view);
            if (!item) return;
            seenSnapshots[key] = true;
            snapshots.push(item);
          }
          var txById = {};
          beforeTransactions.forEach(function (tx) { txById[String(tx.id)] = tx; });
          var tagById = {};
          beforeTags.forEach(function (tag) { tagById[String(tag.id)] = tag; });
          var ruleById = {};
          beforeRules.forEach(function (rule) { ruleById[String(rule.id)] = rule; });
          addSnapshot('tag', tagById[String(source.id)]);
          result.changedTransactionIds.forEach(function (id) {
            addSnapshot('transaction', txById[String(id)]);
          });
          result.changedRuleIds.forEach(function (id) {
            addSnapshot('tag_rule', ruleById[String(id)]);
          });
          result.deletedRuleIds.forEach(function (id) {
            addSnapshot('tag_rule', ruleById[String(id)]);
          });
          var mergeMessage =
            'Merged — ' + result.assignmentsMoved + ' assignment(s) moved, ' + result.rulesMoved + ' rule(s) moved.';
          store
            .applyBatch({ puts: puts, deletes: deletes })
            .then(function () {
              modal.hide();
              undo.offer({
                message: mergeMessage,
                run: function () {
                  return store.applyBatch({ puts: snapshots, deletes: [] });
                },
                refresh: refresh,
              });
              refresh();
            })
            .catch(function (err) {
              preview.innerHTML =
                '<div class="alert alert-danger py-2">' + escapeHtml(err.message) + '</div>';
            });
        } catch (err) {
          preview.innerHTML =
            '<div class="alert alert-danger py-2">' + escapeHtml(err.message) + '</div>';
        }
      });
    });
  }

  function mergePreview(data) {
    function stat(value, label) {
      return (
        '<div class="col"><div class="border rounded p-2 text-center"><div class="h5 mb-0">' +
        value +
        '</div><div class="small text-muted">' +
        label +
        '</div></div></div>'
      );
    }
    return (
      '<div class="row g-2">' +
      stat(data.assignmentsMoved, 'Moved') +
      stat(data.assignmentsCollapsed, 'Collapsed') +
      stat(data.rulesMoved, 'Rules moved') +
      stat(data.rulesDropped, 'Rules dropped') +
      '</div>'
    );
  }

  return { mount: mount, unmount: unmount };
});
