/**
 * Rule form modal with a debounced local read-only match preview.
 */
define([
  '../util/debounce',
  '../util/undo',
  './encrypted-store',
  './rule-actions',
  './modal-focus',
  'bootstrap',
  'hbs!templates/rule-form',
  'hbs!templates/rule-simulate-panel',
], function (debounce, undo, store, ruleActions, modalFocus, bootstrap, formTpl, simulateTpl) {
  'use strict';

  /**
   * @param {object|null} view
   * @returns {{kind: string, id: string, payload: object}|null}
   */
  function snapshot(view) {
    if (!view) return null;
    return { kind: 'tag_rule', id: view.id, payload: JSON.parse(JSON.stringify(view)) };
  }

  var MATCHES = ['contains', 'starts_with', 'ends_with', 'equals', 'regex'];

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /**
   * @param {{container: HTMLElement, tags: Array<object>, rule?: object|null, onSaved?: Function}} opts
   */
  function open(opts) {
    var container = opts.container;
    var rule = opts.rule || null;
    var isEdit = !!rule;
    var view = {
      title: isEdit ? 'Edit rule' : 'New rule',
      tags: (opts.tags || []).map(function (tag) {
        return { id: tag.id, name: tag.name, selected: isEdit && rule.tag && rule.tag.id === tag.id };
      }),
      matches: MATCHES.map(function (match) {
        return { value: match, label: match, selected: (isEdit ? rule.match : 'contains') === match };
      }),
      pattern: isEdit ? rule.pattern : '',
      flags: isEdit && rule.flags != null ? rule.flags : 'i',
      caseSensitive: isEdit ? rule.caseSensitive : false,
      enabled: isEdit ? rule.enabled : true,
    };
    container.innerHTML = formTpl(view);
    var modalEl = container.firstElementChild;
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      container.innerHTML = '';
    });

    var simulateBox = modalEl.querySelector('#rule-simulate');
    var matchSelect = modalEl.querySelector('#rule-match');
    var flagsGroup = modalEl.querySelector('#rule-flags-group');
    var caseGroup = modalEl.querySelector('#rule-case-group');

    function toggleGroups() {
      var isRegex = matchSelect.value === 'regex';
      flagsGroup.style.display = isRegex ? '' : 'none';
      caseGroup.style.display = isRegex ? 'none' : '';
    }

    function readForm() {
      var tagValue = modalEl.querySelector('#rule-tag').value;
      return {
        tagId: tagValue ? tagValue : null,
        match: matchSelect.value,
        pattern: modalEl.querySelector('#rule-pattern').value,
        flags: matchSelect.value === 'regex' ? modalEl.querySelector('#rule-flags').value : null,
        caseSensitive: modalEl.querySelector('#rule-case').checked,
        enabled: modalEl.querySelector('#rule-enabled').checked,
      };
    }

    function runSimulate() {
      var payload = readForm();
      simulateBox.innerHTML = simulateTpl({ busy: true });
      ruleActions
        .previewRule(payload, isEdit ? rule.id : null)
        .then(function (preview) {
          simulateBox.innerHTML = simulateTpl({
            preview: {
              enabled: preview.enabled,
              matchCount: preview.matchCount,
              unit: preview.matchCount === 1 ? 'transaction' : 'transactions',
            },
          });
        })
        .catch(function (err) {
          simulateBox.innerHTML = simulateTpl({ error: { message: err.message } });
        });
    }
    var scheduleSimulate = debounce(runSimulate, 300);

    matchSelect.addEventListener('change', function () {
      toggleGroups();
      scheduleSimulate();
    });
    toggleGroups();
    ['#rule-pattern', '#rule-flags', '#rule-tag'].forEach(function (selector) {
      var node = modalEl.querySelector(selector);
      if (!node) return;
      node.addEventListener('input', scheduleSimulate);
      node.addEventListener('change', scheduleSimulate);
    });
    modalEl.querySelector('#rule-case').addEventListener('change', scheduleSimulate);
    modalEl.querySelector('#rule-enabled').addEventListener('change', scheduleSimulate);

    modalEl.querySelector('#rule-save').addEventListener('click', function () {
      var payload = readForm();
      var alert = modalEl.querySelector('#rule-form-alert');
      alert.innerHTML = '';
      var beforeSnapshot = isEdit ? snapshot(store.get(rule.id)) : null;
      var promise = isEdit
        ? ruleActions.updateRule(rule.id, payload)
        : ruleActions.createRule(payload);
      promise
        .then(function (result) {
          modal.hide();
          var refresh = function () {
            if (typeof opts.onSaved === 'function') opts.onSaved();
          };
          if (isEdit) {
            if (beforeSnapshot) {
              undo.offer({
                message: 'Rule saved',
                run: function () {
                  return store.applyBatch({ puts: [beforeSnapshot], deletes: [] });
                },
                refresh: refresh,
              });
            }
          } else if (result && result.rule && result.rule.id) {
            var createdId = result.rule.id;
            undo.offer({
              message: 'Rule saved',
              run: function () {
                return store.applyBatch({ puts: [], deletes: [createdId] });
              },
              refresh: refresh,
            });
          }
          if (opts.onSaved) opts.onSaved(result);
        })
        .catch(function (err) {
          alert.innerHTML =
            '<div class="alert alert-danger py-2">' +
            escapeHtml(err.message) +
            ' <span class="text-muted small">(' +
            escapeHtml(err.code) +
            ')</span></div>';
        });
    });
    modalFocus.show(modal, modalEl);
    runSimulate();
  }

  return { open: open };
});
