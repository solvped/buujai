/**
 * Unit tests for 014 client store cache & incremental validation:
 * cached read-only views, write replacement/order, incremental errors,
 * remove semantics, load ordering/phase stats, bounded concurrency, and
 * rule-actions view immutability.
 */
import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createHarness } from './bench/lib/harness.js';
import { seedDataset } from './bench/lib/seeding.js';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const JS_DIR = path.join(ROOT, 'src/client/js');
const TEMPLATES_DIR = path.join(ROOT, 'src/client/templates');
const STAMP = '2026-03-01T10:00:00.000Z';
const FP = 'a'.repeat(64);

function id(n) {
  return n.toString(16).padStart(32, '0');
}

function payloadOf(rec) {
  return Object.assign({ id: rec.id }, rec.payload);
}

function deep(value) {
  return JSON.parse(JSON.stringify(value));
}

async function withHarness(fn) {
  const harness = await createHarness();
  try {
    return await fn(harness);
  } finally {
    try {
      harness.modules.store.clear();
    } catch {
      /* ignore */
    }
    harness.restoreGlobals();
  }
}

async function seedSmoke(harness) {
  const modules = harness.modules;
  const dataset = modules.data.buildDataset('smoke', { seed: modules.profiles.DEFAULT_SEED });
  await seedDataset({
    db: harness.db,
    crypto: modules.crypto,
    fixture: harness.fixture,
    dataset,
  });
  return dataset;
}

