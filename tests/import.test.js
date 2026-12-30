import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const {
  parseDate,
  detectDateFormat,
  parseAmount,
  detectDecimalFormat,
  toMinorUnits,
  detectStructure,
  suggestMapping,
  buildRows,
  resolveColumnCount,
  fingerprint,
  normalizeTitle,
  applyRules,
  normalizeComment,
  escapeTagName,
  parseTagsCell,
  MAX_COMMENT_LENGTH,
  MAX_TAG_NAME_LENGTH,
  TAG_SEPARATOR,
} = loader.load('util/import');

describe('date parsing', async () => {
  test('DD.MM.YYYY', async () => {
    expect(parseDate('01.03.2026', 'DD.MM.YYYY').iso).toBe('2026-03-01');
  });

  test('rejects an impossible calendar date', async () => {
    const res = parseDate('31.02.2026', 'DD.MM.YYYY');
    expect(res.error.code).toBe('INVALID_DATE');
    expect(res.error.message).toContain('31.02.2026');
  });

  test('ignores a trailing time part', async () => {
    expect(parseDate('2026-03-01 12:34:56', 'auto').iso).toBe('2026-03-01');
    expect(parseDate('2026-03-01T12:34', 'auto').iso).toBe('2026-03-01');
  });

  test('two-digit years: <= 69 -> 20YY, else 19YY', async () => {
    expect(parseDate('01.03.26', 'DD.MM.YYYY').iso).toBe('2026-03-01');
    expect(parseDate('01.03.75', 'DD.MM.YYYY').iso).toBe('1975-03-01');
  });

  test('dot and slash separators are interchangeable', async () => {
    expect(parseDate('01/03/2026', 'DD.MM.YYYY').iso).toBe('2026-03-01');
  });

  test('Excel serial fallback when no format matches', async () => {
    const res = parseDate('45300', 'YYYY-MM-DD');
    expect(res.iso).toBe('2024-01-09');
    expect(res.excelSerial).toBe(true);
  });

  test('empty date cell', async () => {
    expect(parseDate('', 'auto').error.code).toBe('MISSING_DATE');
  });

  test('auto assumes DD/MM/YYYY when every day value is <= 12', async () => {
    const det = detectDateFormat(['01/03/2026', '05/04/2026']);
    expect(det.format).toBe('DD/MM/YYYY');
    expect(det.ambiguous).toBe(true);
  });

  test('auto assumes DD.MM.YYYY when every day value is <= 12 and the separator is a dot', async () => {
    const det = detectDateFormat(['01.03.2026', '05.03.2026']);
    expect(det.format).toBe('DD.MM.YYYY');
    expect(det.ambiguous).toBe(true);
  });

  test('dotted day-first dates report DD.MM.YYYY without ambiguity when a day is > 12', async () => {
    const det = detectDateFormat(['01.03.2026', '13.03.2026']);
    expect(det.format).toBe('DD.MM.YYYY');
    expect(det.ambiguous).toBe(false);
  });

  test('auto detects day-first when a first component is > 12', async () => {
    const det = detectDateFormat(['13/03/2026', '05/04/2026']);
    expect(det.format).toBe('DD/MM/YYYY');
    expect(det.ambiguous).toBe(false);
  });

  test('auto detects month-first when a second component is > 12', async () => {
    const det = detectDateFormat(['03/13/2026', '05/04/2026']);
    expect(det.format).toBe('MM/DD/YYYY');
    expect(det.ambiguous).toBe(false);
  });

  test('detects a dotted German date as DD.MM.YYYY', async () => {
    const det = detectDateFormat(['01.03.2026', '05.03.2026']);
    expect(det.format).toBe('DD.MM.YYYY');
    expect(det.ambiguous).toBe(true);
  });
});

