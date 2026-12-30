import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const dataTransfer = loader.load('util/data-transfer');
const importUtil = loader.load('util/import');
const records = loader.load('util/records');

const {
  EXPORT_CSV_HEADERS,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  MAX_DATA_IMPORT_BYTES,
  MAX_DATA_IMPORT_TRANSACTIONS,
  MAX_DATA_IMPORT_TAGS,
  MAX_DATA_IMPORT_RULES,
  PREVIEW_ROW_LIMIT,
  DEFAULT_TAG_COLOR,
  buildExportCsv,
  buildBackupJson,
  validateBackup,
  parseBackupFile,
  planBackupImport,
} = dataTransfer;

function seqId() {
  let n = 0;
  return () => (++n).toString(16).padStart(32, '0');
}

function sampleBackup() {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: '2026-12-29T10:00:00.000Z',
    tags: [
      { id: 'tag-food', name: 'Food', color: '#198754' },
      { id: 'tag-drink', name: 'Drink', color: '#0d6efd' },
    ],
    tagRules: [
      {
        tagId: 'tag-food',
        match: 'contains',
        pattern: 'coffee',
        flags: null,
        caseSensitive: false,
        priority: 200,
        enabled: true,
      },
      {
        tagId: 'tag-drink',
        match: 'regex',
        pattern: '^tea',
        flags: 'i',
        caseSensitive: false,
        priority: 100,
        enabled: false,
      },
    ],
    redactionRules: [
      {
        position: 2,
        match: 'word',
        pattern: 'Acme',
        caseSensitive: false,
        flags: null,
        replacement: '[redacted]',
      },
      {
        position: 0,
        match: 'contains',
        pattern: 'Secret',
        caseSensitive: true,
        flags: null,
        replacement: '***',
      },
    ],
    transactions: [
      {
        occurredOn: '2026-03-02',
        title: '  Tea shop  ',
        amountMinor: -250,
        comment: '  note\r\nline  ',
        tags: ['tag-drink'],
      },
      {
        occurredOn: '2026-03-01',
        title: 'Coffee',
        amountMinor: -4210,
        comment: '',
        tags: ['tag-food', 'tag-drink'],
      },
    ],
  };
}

