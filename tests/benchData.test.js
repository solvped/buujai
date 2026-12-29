/**
 * Unit tests for the shared pure benchmark modules (013):
 * bench/profiles.js, bench/data.js, bench/stats.js, bench/budgets.js.
 */
import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAmdLoader } from './browser/amd.js';
import { SCENARIOS_META } from './bench/lib/scenarios.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const profiles = loader.load('bench/profiles');
const data = loader.load('bench/data');
const stats = loader.load('bench/stats');
const budgets = loader.load('bench/budgets');
const records = loader.load('util/records');

const COUNT_KEYS = ['transactions', 'tags', 'tagRules', 'redactionRules', 'importBatches', 'years'];

function pickCounts(obj) {
  const out = {};
  for (const key of COUNT_KEYS) out[key] = obj[key];
  return out;
}

function allRecords(dataset) {
  const out = [];
  for (const kind of data.KINDS) {
    for (const rec of dataset.records[kind]) out.push({ kind, rec });
  }
  return out;
}

function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

describe('bench/profiles.js', () => {
  test('fixed profiles expose exactly the spec counts', () => {
    expect(pickCounts(profiles.getProfile('smoke'))).toEqual({
      transactions: 50,
      tags: 5,
      tagRules: 5,
      redactionRules: 2,
      importBatches: 1,
      years: 1,
    });
    expect(pickCounts(profiles.getProfile('year'))).toEqual({
      transactions: 2000,
      tags: 30,
      tagRules: 60,
      redactionRules: 5,
      importBatches: 12,
      years: 1,
    });
    expect(pickCounts(profiles.getProfile('heavy'))).toEqual({
      transactions: 25000,
      tags: 150,
      tagRules: 300,
      redactionRules: 25,
      importBatches: 100,
      years: 5,
    });
    expect(pickCounts(profiles.getProfile('extreme'))).toEqual({
      transactions: 100000,
      tags: 500,
      tagRules: 1000,
      redactionRules: 50,
      importBatches: 400,
      years: 10,
    });
    expect(pickCounts(profiles.SMOKE)).toEqual(pickCounts(profiles.PROFILES.smoke));
  });

  test('scalingProfile(N) matches the exact formulas including caps', () => {
    const expected = {
      1000: { transactions: 1000, tags: 13, tagRules: 25, redactionRules: 2, importBatches: 4, years: 1 },
      2000: { transactions: 2000, tags: 25, tagRules: 50, redactionRules: 2, importBatches: 8, years: 1 },
      5000: { transactions: 5000, tags: 63, tagRules: 125, redactionRules: 2, importBatches: 20, years: 1 },
      10000: { transactions: 10000, tags: 125, tagRules: 250, redactionRules: 2, importBatches: 40, years: 2 },
      25000: { transactions: 25000, tags: 313, tagRules: 625, redactionRules: 3, importBatches: 100, years: 5 },
      50000: { transactions: 50000, tags: 500, tagRules: 1000, redactionRules: 5, importBatches: 200, years: 10 },
      100000: { transactions: 100000, tags: 500, tagRules: 1000, redactionRules: 10, importBatches: 400, years: 10 },
    };
    expect(profiles.SCALING_NS).toEqual([1000, 2000, 5000, 10000, 25000, 50000, 100000]);
    for (const n of profiles.SCALING_NS) {
      expect(pickCounts(profiles.scalingProfile(n))).toEqual(expected[n]);
    }
    expect(() => profiles.scalingProfile(0)).toThrow(/positive integer/);
    expect(() => profiles.scalingProfile(1.5)).toThrow(/positive integer/);
  });

  test('profile names are validated and listed', () => {
    expect(profiles.listProfiles()).toEqual(['smoke', 'year', 'heavy', 'extreme', 'scaling']);
    expect(profiles.isProfileName('year')).toBe(true);
    expect(profiles.isProfileName('scaling')).toBe(true);
    expect(profiles.isProfileName('bogus')).toBe(false);
    expect(() => profiles.getProfile('bogus')).toThrow(/Unknown profile: bogus/);
    expect(() => profiles.getProfile('bogus')).toThrow(/smoke, year, heavy, extreme, scaling/);
    expect(() => profiles.getProfile('scaling')).toThrow(/scalingProfile/);
  });
});