describe('number parsing', async () => {
  test('comma decimal', async () => {
    expect(parseAmount('-42,10', 'comma').amountMinor).toBe(-4210);
  });

  test('parentheses are negative', async () => {
    expect(parseAmount('(42,10)').amountMinor).toBe(-4210);
  });

  test('trailing minus is negative', async () => {
    expect(parseAmount('42,10-').amountMinor).toBe(-4210);
  });

  test('both separators: rightmost is the decimal separator', async () => {
    expect(parseAmount('1.234,56', 'auto').amountMinor).toBe(123456);
    expect(parseAmount('1,234.56', 'auto').amountMinor).toBe(123456);
  });

  test('a single separator followed by exactly 3 digits is thousands', async () => {
    expect(parseAmount('1,234', 'auto').amountMinor).toBe(123400);
  });

  test('rejects more fractional digits than allowed but accepts trailing zeros', async () => {
    expect(parseAmount('12.3456', 'dot').error.code).toBe('INVALID_AMOUNT');
    expect(parseAmount('12,3456', 'comma').error.code).toBe('INVALID_AMOUNT');
    expect(parseAmount('12.3400', 'dot').amountMinor).toBe(1234);
    expect(parseAmount('12,3400', 'comma').amountMinor).toBe(1234);
    expect(parseAmount('42.5', 'dot', 0).error.code).toBe('INVALID_AMOUNT');
    expect(parseAmount('42.00', 'dot', 0).amountMinor).toBe(42);
    expect(parseAmount('42', 'dot', 0).amountMinor).toBe(42);
  });

  test('12,3456 with dot treats the comma as a thousands separator', async () => {
    expect(parseAmount('12,3456', 'dot').amountMinor).toBe(12345600);
  });

  test('strips currency symbols, codes and spaces', async () => {
    expect(parseAmount('1\u00a0234,56 €', 'auto').amountMinor).toBe(123456);
    expect(parseAmount('€ 1,234.56', 'auto').amountMinor).toBe(123456);
    expect(parseAmount('42,10 EUR', 'auto').amountMinor).toBe(4210);
  });

  test('empty and unparseable amounts', async () => {
    expect(parseAmount('', 'auto').error.code).toBe('MISSING_AMOUNT');
    expect(parseAmount('abc', 'auto').error.code).toBe('INVALID_AMOUNT');
  });

  test('zero is valid', async () => {
    expect(parseAmount('0', 'auto').amountMinor).toBe(0);
    expect(parseAmount('0,00', 'auto').amountMinor).toBe(0);
  });

  test('toMinorUnits without floating point', async () => {
    expect(toMinorUnits('1234', '.')).toBe(123400);
    expect(toMinorUnits('1234,56', ',')).toBe(123456);
    expect(toMinorUnits('0.001', '.')).toBeNull();
    expect(toMinorUnits('0.000', '.')).toBe(0);
    expect(toMinorUnits(',50', ',')).toBe(50);
    expect(toMinorUnits('12.', '.')).toBe(1200);
    expect(toMinorUnits('1234', '.', 0)).toBe(1234);
    expect(toMinorUnits('42.50', '.', 0)).toBeNull();
    expect(toMinorUnits('42.00', '.', 0)).toBe(42);
  });

  test('detects the decimal format of a column', async () => {
    expect(detectDecimalFormat(['1.234,56', '42,10'])).toBe('comma');
    expect(detectDecimalFormat(['1,234.56', '42.10'])).toBe('dot');
  });
});

describe('amountSign and sign column', async () => {
  const base = {
    delimiter: ';',
    headerRow: 1,
    mapping: { date: 0, title: 1, amount: 2, sign: null },
    dateFormat: 'YYYY-MM-DD',
    decimalFormat: 'comma',
  };

  test('amountSign = invert flips the parsed sign', async () => {
    const { rows } = await buildRows('date;title;amount\n2026-03-01;A;-42,10\n', { ...base, amountSign: 'invert' });
    expect(rows[0].amountMinor).toBe(4210);
  });

  test('a debit sign column forces a negative amount', async () => {
    const text = 'date;title;amount;sign\n2026-03-01;A;42,10;D\n';
    const { rows } = await buildRows(text, {
      ...base,
      mapping: { date: 0, title: 1, amount: 2, sign: 3 },
    });
    expect(rows[0].amountMinor).toBe(-4210);
  });

  test('a credit sign column forces a positive amount', async () => {
    const text = 'date;title;amount;sign\n2026-03-01;A;-42,10;C\n';
    const { rows } = await buildRows(text, {
      ...base,
      mapping: { date: 0, title: 1, amount: 2, sign: 3 },
    });
    expect(rows[0].amountMinor).toBe(4210);
  });

  test('an unknown sign value warns and falls back to amountSign', async () => {
    const text = 'date;title;amount;sign\n2026-03-01;A;42,10;X\n';
    const { rows, warnings } = await buildRows(text, {
      ...base,
      amountSign: 'invert',
      mapping: { date: 0, title: 1, amount: 2, sign: 3 },
    });
    expect(rows[0].amountMinor).toBe(-4210);
    expect(warnings.map((w) => w.code)).toContain('UNKNOWN_SIGN_VALUE');
    expect(rows[0].warnings.map((w) => w.code)).toContain('UNKNOWN_SIGN_VALUE');
  });
});

