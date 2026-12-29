/**
 * Client-side encrypted-format upgrade chains.
 *
 * The server cannot rewrite ciphertext, so decrypted payloads carry explicit
 * format versions. Older supported versions are transformed by ordered pure
 * upgrade steps and re-encrypted before views mount; newer versions surface an
 * unsupported-format error and are never treated as corrupt or deleted.
 */
define(function () {
  'use strict';

  /** @param {string} code @param {string} message @returns {Error & {code: string}} */
  function makeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  /**
   * Append-only record upgrades: keys are the source version N, values are pure
   * `(payload, ctx) => nextPayload` transforms to version N+1.
   * @type {Record<string|number, Function>}
   */
  var RECORD_UPGRADES = {};

  /**
   * v1 -> v2: every record kind bumps its payload version; transactions gain
   * the required `comment` field (an existing string is preserved).
   * @param {object} payload
   * @returns {object}
   */
  function upgradeRecordV1ToV2(payload) {
    var next = Object.assign({}, payload);
    next.v = 2;
    if (next.kind === 'transaction') {
      next.comment = typeof payload.comment === 'string' ? payload.comment : '';
    }
    return next;
  }

  RECORD_UPGRADES[1] = upgradeRecordV1ToV2;

  /**
   * Append-only vault envelope upgrades: keys are source version N, values are
   * pure `(envelope) => nextEnvelope` transforms to version N+1.
   * @type {Record<string|number, Function>}
   */
  var VAULT_UPGRADES = {};

  /**
   * Resolve one upgrade step from an object/array map.
   * @param {any} upgrades
   * @param {number} from
   * @returns {Function|null}
   */
  function lookupStep(upgrades, from) {
    if (!upgrades) return null;
    if (Array.isArray(upgrades)) {
      for (var i = 0; i < upgrades.length; i++) {
        var entry = upgrades[i];
        if (!entry) continue;
        if (typeof entry === 'function' && i + 1 === from) return entry;
        if (typeof entry === 'object' && entry.from === from) {
          return typeof entry.up === 'function'
            ? entry.up
            : typeof entry.transform === 'function'
              ? entry.transform
              : typeof entry.apply === 'function'
                ? entry.apply
                : null;
        }
      }
      if (typeof upgrades[from] === 'function') return upgrades[from];
      if (typeof upgrades[from - 1] === 'function') return upgrades[from - 1];
      return null;
    }
    if (typeof upgrades === 'object') {
      var candidate = upgrades[from];
      if (candidate === undefined) candidate = upgrades[String(from)];
      if (typeof candidate === 'function') return candidate;
      if (candidate && typeof candidate === 'object') {
        if (typeof candidate.up === 'function') return candidate.up;
        if (typeof candidate.transform === 'function') return candidate.transform;
        if (typeof candidate.apply === 'function') return candidate.apply;
      }
    }
    return null;
  }

  /**
   * Run the ordered record upgrade chain on a decrypted payload.
   * @param {string} id
   * @param {object} payload
   * @param {{currentVersion?: number, upgrades?: any}} [options]
   * @returns {{payload: object, changed: boolean}}
   */
  function runRecordUpgrades(id, payload, options) {
    var opts = options || {};
    var currentVersion =
      opts.currentVersion !== undefined ? opts.currentVersion : api.CURRENT_RECORD_VERSION;
    var upgrades =
      opts.upgrades !== undefined ? opts.upgrades : api.RECORD_UPGRADES;

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw makeError('DATA_CORRUPT', 'Record payload is not an object.');
    }
    if (!Number.isInteger(payload.v) || payload.v < 1) {
      throw makeError('DATA_CORRUPT', 'Record payload has an invalid format version.');
    }
    if (payload.v > currentVersion) {
      throw makeError(
        'UNSUPPORTED_RECORD_VERSION',
        'This data was created by a newer version of Buujai.'
      );
    }
    if (payload.v === currentVersion) {
      return { payload: payload, changed: false };
    }

    var current = payload;
    var changed = false;
    var guard = 0;
    while (current.v < currentVersion) {
      if (++guard > 100) {
        throw makeError('DATA_CORRUPT', 'Record upgrade chain did not terminate.');
      }
      var from = current.v;
      var step = lookupStep(upgrades, from);
      if (typeof step !== 'function') {
        throw makeError('DATA_CORRUPT', 'Missing record upgrade step from version ' + from + '.');
      }
      var next;
      try {
        next = step(current, { id: id });
      } catch (err) {
        if (err && (err.code === 'UNSUPPORTED_RECORD_VERSION' || err.code === 'DATA_CORRUPT')) throw err;
        throw makeError('DATA_CORRUPT', 'Record upgrade failed: ' + (err && err.message ? err.message : String(err)));
      }
      if (!next || typeof next !== 'object' || Array.isArray(next)) {
        throw makeError('DATA_CORRUPT', 'Record upgrade returned an invalid payload.');
      }
      if (!Number.isInteger(next.v) || next.v !== from + 1) {
        throw makeError('DATA_CORRUPT', 'Record upgrade returned an invalid version.');
      }
      current = next;
      changed = true;
    }
    return { payload: current, changed: changed };
  }

  /**
   * Run the ordered vault-envelope upgrade chain.
   * @param {object} envelope
   * @param {{currentVersion?: number, upgrades?: any}} [options]
   * @returns {{envelope: object, changed: boolean}}
   */
  function runVaultUpgrades(envelope, options) {
    var opts = options || {};
    var currentVersion =
      opts.currentVersion !== undefined ? opts.currentVersion : api.CURRENT_VAULT_VERSION;
    var upgrades =
      opts.upgrades !== undefined ? opts.upgrades : api.VAULT_UPGRADES;

    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      throw makeError('DATA_CORRUPT', 'Vault envelope is not an object.');
    }
    if (!Number.isInteger(envelope.version) || envelope.version < 1) {
      throw makeError('DATA_CORRUPT', 'Vault envelope has an invalid version.');
    }
    if (envelope.version > currentVersion) {
      throw makeError(
        'UNSUPPORTED_VAULT_VERSION',
        'This data was created by a newer version of Buujai.'
      );
    }
    if (envelope.version === currentVersion) {
      return { envelope: envelope, changed: false };
    }

    var current = envelope;
    var changed = false;
    var guard = 0;
    while (current.version < currentVersion) {
      if (++guard > 100) {
        throw makeError('DATA_CORRUPT', 'Vault upgrade chain did not terminate.');
      }
      var from = current.version;
      var step = lookupStep(upgrades, from);
      if (typeof step !== 'function') {
        throw makeError('DATA_CORRUPT', 'Missing vault upgrade step from version ' + from + '.');
      }
      var next;
      try {
        next = step(current);
      } catch (err) {
        if (err && (err.code === 'UNSUPPORTED_VAULT_VERSION' || err.code === 'DATA_CORRUPT')) throw err;
        throw makeError('DATA_CORRUPT', 'Vault upgrade failed: ' + (err && err.message ? err.message : String(err)));
      }
      if (!next || typeof next !== 'object' || Array.isArray(next)) {
        throw makeError('DATA_CORRUPT', 'Vault upgrade returned an invalid envelope.');
      }
      if (!Number.isInteger(next.version) || next.version !== from + 1) {
        throw makeError('DATA_CORRUPT', 'Vault upgrade returned an invalid version.');
      }
      current = next;
      changed = true;
    }
    return { envelope: current, changed: changed };
  }

  var api = {
    CURRENT_RECORD_VERSION: 2,
    CURRENT_VAULT_VERSION: 3,
    RECORD_UPGRADES: RECORD_UPGRADES,
    VAULT_UPGRADES: VAULT_UPGRADES,
    runRecordUpgrades: runRecordUpgrades,
    runVaultUpgrades: runVaultUpgrades,
  };

  return api;
});
