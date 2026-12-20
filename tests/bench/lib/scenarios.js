/**
 * Scenario registry for the 013 Bun benchmark runner.
 *
 * The ESM module only exports metadata + a factory; importing it for unit
 * tests does not require crypto, api or a database. Every scenario calls the
 * real production modules supplied on `ctx` (crypto, api, encrypted-store,
 * util/*) except the bench-only packed prototype and handler-level api.*
 * scenarios, which construct requests directly.
 */

export const UI_STEP_LISTS = {
  'ui.ready.reports': [
    "store.getAll('transaction')",
    "store.getAll('tag')",
    'reportsUtil.availableYears',
    "store.getAll('transaction')",
    "store.getAll('tag')",
    'reportsUtil.availableYears',
    'reportsUtil.resolveFilter',
    'reportsUtil.yearlyReport',
  ],
  'ui.ready.reportsMonth': [
    "store.getAll('transaction')",
    "store.getAll('tag')",
    'reportsUtil.availableYears',
    "store.getAll('transaction')",
    "store.getAll('tag')",
    'reportsUtil.availableYears',
    'reportsUtil.resolveFilter',
    'reportsUtil.monthlyReport',
  ],
  'ui.ready.transactions': [
    "store.getAll('tag')",
    'tags.sortByName',
    "store.getAll('transaction')",
    'transactionsUtil.list',
  ],
  'ui.ready.tags': [
    "store.getAll('tag')",
    "store.getAll('transaction')",
    "store.getAll('tag_rule')",
    'tags.aggregateCounts',
    'tags.sortByName',
  ],
  'ui.ready.rules': [
    "store.getAll('tag')",
    'tags.sortByName',
    "store.getAll('tag_rule')",
    'rules.sortByPriorityId',
    'tagRules.ruleToView',
  ],
  'ui.ready.redaction': ["store.getAll('redaction_rule')", 'redactionRules.sortByPositionId'],
  'ui.action.transactions.search': [
    "store.getAll('tag')",
    'tags.sortByName',
    "store.getAll('transaction')",
    'transactionsUtil.list',
  ],
  'ui.action.transactions.page2': [
    "store.getAll('tag')",
    'tags.sortByName',
    "store.getAll('transaction')",
    'transactionsUtil.list',
  ],
  'ui.action.transactions.filterTag': [
    "store.getAll('tag')",
    'tags.sortByName',
    "store.getAll('transaction')",
    'transactionsUtil.list',
  ],
  'ui.action.reports.monthSwitch': [
    "store.getAll('transaction')",
    "store.getAll('tag')",
    'reportsUtil.availableYears',
    "store.getAll('transaction')",
    "store.getAll('tag')",
    'reportsUtil.availableYears',
    'reportsUtil.resolveFilter',
    'reportsUtil.monthlyReport',
  ],
  'ui.action.reports.prevYear': [
    "store.getAll('transaction')",
    "store.getAll('tag')",
    'reportsUtil.availableYears',
    "store.getAll('transaction')",
    "store.getAll('tag')",
    'reportsUtil.availableYears',
    'reportsUtil.resolveFilter',
    'reportsUtil.yearlyReport',
  ],
};

const ALL_PROFILES = ['smoke', 'year', 'heavy', 'extreme'];
const GATED_PROFILES = ['year', 'heavy', 'extreme'];
const NOT_SMOKE = ['year', 'heavy', 'extreme'];

const UI_IDS = Object.keys(UI_STEP_LISTS);

/**
 * Static metadata (also used by `--list`, `--only` validation and budget
 * coverage tests).
 */