describe('043 buildExportCsv', () => {
  test('constants match the spec', () => {
    expect(EXPORT_CSV_HEADERS).toEqual(['date', 'title', 'amount', 'comment', 'tags']);
    expect(BACKUP_FORMAT).toBe('buujai-backup');
    expect(BACKUP_VERSION).toBe(1);
    expect(MAX_DATA_IMPORT_BYTES).toBe(26214400);
    expect(MAX_DATA_IMPORT_TRANSACTIONS).toBe(50000);
    expect(MAX_DATA_IMPORT_TAGS).toBe(10000);
    expect(MAX_DATA_IMPORT_RULES).toBe(10000);
    expect(PREVIEW_ROW_LIMIT).toBe(20);
    expect(DEFAULT_TAG_COLOR).toBe('#6c757d');
  });

  test('empty store yields header + CRLF and UTC-dated filename', () => {
    const built = buildExportCsv({
      transactions: [],
      tags: [],
      currency: 'CAD',
      now: '2026-12-29T10:00:00.000Z',
    });
    expect(built.filename).toBe('buujai-transactions-2026-12-29.csv');
    expect(built.text).toBe('date,title,amount,comment,tags\r\n');
    expect(built.count).toBe(0);
  });

  test('quotes fields, orders rows/tags deterministically, escapes tag names and uses currency', () => {
    const t1 = '1'.repeat(32);
    const t2 = '2'.repeat(32);
    const t3 = '3'.repeat(32);
    const transactions = [
      {
        id: 'tx-b',
        occurredOn: '2026-03-01',
        title: 'Zed, "quoted"',
        amountMinor: -4210,
        comment: 'line1\r\nline2',
        createdAt: '2026-03-01T10:00:00.000Z',
        tags: [
          { tagId: t2, source: 'manual', createdAt: '2026-03-01T10:00:00.000Z' },
          { tagId: t1, source: 'rule', createdAt: '2026-03-01T10:00:00.000Z' },
          { tagId: 'unknown', source: 'rule', createdAt: '2026-03-01T10:00:00.000Z' },
        ],
      },
      {
        id: 'tx-a',
        occurredOn: '2026-03-01',
        title: 'Alpha',
        amountMinor: 123456,
        comment: '',
        createdAt: '2026-03-01T09:00:00.000Z',
        tags: [],
      },
      {
        id: 'tx-c',
        occurredOn: '2026-02-28',
        title: 'Plain',
        amountMinor: -5,
        comment: '',
        createdAt: '2026-02-28T09:00:00.000Z',
        tags: [{ tagId: t3, source: 'manual', createdAt: '2026-02-28T09:00:00.000Z' }],
      },
    ];
    const tags = [
      { id: t1, name: 'alpha', color: '#111111' },
      { id: t2, name: 'Beta;\\Tag', color: '#222222' },
      { id: t3, name: 'unused', color: '#333333' },
    ];
    const built = buildExportCsv({
      transactions,
      tags,
      currency: 'CAD',
      now: '2026-12-29T23:59:59.000Z',
    });
    expect(built.count).toBe(3);
    expect(built.filename).toBe('buujai-transactions-2026-12-29.csv');
    expect(built.text).toBe(
      'date,title,amount,comment,tags\r\n' +
        '2026-02-28,Plain,-0.05,,unused\r\n' +
        '2026-03-01,Alpha,1234.56,,\r\n' +
        '2026-03-01,"Zed, ""quoted""",-42.10,"line1\r\nline2",alpha;Beta\\;\\\\Tag\r\n'
    );
    // input arrays/objects are not mutated
    expect(transactions[0].title).toBe('Zed, "quoted"');
    expect(transactions[0].tags).toHaveLength(3);
  });

  test('JPY amounts have zero decimals and comments are quoted when needed', () => {
    const built = buildExportCsv({
      transactions: [
        {
          id: 'j1',
          occurredOn: '2026-03-01',
          title: 'Lunch',
          amountMinor: -42,
          comment: 'comma, note',
          createdAt: '2026-03-01T00:00:00.000Z',
          tags: [],
        },
      ],
      tags: [],
      currency: 'JPY',
      now: '2026-12-29T00:00:00.000Z',
    });
    expect(built.text).toBe(
      'date,title,amount,comment,tags\r\n2026-03-01,Lunch,-42,"comma, note",\r\n'
    );
  });
});