describe('bench/data.js', () => {
  test('same profile + seed builds deeply identical datasets', () => {
    const a = data.buildDataset('smoke', { seed: profiles.DEFAULT_SEED });
    const b = data.buildDataset('smoke', { seed: profiles.DEFAULT_SEED });
    expect(JSON.stringify(a.records)).toBe(JSON.stringify(b.records));
    expect(a).toEqual(b);
    expect(pickCounts(a.counts)).toEqual(pickCounts(profiles.getProfile('smoke')));
    for (const kind of data.KINDS) {
      expect(a.records[kind].map((r) => r.id)).toEqual(b.records[kind].map((r) => r.id));
    }
  });

  test('different seed changes ids and titles; counts match profiles exactly', () => {
    const a = data.buildDataset('smoke', { seed: 111 });
    const b = data.buildDataset('smoke', { seed: 222 });
    for (const kind of data.KINDS) {
      expect(a.records[kind].map((r) => r.id)).not.toEqual(b.records[kind].map((r) => r.id));
    }
    expect(a.records.transaction.map((r) => r.payload.title)).not.toEqual(
      b.records.transaction.map((r) => r.payload.title)
    );
    const year = data.buildDataset('year', { seed: profiles.DEFAULT_SEED });
    for (const [name, ds] of [
      ['smoke', a],
      ['year', year],
    ]) {
      const counts = profiles.getProfile(name);
      expect(ds.profile).toBe(name);
      expect(pickCounts(ds.counts)).toEqual(counts);
      expect(ds.records.tag.length).toBe(counts.tags);
      expect(ds.records.tag_rule.length).toBe(counts.tagRules);
      expect(ds.records.transaction.length).toBe(counts.transactions);
      expect(ds.records.redaction_rule.length).toBe(counts.redactionRules);
      expect(ds.records.import_batch.length).toBe(counts.importBatches);
      for (const kind of data.KINDS) expect(ds.flat[kind].length).toBe(ds.records[kind].length);
    }
  });

  test('smoke and year datasets are valid and internally consistent', () => {
    for (const name of ['smoke', 'year']) {
      const dataset = data.buildDataset(name, { seed: profiles.DEFAULT_SEED });
      const counts = profiles.getProfile(name);
      const all = allRecords(dataset);
      const ids = new Set();
      expect(data.RECORD_VERSION).toBe(2);
      for (const { kind, rec } of all) {
        expect(rec.kind).toBe(kind);
        expect(rec.id).toMatch(/^[0-9a-f]{32}$/);
        expect(ids.has(rec.id)).toBe(false);
        ids.add(rec.id);
        expect(rec.payload.v).toBe(2);
        expect(rec.payload.kind).toBe(kind);
        expect(() => records.validateRecord(kind, rec.payload, { id: rec.id, version: 2 })).not.toThrow();
      }
      expect(() =>
        records.validateAll(all.map(({ rec }) => ({ id: rec.id, payload: rec.payload })), { version: 2 })
      ).not.toThrow();

      const tagIds = new Set(dataset.records.tag.map((r) => r.id));
      const batchIds = new Set(dataset.records.import_batch.map((r) => r.id));
      const tagNames = new Set();
      for (const rec of dataset.records.tag) {
        const key = String(rec.payload.name).toLowerCase();
        expect(tagNames.has(key)).toBe(false);
        tagNames.add(key);
      }
      const minYear = data.END_YEAR - counts.years + 1;
      for (const rec of dataset.records.transaction) {
        const p = rec.payload;
        expect(p.title).toBe(p.title.trim());
        expect(p.title.length).toBeGreaterThanOrEqual(1);
        expect(p.title.length).toBeLessThanOrEqual(512);
        expect(isIsoDate(p.occurredOn)).toBe(true);
        const year = Number(p.occurredOn.slice(0, 4));
        expect(year).toBeGreaterThanOrEqual(minYear);
        expect(year).toBeLessThanOrEqual(data.END_YEAR);
        expect(Number.isSafeInteger(p.amountMinor)).toBe(true);
        expect(p.fingerprint).toMatch(/^[0-9a-f]{64}$/);
        expect(Array.isArray(p.tags)).toBe(true);
        const seenAssignments = new Set();
        for (const assignment of p.tags) {
          expect(tagIds.has(assignment.tagId)).toBe(true);
          expect(seenAssignments.has(assignment.tagId)).toBe(false);
          seenAssignments.add(assignment.tagId);
        }
        if (p.source === 'csv') {
          expect(batchIds.has(p.importBatchId)).toBe(true);
          expect(p.sourceRow).toBeGreaterThan(0);
        } else {
          expect(p.source).toBe('manual');
          expect(p.importBatchId).toBeNull();
          expect(p.sourceRow).toBeNull();
        }
      }
      const rules = dataset.records.tag_rule;
      const priorities = new Set();
      rules.forEach((rec, index) => {
        expect(rec.payload.priority).toBe((index + 1) * 100);
        expect(priorities.has(rec.payload.priority)).toBe(false);
        priorities.add(rec.payload.priority);
        if (rec.payload.priority <= (index > 0 ? rules[index - 1].payload.priority : -Infinity)) {
          throw new Error(name + ': priorities must be strictly increasing');
        }
        expect(tagIds.has(rec.payload.tagId)).toBe(true);
      });
      expect(priorities.size).toBe(counts.tagRules);
      dataset.records.redaction_rule.forEach((rec, index) => {
        expect(rec.payload.position).toBe(index);
      });
    }
  });

  test('heavy/extreme datasets pass sampled validation and structural invariants', () => {
    for (const name of ['heavy', 'extreme']) {
      const counts = profiles.getProfile(name);
      const dataset = data.buildDataset(name, { seed: profiles.DEFAULT_SEED });
      expect(pickCounts(dataset.counts)).toEqual(pickCounts(counts));

      const expectedTotal =
        counts.transactions +
        counts.tags +
        counts.tagRules +
        counts.redactionRules +
        counts.importBatches;
      const all = allRecords(dataset);
      expect(all.length).toBe(expectedTotal);

      const ids = new Set();
      for (const { rec } of all) {
        if (!/^[0-9a-f]{32}$/.test(rec.id)) throw new Error(name + ': invalid id');
        if (ids.has(rec.id)) throw new Error(name + ': duplicate id');
        ids.add(rec.id);
      }
      expect(ids.size).toBe(expectedTotal);

      // Deterministic sample per kind passes the real record validator.
      for (const kind of data.KINDS) {
        const list = dataset.records[kind];
        expect(list.length).toBeGreaterThan(0);
        const indexes = [0, Math.floor(list.length / 4), Math.floor(list.length / 2), Math.floor((3 * list.length) / 4), list.length - 1];
        for (const index of new Set(indexes)) {
          const rec = list[index];
          expect(rec.kind).toBe(kind);
          expect(rec.payload.v).toBe(2);
          expect(rec.payload.kind).toBe(kind);
          expect(() => records.validateRecord(kind, rec.payload, { id: rec.id, version: 2 })).not.toThrow();
        }
      }

      const tagIds = new Set();
      const tagNames = new Set();
      for (const rec of dataset.records.tag) {
        tagIds.add(rec.id);
        const key = String(rec.payload.name).toLowerCase();
        if (tagNames.has(key)) throw new Error(name + ': duplicate tag name');
        tagNames.add(key);
      }
      const batchIds = new Set(dataset.records.import_batch.map((r) => r.id));

      const priorities = new Set();
      const tagRuleCount = counts.tagRules;
      expect(tagRuleCount).toBeGreaterThan(100);
      dataset.records.tag_rule.forEach((rec, index) => {
        const priority = rec.payload.priority;
        const expected = Math.round(-10000 + ((index + 1) * 20000) / (tagRuleCount + 1));
        if (!Number.isInteger(priority) || priority < -10000 || priority > 10000) {
          throw new Error(name + ': priority out of validator range');
        }
        if (priority !== expected) throw new Error(name + ': priority formula mismatch at ' + index);
        if (priorities.has(priority)) throw new Error(name + ': duplicate priority');
        if (index > 0 && priority <= dataset.records.tag_rule[index - 1].payload.priority) {
          throw new Error(name + ': priorities must be strictly increasing');
        }
        priorities.add(priority);
        if (!tagIds.has(rec.payload.tagId)) throw new Error(name + ': dangling rule tag');
      });
      expect(priorities.size).toBe(tagRuleCount);
      expect(dataset.records.tag_rule[0].payload.priority).toBeGreaterThan(-10000);

      dataset.records.redaction_rule.forEach((rec, index) => {
        if (rec.payload.position !== index) throw new Error(name + ': redaction position');
        expect(() => records.validateRecord('redaction_rule', rec.payload, { id: rec.id, version: 2 })).not.toThrow();
      });

      const minYear = data.END_YEAR - counts.years + 1;
      for (const rec of dataset.records.transaction) {
        const p = rec.payload;
        if (!isIsoDate(p.occurredOn)) throw new Error(name + ': invalid date');
        const year = Number(p.occurredOn.slice(0, 4));
        if (year < minYear || year > data.END_YEAR) throw new Error(name + ': date outside range');
        if (!Number.isSafeInteger(p.amountMinor)) throw new Error(name + ': amount not safe int');
        if (p.comment !== '') throw new Error(name + ': transaction comment must be empty');
        if (!/^[0-9a-f]{64}$/.test(p.fingerprint)) throw new Error(name + ': bad fingerprint');
        if (p.title !== p.title.trim() || p.title.length < 1 || p.title.length > 512) {
          throw new Error(name + ': invalid title');
        }
        for (const assignment of p.tags) {
          if (!tagIds.has(assignment.tagId)) throw new Error(name + ': dangling tag assignment');
        }
        if (p.source === 'csv' && !batchIds.has(p.importBatchId)) {
          throw new Error(name + ': dangling import batch');
        }
      }
    }
  });

  test('scaling datasets use the amended priority scheme for every N', () => {
    for (const n of profiles.SCALING_NS) {
      const profile = profiles.scalingProfile(n);
      const dataset = data.buildDataset(profile, { seed: profiles.DEFAULT_SEED });
      const tagRuleCount = dataset.records.tag_rule.length;
      expect(tagRuleCount).toBe(profile.tagRules);
      const priorities = new Set();
      let previous = -Infinity;
      dataset.records.tag_rule.forEach((rec, index) => {
        const priority = rec.payload.priority;
        const expected =
          tagRuleCount <= 100
            ? (index + 1) * 100
            : Math.round(-10000 + ((index + 1) * 20000) / (tagRuleCount + 1));
        if (!Number.isInteger(priority) || priority < -10000 || priority > 10000) {
          throw new Error('scaling N=' + n + ': priority out of validator range');
        }
        if (priority !== expected) {
          throw new Error('scaling N=' + n + ': priority formula mismatch at ' + index);
        }
        if (priority <= previous) {
          throw new Error('scaling N=' + n + ': priorities must be strictly increasing');
        }
        if (priorities.has(priority)) {
          throw new Error('scaling N=' + n + ': duplicate priority');
        }
        previous = priority;
        priorities.add(priority);
        expect(() => records.validateRecord('tag_rule', rec.payload, { id: rec.id, version: 2 })).not.toThrow();
      });
      expect(priorities.size).toBe(tagRuleCount);
      const first = dataset.records.tag_rule[0].payload.priority;
      const last = dataset.records.tag_rule[tagRuleCount - 1].payload.priority;
      if (tagRuleCount <= 100) {
        expect(first).toBe(100);
        expect(last).toBe(tagRuleCount * 100);
      } else {
        expect(first).toBe(Math.round(-10000 + 20000 / (tagRuleCount + 1)));
        expect(last).toBe(Math.round(-10000 + (tagRuleCount * 20000) / (tagRuleCount + 1)));
        expect(first).toBeGreaterThan(-10000);
        expect(last).toBeLessThan(10000);
      }
    }
  });

  test('summaryOf matches direct recomputation and shape checks hold', () => {
    const encoder = new TextEncoder();
    for (const name of ['smoke', 'year']) {
      const dataset = data.buildDataset(name, { seed: profiles.DEFAULT_SEED });
      const summary = data.summaryOf(dataset);
      expect(summary.counts).toEqual(pickCounts(dataset.counts));
      let totalBytes = 0;
      for (const kind of data.KINDS) {
        const list = dataset.records[kind];
        expect(summary.recordCounts[kind]).toBe(list.length);
        let bytes = 0;
        for (const rec of list) bytes += encoder.encode(JSON.stringify(rec.payload)).length;
        expect(summary.plaintextBytes[kind]).toBe(bytes);
        expect(bytes / list.length).toBeGreaterThan(0);
        totalBytes += bytes;
      }
      expect(summary.plaintextBytes.total).toBe(totalBytes);

      const txs = dataset.records.transaction;
      const expenses = txs.filter((r) => r.payload.amountMinor < 0).length;
      expect(expenses).toBeGreaterThan(txs.length / 2);
      expect(txs.some((r) => r.payload.amountMinor > 0)).toBe(true);
      for (const rec of txs) expect(rec.payload.tags.length).toBeLessThanOrEqual(3);
      const avgTitle =
        txs.reduce((sum, rec) => sum + rec.payload.title.length, 0) / txs.length;
      expect(avgTitle).toBeGreaterThanOrEqual(15);
      expect(avgTitle).toBeLessThanOrEqual(80);
    }
  });

  test('createPrng is deterministic, seed-sensitive and has no Math.random dependency', () => {
    const a = data.createPrng(1234);
    const b = data.createPrng(1234);
    const c = data.createPrng(1235);
    const seqA = [a(), a(), a()];
    const seqB = [b(), b(), b()];
    const seqC = [c(), c(), c()];
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    const intVal = a.int(5, 5);
    expect(intVal).toBe(5);
  });
});