describe('file-level warnings', async () => {
  const base = {
    delimiter: ',',
    headerRow: 1,
    mapping: { date: 0, title: 1, amount: 2, sign: null },
    dateFormat: 'auto',
    decimalFormat: 'auto',
  };

  test('warns about Excel serial dates', async () => {
    const { warnings, rows } = await buildRows('date,title,amount\n45300,A,10\n', base);
    expect(rows[0].occurredOn).toBe('2024-01-09');
    expect(warnings.map((w) => w.code)).toContain('EXCEL_SERIAL_DATES');
  });

  test('warns about ambiguous dates', async () => {
    const { warnings } = await buildRows('date,title,amount\n01/03/2026,A,10\n05/04/2026,B,20\n', base);
    expect(warnings.map((w) => w.code)).toContain('AMBIGUOUS_DATE_FORMAT');
  });

  test('warns about ambiguous dotted dates and reports DD.MM.YYYY', async () => {
    const text = 'date,title,amount\n01.03.2026,A,10\n05.04.2026,B,20\n';
    const { warnings, dateFormat } = await buildRows(text, base);
    expect(dateFormat).toBe('DD.MM.YYYY');
    expect(warnings.map((w) => w.code)).toContain('AMBIGUOUS_DATE_FORMAT');
  });
});

describe('structure detection', async () => {
  test('finds a header on record 3', async () => {
    const text = 'foo,bar\nbaz,qux\nDatum,Beschreibung,Betrag\n01.03.2026,REWE,-42,10\n';
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(3);
  });

  test('detects a German header and mapping', async () => {
    const text = 'Datum;Beschreibung;Betrag\n01.03.2026;REWE;-42,10\n05.03.2026;Bahnhof;-3,50\n';
    const structure = detectStructure(text);
    expect(structure.delimiter).toBe(';');
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.suggestedMapping).toEqual({
      date: 0,
      title: 1,
      amount: 2,
      sign: null,
      comment: null,
      tags: null,
    });
    expect(structure.detectedDateFormat).toBe('DD.MM.YYYY');
    expect(structure.detectedDecimalFormat).toBe('comma');
  });

  test('falls back to record 1 and returns header candidates when there is no header', async () => {
    const text = 'foo,bar,baz\n1,2,3\n4,5,6\n';
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.headerCandidates).toHaveLength(3);
    expect(structure.headerCandidates[0].record).toBe(1);
  });

  test('caps header candidates at 10 records and 12 cells', async () => {
    const rows = Array.from({ length: 15 }, (_, i) => Array.from({ length: 15 }, (_, j) => `${i}-${j}`).join(','));
    const structure = detectStructure(rows.join('\n'));
    expect(structure.headerCandidates).toHaveLength(10);
    expect(structure.headerCandidates[0].cells).toHaveLength(12);
  });

  test('columnCount is the max width even when record 1 has 1 cell and record 3 has 6', async () => {
    const text = [
      'onlyone',
      'x',
      'K1;K2;K3;K4;K5;K6',
      '2026-03-01;REWE;Einkauf;-42,10;100;EUR',
      '2026-03-02;Cafe;Kaffee;-3,50;96;EUR',
      '2026-03-03;Bus;Ticket;-2,50;93;EUR',
      '2026-03-04;Shop;Kleidung;-20,00;73;EUR',
    ].join('\n');
    const structure = detectStructure(text);
    expect(structure.columnCount).toBe(6);
    expect(structure.modalColumnCount).toBe(6);
    expect(structure.recordTotal).toBe(7);
    expect(structure.suggestedHeaderRow).toBe(3);
  });

  test('columnCount is the maximum width while modalColumnCount is the most frequent', async () => {
    const text = ['a', 'b;c;d', 'e;f;g', '1;2;3;4;5;6'].join('\n');
    const structure = detectStructure(text);
    expect(structure.columnCount).toBe(6);
    expect(structure.modalColumnCount).toBe(3);
  });

  test('fallback header selection picks a text-like record with width >= modalColumnCount', async () => {
    const text = ['1;2;3', '2026-03-01;10;20', 'Alpha;Beta;Gamma'].join('\n');
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(3);
  });

  test('suggested mapping falls back to content-type inference when labels match no synonym', async () => {
    const text = ['H1;H2;H3;H4', '01.03.2026;REWE;-42,10;EUR', '02.03.2026;Cafe;-3,50;EUR'].join('\n');
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.suggestedMapping).toEqual({
      date: 0,
      title: 1,
      amount: 2,
      sign: null,
      comment: null,
      tags: null,
    });
  });

  test('mapping index 5 is valid for a 6-wide file even when the suggested header row is shorter', async () => {
    const text = ['date;title', '2026-03-01;REWE;-1.00;0;0;EUR', '2026-03-02;Cafe;-2.00;0;0;EUR'].join('\n');
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.columnCount).toBe(6);
    expect(resolveColumnCount(text, { headerRow: 1 })).toBe(6);
  });

  test('recordCount is recordTotal minus the suggested header row', async () => {
    const text = ['a;b;c;d;e;f', '2026-03-01;REWE;x;-1,00;0;EUR', '2026-03-02;Cafe;y;-2,00;0;EUR'].join('\n');
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.columnCount).toBe(6);
    expect(structure.recordTotal).toBe(3);
    expect(structure.recordCount).toBe(2);
    expect(structure.recordCount).toBe(structure.recordTotal - 1);
  });
});

