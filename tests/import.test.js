import { describe, expect, test } from 'bun:test';
import {
  parseDate,
  detectDateFormat,
  parseAmount,
  detectDecimalFormat,
  toMinorUnits,
  detectStructure,
  buildRows,
  resolveColumnCount,
  fingerprint,
  normalizeTitle,
  applyRules,
} from '../src/server/services/import.js';

describe('date parsing', () => {
  test('DD.MM.YYYY', () => {
    expect(parseDate('01.03.2026', 'DD.MM.YYYY').iso).toBe('2026-03-01');
  });

  test('rejects an impossible calendar date', () => {
    const res = parseDate('31.02.2026', 'DD.MM.YYYY');
    expect(res.error.code).toBe('INVALID_DATE');
    expect(res.error.message).toContain('31.02.2026');
  });

  test('ignores a trailing time part', () => {
    expect(parseDate('2026-03-01 12:34:56', 'auto').iso).toBe('2026-03-01');
    expect(parseDate('2026-03-01T12:34', 'auto').iso).toBe('2026-03-01');
  });

  test('two-digit years: <= 69 -> 20YY, else 19YY', () => {
    expect(parseDate('01.03.26', 'DD.MM.YYYY').iso).toBe('2026-03-01');
    expect(parseDate('01.03.75', 'DD.MM.YYYY').iso).toBe('1975-03-01');
  });

  test('dot and slash separators are interchangeable', () => {
    expect(parseDate('01/03/2026', 'DD.MM.YYYY').iso).toBe('2026-03-01');
  });

  test('Excel serial fallback when no format matches', () => {
    const res = parseDate('45300', 'YYYY-MM-DD');
    expect(res.iso).toBe('2024-01-09');
    expect(res.excelSerial).toBe(true);
  });

  test('empty date cell', () => {
    expect(parseDate('', 'auto').error.code).toBe('MISSING_DATE');
  });

  test('auto assumes DD/MM/YYYY when every day value is <= 12', () => {
    const det = detectDateFormat(['01/03/2026', '05/04/2026']);
    expect(det.format).toBe('DD/MM/YYYY');
    expect(det.ambiguous).toBe(true);
  });

  test('auto assumes DD.MM.YYYY when every day value is <= 12 and the separator is a dot', () => {
    const det = detectDateFormat(['01.03.2026', '05.03.2026']);
    expect(det.format).toBe('DD.MM.YYYY');
    expect(det.ambiguous).toBe(true);
  });

  test('dotted day-first dates report DD.MM.YYYY without ambiguity when a day is > 12', () => {
    const det = detectDateFormat(['01.03.2026', '13.03.2026']);
    expect(det.format).toBe('DD.MM.YYYY');
    expect(det.ambiguous).toBe(false);
  });

  test('auto detects day-first when a first component is > 12', () => {
    const det = detectDateFormat(['13/03/2026', '05/04/2026']);
    expect(det.format).toBe('DD/MM/YYYY');
    expect(det.ambiguous).toBe(false);
  });

  test('auto detects month-first when a second component is > 12', () => {
    const det = detectDateFormat(['03/13/2026', '05/04/2026']);
    expect(det.format).toBe('MM/DD/YYYY');
    expect(det.ambiguous).toBe(false);
  });

  test('detects a dotted German date as DD.MM.YYYY', () => {
    const det = detectDateFormat(['01.03.2026', '05.03.2026']);
    expect(det.format).toBe('DD.MM.YYYY');
    expect(det.ambiguous).toBe(true);
  });
});

