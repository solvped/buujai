/**
 * Import wizard controller.
 *
 * A small explicit state machine (see the spec's §UI spec). All network calls
 * go through the `api` module; all rendering uses Handlebars templates.
 */
define([
  '../api',
  '../components/file-drop',
  '../components/stepper',
  '../util/debounce',
  '../util/format',
  'bootstrap',
  'hbs!templates/import-wizard',
  'hbs!templates/import-step-file',
  'hbs!templates/import-step-map',
  'hbs!templates/import-step-preview',
  'hbs!templates/import-step-result',
  // loaded for their side effect of registering Handlebars partials:
  'hbs!templates/import-header-candidate',
  'hbs!templates/import-preview-row',
  'hbs!templates/partials/row-errors',
], function (
  api,
  fileDrop,
  stepper,
  debounce,
  format,
  bootstrap,
  importWizardTpl,
  importStepFileTpl,
  importStepMapTpl,
  importStepPreviewTpl,
  importStepResultTpl
) {
  'use strict';

  var DELIMITERS = [
    { value: ',', label: 'Comma ( , )' },
    { value: ';', label: 'Semicolon ( ; )' },
    { value: '\t', label: 'Tab' },
    { value: '|', label: 'Pipe ( | )' },
  ];

  var DATE_FORMATS = ['auto', 'YYYY-MM-DD', 'YYYY/MM/DD', 'DD.MM.YYYY', 'DD-MM-YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYYMMDD'];

  var DECIMAL_FORMATS = [
    { value: 'auto', label: 'Auto-detect' },
    { value: 'dot', label: 'Dot decimal (1,234.56)' },
    { value: 'comma', label: 'Comma decimal (1.234,56)' },
  ];

  var AMOUNT_SIGNS = [
    { value: 'as-is', label: 'As-is (keep parsed sign)' },
    { value: 'invert', label: 'Invert (flip the sign)' },
  ];

  /** @type {object|null} */
  var state = null;
  /** @type {HTMLElement|null} */
  var mountEl = null;

  var schedulePreview = debounce(runPreview, 300);

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------

  function resetState() {
    state = {
      step: 'file',
      importId: null,
      filename: null,
      structure: null,
      options: null,
      preview: null,
      previewStale: false,
      commitResult: null,
      busy: false,
      error: null,
      recordCells: {},
      recordPending: {},
    };
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function normalizeError(err) {
    if (err && err.code) return { code: err.code, message: err.message };
    return { code: 'ERROR', message: (err && err.message) || 'Something went wrong' };
  }

  /**
   * Handle a failed API call. A discarded batch sends the user back to step
   * *File* rather than leaving them on a broken preview (see §Batch lifecycle).
   * @param {unknown} err
   */
  function applyApiError(err) {
    state.busy = false;
    var normalized = normalizeError(err);
    if (normalized.code === 'IMPORT_DISCARDED') {
      resetState();
      state.error = { code: normalized.code, message: 'This import was discarded. Please choose the file again.' };
    } else {
      state.error = normalized;
    }
    renderStep();
  }

  function isMappingComplete(mapping) {
    if (!mapping) return false;
    return (
      mapping.date !== null &&
      mapping.date !== undefined &&
      mapping.title !== null &&
      mapping.title !== undefined &&
      mapping.amount !== null &&
      mapping.amount !== undefined
    );
  }

  function selectList(items, value) {
    return items.map(function (item) {
      return { value: item.value, label: item.label, selected: item.value === value };
    });
  }

  function findCandidate(structure, record) {
    var list = structure.headerCandidates || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].record === record) return list[i];
    }
    return null;
  }

  function columnOptions(columnCount, headerCells, selected, optional) {
    var out = [];
    var isMapped = selected !== null && selected !== undefined;
    if (optional) {
      out.push({ value: '', label: 'None', selected: !isMapped });
    } else if (!isMapped) {
      out.push({ value: '', label: 'Choose a column\u2026', selected: true });
    }
    for (var i = 0; i < columnCount; i++) {
      var cell = headerCells && headerCells[i] ? headerCells[i] : 'Column ' + (i + 1);
      out.push({ value: i, label: i + 1 + '. ' + cell, selected: selected === i });
    }
    return out;
  }

  /**
   * Cells of the chosen header row, if already known (cached or in
   * `headerCandidates`); otherwise `null`.
   * @param {number|null} record
   * @returns {string[]|null}
   */
  function headerCellsFor(record) {
    if (!record) return null;
    if (state.recordCells[record]) return state.recordCells[record];
    var candidate = findCandidate(state.structure, record);
    return candidate ? candidate.cells : null;
  }

  /**
   * Fetch a record's cells for column labels when the chosen header row is not
   * among `headerCandidates` (once per record, cached).
   * @param {number|null} record
   */
  function ensureHeaderCells(record) {
    if (!record || !state.importId || !state.structure) return;
    if (state.recordCells[record]) return;
    var candidate = findCandidate(state.structure, record);
    if (candidate) {
      state.recordCells[record] = candidate.cells;
      return;
    }
    if (state.recordPending[record]) return;
    state.recordPending[record] = true;
    api.imports
      .record({ id: state.importId, record: record })
      .then(function (data) {
        state.recordCells[record] = data.cells || [];
        state.recordPending[record] = false;
        if (state.options && state.options.headerRow === record) renderStep();
      })
      .catch(function () {
        state.recordCells[record] = [];
        state.recordPending[record] = false;
        if (state.options && state.options.headerRow === record) renderStep();
      });
  }

  /** @param {Array<{value: unknown, label: string, selected: boolean}>} options @returns {string} */
  function mappingOptionsHtml(options) {
    return options
      .map(function (option) {
        return (
          '<option value="' +
          escapeHtml(String(option.value)) +
          '"' +
          (option.selected ? ' selected' : '') +
          '>' +
          escapeHtml(option.label) +
          '</option>'
        );
      })
      .join('');
  }

  /**
   * Update header-row labels and radio states in place (without replacing the
   * `#opt-header-row` input, so typing a multi-digit number keeps focus).
   */
  function refreshHeaderRowUi() {
    var step = mountEl && mountEl.querySelector('#import-step');
    if (!step) return;
    var structure = state.structure;
    var options = state.options;
    var columnCount = structure.columnCount || 0;
    var headerCells = headerCellsFor(options.headerRow);

    [
      { field: 'date', optional: false },
      { field: 'title', optional: false },
      { field: 'amount', optional: false },
      { field: 'sign', optional: true },
    ].forEach(function (def) {
      var select = step.querySelector('#map-' + def.field);
      if (!select) return;
      select.innerHTML = mappingOptionsHtml(
        columnOptions(columnCount, headerCells, options.mapping[def.field], def.optional)
      );
    });

    Array.prototype.forEach.call(step.querySelectorAll('input[name=headerRow]'), function (radio) {
      var value = radio.value === '' ? null : parseInt(radio.value, 10);
      radio.checked = value === (options.headerRow === undefined ? null : options.headerRow);
    });

    var rowInput = step.querySelector('#opt-header-row');
    if (rowInput && document.activeElement !== rowInput) {
      rowInput.value =
        options.headerRow === null || options.headerRow === undefined ? '' : String(options.headerRow);
    }

    ensureHeaderCells(options.headerRow);
  }

  function defaultOptions(structure) {
    var mapping = structure.suggestedMapping || { date: 0, title: 1, amount: 2, sign: null };
    return {
      delimiter: structure.delimiter,
      headerRow: structure.suggestedHeaderRow,
      mapping: {
        date: mapping.date === undefined ? null : mapping.date,
        title: mapping.title === undefined ? null : mapping.title,
        amount: mapping.amount === undefined ? null : mapping.amount,
        sign: mapping.sign === undefined ? null : mapping.sign,
      },
      dateFormat: structure.detectedDateFormat || 'auto',
      decimalFormat: structure.detectedDecimalFormat || 'auto',
      amountSign: 'as-is',
      duplicates: 'skip',
      applyTagRules: true,
    };
  }

  // -------------------------------------------------------------------------
  // rendering
  // -------------------------------------------------------------------------

  function renderStep() {
    if (!mountEl) return;
    mountEl.innerHTML = importWizardTpl({ steps: stepper.steps(state.step) });
    renderAlert();

    if (state.step === 'file') renderFile();
    else if (state.step === 'map' || state.step === 'preview') renderMap();
    else if (state.step === 'result') renderResult();

    stepper.render(mountEl, state.step);
  }

  function renderAlert() {
    var el = mountEl.querySelector('#import-alert');
    if (!el) return;
    if (!state.error) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML =
      '<div class="alert alert-danger">' +
      escapeHtml(state.error.message) +
      ' <span class="text-muted small">(' +
      escapeHtml(state.error.code) +
      ')</span></div>';
  }

  function renderFile() {
    var step = mountEl.querySelector('#import-step');
    step.innerHTML = importStepFileTpl({});
    var refs = {
      dropZone: step.querySelector('#drop-zone'),
      input: step.querySelector('#file-input'),
      status: step.querySelector('#file-status'),
    };
    fileDrop.bind(refs, function (file) {
      handleFile(file, refs);
    });
  }

  function renderMap() {
    var step = mountEl.querySelector('#import-step');
    var structure = state.structure;
    var options = state.options;
    var columnCount = structure.columnCount || 0;
    var recordTotal = structure.recordTotal || 0;
    var headerCells = headerCellsFor(options.headerRow);

    var mappingFields = [
      { field: 'date', label: 'Date column', optional: false, value: options.mapping.date },
      { field: 'title', label: 'Title column', optional: false, value: options.mapping.title },
      { field: 'amount', label: 'Amount column', optional: false, value: options.mapping.amount },
      { field: 'sign', label: 'Sign column (optional)', optional: true, value: options.mapping.sign },
    ].map(function (field) {
      return {
        field: field.field,
        label: field.label,
        optional: field.optional,
        value: field.value,
        options: columnOptions(columnCount, headerCells, field.value, field.optional),
      };
    });

    var view = {
      delimiters: selectList(DELIMITERS, options.delimiter),
      dateFormats: DATE_FORMATS.map(function (f) {
        return { value: f, label: f === 'auto' ? 'Auto-detect' : f, selected: f === options.dateFormat };
      }),
      decimalFormats: selectList(DECIMAL_FORMATS, options.decimalFormat),
      amountSigns: selectList(AMOUNT_SIGNS, options.amountSign),
      recordTotal: recordTotal,
      headerRowValue: options.headerRow === null || options.headerRow === undefined ? '' : options.headerRow,
      headerCandidates: (structure.headerCandidates || []).map(function (candidate) {
        return { record: candidate.record, cells: candidate.cells, selected: candidate.record === options.headerRow };
      }),
      noHeaderSelected: !options.headerRow,
      mappingFields: mappingFields,
      mappingComplete: isMappingComplete(options.mapping),
      warnings: structure.warnings || [],
    };

    step.innerHTML = importStepMapTpl(view);
    bindMapEvents(step);
    renderPreviewInto(step.querySelector('#import-preview'));
    ensureHeaderCells(options.headerRow);
  }

  function renderPreviewInto(container) {
    if (!container) return;
    if (!state.preview && isMappingComplete(state.options.mapping)) {
      container.innerHTML = '';
      return;
    }
    container.innerHTML = importStepPreviewTpl(previewViewModel());
    bindPreviewEvents(container);
  }

  function previewViewModel() {
    var preview = state.preview || {
      summary: { totalRecords: 0, valid: 0, duplicates: 0, errors: 0 },
      rows: [],
      warnings: [],
      rowsTotal: 0,
      rowsTruncated: false,
    };
    var importDuplicates = state.options.duplicates === 'import';
    var summary = preview.summary || { totalRecords: 0, valid: 0, duplicates: 0, errors: 0 };

    var rows = (preview.rows || []).map(function (row) {
      return {
        record: row.record,
        status: row.status,
        statusClass: row.status === 'ok' ? 'success' : row.status === 'duplicate' ? 'warning' : 'danger',
        occurredOn: row.occurredOn,
        title: row.title,
        amountDisplay:
          row.amountMinor !== undefined && row.amountMinor !== null
            ? format.formatMinor(row.amountMinor, row.currency)
            : null,
        tags: row.tags || [],
        raw: row.raw || [],
        errors: row.errors || [],
      };
    });

    var importCount = summary.valid + (importDuplicates ? summary.duplicates : 0);

    return {
      summary: summary,
      warnings: preview.warnings || [],
      rows: rows,
      rowsTotal: preview.rowsTotal,
      rowsTruncated: preview.rowsTruncated,
      validPercent: summary.totalRecords ? Math.round((summary.valid / summary.totalRecords) * 100) : 0,
      importDuplicates: importDuplicates,
      canCommit: isMappingComplete(state.options.mapping) && importCount > 0 && !state.busy,
      importCount: importCount,
      previewStale: state.previewStale,
      busy: state.busy,
    };
  }

  function renderResult() {
    var step = mountEl.querySelector('#import-step');
    var result = state.commitResult || {};
    var tagList = Object.keys(result.tagsApplied || {}).map(function (name) {
      return { name: name, count: result.tagsApplied[name] };
    });
    step.innerHTML = importStepResultTpl({
      imported: result.imported || 0,
      duplicatesSkipped: result.duplicatesSkipped || 0,
      duplicatesImported: result.duplicatesImported || 0,
      errors: result.errors || 0,
      tagList: tagList,
      untagged: result.untagged || 0,
      reportYear: result.reportYear || new Date().getFullYear(),
    });
    var startOver = step.querySelector('#start-over');
    if (startOver) startOver.addEventListener('click', startOverHandler);
  }

  // -------------------------------------------------------------------------
  // events
  // -------------------------------------------------------------------------

  function bindMapEvents(step) {
    var delimiter = step.querySelector('#opt-delimiter');
    if (delimiter) delimiter.addEventListener('change', function () { optionsChange('delimiter', delimiter.value); });

    var dateFormat = step.querySelector('#opt-date-format');
    if (dateFormat) dateFormat.addEventListener('change', function () { optionsChange('dateFormat', dateFormat.value); });

    var decimalFormat = step.querySelector('#opt-decimal-format');
    if (decimalFormat) decimalFormat.addEventListener('change', function () { optionsChange('decimalFormat', decimalFormat.value); });

    var amountSign = step.querySelector('#opt-amount-sign');
    if (amountSign) amountSign.addEventListener('change', function () { optionsChange('amountSign', amountSign.value); });

    Array.prototype.forEach.call(step.querySelectorAll('input[name=headerRow]'), function (radio) {
      radio.addEventListener('change', function () {
        state.options.headerRow = radio.value === '' ? null : parseInt(radio.value, 10);
        markStaleAndPreview();
      });
    });

    var headerRowInput = step.querySelector('#opt-header-row');
    if (headerRowInput) {
      var onHeaderRowNumber = function () {
        var raw = String(headerRowInput.value).trim();
        var parsed = raw === '' ? null : parseInt(raw, 10);
        state.options.headerRow = parsed !== null && Number.isInteger(parsed) ? parsed : null;
        state.previewStale = true;
        state.error = null;
        refreshHeaderRowUi();
        schedulePreview();
      };
      headerRowInput.addEventListener('input', onHeaderRowNumber);
      headerRowInput.addEventListener('change', onHeaderRowNumber);
    }

    Array.prototype.forEach.call(step.querySelectorAll('select[data-field]'), function (select) {
      select.addEventListener('change', function () {
        var field = select.getAttribute('data-field');
        state.options.mapping[field] = select.value === '' ? null : parseInt(select.value, 10);
        markStaleAndPreview();
      });
    });
  }

  function bindPreviewEvents(container) {
    var duplicates = container.querySelector('#opt-duplicates');
    if (duplicates) {
      duplicates.addEventListener('change', function () {
        state.options.duplicates = duplicates.checked ? 'import' : 'skip';
        markStaleAndPreview();
      });
    }
    var commit = container.querySelector('#commit-button');
    if (commit) commit.addEventListener('click', doCommit);
    var back = container.querySelector('#back-to-map');
    if (back) back.addEventListener('click', function () { state.step = 'map'; renderStep(); });
  }

  function optionsChange(key, value) {
    state.options[key] = value;
    markStaleAndPreview();
  }

  function markStaleAndPreview() {
    state.previewStale = true;
    state.error = null;
    renderStep();
    schedulePreview();
  }

  function startOverHandler() {
    var id = state.importId;
    var committed = state.step === 'result';
    resetState();
    if (id && !committed) api.imports.discard({ id: id }).catch(function () {});
    renderStep();
  }

  // -------------------------------------------------------------------------
  // network flows
  // -------------------------------------------------------------------------

  function handleFile(file, refs) {
    if (refs && refs.status) refs.status.textContent = file.name;
    state.busy = true;
    state.error = null;
    renderStep();

    fileDrop
      .readFile(file)
      .then(function (read) {
        state.filename = read.filename;
        return api.imports.create({ filename: read.filename, content: read.content, encoding: read.encoding });
      })
      .then(function (structure) {
        state.importId = structure.importId;
        state.structure = structure;
        state.options = defaultOptions(structure);
        state.preview = null;
        state.previewStale = false;
        state.recordCells = {};
        state.recordPending = {};
        state.busy = false;
        state.step = 'map';
        renderStep();
        schedulePreview();
      })
      .catch(applyApiError);
  }

  function runPreview() {
    if (!state || !state.importId || !state.options || !isMappingComplete(state.options.mapping)) return;
    state.busy = true;
    state.error = null;
    renderStep();

    api.imports
      .preview({ id: state.importId, options: state.options, limit: 50, offset: 0 })
      .then(function (preview) {
        state.preview = preview;
        state.previewStale = false;
        state.busy = false;
        if (state.step === 'map') state.step = 'preview';
        renderStep();
      })
      .catch(function (err) {
        state.previewStale = false;
        applyApiError(err);
      });
  }

  function doCommit() {
    if (!state || !state.importId || state.busy) return;
    if (!isMappingComplete(state.options.mapping)) return;
    state.busy = true;
    state.error = null;
    renderStep();

    api.imports
      .commit({ id: state.importId, options: state.options })
      .then(function (result) {
        state.commitResult = result;
        state.busy = false;
        state.step = 'result';
        renderStep();
      })
      .catch(applyApiError);
  }

  // -------------------------------------------------------------------------
  // public API
  // -------------------------------------------------------------------------

  function mount(container) {
    mountEl = container;
    if (!state) resetState();
    renderStep();
  }

  function unmount() {
    mountEl = null;
  }

  function hasStagedBatch() {
    return !!(state && state.importId && state.step !== 'result');
  }

  function confirmDiscard(onDiscard, onKeep) {
    var wrapper = document.createElement('div');
    wrapper.innerHTML =
      '<div class="modal fade" tabindex="-1">' +
      '<div class="modal-dialog modal-dialog-centered"><div class="modal-content">' +
      '<div class="modal-header"><h5 class="modal-title">Discard this import?</h5></div>' +
      '<div class="modal-body"><p>The staged import has not been committed yet.</p></div>' +
      '<div class="modal-footer">' +
      '<button type="button" class="btn btn-secondary" data-role="keep">Keep</button>' +
      '<button type="button" class="btn btn-danger" data-role="discard">Discard</button>' +
      '</div></div></div></div>';

    var modalEl = wrapper.firstChild;
    document.body.appendChild(modalEl);
    var modal = new bootstrap.Modal(modalEl);

    modalEl.querySelector('[data-role=keep]').addEventListener('click', function () {
      modal.hide();
      if (onKeep) onKeep();
    });
    modalEl.querySelector('[data-role=discard]').addEventListener('click', function () {
      modal.hide();
      var id = state.importId;
      resetState();
      if (id) api.imports.discard({ id: id }).catch(function () {});
      if (onDiscard) onDiscard();
    });
    modalEl.addEventListener('hidden.bs.modal', function () {
      modalEl.remove();
    });

    modal.show();
  }

  return {
    mount: mount,
    unmount: unmount,
    hasStagedBatch: hasStagedBatch,
    confirmDiscard: confirmDiscard,
  };
});
