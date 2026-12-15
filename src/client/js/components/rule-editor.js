/**
 * Rule form modal with a debounced `simulate` preview.
 */
define([
  '../api',
  '../util/debounce',
  'bootstrap',
  'hbs!templates/rule-form',
  'hbs!templates/rule-simulate-panel',
  'hbs!templates/partials/diff-summary',
], function (api, debounce, bootstrap, formTpl, simulateTpl) {
  'use strict';

  var MATCHES = ['contains', 'starts_with', 'ends_with', 'equals', 'regex'];

  /** @param {unknown} value @returns {string} */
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
        return { id: tag.id, name: tag.name, selected: isEdit && rule.tag.id === tag.id };
      }),
      matches: MATCHES.map(function (match) {
        return { value: match, label: match, selected: (isEdit ? rule.match : 'contains') === match };
      }),
      pattern: isEdit ? rule.pattern : '',
      flags: isEdit && rule.flags != null ? rule.flags : 'i',
      caseSensitive: isEdit ? rule.caseSensitive : false,
      priority: isEdit ? rule.priority : '',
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
      var priorityRaw = modalEl.querySelector('#rule-priority').value;
      var tagValue = modalEl.querySelector('#rule-tag').value;
      return {
        tagId: tagValue ? Number(tagValue) : null,
        match: matchSelect.value,
        pattern: modalEl.querySelector('#rule-pattern').value,
        flags: matchSelect.value === 'regex' ? modalEl.querySelector('#rule-flags').value : null,
        caseSensitive: modalEl.querySelector('#rule-case').checked,
        priority: priorityRaw === '' ? undefined : Number(priorityRaw),
        enabled: modalEl.querySelector('#rule-enabled').checked,
      };
    }

    function runSimulate() {
      var payload = readForm();
      var change = isEdit
        ? { op: 'update', rule: Object.assign({ id: rule.id }, payload) }
        : { op: 'create', rule: payload };
      simulateBox.innerHTML = simulateTpl({ busy: true });
      api.tagRules
        .simulate({ change: change, limit: 5 })
        .then(function (summary) {
          simulateBox.innerHTML = simulateTpl({ summary: summary });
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

    ['#rule-pattern', '#rule-flags', '#rule-priority', '#rule-tag'].forEach(function (selector) {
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
      var promise = isEdit
        ? api.tagRules.update(Object.assign({ id: rule.id }, payload))
        : api.tagRules.create(payload);
      promise
        .then(function (result) {
          modal.hide();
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

    modal.show();
    runSimulate();
  }

  return { open: open };
});
