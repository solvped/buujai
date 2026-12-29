/**
 * Encrypted record payload codecs and validation (`v = 2`).
 * All fields live inside the ciphertext; records reference each other by
 * encrypted-record id.
 */
define(['./redaction'], function (redaction) {
  'use strict';

  var RECORD_FORMAT_VERSION = 2;
  var MAX_COMMENT_LENGTH = 2000;
  var recordKinds = [
    'tag',
    'tag_rule',
    'transaction',
    'redaction_rule',
    'import_batch',
    'account_settings',
  ];

  var COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var FINGERPRINT_RE = /^[0-9a-f]{64}$/;
  var CURRENCY_RE = /^[A-Z]{3}$/;
  var RECORD_ID_RE = /^[0-9a-f]{32}$/;
  var ACCOUNT_CURRENCIES = ['CAD', 'USD', 'AUD', 'EUR', 'GBP', 'JPY'];
  var IDLE_TIMEOUT_OPTIONS = [2, 5, 15, 30, 60, 240, 480];

  var MATCH_TYPES = ['regex', 'contains', 'starts_with', 'ends_with', 'equals'];
  var ALLOWED_FLAGS = ['i', 'm', 's', 'u'];

  /** @param {string} code @param {string} message @returns {Error & {code: string}} */
  function invalid(code, message) {
    var err = new Error(message);
    err.code = code || 'INVALID_RECORD';
    return err;
  }

  /** @param {unknown} value @returns {boolean} */
  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  /** @param {unknown} value @returns {boolean} */
  function isIsoTimestamp(value) {
    return typeof value === 'string' && value.length > 0 && !Number.isNaN(Date.parse(value));
  }

  /** @param {unknown} value @returns {boolean} */
  function isIsoDate(value) {
    if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
    var y = Number(value.slice(0, 4));
    var m = Number(value.slice(5, 7));
    var d = Number(value.slice(8, 10));
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /**
   * @param {object} payload
   * @param {string[]} required
   * @param {string[]} [optional]
   */
  function checkKeys(payload, required, optional) {
    var allowed = {};
    required.concat(optional || []).forEach(function (key) {
      allowed[key] = true;
    });
    for (var i = 0; i < required.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(payload, required[i])) {
        throw invalid('INVALID_RECORD', 'Missing required field ' + required[i]);
      }
    }
    Object.keys(payload).forEach(function (key) {
      if (!allowed[key]) throw invalid('INVALID_RECORD', 'Unknown field ' + key);
    });
  }

  /** @param {unknown} value @param {string} label @returns {string} */
  function requireString(value, label, min, max) {
    if (typeof value !== 'string') throw invalid('INVALID_RECORD', label + ' must be a string');
    var length = value.trim().length;
    if (min !== undefined && length < min) throw invalid('INVALID_RECORD', label + ' is required');
    if (max !== undefined && length > max) throw invalid('INVALID_RECORD', label + ' is too long');
    return value;
  }

  /** @param {unknown} id @returns {boolean} */
  function isRecordId(id) {
    return typeof id === 'string' && RECORD_ID_RE.test(id);
  }

  function validateTag(payload) {
    checkKeys(payload, ['v', 'kind', 'name', 'color', 'createdAt']);
    requireString(payload.name, 'name', 1, 64);
    if (typeof payload.color !== 'string' || !COLOR_RE.test(payload.color)) {
      throw invalid('INVALID_RECORD', 'color must be a #RRGGBB hex value');
    }
    if (!isIsoTimestamp(payload.createdAt)) {
      throw invalid('INVALID_RECORD', 'createdAt must be an ISO timestamp');
    }
  }

  function validateTagRule(payload) {
    checkKeys(payload, [
      'v',
      'kind',
      'tagId',
      'match',
      'pattern',
      'flags',
      'caseSensitive',
      'priority',
      'enabled',
      'createdAt',
      'updatedAt',
    ]);
    if (!isRecordId(payload.tagId)) throw invalid('INVALID_RECORD', 'tagId must be a record id');
    if (MATCH_TYPES.indexOf(payload.match) === -1) {
      throw invalid('INVALID_MATCH', 'match must be one of ' + MATCH_TYPES.join(', '));
    }
    if (typeof payload.pattern !== 'string') {
      throw invalid('INVALID_PATTERN', 'pattern must be a string');
    }
    var trimmedLength = payload.pattern.trim().length;
    if (trimmedLength < 1 || trimmedLength > 256) {
      throw invalid('INVALID_PATTERN', 'pattern must be 1-256 characters');
    }
    if (payload.flags !== null && payload.flags !== undefined && typeof payload.flags !== 'string') {
      throw invalid('UNSUPPORTED_FLAG', 'flags must be a string or null');
    }
    if (payload.match === 'regex') {
      var flags = payload.flags == null ? 'i' : payload.flags;
      for (var i = 0; i < flags.length; i++) {
        if (ALLOWED_FLAGS.indexOf(flags[i]) === -1) {
          throw invalid('UNSUPPORTED_FLAG', 'Unsupported regex flag: ' + flags[i]);
        }
      }
      try {
        new RegExp(payload.pattern, flags);
      } catch (err) {
        throw invalid('INVALID_REGEX', 'Invalid regular expression: ' + (err && err.message ? err.message : String(err)));
      }
    } else if (payload.flags !== null && payload.flags !== undefined) {
      throw invalid('INVALID_RECORD', 'flags must be null for non-regex rules');
    }
    if (typeof payload.caseSensitive !== 'boolean') {
      throw invalid('INVALID_RECORD', 'caseSensitive must be a boolean');
    }
    if (!Number.isSafeInteger(payload.priority) || payload.priority < -10000) {
      throw invalid('INVALID_PRIORITY', 'priority must be a safe integer >= -10000');
    }
    if (typeof payload.enabled !== 'boolean') {
      throw invalid('INVALID_RECORD', 'enabled must be a boolean');
    }
    if (!isIsoTimestamp(payload.createdAt)) {
      throw invalid('INVALID_RECORD', 'createdAt must be an ISO timestamp');
    }
    if (!isIsoTimestamp(payload.updatedAt)) {
      throw invalid('INVALID_RECORD', 'updatedAt must be an ISO timestamp');
    }
  }

  function validateTransaction(payload) {
    checkKeys(
      payload,
      [
        'v',
        'kind',
        'occurredOn',
        'title',
        'amountMinor',
        'currency',
        'comment',
        'fingerprint',
        'source',
        'tags',
        'createdAt',
      ],
      ['importBatchId', 'sourceRow']
    );
    if (!isIsoDate(payload.occurredOn)) {
      throw invalid('INVALID_RECORD', 'occurredOn must be a valid ISO date');
    }
    requireString(payload.title, 'title', 1, 512);
    if (!Number.isSafeInteger(payload.amountMinor)) {
      throw invalid('INVALID_RECORD', 'amountMinor must be a safe integer');
    }
    if (typeof payload.currency !== 'string' || !CURRENCY_RE.test(payload.currency)) {
      throw invalid('INVALID_RECORD', 'currency must be a 3-letter uppercase code');
    }
    if (typeof payload.comment !== 'string') {
      throw invalid('INVALID_RECORD', 'comment must be a string');
    }
    if (payload.comment.length > MAX_COMMENT_LENGTH) {
      throw invalid('INVALID_RECORD', 'comment is too long');
    }
    if (typeof payload.fingerprint !== 'string' || !FINGERPRINT_RE.test(payload.fingerprint)) {
      throw invalid('INVALID_RECORD', 'fingerprint must be 64 lowercase hex characters');
    }
    if (payload.source !== 'csv' && payload.source !== 'manual') {
      throw invalid('INVALID_RECORD', 'source must be csv or manual');
    }
    if (
      payload.importBatchId !== undefined &&
      payload.importBatchId !== null &&
      !isRecordId(payload.importBatchId)
    ) {
      throw invalid('INVALID_RECORD', 'importBatchId must be a record id or null');
    }
    if (
      payload.sourceRow !== undefined &&
      payload.sourceRow !== null &&
      (!Number.isInteger(payload.sourceRow) || payload.sourceRow < 0)
    ) {
      throw invalid('INVALID_RECORD', 'sourceRow must be a non-negative integer or null');
    }
    if (!Array.isArray(payload.tags)) throw invalid('INVALID_RECORD', 'tags must be an array');
    var seen = {};
    for (var i = 0; i < payload.tags.length; i++) {
      var assignment = payload.tags[i];
      if (!isPlainObject(assignment)) throw invalid('INVALID_RECORD', 'tag assignment must be an object');
      Object.keys(assignment).forEach(function (key) {
        if (key !== 'tagId' && key !== 'source' && key !== 'createdAt') {
          throw invalid('INVALID_RECORD', 'Unknown tag assignment field ' + key);
        }
      });
      if (!isRecordId(assignment.tagId)) {
        throw invalid('INVALID_RECORD', 'tag assignment tagId must be a record id');
      }
      if (assignment.source !== 'rule' && assignment.source !== 'manual') {
        throw invalid('INVALID_RECORD', 'tag assignment source must be rule or manual');
      }
      if (!isIsoTimestamp(assignment.createdAt)) {
        throw invalid('INVALID_RECORD', 'tag assignment createdAt must be an ISO timestamp');
      }
      if (seen[assignment.tagId]) {
        throw invalid('INVALID_RECORD', 'duplicate tag assignment for ' + assignment.tagId);
      }
      seen[assignment.tagId] = true;
    }
    if (!isIsoTimestamp(payload.createdAt)) {
      throw invalid('INVALID_RECORD', 'createdAt must be an ISO timestamp');
    }
  }

  function validateRedactionRule(payload, options) {
    checkKeys(payload, [
      'v',
      'kind',
      'match',
      'pattern',
      'caseSensitive',
      'flags',
      'replacement',
      'position',
      'createdAt',
      'updatedAt',
    ]);
    if (typeof payload.caseSensitive !== 'boolean') {
      throw invalid('INVALID_RECORD', 'caseSensitive must be a boolean');
    }
    if (!Number.isInteger(payload.position) || payload.position < 0) {
      throw invalid('INVALID_RECORD', 'position must be a non-negative integer');
    }
    if (!isIsoTimestamp(payload.createdAt)) {
      throw invalid('INVALID_RECORD', 'createdAt must be an ISO timestamp');
    }
    if (!isIsoTimestamp(payload.updatedAt)) {
      throw invalid('INVALID_RECORD', 'updatedAt must be an ISO timestamp');
    }
    var ruleId = options && options.id && String(options.id).length <= 64 ? String(options.id) : 'record';
    var validation = redaction.validateRule({
      id: ruleId,
      match: payload.match,
      pattern: payload.pattern,
      caseSensitive: payload.caseSensitive,
      flags: payload.flags === undefined ? null : payload.flags,
      replacement: payload.replacement,
    });
    if (!validation.ok) throw invalid(validation.code, validation.message);
  }

  function validateAccountSettings(payload) {
    checkKeys(payload, ['v', 'kind', 'currency', 'idleTimeoutMinutes', 'updatedAt']);
    if (typeof payload.currency !== 'string' || ACCOUNT_CURRENCIES.indexOf(payload.currency) === -1) {
      throw invalid(
        'INVALID_RECORD',
        'currency must be one of ' + ACCOUNT_CURRENCIES.join(', ')
      );
    }
    var idle = payload.idleTimeoutMinutes;
    var idleValid =
      idle === null ||
      (typeof idle === 'number' && Number.isInteger(idle) && IDLE_TIMEOUT_OPTIONS.indexOf(idle) !== -1);
    if (!idleValid) {
      throw invalid(
        'INVALID_RECORD',
        'idleTimeoutMinutes must be null or one of ' + IDLE_TIMEOUT_OPTIONS.join(', ')
      );
    }
    if (!isIsoTimestamp(payload.updatedAt)) {
      throw invalid('INVALID_RECORD', 'updatedAt must be an ISO timestamp');
    }
  }

  function validateImportBatch(payload) {
    checkKeys(
      payload,
      [
        'v',
        'kind',
        'filename',
        'byteSize',
        'encoding',
        'status',
        'rowCount',
        'importedCount',
        'duplicateCount',
        'errorCount',
        'options',
        'warnings',
        'createdAt',
      ],
      ['committedAt']
    );
    requireString(payload.filename, 'filename', 1, 255);
    ['byteSize', 'rowCount', 'importedCount', 'duplicateCount', 'errorCount'].forEach(function (field) {
      if (!Number.isInteger(payload[field]) || payload[field] < 0) {
        throw invalid('INVALID_RECORD', field + ' must be a non-negative integer');
      }
    });
    if (typeof payload.encoding !== 'string' || payload.encoding.trim() === '') {
      throw invalid('INVALID_RECORD', 'encoding must be a non-empty string');
    }
    if (payload.status !== 'committed' && payload.status !== 'discarded') {
      throw invalid('INVALID_RECORD', 'status must be committed or discarded');
    }
    if (!isPlainObject(payload.options)) {
      throw invalid('INVALID_RECORD', 'options must be an object');
    }
    if (!Array.isArray(payload.warnings)) {
      throw invalid('INVALID_RECORD', 'warnings must be an array');
    }
    if (!isIsoTimestamp(payload.createdAt)) {
      throw invalid('INVALID_RECORD', 'createdAt must be an ISO timestamp');
    }
    if (
      payload.committedAt !== undefined &&
      payload.committedAt !== null &&
      !isIsoTimestamp(payload.committedAt)
    ) {
      throw invalid('INVALID_RECORD', 'committedAt must be an ISO timestamp or null');
    }
  }

  /**
   * Validate a single decrypted record payload.
   * @param {string|object} kind
   * @param {object} [payload]
   * @param {{id?: string}|string} [options]
   * @returns {true}
   */
  function validateRecord(kind, payload, options) {
    if (isPlainObject(kind) && payload === undefined) {
      payload = kind;
      kind = payload.kind;
    }
    var opts = typeof options === 'string' ? { id: options } : options || {};
    if (!isPlainObject(payload)) throw invalid('INVALID_RECORD', 'Record payload must be an object');
    if (recordKinds.indexOf(kind) === -1) throw invalid('INVALID_KIND', 'Unknown record kind');
    var expectedVersion = opts.version !== undefined ? opts.version : RECORD_FORMAT_VERSION;
    if (payload.v !== expectedVersion) {
      throw invalid('INVALID_RECORD', 'Unsupported record format version');
    }
    if (payload.kind !== kind) {
      throw invalid('INVALID_RECORD', 'Record kind mismatch');
    }
    switch (kind) {
      case 'tag':
        validateTag(payload);
        break;
      case 'tag_rule':
        validateTagRule(payload);
        break;
      case 'transaction':
        validateTransaction(payload);
        break;
      case 'redaction_rule':
        validateRedactionRule(payload, opts);
        break;
      case 'import_batch':
        validateImportBatch(payload);
        break;
      case 'account_settings':
        validateAccountSettings(payload);
        break;
      default:
        throw invalid('INVALID_KIND', 'Unknown record kind');
    }
    return true;
  }

  /**
   * @param {unknown} input
   * @returns {Array<{id: string, payload: object}>}
   */
  function normalizeRecords(input) {
    var entries = [];
    if (Array.isArray(input)) {
      input.forEach(function (item) {
        if (!isPlainObject(item)) throw invalid('DATA_CORRUPT', 'Invalid record entry');
        if (isPlainObject(item.payload)) {
          entries.push({ id: item.id, payload: item.payload });
        } else {
          var payload = Object.assign({}, item);
          var id = payload.id;
          delete payload.id;
          entries.push({ id: id, payload: payload });
        }
      });
      return entries;
    }
    if (typeof Map !== 'undefined' && input instanceof Map) {
      input.forEach(function (value, id) {
        var payload = isPlainObject(value && value.payload) ? value.payload : value;
        entries.push({ id: id, payload: payload });
      });
      return entries;
    }
    if (input && typeof input === 'object') {
      Object.keys(input).forEach(function (id) {
        var value = input[id];
        var payload = isPlainObject(value && value.payload) ? value.payload : value;
        entries.push({ id: id, payload: payload });
      });
      return entries;
    }
    throw invalid('DATA_CORRUPT', 'Invalid record set');
  }

  /**
   * Validate every record and all cross-record references.
   * @param {Array<{id: string, payload: object}>|Record<string, object>} records
   * @returns {true}
   */
  function validateAll(records, options) {
    var entries = normalizeRecords(records);
    var expectedVersion = options && options.version !== undefined ? options.version : RECORD_FORMAT_VERSION;
    var ids = {};
    var tags = {};
    var tagNames = {};
    var batches = {};
    var positions = {};
    var accountSettingsCount = 0;

    entries.forEach(function (entry) {
      if (!isRecordId(entry.id)) throw invalid('DATA_CORRUPT', 'Invalid record id');
      if (ids[entry.id]) throw invalid('DATA_CORRUPT', 'Duplicate record id');
      ids[entry.id] = true;
      try {
        validateRecord(entry.payload.kind, entry.payload, { id: entry.id, version: expectedVersion });
      } catch (err) {
        throw invalid('DATA_CORRUPT', 'Invalid record payload: ' + (err && err.message ? err.message : String(err)));
      }
    });

    entries.forEach(function (entry) {
      var payload = entry.payload;
      if (payload.kind === 'tag') {
        var key = String(payload.name).trim().toLowerCase();
        if (tagNames[key]) throw invalid('DATA_CORRUPT', 'Duplicate tag name: ' + payload.name);
        tagNames[key] = true;
        tags[entry.id] = payload;
      }
      if (payload.kind === 'import_batch') batches[entry.id] = payload;
      if (payload.kind === 'account_settings') {
        accountSettingsCount += 1;
        if (accountSettingsCount > 1) {
          throw invalid('DATA_CORRUPT', 'Multiple account settings records');
        }
      }
      if (payload.kind === 'redaction_rule') {
        var posKey = String(payload.position);
        if (positions[posKey]) throw invalid('DATA_CORRUPT', 'Duplicate redaction rule position');
        positions[posKey] = true;
      }
    });

    entries.forEach(function (entry) {
      var payload = entry.payload;
      if (payload.kind === 'tag_rule') {
        if (!tags[payload.tagId]) throw invalid('DATA_CORRUPT', 'Rule references a missing tag');
      }
      if (payload.kind === 'transaction') {
        (payload.tags || []).forEach(function (assignment) {
          if (!tags[assignment.tagId]) throw invalid('DATA_CORRUPT', 'Transaction references a missing tag');
        });
        if (payload.importBatchId && !batches[payload.importBatchId]) {
          throw invalid('DATA_CORRUPT', 'Transaction references a missing import batch');
        }
      }
    });

    return true;
  }

  return {
    RECORD_FORMAT_VERSION: RECORD_FORMAT_VERSION,
    recordKinds: recordKinds,
    validateRecord: validateRecord,
    validateAll: validateAll,
  };
});
