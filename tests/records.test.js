import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const records = loader.load('util/records');
const upgrades = loader.load('util/upgrades');
const api = loader.load('api');
const crypto = loader.load('util/crypto');
const store = loader.load('components/encrypted-store');

const STAMP = '2026-03-01T10:00:00.000Z';
const id = (n) => String(n).repeat(32).slice(0, 32);
const fp = 'a'.repeat(64);

function tagPayload(over = {}) {
  return { v: 1, kind: 'tag', name: 'groceries', color: '#198754', createdAt: STAMP, ...over };
}
function rulePayload(over = {}) {
  return {
    v: 1,
    kind: 'tag_rule',
    tagId: id('1'),
    match: 'contains',
    pattern: 'REWE',
    flags: null,
    caseSensitive: false,
    priority: 100,
    enabled: true,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...over,
  };
}
function txPayload(over = {}) {
  return {
    v: 1,
    kind: 'transaction',
    occurredOn: '2026-03-01',
    title: 'REWE',
    amountMinor: -1000,
    currency: 'EUR',
    fingerprint: fp,
    source: 'csv',
    importBatchId: null,
    sourceRow: null,
    tags: [],
    createdAt: STAMP,
    ...over,
  };
}
function redactionPayload(over = {}) {
  return {
    v: 1,
    kind: 'redaction_rule',
    match: 'word',
    pattern: 'John Smith',
    caseSensitive: false,
    flags: null,
    replacement: '***',
    position: 0,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...over,
  };
}
function settingsPayload(over = {}) {
  return {
    v: 1,
    kind: 'account_settings',
    currency: 'CAD',
    idleTimeoutMinutes: 30,
    updatedAt: STAMP,
    ...over,
  };
}
function batchPayload(over = {}) {
  return {
    v: 1,
    kind: 'import_batch',
    filename: 'statement.csv',
    byteSize: 120,
    encoding: 'utf-8',
    status: 'committed',
    rowCount: 2,
    importedCount: 2,
    duplicateCount: 0,
    errorCount: 0,
    options: { delimiter: ',' },
    warnings: [],
    createdAt: STAMP,
    committedAt: STAMP,
    ...over,
  };
}