async function insertEncrypted(harness, recordId, payload) {
  const env = await harness.modules.crypto.encryptRecord(recordId, payload, harness.fixture.dekKey);
  harness.db
    .query(
      'INSERT OR REPLACE INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(harness.auth.userId, recordId, env.iv, env.ciphertext, STAMP);
}

function tagPayload(name, over = {}) {
  return { v: 2, kind: 'tag', name, color: '#198754', createdAt: STAMP, ...over };
}

function rulePayload(tagId, over = {}) {
  return {
    v: 2,
    kind: 'tag_rule',
    tagId,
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
    fingerprint: FP,
    source: 'manual',
    comment: '',
    importBatchId: null,
    sourceRow: null,
    tags: [],
    createdAt: STAMP,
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
    rowCount: 1,
    importedCount: 1,
    duplicateCount: 0,
    errorCount: 0,
    options: {},
    warnings: [],
    createdAt: STAMP,
    committedAt: STAMP,
    ...over,
  };
}

function snapshotStore(store, kind) {
  return store.getAll(kind).map(deep);
}

describe('store cache reads and read-only views', () => {
  test('load exposes cached views with new arrays, stable element identity and unchanged values/order', async () => {
    await withHarness(async (harness) => {
      const dataset = await seedSmoke(harness);
      const store = harness.modules.store;
      const result = await store.load(harness.fixture.dekKey);
      expect(result).toEqual({ count: 63 });
      expect(store.count()).toBe(63);
      expect(store.isReady()).toBe(true);

      const byId = new Map();
      for (const kind of harness.modules.data.KINDS) {
        for (const rec of dataset.records[kind]) byId.set(rec.id, rec);
      }
      const all = store.getAll();
      expect(all).toHaveLength(63);
      expect(new Set(all.map((v) => v.id)).size).toBe(63);

      for (const kind of harness.modules.data.KINDS) {
        const views = store.getAll(kind);
        expect(views.length).toBe(dataset.records[kind].length);
        for (const view of views) {
          const rec = byId.get(view.id);
          expect(rec).toBeDefined();
          expect(view).toEqual(payloadOf(rec));
        }
        const again = store.getAll(kind);
        expect(again).not.toBe(views);
        if (views.length) {
          expect(again[0]).toBe(views[0]);
          expect(store.get(views[0].id)).toBe(views[0]);
        }
        // Sorting/pushing/popping the returned array must not affect the cache.
        const firstId = views.length ? views[0].id : null;
        views.reverse();
        views.push({ id: 'fake' });
        if (views.length > 1) views.pop();
        const fresh = store.getAll(kind);
        expect(fresh.length).toBe(dataset.records[kind].length);
        if (firstId) expect(fresh[0].id).toBe(firstId);
        // byKind order matches the global insertion order filtered by kind.
        expect(fresh.map((v) => v.id)).toEqual(
          all.filter((v) => v.kind === kind).map((v) => v.id)
        );
      }
      expect(store.getAll('unknown-kind')).toEqual([]);
      expect(store.get('missing-id')).toBeNull();

      // Nested tags array is shared with the cached view (no deep copies).
      const txs = store.getAll('transaction');
      expect(txs[0].tags).toBe(store.getAll('transaction')[0].tags);
    });
  });

  test('saves replace only the changed view object; updates stay in place and new ids append', async () => {
    await withHarness(async (harness) => {
      await seedSmoke(harness);
      const store = harness.modules.store;
      await store.load(harness.fixture.dekKey);

      const txsBefore = store.getAll('transaction');
      const original = txsBefore[0];
      const originalSnapshot = deep(original);
      const siblingBefore = txsBefore[1];
      const tagBefore = store.getAll('tag')[0];
      const tagSnapshot = deep(tagBefore);

      const updated = await store.save(
        'transaction',
        Object.assign({}, original, { title: 'Updated title 014', amountMinor: original.amountMinor - 100 })
      );
      expect(updated).toBe(store.get(original.id));
      expect(updated).not.toBe(original);
      expect(updated.title).toBe('Updated title 014');
      expect(updated.amountMinor).toBe(original.amountMinor - 100);
      // Old view and unrelated views were not mutated.
      expect(original).toEqual(originalSnapshot);
      expect(store.get(txsBefore[1].id)).toBe(siblingBefore);
      expect(store.get(tagBefore.id)).toBe(tagBefore);
      expect(tagBefore).toEqual(tagSnapshot);
      // Updating an existing id keeps its per-kind position.
      const txsAfter = store.getAll('transaction');
      expect(txsAfter[0]).toBe(updated);
      expect(txsAfter[1]).toBe(siblingBefore);
      expect(store.getAll('tag')[0]).toBe(tagBefore);

      let stats = store.getLastWriteStats();
      expect(stats).not.toBeNull();
      expect(stats.putCount).toBe(1);
      expect(stats.deleteCount).toBe(0);
      expect(stats.recordCount).toBe(store.count());
      for (const field of ['validateMs', 'encryptMs', 'persistMs', 'totalMs']) {
        expect(stats[field]).toBeGreaterThanOrEqual(0);
      }

      const newTagView = await store.save('tag', {
        name: 'New cached tag',
        color: '#123456',
        createdAt: STAMP,
      });
      expect(newTagView).toBe(store.get(newTagView.id));
      expect(newTagView).toEqual({ id: newTagView.id, v: 2, kind: 'tag', name: 'New cached tag', color: '#123456', createdAt: STAMP });
      const tagsAfter = store.getAll('tag');
      expect(tagsAfter[tagsAfter.length - 1]).toBe(newTagView);
      expect(tagsAfter[0]).toBe(tagBefore);
      expect(store.count()).toBe(64);

      const updatedTag = await store.save('tag', {
        id: tagBefore.id,
        name: 'Renamed tag',
        color: tagBefore.color,
        createdAt: tagBefore.createdAt,
      });
      expect(updatedTag).not.toBe(tagBefore);
      expect(store.getAll('tag')[0]).toBe(updatedTag);
      expect(tagBefore.name).not.toBe('Renamed tag');
      expect(store.getAll('tag')[1]).toBe(store.getAll('tag')[1]);

      await store.remove(newTagView.id);
      expect(store.get(newTagView.id)).toBeNull();
      expect(store.count()).toBe(63);
      expect(store.getAll('tag').some((t) => t.id === newTagView.id)).toBe(false);
      stats = store.getLastWriteStats();
      expect(stats.deleteCount).toBe(1);
      expect(stats.putCount).toBe(0);
      expect(stats.recordCount).toBe(store.count());
    });
  });
});

describe('store cache writes, validation and rollback', () => {
  test('save/saveMany/saveRecords/applyBatch preserve shapes, errors and cache immutability on failure', async () => {
    await withHarness(async (harness) => {
      await seedSmoke(harness);
      const store = harness.modules.store;
      await store.load(harness.fixture.dekKey);
      const tagBefore = store.getAll('tag')[0];
      const txBefore = store.getAll('transaction')[0];
      const tagsSnapshot = snapshotStore(store, 'tag');
      const txsSnapshot = snapshotStore(store, 'transaction');
      const countBefore = store.count();

      // Raw payload validation errors are not wrapped.
      let caught = null;
      try {
        await store.save('tag', { name: '', color: '#123456', createdAt: STAMP });
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('INVALID_RECORD');

      // Cross-record validation errors keep DATA_CORRUPT and message parity.
      caught = null;
      try {
        await store.save('tag', { name: tagBefore.name, color: '#123456', createdAt: STAMP });
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toBe('Duplicate tag name: ' + tagBefore.name);

      caught = null;
      try {
        await store.save('tag_rule', rulePayload(id(0xdead0001), { pattern: 'NOPE' }));
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toBe('Rule references a missing tag');

      caught = null;
      try {
        await store.applyBatch({
          puts: [
            { kind: 'tag', id: id(0xbeef0001), payload: tagPayload('x') },
            { kind: 'tag', id: id(0xbeef0002), payload: tagPayload('X') },
          ],
          deletes: [],
        });
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toBe('Duplicate tag name: X');

      // Invalid id is wrapped like validateAll.
      caught = null;
      try {
        await store.save('tag', { id: 'not-valid', name: 'Valid', color: '#123456', createdAt: STAMP });
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toBe('Invalid record id');

      // Nothing changed after failures.
      expect(store.count()).toBe(countBefore);
      expect(store.get(tagBefore.id)).toBe(tagBefore);
      expect(store.get(txBefore.id)).toBe(txBefore);
      expect(snapshotStore(store, 'tag')).toEqual(tagsSnapshot);
      expect(snapshotStore(store, 'transaction')).toEqual(txsSnapshot);
      expect(store.getLastWriteStats()).toBeNull();

      // Subsequent valid writes still work off the old state.
      const validTag = await store.save('tag', { name: 'Still works', color: '#abcdef', createdAt: STAMP });
      expect(validTag.name).toBe('Still works');

      // saveMany / saveRecords shapes.
      const many = await store.saveMany('redaction_rule', [
        {
          match: 'word',
          pattern: 'Alpha',
          caseSensitive: false,
          flags: null,
          replacement: '***',
          position: 99,
          createdAt: STAMP,
          updatedAt: STAMP,
        },
      ]);
      expect(many).toEqual({ put: 1, deleted: 0 });
      const recordList = await store.saveRecords([
        { kind: 'import_batch', id: id(0xbeef0010), payload: batchPayload({ filename: 'a.csv' }) },
        { kind: 'transaction', id: id(0xbeef0011), payload: txPayload({ title: 'Batch tx' }) },
        { kind: 'redaction_rule', id: id(0xbeef0012), payload: { v: 2, kind: 'redaction_rule', match: 'word', pattern: 'Beta', caseSensitive: false, flags: null, replacement: '***', position: 100, createdAt: STAMP, updatedAt: STAMP } },
      ]);
      expect(recordList).toEqual({ put: 3, deleted: 0 });
      expect(store.get(id(0xbeef0011)).title).toBe('Batch tx');
      expect(store.count()).toBe(countBefore + 1 + 1 + 3);
    });
  });

  test('applyBatch delete semantics validate the resulting set and update views/index', async () => {
    await withHarness(async (harness) => {
      await seedSmoke(harness);
      const store = harness.modules.store;
      await store.load(harness.fixture.dekKey);

      const tag = store.getAll('tag').find((t) =>
        store.getAll('tag_rule').some((r) => r.tagId === t.id) ||
        store.getAll('transaction').some((tx) => (tx.tags || []).some((a) => a.tagId === t.id))
      );
      expect(tag).toBeTruthy();
      const referencingRules = store.getAll('tag_rule').filter((r) => r.tagId === tag.id);
      const referencingTxs = store.getAll('transaction').filter((tx) =>
        (tx.tags || []).some((a) => a.tagId === tag.id)
      );

      // Deleting the referenced tag alone is rejected and changes nothing.
      let caught = null;
      try {
        await store.applyBatch({ puts: [], deletes: [tag.id] });
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toMatch(/^(Rule references a missing tag|Transaction references a missing tag)$/);
      expect(store.get(tag.id)).toBe(tag);
      expect(store.count()).toBe(63);

      const deletes = [tag.id].concat(
        referencingRules.map((r) => r.id),
        referencingTxs.map((tx) => tx.id)
      );
      const beforeCount = store.count();
      const res = await store.applyBatch({ puts: [], deletes });
      expect(res).toEqual({ put: 0, deleted: deletes.length });
      expect(store.get(tag.id)).toBeNull();
      expect(store.count()).toBe(beforeCount - deletes.length);
      expect(store.getAll('tag').some((t) => t.id === tag.id)).toBe(false);
      expect(store.getAll('tag_rule').some((r) => r.tagId === tag.id)).toBe(false);
      const stats = store.getLastWriteStats();
      expect(stats.deleteCount).toBe(deletes.length);
      expect(stats.putCount).toBe(0);
      expect(stats.recordCount).toBe(store.count());
    });
  });

  test('persistence failure rolls back partial batch puts and leaves cache/views/index unchanged', async () => {
    await withHarness(async (harness) => {
      await seedSmoke(harness);
      const store = harness.modules.store;
      await store.load(harness.fixture.dekKey);
      const countBefore = store.count();
      const txBefore = store.getAll('transaction')[0];
      const dbRowsBefore = harness.db.query('SELECT COUNT(*) AS n FROM encrypted_records').get().n;
      const rowsBefore = snapshotStore(store, 'transaction');

      const puts = [];
      for (let i = 0; i < 250; i++) {
        puts.push({
          kind: 'transaction',
          id: id(0x700000 + i),
          payload: txPayload({ title: 'Rollback ' + i, fingerprint: FP }),
        });
      }

      const originalFetch = globalThis.fetch;
      let putChunks = 0;
      let rollbackDeletes = 0;
      globalThis.fetch = function (input, init) {
        const url = String(input);
        if (init && init.method === 'POST' && url === '/api/records/batch') {
          const body = JSON.parse(init.body || '{}');
          if (Array.isArray(body.puts) && body.puts.length > 0) {
            putChunks += 1;
            if (putChunks === 2) {
              return Promise.resolve(
                new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'forced failure' } }), {
                  status: 500,
                  headers: { 'content-type': 'application/json' },
                })
              );
            }
          }
          if (Array.isArray(body.deletes) && body.deletes.length > 0) {
            rollbackDeletes += body.deletes.length;
          }
        }
        return originalFetch(input, init);
      };
      let caught = null;
      try {
        await store.applyBatch({ puts, deletes: [] });
      } catch (err) {
        caught = err;
      } finally {
        globalThis.fetch = originalFetch;
      }
      expect(caught).not.toBeNull();
      expect(caught.code).toBe('INTERNAL_ERROR');
      expect(putChunks).toBe(2);
      expect(rollbackDeletes).toBe(200);
      expect(store.count()).toBe(countBefore);
      expect(store.get(txBefore.id)).toBe(txBefore);
      expect(snapshotStore(store, 'transaction')).toEqual(rowsBefore);
      expect(store.getLastWriteStats()).toBeNull();
      expect(harness.db.query('SELECT COUNT(*) AS n FROM encrypted_records').get().n).toBe(dbRowsBefore);
      expect(store.getAll('transaction').some((tx) => tx.id === id(0x700000))).toBe(false);

      // A subsequent valid write works off the unchanged state.
      const ok = await store.save('tag', { name: 'After rollback', color: '#123456', createdAt: STAMP });
      expect(store.get(ok.id)).toBe(ok);
    });
  });

  test('remove/removeMany keep no-validation semantics and index consistency', async () => {
    await withHarness(async (harness) => {
      await seedSmoke(harness);
      const store = harness.modules.store;
      await store.load(harness.fixture.dekKey);

      const tag = store.getAll('tag').find((t) =>
        store.getAll('tag_rule').some((r) => r.tagId === t.id) ||
        store.getAll('transaction').some((tx) => (tx.tags || []).some((a) => a.tagId === t.id))
      );
      expect(tag).toBeTruthy();
      const txIds = store.getAll('transaction').slice(0, 2).map((t) => t.id);
      const beforeTxViews = store.getAll('transaction');
      const remaining = beforeTxViews.filter((tx) => !txIds.includes(tx.id));

      await store.removeMany(txIds);
      expect(store.get(txIds[0])).toBeNull();
      expect(store.get(txIds[1])).toBeNull();
      expect(store.getAll('transaction').map((tx) => tx.id)).toEqual(remaining.map((tx) => tx.id));
      expect(store.getAll('transaction')[0]).toBe(remaining[0]);
      let stats = store.getLastWriteStats();
      expect(stats.putCount).toBe(0);
      expect(stats.deleteCount).toBe(2);

      const countBeforeRemove = store.count();
      await store.remove(tag.id);
      expect(store.get(tag.id)).toBeNull();
      expect(store.count()).toBe(countBeforeRemove - 1);
      expect(store.getAll('tag').some((t) => t.id === tag.id)).toBe(false);
      stats = store.getLastWriteStats();
      expect(stats.deleteCount).toBe(1);

      // A later applyBatch referencing the removed tag is rejected.
      let caught = null;
      try {
        await store.save('tag_rule', rulePayload(tag.id, { pattern: 'ORPHAN' }));
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toBe('Rule references a missing tag');
      expect(store.count()).toBe(countBeforeRemove - 1);

      // Unrelated writes also see the resulting set invalid while references remain.
      caught = null;
      try {
        await store.save('tag', { name: 'Unrelated while dangling', color: '#abcdef', createdAt: STAMP });
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toMatch(/^(Rule references a missing tag|Transaction references a missing tag)$/);

      // Deleting the surviving references allows writes again.
      const danglingRules = store.getAll('tag_rule').filter((r) => r.tagId === tag.id);
      const danglingTx = store.getAll('transaction').filter((tx) =>
        (tx.tags || []).some((a) => a.tagId === tag.id)
      );
      await store.applyBatch({
        puts: [],
        deletes: danglingRules.map((r) => r.id).concat(danglingTx.map((tx) => tx.id)),
      });
      const fresh = await store.save('tag', { name: 'After cleanup', color: '#abcdef', createdAt: STAMP });
      expect(store.get(fresh.id)).toBe(fresh);
    });
  });
});

describe('store load ordering, phase stats and concurrency', () => {
  async function freshHarnessWithNoRecords(harness) {
    harness.db.query('DELETE FROM encrypted_records WHERE user_id = ?').run(harness.auth.userId);
    harness.modules.store.clear();
  }

  test('load picks the first envelope-order error across decrypt/upgrade/validate and leaves no partial cache', async () => {
    // Later index upgrade error vs earlier decrypt failure -> decrypt error wins.
    await withHarness(async (harness) => {
      const store = harness.modules.store;
      await freshHarnessWithNoRecords(harness);
      const id1 = '0'.repeat(31) + '1';
      const id2 = '0'.repeat(31) + '2';
      // id1 has invalid ciphertext; id2 is a newer unsupported payload.
      harness.db
        .query(
          'INSERT OR REPLACE INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(harness.auth.userId, id1, Buffer.from('123456789012').toString('base64'), Buffer.from('not-a-valid-ciphertext').toString('base64'), STAMP);
      await insertEncrypted(harness, id2, tagPayload('newer', { v: 3 }));
      let caught = null;
      try {
        await store.load(harness.fixture.dekKey);
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toBe('Encrypted data is damaged.');
      expect(store.isReady()).toBe(false);
      expect(store.count()).toBe(0);
      expect(store.getAll()).toEqual([]);
      expect(store.get(id2)).toBeNull();
      expect(store.getLastLoadStats()).toBeNull();
    });

    // Earlier upgrade error wins over a later decrypt failure.
    await withHarness(async (harness) => {
      const store = harness.modules.store;
      await freshHarnessWithNoRecords(harness);
      const id1 = '0'.repeat(31) + '1';
      const id2 = '0'.repeat(31) + '2';
      await insertEncrypted(harness, id1, tagPayload('newer', { v: 3 }));
      harness.db
        .query(
          'INSERT OR REPLACE INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(harness.auth.userId, id2, Buffer.from('123456789012').toString('base64'), Buffer.from('not-a-valid-ciphertext').toString('base64'), STAMP);
      let caught = null;
      try {
        await store.load(harness.fixture.dekKey);
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('UNSUPPORTED_RECORD_VERSION');
      expect(store.isReady()).toBe(false);
      expect(store.count()).toBe(0);
      expect(store.getAll('tag')).toEqual([]);
    });

    // Invalid payload at the first envelope is wrapped like validateRecord.
    await withHarness(async (harness) => {
      const store = harness.modules.store;
      await freshHarnessWithNoRecords(harness);
      const id1 = '0'.repeat(31) + '1';
      const id2 = '0'.repeat(31) + '2';
      await insertEncrypted(harness, id1, tagPayload(''));
      await insertEncrypted(harness, id2, tagPayload('valid'));
      let caught = null;
      try {
        await store.load(harness.fixture.dekKey);
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe('DATA_CORRUPT');
      expect(caught.message).toBe('Invalid record payload: name is required');
      expect(store.isReady()).toBe(false);
      expect(store.count()).toBe(0);
      expect(store.getAll('tag')).toEqual([]);
    });
  });

  test('load uses bounded decrypt concurrency and stats phases are non-negative wall times', async () => {
    await withHarness(async (harness) => {
      await seedSmoke(harness);
      const store = harness.modules.store;
      const cryptoMod = harness.modules.crypto;
      const original = cryptoMod.decryptRecord;
      let active = 0;
      let maxActive = 0;
      let calls = 0;
      cryptoMod.decryptRecord = function (recordId, envelope, key) {
        calls += 1;
        active += 1;
        if (active > maxActive) maxActive = active;
        return new Promise(function (resolve) {
          setTimeout(resolve, 1);
        })
          .then(function () {
            return original.call(cryptoMod, recordId, envelope, key);
          })
          .finally(function () {
            active -= 1;
          });
      };
      let result;
      try {
        result = await store.load(harness.fixture.dekKey);
      } finally {
        cryptoMod.decryptRecord = original;
      }
      expect(result).toEqual({ count: 63 });
      expect(calls).toBe(63);
      expect(maxActive).toBeLessThanOrEqual(8);
      expect(maxActive).toBeGreaterThan(1);

      const stats = store.getLastLoadStats();
      expect(stats).not.toBeNull();
      for (const field of [
        'totalMs',
        'fetchMs',
        'decryptMs',
        'validateRecordMs',
        'crossValidateMs',
        'hydrateMs',
        'upgradePersistMs',
      ]) {
        expect(typeof stats[field]).toBe('number');
        expect(Number.isFinite(stats[field])).toBe(true);
        expect(stats[field]).toBeGreaterThanOrEqual(0);
      }
      expect(stats.recordCount).toBe(63);
      expect(stats.pageCount).toBe(1);
      expect(stats.upgradePersistMs).toBe(0);
      expect(stats.decryptMs).toBeGreaterThan(0);
      expect(stats.hydrateMs).toBeGreaterThan(0);

      store.clear();
      expect(store.getLastLoadStats()).toBeNull();
      expect(store.getLastWriteStats()).toBeNull();
      expect(store.getAll()).toEqual([]);
      expect(store.count()).toBe(0);
      expect(store.isReady()).toBe(false);

      store.initEmpty(harness.fixture.dekKey);
      expect(store.isReady()).toBe(true);
      expect(store.count()).toBe(0);
      expect(store.getAll('tag')).toEqual([]);
      expect(store.getLastLoadStats()).toBeNull();
      expect(store.getLastWriteStats()).toBeNull();
    });
  });

  test('batch encrypt is bounded-parallel, ordered and rejects with the lowest-index error', async () => {
    await withHarness(async (harness) => {
      await seedSmoke(harness);
      const store = harness.modules.store;
      const cryptoMod = harness.modules.crypto;
      await store.load(harness.fixture.dekKey);
      const original = cryptoMod.encryptRecord;
      let active = 0;
      let maxActive = 0;
      cryptoMod.encryptRecord = function (recordId, payload, key) {
        active += 1;
        if (active > maxActive) maxActive = active;
        return new Promise(function (resolve) {
          setTimeout(resolve, 1);
        })
          .then(function () {
            return original.call(cryptoMod, recordId, payload, key);
          })
          .finally(function () {
            active -= 1;
          });
      };
      const puts = [];
      for (let i = 0; i < 20; i++) {
        puts.push({
          kind: 'tag',
          id: id(0x500000 + i),
          payload: tagPayload('Parallel ' + i),
        });
      }
      try {
        const res = await store.applyBatch({ puts, deletes: [] });
        expect(res).toEqual({ put: 20, deleted: 0 });
      } finally {
        cryptoMod.encryptRecord = original;
      }
      expect(maxActive).toBeLessThanOrEqual(8);
      expect(maxActive).toBeGreaterThan(1);
      const names = store.getAll('tag').slice(-20).map((tag) => tag.name);
      expect(names).toEqual(puts.map((p) => p.payload.name));

      // Lowest-index encrypt error is reported; cache/index stay unchanged.
      const before = store.getAll('tag').map((t) => t.id);
      cryptoMod.encryptRecord = function (recordId, payload, key) {
        if (recordId === id(0x600002) || recordId === id(0x600001)) {
          const err = new Error('encrypt fail ' + recordId);
          err.code = 'ENCRYPT_FAILED';
          return Promise.reject(err);
        }
        return original.call(cryptoMod, recordId, payload, key);
      };
      let caught = null;
      try {
        await store.applyBatch({
          puts: [
            { kind: 'tag', id: id(0x600001), payload: tagPayload('Fail one') },
            { kind: 'tag', id: id(0x600002), payload: tagPayload('Fail two') },
            { kind: 'tag', id: id(0x600003), payload: tagPayload('Fail three') },
          ],
          deletes: [],
        });
      } catch (err) {
        caught = err;
      } finally {
        cryptoMod.encryptRecord = original;
      }
      expect(caught).not.toBeNull();
      expect(caught.message).toBe('encrypt fail ' + id(0x600001));
      expect(store.getAll('tag').map((t) => t.id)).toEqual(before);
    });
  });
});

describe('rule-actions preview and write-only mutations', () => {
  async function makeRuleActionsHarness() {
    const envelopes = new Map();
    const writes = [];
    const apiStub = {
      failPut: false,
      failBatch: false,
      writes: writes,
      records: {
        list: function (payload) {
          const limit = (payload && payload.limit) || 500;
          const cursor = payload && payload.cursor;
          const ids = Array.from(envelopes.keys()).sort();
          let start = 0;
          if (cursor) {
            start = ids.findIndex((id) => id > cursor);
            if (start === -1) start = ids.length;
          }
          const page = ids.slice(start, start + limit);
          const items = page.map((id) => envelopes.get(id));
          const nextCursor = start + page.length < ids.length ? page[page.length - 1] : null;
          return Promise.resolve({ items, nextCursor });
        },
        put: function (payload) {
          if (apiStub.failPut) {
            const err = new Error('forced put failure');
            err.code = 'INTERNAL_ERROR';
            return Promise.reject(err);
          }
          writes.push({ kind: 'put', id: payload.id });
          envelopes.set(payload.id, {
            id: payload.id,
            iv: payload.iv,
            ciphertext: payload.ciphertext,
            updatedAt: STAMP,
          });
          return Promise.resolve(envelopes.get(payload.id));
        },
        delete: function (payload) {
          writes.push({ kind: 'delete', id: payload.id });
          envelopes.delete(payload.id);
          return Promise.resolve(null);
        },
        batch: function (payload) {
          if (apiStub.failBatch) {
            const err = new Error('forced api failure');
            err.code = 'INTERNAL_ERROR';
            return Promise.reject(err);
          }
          const puts = (payload && payload.puts) || [];
          const deletes = (payload && payload.deletes) || [];
          puts.forEach((put) => {
            writes.push({ kind: 'put', id: put.id });
            envelopes.set(put.id, { id: put.id, iv: put.iv, ciphertext: put.ciphertext, updatedAt: STAMP });
          });
          deletes.forEach((id) => {
            writes.push({ kind: 'delete', id });
            envelopes.delete(id);
          });
          return Promise.resolve({ put: puts.length, deleted: deletes.length });
        },
      },
    };
    const loader = createAmdLoader({
      jsDir: JS_DIR,
      templatesDir: TEMPLATES_DIR,
      handlebars: null,
      values: { api: apiStub },
    });
    const store = loader.load('components/encrypted-store');
    const ruleActions = loader.load('components/rule-actions');
    const crypto = loader.load('util/crypto');
    const vault = await crypto.createVaultEnvelope('pw-014', 'rule-actions@example.com', {
      iterations: 100,
    });
    store.initEmpty(vault.dekKey);
    const tagA = id(0x100);
    const tagB = id(0x101);
    const rule1 = id(0x200);
    const rule2 = id(0x201);
    const tx1 = id(0x301);
    const tx2 = id(0x302);
    await store.applyBatch({
      puts: [
        { kind: 'tag', id: tagA, payload: tagPayload('groceries') },
        { kind: 'tag', id: tagB, payload: tagPayload('travel') },
        { kind: 'tag_rule', id: rule1, payload: rulePayload(tagA, { pattern: 'REWE', priority: 100 }) },
        { kind: 'tag_rule', id: rule2, payload: rulePayload(tagB, { pattern: 'Cafe', priority: 200 }) },
        { kind: 'transaction', id: tx1, payload: txPayload({ title: 'REWE Einkauf' }) },
        { kind: 'transaction', id: tx2, payload: txPayload({ title: 'Cafe Trip' }) },
      ],
      deletes: [],
    });
    writes.length = 0;
    return { store, ruleActions, apiStub, writes, ids: { tagA, tagB, rule1, rule2, tx1, tx2 } };
  }

  test('previewRule validates and counts matching transactions without writes', async () => {
    const { store, ruleActions, writes, ids } = await makeRuleActionsHarness();
    const beforeTx = store.getAll('transaction').map(deep);
    const beforeRules = store.getAll('tag_rule').map(deep);
    const preview = await ruleActions.previewRule(
      { tagId: ids.tagA, match: 'contains', pattern: 'REWE', flags: null, caseSensitive: false, enabled: true },
      null
    );
    expect(preview).toEqual({ enabled: true, matchCount: 1 });
    const disabled = await ruleActions.previewRule(
      { tagId: ids.tagA, match: 'contains', pattern: 'REWE', flags: null, caseSensitive: false, enabled: false },
      null
    );
    expect(disabled).toEqual({ enabled: false, matchCount: 0 });
    const edited = await ruleActions.previewRule(
      { tagId: ids.tagB, match: 'contains', pattern: 'Cafe', flags: null, caseSensitive: false, enabled: true },
      ids.rule1
    );
    expect(edited).toEqual({ enabled: true, matchCount: 1 });
    for (const [input, code] of [
      [{ tagId: ids.tagA, match: 'regex', pattern: '[', flags: 'i', caseSensitive: false, enabled: true }, 'INVALID_REGEX'],
      [{ tagId: ids.tagA, match: 'contains', pattern: '', flags: null, caseSensitive: false, enabled: true }, 'INVALID_PATTERN'],
      [{ tagId: ids.tagA, match: 'contains', pattern: 'x', flags: null, caseSensitive: false, enabled: true, priority: -1 }, 'INVALID_PRIORITY'],
    ]) {
      let caught = null;
      try {
        await ruleActions.previewRule(input, null);
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe(code);
    }
    let unknown = null;
    try {
      await ruleActions.previewRule(
        { tagId: ids.tagA, match: 'contains', pattern: 'REWE', enabled: true },
        'f'.repeat(32)
      );
    } catch (err) {
      unknown = err;
    }
    expect(unknown && unknown.code).toBe('RULE_NOT_FOUND');
    expect(writes).toEqual([]);
    expect(store.getAll('transaction').map(deep)).toEqual(beforeTx);
    expect(store.getAll('tag_rule').map(deep)).toEqual(beforeRules);
  });

  test('createRule/updateRule/setRuleEnabled/deleteRule/reorderRules write only rules, never mutate views', async () => {
    const { store, ruleActions, writes, ids } = await makeRuleActionsHarness();
    const oldTx1 = store.get(ids.tx1);
    const oldTx2 = store.get(ids.tx2);
    const oldTagA = store.get(ids.tagA);
    const oldRule1 = store.get(ids.rule1);
    const snapshotTx1 = deep(oldTx1);
    const snapshotTx2 = deep(oldTx2);
    const snapshotTag = deep(oldTagA);
    const snapshotRule = deep(oldRule1);

    const created = await ruleActions.createRule({
      tagId: ids.tagB,
      match: 'contains',
      pattern: 'Einkauf',
      flags: null,
      caseSensitive: false,
      enabled: true,
    });
    expect(created.rule.pattern).toBe('Einkauf');
    expect(Object.prototype.hasOwnProperty.call(created, 'reapply')).toBe(false);
    expect(writes.slice()).toEqual([{ kind: 'put', id: created.rule.id }]);
    writes.length = 0;
    expect(oldTx1).toEqual(snapshotTx1);
    expect(oldTx2).toEqual(snapshotTx2);
    expect(store.get(ids.tx1)).toBe(oldTx1);
    expect(store.get(ids.tx2)).toBe(oldTx2);

    const oldRuleCreated = store.get(created.rule.id);
    const snapshotOldRuleCreated = deep(oldRuleCreated);
    const updated = await ruleActions.updateRule(created.rule.id, {
      tagId: ids.tagB,
      match: 'contains',
      pattern: 'Einkauf Plus',
      flags: null,
      caseSensitive: false,
      enabled: true,
    });
    expect(updated.rule.pattern).toBe('Einkauf Plus');
    expect(Object.prototype.hasOwnProperty.call(updated, 'reapply')).toBe(false);
    expect(writes.slice()).toEqual([{ kind: 'put', id: created.rule.id }]);
    writes.length = 0;
    expect(oldRuleCreated).toEqual(snapshotOldRuleCreated);
    expect(store.get(ids.tx1)).toBe(oldTx1);

    const oldRule1BeforeToggle = store.get(ids.rule1);
    const snapshotRule1BeforeToggle = deep(oldRule1BeforeToggle);
    const toggled = await ruleActions.setRuleEnabled(ids.rule1, false);
    expect(toggled.rule.enabled).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(toggled, 'reapply')).toBe(false);
    expect(writes.slice()).toEqual([{ kind: 'put', id: ids.rule1 }]);
    writes.length = 0;
    expect(oldRule1BeforeToggle).toEqual(snapshotRule1BeforeToggle);
    expect(store.get(ids.rule1).enabled).toBe(false);
    expect(store.get(ids.tx1)).toBe(oldTx1);
    expect(oldTx1).toEqual(snapshotTx1);

    const rulesNow = store.getAll('tag_rule');
    const oldRulesSnapshots = new Map(rulesNow.map((r) => [r.id, deep(r)]));
    const reordered = await ruleActions.reorderRules(rulesNow.slice().reverse().map((r) => r.id));
    expect(Object.prototype.hasOwnProperty.call(reordered, 'reapply')).toBe(false);
    expect(reordered.items.length).toBe(rulesNow.length);
    expect(reordered.items[0].priority).toBe(100);
    expect(writes.every((w) => w.kind === 'put' && w.id !== ids.tx1 && w.id !== ids.tx2)).toBe(true);
    expect(writes.length).toBe(2);
    writes.length = 0;
    for (const r of rulesNow) {
      expect(r).toEqual(oldRulesSnapshots.get(r.id));
    }
    expect(store.get(ids.tx1)).toBe(oldTx1);
    expect(store.get(ids.tx2)).toBe(oldTx2);

    const oldRuleToDelete = store.get(ids.rule2);
    const oldRuleSnapshot = deep(oldRuleToDelete);
    const deleted = await ruleActions.deleteRule(ids.rule2);
    expect(deleted).toEqual({ deleted: ids.rule2 });
    expect(Object.prototype.hasOwnProperty.call(deleted, 'reapply')).toBe(false);
    expect(writes.slice()).toEqual([{ kind: 'delete', id: ids.rule2 }]);
    expect(oldRuleToDelete).toEqual(oldRuleSnapshot);
    expect(store.get(ids.rule2)).toBeNull();
    expect(store.get(ids.tx2)).toBe(oldTx2);
    expect(oldTagA).toEqual(snapshotTag);
    expect(oldRule1).toEqual(snapshotRule);
  });

  test('failed rule-actions persistence leaves views/cache unchanged and old views untouched', async () => {
    const { store, ruleActions, apiStub, ids } = await makeRuleActionsHarness();
    const txBefore = store.get(ids.tx1);
    const ruleBefore = store.get(ids.rule2);
    const snapshotTx = deep(txBefore);
    const snapshotRule = deep(ruleBefore);
    const beforeSnapshots = {
      transactions: store.getAll('transaction').map(deep),
      tags: store.getAll('tag').map(deep),
      rules: store.getAll('tag_rule').map(deep),
    };

    apiStub.failPut = true;
    let caught = null;
    try {
      await ruleActions.setRuleEnabled(ids.rule2, false);
    } catch (err) {
      caught = err;
    } finally {
      apiStub.failPut = false;
    }
    expect(caught && caught.code).toBe('INTERNAL_ERROR');
    expect(txBefore).toEqual(snapshotTx);
    expect(ruleBefore).toEqual(snapshotRule);
    expect(store.get(ids.tx1)).toBe(txBefore);
    expect(store.get(ids.rule2)).toBe(ruleBefore);
    expect(store.getAll('transaction').map(deep)).toEqual(beforeSnapshots.transactions);
    expect(store.getAll('tag').map(deep)).toEqual(beforeSnapshots.tags);
    expect(store.getAll('tag_rule').map(deep)).toEqual(beforeSnapshots.rules);

    const result = await ruleActions.setRuleEnabled(ids.rule2, false);
    expect(result.rule.enabled).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(result, 'reapply')).toBe(false);
    expect(store.get(ids.rule2).enabled).toBe(false);
    expect(ruleBefore.enabled).toBe(true);
    expect(store.get(ids.tx1)).toBe(txBefore);
  });
});