describe('number parsing', () => {
  test('comma decimal', () => {
    expect(parseAmount('-42,10', 'comma').amountMinor).toBe(-4210);
  });

  test('parentheses are negative', () => {
    expect(parseAmount('(42,10)').amountMinor).toBe(-4210);
  });

  test('trailing minus is negative', () => {
    expect(parseAmount('42,10-').amountMinor).toBe(-4210);
  });

  test('both separators: rightmost is the decimal separator', () => {
    expect(parseAmount('1.234,56', 'auto').amountMinor).toBe(123456);
    expect(parseAmount('1,234.56', 'auto').amountMinor).toBe(123456);
  });

  test('a single separator followed by exactly 3 digits is thousands', () => {
    expect(parseAmount('1,234', 'auto').amountMinor).toBe(123400);
  });

  test('rounds half away from zero on the third decimal', () => {
    expect(parseAmount('12.3456', 'dot').amountMinor).toBe(1235);
    expect(parseAmount('12,3456', 'comma').amountMinor).toBe(1235);
  });

  test('12,3456 with dot treats the comma as a thousands separator', () => {
    expect(parseAmount('12,3456', 'dot').amountMinor).toBe(12345600);
  });

  test('strips currency symbols, codes and spaces', () => {
    expect(parseAmount('1\u00a0234,56 €', 'auto').amountMinor).toBe(123456);
    expect(parseAmount('€ 1,234.56', 'auto').amountMinor).toBe(123456);
    expect(parseAmount('42,10 EUR', 'auto').amountMinor).toBe(4210);
  });

  test('empty and unparseable amounts', () => {
    expect(parseAmount('', 'auto').error.code).toBe('MISSING_AMOUNT');
    expect(parseAmount('abc', 'auto').error.code).toBe('INVALID_AMOUNT');
  });

  test('zero is valid', () => {
    expect(parseAmount('0', 'auto').amountMinor).toBe(0);
    expect(parseAmount('0,00', 'auto').amountMinor).toBe(0);
  });

  test('toMinorUnits without floating point', () => {
    expect(toMinorUnits('1234', '.')).toBe(123400);
    expect(toMinorUnits('1234,56', ',')).toBe(123456);
    expect(toMinorUnits('0.005', '.')).toBe(1);
    expect(toMinorUnits('0.004', '.')).toBe(0);
    expect(toMinorUnits(',50', ',')).toBe(50);
    expect(toMinorUnits('12.', '.')).toBe(1200);
  });

  test('detects the decimal format of a column', () => {
    expect(detectDecimalFormat(['1.234,56', '42,10'])).toBe('comma');
    expect(detectDecimalFormat(['1,234.56', '42.10'])).toBe('dot');
  });
});

describe('amountSign and sign column', () => {
  const base = {
    delimiter: ';',
    headerRow: 1,
    mapping: { date: 0, title: 1, amount: 2, sign: null },
    dateFormat: 'YYYY-MM-DD',
    decimalFormat: 'comma',
  };

  test('amountSign = invert flips the parsed sign', () => {
    const { rows } = buildRows('date;title;amount\n2026-03-01;A;-42,10\n', { ...base, amountSign: 'invert' });
    expect(rows[0].amountMinor).toBe(4210);
  });

  test('a debit sign column forces a negative amount', () => {
    const text = 'date;title;amount;sign\n2026-03-01;A;42,10;D\n';
    const { rows } = buildRows(text, {
      ...base,
      mapping: { date: 0, title: 1, amount: 2, sign: 3 },
    });
    expect(rows[0].amountMinor).toBe(-4210);
  });

  test('a credit sign column forces a positive amount', () => {
    const text = 'date;title;amount;sign\n2026-03-01;A;-42,10;C\n';
    const { rows } = buildRows(text, {
      ...base,
      mapping: { date: 0, title: 1, amount: 2, sign: 3 },
    });
    expect(rows[0].amountMinor).toBe(4210);
  });

  test('an unknown sign value warns and falls back to amountSign', () => {
    const text = 'date;title;amount;sign\n2026-03-01;A;42,10;X\n';
    const { rows, warnings } = buildRows(text, {
      ...base,
      amountSign: 'invert',
      mapping: { date: 0, title: 1, amount: 2, sign: 3 },
    });
    expect(rows[0].amountMinor).toBe(-4210);
    expect(warnings.map((w) => w.code)).toContain('UNKNOWN_SIGN_VALUE');
    expect(rows[0].warnings.map((w) => w.code)).toContain('UNKNOWN_SIGN_VALUE');
  });
});

