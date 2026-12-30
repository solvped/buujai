/**
 * Pure client-side data export/import helpers (`043`).
 *
 * Builds the transactions CSV export and the full JSON backup, validates a
 * backup strictly, and plans the merge-only restore (new tags/transactions/
 * rules + one import batch) as plain record puts. No DOM, storage or network
 * access lives here.
 */
define([
  './import',
  './money',
  './format',
  './records',
  './redaction',
  './tag-rules',
  './crypto',
  './upgrades',
], function (importUtil, money, format, records, redaction, tagRules, crypto, upgrades) {
  'use strict';

  var EXPORT_CSV_HEADERS = ['date', 'title', 'amount', 'comment', 'tags'];
  var BACKUP_FORMAT = 'buujai-backup';
  var BACKUP_VERSION = 1;
  var MAX_DATA_IMPORT_BYTES = 26214400;
  var MAX_DATA_IMPORT_TRANSACTIONS = 50000;
  var MAX_DATA_IMPORT_TAGS = 10000;
  var MAX_DATA_IMPORT_RULES = 10000;
  var PREVIEW_ROW_LIMIT = 20;
  var DEFAULT_TAG_COLOR = '#6c757d';

  var COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var PLACEHOLDER_RECORD_ID = '00000000000000000000000000000000';
  var VALIDATION_STAMP = '2000-01-01T00:00:00.000Z';

  /** @type {WeakSet<object>} */
  var validatedBackups = new WeakSet();

  /** @param {string} code @param {string} message @returns {Error & {code: string}} */
  function backupError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  /** @param {string} message @returns {Error & {code: string}} */
  function invalidBackup(message) {
    return backupError('INVALID_BACKUP', 'Invalid backup file: ' + message);
  }

  /** @param {unknown} value @returns {boolean} */
  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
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

  /** @param {unknown} value @returns {string} */
  function compareStrings(a, b) {
    var sa = String(a == null ? '' : a);
    var sb = String(b == null ? '' : b);
    if (sa < sb) return -1;
    if (sa > sb) return 1;
    return 0;
  }

  /** @param {unknown} now @returns {Date} */
  function toDate(now) {
    if (now instanceof Date) return Number.isNaN(now.getTime()) ? new Date() : now;
    if (now === undefined || now === null || now === '') return new Date();
    var date = new Date(now);
    return Number.isNaN(date.getTime()) ? new Date() : date;
  }

  /** @param {Date} date @returns {string} */
  function utcDateStamp(date) {
    function pad(value) {
      return String(value).padStart(2, '0');
    }
    return (
      date.getUTCFullYear() +
      '-' +
      pad(date.getUTCMonth() + 1) +
      '-' +
      pad(date.getUTCDate())
    );
  }

  /** @param {unknown} value @returns {string} */
  function csvQuote(value) {
    var text = String(value == null ? '' : value);
    if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  /** @param {object} a @param {object} b @returns {number} */
  function compareTags(a, b) {
    return (
      compareStrings(String(a.name).toLowerCase(), String(b.name).toLowerCase()) ||
      compareStrings(a.name, b.name) ||
      compareStrings(a.id, b.id)
    );
  }

  /** @param {object} a @param {object} b @returns {number} */
  function compareTransactions(a, b) {
    return (
      compareStrings(a.occurredOn, b.occurredOn) ||
      compareStrings(a.createdAt, b.createdAt) ||
      compareStrings(a.id, b.id)
    );
  }

  /**
   * Build the transactions CSV export.
   * @param {{transactions?: Array<object>, tags?: Array<object>, currency?: string, now?: Date|string}} opts
   * @returns {{filename: string, text: string, count: number}}
   */
  function buildExportCsv(opts) {
    var options = opts || {};
    var transactions = Array.isArray(options.transactions) ? options.transactions.slice() : [];
    var tags = Array.isArray(options.tags) ? options.tags.slice() : [];
    var currency = format.isSupportedCurrency(options.currency) ? options.currency : format.DEFAULT_CURRENCY;
    var now = toDate(options.now);

    var tagById = new Map();
    tags.forEach(function (tag) {
      if (tag && tag.id !== undefined) tagById.set(tag.id, tag);
    });

    var sortedTransactions = transactions.slice().sort(compareTransactions);
    var lines = [EXPORT_CSV_HEADERS.join(',')];
    sortedTransactions.forEach(function (tx) {
      var assigned = [];
      var seenIds = new Set();
      (tx.tags || []).forEach(function (assignment) {
        if (!assignment) return;
        var tag = tagById.get(assignment.tagId);
        if (!tag || seenIds.has(tag.id)) return;
        seenIds.add(tag.id);
        assigned.push(tag);
      });
      assigned.sort(compareTags);
      var tagsCell = assigned
        .map(function (tag) {
          return importUtil.escapeTagName(tag.name);
        })
        .join(importUtil.TAG_SEPARATOR);
      var comment = typeof tx.comment === 'string' ? tx.comment : '';
      var fields = [
        tx.occurredOn,
        tx.title,
        money.minorToInput(tx.amountMinor, currency),
        comment,
        tagsCell,
      ];
      lines.push(
        fields
          .map(function (field) {
            return csvQuote(field);
          })
          .join(',')
      );
    });

    return {
      filename: 'buujai-transactions-' + utcDateStamp(now) + '.csv',
      text: lines.join('\r\n') + '\r\n',
      count: transactions.length,
    };
  }

  /**
   * Build the full JSON backup file.
   * @param {{transactions?: Array<object>, tags?: Array<object>, tagRules?: Array<object>, redactionRules?: Array<object>, now?: Date|string}} opts
   * @returns {{filename: string, text: string}}
   */
  function buildBackupJson(opts) {
    var options = opts || {};
    var now = toDate(options.now);

    var tags = (Array.isArray(options.tags) ? options.tags.slice() : [])
      .sort(compareTags)
      .map(function (tag) {
        return { id: tag.id, name: tag.name, color: tag.color };
      });

    var tagRulesOut = (Array.isArray(options.tagRules) ? options.tagRules.slice() : [])
      .sort(function (a, b) {
        var pa = typeof a.priority === 'number' ? a.priority : 0;
        var pb = typeof b.priority === 'number' ? b.priority : 0;
        return pa - pb || compareStrings(a.id, b.id);
      })
      .map(function (rule) {
        return {
          tagId: tagRules.ruleTagId(rule),
          match: rule.match,
          pattern: rule.pattern,
          flags: rule.flags === undefined ? null : rule.flags,
          caseSensitive: tagRules.ruleCaseSensitive(rule),
          priority: rule.priority,
          enabled: rule.enabled === true || rule.enabled === 1,
        };
      });

    var redactionRulesOut = (Array.isArray(options.redactionRules) ? options.redactionRules.slice() : [])
      .sort(function (a, b) {
        var pa = typeof a.position === 'number' ? a.position : 0;
        var pb = typeof b.position === 'number' ? b.position : 0;
        return pa - pb || compareStrings(a.id, b.id);
      })
      .map(function (rule) {
        return {
          position: rule.position,
          match: rule.match,
          pattern: rule.pattern,
          caseSensitive: rule.caseSensitive === true,
          flags: rule.flags === undefined ? null : rule.flags,
          replacement: rule.replacement,
        };
      });

    var transactionsOut = (Array.isArray(options.transactions) ? options.transactions.slice() : [])
      .sort(compareTransactions)
      .map(function (tx) {
        return {
          occurredOn: tx.occurredOn,
          title: tx.title,
          amountMinor: tx.amountMinor,
          comment: typeof tx.comment === 'string' ? tx.comment : '',
          tags: (tx.tags || []).map(function (assignment) {
            return assignment && assignment.tagId;
          }),
        };
      });

    var payload = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: now.toISOString(),
      tags: tags,
      tagRules: tagRulesOut,
      redactionRules: redactionRulesOut,
      transactions: transactionsOut,
    };

    return {
      filename: 'buujai-backup-' + utcDateStamp(now) + '.json',
      text: JSON.stringify(payload, null, 2) + '\n',
    };
  }

  // -------------------------------------------------------------------------
  // strict backup validation
  // -------------------------------------------------------------------------

  /**
   * @param {object} obj
   * @param {string} field
   * @param {string} label
   * @returns {unknown}
   */
  function requireField(obj, field, label) {
    if (!Object.prototype.hasOwnProperty.call(obj, field)) {
      throw invalidBackup(label + '.' + field + ' is required');
    }
    return obj[field];
  }

  /**
   * @param {string} section
   * @param {number} index
   * @param {string|null} field
   * @param {string} code
   * @param {string} message
   * @returns {Error & {code: string}}
   */
  function sectionError(section, index, field, code, message) {
    var label = section + '[' + (index + 1) + ']' + (field ? '.' + field : '');
    return backupError(code || 'INVALID_BACKUP', 'Invalid backup file: ' + label + ': ' + message);
  }

  /**
   * @param {object} obj
   * @param {string[]} fields
   * @param {string} section
   * @param {number} index
   */
  function requireFields(obj, fields, section, index) {
    var label = section + '[' + (index + 1) + ']';
    fields.forEach(function (field) {
      requireField(obj, field, label);
    });
  }

  /** @param {string} message @returns {string|null} */
  function ruleFieldFromMessage(message) {
    var text = String(message || '');
    if (/tagId/i.test(text)) return 'tagId';
    if (/caseSensitive/i.test(text)) return 'caseSensitive';
    if (/priority/i.test(text)) return 'priority';
    if (/enabled/i.test(text)) return 'enabled';
    if (/flags|flag/i.test(text)) return 'flags';
    if (/pattern|regular expression/i.test(text)) return 'pattern';
    if (/match/i.test(text)) return 'match';
    return null;
  }

  /** @param {object} payload @param {string} section @param {number} index */
  function validateRuleRecord(payload, section, index) {
    try {
      records.validateRecord(payload.kind, payload, { id: PLACEHOLDER_RECORD_ID });
    } catch (err) {
      var message = err && err.message ? err.message : String(err);
      var field = ruleFieldFromMessage(message);
      throw sectionError(section, index, field, err && err.code ? err.code : 'INVALID_BACKUP', message);
    }
  }

  /**
   * Strictly validate a parsed backup object. Unknown fields on known objects
   * are ignored; any schema error rejects the whole file.
   * @param {unknown} value
   * @returns {object} normalised backup model
   */
  function validateBackup(value) {
    if (!isPlainObject(value)) throw invalidBackup('file must be a JSON object');
    if (value.format !== BACKUP_FORMAT) {
      throw invalidBackup('format must be "' + BACKUP_FORMAT + '"');
    }
    if (value.version !== BACKUP_VERSION) {
      throw invalidBackup('version must be ' + BACKUP_VERSION);
    }
    ['tags', 'tagRules', 'redactionRules', 'transactions'].forEach(function (section) {
      if (!Array.isArray(value[section])) throw invalidBackup(section + ' must be an array');
    });

    var caps = [
      ['tags', MAX_DATA_IMPORT_TAGS],
      ['tagRules', MAX_DATA_IMPORT_RULES],
      ['redactionRules', MAX_DATA_IMPORT_RULES],
      ['transactions', MAX_DATA_IMPORT_TRANSACTIONS],
    ];
    caps.forEach(function (entry) {
      if (value[entry[0]].length > entry[1]) {
        throw backupError(
          'IMPORT_TOO_LARGE',
          'Invalid backup file: ' + entry[0] + ' exceeds ' + entry[1] + ' entries'
        );
      }
    });

    var tagIds = new Set();
    var tagNames = new Set();
    var tags = value.tags.map(function (item, index) {
      var label = 'tags[' + (index + 1) + ']';
      if (!isPlainObject(item)) throw invalidBackup(label + ' must be an object');
      var id = requireField(item, 'id', label);
      if (typeof id !== 'string' || id.length < 1 || id.length > 64) {
        throw invalidBackup(label + '.id must be a non-empty string of at most 64 characters');
      }
      if (tagIds.has(id)) throw invalidBackup(label + '.id duplicates another tag id');
      var rawName = requireField(item, 'name', label);
      if (typeof rawName !== 'string') throw invalidBackup(label + '.name must be a string');
      var name = rawName.trim();
      if (name.length < 1) throw invalidBackup(label + '.name is required');
      if (name.length > 64) throw invalidBackup(label + '.name is too long');
      var nameKey = name.toLowerCase();
      if (tagNames.has(nameKey)) throw invalidBackup(label + '.name duplicates another tag name');
      var color = requireField(item, 'color', label);
      if (typeof color !== 'string' || !COLOR_RE.test(color)) {
        throw invalidBackup(label + '.color must be a #RRGGBB hex value');
      }
      tagIds.add(id);
      tagNames.add(nameKey);
      return { id: id, name: name, color: color };
    });

    var tagRulesOut = value.tagRules.map(function (item, index) {
      var label = 'tagRules[' + (index + 1) + ']';
      if (!isPlainObject(item)) throw invalidBackup(label + ' must be an object');
      requireFields(
        item,
        ['tagId', 'match', 'pattern', 'flags', 'caseSensitive', 'priority', 'enabled'],
        'tagRules',
        index
      );
      if (typeof item.tagId !== 'string' || !tagIds.has(item.tagId)) {
        throw invalidBackup(label + '.tagId references an unknown tag');
      }
      var flags = item.flags === undefined ? null : item.flags;
      validateRuleRecord(
        {
          v: upgrades.CURRENT_RECORD_VERSION,
          kind: 'tag_rule',
          tagId: PLACEHOLDER_RECORD_ID,
          match: item.match,
          pattern: item.pattern,
          flags: flags,
          caseSensitive: item.caseSensitive,
          priority: item.priority,
          enabled: item.enabled,
          createdAt: VALIDATION_STAMP,
          updatedAt: VALIDATION_STAMP,
        },
        'tagRules',
        index
      );
      return {
        tagId: item.tagId,
        match: item.match,
        pattern: item.pattern,
        flags: flags,
        caseSensitive: item.caseSensitive === true,
        priority: item.priority,
        enabled: item.enabled === true,
      };
    });

    var positions = new Set();
    var redactionRulesOut = value.redactionRules.map(function (item, index) {
      var label = 'redactionRules[' + (index + 1) + ']';
      if (!isPlainObject(item)) throw invalidBackup(label + ' must be an object');
      requireFields(
        item,
        ['position', 'match', 'pattern', 'caseSensitive', 'flags', 'replacement'],
        'redactionRules',
        index
      );
      if (!Number.isInteger(item.position) || item.position < 0) {
        throw invalidBackup(label + '.position must be a non-negative integer');
      }
      if (positions.has(item.position)) {
        throw invalidBackup(label + '.position is duplicated');
      }
      var flags = item.flags === undefined ? null : item.flags;
      if (flags !== null && typeof flags !== 'string') {
        throw invalidBackup(label + '.flags must be a string or null');
      }
      var precheck = redaction.validateRule({
        id: 'backup',
        match: item.match,
        pattern: item.pattern,
        caseSensitive: item.caseSensitive,
        flags: flags,
        replacement: item.replacement,
      });
      if (!precheck.ok) {
        var fieldByCode = {
          INVALID_MATCH: 'match',
          INVALID_PATTERN: 'pattern',
          UNSUPPORTED_FLAG: 'flags',
          INVALID_REGEX: 'pattern',
          INVALID_REPLACEMENT: 'replacement',
        };
        throw sectionError(
          'redactionRules',
          index,
          fieldByCode[precheck.code] || null,
          precheck.code,
          precheck.message
        );
      }
      validateRuleRecord(
        {
          v: upgrades.CURRENT_RECORD_VERSION,
          kind: 'redaction_rule',
          match: item.match,
          pattern: item.pattern,
          caseSensitive: item.caseSensitive,
          flags: flags,
          replacement: item.replacement,
          position: item.position,
          createdAt: VALIDATION_STAMP,
          updatedAt: VALIDATION_STAMP,
        },
        'redactionRules',
        index
      );
      positions.add(item.position);
      return {
        position: item.position,
        match: item.match,
        pattern: item.pattern,
        caseSensitive: item.caseSensitive === true,
        flags: flags,
        replacement: item.replacement,
      };
    });

    var transactionsOut = value.transactions.map(function (item, index) {
      var label = 'transactions[' + (index + 1) + ']';
      if (!isPlainObject(item)) throw invalidBackup(label + ' must be an object');
      requireFields(item, ['occurredOn', 'title', 'amountMinor', 'comment', 'tags'], 'transactions', index);
      if (!isIsoDate(item.occurredOn)) {
        throw invalidBackup(label + '.occurredOn must be a valid ISO date');
      }
      if (typeof item.title !== 'string') throw invalidBackup(label + '.title must be a string');
      var title = item.title.trim();
      if (title.length < 1) throw invalidBackup(label + '.title is required');
      if (title.length > 512) throw invalidBackup(label + '.title is too long');
      if (!Number.isSafeInteger(item.amountMinor)) {
        throw invalidBackup(label + '.amountMinor must be a safe integer');
      }
      if (typeof item.comment !== 'string') throw invalidBackup(label + '.comment must be a string');
      if (item.comment.length > importUtil.MAX_COMMENT_LENGTH) {
        throw invalidBackup(label + '.comment is too long');
      }
      var comment = importUtil.normalizeComment(item.comment);
      if (comment.length > importUtil.MAX_COMMENT_LENGTH) {
        throw invalidBackup(label + '.comment is too long');
      }
      if (!Array.isArray(item.tags)) throw invalidBackup(label + '.tags must be an array');
      var seenTags = new Set();
      item.tags.forEach(function (tagId, tagIndex) {
        var tagLabel = label + '.tags[' + (tagIndex + 1) + ']';
        if (typeof tagId !== 'string' || !tagIds.has(tagId)) {
          throw invalidBackup(tagLabel + ' references an unknown tag');
        }
        if (seenTags.has(tagId)) throw invalidBackup(tagLabel + ' is duplicated');
        seenTags.add(tagId);
      });
      return {
        occurredOn: item.occurredOn,
        title: title,
        amountMinor: item.amountMinor,
        comment: comment,
        tags: item.tags.slice(),
      };
    });

    var result = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : null,
      tags: tags,
      tagRules: tagRulesOut,
      redactionRules: redactionRulesOut,
      transactions: transactionsOut,
    };
    validatedBackups.add(result);
    return result;
  }

  /**
   * Parse and validate backup JSON text.
   * @param {string} text
   * @returns {object} normalised backup model
   */
  function parseBackupFile(text) {
    if (typeof text !== 'string' || text.trim() === '') {
      throw invalidBackup('file is empty');
    }
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw invalidBackup('file is not valid JSON');
    }
    return validateBackup(parsed);
  }

  /** @param {string} name @returns {string} */
  function sanitizeFilename(name) {
    var base = String(name == null ? '' : name)
      .replace(/^.*[\\/]/, '')
      .trim();
    if (!base) base = 'backup.json';
    return base.slice(0, 255);
  }

  // -------------------------------------------------------------------------
  // merge planning
  // -------------------------------------------------------------------------

  /**
   * @param {string|null|undefined} tagId
   * @param {string} match
   * @param {string} pattern
   * @param {string|null|undefined} flags
   * @param {boolean} caseSensitive
   * @returns {string}
   */
  function tagRuleKey(tagId, match, pattern, flags, caseSensitive) {
    return JSON.stringify([tagId, match, pattern, flags == null ? null : flags, caseSensitive === true]);
  }

  /**
   * @param {string} match
   * @param {string} pattern
   * @param {boolean} caseSensitive
   * @param {string|null|undefined} flags
   * @param {string} replacement
   * @returns {string}
   */
  function redactionRuleKey(match, pattern, caseSensitive, flags, replacement) {
    return JSON.stringify([
      match,
      pattern,
      caseSensitive === true,
      flags == null ? null : flags,
      replacement,
    ]);
  }

  /**
   * Build the merge-only restore plan for a validated backup.
   * @param {object|string} input validated backup model, raw backup object or JSON text
   * @param {{
   *   existingTags?: Array<object>,
   *   existingTagRules?: Array<object>,
   *   existingRedactionRules?: Array<object>,
   *   currency?: string,
   *   now?: string,
   *   filename?: string,
   *   byteSize?: number,
   *   encoding?: string,
   *   text?: string,
   *   newId?: () => string
   * }} [opts]
   * @returns {Promise<object>}
   */
  async function planBackupImport(input, opts) {
    var options = opts || {};
    var backup = validatedBackups.has(input)
      ? input
      : typeof input === 'string'
        ? parseBackupFile(input)
        : validateBackup(input);

    var rawNow = options.now;
    var now =
      rawNow instanceof Date
        ? rawNow.toISOString()
        : typeof rawNow === 'string' && rawNow
          ? rawNow
          : new Date().toISOString();
    var newId = typeof options.newId === 'function' ? options.newId : crypto.generateRecordId;
    var currency = format.isSupportedCurrency(options.currency) ? options.currency : format.DEFAULT_CURRENCY;
    var existingTags = Array.isArray(options.existingTags) ? options.existingTags : [];
    var existingTagRules = Array.isArray(options.existingTagRules) ? options.existingTagRules : [];
    var existingRedactionRules = Array.isArray(options.existingRedactionRules)
      ? options.existingRedactionRules
      : [];
    var recordVersion = upgrades.CURRENT_RECORD_VERSION;
    var puts = [];

    // Snapshot existing tags by trimmed lowercased name (same as validateAll).
    var existingByKey = new Map();
    var targetTagNames = new Map();
    existingTags.forEach(function (tag) {
      var key = String(tag.name == null ? '' : tag.name).trim().toLowerCase();
      if (key && !existingByKey.has(key)) existingByKey.set(key, tag);
      if (!targetTagNames.has(tag.id)) targetTagNames.set(tag.id, tag.name);
    });

    var backupTagToTarget = new Map();
    var createdTags = 0;
    backup.tags.forEach(function (tag) {
      var key = tag.name.trim().toLowerCase();
      var existing = existingByKey.get(key);
      var targetId;
      if (existing) {
        targetId = existing.id;
      } else {
        targetId = newId();
        puts.push({
          id: targetId,
          kind: 'tag',
          payload: {
            v: recordVersion,
            kind: 'tag',
            name: tag.name,
            color: tag.color,
            createdAt: now,
          },
        });
        existingByKey.set(key, { id: targetId, name: tag.name, color: tag.color });
        targetTagNames.set(targetId, tag.name);
        createdTags += 1;
      }
      backupTagToTarget.set(tag.id, targetId);
    });
    var reusedTags = backup.tags.length - createdTags;

    var batchId = newId();
    var transactionCount = backup.transactions.length;

    // Fingerprints use the current account currency; chunk WebCrypto calls.
    var fingerprints = new Array(transactionCount);
    var concurrency = 32;
    for (var start = 0; start < transactionCount; start += concurrency) {
      var chunk = backup.transactions.slice(start, start + concurrency);
      var computed = await Promise.all(
        chunk.map(function (tx) {
          return importUtil.fingerprint({
            occurredOn: tx.occurredOn,
            title: tx.title.trim(),
            amountMinor: tx.amountMinor,
            currency: currency,
          });
        })
      );
      for (var c = 0; c < computed.length; c++) fingerprints[start + c] = computed[c];
    }

    var previewTransactions = [];
    for (var t = 0; t < transactionCount; t++) {
      var tx = backup.transactions[t];
      var title = tx.title.trim();
      var comment = importUtil.normalizeComment(tx.comment);
      var targetTagIds = tx.tags.map(function (backupTagId) {
        return backupTagToTarget.get(backupTagId);
      });
      var assignments = targetTagIds.map(function (tagId) {
        return { tagId: tagId, source: 'manual', createdAt: now };
      });
      puts.push({
        id: newId(),
        kind: 'transaction',
        payload: {
          v: recordVersion,
          kind: 'transaction',
          occurredOn: tx.occurredOn,
          title: title,
          amountMinor: tx.amountMinor,
          currency: currency,
          comment: comment,
          fingerprint: fingerprints[t],
          source: 'manual',
          importBatchId: batchId,
          sourceRow: null,
          tags: assignments,
          createdAt: now,
        },
      });
      if (previewTransactions.length < PREVIEW_ROW_LIMIT) {
        previewTransactions.push({
          occurredOn: tx.occurredOn,
          title: title,
          amountMinor: tx.amountMinor,
          comment: comment,
          tags: targetTagIds.map(function (tagId) {
            return targetTagNames.get(tagId);
          }),
        });
      }
    }

    // Tagging rules: append in priority order, skip exact duplicates.
    var existingRuleKeys = new Set();
    var maxExistingPriority = null;
    existingTagRules.forEach(function (rule) {
      if (Number.isSafeInteger(rule.priority) && rule.priority >= tagRules.MIN_PRIORITY) {
        if (maxExistingPriority === null || rule.priority > maxExistingPriority) {
          maxExistingPriority = rule.priority;
        }
      }
      existingRuleKeys.add(
        tagRuleKey(
          tagRules.ruleTagId(rule),
          rule.match,
          rule.pattern,
          rule.flags === undefined ? null : rule.flags,
          tagRules.ruleCaseSensitive(rule)
        )
      );
    });
    var nextPriority =
      maxExistingPriority === null ? 100 : Math.max(100, maxExistingPriority + 100);
    var createdTagRules = 0;
    var skippedTagRules = 0;
    var sortedTagRules = backup.tagRules
      .map(function (rule, index) {
        return { rule: rule, index: index };
      })
      .sort(function (a, b) {
        return a.rule.priority - b.rule.priority || a.index - b.index;
      });
    sortedTagRules.forEach(function (entry) {
      var rule = entry.rule;
      var targetTagId = backupTagToTarget.get(rule.tagId);
      var finalFlags = rule.match === 'regex' ? (rule.flags === undefined ? null : rule.flags) : null;
      var key = tagRuleKey(targetTagId, rule.match, rule.pattern, rule.flags, rule.caseSensitive);
      if (existingRuleKeys.has(key)) {
        skippedTagRules += 1;
        return;
      }
      puts.push({
        id: newId(),
        kind: 'tag_rule',
        payload: {
          v: recordVersion,
          kind: 'tag_rule',
          tagId: targetTagId,
          match: rule.match,
          pattern: rule.pattern,
          flags: finalFlags,
          caseSensitive: rule.caseSensitive === true,
          priority: nextPriority,
          enabled: rule.enabled === true,
          createdAt: now,
          updatedAt: now,
        },
      });
      existingRuleKeys.add(key);
      nextPriority += 100;
      createdTagRules += 1;
    });

    // Redaction rules: append positions after the existing max, skip duplicates.
    var existingRedactionKeys = new Set();
    var maxExistingPosition = -1;
    existingRedactionRules.forEach(function (rule) {
      existingRedactionKeys.add(
        redactionRuleKey(
          rule.match,
          rule.pattern,
          rule.caseSensitive === true,
          rule.flags === undefined ? null : rule.flags,
          rule.replacement
        )
      );
      if (
        Number.isInteger(rule.position) &&
        rule.position >= 0 &&
        rule.position > maxExistingPosition
      ) {
        maxExistingPosition = rule.position;
      }
    });
    var nextPosition = maxExistingPosition + 1;
    var createdRedactionRules = 0;
    var skippedRedactionRules = 0;
    var sortedRedactionRules = backup.redactionRules
      .map(function (rule, index) {
        return { rule: rule, index: index };
      })
      .sort(function (a, b) {
        return a.rule.position - b.rule.position || a.index - b.index;
      });
    sortedRedactionRules.forEach(function (entry) {
      var rule = entry.rule;
      var key = redactionRuleKey(
        rule.match,
        rule.pattern,
        rule.caseSensitive,
        rule.flags,
        rule.replacement
      );
      if (existingRedactionKeys.has(key)) {
        skippedRedactionRules += 1;
        return;
      }
      puts.push({
        id: newId(),
        kind: 'redaction_rule',
        payload: {
          v: recordVersion,
          kind: 'redaction_rule',
          match: rule.match,
          pattern: rule.pattern,
          caseSensitive: rule.caseSensitive === true,
          flags: rule.flags === undefined ? null : rule.flags,
          replacement: rule.replacement,
          position: nextPosition,
          createdAt: now,
          updatedAt: now,
        },
      });
      existingRedactionKeys.add(key);
      nextPosition += 1;
      createdRedactionRules += 1;
    });

    var createdTotal =
      transactionCount + createdTags + createdTagRules + createdRedactionRules;
    var canImport = createdTotal > 0;
    if (canImport) {
      var textForSize = typeof options.text === 'string' ? options.text : '';
      var byteSize =
        Number.isInteger(options.byteSize) && options.byteSize >= 0
          ? options.byteSize
          : typeof TextEncoder !== 'undefined'
            ? new TextEncoder().encode(textForSize).length
            : 0;
      var encoding =
        typeof options.encoding === 'string' && options.encoding.trim() !== ''
          ? options.encoding
          : 'utf-8';
      puts.push({
        id: batchId,
        kind: 'import_batch',
        payload: {
          v: recordVersion,
          kind: 'import_batch',
          filename: sanitizeFilename(options.filename),
          byteSize: byteSize,
          encoding: encoding,
          status: 'committed',
          rowCount: transactionCount,
          importedCount: transactionCount,
          duplicateCount: 0,
          errorCount: 0,
          options: { format: BACKUP_FORMAT, version: BACKUP_VERSION },
          warnings: [],
          createdAt: now,
          committedAt: now,
        },
      });
    }

    var counts = {
      transactions: transactionCount,
      newTags: createdTags,
      reusedTags: reusedTags,
      newTagRules: createdTagRules,
      skippedTagRules: skippedTagRules,
      newRedactionRules: createdRedactionRules,
      skippedRedactionRules: skippedRedactionRules,
    };
    return {
      puts: puts,
      counts: counts,
      preview: { transactions: previewTransactions },
      canImport: canImport,
      createdTotal: createdTotal,
      summaryLines: [
        'Transactions to import: ' + counts.transactions,
        'New tags: ' + counts.newTags + ' (' + counts.reusedTags + ' reused)',
        'New tagging rules: ' + counts.newTagRules + ' (' + counts.skippedTagRules + ' duplicates skipped)',
        'New redaction rules: ' +
          counts.newRedactionRules +
          ' (' +
          counts.skippedRedactionRules +
          ' duplicates skipped)',
      ],
    };
  }

  return {
    EXPORT_CSV_HEADERS: EXPORT_CSV_HEADERS,
    BACKUP_FORMAT: BACKUP_FORMAT,
    BACKUP_VERSION: BACKUP_VERSION,
    MAX_DATA_IMPORT_BYTES: MAX_DATA_IMPORT_BYTES,
    MAX_DATA_IMPORT_TRANSACTIONS: MAX_DATA_IMPORT_TRANSACTIONS,
    MAX_DATA_IMPORT_TAGS: MAX_DATA_IMPORT_TAGS,
    MAX_DATA_IMPORT_RULES: MAX_DATA_IMPORT_RULES,
    PREVIEW_ROW_LIMIT: PREVIEW_ROW_LIMIT,
    DEFAULT_TAG_COLOR: DEFAULT_TAG_COLOR,
    buildExportCsv: buildExportCsv,
    buildBackupJson: buildBackupJson,
    validateBackup: validateBackup,
    parseBackupFile: parseBackupFile,
    planBackupImport: planBackupImport,
  };
});
