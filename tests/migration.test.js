import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const crypto = loader.load('util/crypto');
const records = loader.load('util/records');
const migration = loader.load('util/migration');
const { mapLegacySnapshot } = migration;

const PASSWORD = 'test-passphrase-2026';
const NOW = '2026-03-01T10:00:00.000Z';

async function legacyV2Vault(rules, password = PASSWORD) {
  const salt = crypto.generateSalt();
  const iterations = 600000;
  const key = await crypto.legacyDeriveKey(password, salt, iterations);
  const envelope = await crypto.encryptJson({ version: 2, rules }, key);
  return {
    version: 2,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA-256',
    iterations,
    salt,
    iv: envelope.iv,
    ciphertext: envelope.ciphertext,
  };
}

function snapshot(redactionVault) {
  return {
    required: true,
    redactionVault,
    tags: [
      { id: 1, name: 'groceries', color: '#198754', createdAt: NOW },
      { id: 2, name: 'travel', color: null, createdAt: NOW },
    ],
    tagRules: [
      { id: 3, tagId: 1, match: 'contains', pattern: 'REWE', flags: null, caseSensitive: false, priority: 100, enabled: true, createdAt: NOW, updatedAt: NOW },
    ],
    importBatches: [
      { id: 2, filename: 's.csv', byteSize: 120, encoding: 'utf-8', status: 'committed', rowCount: 2, importedCount: 2, duplicateCount: 0, errorCount: 0, options: {}, warnings: [], createdAt: NOW, committedAt: NOW },
      { id: 4, filename: 'staged.csv', byteSize: 90, encoding: 'utf-8', status: 'staged', rowCount: 1, importedCount: 0, duplicateCount: 0, errorCount: 0, options: {}, warnings: [], createdAt: NOW, committedAt: null },
      { id: 5, filename: 'failed.csv', byteSize: 90, encoding: 'utf-8', status: 'failed', rowCount: 1, importedCount: 0, duplicateCount: 0, errorCount: 1, options: {}, warnings: [], createdAt: NOW, committedAt: null },
    ],
    transactions: [
      {
        id: 5,
        occurredOn: '2026-03-01',
        title: 'REWE Einkauf',
        amountMinor: -4210,
        currency: 'EUR',
        fingerprint: 'a'.repeat(64),
        source: 'csv',
        importBatchId: 2,
        sourceRow: 14,
        createdAt: NOW,
        tags: [{ tagId: 1, source: 'rule', createdAt: NOW }, { tagId: 2, source: 'manual', createdAt: NOW }],
      },
      {
        id: 6,
        occurredOn: '2026-03-02',
        title: 'Old fingerprint',
        amountMinor: -100,
        currency: 'EUR',
        fingerprint: 'not-a-fingerprint',
        source: 'manual',
        importBatchId: 999,
        sourceRow: null,
        createdAt: NOW,
        tags: [],
      },
    ],
  };
}

const LEGACY_RULES = [
  { id: 'rr-1', match: 'word', pattern: 'John Smith', caseSensitive: false, flags: null, replacement: '***' },
  { id: 'rr-2', match: 'regex', pattern: 'IBAN\\d+', caseSensitive: false, flags: 'i', replacement: '###' },
];

describe('010 legacy snapshot migration mapping', () => {
  test('maps legacy rows into validated v3 records with remapped ids and decrypted rules in order', async () => {
    const rv = await legacyV2Vault(LEGACY_RULES);
    const result = await mapLegacySnapshot(snapshot(rv), PASSWORD, NOW);
    expect(result.legacyRulesSkipped).toBe(false);
    const ids = result.records.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
    records.validateAll(result.records);
    expect(result.records.every((record) => record.payload.v === 2)).toBe(true);

    const byKind = {};
    for (const rec of result.records) {
      (byKind[rec.payload.kind] ||= []).push(rec);
    }
    expect(byKind.tag).toHaveLength(2);
    expect(byKind.tag.map((r) => r.payload.name)).toEqual(['groceries', 'travel']);
    expect(byKind.tag[1].payload.color).toBe('#6c757d');
    const tagIds = byKind.tag.map((r) => r.id);

    expect(byKind.tag_rule).toHaveLength(1);
    expect(byKind.tag_rule[0].payload.tagId).toBe(tagIds[0]);
    expect(byKind.tag_rule[0].payload.caseSensitive).toBe(false);
    expect(byKind.tag_rule[0].payload.enabled).toBe(true);

    expect(byKind.import_batch).toHaveLength(3);
    expect(byKind.import_batch.map((r) => r.payload.status)).toEqual(['committed', 'discarded', 'discarded']);
    const batchIds = byKind.import_batch.map((r) => r.id);

    expect(byKind.transaction).toHaveLength(2);
    const firstTx = byKind.transaction.find((r) => r.payload.title === 'REWE Einkauf').payload;
    expect(firstTx.comment).toBe('');
    expect(firstTx.v).toBe(2);
    expect(firstTx.importBatchId).toBe(batchIds[0]);
    expect(firstTx.sourceRow).toBe(14);
    expect(firstTx.fingerprint).toBe('a'.repeat(64));
    expect(firstTx.tags).toEqual([
      { tagId: tagIds[0], source: 'rule', createdAt: NOW },
      { tagId: tagIds[1], source: 'manual', createdAt: NOW },
    ]);
    const secondTx = byKind.transaction.find((r) => r.payload.title === 'Old fingerprint').payload;
    expect(secondTx.importBatchId).toBeNull();
    expect(secondTx.source).toBe('manual');
    expect(secondTx.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(secondTx.fingerprint).not.toBe('not-a-fingerprint');

    expect(byKind.redaction_rule).toHaveLength(2);
    expect(byKind.redaction_rule.map((r) => r.payload.pattern)).toEqual(['John Smith', 'IBAN\\d+']);
    expect(byKind.redaction_rule.map((r) => r.payload.position)).toEqual([0, 1]);
    expect(byKind.redaction_rule[1].payload.replacement).toBe('###');
  });

  test('skips unreadable legacy v2 rules with the warning flag while migrating other data', async () => {
    const bad = await legacyV2Vault(LEGACY_RULES, 'different-password');
    const result = await mapLegacySnapshot(snapshot(bad), PASSWORD, NOW);
    expect(result.legacyRulesSkipped).toBe(true);
    expect(result.records.some((r) => r.payload.kind === 'redaction_rule')).toBe(false);
    expect(result.records.filter((r) => r.payload.kind === 'transaction')).toHaveLength(2);
    records.validateAll(result.records);
  });

  test('no redaction vault produces no rules and no warning', async () => {
    const result = await mapLegacySnapshot(snapshot(null), PASSWORD, NOW);
    expect(result.legacyRulesSkipped).toBe(false);
    expect(result.records.some((r) => r.payload.kind === 'redaction_rule')).toBe(false);
  });
});