describe('file-level warnings', () => {
  const base = {
    delimiter: ',',
    headerRow: 1,
    mapping: { date: 0, title: 1, amount: 2, sign: null },
    dateFormat: 'auto',
    decimalFormat: 'auto',
  };

  test('warns about Excel serial dates', () => {
    const { warnings, rows } = buildRows('date,title,amount\n45300,A,10\n', base);
    expect(rows[0].occurredOn).toBe('2024-01-09');
    expect(warnings.map((w) => w.code)).toContain('EXCEL_SERIAL_DATES');
  });

  test('warns about ambiguous dates', () => {
    const { warnings } = buildRows('date,title,amount\n01/03/2026,A,10\n05/04/2026,B,20\n', base);
    expect(warnings.map((w) => w.code)).toContain('AMBIGUOUS_DATE_FORMAT');
  });

  test('warns about ambiguous dotted dates and reports DD.MM.YYYY', () => {
    const text = 'date,title,amount\n01.03.2026,A,10\n05.04.2026,B,20\n';
    const { warnings, dateFormat } = buildRows(text, base);
    expect(dateFormat).toBe('DD.MM.YYYY');
    expect(warnings.map((w) => w.code)).toContain('AMBIGUOUS_DATE_FORMAT');
  });
});

describe('structure detection', () => {
  test('finds a header on record 3', () => {
    const text = 'foo,bar\nbaz,qux\nDatum,Beschreibung,Betrag\n01.03.2026,REWE,-42,10\n';
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(3);
  });

  test('detects a German header and mapping', () => {
    const text = 'Datum;Beschreibung;Betrag\n01.03.2026;REWE;-42,10\n05.03.2026;Bahnhof;-3,50\n';
    const structure = detectStructure(text);
    expect(structure.delimiter).toBe(';');
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.suggestedMapping).toEqual({ date: 0, title: 1, amount: 2, sign: null });
    expect(structure.detectedDateFormat).toBe('DD.MM.YYYY');
    expect(structure.detectedDecimalFormat).toBe('comma');
  });

  test('falls back to record 1 and returns header candidates when there is no header', () => {
    const text = 'foo,bar,baz\n1,2,3\n4,5,6\n';
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.headerCandidates).toHaveLength(3);
    expect(structure.headerCandidates[0].record).toBe(1);
  });

  test('caps header candidates at 10 records and 12 cells', () => {
    const rows = Array.from({ length: 15 }, (_, i) => Array.from({ length: 15 }, (_, j) => `${i}-${j}`).join(','));
    const structure = detectStructure(rows.join('\n'));
    expect(structure.headerCandidates).toHaveLength(10);
    expect(structure.headerCandidates[0].cells).toHaveLength(12);
  });

  test('columnCount is the max width even when record 1 has 1 cell and record 3 has 6', () => {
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

  test('columnCount is the maximum width while modalColumnCount is the most frequent', () => {
    const text = ['a', 'b;c;d', 'e;f;g', '1;2;3;4;5;6'].join('\n');
    const structure = detectStructure(text);
    expect(structure.columnCount).toBe(6);
    expect(structure.modalColumnCount).toBe(3);
  });

  test('fallback header selection picks a text-like record with width >= modalColumnCount', () => {
    const text = ['1;2;3', '2026-03-01;10;20', 'Alpha;Beta;Gamma'].join('\n');
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(3);
  });

  test('suggested mapping falls back to content-type inference when labels match no synonym', () => {
    const text = ['H1;H2;H3;H4', '01.03.2026;REWE;-42,10;EUR', '02.03.2026;Cafe;-3,50;EUR'].join('\n');
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.suggestedMapping).toEqual({ date: 0, title: 1, amount: 2, sign: null });
  });

  test('mapping index 5 is valid for a 6-wide file even when the suggested header row is shorter', () => {
    const text = ['date;title', '2026-03-01;REWE;-1.00;0;0;EUR', '2026-03-02;Cafe;-2.00;0;0;EUR'].join('\n');
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.columnCount).toBe(6);
    expect(resolveColumnCount(text, { headerRow: 1 })).toBe(6);
  });

  test('recordCount is recordTotal minus the suggested header row', () => {
    const text = ['a;b;c;d;e;f', '2026-03-01;REWE;x;-1,00;0;EUR', '2026-03-02;Cafe;y;-2,00;0;EUR'].join('\n');
    const structure = detectStructure(text);
    expect(structure.suggestedHeaderRow).toBe(1);
    expect(structure.columnCount).toBe(6);
    expect(structure.recordTotal).toBe(3);
    expect(structure.recordCount).toBe(2);
    expect(structure.recordCount).toBe(structure.recordTotal - 1);
  });
});

