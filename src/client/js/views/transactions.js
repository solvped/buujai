/**
 * Transactions list backed by the decrypted local store: searchable/filterable
 * paginated list, manual transaction add, tag editing, edit, single delete and
 * bulk actions.
 */
define([
  '../util/format',
  '../util/calendar',
  '../util/pagination',
  '../util/transactions',
  '../util/transaction-filters',
  '../util/undo',
  '../components/encrypted-store',
  '../components/account-settings',
  '../components/transaction-actions',
  '../components/bulk-tags-modal',
  '../components/data-transfer',
  '../components/date-picker',
  '../components/row-actions',
  '../components/modal-focus',
  'bootstrap',
  'hbs!templates/transactions-list',
  'hbs!templates/partials/date-field',
  'hbs!templates/partials/transactions-table-card',
  'hbs!templates/transaction-delete-modal',
  'hbs!templates/partials/tag-chip',
  'hbs!templates/partials/pagination',
], function (
  format,
  calendar,
  pagination,
  transactionsUtil,
  transactionFilters,
  undo,
  store,
  accountSettings,
  transactionActions,
  bulkTagsModal,
  dataTransfer,
  datePicker,
  rowActions,
  modalFocus,
  bootstrap,
  listTpl,
  dateFieldTpl,
  tableCardTpl,
  deleteTpl
) {
  'use strict';

  var MONTH_LABELS = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  var RANGE_ERROR = 'From date must be on or before To date';
  var DATE_ERROR = 'Enter a valid date (YYYY-MM-DD)';

  /**
   * @param {object|null} view
   * @returns {{kind: string, id: string, payload: object}|null}
   */
  function snapshot(view) {
    if (!view) return null;
    return { kind: 'transaction', id: view.id, payload: JSON.parse(JSON.stringify(view)) };
  }

  /** @type {HTMLElement|null} */
  var el = null;
  var docKeydownBound = false;
  /** @type {Array<{open: Function, close: Function, destroy: Function, sync?: Function}>} */
  var datePickers = [];
  var INTERACTIVE_SELECTOR =
    'button, a, input, label, select, textarea, .app-row-menu, [data-bs-toggle]';
  var state = {
    transactions: [],
    tags: [],
    years: [],
    total: 0,
    page: { limit: pagination.PAGE_SIZE, offset: 0 },
    filters: {
      year: null,
      month: null,
      from: null,
      to: null,
      tagIds: [],
      untagged: false,
      q: '',
    },
    rangeInvalid: false,
    filterError: '',
    invalidFrom: false,
    invalidTo: false,
    error: null,
    selected: new Set(),
    selectionAnchorId: null,
    pendingDelete: null,
    busy: false,
    appliedHash: '#/transactions',
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function isRangeInvalid(filters) {
    return Boolean(
      filters &&
        typeof filters.from === 'string' &&
        filters.from !== '' &&
        typeof filters.to === 'string' &&
        filters.to !== '' &&
        filters.from > filters.to
    );
  }

  function currentYear() {
    var year = Number(String(calendar.todayIso()).slice(0, 4));
    return Number.isInteger(year) && year >= 1000 && year <= 9999
      ? year
      : new Date().getFullYear();
  }

  function parseFilters(hash) {
    return transactionFilters.parse(hash, { defaultYear: currentYear() });
  }

  function defaultFilters() {
    return parseFilters('#/transactions');
  }

  function canonicalHash(filters) {
    return '#/transactions' + transactionFilters.serialize(filters, { defaultYear: currentYear() });
  }

  function replaceHash(target) {
    if (window.location.hash === target) return;
    if (window.history && typeof window.history.replaceState === 'function') {
      try {
        window.history.replaceState(null, '', target);
        return;
      } catch (err) {
        /* fall through */
      }
    }
    window.location.hash = target;
  }

  function pushHash(target) {
    if (window.location.hash === target) return;
    if (window.history && typeof window.history.pushState === 'function') {
      try {
        window.history.pushState(null, '', target);
        return;
      } catch (err) {
        /* fall through */
      }
    }
    window.location.hash = target;
  }

  function refreshTags() {
    var tags = store.getAll('tag').slice();
    tags.sort(function (a, b) {
      var an = String(a.name).toLowerCase();
      var bn = String(b.name).toLowerCase();
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
    state.tags = tags;
  }

  function computeYears(transactions) {
    var seen = {};
    (transactions || []).forEach(function (tx) {
      var year = Number(String(tx.occurredOn || '').slice(0, 4));
      if (Number.isInteger(year) && year >= 1000 && year <= 9999) seen[year] = true;
    });
    if (state.filters.year !== null) seen[state.filters.year] = true;
    return Object.keys(seen)
      .map(Number)
      .sort(function (a, b) {
        return b - a;
      });
  }

  function frameModel() {
    var filters = state.filters;
    return {
      query: {
        q: filters.q,
        filterYear: filters.year === null ? '' : String(filters.year),
        filterMonth: filters.month === null ? '' : String(filters.month),
        filterFrom: filters.from || '',
        filterTo: filters.to || '',
        tagCount: filters.tagIds.length,
        untagged: Boolean(filters.untagged),
      },
      years: state.years.map(function (year) {
        return { year: year, selected: filters.year === year };
      }),
      months: MONTH_LABELS.map(function (label, index) {
        return {
          month: index + 1,
          label: label,
          selected: filters.month === index + 1,
        };
      }),
      tags: state.tags.map(function (tag) {
        return {
          id: tag.id,
          name: tag.name,
          color: tag.color,
          checked: filters.tagIds.indexOf(String(tag.id)) !== -1,
        };
      }),
      total: state.total,
    };
  }

  function setSelectValue(select, value) {
    if (!select) return;
    var wanted = String(value);
    select.value = wanted;
    Array.prototype.forEach.call(select.querySelectorAll('option'), function (option) {
      var selected = option.getAttribute('value') === wanted;
      option.selected = selected;
      if (selected) {
        if (!option.hasAttribute('selected')) option.setAttribute('selected', 'selected');
      } else if (option.hasAttribute('selected')) {
        option.removeAttribute('selected');
      }
    });
  }

  function syncYearOptions(select) {
    if (!select) return;
    var desired = ['all'].concat(
      state.years.map(function (year) {
        return String(year);
      })
    );
    var current = Array.prototype.map.call(select.querySelectorAll('option'), function (option) {
      return option.getAttribute('value');
    });
    if (current.join('|') !== desired.join('|')) {
      var html = '<option value="all">All years</option>';
      state.years.forEach(function (year) {
        html += '<option value="' + escapeHtml(String(year)) + '">' + escapeHtml(String(year)) + '</option>';
      });
      select.innerHTML = html;
    }
  }

  function syncFilterControls() {
    if (!el) return;
    var filters = state.filters;
    var search = el.querySelector('#transactions-search');
    if (search && search.value !== filters.q) search.value = filters.q;

    var yearSelect = el.querySelector('#transactions-filter-year');
    if (yearSelect) {
      syncYearOptions(yearSelect);
      setSelectValue(yearSelect, filters.year === null ? 'all' : String(filters.year));
    }

    var monthSelect = el.querySelector('#transactions-filter-month');
    if (monthSelect) {
      setSelectValue(monthSelect, filters.month === null ? 'all' : String(filters.month));
      monthSelect.disabled = filters.year === null;
    }

    var fromInput = el.querySelector('#transactions-filter-from');
    if (fromInput) {
      var fromValue = filters.from || '';
      if (fromInput.value !== fromValue) fromInput.value = fromValue;
    }
    var toInput = el.querySelector('#transactions-filter-to');
    if (toInput) {
      var toValue = filters.to || '';
      if (toInput.value !== toValue) toInput.value = toValue;
    }

    Array.prototype.forEach.call(
      el.querySelectorAll('#transactions-filter-tags-menu input[data-tag-id]'),
      function (box) {
        var id = box.getAttribute('data-tag-id');
        var checked = filters.tagIds.indexOf(String(id)) !== -1;
        if (box.checked !== checked) box.checked = checked;
      }
    );
    var untagged = el.querySelector('#transactions-filter-untagged');
    if (untagged) {
      var wantUntagged = Boolean(filters.untagged);
      if (untagged.checked !== wantUntagged) untagged.checked = wantUntagged;
    }

    var tagsButton = el.querySelector('#transactions-filter-tags-toggle');
    if (tagsButton) {
      var label = 'Tags' + (filters.tagIds.length ? ' (' + filters.tagIds.length + ')' : '');
      if (tagsButton.textContent.trim() !== label) tagsButton.textContent = label;
    }

    var countPill = el.querySelector('#transactions-count-pill');
    if (countPill) {
      var countText = state.total + ' transaction(s)';
      if (countPill.textContent.trim() !== countText) countPill.textContent = countText;
    }
    datePickers.forEach(function (picker) {
      if (picker && typeof picker.sync === 'function') picker.sync();
    });
    updateFilterErrorUi();
  }

  function syncInvalid(input, invalid) {
    if (!input) return;
    if (input.classList) input.classList.toggle('is-invalid', Boolean(invalid));
    if (invalid) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function updateFilterErrorUi() {
    if (!el) return;
    var errorEl = el.querySelector('#transactions-filter-error');
    if (errorEl) {
      var text = state.filterError || '';
      if (errorEl.textContent !== text) errorEl.textContent = text;
    }
    syncInvalid(el.querySelector('#transactions-filter-from'), state.invalidFrom);
    syncInvalid(el.querySelector('#transactions-filter-to'), state.invalidTo);
  }

  function setFilterError(message, invalidFrom, invalidTo) {
    state.filterError = message || '';
    state.invalidFrom = Boolean(invalidFrom);
    state.invalidTo = Boolean(invalidTo);
    updateFilterErrorUi();
  }

  function clearFilterError() {
    state.filterError = '';
    state.invalidFrom = false;
    state.invalidTo = false;
    updateFilterErrorUi();
  }

  function refreshRangeErrorState() {
    if (isRangeInvalid(state.filters)) {
      state.rangeInvalid = true;
      setFilterError(RANGE_ERROR, true, true);
    } else {
      state.rangeInvalid = false;
      clearFilterError();
    }
  }

  function clearSelectionAndPage() {
    state.page.offset = 0;
    state.selected = new Set();
    state.selectionAnchorId = null;
  }

  function destroyDatePickers() {
    datePickers.forEach(function (picker) {
      if (picker && typeof picker.destroy === 'function') picker.destroy();
    });
    datePickers = [];
  }

  function attachDatePickers() {
    destroyDatePickers();
    if (!el) return;
    var fromInput = el.querySelector('#transactions-filter-from');
    var toInput = el.querySelector('#transactions-filter-to');
    var fromField = fromInput && fromInput.closest ? fromInput.closest('.app-date-field') : null;
    var toField = toInput && toInput.closest ? toInput.closest('.app-date-field') : null;
    if (fromField) {
      var fromPicker = datePicker.attach(fromField, 'transactions-filter-from');
      if (fromPicker) datePickers.push(fromPicker);
    }
    if (toField) {
      var toPicker = datePicker.attach(toField, 'transactions-filter-to');
      if (toPicker) datePickers.push(toPicker);
    }
  }

  function mount(container) {
    el = container;
    state.error = null;
    state.selected = new Set();
    state.selectionAnchorId = null;
    state.pendingDelete = null;
    state.busy = false;
    state.total = 0;
    state.page = { limit: pagination.PAGE_SIZE, offset: 0 };
    state.rangeInvalid = false;
    state.filterError = '';
    state.invalidFrom = false;
    state.invalidTo = false;
    state.filters = parseFilters(window.location.hash || '#/transactions');
    state.appliedHash = canonicalHash(state.filters);
    refreshTags();
    state.years = computeYears(store.getAll('transaction'));
    if (isRangeInvalid(state.filters)) {
      state.rangeInvalid = true;
      state.filterError = RANGE_ERROR;
      state.invalidFrom = true;
      state.invalidTo = true;
    }
    el.innerHTML = listTpl(frameModel());
    attachDatePickers();
    bindToolEvents();
    if (!docKeydownBound && typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('keydown', onDocumentKeydown);
      docKeydownBound = true;
    }
    void load();
  }

  function unmount() {
    if (docKeydownBound && typeof document !== 'undefined' && document.removeEventListener) {
      document.removeEventListener('keydown', onDocumentKeydown);
      docKeydownBound = false;
    }
    destroyDatePickers();
    el = null;
  }

  function update(hash) {
    if (!el) return;
    var parsed = parseFilters(hash || window.location.hash || '#/transactions');
    var target = canonicalHash(parsed);
    if (target === state.appliedHash) return;
    state.filters = parsed;
    state.page.offset = 0;
    state.selected = new Set();
    state.selectionAnchorId = null;
    state.appliedHash = target;
    refreshRangeErrorState();
    syncFilterControls();
    void load();
  }

  function listParams() {
    var filters = state.rangeInvalid
      ? Object.assign({}, state.filters, { from: null, to: null })
      : state.filters;
    var params = transactionFilters.toListParams(filters);
    params.limit = state.page.limit;
    params.offset = state.page.offset;
    return params;
  }

  function load() {
    if (!el) return Promise.resolve();
    try {
      refreshTags();
      var allTransactions = store.getAll('transaction');
      state.years = computeYears(allTransactions);
      var result = transactionsUtil.list(allTransactions, state.tags, listParams());
      state.total = result.total;
      if (result.items.length === 0 && state.total > 0 && state.page.offset >= state.total) {
        state.page.offset = pagination.clampOffset(state.total, state.page.limit, state.page.offset);
        return load();
      }
      var currency = accountSettings.get().currency;
      state.transactions = result.items.map(function (tx) {
        return Object.assign({}, tx, {
          comment: tx.comment || '',
          amountDisplay: format.formatMinor(tx.amountMinor, currency),
          income: tx.amountMinor > 0,
          expense: tx.amountMinor < 0,
        });
      });
      pruneSelection();
      renderList();
    } catch (err) {
      showError(err);
    }
    return Promise.resolve();
  }

  function gotoPage(offset) {
    state.page.offset = Math.max(0, offset);
    state.selected = new Set();
    state.selectionAnchorId = null;
    void load();
  }

  function pruneSelection() {
    var visible = new Set(
      state.transactions.map(function (tx) {
        return tx.id;
      })
    );
    var next = new Set();
    state.selected.forEach(function (id) {
      if (visible.has(id)) next.add(id);
    });
    state.selected = next;
    if (
      state.selectionAnchorId !== null &&
      state.selectionAnchorId !== undefined &&
      !visible.has(state.selectionAnchorId)
    ) {
      state.selectionAnchorId = null;
    }
  }

  function showError(err) {
    if (!el) return;
    var host = el.querySelector('#transactions-list-host');
    var html =
      '<div class="alert alert-danger">' +
      escapeHtml(err && err.message ? err.message : 'Something went wrong') +
      '</div><button type="button" class="btn btn-outline-secondary" id="transactions-retry">Retry</button>';
    if (host) {
      host.innerHTML = html;
      var retry = host.querySelector('#transactions-retry');
      if (retry) retry.addEventListener('click', load);
    } else {
      el.innerHTML = html;
      var fallbackRetry = el.querySelector('#transactions-retry');
      if (fallbackRetry) fallbackRetry.addEventListener('click', load);
    }
  }

  function showListAlert(message) {
    if (!el) return;
    var alertEl = el.querySelector('#transactions-alert');
    if (!alertEl) return;
    alertEl.innerHTML = '<div class="alert alert-danger">' + escapeHtml(message) + '</div>';
  }

  function visibleIds() {
    return state.transactions.map(function (tx) {
      return tx.id;
    });
  }

  function toggleSelection(id) {
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
  }

  function hasVisibleAnchor() {
    if (state.selectionAnchorId === null || state.selectionAnchorId === undefined) return false;
    return visibleIds().indexOf(state.selectionAnchorId) !== -1;
  }

  function applyShiftRange(id) {
    var ids = visibleIds();
    var anchorIndex = ids.indexOf(state.selectionAnchorId);
    var clickedIndex = ids.indexOf(id);
    if (anchorIndex === -1 || clickedIndex === -1) return false;
    var start = Math.min(anchorIndex, clickedIndex);
    var end = Math.max(anchorIndex, clickedIndex);
    var next = new Set();
    for (var i = start; i <= end; i++) next.add(ids[i]);
    state.selected = next;
    updateSelectionUi();
    return true;
  }

  function applyShiftOrPlainSelection(id) {
    if (hasVisibleAnchor()) {
      applyShiftRange(id);
      return;
    }
    toggleSelection(id);
    state.selectionAnchorId = id;
    updateSelectionUi();
  }

  function bindToolEvents() {
    if (!el) return;
    var search = el.querySelector('#transactions-search');
    if (search) {
      search.addEventListener('input', function () {
        applySearchValue(search.value);
      });
      search.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape') return;
        if (search.value !== '') {
          event.preventDefault();
          search.value = '';
          applySearchValue('');
        } else if (typeof search.blur === 'function') {
          search.blur();
        }
      });
    }

    var yearSelect = el.querySelector('#transactions-filter-year');
    if (yearSelect) {
      yearSelect.addEventListener('change', function () {
        var value = yearSelect.value;
        if (value === 'all' || value === '') {
          state.filters.year = null;
          state.filters.month = null;
        } else {
          var year = Number(value);
          if (!Number.isInteger(year) || year < 1000 || year > 9999) {
            syncFilterControls();
            return;
          }
          state.filters.year = year;
        }
        commitFilterChange();
      });
    }

    var monthSelect = el.querySelector('#transactions-filter-month');
    if (monthSelect) {
      monthSelect.addEventListener('change', function () {
        if (monthSelect.disabled) return;
        var value = monthSelect.value;
        if (value === 'all' || value === '') {
          state.filters.month = null;
        } else {
          var month = Number(value);
          if (!Number.isInteger(month) || month < 1 || month > 12) {
            syncFilterControls();
            return;
          }
          if (state.filters.year === null) {
            syncFilterControls();
            return;
          }
          state.filters.month = month;
        }
        commitFilterChange();
      });
    }

    Array.prototype.forEach.call(
      el.querySelectorAll('#transactions-filter-tags-menu input[data-tag-id]'),
      function (box) {
        box.addEventListener('change', function () {
          var checked = {};
          Array.prototype.forEach.call(
            el.querySelectorAll('#transactions-filter-tags-menu input[data-tag-id]'),
            function (candidate) {
              if (candidate.checked) checked[candidate.getAttribute('data-tag-id')] = true;
            }
          );
          var nextIds = [];
          state.tags.forEach(function (tag) {
            var id = String(tag.id);
            if (checked[id]) nextIds.push(id);
          });
          state.filters.tagIds = nextIds;
          commitFilterChange();
        });
      }
    );

    var untagged = el.querySelector('#transactions-filter-untagged');
    if (untagged) {
      untagged.addEventListener('change', function () {
        state.filters.untagged = untagged.checked;
        commitFilterChange();
      });
    }

    var fromInput = el.querySelector('#transactions-filter-from');
    var toInput = el.querySelector('#transactions-filter-to');
    function onRangeChange() {
      applyDateRangeInputs(fromInput, toInput);
    }
    function onRangeKeydown(event) {
      if (!event || event.key !== 'Enter') return;
      event.preventDefault();
      onRangeChange();
    }
    if (fromInput) {
      fromInput.addEventListener('change', onRangeChange);
      fromInput.addEventListener('keydown', onRangeKeydown);
    }
    if (toInput) {
      toInput.addEventListener('change', onRangeChange);
      toInput.addEventListener('keydown', onRangeKeydown);
    }

    var clearButton = el.querySelector('#transactions-clear-filters');
    if (clearButton) {
      clearButton.addEventListener('click', function () {
        state.filters = defaultFilters();
        state.rangeInvalid = false;
        clearFilterError();
        clearSelectionAndPage();
        var target = canonicalHash(state.filters);
        state.appliedHash = target;
        pushHash(target);
        syncFilterControls();
        void load();
      });
    }
  }

  function commitFilterChange() {
    if (isRangeInvalid(state.filters)) {
      state.rangeInvalid = true;
      setFilterError(RANGE_ERROR, true, true);
    } else {
      state.rangeInvalid = false;
      clearFilterError();
    }
    clearSelectionAndPage();
    var target = canonicalHash(state.filters);
    state.appliedHash = target;
    pushHash(target);
    syncFilterControls();
    void load();
  }

  function parseFilterDate(raw) {
    if (raw === '') return { ok: true, value: null };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !calendar.parseIsoDate(raw)) {
      return { ok: false, value: null };
    }
    return { ok: true, value: raw };
  }

  function applyDateRangeInputs(fromInput, toInput) {
    var fromRaw = fromInput ? String(fromInput.value || '') : '';
    var toRaw = toInput ? String(toInput.value || '') : '';
    var fromCheck = parseFilterDate(fromRaw);
    var toCheck = parseFilterDate(toRaw);
    if (!fromCheck.ok || !toCheck.ok) {
      setFilterError(DATE_ERROR, !fromCheck.ok, !toCheck.ok);
      return;
    }
    if (fromCheck.value !== null && toCheck.value !== null && fromCheck.value > toCheck.value) {
      setFilterError(RANGE_ERROR, true, true);
      return;
    }
    state.filters.from = fromCheck.value;
    state.filters.to = toCheck.value;
    state.rangeInvalid = false;
    commitFilterChange();
  }

  function applySearchValue(value) {
    state.filters.q = value;
    if (isRangeInvalid(state.filters)) {
      state.rangeInvalid = true;
      setFilterError(RANGE_ERROR, true, true);
    } else {
      state.rangeInvalid = false;
      clearFilterError();
    }
    clearSelectionAndPage();
    var target = canonicalHash(state.filters);
    state.appliedHash = target;
    replaceHash(target);
    void load();
  }

  function isModalOpen() {
    if (typeof document === 'undefined') return false;
    if (document.querySelector && document.querySelector('.modal.show')) return true;
    if (document.body && document.body.classList && document.body.classList.contains('modal-open')) {
      return true;
    }
    return false;
  }

  function isEditableElement(node) {
    if (!node || node.nodeType !== 1) return false;
    if (typeof node.closest !== 'function') return false;
    return Boolean(node.closest('input, textarea, select, [contenteditable]'));
  }

  function onDocumentKeydown(event) {
    if (!el || !event) return;
    if (event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    var key = event.key;
    if (!key || key.length !== 1 || key === ' ') return;
    if (isModalOpen()) return;
    if (isEditableElement(event.target) || isEditableElement(document.activeElement)) return;
    var search = el.querySelector('#transactions-search');
    if (!search) return;
    event.preventDefault();
    search.value = key;
    try {
      if (typeof search.focus === 'function') {
        try {
          search.focus({ preventScroll: true });
        } catch (err) {
          search.focus();
        }
      }
      if (typeof search.setSelectionRange === 'function') {
        search.setSelectionRange(key.length, key.length);
      }
    } catch (err) {
      /* focus/caret best effort */
    }
    applySearchValue(key);
  }

  function bindListEvents(host) {
    var modalContainer = el.querySelector('#transactions-modals');
    transactionActions.bindRowActions({
      root: host,
      modalContainer: modalContainer,
      findTransaction: findTransaction,
      tags: state.tags,
      onChanged: function (change) {
        if (change && change.kind === 'deleted') state.selectionAnchorId = null;
        void load();
      },
      onError: function (err) {
        showListAlert(err && err.message ? err.message : 'Could not delete transaction');
      },
    });

    var addButton = host.querySelector('#add-transaction-button');
    if (addButton) {
      addButton.addEventListener('click', function () {
        transactionActions.openCreateModal({
          container: modalContainer,
          onChanged: function (change) {
            if (change && change.kind === 'created') {
              state.page.offset = 0;
              state.selected = new Set();
              state.selectionAnchorId = null;
            }
            void load();
          },
          reload: function () {
            void load();
          },
        });
      });
    }

    var exportCsvButton = host.querySelector('#export-csv-button');
    if (exportCsvButton) {
      exportCsvButton.addEventListener('click', function () {
        dataTransfer.exportCsv({ container: modalContainer });
      });
    }

    Array.prototype.forEach.call(host.querySelectorAll('input[data-action=select-transaction]'), function (checkbox) {
      var id = checkbox.getAttribute('data-transaction-id');
      checkbox.addEventListener('click', function (event) {
        if (!event || !event.shiftKey) return;
        event.preventDefault();
        applyShiftOrPlainSelection(id);
        // Recompute after the browser reverts the prevented native toggle.
        function refreshAfterToggle() {
          if (el) updateSelectionUi();
        }
        if (typeof queueMicrotask === 'function') queueMicrotask(refreshAfterToggle);
        setTimeout(refreshAfterToggle, 0);
      });
      checkbox.addEventListener('change', function (event) {
        if (event && event.shiftKey) {
          applyShiftOrPlainSelection(id);
          return;
        }
        if (checkbox.checked) state.selected.add(id);
        else state.selected.delete(id);
        state.selectionAnchorId = id;
        updateSelectionUi();
      });
    });

    var selectableBody = host.querySelector('table.app-selectable-table tbody');
    if (selectableBody) {
      selectableBody.addEventListener('mousedown', function (event) {
        if (!event || !event.shiftKey) return;
        var target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest(INTERACTIVE_SELECTOR)) return;
        var row = target.closest('tr[data-transaction-id]');
        if (!row) return;
        event.preventDefault();
      });
      selectableBody.addEventListener('click', function (event) {
        var target = event && event.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest(INTERACTIVE_SELECTOR)) return;
        var row = target.closest('tr[data-transaction-id]');
        if (!row) return;
        var id = row.getAttribute('data-transaction-id');
        if (!id) return;
        if (event.shiftKey) {
          applyShiftOrPlainSelection(id);
          return;
        }
        toggleSelection(id);
        state.selectionAnchorId = id;
        updateSelectionUi();
      });
    }

    var selectAll = host.querySelector('#select-all-transactions');
    if (selectAll) {
      selectAll.addEventListener('change', function () {
        var ids = visibleIds();
        if (selectAll.checked) {
          ids.forEach(function (id) {
            state.selected.add(id);
          });
        } else {
          ids.forEach(function (id) {
            state.selected.delete(id);
          });
        }
        state.selectionAnchorId = null;
        updateSelectionUi();
      });
    }

    var bulkTagButton = host.querySelector('#bulk-tag-button');
    if (bulkTagButton) {
      bulkTagButton.addEventListener('click', function () {
        if (state.selected.size === 0) return;
        var ids = state.transactions
          .filter(function (tx) {
            return state.selected.has(tx.id);
          })
          .map(function (tx) {
            return tx.id;
          });
        if (ids.length === 0) ids = Array.from(state.selected);
        bulkTagsModal.open({
          container: modalContainer,
          ids: ids,
          onApplied: function () {
            void load();
          },
        });
      });
    }

    var bulkButton = host.querySelector('#bulk-delete-button');
    if (bulkButton) {
      bulkButton.addEventListener('click', function () {
        if (state.selected.size === 0) return;
        var ids = state.transactions
          .filter(function (tx) {
            return state.selected.has(tx.id);
          })
          .map(function (tx) {
            return tx.id;
          });
        if (ids.length === 0) ids = Array.from(state.selected);
        openDeleteModal({ kind: 'bulk', ids: ids });
      });
    }

    var prev = host.querySelector('#page-prev');
    if (prev) {
      prev.addEventListener('click', function () {
        gotoPage(state.page.offset - state.page.limit);
      });
    }
    var next = host.querySelector('#page-next');
    if (next) {
      next.addEventListener('click', function () {
        gotoPage(state.page.offset + state.page.limit);
      });
    }
  }

  function updateSelectionUi() {
    if (!el) return;
    var ids = visibleIds();
    var selectedVisible = ids.filter(function (id) {
      return state.selected.has(id);
    }).length;

    Array.prototype.forEach.call(el.querySelectorAll('input[data-action=select-transaction]'), function (checkbox) {
      var id = checkbox.getAttribute('data-transaction-id');
      checkbox.checked = state.selected.has(id);
    });

    Array.prototype.forEach.call(el.querySelectorAll('tr[data-transaction-id]'), function (row) {
      var id = row.getAttribute('data-transaction-id');
      row.classList.toggle('app-row-selected', state.selected.has(id));
    });

    var selectAll = el.querySelector('#select-all-transactions');
    if (selectAll) {
      selectAll.checked = ids.length > 0 && selectedVisible === ids.length;
      selectAll.indeterminate = selectedVisible > 0 && selectedVisible < ids.length;
    }
    function updateBulkButton(button, label) {
      if (!button) return;
      button.disabled = state.selected.size === 0;
      button.textContent =
        state.selected.size > 0 ? label + ' (' + state.selected.size + ')' : label;
    }
    updateBulkButton(el.querySelector('#bulk-tag-button'), 'Tag selected');
    updateBulkButton(el.querySelector('#bulk-delete-button'), 'Delete selected');
  }

  function findTransaction(id) {
    for (var i = 0; i < state.transactions.length; i++) {
      if (state.transactions[i].id === id) return state.transactions[i];
    }
    return null;
  }

  function openDeleteModal(pending) {
    state.pendingDelete = pending;
    state.busy = false;
    var text = 'Delete ' + pending.ids.length + ' transactions? You can undo for 10 seconds.';
    var container = el.querySelector('#transactions-modals');
    container.innerHTML = deleteTpl({ text: text });
    var modalEl = container.firstElementChild;
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      if (container.firstElementChild === modalEl) container.innerHTML = '';
    });
    var cancel = modalEl.querySelector('#delete-cancel-button');
    if (cancel) {
      cancel.addEventListener('click', function () {
        state.pendingDelete = null;
        modal.hide();
      });
    }
    var confirm = modalEl.querySelector('#delete-confirm-button');
    if (confirm) {
      confirm.addEventListener('click', function () {
        confirmDelete(modalEl, modal);
      });
    }
    modalFocus.show(modal, modalEl);
  }

  function confirmDelete(modalEl, modal) {
    if (state.busy || !state.pendingDelete) return;
    var pending = state.pendingDelete;
    state.busy = true;
    var confirmButton = modalEl.querySelector('#delete-confirm-button');
    if (confirmButton) {
      confirmButton.disabled = true;
      if (!confirmButton.querySelector('.spinner-border')) {
        var spinner = document.createElement('span');
        spinner.className = 'spinner-border spinner-border-sm me-2';
        confirmButton.insertBefore(spinner, confirmButton.firstChild);
      }
    }
    var result;
    var beforeTransactions = store.getAll('transaction');
    try {
      result = transactionsUtil.deleteTransactions(beforeTransactions, pending.ids);
    } catch (err) {
      state.busy = false;
      state.pendingDelete = null;
      modal.hide();
      showListAlert(err && err.message ? err.message : 'Could not delete transaction');
      return;
    }
    var beforeById = {};
    beforeTransactions.forEach(function (tx) {
      beforeById[String(tx.id)] = tx;
    });
    var snapshots = result.deletedIds
      .map(function (id) {
        return snapshot(beforeById[String(id)]);
      })
      .filter(Boolean);
    store
      .removeMany(result.deletedIds)
      .then(function () {
        state.busy = false;
        state.pendingDelete = null;
        state.selected = new Set();
        state.selectionAnchorId = null;
        modal.hide();
        undo.offer({
          message: (result.deleted || 0) + ' transactions deleted',
          run: function () {
            return store.applyBatch({ puts: snapshots, deletes: [] });
          },
          refresh: function () {
            return load();
          },
        });
        return load();
      })
      .catch(function (err) {
        state.busy = false;
        state.pendingDelete = null;
        modal.hide();
        showListAlert(err && err.message ? err.message : 'Could not delete transaction');
      });
  }

  function renderList() {
    if (!el) return;
    var host = el.querySelector('#transactions-list-host');
    if (!host) return;
    var model = pagination.pageModel({
      total: state.total,
      limit: state.page.limit,
      offset: state.page.offset,
      itemCount: state.transactions.length,
    });
    host.innerHTML = tableCardTpl(
      Object.assign(
        {
          transactions: state.transactions,
          hasActiveFilters: transactionFilters.hasNonDefaultFilters(
            state.filters,
            currentYear()
          ),
        },
        model
      )
    );
    bindListEvents(host);
    rowActions.wire(host);
    updateSelectionUi();
    syncFilterControls();
  }

  return { mount: mount, unmount: unmount, update: update };
});
