/**
 * Tags view: list, create/edit/delete (with in-use confirmation) and merge.
 */
define([
  '../api',
  '../util/toast',
  '../util/pagination',
  'bootstrap',
  'hbs!templates/tags-list',
  'hbs!templates/tag-form',
  'hbs!templates/tag-delete-modal',
  'hbs!templates/tag-merge-modal',
  'hbs!templates/partials/pagination',
], function (api, toast, pagination, bootstrap, listTpl, formTpl, deleteTpl, mergeTpl) {
  'use strict';

  /** @type {HTMLElement|null} */
  var el = null;
  var state = { tags: [], error: null, page: { limit: pagination.PAGE_SIZE, offset: 0 } };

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
    refresh();
  }

  function unmount() {
    el = null;
  }

  function refresh() {
    el.innerHTML = '<div class="text-center py-4"><span class="spinner-border" role="status"></span></div>';
    api.tags
      .list({ withCounts: true })
      .then(function (data) {
        state.tags = data.items;
        state.page.offset = pagination.clampOffset(
          state.tags.length,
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
      var tag = findTag(Number(row.getAttribute('data-tag-id')));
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
    modal.show();
  }

  function openForm(tag) {
    showModal(
      formTpl,
      {
        title: tag ? 'Edit tag' : 'New tag',
        name: tag ? tag.name : '',
        color: tag ? tag.color : '#6c757d',
      },
      function (modalEl, modal) {
        modalEl.querySelector('#tag-save').addEventListener('click', function () {
          var name = modalEl.querySelector('#tag-name').value;
          var color = modalEl.querySelector('#tag-color').value;
          var promise = tag
            ? api.tags.update({ id: tag.id, name: name, color: color })
            : api.tags.create({ name: name, color: color });
          promise
            .then(function () {
              modal.hide();
              refresh();
            })
            .catch(function (err) {
              modalEl.querySelector('#tag-form-alert').innerHTML =
                '<div class="alert alert-danger py-2">' + escapeHtml(err.message) + '</div>';
            });
        });
      }
    );
  }

  function doDelete(tag) {
    api.tags
      .delete({ id: tag.id })
      .then(function () {
        refresh();
      })
      .catch(function (err) {
        if (err.code !== 'TAG_IN_USE') {
          showError(err);
          return;
        }
        showModal(deleteTpl, { name: tag.name, ruleIds: (err.details && err.details.ruleIds) || [] }, function (modalEl, modal) {
          modalEl.querySelector('#tag-delete-confirm').addEventListener('click', function () {
            api.tags
              .delete({ id: tag.id, force: true })
              .then(function () {
                modal.hide();
                refresh();
              })
              .catch(function (e) {
                modalEl.querySelector('#tag-delete-alert').innerHTML =
                  '<div class="alert alert-danger py-2">' + escapeHtml(e.message) + '</div>';
              });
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
        currentTarget = select.value ? Number(select.value) : null;
        confirm.disabled = true;
        preview.innerHTML = '';
        if (!currentTarget) return;
        preview.innerHTML = '<div class="text-muted"><span class="spinner-border spinner-border-sm"></span></div>';
        api.tags
          .merge({ id: source.id, targetId: currentTarget, dryRun: true })
          .then(function (data) {
            preview.innerHTML = mergePreview(data);
            confirm.disabled = false;
          })
          .catch(function (err) {
            preview.innerHTML = '<div class="alert alert-danger py-2">' + escapeHtml(err.message) + '</div>';
          });
      });

      confirm.addEventListener('click', function () {
        if (!currentTarget) return;
        api.tags
          .merge({ id: source.id, targetId: currentTarget, dryRun: false })
          .then(function (data) {
            modal.hide();
            toast.show(
              'Merged — ' + data.assignmentsMoved + ' assignment(s) moved, ' + data.rulesMoved + ' rule(s) moved.'
            );
            refresh();
          })
          .catch(function (err) {
            preview.innerHTML = '<div class="alert alert-danger py-2">' + escapeHtml(err.message) + '</div>';
          });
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