describe('017 import currency option', async () => {
  const base = {
    delimiter: ';',
    headerRow: 1,
    mapping: { date: 0, title: 1, amount: 2, sign: null },
    dateFormat: 'YYYY-MM-DD',
    decimalFormat: 'dot',
  };

  test('defaults to CAD and stamps row currency + fingerprint', async () => {
    const { rows } = await buildRows('date;title;amount\n2026-03-01;Shop;-12.34\n', base);
    expect(rows[0].currency).toBe('CAD');
    expect(rows[0].amountMinor).toBe(-1234);
    expect(rows[0].fingerprint).toBe(
      await fingerprint({ occurredOn: '2026-03-01', title: 'Shop', amountMinor: -1234, currency: 'CAD' })
    );
  });

  test('JPY uses zero decimals and rejects fractional yen', async () => {
    const { rows } = await buildRows(
      'date;title;amount\n2026-03-01;Whole;-42\n2026-03-02;Fractional;-42.5\n',
      { ...base, currency: 'JPY' }
    );
    expect(rows[0].status).toBe('ok');
    expect(rows[0].amountMinor).toBe(-42);
    expect(rows[0].currency).toBe('JPY');
    expect(rows[1].status).toBe('error');
    expect(rows[1].errors.map((e) => e.code)).toContain('INVALID_AMOUNT');
  });

  test('unknown currency falls back to CAD', async () => {
    const { rows } = await buildRows('date;title;amount\n2026-03-01;Shop;-1.00\n', {
      ...base,
      currency: 'ZZZ',
    });
    expect(rows[0].currency).toBe('CAD');
    expect(rows[0].amountMinor).toBe(-100);
  });
});

describe('duplicate detection', async () => {
  const base = {
    delimiter: ',',
    headerRow: 1,
    mapping: { date: 0, title: 1, amount: 2, sign: null },
    dateFormat: 'YYYY-MM-DD',
    decimalFormat: 'dot',
  };

  test('fingerprints ignore case and repeated whitespace', async () => {
    const a = await fingerprint({ occurredOn: '2026-03-01', title: 'REWE  Einkauf', amountMinor: -4210, currency: 'EUR' });
    const b = await fingerprint({ occurredOn: '2026-03-01', title: 'rewe einkauf', amountMinor: -4210, currency: 'EUR' });
    expect(a).toBe(b);
    expect(normalizeTitle('  A   B  ')).toBe('a b');
  });

  test('a row matching an existing transaction is a duplicate', async () => {
    const text = 'date,title,amount\n2026-03-01,REWE,-42.10\n';
    const fp = await fingerprint({ occurredOn: '2026-03-01', title: 'REWE', amountMinor: -4210, currency: 'CAD' });
    const { rows, summary } = await buildRows(text, base, { existingFingerprints: new Set([fp]) });
    expect(rows[0].status).toBe('duplicate');
    expect(summary.duplicates).toBe(1);
  });

  test('the second occurrence within one file is a duplicate', async () => {
    const text = 'date,title,amount\n2026-03-01,REWE,-42.10\n2026-03-01,rewe,-42.10\n';
    const { rows, summary } = await buildRows(text, base);
    expect(rows[0].status).toBe('ok');
    expect(rows[1].status).toBe('duplicate');
    expect(summary.valid).toBe(1);
    expect(summary.duplicates).toBe(1);
  });
});

