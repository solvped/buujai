/**
 * Legacy (plaintext tables + v2 redaction vault) -> v3 encrypted record mapping.
 * Pure mapping used by the vault migration flow; no network/server calls.
 */
define(['./crypto', './redaction', './records', './import', './upgrades'], function (crypto, redaction, records, importUtil, upgrades) {
  'use strict';

  var FINGERPRINT_RE = /^[0-9a-f]{64}$/;

  function idKey(id) {
    return String(id);
  }

  function newId(used) {
    var id;
    do {
      id = crypto.generateRecordId();
    } while (used[id]);
    used[id] = true;
    return id;
  }

  /**
   * Decrypt and validate the legacy v2 redaction vault rules.
   * @param {object|null} rv
   * @param {string} password
   * @returns {Promise<{rules: Array<object>, skipped: boolean}>}
   */
  function decryptLegacyRules(rv, password) {
    if (!rv) return Promise.resolve({ rules: [], skipped: false });
    return crypto
      .legacyDeriveKey(password, rv.salt, rv.iterations)
      .then(function (key) {
        return crypto.decryptJson({ iv: rv.iv, ciphertext: rv.ciphertext }, key);
      })
      .then(function (payload) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.version !== 2) {
          throw new Error('Invalid legacy redaction vault payload');
        }
        if (!Array.isArray(payload.rules)) throw new Error('Invalid legacy redaction rules');
        var seen = {};
        var out = [];
        for (var i = 0; i < payload.rules.length; i++) {
          var rule = payload.rules[i];
          var validation = redaction.validateRule(rule);
          if (!validation.ok) throw new Error(validation.message || 'Invalid legacy redaction rule');
          if (seen[rule.id]) throw new Error('Duplicate legacy redaction rule id');
          seen[rule.id] = true;
          out.push({
            match: rule.match,
            pattern: rule.pattern,
            caseSensitive: rule.caseSensitive === true,
            flags: rule.flags === undefined ? null : rule.flags,
            replacement: rule.replacement,
          });
        }
        return { rules: out, skipped: false };
      })
      .catch(function () {
        return { rules: [], skipped: true };
      });
  }

  /**
   * Map a legacy snapshot into validated v3 record payloads with fresh ids.
   * @param {object} exportData legacy snapshot from GET /api/migration/export
   * @param {string} password account password (for the v2 redaction vault)
   * @param {string} [now]
   * @returns {Promise<{records: Array<{id: string, payload: object}>, legacyRulesSkipped: boolean}>}
   */
  function mapLegacySnapshot(exportData, password, now) {
    var data = exportData || {};
    var stamp = now || new Date().toISOString();
    var used = {};
    var tagMap = {};
    var batchMap = {};
    /** @type {Array<{id: string, payload: object}>} */
    var mapped = [];

    (data.tags || []).forEach(function (tag) {
      var id = newId(used);
      tagMap[idKey(tag.id)] = id;
      mapped.push({
        id: id,
        payload: {
          v: upgrades.CURRENT_RECORD_VERSION,
          kind: 'tag',
          name: tag.name,
          color: tag.color || '#6c757d',
          createdAt: tag.createdAt || stamp,
        },
      });
    });

    (data.importBatches || []).forEach(function (batch) {
      var id = newId(used);
      batchMap[idKey(batch.id)] = id;
      var status = batch.status === 'committed' ? 'committed' : 'discarded';
      var payload = {
        v: upgrades.CURRENT_RECORD_VERSION,
        kind: 'import_batch',
        filename: batch.filename,
        byteSize: Number.isInteger(batch.byteSize) ? batch.byteSize : 0,
        encoding: batch.encoding || 'utf-8',
        status: status,
        rowCount: Number.isInteger(batch.rowCount) ? batch.rowCount : 0,
        importedCount: Number.isInteger(batch.importedCount) ? batch.importedCount : 0,
        duplicateCount: Number.isInteger(batch.duplicateCount) ? batch.duplicateCount : 0,
        errorCount: Number.isInteger(batch.errorCount) ? batch.errorCount : 0,
        options: batch.options && typeof batch.options === 'object' && !Array.isArray(batch.options) ? batch.options : {},
        warnings: Array.isArray(batch.warnings) ? batch.warnings : [],
        createdAt: batch.createdAt || stamp,
      };
      if (batch.committedAt !== undefined && batch.committedAt !== null) {
        payload.committedAt = batch.committedAt;
      }
      mapped.push({ id: id, payload: payload });
    });

    (data.tagRules || []).forEach(function (rule) {
      var id = newId(used);
      var tagId = tagMap[idKey(rule.tagId)];
      mapped.push({
        id: id,
        payload: {
          v: upgrades.CURRENT_RECORD_VERSION,
          kind: 'tag_rule',
          tagId: tagId,
          match: rule.match,
          pattern: rule.pattern,
          flags: rule.flags === undefined ? null : rule.flags,
          caseSensitive: rule.caseSensitive === true || rule.caseSensitive === 1,
          priority: Number.isInteger(rule.priority) ? rule.priority : 100,
          enabled: rule.enabled === true || rule.enabled === 1,
          createdAt: rule.createdAt || stamp,
          updatedAt: rule.updatedAt || rule.createdAt || stamp,
        },
      });
    });

    var txChain = Promise.resolve();
    (data.transactions || []).forEach(function (tx) {
      txChain = txChain.then(function () {
        var id = newId(used);
        var ledgerTags = [];
        (tx.tags || []).forEach(function (assignment) {
          var mappedTagId = tagMap[idKey(assignment.tagId)];
          if (!mappedTagId) return;
          if (
            ledgerTags.some(function (existing) {
              return existing.tagId === mappedTagId;
            })
          ) {
            return;
          }
          ledgerTags.push({
            tagId: mappedTagId,
            source: assignment.source === 'manual' ? 'manual' : 'rule',
            createdAt: assignment.createdAt || stamp,
          });
        });
        var importBatchId =
          tx.importBatchId === undefined || tx.importBatchId === null
            ? null
            : batchMap[idKey(tx.importBatchId)] || null;
        var fingerprint = typeof tx.fingerprint === 'string' && FINGERPRINT_RE.test(tx.fingerprint)
          ? tx.fingerprint
          : null;
        var ready = fingerprint
          ? Promise.resolve(fingerprint)
          : importUtil.fingerprint({
              occurredOn: tx.occurredOn,
              title: tx.title,
              amountMinor: tx.amountMinor,
              currency: tx.currency,
            });
        return ready.then(function (fp) {
          mapped.push({
            id: id,
            payload: {
              v: upgrades.CURRENT_RECORD_VERSION,
              kind: 'transaction',
              occurredOn: tx.occurredOn,
              title: tx.title,
              amountMinor: tx.amountMinor,
              currency: tx.currency,
              comment: '',
              fingerprint: fp,
              source: tx.source === 'manual' ? 'manual' : 'csv',
              importBatchId: importBatchId,
              sourceRow: tx.sourceRow === undefined ? null : tx.sourceRow,
              tags: ledgerTags,
              createdAt: tx.createdAt || stamp,
            },
          });
        });
      });
    });

    return txChain
      .then(function () {
        return decryptLegacyRules(data.redactionVault, password);
      })
      .then(function (legacy) {
        var legacyRulesSkipped = legacy.skipped;
        if (legacy.rules.length) {
          try {
            var ruleRecords = legacy.rules.map(function (rule, index) {
              var id = newId(used);
              var payload = {
                v: upgrades.CURRENT_RECORD_VERSION,
                kind: 'redaction_rule',
                match: rule.match,
                pattern: rule.pattern,
                caseSensitive: rule.caseSensitive === true,
                flags: rule.flags === undefined ? null : rule.flags,
                replacement: rule.replacement,
                position: index,
                createdAt: stamp,
                updatedAt: stamp,
              };
              records.validateRecord('redaction_rule', payload, { id: id });
              return { id: id, payload: payload };
            });
            mapped = mapped.concat(ruleRecords);
          } catch (err) {
            legacyRulesSkipped = true;
            // Drop any partially allocated rules (none were added to mapped).
          }
        }
        // Migrated accounts get the default account settings record (CAD / 30).
        var settingsId = newId(used);
        mapped.push({
          id: settingsId,
          payload: {
            v: upgrades.CURRENT_RECORD_VERSION,
            kind: 'account_settings',
            currency: 'CAD',
            idleTimeoutMinutes: 30,
            updatedAt: stamp,
          },
        });
        records.validateAll(mapped);
        return { records: mapped, legacyRulesSkipped: legacyRulesSkipped };
      });
  }

  return {
    decryptLegacyRules: decryptLegacyRules,
    mapLegacySnapshot: mapLegacySnapshot,
  };
});