describe('bench/stats.js', () => {
  test('summarize follows nearest-rank median and p95 definitions', () => {
    expect(stats.summarize([1, 2, 3, 4, 5])).toEqual({
      n: 5,
      min: 1,
      median: 3,
      p95: 5,
      max: 5,
      mean: 3,
    });
    expect(stats.summarize([7])).toEqual({ n: 1, min: 7, median: 7, p95: 7, max: 7, mean: 7 });
    expect(stats.summarize([4, 1, 3, 2])).toEqual({
      n: 4,
      min: 1,
      median: 2.5,
      p95: 4,
      max: 4,
      mean: 2.5,
    });
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(stats.summarize(ten).median).toBe(5.5);
    expect(stats.summarize(ten).p95).toBe(10);
    const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(stats.summarize(twenty).p95).toBe(19); // ceil(0.95*20)-1 = 18
    expect(() => stats.summarize([])).toThrow(/at least one sample/);
    expect(() => stats.summarize([1, NaN])).toThrow(/finite number/);
  });

  test('round and formatMs produce stable strings', () => {
    expect(stats.round(3.14159, 2)).toBe(3.14);
    expect(stats.round(3.14159, 4)).toBe(3.1416);
    expect(stats.round(12.345, 0)).toBe(12);
    expect(stats.formatMs(12.345, 2)).toBe('12.35 ms');
    expect(stats.formatMs(1, 0)).toBe('1 ms');
    expect(stats.formatMs(0.5)).toBe('0.50 ms');
    expect(() => stats.round(Infinity, 2)).toThrow();
    expect(() => stats.round(1, -1)).toThrow();
  });
});