describe('buildRows pre-header filtering', async () => {
  const base = {
    delimiter: ',',
    headerRow: 3,
    mapping: { date: 0, title: 1, amount: 2, sign: null },
    dateFormat: 'YYYY-MM-DD',
    decimalFormat: 'dot',
  };

  test('header row 3 skips records 1-2 and the header, returning ignoredBeforeHeader', async () => {
    const text = [
      'preamble,ignore,meta',
      'note,other,row',
      'date,title,amount',
      '2026-03-01,Shop,-10.00',
      '2026-03-02,Cafe,-5.00',
      '',
    ].join('\n');
    const built = await buildRows(text, base);
    expect(built.rows.map((r) => r.record)).toEqual([4, 5]);
    expect(built.rows.every((r) => r.record > 3)).toBe(true);
    expect(built.summary.totalRecords).toBe(2);
    expect(built.ignoredBeforeHeader).toBe(2);
  });

  test('unparseable pre-header dates produce no rows and no errors', async () => {
    const text = [
      'not-a-date,Pre One,-1.00',
      'also-bad,Pre Two,-2.00',
      'date,title,amount',
      '2026-03-01,Good,-10.00',
      'bad-date,Bad,-5.00',
      '',
    ].join('\n');
    const built = await buildRows(text, base);
    expect(built.rows.map((r) => r.record)).toEqual([4, 5]);
    expect(built.rows.some((r) => r.record <= 2)).toBe(false);
    expect(built.rows.filter((r) => r.status === 'error').map((r) => r.record)).toEqual([5]);
    expect(built.summary.errors).toBe(1);
    expect(built.summary.totalRecords).toBe(2);
  });

  test('header row 1 ignores nothing and keeps every later record as a row', async () => {
    const text = 'date,title,amount\n2026-03-01,Shop,-10.00\n2026-03-02,Cafe,-5.00\n';
    const built = await buildRows(text, { ...base, headerRow: 1 });
    expect(built.ignoredBeforeHeader).toBe(0);
    expect(built.rows.map((r) => r.record)).toEqual([2, 3]);
  });

  test('no header treats record 1 as data and ignores nothing', async () => {
    const text = '2026-03-01,Shop,-10.00\n2026-03-02,Cafe,-5.00\n';
    const built = await buildRows(text, { ...base, headerRow: null });
    expect(built.ignoredBeforeHeader).toBe(0);
    expect(built.rows.map((r) => r.record)).toEqual([1, 2]);
    expect(built.summary.totalRecords).toBe(2);
  });

  test('pre-header rows do not participate in duplicate detection', async () => {
    const text = [
      '2026-03-01,REWE,-10.00',
      'date,title,amount',
      '2026-03-01,REWE,-10.00',
      '',
    ].join('\n');
    const built = await buildRows(text, { ...base, headerRow: 2 });
    expect(built.rows).toHaveLength(1);
    expect(built.rows[0].record).toBe(3);
    expect(built.rows[0].status).toBe('ok');
    expect(built.summary.valid).toBe(1);
    expect(built.summary.duplicates).toBe(0);
  });

  test('tag rules never match pre-header titles', async () => {
    const text = [
      '2026-03-01,REWE,-10.00',
      'meta,row,here',
      'note,row,here',
      'date,title,amount',
      '2026-03-02,Cafe,-5.00',
      '',
    ].join('\n');
    const rules = [
      { id: 1, tag_id: 10, match: 'contains', pattern: 'rewe', case_sensitive: 0, priority: 10 },
    ];
    const built = await buildRows(text, { ...base, headerRow: 4 }, {
      rules,
      tagNames: new Map([[10, 'groceries']]),
    });
    expect(built.rows.map((r) => r.record)).toEqual([5]);
    expect(built.rows.every((r) => !r.tagIds || r.tagIds.length === 0)).toBe(true);
    expect(built.rows.every((r) => r.tags.length === 0)).toBe(true);
  });

  test('auto date detection samples post-header rows only', async () => {
    const text = [
      '03/04/2026,preamble,-1.00',
      'date,title,amount',
      '01.03.2026,A,-10,00',
      '05.04.2026,B,-20,00',
      '',
    ].join('\n');
    const built = await buildRows(text, {
      ...base,
      headerRow: 2,
      dateFormat: 'auto',
      decimalFormat: 'auto',
    });
    expect(built.dateFormat).toBe('DD.MM.YYYY');
    expect(built.rows.map((r) => r.occurredOn)).toEqual(['2026-03-01', '2026-04-05']);
  });

  test('detectStructure caps header candidates at the first 10 of 20 records', () => {
    const text = Array.from({ length: 20 }, (_, i) => `2026-03-${String((i % 28) + 1).padStart(2, '0')},Row ${i + 1},-${i + 1}.00`).join('\n');
    const structure = detectStructure(text);
    expect(structure.headerCandidates).toHaveLength(10);
    expect(structure.headerCandidates.map((c) => c.record)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test('a ragged pre-header record does not raise RAGGED_ROWS', async () => {
    const text = [
      'preamble,with,extra,cells',
      'date,title,amount',
      '2026-03-01,Shop,-10.00',
      '2026-03-02,Cafe,-5.00',
      '',
    ].join('\n');
    const built = await buildRows(text, {
      ...base,
      headerRow: 2,
      delimiter: ',',
      dateFormat: 'YYYY-MM-DD',
      decimalFormat: 'dot',
    });
    expect(built.rows.map((r) => r.record)).toEqual([3, 4]);
    expect(built.warnings.some((w) => w.code === 'RAGGED_ROWS')).toBe(false);
  });

  test('RAGGED_ROWS message is singular for one ragged post-header record', async () => {
    const text = [
      'date,title,amount',
      '2026-03-01,Shop,-10.00',
      '2026-03-02,Cafe,-5.00',
      '2026-03-03,Extra,-1.00,oops',
      '',
    ].join('\n');
    const built = await buildRows(text, {
      ...base,
      headerRow: 1,
      delimiter: ',',
      dateFormat: 'YYYY-MM-DD',
      decimalFormat: 'dot',
    });
    const warning = built.warnings.find((w) => w.code === 'RAGGED_ROWS');
    expect(warning).toBeTruthy();
    expect(warning.message).toBe('1 record has a different column count than the header');
  });

  test('RAGGED_ROWS message is plural for two ragged post-header records', async () => {
    const text = [
      'date,title,amount',
      '2026-03-01,Shop,-10.00',
      '2026-03-02,Cafe,-5.00',
      '2026-03-03,Bar,-1.00',
      '2026-03-04,Bus,-2.00',
      '2026-03-05,Extra,-3.00,oops',
      '2026-03-06,More,-4.00,oops',
      '',
    ].join('\n');
    const built = await buildRows(text, {
      ...base,
      headerRow: 1,
      delimiter: ',',
      dateFormat: 'YYYY-MM-DD',
      decimalFormat: 'dot',
    });
    const warning = built.warnings.find((w) => w.code === 'RAGGED_ROWS');
    expect(warning).toBeTruthy();
    expect(warning.message).toBe('2 records have a different column count than the header');
  });
});

describe('tagging rule engine', async () => {
  const rules = [
    { id: 1, tag_id: 10, match: 'contains', pattern: 'rewe', case_sensitive: 0, priority: 10 },
    { id: 2, tag_id: 11, match: 'regex', pattern: '^bahnhof', flags: 'i', priority: 20 },
    { id: 3, tag_id: 12, match: 'starts_with', pattern: 'REWE', case_sensitive: 1, priority: 30 },
  ];

  test('additive, case-insensitive by default', async () => {
    const { tagIds } = applyRules('rewe Einkauf', rules);
    expect(tagIds).toContain(10);
    expect(tagIds).not.toContain(12); // case-sensitive rule does not match lower-case title
  });

  test('regex flags govern case sensitivity', async () => {
    expect(applyRules('Bahnhof Apotheke', rules).tagIds).toContain(11);
  });

  test('an invalid regex rule is skipped', async () => {
    const bad = [{ id: 5, tag_id: 20, match: 'regex', pattern: '([', flags: 'i', priority: 1 }];
    const { tagIds, invalidRuleIds } = applyRules('anything', bad);
    expect(tagIds).toEqual([]);
    expect(invalidRuleIds).toEqual([5]);
  });
});

describe('043 comment and tag cells', async () => {
  test('parseTagsCell splits unescaped semicolons and round-trips escapes', async () => {
    expect(parseTagsCell('').names).toEqual([]);
    expect(parseTagsCell('   ').names).toEqual([]);
    expect(parseTagsCell('Food; Rent ;;').names).toEqual(['Food', 'Rent']);
    expect(parseTagsCell(escapeTagName('a;b') + ';' + escapeTagName('c\\d')).names).toEqual([
      'a;b',
      'c\\d',
    ]);
    expect(parseTagsCell('a\\;b;c\\\\d;e\\xf')).toEqual({ names: ['a;b', 'c\\d', 'e\\xf'] });
    expect(parseTagsCell('Food;food; FOOD ; Drink').names).toEqual(['Food', 'Drink']);
    expect(TAG_SEPARATOR).toBe(';');
  });

  test('parseTagsCell rejects names longer than 64 characters with INVALID_TAGS', async () => {
    const tooLong = 'x'.repeat(MAX_TAG_NAME_LENGTH + 1);
    const res = parseTagsCell('ok;' + tooLong);
    expect(res.error.code).toBe('INVALID_TAGS');
    expect(res.error.field).toBe('tags');
    expect(parseTagsCell('x'.repeat(MAX_TAG_NAME_LENGTH)).names).toHaveLength(1);
  });

  test('escapeTagName escapes backslash and semicolon only', async () => {
    expect(escapeTagName('a;b')).toBe('a\\;b');
    expect(escapeTagName('a\\b')).toBe('a\\\\b');
    expect(escapeTagName('plain')).toBe('plain');
  });

  test('normalizeComment converts CRLF/CR to LF and trims outer whitespace', async () => {
    expect(normalizeComment('  a\r\nb\rc  ')).toBe('a\nb\nc');
    expect(normalizeComment(null)).toBe('');
    expect(MAX_COMMENT_LENGTH).toBe(2000);
  });

  test('comment/tags header synonyms suggest optional mappings and headerless leaves them null', async () => {
    for (const { header, field } of [
      { header: 'comment', field: 'comment' },
      { header: 'comments', field: 'comment' },
      { header: 'note', field: 'comment' },
      { header: 'notes', field: 'comment' },
      { header: 'tags', field: 'tags' },
      { header: 'tag', field: 'tags' },
      { header: 'labels', field: 'tags' },
      { header: 'label', field: 'tags' },
    ]) {
      const csv = `date,title,amount,${header}\n2026-03-01,Shop,-10.00,x\n`;
      const structure = detectStructure(csv);
      expect(structure.suggestedMapping[field], header).toBe(3);
      expect(structure.suggestedMapping.date).toBe(0);
      expect(structure.suggestedMapping.title).toBe(1);
      expect(structure.suggestedMapping.amount).toBe(2);
    }

    const exportStructure = detectStructure(
      'date,title,amount,comment,tags\n2026-03-01,Coffee,-4.20,note,Food;Drink\n'
    );
    expect(exportStructure.suggestedMapping).toEqual({
      date: 0,
      title: 1,
      amount: 2,
      sign: null,
      comment: 3,
      tags: 4,
    });

    const headerless = detectStructure('2026-03-01,Coffee,-4.20,extra,Food\n');
    expect(headerless.suggestedMapping.comment).toBeNull();
    expect(headerless.suggestedMapping.tags).toBeNull();
    expect(suggestMapping([['2026-03-01', 'Shop', '-10.00', 'c', 'g']], null, 5)).toEqual({
      date: 0,
      title: 1,
      amount: 2,
      sign: null,
      comment: null,
      tags: null,
    });
  });
});

describe('043 buildRows comment/tags mapping', async () => {
  const base = {
    delimiter: ',',
    headerRow: 1,
    mapping: { date: 0, title: 1, amount: 2, sign: null, comment: 3, tags: 4 },
    dateFormat: 'YYYY-MM-DD',
    decimalFormat: 'dot',
  };

  test('valid rows carry normalized comments and parsed imported tag names', async () => {
    const text =
      'date,title,amount,comment,tags\n' +
      '2026-03-01,Coffee,-4.20,"  first\r\nsecond  ",Food;Food;Drink\n' +
      '2026-03-02,Tea,-2.00,,Food\\;Special;Back\\\\slash\n';
    const { rows } = await buildRows(text, base);
    expect(rows[0].status).toBe('ok');
    expect(rows[0].comment).toBe('first\nsecond');
    expect(rows[0].importedTagNames).toEqual(['Food', 'Drink']);
    expect(rows[1].comment).toBe('');
    expect(rows[1].importedTagNames).toEqual(['Food;Special', 'Back\\slash']);
  });

  test('unmapped comment/tags columns keep empty comment and rule-only tags', async () => {
    const rules = [{ tagId: 't1', match: 'contains', pattern: 'coffee', caseSensitive: false, priority: 100, enabled: true }];
    const text = 'date,title,amount\n2026-03-01,Coffee,-4.20\n';
    const { rows } = await buildRows(
      text,
      { ...base, mapping: { date: 0, title: 1, amount: 2, sign: null } },
      { rules, tagNames: new Map([['t1', 'RuleTag']]) }
    );
    expect(rows[0].comment).toBe('');
    expect(rows[0].importedTagNames).toEqual([]);
    expect(rows[0].tagIds).toEqual(['t1']);
    expect(rows[0].tags).toEqual(['RuleTag']);
  });

  test('comment over 2000 normalized chars and oversize tag names fail the row', async () => {
    const longComment = 'x'.repeat(MAX_COMMENT_LENGTH + 1);
    const longTag = 'y'.repeat(MAX_TAG_NAME_LENGTH + 1);
    const text =
      'date,title,amount,comment,tags\n' +
      `2026-03-01,Long,-1.00,${longComment},Food\n` +
      `2026-03-02,LongTag,-2.00,note,${longTag}\n`;
    const { rows, summary } = await buildRows(text, base);
    expect(rows[0].status).toBe('error');
    expect(rows[0].errors.map((e) => e.code)).toContain('COMMENT_TOO_LONG');
    expect(rows[0].errors.find((e) => e.code === 'COMMENT_TOO_LONG').field).toBe('comment');
    expect(rows[1].status).toBe('error');
    expect(rows[1].errors.map((e) => e.code)).toContain('INVALID_TAGS');
    expect(rows[1].errors.find((e) => e.code === 'INVALID_TAGS').field).toBe('tags');
    expect(summary.errors).toBe(2);
    expect(summary.valid).toBe(0);
  });

  test('row.tags preview union dedupes rule and imported names, preserving rule names first', async () => {
    const rules = [
      { tagId: 't1', match: 'contains', pattern: 'coffee', caseSensitive: false, priority: 100, enabled: true },
      { tagId: 't2', match: 'contains', pattern: 'coffee', caseSensitive: false, priority: 200, enabled: true },
    ];
    const text = 'date,title,amount,comment,tags\n2026-03-01,Coffee,-4.20,,food;DRINK;drink\n';
    const { rows } = await buildRows(text, base, {
      rules,
      tagNames: new Map([
        ['t1', 'Food'],
        ['t2', 'RuleTwo'],
      ]),
    });
    expect(rows[0].status).toBe('ok');
    expect(rows[0].tagIds).toEqual(['t1', 't2']);
    expect(rows[0].importedTagNames).toEqual(['food', 'DRINK']);
    expect(rows[0].tags).toEqual(['Food', 'RuleTwo', 'DRINK']);
  });

  test('NEW_TAGS warning counts distinct new names across insertable rows', async () => {
    const text =
      'date,title,amount,comment,tags\n' +
      '2026-03-01,One,-1.00,,Food;NewOne;newone\n' +
      '2026-03-02,Two,-2.00,,NewTwo;Existing\n' +
      'not-a-date,Three,-3.00,,BadRow;NewThree\n';
    const built = await buildRows(
      text,
      base,
      {
        existingTagNames: ['FOOD', 'existing'],
        existingFingerprints: new Set(),
      }
    );
    const warning = built.warnings.find((w) => w.code === 'NEW_TAGS');
    expect(warning).toBeDefined();
    expect(warning.count).toBe(2);
    expect(warning.message).toBe('2 new tag(s) will be created on import');
    expect(built.rows[2].status).toBe('error');
  });

  test('NEW_TAGS warning ignores error rows and skipped duplicates, counts when importing duplicates', async () => {
    const text =
      'date,title,amount,comment,tags\n' +
      '2026-03-01,One,-1.00,,Good\n' +
      '2026-03-01,One,-1.00,,DupNew\n' +
      'not-a-date,Bad,-2.00,,BadNew\n';
    const skip = await buildRows(text, base);
    const skipWarning = skip.warnings.find((w) => w.code === 'NEW_TAGS');
    expect(skipWarning.count).toBe(1);
    expect(skipWarning.message).toBe('1 new tag(s) will be created on import');

    const importDupes = await buildRows(text, { ...base, duplicates: 'import' });
    const dupeWarning = importDupes.warnings.find((w) => w.code === 'NEW_TAGS');
    expect(dupeWarning.count).toBe(2);
  });
});