describe('043 buildBackupJson', () => {
  test('exports all four data sets with exact fields, sorting and no timestamps/batches', () => {
    const tagB = 'b'.repeat(32);
    const tagA = 'a'.repeat(32);
    const built = buildBackupJson({
      tags: [
        { id: tagB, name: 'zeta', color: '#AABBCC', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: tagA, name: 'Alpha', color: '#112233', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      tagRules: [
        {
          id: 'r2',
          tagId: tagB,
          match: 'regex',
          pattern: '^tea',
          flags: 'i',
          caseSensitive: false,
          priority: 200,
          enabled: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'r1',
          tagId: tagA,
          match: 'contains',
          pattern: 'coffee',
          flags: null,
          caseSensitive: true,
          priority: 100,
          enabled: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      redactionRules: [
        {
          id: 'rr2',
          position: 3,
          match: 'word',
          pattern: 'Acme',
          caseSensitive: false,
          flags: null,
          replacement: '[redacted]',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'rr1',
          position: 1,
          match: 'contains',
          pattern: 'Secret',
          caseSensitive: true,
          flags: null,
          replacement: '***',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      transactions: [
        {
          id: 'tx2',
          v: 2,
          kind: 'transaction',
          occurredOn: '2026-03-02',
          title: 'Second',
          amountMinor: -500,
          currency: 'CAD',
          comment: 'line1\nline2',
          fingerprint: 'f'.repeat(64),
          source: 'csv',
          importBatchId: 'batch',
          sourceRow: 2,
          tags: [
            { tagId: tagA, source: 'rule', createdAt: '2026-01-01T00:00:00.000Z' },
            { tagId: tagB, source: 'manual', createdAt: '2026-01-01T00:00:00.000Z' },
          ],
          createdAt: '2026-03-02T10:00:00.000Z',
        },
        {
          id: 'tx1',
          v: 2,
          kind: 'transaction',
          occurredOn: '2026-03-01',
          title: 'First',
          amountMinor: 1200,
          currency: 'CAD',
          comment: '',
          fingerprint: 'e'.repeat(64),
          source: 'manual',
          importBatchId: null,
          sourceRow: null,
          tags: [],
          createdAt: '2026-03-01T10:00:00.000Z',
        },
      ],
      now: '2026-12-29T10:00:00.000Z',
    });
    expect(built.filename).toBe('buujai-backup-2026-12-29.json');
    expect(built.text.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(built.text);
    expect(parsed.format).toBe('buujai-backup');
    expect(parsed.version).toBe(1);
    expect(parsed.exportedAt).toBe('2026-12-29T10:00:00.000Z');
    expect(parsed.tags).toEqual([
      { id: tagA, name: 'Alpha', color: '#112233' },
      { id: tagB, name: 'zeta', color: '#AABBCC' },
    ]);
    expect(parsed.tagRules).toEqual([
      {
        tagId: tagA,
        match: 'contains',
        pattern: 'coffee',
        flags: null,
        caseSensitive: true,
        priority: 100,
        enabled: false,
      },
      {
        tagId: tagB,
        match: 'regex',
        pattern: '^tea',
        flags: 'i',
        caseSensitive: false,
        priority: 200,
        enabled: true,
      },
    ]);
    expect(parsed.redactionRules).toEqual([
      {
        position: 1,
        match: 'contains',
        pattern: 'Secret',
        caseSensitive: true,
        flags: null,
        replacement: '***',
      },
      {
        position: 3,
        match: 'word',
        pattern: 'Acme',
        caseSensitive: false,
        flags: null,
        replacement: '[redacted]',
      },
    ]);
    expect(parsed.transactions).toEqual([
      {
        occurredOn: '2026-03-01',
        title: 'First',
        amountMinor: 1200,
        comment: '',
        tags: [],
      },
      {
        occurredOn: '2026-03-02',
        title: 'Second',
        amountMinor: -500,
        comment: 'line1\nline2',
        tags: [tagA, tagB],
      },
    ]);
    expect(JSON.stringify(parsed)).not.toContain('account_settings');
    expect(JSON.stringify(parsed)).not.toContain('import_batch');
    expect(JSON.stringify(parsed)).not.toContain('createdAt');
    expect(JSON.stringify(parsed)).not.toContain('fingerprint');
  });

  test('empty data sets export as empty arrays', () => {
    const built = buildBackupJson({ now: '2026-12-29T00:00:00.000Z' });
    const parsed = JSON.parse(built.text);
    expect(parsed.tags).toEqual([]);
    expect(parsed.tagRules).toEqual([]);
    expect(parsed.redactionRules).toEqual([]);
    expect(parsed.transactions).toEqual([]);
  });
});

describe('043 backup validation', () => {
  test('validates and normalises a valid backup', () => {
    const validated = validateBackup(sampleBackup());
    expect(validated.tags).toHaveLength(2);
    expect(validated.transactions[0].title).toBe('Tea shop');
    expect(validated.transactions[0].comment).toBe('note\nline');
    expect(parseBackupFile(JSON.stringify(sampleBackup())).tags[0].name).toBe('Food');
  });

  test('rejects malformed JSON and structural errors with descriptive messages', () => {
    expect(() => parseBackupFile('{bad json')).toThrow(/Invalid backup file/);
    const cases = [
      [() => validateBackup(null), /file must be a JSON object/],
      [() => validateBackup({ ...sampleBackup(), format: 'other' }), /format/],
      [() => validateBackup({ ...sampleBackup(), version: 2 }), /version/],
      [() => validateBackup({ ...sampleBackup(), tags: {} }), /tags must be an array/],
      [() => validateBackup({ ...sampleBackup(), transactions: null }), /transactions must be an array/],
      [
        () => {
          const b = sampleBackup();
          delete b.tags;
          return validateBackup(b);
        },
        /tags must be an array/,
      ],
      [
        () => {
          const b = sampleBackup();
          delete b.transactions[0].title;
          return validateBackup(b);
        },
        /transactions\[1\]\.title is required/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.transactions[0].amountMinor = 1.5;
          return validateBackup(b);
        },
        /transactions\[1\]\.amountMinor/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.transactions[0].comment = 'x'.repeat(2001);
          return validateBackup(b);
        },
        /transactions\[1\]\.comment is too long/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.tags[1].id = b.tags[0].id;
          return validateBackup(b);
        },
        /tags\[2\]\.id duplicates/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.tags[1].name = ' food ';
          return validateBackup(b);
        },
        /tags\[2\]\.name duplicates/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.tags[0].color = 'green';
          return validateBackup(b);
        },
        /tags\[1\]\.color/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.tagRules[0].pattern = '';
          return validateBackup(b);
        },
        /tagRules\[1\]/,
      ],
      [
        () => {
          const b = sampleBackup();
          delete b.tagRules[1].pattern;
          return validateBackup(b);
        },
        /tagRules\[2\]\.pattern is required/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.tagRules[1].pattern = '[';
          return validateBackup(b);
        },
        /tagRules\[2\]/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.tagRules[1].flags = 'g';
          return validateBackup(b);
        },
        /tagRules\[2\]\.flags/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.tagRules[0].tagId = 'missing';
          return validateBackup(b);
        },
        /tagRules\[1\]\.tagId references an unknown tag/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.redactionRules[1].position = b.redactionRules[0].position;
          return validateBackup(b);
        },
        /redactionRules\[2\]\.position is duplicated/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.redactionRules[0].replacement = '';
          return validateBackup(b);
        },
        /redactionRules\[1\]/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.transactions[0].tags = ['missing'];
          return validateBackup(b);
        },
        /transactions\[1\]\.tags\[1\] references an unknown tag/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.transactions[0].tags = ['tag-food', 'tag-food'];
          return validateBackup(b);
        },
        /transactions\[1\]\.tags\[2\] is duplicated/,
      ],
      [
        () => {
          const b = sampleBackup();
          b.transactions[0].occurredOn = '2026-02-30';
          return validateBackup(b);
        },
        /transactions\[1\]\.occurredOn/,
      ],
    ];
    for (const [fn, pattern] of cases) {
      expect(fn).toThrow(pattern);
    }
  });

  test('rejects over-cap arrays with IMPORT_TOO_LARGE', () => {
    const bigTags = Array.from({ length: MAX_DATA_IMPORT_TAGS + 1 }, (_, i) => ({
      id: 't' + i,
      name: 'T' + i,
      color: '#112233',
    }));
    const bigTransactions = Array.from({ length: MAX_DATA_IMPORT_TRANSACTIONS + 1 }, () => ({
      occurredOn: '2026-03-01',
      title: 'T',
      amountMinor: -1,
      comment: '',
      tags: [],
    }));
    const bigRules = Array.from({ length: MAX_DATA_IMPORT_RULES + 1 }, (_, i) => ({
      tagId: 'tag-food',
      match: 'contains',
      pattern: 'p' + i,
      flags: null,
      caseSensitive: false,
      priority: 100 + i,
      enabled: true,
    }));
    const bigRedaction = Array.from({ length: MAX_DATA_IMPORT_RULES + 1 }, (_, i) => ({
      position: i,
      match: 'contains',
      pattern: 'p' + i,
      caseSensitive: false,
      flags: null,
      replacement: 'x',
    }));
    for (const [section, items] of [
      ['tags', bigTags],
      ['transactions', bigTransactions],
      ['tagRules', bigRules],
      ['redactionRules', bigRedaction],
    ]) {
      const backup = { ...sampleBackup(), [section]: items };
      let error = null;
      try {
        validateBackup(backup);
      } catch (err) {
        error = err;
      }
      expect(error, section).toBeTruthy();
      expect(error.code, section).toBe('IMPORT_TOO_LARGE');
      expect(error.message, section).toContain(section);
    }
  });
});