describe('bench/budgets.js', () => {
  test('every scenario registered in scenarios.js has a budget/INFO entry', () => {
    for (const meta of SCENARIOS_META) {
      expect(Object.prototype.hasOwnProperty.call(budgets.BUDGETS, meta.id)).toBe(true);
      const entry = budgets.entryFor(meta.id);
      expect(entry.metric).toBeTruthy();
      expect(entry.unit).toBe(meta.unit);
      expect(budgets.budgetFor(meta.id, 'smoke')).toBeNull();
      expect(budgets.evaluate(meta.id, 'smoke', 123456)).toBe('INFO');
    }
    expect(budgets.GATED_PROFILES).toEqual(['year', 'heavy', 'extreme']);
    expect(() => budgets.entryFor('not.a.scenario')).toThrow(/Unknown scenario budget/);
  });

  test('anchor budgets and PASS/FAIL thresholds match the spec', () => {
    expect(budgets.budgetFor('store.load.total', 'year')).toBe(1500);
    expect(budgets.budgetFor('store.load.total', 'heavy')).toBe(7500);
    expect(budgets.budgetFor('store.load.total', 'extreme')).toBe(30000);
    expect(budgets.budgetFor('api.records.list.page1000', 'year')).toBe(100);
    expect(budgets.budgetFor('api.records.list.page1000', 'heavy')).toBe(100);
    expect(budgets.budgetFor('api.records.list.page1000', 'extreme')).toBe(100);
    expect(budgets.budgetFor('ui.ready.reports', 'year')).toBe(100);
    expect(budgets.budgetFor('ui.ready.reports', 'heavy')).toBe(100);
    expect(budgets.budgetFor('ui.ready.reports', 'extreme')).toBeNull();
    expect(budgets.budgetFor('crypto.packed.load', 'year')).toBeNull();
    expect(budgets.budgetFor('store.applyBatch.5000puts', 'extreme')).toBeNull();
    expect(budgets.budgetFor('store.load.memory', 'year')).toBe(30);

    expect(budgets.evaluate('store.load.total', 'year', 1500)).toBe('PASS');
    expect(budgets.evaluate('store.load.total', 'year', 1500.0001)).toBe('FAIL');
    expect(budgets.evaluate('store.load.total', 'heavy', 7500)).toBe('PASS');
    expect(budgets.evaluate('store.load.total', 'extreme', 30001)).toBe('FAIL');
    expect(budgets.evaluate('api.records.list.page1000', 'extreme', 100)).toBe('PASS');
    expect(budgets.evaluate('api.records.list.page1000', 'extreme', 100.1)).toBe('FAIL');
    expect(budgets.evaluate('crypto.packed.load', 'year', 999999)).toBe('INFO');
  });

  test('--budget-scale scales ms/MB budgets but never ratios', () => {
    expect(budgets.budgetFor('store.load.total', 'year', { budgetScale: 2 })).toBe(3000);
    expect(budgets.evaluate('store.load.total', 'year', 3000, { budgetScale: 2 })).toBe('PASS');
    expect(budgets.evaluate('store.load.total', 'year', 3000.01, { budgetScale: 2 })).toBe('FAIL');
    expect(budgets.budgetFor('store.load.memory', 'year', { budgetScale: 0.5 })).toBe(15);
    expect(budgets.budgetFor('storage.wire.ratio', 'year', { budgetScale: 10 })).toBe(1.25);
    expect(budgets.evaluate('storage.wire.ratio', 'year', 1.25, { budgetScale: 10 })).toBe('PASS');
    expect(budgets.evaluate('storage.wire.ratio', 'year', 1.26, { budgetScale: 0.01 })).toBe('FAIL');
    expect(budgets.budgetFor('storage.expansion', 'year', { budgetScale: 100 })).toBe(2.0);

    const ok = {
      transaction: 2.0,
      tag: 2.5,
      tag_rule: 2.5,
      redaction_rule: 2.5,
      import_batch: 2.5,
      weighted: 2.0,
    };
    expect(budgets.evaluate('storage.expansion', 'year', ok, { budgetScale: 100 })).toBe('PASS');
    expect(
      budgets.evaluate('storage.expansion', 'year', { ...ok, transaction: 2.01 }, { budgetScale: 0.01 })
    ).toBe('FAIL');
    expect(
      budgets.evaluate('storage.expansion', 'year', { ...ok, tag: 2.51 }, { budgetScale: 100 })
    ).toBe('FAIL');
    expect(
      budgets.evaluate('storage.expansion', 'year', { ...ok, weighted: 2.01 }, { budgetScale: 100 })
    ).toBe('FAIL');
  });

  test('non-positive or invalid budget scales throw', () => {
    expect(() => budgets.normalizeBudgetScale({ budgetScale: 0 })).toThrow(/positive number/);
    expect(() => budgets.normalizeBudgetScale({ budgetScale: -1 })).toThrow(/positive number/);
    expect(() => budgets.normalizeBudgetScale({ budgetScale: NaN })).toThrow(/positive number/);
    expect(() => budgets.budgetFor('store.load.total', 'year', { budgetScale: 0 })).toThrow();
    expect(() => budgets.evaluate('store.load.total', 'year', 1, { budgetScale: -2 })).toThrow();
  });
});
