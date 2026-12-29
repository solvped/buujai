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
  return { v: 2, kind: 'tag', name: 'groceries', color: '#198754', createdAt: STAMP, ...over };
}
function rulePayload(over = {}) {
  return {
    v: 2,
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
    v: 2,
    kind: 'transaction',
    occurredOn: '2026-03-01',
    title: 'REWE',
    amountMinor: -1000,
    currency: 'EUR',
    comment: '',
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
    v: 2,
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
    v: 2,
    kind: 'account_settings',
    currency: 'CAD',
    idleTimeoutMinutes: 30,
    updatedAt: STAMP,
    ...over,
  };
}
function batchPayload(over = {}) {
  return {
    v: 2,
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
    expect(() => records.validateRecord('tag', tagPayload({ v: 1 }))).toThrow();
    expect(() => records.validateRecord('tag', tagPayload({ v: 3 }))).toThrow();
    expect(() => records.validateRecord('tag', tagPayload({ kind: 'transaction' }))).toThrow();
    expect(() => records.validateRecord('tag', tagPayload({ extra: 1 }))).toThrow();
    expect(() => records.validateRecord('tag', { v: 2, kind: 'tag', name: 'x', color: '#198754' })).toThrow();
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
    const missingComment = txPayload();
    delete missingComment.comment;
    for (const bad of [missingComment, txPayload({ comment: null }), txPayload({ comment: 42 }), txPayload({ comment: [] }), txPayload({ comment: {} })]) {
      let caught = null;
      try {
        records.validateRecord('transaction', bad);
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('INVALID_RECORD');
    }
    expect(records.validateRecord('transaction', txPayload({ comment: 'x'.repeat(2000) }))).toBe(true);
    expect(() => records.validateRecord('transaction', txPayload({ comment: 'x'.repeat(2001) }))).toThrow();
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
  test('record format constants are version 2 with the v1 AAD prefix and vault version 3', () => {
    expect(upgrades.CURRENT_RECORD_VERSION).toBe(2);
    expect(records.RECORD_FORMAT_VERSION).toBe(2);
    expect(crypto.RECORD_FORMAT_VERSION).toBe(2);
    expect(crypto.RECORD_AAD_PREFIX).toBe('buujai-record-v1:');
    expect(upgrades.CURRENT_VAULT_VERSION).toBe(3);
  });

  test('runRecordUpgrades upgrades every v1 kind to v2 without mutating the input', () => {
    const txV1 = txPayload({ v: 1 });
    delete txV1.comment;
    const cases = [
      { kind: 'tag', payload: tagPayload({ v: 1 }) },
      { kind: 'tag_rule', payload: rulePayload({ v: 1 }) },
      { kind: 'transaction', payload: txV1, comment: '' },
      { kind: 'redaction_rule', payload: redactionPayload({ v: 1 }) },
      { kind: 'import_batch', payload: batchPayload({ v: 1 }) },
      { kind: 'account_settings', payload: settingsPayload({ v: 1 }) },
    ];
    for (const entry of cases) {
      const input = JSON.parse(JSON.stringify(entry.payload));
      const before = JSON.stringify(input);
      const res = upgrades.runRecordUpgrades(id('1'), input);
      expect(res.changed).toBe(true);
      expect(res.payload.v).toBe(2);
      expect(JSON.stringify(input)).toBe(before);
      const expected = { ...entry.payload, v: 2 };
      if (entry.kind === 'transaction') expected.comment = entry.comment;
      expect(res.payload).toEqual(expected);
    }
    const withComment = { ...txV1, comment: 'kept' };
    expect(upgrades.runRecordUpgrades(id('1'), withComment).payload.comment).toBe('kept');
  });

  test('v2 records pass through unchanged and v3 is unsupported', () => {
    const v2 = tagPayload();
    const current = upgrades.runRecordUpgrades(id('1'), v2);
    expect(current.changed).toBe(false);
    expect(current.payload).toBe(v2);
    let caught = null;
    try {
      upgrades.runRecordUpgrades(id('1'), { ...tagPayload(), v: 3 });
    } catch (err) {
      caught = err;
    }
    expect(caught && caught.code).toBe('UNSUPPORTED_RECORD_VERSION');
  });

  test('validateAll accepts the upgraded set and rejects unupgraded v1 at version 2', () => {
    const entries = [
      { id: id('1'), payload: tagPayload() },
      { id: id('2'), payload: rulePayload() },
      { id: id('3'), payload: txPayload({ tags: [{ tagId: id('1'), source: 'rule', createdAt: STAMP }] }) },
    ];
    expect(records.validateAll(entries)).toBe(true);
    expect(records.validateAll(entries, { version: 2 })).toBe(true);
    const legacyTx = txPayload({ v: 1 });
    delete legacyTx.comment;
    expect(() =>
      records.validateAll([{ id: id('1'), payload: legacyTx }], { version: 2 })
    ).toThrow();
  });

  test('runRecordUpgrades applies a synthetic multi-step chain in order', () => {
    const oldCurrent = upgrades.CURRENT_RECORD_VERSION;
    const oldUpgrades = upgrades.RECORD_UPGRADES;
    try {
      upgrades.CURRENT_RECORD_VERSION = 3;
      upgrades.RECORD_UPGRADES = {
        1: (payload) => ({ ...payload, v: 2, name: payload.name + '-2' }),
        2: (payload) => ({ ...payload, v: 3, name: payload.name + '-3' }),
      };
      const res = upgrades.runRecordUpgrades(id('1'), tagPayload({ v: 1 }));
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
        upgrades.runRecordUpgrades(id('1'), tagPayload({ v: 1 }));
        throw new Error('should fail');
      } catch (err) {
        expect(err.code).toBe('DATA_CORRUPT');
      }
      upgrades.RECORD_UPGRADES = { 1: () => null };
      try {
        upgrades.runRecordUpgrades(id('1'), tagPayload({ v: 1 }));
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

  test('encrypted-store.load upgrades v1 records via chunked batches once and exposes only v2 payloads', async () => {
    const oldList = api.records.list;
    const oldBatch = api.records.batch;
    const oldPut = api.records.put;
    try {
      const envelope = await crypto.createVaultEnvelope('pw', 'me@example.com', { iterations: 100000 });
      const dekKey = envelope.dekKey;
      const rid = (n) => n.toString(16).padStart(32, '0');
      const legacyPayloads = [];
      for (let i = 0; i < 200; i++) {
        legacyPayloads.push({
          id: rid(i + 1),
          payload: { v: 1, kind: 'tag', name: 'tag-' + i, color: '#198754', createdAt: STAMP },
        });
      }
      const v1Tx = txPayload({ v: 1 });
      delete v1Tx.comment;
      legacyPayloads.push({ id: rid(201), payload: v1Tx });
      legacyPayloads.push({
        id: rid(202),
        payload: { v: 1, kind: 'tag', name: 'tag-200', color: '#198754', createdAt: STAMP },
      });
      const stored = new Map();
      await Promise.all(
        legacyPayloads.map(async (item) => {
          const encrypted = await crypto.encryptRecord(item.id, item.payload, dekKey);
          stored.set(item.id, {
            id: item.id,
            iv: encrypted.iv,
            ciphertext: encrypted.ciphertext,
            updatedAt: STAMP,
          });
        })
      );
      const batchCalls = [];
      let putCalls = 0;
      api.records.list = () =>
        Promise.resolve({
          items: Array.from(stored.values()).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
          nextCursor: null,
        });
      api.records.batch = (payload) => {
        batchCalls.push(payload);
        for (const put of payload.puts) {
          stored.set(put.id, { id: put.id, iv: put.iv, ciphertext: put.ciphertext, updatedAt: STAMP });
        }
        return Promise.resolve({ put: payload.puts.length, deleted: 0 });
      };
      api.records.put = () => {
        putCalls += 1;
        return Promise.resolve({});
      };
      store.clear();
      const result = await store.load(dekKey);
      expect(result.count).toBe(202);
      expect(putCalls).toBe(0);
      expect(batchCalls).toHaveLength(2);
      expect(batchCalls[0].puts.map((p) => p.id)).toEqual(legacyPayloads.slice(0, 200).map((p) => p.id));
      expect(batchCalls[1].puts).toHaveLength(2);
      expect(batchCalls[0].deletes).toEqual([]);
      const tags = store.getAll('tag');
      expect(tags).toHaveLength(201);
      expect(tags.every((tag) => tag.v === 2)).toBe(true);
      const txs = store.getAll('transaction');
      expect(txs).toHaveLength(1);
      expect(txs[0].v).toBe(2);
      expect(txs[0].comment).toBe('');
      expect(JSON.stringify(batchCalls)).not.toContain('tag-0');

      batchCalls.length = 0;
      await store.load(dekKey);
      expect(batchCalls).toHaveLength(0);
      expect(putCalls).toBe(0);
    } finally {
      api.records.list = oldList;
      api.records.batch = oldBatch;
      api.records.put = oldPut;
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
      const encrypted = await crypto.encryptRecord(recordId, { ...tagPayload(), v: 3 }, dekKey);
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