describe('043 planBackupImport', () => {
  test('empty account plan creates tags, transactions, rules, positions and one batch', async () => {
    const backup = validateBackup(sampleBackup());
    const plan = await planBackupImport(backup, {
      existingTags: [],
      existingTagRules: [],
      existingRedactionRules: [],
      currency: 'EUR',
      now: '2026-12-29T10:00:00.000Z',
      filename: 'C:\\fakepath\\my backup.json',
      byteSize: 500,
      encoding: 'utf-8',
      newId: seqId(),
    });

    expect(plan.counts).toEqual({
      transactions: 2,
      newTags: 2,
      reusedTags: 0,
      newTagRules: 2,
      skippedTagRules: 0,
      newRedactionRules: 2,
      skippedRedactionRules: 0,
    });
    expect(plan.canImport).toBe(true);
    expect(plan.summaryLines).toEqual([
      'Transactions to import: 2',
      'New tags: 2 (0 reused)',
      'New tagging rules: 2 (0 duplicates skipped)',
      'New redaction rules: 2 (0 duplicates skipped)',
    ]);
    expect(plan.preview.transactions).toHaveLength(2);

    const tagPuts = plan.puts.filter((p) => p.kind === 'tag');
    const txPuts = plan.puts.filter((p) => p.kind === 'transaction');
    const rulePuts = plan.puts.filter((p) => p.kind === 'tag_rule');
    const redactionPuts = plan.puts.filter((p) => p.kind === 'redaction_rule');
    const batchPuts = plan.puts.filter((p) => p.kind === 'import_batch');
    expect(tagPuts).toHaveLength(2);
    expect(txPuts).toHaveLength(2);
    expect(rulePuts).toHaveLength(2);
    expect(redactionPuts).toHaveLength(2);
    expect(batchPuts).toHaveLength(1);

    const tagIdsByBackupId = new Map(
      backup.tags.map((tag, index) => [tag.id, tagPuts[index].id])
    );
    expect(tagPuts.map((p) => [p.payload.name, p.payload.color])).toEqual([
      ['Food', '#198754'],
      ['Drink', '#0d6efd'],
    ]);

    // Transactions: current currency, normalized comment, trimmed title, computed fingerprint
    for (const put of txPuts) {
      const payload = put.payload;
      expect(payload.v).toBe(2);
      expect(payload.currency).toBe('EUR');
      expect(payload.source).toBe('manual');
      expect(payload.importBatchId).toBe(batchPuts[0].id);
      expect(payload.sourceRow).toBeNull();
      expect(payload.fingerprint).toBe(
        await importUtil.fingerprint({
          occurredOn: payload.occurredOn,
          title: payload.title,
          amountMinor: payload.amountMinor,
          currency: 'EUR',
        })
      );
      for (const assignment of payload.tags) {
        expect(assignment.source).toBe('manual');
        expect(assignment.createdAt).toBe('2026-12-29T10:00:00.000Z');
      }
    }
    const coffee = txPuts.find((p) => p.payload.title === 'Coffee').payload;
    expect(coffee.comment).toBe('');
    expect(coffee.tags.map((a) => a.tagId)).toEqual([
      tagIdsByBackupId.get('tag-food'),
      tagIdsByBackupId.get('tag-drink'),
    ]);
    const tea = txPuts.find((p) => p.payload.title === 'Tea shop').payload;
    expect(tea.comment).toBe('note\nline');
    expect(tea.tags.map((a) => a.tagId)).toEqual([tagIdsByBackupId.get('tag-drink')]);

    // Tagging rules: sorted by backup priority, appended priorities 100, 200
    expect(rulePuts.map((p) => [p.payload.priority, p.payload.pattern, p.payload.tagId])).toEqual([
      [100, '^tea', tagIdsByBackupId.get('tag-drink')],
      [200, 'coffee', tagIdsByBackupId.get('tag-food')],
    ]);
    expect(rulePuts[0].payload.enabled).toBe(false);
    expect(rulePuts[0].payload.flags).toBe('i');
    expect(rulePuts[1].payload.flags).toBeNull();

    // Redaction rules: sorted by backup position, positions 0, 1
    expect(redactionPuts.map((p) => [p.payload.position, p.payload.pattern])).toEqual([
      [0, 'Secret'],
      [1, 'Acme'],
    ]);

    // Batch metadata
    const batch = batchPuts[0].payload;
    expect(batch.filename).toBe('my backup.json');
    expect(batch.byteSize).toBe(500);
    expect(batch.encoding).toBe('utf-8');
    expect(batch.status).toBe('committed');
    expect(batch.rowCount).toBe(2);
    expect(batch.importedCount).toBe(2);
    expect(batch.duplicateCount).toBe(0);
    expect(batch.errorCount).toBe(0);
    expect(batch.options).toEqual({ format: 'buujai-backup', version: 1 });
    expect(batch.warnings).toEqual([]);

    expect(records.validateAll(plan.puts)).toBe(true);
  });

  test('existing account reuses tags, skips duplicate rules and appends priorities/positions', async () => {
    const existingTagFood = {
      id: 'f'.repeat(32),
      v: 2,
      kind: 'tag',
      name: '  FOOD ',
      color: '#abcdef',
      createdAt: '2025-01-01T00:00:00.000Z',
    };
    const existingRule = {
      id: '1'.repeat(32),
      v: 2,
      kind: 'tag_rule',
      tagId: existingTagFood.id,
      match: 'contains',
      pattern: 'coffee',
      flags: null,
      caseSensitive: false,
      priority: 250,
      enabled: true,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    };
    const existingRedaction = {
      id: '2'.repeat(32),
      v: 2,
      kind: 'redaction_rule',
      position: 4,
      match: 'word',
      pattern: 'Acme',
      caseSensitive: false,
      flags: null,
      replacement: '[redacted]',
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    };
    const existingLegacyRule = {
      id: '3'.repeat(32),
      v: 2,
      kind: 'tag_rule',
      tagId: existingTagFood.id,
      match: 'contains',
      pattern: 'legacy',
      flags: null,
      caseSensitive: false,
      priority: -50,
      enabled: true,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    };
    const backup = {
      ...sampleBackup(),
      tagRules: [
        ...sampleBackup().tagRules,
        // exact duplicate of the existing rule ignoring enabled/priority
        {
          tagId: 'tag-food',
          match: 'contains',
          pattern: 'coffee',
          flags: null,
          caseSensitive: false,
          priority: 999,
          enabled: false,
        },
        // same key as the previous backup rule: duplicate within this import skipped
        {
          tagId: 'tag-food',
          match: 'contains',
          pattern: 'tea',
          flags: null,
          caseSensitive: true,
          priority: 300,
          enabled: true,
        },
        {
          tagId: 'tag-food',
          match: 'contains',
          pattern: 'tea',
          flags: null,
          caseSensitive: true,
          priority: 400,
          enabled: true,
        },
      ],
      redactionRules: [
        ...sampleBackup().redactionRules,
        // exact duplicate of existing redaction rule (ignores position)
        {
          position: 9,
          match: 'word',
          pattern: 'Acme',
          caseSensitive: false,
          flags: null,
          replacement: '[redacted]',
        },
      ],
    };
    const backupSnapshot = JSON.stringify(backup);
    const existingSnapshot = JSON.stringify({
      existingTagFood,
      existingRule,
      existingRedaction,
      existingLegacyRule,
    });

    const plan = await planBackupImport(backup, {
      existingTags: [existingTagFood],
      existingTagRules: [existingRule, existingLegacyRule],
      existingRedactionRules: [existingRedaction],
      currency: 'CAD',
      now: '2026-12-29T10:00:00.000Z',
      filename: 'backup.json',
      byteSize: 10,
      encoding: 'utf-8',
      newId: seqId(),
    });

    // tags: FOOD reused (existing color), Drink new
    expect(plan.counts.newTags).toBe(1);
    expect(plan.counts.reusedTags).toBe(1);
    const tagPuts = plan.puts.filter((p) => p.kind === 'tag');
    expect(tagPuts).toHaveLength(1);
    expect(tagPuts[0].payload.name).toBe('Drink');
    expect(tagPuts[0].payload.color).toBe('#0d6efd');

    // tag rules: both "coffee" entries skip against the existing rule, and the
    // second "tea" skips against the one created in this import; new rules:
    // ^tea (priority max(100, 250+100)=350), tea (450)
    expect(plan.counts.skippedTagRules).toBe(3);
    expect(plan.counts.newTagRules).toBe(2);
    const rulePuts = plan.puts.filter((p) => p.kind === 'tag_rule');
    expect(rulePuts.map((p) => [p.payload.pattern, p.payload.priority])).toEqual([
      ['^tea', 350],
      ['tea', 450],
    ]);
    // sorted by backup priority: ^tea (100), coffee (200 skipped), tea (300/400 created)
    expect(rulePuts[0].payload.tagId).not.toBe(existingTagFood.id);
    expect(rulePuts[1].payload.tagId).toBe(existingTagFood.id);
    expect(rulePuts[1].payload.caseSensitive).toBe(true);

    // redaction rules: both Acme entries skip against existing, Secret gets
    // position 5 after existing max 4
    expect(plan.counts.skippedRedactionRules).toBe(2);
    expect(plan.counts.newRedactionRules).toBe(1);
    const redactionPuts = plan.puts.filter((p) => p.kind === 'redaction_rule');
    expect(redactionPuts.map((p) => [p.payload.position, p.payload.pattern])).toEqual([[5, 'Secret']]);

    // every backup transaction created even when fingerprint matches an existing one
    const txPuts = plan.puts.filter((p) => p.kind === 'transaction');
    expect(txPuts).toHaveLength(2);
    // assignment for Food uses the existing tag id
    const coffee = txPuts.find((p) => p.payload.title === 'Coffee').payload;
    expect(coffee.tags.map((a) => a.tagId)).toContain(existingTagFood.id);

    // one import batch
    expect(plan.puts.filter((p) => p.kind === 'import_batch')).toHaveLength(1);

    // inputs are never mutated
    expect(JSON.stringify(backup)).toBe(backupSnapshot);
    expect(
      JSON.stringify({ existingTagFood, existingRule, existingRedaction, existingLegacyRule })
    ).toBe(existingSnapshot);

    // combined existing + planned puts pass validateAll
    const existingEntries = [
      existingTagFood,
      existingRule,
      existingLegacyRule,
      existingRedaction,
    ].map((view) => {
      const payload = { ...view };
      const id = payload.id;
      delete payload.id;
      return { id, payload };
    });
    expect(records.validateAll(existingEntries.concat(plan.puts))).toBe(true);
  });

  test('nothing to import yields canImport false and no puts', async () => {
    const backup = validateBackup({
      format: BACKUP_FORMAT,
      version: 1,
      tags: [{ id: 'tag-food', name: 'Food', color: '#198754' }],
      tagRules: [],
      redactionRules: [],
      transactions: [],
    });
    const existingTag = { id: 'f'.repeat(32), name: 'food', color: '#abcdef' };
    const plan = await planBackupImport(backup, {
      existingTags: [existingTag],
      existingTagRules: [],
      existingRedactionRules: [],
      currency: 'CAD',
      now: '2026-12-29T10:00:00.000Z',
      filename: 'empty.json',
      newId: seqId(),
    });
    expect(plan.canImport).toBe(false);
    expect(plan.puts).toEqual([]);
    expect(plan.counts.newTags).toBe(0);
    expect(plan.counts.reusedTags).toBe(1);
  });

  test('tags/rules-only backup is importable and includes one batch', async () => {
    const backup = validateBackup({
      format: BACKUP_FORMAT,
      version: 1,
      tags: [{ id: 'tag-food', name: 'Food', color: '#198754' }],
      tagRules: [
        {
          tagId: 'tag-food',
          match: 'contains',
          pattern: 'food',
          flags: null,
          caseSensitive: false,
          priority: 100,
          enabled: true,
        },
      ],
      redactionRules: [
        {
          position: 0,
          match: 'word',
          pattern: 'Secret',
          caseSensitive: false,
          flags: null,
          replacement: '***',
        },
      ],
      transactions: [],
    });
    const plan = await planBackupImport(backup, {
      existingTags: [],
      existingTagRules: [],
      existingRedactionRules: [],
      currency: 'JPY',
      now: '2026-12-29T10:00:00.000Z',
      filename: 'rules.json',
      newId: seqId(),
    });
    expect(plan.canImport).toBe(true);
    expect(plan.puts.filter((p) => p.kind === 'tag')).toHaveLength(1);
    expect(plan.puts.filter((p) => p.kind === 'tag_rule')).toHaveLength(1);
    expect(plan.puts.filter((p) => p.kind === 'redaction_rule')).toHaveLength(1);
    expect(plan.puts.filter((p) => p.kind === 'import_batch')).toHaveLength(1);
    expect(plan.counts.transactions).toBe(0);
    expect(records.validateAll(plan.puts)).toBe(true);
  });

  test('invalid backup rejects with no plan', async () => {
    let error = null;
    try {
      await planBackupImport({ ...sampleBackup(), version: 9 }, { existingTags: [] });
    } catch (err) {
      error = err;
    }
    expect(error).toBeTruthy();
    expect(error.message).toContain('version');
  });
});