describe('010 record codecs & validation', () => {
  test('accepts valid payloads for every record kind', () => {
    expect(records.validateRecord('tag', tagPayload())).toBe(true);
    expect(records.validateRecord('tag_rule', rulePayload())).toBe(true);
    expect(records.validateRecord('transaction', txPayload())).toBe(true);
    expect(records.validateRecord('redaction_rule', redactionPayload())).toBe(true);
    expect(records.validateRecord('import_batch', batchPayload())).toBe(true);
    expect(records.validateRecord('account_settings', settingsPayload())).toBe(true);
    expect(records.validateRecord('account_settings', settingsPayload({ currency: 'JPY' }))).toBe(true);
    expect(records.validateRecord('account_settings', settingsPayload({ idleTimeoutMinutes: null }))).toBe(true);
  });

  test('validates account_settings currency, idle timeout and fields', () => {
    for (const currency of ['CAD', 'USD', 'AUD', 'EUR', 'GBP', 'JPY']) {
      expect(records.validateRecord('account_settings', settingsPayload({ currency }))).toBe(true);
    }
    for (const minutes of [2, 5, 15, 30, 60, 240, 480, null]) {
      expect(records.validateRecord('account_settings', settingsPayload({ idleTimeoutMinutes: minutes }))).toBe(true);
    }
    for (const bad of [settingsPayload({ currency: 'eur' }), settingsPayload({ currency: 'CHF' })]) {
      expect(() => records.validateRecord('account_settings', bad)).toThrow();
    }
    for (const bad of [3, 45, 0, -30, '30', 30.5, true]) {
      expect(() => records.validateRecord('account_settings', settingsPayload({ idleTimeoutMinutes: bad }))).toThrow();
    }
    const missing = settingsPayload();
    delete missing.updatedAt;
    expect(() => records.validateRecord('account_settings', missing)).toThrow();
    expect(() => records.validateRecord('account_settings', settingsPayload({ extra: 1 }))).toThrow();
    expect(() => records.validateRecord('account_settings', settingsPayload({ updatedAt: 'nope' }))).toThrow();
  });

  test('validateAll rejects multiple account_settings records with DATA_CORRUPT and accepts one', () => {
    expect(
      records.validateAll([
        { id: id('1'), payload: settingsPayload() },
        { id: id('2'), payload: tagPayload({ name: 't' }) },
      ])
    ).toBe(true);
    let caught = null;
    try {
      records.validateAll([
        { id: id('1'), payload: settingsPayload() },
        { id: id('2'), payload: settingsPayload({ currency: 'EUR' }) },
      ]);
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    expect(caught.code).toBe('DATA_CORRUPT');
    expect(caught.message).toBe('Multiple account settings records');
  });

  test('rejects wrong v/kind, missing/unknown fields and bad values', () => {
    expect(() => records.validateRecord('tag', tagPayload({ v: 2 }))).toThrow();
    expect(() => records.validateRecord('tag', tagPayload({ kind: 'transaction' }))).toThrow();
    expect(() => records.validateRecord('tag', tagPayload({ extra: 1 }))).toThrow();
    expect(() => records.validateRecord('tag', { v: 1, kind: 'tag', name: 'x', color: '#198754' })).toThrow();
    expect(() => records.validateRecord('tag', tagPayload({ name: '' }))).toThrow();
    expect(() => records.validateRecord('tag', tagPayload({ name: 'x'.repeat(65) }))).toThrow();
    expect(() => records.validateRecord('tag', tagPayload({ color: 'green' }))).toThrow();
    expect(() => records.validateRecord('tag_rule', rulePayload({ match: 'nope' }))).toThrow();
    expect(() => records.validateRecord('tag_rule', rulePayload({ pattern: '' }))).toThrow();
    expect(() => records.validateRecord('tag_rule', rulePayload({ match: 'regex', pattern: '[', flags: 'i' }))).toThrow();
    expect(() => records.validateRecord('tag_rule', rulePayload({ match: 'regex', pattern: 'x', flags: 'gi' }))).toThrow();
    expect(() => records.validateRecord('tag_rule', rulePayload({ priority: 1.5 }))).toThrow();
    expect(() => records.validateRecord('tag_rule', rulePayload({ priority: -10001 }))).toThrow();
    expect(records.validateRecord('tag_rule', rulePayload({ priority: -5 }))).toBe(true);
    expect(records.validateRecord('tag_rule', rulePayload({ priority: 0 }))).toBe(true);
    expect(records.validateRecord('tag_rule', rulePayload({ priority: 10100 }))).toBe(true);
    expect(() => records.validateRecord('tag_rule', rulePayload({ priority: Number.MAX_SAFE_INTEGER + 1 }))).toThrow();
    expect(() => records.validateRecord('transaction', txPayload({ occurredOn: '2026-02-30' }))).toThrow();
    expect(() => records.validateRecord('transaction', txPayload({ title: '' }))).toThrow();
    expect(() => records.validateRecord('transaction', txPayload({ amountMinor: 1.5 }))).toThrow();
    expect(() => records.validateRecord('transaction', txPayload({ currency: 'eur' }))).toThrow();
    expect(() => records.validateRecord('transaction', txPayload({ fingerprint: 'xyz' }))).toThrow();
    expect(() => records.validateRecord('transaction', txPayload({ source: 'other' }))).toThrow();
    expect(() => records.validateRecord('redaction_rule', redactionPayload({ replacement: '   ' }))).toThrow();
    expect(() => records.validateRecord('redaction_rule', redactionPayload({ flags: null, match: 'regex', pattern: '(' }))).toThrow();
    expect(() => records.validateRecord('redaction_rule', redactionPayload({ position: -1 }))).toThrow();
    expect(() => records.validateRecord('import_batch', batchPayload({ status: 'staged' }))).toThrow();
    expect(() => records.validateRecord('import_batch', batchPayload({ filename: '' }))).toThrow();
    expect(() => records.validateRecord('import_batch', batchPayload({ warnings: {} }))).toThrow();
    expect(() => records.validateRecord('account_settings', settingsPayload({ currency: 'EUR', extra: true }))).toThrow();
  });

  test('validateAll rejects duplicate tag names and dangling references', () => {
    const valid = [
      { id: id('1'), payload: tagPayload() },
      { id: id('2'), payload: rulePayload() },
      { id: id('3'), payload: txPayload({ tags: [{ tagId: id('1'), source: 'rule', createdAt: STAMP }] }) },
      { id: id('4'), payload: redactionPayload() },
      { id: id('5'), payload: batchPayload() },
    ];
    expect(records.validateAll(valid)).toBe(true);

    expect(() =>
      records.validateAll([
        { id: id('1'), payload: tagPayload() },
        { id: id('2'), payload: tagPayload({ name: 'GROCERIES' }) },
      ])
    ).toThrow();

    expect(() => records.validateAll([{ id: id('2'), payload: rulePayload({ tagId: id('a') }) }])).toThrow();
    expect(() =>
      records.validateAll([
        { id: id('3'), payload: txPayload({ tags: [{ tagId: id('1'), source: 'rule', createdAt: STAMP }] }) },
      ])
    ).toThrow();
    expect(() =>
      records.validateAll([
        { id: id('3'), payload: txPayload({ importBatchId: id('9') }) },
      ])
    ).toThrow();
    expect(() =>
      records.validateAll([
        { id: id('4'), payload: redactionPayload({ position: 0 }) },
        { id: id('6'), payload: redactionPayload({ pattern: 'Other', position: 0 }) },
      ])
    ).toThrow();
  });
});

describe('010 client format upgrades', () => {
  test('runRecordUpgrades applies a synthetic multi-step chain in order', () => {
    const oldCurrent = upgrades.CURRENT_RECORD_VERSION;
    const oldUpgrades = upgrades.RECORD_UPGRADES;
    try {
      upgrades.CURRENT_RECORD_VERSION = 3;
      upgrades.RECORD_UPGRADES = {
        1: (payload) => ({ ...payload, v: 2, name: payload.name + '-2' }),
        2: (payload) => ({ ...payload, v: 3, name: payload.name + '-3' }),
      };
      const res = upgrades.runRecordUpgrades(id('1'), tagPayload());
      expect(res.changed).toBe(true);
      expect(res.payload.v).toBe(3);
      expect(res.payload.name).toBe('groceries-2-3');

      const current = upgrades.runRecordUpgrades(id('1'), { ...tagPayload(), v: 3 });
      expect(current.changed).toBe(false);
      expect(current.payload.v).toBe(3);
      expect(() => upgrades.runRecordUpgrades(id('1'), { ...tagPayload(), v: 4 })).toThrow(/newer/);
      try {
        upgrades.runRecordUpgrades(id('1'), { ...tagPayload(), v: 4 });
      } catch (err) {
        expect(err.code).toBe('UNSUPPORTED_RECORD_VERSION');
      }

      upgrades.RECORD_UPGRADES = { 1: (payload) => ({ ...payload, v: 2 }) };
      try {
        upgrades.runRecordUpgrades(id('1'), tagPayload());
        throw new Error('should fail');
      } catch (err) {
        expect(err.code).toBe('DATA_CORRUPT');
      }
      upgrades.RECORD_UPGRADES = { 1: () => null };
      try {
        upgrades.runRecordUpgrades(id('1'), tagPayload());
        throw new Error('should fail');
      } catch (err) {
        expect(err.code).toBe('DATA_CORRUPT');
      }
    } finally {
      upgrades.CURRENT_RECORD_VERSION = oldCurrent;
      upgrades.RECORD_UPGRADES = oldUpgrades;
    }
  });

  test('vault envelope upgrade dispatch runs older steps and rejects newer versions', () => {
    const oldCurrent = upgrades.CURRENT_VAULT_VERSION;
    const oldUpgrades = upgrades.VAULT_UPGRADES;
    try {
      upgrades.CURRENT_VAULT_VERSION = 3;
      upgrades.VAULT_UPGRADES = {
        1: (env) => ({ ...env, version: 2, steps: (env.steps || []).concat('a') }),
        2: (env) => ({ ...env, version: 3, steps: (env.steps || []).concat('b') }),
      };
      const res = upgrades.runVaultUpgrades({ version: 1 });
      expect(res.changed).toBe(true);
      expect(res.envelope.version).toBe(3);
      expect(res.envelope.steps).toEqual(['a', 'b']);
      expect(upgrades.runVaultUpgrades({ version: 3 }).changed).toBe(false);
      try {
        upgrades.runVaultUpgrades({ version: 4 });
        throw new Error('should fail');
      } catch (err) {
        expect(err.code).toBe('UNSUPPORTED_VAULT_VERSION');
      }
    } finally {
      upgrades.CURRENT_VAULT_VERSION = oldCurrent;
      upgrades.VAULT_UPGRADES = oldUpgrades;
    }
  });

  test('encrypted-store.load upgrades older records once via batch and exposes only upgraded data', async () => {
    const oldCurrent = upgrades.CURRENT_RECORD_VERSION;
    const oldUpgrades = upgrades.RECORD_UPGRADES;
    const oldList = api.records.list;
    const oldBatch = api.records.batch;
    try {
      const envelope = await crypto.createVaultEnvelope('pw', 'me@example.com', { iterations: 100000 });
      const dekKey = envelope.dekKey;
      const recordId = id('a');
      const encrypted = await crypto.encryptRecord(recordId, tagPayload({ name: 'old' }), dekKey);
      upgrades.CURRENT_RECORD_VERSION = 2;
      upgrades.RECORD_UPGRADES = {
        1: (payload) => ({ ...payload, v: 2, name: payload.name + '-upgraded' }),
      };
      const batchCalls = [];
      api.records.list = () =>
        Promise.resolve({ items: [{ id: recordId, iv: encrypted.iv, ciphertext: encrypted.ciphertext, updatedAt: STAMP }], nextCursor: null });
      api.records.batch = (payload) => {
        batchCalls.push(payload);
        return Promise.resolve({ put: payload.puts.length, deleted: 0 });
      };
      store.clear();
      const result = await store.load(dekKey);
      expect(result.count).toBe(1);
      expect(batchCalls).toHaveLength(1);
      expect(batchCalls[0].puts).toHaveLength(1);
      expect(batchCalls[0].puts[0].id).toBe(recordId);
      const saved = await crypto.decryptRecord(recordId, batchCalls[0].puts[0], dekKey);
      expect(saved.v).toBe(2);
      expect(saved.name).toBe('old-upgraded');
      const all = store.getAll('tag');
      expect(all).toHaveLength(1);
      expect(all[0].v).toBe(2);
      expect(all[0].name).toBe('old-upgraded');
      expect(JSON.stringify(batchCalls[0]).includes('old-upgraded')).toBe(false);
    } finally {
      upgrades.CURRENT_RECORD_VERSION = oldCurrent;
      upgrades.RECORD_UPGRADES = oldUpgrades;
      api.records.list = oldList;
      api.records.batch = oldBatch;
      store.clear();
    }
  });

  test('encrypted-store.load aborts unsupported newer record without writing', async () => {
    const oldList = api.records.list;
    const oldBatch = api.records.batch;
    try {
      const envelope = await crypto.createVaultEnvelope('pw', 'me@example.com', { iterations: 100000 });
      const dekKey = envelope.dekKey;
      const recordId = id('b');
      const encrypted = await crypto.encryptRecord(recordId, { ...tagPayload(), v: 2 }, dekKey);
      let wrote = false;
      api.records.list = () =>
        Promise.resolve({ items: [{ id: recordId, iv: encrypted.iv, ciphertext: encrypted.ciphertext, updatedAt: STAMP }], nextCursor: null });
      api.records.batch = () => {
        wrote = true;
        return Promise.resolve({ put: 0, deleted: 0 });
      };
      store.clear();
      let caught = null;
      try {
        await store.load(dekKey);
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('UNSUPPORTED_RECORD_VERSION');
      expect(wrote).toBe(false);
    } finally {
      api.records.list = oldList;
      api.records.batch = oldBatch;
      store.clear();
    }
  });
});
