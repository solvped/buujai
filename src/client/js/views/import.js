/**
 * Local-only CSV import wizard (010): the file never leaves browser memory.
 * Parsing, structure detection, preview, redaction, duplicate/tag checks and
 * encrypted record writes all happen locally via util/import + encrypted-store.
 */
define([
  '../components/file-drop',
  '../components/stepper',
  '../util/format',
  '../util/redaction',
  '../util/csv-scrub',
  '../util/import',
  '../util/crypto',
  '../util/upgrades',
  '../util/undo',
  '../components/encrypted-store',
  '../components/account-settings',
  '../components/modal-focus',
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
  'hbs!templates/partials/tag-chip',
], function (
  fileDrop,
  stepper,
  format,
  redaction,
  csvScrub,
  importUtil,
  crypto,
  upgrades,
  undo,
  store,
  accountSettings,
  modalFocus,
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

  var DEFAULT_TAG_COLOR = '#6c757d';

  /** @type {object|null} */
  var state = null;
  /** @type {HTMLElement|null} */
  var mountEl = null;

  function resetState() {
    state = {
      step: 'file',
      filename: null,
      encoding: 'utf-8',
      structure: null,
      options: null,
      preview: null,
      commitResult: null,
      busy: false,
      error: null,
      content: null,
      scrubbedContent: null,
      redactionRules: [],
    };
  }

  function normalizeError(err) {
    if (err && err.code) return { code: err.code, message: err.message };
    return { code: 'ERROR', message: (err && err.message) || 'Something went wrong' };
  }

  function apiError(code, message, status) {
    var err = new Error(message);
    err.code = code;
    if (status !== undefined) err.status = status;
    return err;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function loadRedactionRules() {
    return store
      .getAll('redaction_rule')
      .sort(function (a, b) {
        if (a.position !== b.position) return a.position - b.position;
        return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
      });
  }

  function ensureScrubbedContent() {
    if (!state || typeof state.content !== 'string') {
      if (state) state.scrubbedContent = null;
      return;
    }
    var rules = state.redactionRules || [];
    if (rules.length > 0 && isMappingComplete(state.options && state.options.mapping)) {
      var options = state.options;
      state.scrubbedContent = csvScrub.scrubTitleColumn(state.content, {
        delimiter: options.delimiter,
        headerRow: options.headerRow,
        titleIndex: options.mapping.title,
        redactTitle: function (cell) {
          return redaction.redactTitle(cell, rules);
        },
      });
    } else {
      state.scrubbedContent = state.content;
    }
  }

  function applyApiError(err) {
    state.busy = false;
    state.error = normalizeError(err);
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
    var list = (structure && structure.headerCandidates) || [];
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

  function headerCellsFor(record) {
    if (!record || !state || !state.structure) return null;
    var candidate = findCandidate(state.structure, record);
    return candidate ? candidate.cells : null;
  }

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
      { field: 'comment', optional: true },
      { field: 'tags', optional: true },
    ].forEach(function (def) {
      var select = step.querySelector('#map-' + def.field);
      if (!select) return;
      select.innerHTML = mappingOptionsHtml(
        columnOptions(columnCount, headerCells, options.mapping[def.field], def.optional)
      );
    });
    Array.prototype.forEach.call(step.querySelectorAll('input[name=headerRow]'), function (radio) {
      var value = radio.value === '' ? null : Number.parseInt(radio.value, 10);
      var current = options.headerRow === undefined ? null : options.headerRow;
      radio.checked = value === current;
    });
  }

  function defaultHeaderRow(structure) {
    var candidates = (structure && structure.headerCandidates) || [];
    var max = Math.min(candidates.length, structure.recordTotal || 0);
    var suggested = structure.suggestedHeaderRow;
    if (Number.isInteger(suggested) && suggested >= 1 && suggested <= max) return suggested;
    return max >= 1 ? 1 : null;
  }

  function defaultOptions(structure) {
    var mapping = structure.suggestedMapping || { date: 0, title: 1, amount: 2, sign: null, comment: null, tags: null };
    return {
      currency: accountSettings.get().currency,
      delimiter: structure.delimiter,
      headerRow: defaultHeaderRow(structure),
      mapping: {
        date: mapping.date === undefined ? null : mapping.date,
        title: mapping.title === undefined ? null : mapping.title,
        amount: mapping.amount === undefined ? null : mapping.amount,
        sign: mapping.sign === undefined ? null : mapping.sign,
        comment: mapping.comment === undefined ? null : mapping.comment,
        tags: mapping.tags === undefined ? null : mapping.tags,
      },
      dateFormat: structure.detectedDateFormat || 'auto',
      decimalFormat: structure.detectedDecimalFormat || 'auto',
      amountSign: 'as-is',
      duplicates: 'skip',
      applyTagRules: true,
    };
  }

  function renderImportRoot(contentHtml) {
    if (!mountEl) return;
    mountEl.innerHTML =
      '<div id="import-view" class="app-import app-content">' +
      '<div id="import-alert"></div>' +
      (contentHtml || '') +
      '<div id="import-modals"></div>' +
      '</div>';
  }

  function renderStep() {
    if (!mountEl) return;
    renderImportRoot(importWizardTpl({ steps: stepper.steps(state.step) }));
    renderAlert();
    if (state.step === 'file') renderFile();
    else if (state.step === 'map') renderMap();
    else if (state.step === 'preview') renderPreview();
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
    var candidates = structure.headerCandidates || [];
    var recordTotal = structure.recordTotal || 0;
    var headerCells = headerCellsFor(options.headerRow);
    var mappingComplete = isMappingComplete(options.mapping);
    var mappingFields = [
      { field: 'date', label: 'Date column', optional: false, value: options.mapping.date },
      { field: 'title', label: 'Title column', optional: false, value: options.mapping.title },
      { field: 'amount', label: 'Amount column', optional: false, value: options.mapping.amount },
      { field: 'sign', label: 'Sign column (optional)', optional: true, value: options.mapping.sign },
      { field: 'comment', label: 'Comment column (optional)', optional: true, value: options.mapping.comment },
      { field: 'tags', label: 'Tags column (optional)', optional: true, value: options.mapping.tags },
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
      headerCandidates: candidates.map(function (candidate) {
        return { record: candidate.record, cells: candidate.cells, selected: candidate.record === options.headerRow };
      }),
      noHeaderSelected: options.headerRow === null || options.headerRow === undefined,
      showCandidatesNote: recordTotal > candidates.length,
      mappingFields: mappingFields,
      mappingComplete: mappingComplete,
      busy: state.busy,
      canContinue: mappingComplete && !state.busy,
    };
    step.innerHTML = importStepMapTpl(view);
    bindMapEvents(step);
    if (state.busy) {
      Array.prototype.forEach.call(step.querySelectorAll('input, select, button'), function (el) {
        el.disabled = true;
      });
    }
  }

  function renderPreview() {
    var step = mountEl.querySelector('#import-step');
    step.innerHTML = importStepPreviewTpl(previewViewModel());
    bindPreviewEvents(step);
  }

  function tagLookups() {
    var byId = new Map();
    var byName = new Map();
    var byNameLower = new Map();
    store.getAll('tag').forEach(function (tag) {
      byId.set(tag.id, tag);
      byName.set(tag.name, tag);
      byNameLower.set(String(tag.name).trim().toLowerCase(), tag);
    });
    return { byId: byId, byName: byName, byNameLower: byNameLower };
  }

  function previewTags(row, lookups) {
    var out = [];
    var seen = new Set();
    (row.tagIds || []).forEach(function (id) {
      var tag = lookups.byId.get(id);
      var name = tag ? tag.name : String(id);
      var key = String(name).trim().toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ name: name, color: tag ? tag.color : DEFAULT_TAG_COLOR });
    });
    (row.tags || []).forEach(function (name) {
      var key = String(name).trim().toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      var tag = lookups.byNameLower.get(key);
      out.push({ name: String(name), color: tag ? tag.color : DEFAULT_TAG_COLOR });
    });
    return out;
  }

  function previewViewModel() {
    var preview = state.preview || {
      summary: { totalRecords: 0, valid: 0, duplicates: 0, errors: 0 },
      rows: [],
      warnings: [],
      rowsTotal: 0,
      rowsTruncated: false,
      ignoredBeforeHeader: 0,
    };
    var importDuplicates = state.options.duplicates === 'import';
    var summary = preview.summary || { totalRecords: 0, valid: 0, duplicates: 0, errors: 0 };
    var currency = accountSettings.get().currency;
    var lookups = tagLookups();
    var rows = (preview.rows || []).map(function (row) {
      return {
        record: row.record,
        status: row.status,
        statusClass: row.status === 'ok' ? 'success' : row.status === 'duplicate' ? 'warning' : 'danger',
        occurredOn: row.occurredOn,
        title: row.title,
        comment: row.comment || '',
        amountDisplay:
          row.amountMinor !== undefined && row.amountMinor !== null
            ? format.formatMinor(row.amountMinor, currency)
            : null,
        tags: previewTags(row, lookups),
        raw: row.raw || [],
        errors: row.errors || [],
      };
    });
    var importCount = summary.valid + (importDuplicates ? summary.duplicates : 0);
    var ignoredBeforeHeader = preview.ignoredBeforeHeader || 0;
    var ignoredNote =
      ignoredBeforeHeader === 1
        ? '1 row above the header is ignored.'
        : ignoredBeforeHeader + ' rows above the header are ignored.';
    return {
      summary: summary,
      warnings: preview.warnings || [],
      rows: rows,
      rowsTotal: preview.rowsTotal,
      rowsTruncated: preview.rowsTruncated,
      ignoredBeforeHeader: ignoredBeforeHeader,
      ignoredNote: ignoredNote,
      importDuplicates: importDuplicates,
      canCommit: isMappingComplete(state.options.mapping) && importCount > 0 && !state.busy,
      importCount: importCount,
      busy: state.busy,
    };
  }

  function renderResult() {
    var step = mountEl.querySelector('#import-step');
    var result = state.commitResult || {};
    var tagColors = tagLookups().byName;
    var tagList = Object.keys(result.tagsApplied || {}).map(function (name) {
      var tag = tagColors.get(name);
      return {
        name: name,
        color: tag ? tag.color : DEFAULT_TAG_COLOR,
        count: result.tagsApplied[name],
      };
    });
    step.innerHTML = importStepResultTpl({
      imported: result.imported || 0,
      duplicatesSkipped: result.duplicatesSkipped || 0,
      duplicatesImported: result.duplicatesImported || 0,
      errors: result.errors || 0,
      tagList: tagList,
      untagged: result.untagged || 0,
    });
    var startOver = step.querySelector('#start-over');
    if (startOver) startOver.addEventListener('click', startOverHandler);
  }

  function updateMapActionState() {
    var step = mountEl && mountEl.querySelector('#import-step');
    if (!step) return;
    var mappingCard = step.querySelector('#import-mapping-card');
    var complete = isMappingComplete(state.options.mapping);
    if (mappingCard) {
      var hint = mappingCard.querySelector('[data-role=mapping-hint]');
      if (!complete && !hint) {
        var body = mappingCard.querySelector('.card-body') || mappingCard;
        hint = document.createElement('p');
        hint.className = 'text-danger small mt-3 mb-0';
        hint.setAttribute('data-role', 'mapping-hint');
        hint.textContent = 'Choose a date, title and amount column to continue.';
        body.appendChild(hint);
      } else if (complete && hint) {
        hint.remove();
      }
    }
    var button = step.querySelector('#to-preview');
    if (button) button.disabled = !complete || state.busy;
  }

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
        if (state.busy) return;
        state.options.headerRow = radio.value === '' ? null : Number.parseInt(radio.value, 10);
        state.scrubbedContent = null;
        state.error = null;
        renderAlert();
        refreshHeaderRowUi();
        updateMapActionState();
      });
    });
    Array.prototype.forEach.call(step.querySelectorAll('select[data-field]'), function (select) {
      select.addEventListener('change', function () {
        if (state.busy) return;
        var field = select.getAttribute('data-field');
        var value = select.value;
        state.options.mapping[field] = value === '' ? null : Number.parseInt(value, 10);
        Array.prototype.forEach.call(select.querySelectorAll('option'), function (option) {
          var selected = option.value === value;
          option.selected = selected;
          if (selected) {
            if (!option.hasAttribute('selected')) option.setAttribute('selected', 'selected');
          } else if (option.hasAttribute('selected')) {
            option.removeAttribute('selected');
          }
        });
        state.scrubbedContent = null;
        state.error = null;
        renderAlert();
        updateMapActionState();
      });
    });
    var toPreview = step.querySelector('#to-preview');
    if (toPreview) {
      toPreview.addEventListener('click', function () {
        if (state.busy) return;
        if (!isMappingComplete(state.options.mapping)) return;
        loadPreview();
      });
    }
  }

  function bindPreviewEvents(step) {
    var duplicates = step.querySelector('#opt-duplicates');
    if (duplicates) {
      duplicates.addEventListener('change', function () {
        if (state.busy) return;
        state.options.duplicates = duplicates.checked ? 'import' : 'skip';
        loadPreview();
      });
    }
    var commit = step.querySelector('#commit-button');
    if (commit) commit.addEventListener('click', doCommit);
    var back = step.querySelector('#back-to-map');
    if (back) {
      back.addEventListener('click', function () {
        if (state.busy) return;
        state.step = 'map';
        renderStep();
      });
    }
  }

  function optionsChange(key, value) {
    if (state.busy) return;
    state.options[key] = value;
    state.scrubbedContent = null;
    state.error = null;
    if (state.step === 'map') renderStep();
  }

  function startOverHandler() {
    resetState();
    renderStep();
  }

  function buildContext() {
    var tagRules = store.getAll('tag_rule');
    var tagNames = new Map();
    var existingTagNames = new Set();
    store.getAll('tag').forEach(function (tag) {
      tagNames.set(tag.id, tag.name);
      existingTagNames.add(String(tag.name).trim().toLowerCase());
    });
    var existingFingerprints = new Set();
    store.getAll('transaction').forEach(function (tx) {
      if (tx.fingerprint) existingFingerprints.add(tx.fingerprint);
    });
    return {
      existingFingerprints: existingFingerprints,
      rules: tagRules,
      tagNames: tagNames,
      existingTagNames: existingTagNames,
    };
  }

  function handleFile(file, refs) {
    if (refs && refs.status) refs.status.textContent = file.name;
    state.busy = true;
    state.error = null;
    renderStep();
    fileDrop
      .readFile(file)
      .then(function (read) {
        var byteSize = new TextEncoder().encode(read.content).length;
        if (byteSize > importUtil.MAX_UPLOAD_BYTES) {
          throw apiError('UPLOAD_TOO_LARGE', 'Upload exceeds the ' + importUtil.MAX_UPLOAD_BYTES + ' byte limit', 413);
        }
        var structure = importUtil.detectStructure(read.content);
        var warnings = (structure.warnings || []).slice();
        if (read.content.indexOf('\uFFFD') !== -1) {
          warnings.push({
            code: 'REPLACEMENT_CHARS',
            message: 'The file contained replacement characters; it may not be valid UTF-8',
            count: null,
          });
        }
        structure = Object.assign({}, structure, { warnings: warnings });
        state.filename = read.filename;
        state.encoding = read.encoding || 'utf-8';
        state.content = read.content;
        state.scrubbedContent = null;
        state.redactionRules = loadRedactionRules();
        state.structure = structure;
        state.options = defaultOptions(structure);
        state.preview = null;
        state.busy = false;
        state.step = 'map';
        renderStep();
      })
      .catch(applyApiError);
  }

  function loadPreview() {
    if (!state || !state.options || state.busy) return;
    if (!isMappingComplete(state.options.mapping)) return;
    ensureScrubbedContent();
    state.busy = true;
    state.error = null;
    renderStep();
    Promise.resolve()
      .then(function () {
        return importUtil.buildRows(state.scrubbedContent, state.options, buildContext());
      })
      .then(function (built) {
        if (!mountEl) return;
        state.preview = {
          summary: built.summary,
          rows: built.rows.slice(0, importUtil.PREVIEW_PAGE_SIZE),
          rowsTotal: built.rows.length,
          rowsTruncated: built.rows.length > importUtil.PREVIEW_PAGE_SIZE,
          warnings: built.warnings,
          ignoredBeforeHeader: built.ignoredBeforeHeader,
        };
        state.busy = false;
        if (state.step === 'map') state.step = 'preview';
        renderStep();
      })
      .catch(function (err) {
        if (!mountEl) return;
        applyApiError(err);
      });
  }

  function doCommit() {
    if (!state || state.busy) return;
    if (!isMappingComplete(state.options.mapping)) return;
    ensureScrubbedContent();
    state.busy = true;
    state.error = null;
    renderStep();
    var started = Date.now();
    Promise.resolve()
      .then(function () {
        return importUtil.buildRows(state.scrubbedContent, state.options, buildContext());
      })
      .then(function (built) {
        var rows = built.rows;
        var summary = built.summary;
        var warnings = built.warnings;
        if (summary.valid === 0 && summary.duplicates === 0) {
          throw apiError('NO_VALID_ROWS', 'Every record is invalid; nothing to import', 422);
        }
        var importDuplicates = state.options.duplicates === 'import';
        var insertable = rows.filter(function (r) {
          return r.status === 'ok' || (importDuplicates && r.status === 'duplicate');
        });
        var duplicatesSkipped = importDuplicates ? 0 : summary.duplicates;
        var duplicatesImported = importDuplicates ? summary.duplicates : 0;
        var now = new Date().toISOString();
        var batchId = crypto.generateRecordId();
        var tagMap = {};
        var nameKeyToId = new Map();
        store.getAll('tag').forEach(function (tag) {
          tagMap[tag.id] = tag;
          nameKeyToId.set(String(tag.name).trim().toLowerCase(), tag.id);
        });
        var tagCounts = {};
        var untagged = 0;
        var puts = [];

        // Create missing tags from mapped tag names on insertable rows only.
        insertable.forEach(function (row) {
          (row.importedTagNames || []).forEach(function (rawName) {
            var name = String(rawName == null ? '' : rawName).trim();
            if (name === '') return;
            var key = name.toLowerCase();
            if (nameKeyToId.has(key)) return;
            var tagId = crypto.generateRecordId();
            nameKeyToId.set(key, tagId);
            tagMap[tagId] = { id: tagId, name: name, color: DEFAULT_TAG_COLOR };
            puts.push({
              id: tagId,
              kind: 'tag',
              payload: {
                v: upgrades.CURRENT_RECORD_VERSION,
                kind: 'tag',
                name: name,
                color: DEFAULT_TAG_COLOR,
                createdAt: now,
              },
            });
          });
        });

        insertable.forEach(function (row) {
          var ruleIds = Array.isArray(row.tagIds) ? row.tagIds : [];
          var mappedIds = [];
          (row.importedTagNames || []).forEach(function (rawName) {
            var key = String(rawName == null ? '' : rawName).trim().toLowerCase();
            var tagId = nameKeyToId.get(key);
            if (tagId && mappedIds.indexOf(tagId) === -1) mappedIds.push(tagId);
          });
          var mappedSet = new Set(mappedIds);
          var assignments = [];
          var assignedIds = new Set();
          ruleIds.forEach(function (tagId) {
            if (assignedIds.has(tagId) || mappedSet.has(tagId)) return;
            assignedIds.add(tagId);
            assignments.push({ tagId: tagId, source: 'rule', createdAt: now });
          });
          mappedIds.forEach(function (tagId) {
            if (assignedIds.has(tagId)) return;
            assignedIds.add(tagId);
            assignments.push({ tagId: tagId, source: 'manual', createdAt: now });
          });
          if (assignments.length === 0) untagged++;
          assignments.forEach(function (assignment) {
            var tag = tagMap[assignment.tagId];
            var name = tag ? tag.name : String(assignment.tagId);
            tagCounts[name] = (tagCounts[name] || 0) + 1;
          });
          puts.push({
            id: crypto.generateRecordId(),
            kind: 'transaction',
            payload: {
              v: upgrades.CURRENT_RECORD_VERSION,
              kind: 'transaction',
              occurredOn: row.occurredOn,
              title: row.title,
              amountMinor: row.amountMinor,
              currency: row.currency || importUtil.DEFAULT_CURRENCY,
              comment: row.comment || '',
              fingerprint: row.fingerprint,
              source: 'csv',
              importBatchId: batchId,
              sourceRow: row.record,
              tags: assignments,
              createdAt: now,
            },
          });
        });

        puts.push({
          id: batchId,
          kind: 'import_batch',
          payload: {
            v: upgrades.CURRENT_RECORD_VERSION,
            kind: 'import_batch',
            filename: sanitizeFilename(state.filename || 'upload.csv'),
            byteSize: new TextEncoder().encode(state.content || '').length,
            encoding: state.encoding || 'utf-8',
            status: 'committed',
            rowCount: summary.totalRecords,
            importedCount: insertable.length,
            duplicateCount: summary.duplicates,
            errorCount: summary.errors,
            options: state.options,
            warnings: warnings,
            createdAt: now,
            committedAt: now,
          },
        });

        undo.clear();
        return store.applyBatch({ puts: puts, deletes: [] }).then(function () {
          var result = {
            importId: batchId,
            imported: insertable.length,
            duplicatesSkipped: duplicatesSkipped,
            duplicatesImported: duplicatesImported,
            errors: summary.errors,
            errorRows: rows
              .filter(function (r) { return r.status === 'error'; })
              .slice(0, 100)
              .map(function (r) { return { record: r.record, errors: r.errors }; }),
            tagsApplied: tagCounts,
            untagged: untagged,
            durationMs: Date.now() - started,
          };
          state.content = null;
          state.scrubbedContent = null;
          state.redactionRules = [];
          state.commitResult = result;
          state.busy = false;
          state.step = 'result';
          renderStep();
        });
      })
      .catch(function (err) {
        applyApiError(err);
      });
  }

  function sanitizeFilename(name) {
    var base = String(name == null ? '' : name)
      .replace(/^.*[\\/]/, '')
      .trim();
    return (base || 'upload.csv').slice(0, 255);
  }

  // -------------------------------------------------------------------------
  // public API
  // -------------------------------------------------------------------------

  function mount(container) {
    mountEl = container;
    if (!state || state.step === 'result') resetState();
    state.error = null;
    state.busy = false;
    state.redactionRules = loadRedactionRules();
    renderStep();
  }

  function unmount() {
    if (state && state.step === 'result') resetState();
    mountEl = null;
  }

  function hasStagedBatch() {
    return !!(
      state &&
      (state.step === 'map' || state.step === 'preview') &&
      state.content !== null &&
      state.content !== undefined
    );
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
      resetState();
      if (onDiscard) onDiscard();
    });
    modalEl.addEventListener('hidden.bs.modal', function () {
      modalEl.remove();
    });
    modalFocus.show(modal, modalEl);
  }

  return {
    mount: mount,
    unmount: unmount,
    hasStagedBatch: hasStagedBatch,
    confirmDiscard: confirmDiscard,
  };
});