export const SCENARIOS_META = [
  { id: 'crypto.deriveKek', layer: 'crypto', metric: '2SKD deriveKek (PBKDF2 650k + HKDF + XOR)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'crypto.encrypt.record', layer: 'crypto', metric: 'encryptRecord per record (500-op batch)', unit: 'ms/record', profiles: ALL_PROFILES },
  { id: 'crypto.decrypt.record', layer: 'crypto', metric: 'decryptRecord per record (500-op batch)', unit: 'ms/record', profiles: ALL_PROFILES },
  { id: 'crypto.sha256', layer: 'crypto', metric: 'sha256Hex per hash (500-op batch)', unit: 'ms/hash', profiles: ALL_PROFILES },
  { id: 'crypto.packed.load', layer: 'crypto', metric: 'packed transaction-chunk load prototype (bench-only)', unit: 'ms', profiles: NOT_SMOKE },
  { id: 'crypto.packed.edit', layer: 'crypto', metric: 'packed transaction-chunk single edit prototype (bench-only)', unit: 'ms', profiles: NOT_SMOKE },

  { id: 'api.records.list.page1000', layer: 'api', metric: 'GET /api/records?limit=1000 (pages 1-5)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'api.records.put.single', layer: 'api', metric: 'PUT /api/records/:id', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'api.records.batch.200puts', layer: 'api', metric: 'POST /api/records/batch with 200 puts', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'api.records.batch.500deletes', layer: 'api', metric: 'POST /api/records/batch with 500 deletes', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'api.records.fullLoad.pages', layer: 'api', metric: 'fetch every /api/records page (handler only)', unit: 'ms', profiles: ALL_PROFILES },

  { id: 'store.load.total', layer: 'store', metric: 'encrypted-store.load() wall time', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'store.load.fetch', layer: 'store', metric: 'load phase: fetch + JSON envelope parse', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'store.load.decrypt', layer: 'store', metric: 'load phase: decryptRecord + JSON parse', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'store.load.validate', layer: 'store', metric: 'load phase: per-record validate + cross-validate', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'store.load.memory', layer: 'store', metric: 'heap growth after load', unit: 'MB', profiles: ALL_PROFILES },
  { id: 'store.getAll.transactions', layer: 'store', metric: 'encrypted-store.getAll("transaction") JSON clone', unit: 'ms', profiles: ALL_PROFILES },

  { id: 'store.save.transaction', layer: 'store', metric: 'encrypted-store.save("transaction", edited)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'store.save.newTag', layer: 'store', metric: 'encrypted-store.save("tag", new tag)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'store.remove.transaction', layer: 'store', metric: 'encrypted-store.remove(id)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'store.applyBatch.200puts', layer: 'store', metric: 'encrypted-store.applyBatch with 200 new transactions', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'store.applyBatch.5000puts', layer: 'store', metric: 'encrypted-store.applyBatch with 5000 new transactions', unit: 'ms', profiles: NOT_SMOKE },
  { id: 'import.commit.500rows', layer: 'store', metric: 'import parse/build/fingerprint/tag/redact/commit (500 rows)', unit: 'ms', profiles: NOT_SMOKE },

  ...UI_IDS.map((id) => ({
    id,
    layer: 'ui',
    metric: id.indexOf('ui.ready.') === 0 ? 'post-decrypt view readiness: ' + id.slice('ui.ready.'.length) : 'post-decrypt read interaction: ' + id.slice('ui.action.'.length),
    unit: 'ms',
    profiles: ALL_PROFILES,
  })),

  { id: 'domain.transactions.list', layer: 'domain', metric: 'transactionsUtil.list(year, limit 50)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'domain.transactions.search', layer: 'domain', metric: 'transactionsUtil.list(q="market", limit 50)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'domain.reports.yearly', layer: 'domain', metric: 'reportsUtil.yearlyReport(year)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'domain.reports.monthly', layer: 'domain', metric: 'reportsUtil.monthlyReport(year, month 1)', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'domain.tagRules.diff', layer: 'domain', metric: 'tagRules.computeDiff over all rules', unit: 'ms', profiles: ALL_PROFILES },
  { id: 'domain.redaction.scrub', layer: 'domain', metric: 'apply all redaction rules to every title', unit: 'ms', profiles: ALL_PROFILES },

  { id: 'storage.expansion', layer: 'storage', metric: 'encrypted envelope chars / plaintext JSON chars', unit: 'ratio', profiles: ALL_PROFILES },
  { id: 'storage.db.bytes', layer: 'storage', metric: 'SQLite page_count * page_size after seeding', unit: 'MB', profiles: ALL_PROFILES },
  { id: 'storage.wire.ratio', layer: 'storage', metric: 'JSON response chars / envelope chars', unit: 'ratio', profiles: ALL_PROFILES },

  { id: 'scaling.load.total', layer: 'scaling', metric: 'scaling curve: encrypted-store.load()', unit: 'ms', profiles: ['scaling'] },
  { id: 'scaling.memory', layer: 'scaling', metric: 'scaling curve: heap growth after load', unit: 'MB', profiles: ['scaling'] },
  { id: 'scaling.save.transaction', layer: 'scaling', metric: 'scaling curve: encrypted-store.save("transaction")', unit: 'ms', profiles: ['scaling'] },
  { id: 'scaling.getAll.transactions', layer: 'scaling', metric: 'scaling curve: encrypted-store.getAll("transaction")', unit: 'ms', profiles: ['scaling'] },
  { id: 'scaling.api.list.page1000', layer: 'scaling', metric: 'scaling curve: GET /api/records?limit=1000', unit: 'ms', profiles: ['scaling'] },
  { id: 'scaling.domain.reports.yearly', layer: 'scaling', metric: 'scaling curve: reportsUtil.yearlyReport()', unit: 'ms', profiles: ['scaling'] },
  { id: 'scaling.ui.readyReports', layer: 'scaling', metric: 'scaling curve: ui.ready.reports sequence', unit: 'ms', profiles: ['scaling'] },
  { id: 'scaling.ui.readyTransactions', layer: 'scaling', metric: 'scaling curve: ui.ready.transactions sequence', unit: 'ms', profiles: ['scaling'] },
  { id: 'scaling.ui.actionSearch', layer: 'scaling', metric: 'scaling curve: ui.action.transactions.search sequence', unit: 'ms', profiles: ['scaling'] },
];

export const SCENARIO_IDS = SCENARIOS_META.map((s) => s.id);
export const SCENARIO_META_BY_ID = Object.fromEntries(SCENARIOS_META.map((s) => [s.id, s]));

// ---------------------------------------------------------------------------
// small deterministic helpers (tests/bench only)
// ---------------------------------------------------------------------------

function now() {
  return performance.now();
}

function pad(n, w) {
  return String(n).padStart(w, '0');
}

function hexIdFrom(prng) {
  let out = '';
  for (let i = 0; i < 16; i++) {
    const b = Math.floor(prng() * 256);
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

function makePrng(ctx, salt) {
  return ctx.data.createPrng((Number(ctx.seed) ^ Number(salt)) >>> 0);
}

function makeSyntheticTransactions(ctx, count, salt, prefix) {
  const prng = makePrng(ctx, salt);
  const lastYear = ctx.data.END_YEAR;
  const vocab = ctx.data.MERCHANT_VOCABULARY;
  const ids = new Set();
  const out = [];
  for (let i = 0; i < count; i++) {
    let id = hexIdFrom(prng);
    while (ids.has(id)) id = hexIdFrom(prng);
    ids.add(id);
    const merchant = vocab[Math.floor(prng() * vocab.length)];
    const occurredOn = lastYear + '-' + pad(1 + Math.floor(prng() * 12), 2) + '-' + pad(1 + Math.floor(prng() * 28), 2);
    let fingerprint = '';
    for (let j = 0; j < 64; j++) fingerprint += Math.floor(prng() * 16).toString(16);
    const amountMinor = -Math.round(500 + prng() * 24500);
    out.push({
      id,
      occurredOn,
      title: (prefix || 'BENCH SYNTHETIC') + ' ' + merchant + ' *' + pad(100000 + i, 6),
      amountMinor,
      currency: 'EUR',
      fingerprint,
      source: 'manual',
      importBatchId: null,
      sourceRow: null,
      tags: [],
      createdAt: '2026-11-30T12:00:00.000Z',
    });
  }
  return out;
}

function toPayload(tx) {
  const payload = Object.assign({}, tx);
  delete payload.id;
  return payload;
}

function requestBytesSince(ctx, startIndex) {
  let bytes = 0;
  for (let i = startIndex; i < ctx.harness.fetchLog.length; i++) {
    const body = ctx.harness.fetchLog[i].body;
    if (typeof body === 'string') bytes += body.length;
  }
  return bytes;
}

function normalizeError(err) {
  if (err && err.code) return err.code + ': ' + err.message;
  return err && err.message ? err.message : String(err);
}

function assertStatus(res, action) {
  if (res.status < 200 || res.status >= 300) {
    throw new Error(action + ' failed with status ' + res.status);
  }
  return res;
}

async function insertEncryptedDirect(ctx, id, payload) {
  const env = await ctx.crypto.encryptRecord(id, payload, ctx.fixture.dekKey);
  ctx.db
    .query(
      'INSERT OR REPLACE INTO encrypted_records (id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?)'
    )
    .run(id, env.iv, env.ciphertext, '2026-12-01T00:00:00.000Z');
  return { iv: env.iv, ciphertext: env.ciphertext };
}

function mb(bytes) {
  return bytes / (1024 * 1024);
}

function heapUsed() {
  return typeof process !== 'undefined' && process.memoryUsage ? process.memoryUsage().heapUsed : 0;
}

function gc() {
  try {
    if (typeof Bun !== 'undefined' && typeof Bun.gc === 'function') Bun.gc(true);
  } catch {
    /* ignore */
  }
}

function ensureCleanup(ctx, fn) {
  ctx.onCleanup(fn);
}

// ---------------------------------------------------------------------------
// UI sequences (same store + util data path as the views)
// ---------------------------------------------------------------------------

function uiReportsSequence(ctx, yearInput, month, reportKind) {
  const steps = [];
  steps.push("store.getAll('transaction')");
  let transactions = ctx.store.getAll('transaction');
  steps.push("store.getAll('tag')");
  let tags = ctx.store.getAll('tag');
  steps.push('reportsUtil.availableYears');
  let years = ctx.reports.availableYears(transactions);
  let year = yearInput;
  if (year === null || year === undefined) year = years.default;

  // fetchReport() repeats the reads (views/reports.js load() + fetchReport()).
  steps.push("store.getAll('transaction')");
  transactions = ctx.store.getAll('transaction');
  steps.push("store.getAll('tag')");
  tags = ctx.store.getAll('tag');
  steps.push('reportsUtil.availableYears');
  years = ctx.reports.availableYears(transactions);
  steps.push('reportsUtil.resolveFilter');
  const filter = ctx.reports.resolveFilter(tags || [], {});

  if (month) {
    steps.push('reportsUtil.monthlyReport');
    const data = ctx.reports.monthlyReport(transactions || [], tags || [], {
      year,
      month,
      filter,
      limit: 50,
      offset: 0,
    });
    return {
      steps,
      details: { year, month, transactions: data.transactionsTotal, months: null, years: years.years.length },
    };
  }
  steps.push('reportsUtil.yearlyReport');
  const data = ctx.reports.yearlyReport(transactions || [], tags || [], { year, filter });
  return {
    steps,
    details: { year, month: null, transactions: data.totals.transactionCount, months: data.months.length, years: years.years.length },
  };
}

function uiTransactionsSequence(ctx, params, filterFirstTag) {
  const steps = [];
  steps.push("store.getAll('tag')");
  const tags = ctx.store.getAll('tag');
  steps.push('tags.sortByName');
  tags.sort((a, b) => {
    const an = String(a.name).toLowerCase();
    const bn = String(b.name).toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
  let listParams = Object.assign({}, params);
  if (filterFirstTag) {
    const tagId = tags.length ? tags[0].id : null;
    listParams = tagId ? { tagIds: [tagId], limit: 50, offset: 0 } : { limit: 50, offset: 0 };
  }
  steps.push("store.getAll('transaction')");
  const transactions = ctx.store.getAll('transaction');
  steps.push('transactionsUtil.list');
  const result = ctx.transactions.list(transactions, tags, listParams);
  return { steps, details: { total: result.total, items: result.items.length, params: listParams } };
}

function uiTagsSequence(ctx) {
  const steps = [];
  steps.push("store.getAll('tag')");
  const tags = ctx.store.getAll('tag');
  steps.push("store.getAll('transaction')");
  const transactions = ctx.store.getAll('transaction');
  steps.push("store.getAll('tag_rule')");
  const rules = ctx.store.getAll('tag_rule');
  steps.push('tags.aggregateCounts');
  const counts = {};
  transactions.forEach((tx) => {
    const seen = {};
    (tx.tags || []).forEach((assignment) => {
      const tagId = assignment.tagId !== undefined ? assignment.tagId : assignment.id;
      if (seen[tagId]) return;
      seen[tagId] = true;
      counts[tagId] = (counts[tagId] || 0) + 1;
    });
  });
  const ruleCounts = {};
  rules.forEach((rule) => {
    ruleCounts[rule.tagId] = (ruleCounts[rule.tagId] || 0) + 1;
  });
  tags.forEach((tag) => {
    tag.transactionCount = counts[tag.id] || 0;
    tag.ruleCount = ruleCounts[tag.id] || 0;
  });
  steps.push('tags.sortByName');
  tags.sort((a, b) => {
    const an = String(a.name).toLowerCase();
    const bn = String(b.name).toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
  return { steps, details: { tags: tags.length, transactions: transactions.length, rules: rules.length } };
}

function uiRulesSequence(ctx) {
  const steps = [];
  steps.push("store.getAll('tag')");
  const tags = ctx.store.getAll('tag');
  steps.push('tags.sortByName');
  tags.sort((a, b) => {
    const an = String(a.name).toLowerCase();
    const bn = String(b.name).toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
  steps.push("store.getAll('tag_rule')");
  const rules = ctx.store.getAll('tag_rule');
  steps.push('rules.sortByPriorityId');
  rules.sort((a, b) => {
    const pa = a.priority === undefined ? 100 : a.priority;
    const pb = b.priority === undefined ? 100 : b.priority;
    if (pa !== pb) return pa - pb;
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  });
  steps.push('tagRules.ruleToView');
  const views = rules.map((rule) => ctx.tagRules.ruleToView(rule, tags));
  return { steps, details: { tags: tags.length, rules: views.length } };
}

function uiRedactionSequence(ctx) {
  const steps = [];
  steps.push("store.getAll('redaction_rule')");
  const rules = ctx.store.getAll('redaction_rule');
  steps.push('redactionRules.sortByPositionId');
  rules.sort((a, b) => {
    if (a.position !== b.position) return a.position - b.position;
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  });
  return { steps, details: { rules: rules.length } };
}

function runUiSequence(ctx, id) {
  const lastYear = ctx.data.END_YEAR;
  if (id === 'ui.ready.reports') return uiReportsSequence(ctx, lastYear, null, 'yearly');
  if (id === 'ui.ready.reportsMonth') return uiReportsSequence(ctx, lastYear, 1, 'monthly');
  if (id === 'ui.ready.transactions') {
    return uiTransactionsSequence(ctx, { limit: 50, offset: 0 });
  }
  if (id === 'ui.ready.tags') return uiTagsSequence(ctx);
  if (id === 'ui.ready.rules') return uiRulesSequence(ctx);
  if (id === 'ui.ready.redaction') return uiRedactionSequence(ctx);
  if (id === 'ui.action.transactions.search') {
    return uiTransactionsSequence(ctx, { q: 'market', limit: 50, offset: 0 });
  }
  if (id === 'ui.action.transactions.page2') {
    return uiTransactionsSequence(ctx, { limit: 50, offset: 50 });
  }
  if (id === 'ui.action.transactions.filterTag') {
    return uiTransactionsSequence(ctx, {}, true);
  }
  if (id === 'ui.action.reports.monthSwitch') return uiReportsSequence(ctx, lastYear, 6, 'monthly');
  if (id === 'ui.action.reports.prevYear') return uiReportsSequence(ctx, lastYear - 1, null, 'yearly');
  throw new Error('Unknown ui scenario: ' + id);
}

// ---------------------------------------------------------------------------
// scenario factory
// ---------------------------------------------------------------------------

/**
 * Build runnable scenarios bound to the current profile context.
 * @param {object} ctx
 * @returns {Array<{id: string, layer: string, metric: string, unit: string, profiles: string[], run: Function}>}
 */
export function createScenarios(ctx) {
  const scenarios = new Map();

  function add(id, run) {
    const meta = SCENARIO_META_BY_ID[id];
    if (!meta) throw new Error('Unregistered scenario id: ' + id);
    scenarios.set(id, { ...meta, run });
  }

  const load = () => ctx.store.getAll('transaction');

  // --- crypto -------------------------------------------------------------

  add('crypto.deriveKek', async () => {
    const started = now();
    await ctx.crypto.deriveKek(
      ctx.fixture.password,
      ctx.fixture.email,
      ctx.fixture.envelope.salt,
      ctx.fixture.envelope.iterations,
      ctx.fixture.secretKey
    );
    const ms = now() - started;
    return { sample: ms, details: { iterations: ctx.fixture.envelope.iterations } };
  });

  function sampleCryptoRecords() {
    const kinds = ['transaction', 'tag', 'tag_rule', 'redaction_rule', 'import_batch'];
    const pool = [];
    for (const kind of kinds) {
      for (const rec of ctx.dataset.records[kind] || []) pool.push(rec);
      if (pool.length >= 500) break;
    }
    if (pool.length === 0) throw new Error('Dataset has no records');
    return pool.slice(0, Math.min(500, pool.length));
  }

  add('crypto.encrypt.record', async () => {
    const sample = sampleCryptoRecords();
    const OPS = 500;
    let plaintextBytes = 0;
    for (const rec of sample) plaintextBytes += JSON.stringify(rec.payload).length;
    const avg = plaintextBytes / sample.length;
    const started = now();
    for (let i = 0; i < OPS; i++) {
      const rec = sample[i % sample.length];
      await ctx.crypto.encryptRecord(rec.id, rec.payload, ctx.fixture.dekKey);
    }
    const ms = now() - started;
    return { sample: ms / OPS, details: { ops: OPS, sampleRecords: sample.length, avgPlaintextBytes: avg } };
  });

  add('crypto.decrypt.record', async () => {
    const sample = sampleCryptoRecords();
    const OPS = 500;
    if (!ctx.shared.cryptoEnvelopes) {
      const map = new Map();
      for (const rec of sample) {
        const env = await ctx.crypto.encryptRecord(rec.id, rec.payload, ctx.fixture.dekKey);
        map.set(rec.id, env);
      }
      ctx.shared.cryptoEnvelopes = map;
    }
    let payloadBytes = 0;
    for (const rec of sample) payloadBytes += JSON.stringify(rec.payload).length;
    const avg = payloadBytes / sample.length;
    const started = now();
    for (let i = 0; i < OPS; i++) {
      const rec = sample[i % sample.length];
      await ctx.crypto.decryptRecord(rec.id, ctx.shared.cryptoEnvelopes.get(rec.id), ctx.fixture.dekKey);
    }
    const ms = now() - started;
    return { sample: ms / OPS, details: { ops: OPS, sampleRecords: sample.length, avgPayloadBytes: avg } };
  });

  add('crypto.sha256', async () => {
    const txs = ctx.dataset.flat.transaction || [];
    if (txs.length === 0) throw new Error('Dataset has no transactions');
    const sample = txs.slice(0, Math.min(500, txs.length)).map(
      (tx) => tx.occurredOn + '\u0000' + tx.title + '\u0000' + String(tx.amountMinor) + '\u0000' + tx.currency
    );
    const OPS = 500;
    const started = now();
    for (let i = 0; i < OPS; i++) {
      await ctx.crypto.sha256Hex(sample[i % sample.length]);
    }
    const ms = now() - started;
    return { sample: ms / OPS, details: { ops: OPS, sampleCount: sample.length } };
  });

  add('crypto.packed.load', async () => {
    const allTx = ctx.dataset.records.transaction;
    const N = Math.min(allTx.length, 5000);
    if (N === 0) throw new Error('No transactions for packed load');
    const txs = allTx.slice(0, N);
    const chunkSizes = [50, 100, 250];
    const results = {};
    let best = null;

    for (const size of chunkSizes) {
      const chunks = [];
      for (let i = 0; i < txs.length; i += size) {
        const slice = txs.slice(i, i + size);
        const chunkIndex = chunks.length + 1;
        chunks.push({
          id: chunkIndex.toString(16).padStart(32, '0'),
          payload: { v: 1, kind: 'transaction_chunk', items: slice.map((rec) => rec.payload) },
        });
      }
      const startEnc = now();
      const envelopes = [];
      for (const chunk of chunks) {
        envelopes.push(await ctx.crypto.encryptRecord(chunk.id, chunk.payload, ctx.fixture.dekKey));
      }
      const encMs = now() - startEnc;
      const startDec = now();
      for (let i = 0; i < chunks.length; i++) {
        await ctx.crypto.decryptRecord(chunks[i].id, envelopes[i], ctx.fixture.dekKey);
      }
      const decMs = now() - startDec;
      const packedMs = encMs + decMs;
      const projectedFull = (packedMs / N) * ctx.profileCounts.transactions;
      const result = {
        chunkSize: size,
        chunks: chunks.length,
        packedMs,
        projectedFullProfileMs: projectedFull,
      };
      results['chunk' + size] = result;
      if (!best || projectedFull < best.projectedFullProfileMs) best = { ...result };
    }

    // Individual reference: 500-record sample extrapolated.
    const indivCount = Math.min(500, txs.length);
    const indivTxs = txs.slice(0, indivCount);
    const indivStart = now();
    const indivEnvs = [];
    for (const rec of indivTxs) {
      indivEnvs.push(await ctx.crypto.encryptRecord(rec.id, rec.payload, ctx.fixture.dekKey));
    }
    for (let i = 0; i < indivTxs.length; i++) {
      await ctx.crypto.decryptRecord(indivTxs[i].id, indivEnvs[i], ctx.fixture.dekKey);
    }
    const indivMs = now() - indivStart;
    const perTx = indivMs / indivCount;
    const individualProjectedFull = perTx * ctx.profileCounts.transactions;
    const speedup = best.projectedFullProfileMs > 0 ? individualProjectedFull / best.projectedFullProfileMs : 0;

    const chunkDetails = {};
    for (const size of chunkSizes) {
      const r = results['chunk' + size];
      chunkDetails['chunk' + size] = {
        chunks: r.chunks,
        packedMs: r.packedMs,
        projectedFullProfileMs: r.projectedFullProfileMs,
        speedup: r.projectedFullProfileMs > 0 ? individualProjectedFull / r.projectedFullProfileMs : 0,
      };
    }

    return {
      sample: best.projectedFullProfileMs,
      details: {
        n: N,
        chunkSizes,
        ...chunkDetails,
        bestChunkSize: best.chunkSize,
        individualSampleMs: indivMs,
        individualPerTxMs: perTx,
        individualProjectedMs: individualProjectedFull,
        speedup,
      },
    };
  });

  add('crypto.packed.edit', async () => {
    const txs = ctx.dataset.records.transaction.slice(0, 100);
    if (txs.length < 100) throw new Error('Not enough transactions for packed edit');
    const items = txs.map((rec) => rec.payload);
    const chunkId = '1'.padStart(32, '0');
    const chunkPayload = { v: 1, kind: 'transaction_chunk', items };
    const chunkEnv = await ctx.crypto.encryptRecord(chunkId, chunkPayload, ctx.fixture.dekKey);

    const ITER = 10;
    const startChunk = now();
    let lastPlain = null;
    for (let i = 0; i < ITER; i++) {
      lastPlain = await ctx.crypto.decryptRecord(chunkId, chunkEnv, ctx.fixture.dekKey);
      lastPlain.items[0].title = 'BENCH packed edit ' + i;
      await ctx.crypto.encryptRecord(chunkId, lastPlain, ctx.fixture.dekKey);
    }
    const chunkMs = (now() - startChunk) / ITER;

    const singleId = txs[0].id;
    const singlePayload = txs[0].payload;
    const singleEnv = await ctx.crypto.encryptRecord(singleId, singlePayload, ctx.fixture.dekKey);
    const startSingle = now();
    for (let i = 0; i < 200; i++) {
      const plain = await ctx.crypto.decryptRecord(singleId, singleEnv, ctx.fixture.dekKey);
      plain.title = 'BENCH single edit ' + i;
      await ctx.crypto.encryptRecord(singleId, plain, ctx.fixture.dekKey);
    }
    const singleMs = (now() - startSingle) / 200;

    return {
      sample: chunkMs,
      details: {
        chunkItems: items.length,
        chunkEditMs: chunkMs,
        individualEditMs: singleMs,
        speedup: singleMs > 0 ? chunkMs / singleMs : 0,
      },
    };
  });

  // --- api ----------------------------------------------------------------

  async function pageCursors() {
    if (ctx.shared.pageCursors) return ctx.shared.pageCursors;
    const cursors = [null];
    let last = null;
    for (let page = 1; page < 5; page++) {
      const res = await ctx.harness.rawRequest('GET', '/api/records?limit=1000' + (last ? '&cursor=' + last : ''));
      assertStatus(res, 'GET /api/records');
      const items = res.json && res.json.data && res.json.data.items ? res.json.data.items : [];
      const next = res.json && res.json.data ? res.json.data.nextCursor : null;
      if (!next || items.length === 0) break;
      cursors.push(next);
      last = next;
    }
    ctx.shared.pageCursors = cursors;
    return cursors;
  }

  add('api.records.list.page1000', async (sampleIndex) => {
    const cursors = await pageCursors();
    const cursor = cursors[Math.max(0, sampleIndex) % cursors.length];
    const path = '/api/records?limit=1000' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    const started = now();
    const res = await ctx.harness.rawRequest('GET', path);
    const ms = now() - started;
    assertStatus(res, 'GET /api/records');
    const items = res.json && res.json.data ? res.json.data.items : [];
    let pageBytes = 0;
    for (const item of items) pageBytes += String(item.id).length + String(item.iv).length + String(item.ciphertext).length;
    return { sample: ms, details: { pageBytes: res.text.length, items: items.length, envelopeChars: pageBytes, cursor: Boolean(cursor) } };
  });

  add('api.records.put.single', async () => {
    const id = 'f'.repeat(31) + '1';
    const base = makeSyntheticTransactions(ctx, 1, 0x51a7, 'BENCH API PUT')[0];
    base.id = id;
    if (!ctx.shared.apiPutSeeded) {
      await insertEncryptedDirect(ctx, id, toPayload(base));
      ctx.shared.apiPutSeeded = true;
      ensureCleanup(ctx, async () => {
        ctx.harness.deleteRows([id]);
      });
    }
    const seq = (ctx.shared.apiPutSeq = (ctx.shared.apiPutSeq || 0) + 1);
    const edited = Object.assign({}, base, { title: base.title + ' edit ' + seq });
    const env = await ctx.crypto.encryptRecord(id, toPayload(edited), ctx.fixture.dekKey);
    const body = { iv: env.iv, ciphertext: env.ciphertext };
    const started = now();
    const res = await ctx.harness.rawRequest('PUT', '/api/records/' + id, body);
    const ms = now() - started;
    assertStatus(res, 'PUT /api/records/:id');
    return { sample: ms, details: { bodyBytes: JSON.stringify(body).length } };
  });

  function actionCount(requested) {
    if (ctx.profileName === 'smoke') return Math.min(requested, ctx.profileCounts.transactions);
    return requested;
  }

  add('api.records.batch.200puts', async () => {
    const base = makeSyntheticTransactions(ctx, actionCount(200), 0x2007, 'BENCH API BATCH 200');
    const ids = base.map((tx) => tx.id);
    if (!ctx.shared.apiBatch200Seeded) {
      ctx.shared.apiBatch200Seeded = true;
      ensureCleanup(ctx, async () => {
        ctx.harness.deleteRows(ids);
      });
    }
    const seq = (ctx.shared.apiBatch200Seq = (ctx.shared.apiBatch200Seq || 0) + 1);
    const puts = [];
    for (let i = 0; i < base.length; i++) {
      const tx = Object.assign({}, base[i], { title: base[i].title + ' r' + seq });
      const payload = toPayload(tx);
      const env = await ctx.crypto.encryptRecord(tx.id, payload, ctx.fixture.dekKey);
      puts.push({ id: tx.id, iv: env.iv, ciphertext: env.ciphertext });
    }
    const body = { puts, deletes: [] };
    const bodyText = JSON.stringify(body);
    const started = now();
    const res = await ctx.harness.rawRequest('POST', '/api/records/batch', body);
    const ms = now() - started;
    assertStatus(res, 'POST /api/records/batch puts');
    return { sample: ms, details: { bodyBytes: bodyText.length, puts: puts.length } };
  });

  add('api.records.batch.500deletes', async () => {
    const base = makeSyntheticTransactions(ctx, actionCount(500), 0x500d, 'BENCH API DELETE 500');
    const ids = base.map((tx) => tx.id);
    if (!ctx.shared.apiDelete500Init) {
      ctx.shared.apiDelete500Init = true;
      const encrypted = [];
      for (const tx of base) {
        const env = await ctx.crypto.encryptRecord(tx.id, toPayload(tx), ctx.fixture.dekKey);
        encrypted.push({ id: tx.id, iv: env.iv, ciphertext: env.ciphertext });
      }
      ctx.shared.apiDelete500Rows = encrypted;
      ensureCleanup(ctx, async () => {
        ctx.harness.deleteRows(ids);
      });
    }
    // Seed the throwaway rows for this sample outside the timed request.
    const insert = ctx.db.prepare(
      'INSERT OR REPLACE INTO encrypted_records (id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?)'
    );
    const seedRun = ctx.db.transaction((list) => {
      for (const row of list) insert.run(row.id, row.iv, row.ciphertext, '2026-12-01T00:00:00.000Z');
    });
    seedRun(ctx.shared.apiDelete500Rows);
    const body = { puts: [], deletes: ids };
    const bodyText = JSON.stringify(body);
    const started = now();
    const res = await ctx.harness.rawRequest('POST', '/api/records/batch', body);
    const ms = now() - started;
    assertStatus(res, 'POST /api/records/batch deletes');
    return { sample: ms, details: { bodyBytes: bodyText.length, deletes: ids.length } };
  });

  async function measureFullLoad() {
    const started = now();
    let cursor = null;
    let pageCount = 0;
    let responseChars = 0;
    for (;;) {
      const path = '/api/records?limit=1000' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
      const res = await ctx.harness.rawRequest('GET', path);
      assertStatus(res, 'GET /api/records full load');
      pageCount += 1;
      responseChars += res.text.length;
      const next = res.json && res.json.data ? res.json.data.nextCursor : null;
      if (!next) break;
      cursor = next;
    }
    const ms = now() - started;
    const result = { ms, pageCount, responseChars };
    ctx.shared.fullLoad = result;
    return result;
  }

  add('api.records.fullLoad.pages', async () => {
    const result = await measureFullLoad();
    return {
      sample: result.ms,
      details: { pageCount: result.pageCount, totalResponseChars: result.responseChars, responseChars: result.responseChars },
    };
  });

  // --- store load ---------------------------------------------------------

  function loadTimeDetails(stats) {
    return {
      recordCount: stats ? stats.recordCount : 0,
      pageCount: stats ? stats.pageCount : 0,
      fetchMs: stats ? stats.fetchMs : 0,
      decryptMs: stats ? stats.decryptMs : 0,
      validateRecordMs: stats ? stats.validateRecordMs : 0,
      crossValidateMs: stats ? stats.crossValidateMs : 0,
      hydrateMs: stats ? stats.hydrateMs : 0,
      upgradePersistMs: stats ? stats.upgradePersistMs : 0,
      totalMs: stats ? stats.totalMs : 0,
    };
  }

  add('store.load.total', async () => {
    ctx.store.clear();
    const started = now();
    await ctx.store.load(ctx.fixture.dekKey);
    const ms = now() - started;
    const stats = ctx.store.getLastLoadStats();
    return { sample: ms, details: loadTimeDetails(stats) };
  });

  add('store.load.fetch', async () => {
    ctx.store.clear();
    await ctx.store.load(ctx.fixture.dekKey);
    const stats = ctx.store.getLastLoadStats();
    return { sample: stats ? stats.fetchMs : 0, details: loadTimeDetails(stats) };
  });

  add('store.load.decrypt', async () => {
    ctx.store.clear();
    await ctx.store.load(ctx.fixture.dekKey);
    const stats = ctx.store.getLastLoadStats();
    return { sample: stats ? stats.decryptMs : 0, details: loadTimeDetails(stats) };
  });

  add('store.load.validate', async () => {
    ctx.store.clear();
    await ctx.store.load(ctx.fixture.dekKey);
    const stats = ctx.store.getLastLoadStats();
    return {
      sample: stats ? stats.validateRecordMs + stats.crossValidateMs : 0,
      details: loadTimeDetails(stats),
    };
  });

  add('store.load.memory', async () => {
    ctx.store.clear();
    gc();
    const before = heapUsed();
    await ctx.store.load(ctx.fixture.dekKey);
    gc();
    const after = heapUsed();
    const delta = mb(after - before);
    const stats = ctx.store.getLastLoadStats();
    return {
      sample: delta,
      details: {
        recordCount: stats ? stats.recordCount : ctx.store.count(),
        pageCount: stats ? stats.pageCount : 0,
        beforeMb: mb(before),
        afterMb: mb(after),
        deltaMb: delta,
      },
    };
  });

  add('store.getAll.transactions', async () => {
    if (!ctx.store.isReady()) await ctx.store.load(ctx.fixture.dekKey);
    const started = now();
    const all = ctx.store.getAll('transaction');
    const ms = now() - started;
    return { sample: ms, details: { count: all.length, retained: false } };
  });

  // --- store mutations ----------------------------------------------------

  add('store.save.transaction', async (sampleIndex) => {
    if (!ctx.store.isReady()) await ctx.store.load(ctx.fixture.dekKey);
    if (!ctx.shared.saveTxOriginal) {
      const original = ctx.store.getAll('transaction')[0];
      if (!original) throw new Error('No transaction to edit');
      ctx.shared.saveTxOriginal = original;
      ensureCleanup(ctx, async () => {
        await ctx.store.save('transaction', ctx.shared.saveTxOriginal);
      });
    }
    const original = ctx.shared.saveTxOriginal;
    const edited = Object.assign({}, original, {
      title: 'BENCH edited transaction ' + (ctx.shared.saveTxSeq = (ctx.shared.saveTxSeq || 0) + 1),
      amountMinor: original.amountMinor + 100,
    });
    const startIndex = ctx.harness.fetchLog.length;
    const started = now();
    await ctx.store.save('transaction', edited);
    const ms = now() - started;
    const stats = ctx.store.getLastWriteStats();
    return {
      sample: ms,
      details: {
        recordCount: stats ? stats.recordCount : ctx.store.count(),
        validateMs: stats ? stats.validateMs : 0,
        encryptMs: stats ? stats.encryptMs : 0,
        persistMs: stats ? stats.persistMs : 0,
        bodyBytes: requestBytesSince(ctx, startIndex),
      },
    };
  });

  add('store.save.newTag', async () => {
    if (!ctx.store.isReady()) await ctx.store.load(ctx.fixture.dekKey);
    const seq = (ctx.shared.saveTagSeq = (ctx.shared.saveTagSeq || 0) + 1);
    const prng = ctx.data.createPrng((Number(ctx.seed) ^ (0x7a9 + seq)) >>> 0);
    let id = '';
    for (let i = 0; i < 16; i++) id += Math.floor(prng() * 256).toString(16).padStart(2, '0');
    if (!ctx.shared.saveTagIds) {
      ctx.shared.saveTagIds = [];
      ensureCleanup(ctx, async () => {
        await ctx.store.removeMany(ctx.shared.saveTagIds);
      });
    }
    ctx.shared.saveTagIds.push(id);
    const record = {
      id,
      name: 'Bench New Tag ' + seq,
      color: '#0d6efd',
      createdAt: '2026-11-30T12:00:00.000Z',
    };
    const startIndex = ctx.harness.fetchLog.length;
    const started = now();
    await ctx.store.save('tag', record);
    const ms = now() - started;
    const stats = ctx.store.getLastWriteStats();
    return {
      sample: ms,
      details: {
        recordCount: stats ? stats.recordCount : ctx.store.count(),
        validateMs: stats ? stats.validateMs : 0,
        encryptMs: stats ? stats.encryptMs : 0,
        persistMs: stats ? stats.persistMs : 0,
        bodyBytes: requestBytesSince(ctx, startIndex),
      },
    };
  });

  add('store.remove.transaction', async () => {
    if (!ctx.store.isReady()) await ctx.store.load(ctx.fixture.dekKey);
    const seq = (ctx.shared.removeTxSeq = (ctx.shared.removeTxSeq || 0) + 1);
    const tx = makeSyntheticTransactions(ctx, 1, 0x7e40 + seq, 'BENCH REMOVE')[0];
    if (!ctx.shared.removeTxIds) {
      ctx.shared.removeTxIds = [];
      ensureCleanup(ctx, async () => {
        for (const id of ctx.shared.removeTxIds) {
          if (ctx.store.get(id)) await ctx.store.removeMany([id]);
          ctx.harness.deleteRows([id]);
        }
      });
    }
    ctx.shared.removeTxIds.push(tx.id);
    await ctx.store.save('transaction', tx); // excluded from timing
    const started = now();
    await ctx.store.remove(tx.id);
    const ms = now() - started;
    const stats = ctx.store.getLastWriteStats();
    return {
      sample: ms,
      details: {
        recordCount: stats ? stats.recordCount : ctx.store.count(),
        persistMs: stats ? stats.persistMs : 0,
        deleteCount: stats ? stats.deleteCount : 1,
      },
    };
  });

  function applyBatchScenario(id, batchSize, salt) {
    add(id, async (sampleIndex) => {
      if (!ctx.store.isReady()) await ctx.store.load(ctx.fixture.dekKey);
      if (!ctx.shared[id]) {
        const size = actionCount(batchSize);
        const txs = makeSyntheticTransactions(ctx, size, salt, 'BENCH BATCH');
        ctx.shared[id] = { txs, ids: txs.map((t) => t.id) };
        ensureCleanup(ctx, async () => {
          await ctx.store.removeMany(ctx.shared[id].ids);
        });
      }
      const state = ctx.shared[id];
      const seq = (state.seq = (state.seq || 0) + 1);
      const puts = state.txs.map((tx) => ({
        kind: 'transaction',
        id: tx.id,
        payload: Object.assign(toPayload(tx), { title: tx.title + ' r' + seq }),
      }));
      const startIndex = ctx.harness.fetchLog.length;
      const started = now();
      await ctx.store.applyBatch({ puts, deletes: [] });
      const ms = now() - started;
      const stats = ctx.store.getLastWriteStats();
      return {
        sample: ms,
        details: {
          recordCount: stats ? stats.recordCount : ctx.store.count(),
          validateMs: stats ? stats.validateMs : 0,
          encryptMs: stats ? stats.encryptMs : 0,
          persistMs: stats ? stats.persistMs : 0,
          putCount: stats ? stats.putCount : puts.length,
          bodyBytes: requestBytesSince(ctx, startIndex),
        },
      };
    });
  }

  applyBatchScenario('store.applyBatch.200puts', 200, 0x2200);
  applyBatchScenario('store.applyBatch.5000puts', 5000, 0x5500);

  add('import.commit.500rows', async () => {
    if (!ctx.store.isReady()) await ctx.store.load(ctx.fixture.dekKey);
    if (!ctx.shared.import500) {
      const prng = makePrng(ctx, 0x1a70);
      const vocab = ctx.data.MERCHANT_VOCABULARY;
      const lines = ['Date,Title,Amount,Currency'];
      for (let i = 0; i < 500; i++) {
        const merchant = vocab[Math.floor(prng() * vocab.length)];
        const month = 1 + Math.floor(prng() * 11);
        const day = 1 + Math.floor(prng() * 27);
        const title = merchant + ' *' + pad(300000 + i, 6);
        const cents = 100 + Math.floor(prng() * 24500);
        const amount = '-' + Math.floor(cents / 100) + '.' + pad(cents % 100, 2);
        lines.push(`2026-${pad(month, 2)}-${pad(day, 2)},"${title.replace(/"/g, '""')}",${amount},EUR`);
      }
      const csvText = lines.join('\n') + '\n';
      const ids = [];
      for (let i = 0; i < 500; i++) {
        const idPrng = ctx.data.createPrng((Number(ctx.seed) ^ (0x1d00 + i)) >>> 0);
        let id = '';
        for (let j = 0; j < 16; j++) id += Math.floor(idPrng() * 256).toString(16).padStart(2, '0');
        ids.push(id);
      }
      ctx.shared.import500 = { csvText, ids };
      ensureCleanup(ctx, async () => {
        await ctx.store.removeMany(ctx.shared.import500.ids);
      });
    }
    const { csvText, ids } = ctx.shared.import500;
    const tags = ctx.dataset.flat.tag;
    const tagNames = new Map(tags.map((t) => [t.id, t.name]));
    const rules = ctx.dataset.flat.tag_rule;
    const redactionRules = ctx.dataset.flat.redaction_rule;

    const startIndex = ctx.harness.fetchLog.length;
    const started = now();
    ctx.importUtil.detectStructure(csvText);
    const result = await ctx.importUtil.buildRows(
      csvText,
      {
        delimiter: ',',
        headerRow: 1,
        mapping: { date: 0, title: 1, amount: 2, sign: null },
        dateFormat: 'auto',
        decimalFormat: 'auto',
        amountSign: 'as-is',
        applyTagRules: true,
      },
      { existingFingerprints: new Set(), rules, tagNames }
    );
    const okRows = result.rows.filter((r) => r.status === 'ok');
    const createdAt = '2026-11-30T12:00:00.000Z';
    let plaintextBytes = 0;
    const puts = okRows.map((row, index) => {
      const title = ctx.redaction.redactTitle(row.title, redactionRules);
      const payload = {
        occurredOn: row.occurredOn,
        title,
        amountMinor: row.amountMinor,
        currency: row.currency || 'EUR',
        fingerprint: row.fingerprint,
        source: 'csv',
        importBatchId: null,
        sourceRow: row.record,
        tags: (row.tagIds || []).map((tagId) => ({ tagId, source: 'rule', createdAt })),
        createdAt,
      };
      plaintextBytes += JSON.stringify(payload).length;
      return { kind: 'transaction', id: ids[index], payload };
    });
    await ctx.store.applyBatch({ puts, deletes: [] });
    const ms = now() - started;
    const stats = ctx.store.getLastWriteStats();
    return {
      sample: ms,
      details: {
        rows: okRows.length,
        csvBytes: csvText.length,
        plaintextBytes,
        recordCount: stats ? stats.recordCount : ctx.store.count(),
        validateMs: stats ? stats.validateMs : 0,
        encryptMs: stats ? stats.encryptMs : 0,
        persistMs: stats ? stats.persistMs : 0,
        bodyBytes: requestBytesSince(ctx, startIndex),
      },
    };
  });

  // --- ui -----------------------------------------------------------------

  for (const id of UI_IDS) {
    add(id, async () => {
      if (!ctx.store.isReady()) await ctx.store.load(ctx.fixture.dekKey);
      const started = now();
      const result = runUiSequence(ctx, id);
      const ms = now() - started;
      const expected = UI_STEP_LISTS[id];
      if (expected && result.steps.join('|') !== expected.join('|')) {
        throw new Error('UI step drift for ' + id + ': ' + result.steps.join(' > '));
      }
      return {
        sample: ms,
        details: Object.assign({ steps: result.steps.slice() }, result.details),
      };
    });
  }

  // --- domain -------------------------------------------------------------

  add('domain.transactions.list', async () => {
    const txs = ctx.dataset.flat.transaction;
    const tags = ctx.dataset.flat.tag;
    const started = now();
    const result = ctx.transactions.list(txs, tags, { year: ctx.data.END_YEAR, limit: 50, offset: 0 });
    const ms = now() - started;
    return { sample: ms, details: { scanned: txs.length, total: result.total, items: result.items.length } };
  });

  add('domain.transactions.search', async () => {
    const txs = ctx.dataset.flat.transaction;
    const tags = ctx.dataset.flat.tag;
    const started = now();
    const result = ctx.transactions.list(txs, tags, { year: ctx.data.END_YEAR, q: 'market', limit: 50, offset: 0 });
    const ms = now() - started;
    return { sample: ms, details: { scanned: txs.length, total: result.total, items: result.items.length } };
  });

  add('domain.reports.yearly', async () => {
    const txs = ctx.dataset.flat.transaction;
    const tags = ctx.dataset.flat.tag;
    const filter = ctx.reports.resolveFilter(tags, {});
    const started = now();
    const report = ctx.reports.yearlyReport(txs, tags, { year: ctx.data.END_YEAR, filter });
    const ms = now() - started;
    return { sample: ms, details: { transactions: txs.length, months: report.months.length, total: report.totals.transactionCount } };
  });

  add('domain.reports.monthly', async () => {
    const txs = ctx.dataset.flat.transaction;
    const tags = ctx.dataset.flat.tag;
    const filter = ctx.reports.resolveFilter(tags, {});
    const started = now();
    const report = ctx.reports.monthlyReport(txs, tags, {
      year: ctx.data.END_YEAR,
      month: 1,
      filter,
      limit: 50,
      offset: 0,
    });
    const ms = now() - started;
    return {
      sample: ms,
      details: {
        transactions: txs.length,
        months: report.months ? report.months.length : 1,
        days: Array.isArray(report.days) ? report.days.length : 0,
        total: report.transactionsTotal,
      },
    };
  });

  add('domain.tagRules.diff', async () => {
    const transactions = ctx.dataset.flat.transaction;
    const tags = ctx.dataset.flat.tag;
    const rules = ctx.dataset.flat.tag_rule;
    const started = now();
    const diff = ctx.tagRules.computeDiff({ transactions, tags, rules });
    const ms = now() - started;
    return {
      sample: ms,
      details: {
        rules: rules.length,
        transactions: transactions.length,
        changes: Array.isArray(diff.changes) ? diff.changes.length : 0,
      },
    };
  });

  add('domain.redaction.scrub', async () => {
    const txs = ctx.dataset.flat.transaction;
    const rules = ctx.dataset.flat.redaction_rule;
    const started = now();
    let changed = 0;
    for (const tx of txs) {
      const out = ctx.redaction.redactTitle(tx.title, rules);
      if (out !== tx.title) changed += 1;
    }
    const ms = now() - started;
    return { sample: ms, details: { rules: rules.length, titles: txs.length, changed } };
  });

  // --- storage ------------------------------------------------------------

  add('storage.expansion', async () => {
    const rows = ctx.db.query('SELECT id, iv, ciphertext FROM encrypted_records').all();
    const idToKind = {};
    const plainCharsByKind = {};
    for (const kind of ['tag', 'tag_rule', 'transaction', 'redaction_rule', 'import_batch']) {
      plainCharsByKind[kind] = 0;
      for (const rec of ctx.dataset.records[kind] || []) {
        idToKind[rec.id] = kind;
        plainCharsByKind[kind] += JSON.stringify(rec.payload).length;
      }
    }
    const envCharsByKind = {};
    for (const kind of ['tag', 'tag_rule', 'transaction', 'redaction_rule', 'import_batch']) envCharsByKind[kind] = 0;
    let totalEnv = 0;
    for (const row of rows) {
      const kind = idToKind[row.id];
      if (!kind) continue;
      const chars = String(row.id).length + String(row.iv).length + String(row.ciphertext).length;
      envCharsByKind[kind] += chars;
      totalEnv += chars;
    }
    const plainTotal = Object.values(plainCharsByKind).reduce((a, b) => a + b, 0);
    const details = {
      transaction: envCharsByKind.transaction / plainCharsByKind.transaction,
      tag: envCharsByKind.tag / plainCharsByKind.tag,
      tag_rule: envCharsByKind.tag_rule / plainCharsByKind.tag_rule,
      redaction_rule: envCharsByKind.redaction_rule / plainCharsByKind.redaction_rule,
      import_batch: envCharsByKind.import_batch / plainCharsByKind.import_batch,
      weighted: totalEnv / plainTotal,
      envelopeChars: envCharsByKind,
      plaintextChars: plainCharsByKind,
      records: rows.length,
    };
    return { sample: details.weighted, evaluateValue: details, details };
  });

  add('storage.db.bytes', async () => {
    const pageCount = ctx.db.query('PRAGMA page_count').get();
    const pageSize = ctx.db.query('PRAGMA page_size').get();
    const countRow = ctx.db.query('SELECT COUNT(*) AS n FROM encrypted_records').get();
    const pages = Number(pageCount.page_count || pageCount['page_count'] || 0);
    const size = Number(pageSize.page_size || pageSize['page_size'] || 0);
    const bytes = pages * size;
    return {
      sample: mb(bytes),
      details: { mb: mb(bytes), bytes, records: Number(countRow.n || countRow['COUNT(*)'] || 0) },
    };
  });

  add('storage.wire.ratio', async () => {
    const full = ctx.shared.fullLoad || (await measureFullLoad());
    const rows = ctx.db.query('SELECT id, iv, ciphertext FROM encrypted_records').all();
    let envelopeChars = 0;
    for (const row of rows) {
      envelopeChars += String(row.id).length + String(row.iv).length + String(row.ciphertext).length;
    }
    const ratio = envelopeChars > 0 ? full.responseChars / envelopeChars : 0;
    return {
      sample: ratio,
      details: {
        ratio,
        responseChars: full.responseChars,
        envelopeChars,
        pageCount: full.pageCount,
      },
    };
  });

  // --- scaling curve (same measurements as the base scenarios) -----------

  function scalingFrom(baseId) {
    return async (sampleIndex) => {
      const base = scenarios.get(baseId);
      if (!base) throw new Error('Scaling base scenario missing: ' + baseId);
      return base.run(sampleIndex);
    };
  }

  add('scaling.load.total', scalingFrom('store.load.total'));
  add('scaling.memory', scalingFrom('store.load.memory'));
  add('scaling.save.transaction', scalingFrom('store.save.transaction'));
  add('scaling.getAll.transactions', scalingFrom('store.getAll.transactions'));
  add('scaling.api.list.page1000', scalingFrom('api.records.list.page1000'));
  add('scaling.domain.reports.yearly', scalingFrom('domain.reports.yearly'));
  add('scaling.ui.readyReports', scalingFrom('ui.ready.reports'));
  add('scaling.ui.readyTransactions', scalingFrom('ui.ready.transactions'));
  add('scaling.ui.actionSearch', scalingFrom('ui.action.transactions.search'));

  return SCENARIOS_META.filter((meta) => scenarios.has(meta.id)).map((meta) => scenarios.get(meta.id));
}

export { normalizeError, mb, gc };