describe('duplicate detection', () => {
  const base = {
    delimiter: ',',
    headerRow: 1,
    mapping: { date: 0, title: 1, amount: 2, sign: null },
    dateFormat: 'YYYY-MM-DD',
    decimalFormat: 'dot',
  };

  test('fingerprints ignore case and repeated whitespace', () => {
    const a = fingerprint({ occurredOn: '2026-03-01', title: 'REWE  Einkauf', amountMinor: -4210, currency: 'EUR' });
    const b = fingerprint({ occurredOn: '2026-03-01', title: 'rewe einkauf', amountMinor: -4210, currency: 'EUR' });
    expect(a).toBe(b);
    expect(normalizeTitle('  A   B  ')).toBe('a b');
  });

  test('a row matching an existing transaction is a duplicate', () => {
    const text = 'date,title,amount\n2026-03-01,REWE,-42.10\n';
    const fp = fingerprint({ occurredOn: '2026-03-01', title: 'REWE', amountMinor: -4210, currency: 'EUR' });
    const { rows, summary } = buildRows(text, base, { existingFingerprints: new Set([fp]) });
    expect(rows[0].status).toBe('duplicate');
    expect(summary.duplicates).toBe(1);
  });

  test('the second occurrence within one file is a duplicate', () => {
    const text = 'date,title,amount\n2026-03-01,REWE,-42.10\n2026-03-01,rewe,-42.10\n';
    const { rows, summary } = buildRows(text, base);
    expect(rows[0].status).toBe('ok');
    expect(rows[1].status).toBe('duplicate');
    expect(summary.valid).toBe(1);
    expect(summary.duplicates).toBe(1);
  });
});

describe('tagging rule engine', () => {
  const rules = [
    { id: 1, tag_id: 10, match: 'contains', pattern: 'rewe', case_sensitive: 0, priority: 10 },
    { id: 2, tag_id: 11, match: 'regex', pattern: '^bahnhof', flags: 'i', priority: 20 },
    { id: 3, tag_id: 12, match: 'starts_with', pattern: 'REWE', case_sensitive: 1, priority: 30 },
  ];

  test('additive, case-insensitive by default', () => {
    const { tagIds } = applyRules('rewe Einkauf', rules);
    expect(tagIds).toContain(10);
    expect(tagIds).not.toContain(12); // case-sensitive rule does not match lower-case title
  });

  test('regex flags govern case sensitivity', () => {
    expect(applyRules('Bahnhof Apotheke', rules).tagIds).toContain(11);
  });

  test('an invalid regex rule is skipped', () => {
    const bad = [{ id: 5, tag_id: 20, match: 'regex', pattern: '([', flags: 'i', priority: 1 }];
    const { tagIds, invalidRuleIds } = applyRules('anything', bad);
    expect(tagIds).toEqual([]);
    expect(invalidRuleIds).toEqual([5]);
  });
});
