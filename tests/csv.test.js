import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const { parse, padRecord, detectDelimiter } = loader.load('util/csv');
const { buildRows } = loader.load('util/import');

describe('csv tokenizer', () => {
  test('parses a simple file', () => {
    const { records } = parse('a,b\n1,2\n');
    expect(records).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  test('a quoted field may contain the delimiter', () => {
    const { records } = parse('"a,b",c');
    expect(records).toHaveLength(1);
    expect(records[0]).toHaveLength(2);
    expect(records[0][0]).toBe('a,b');
  });

  test('a quoted field may contain newlines', () => {
    const { records } = parse('"line1\nline2\r\nline3",x');
    expect(records).toHaveLength(1);
    expect(records[0][0]).toBe('line1\nline2\r\nline3');
    expect(records[0][1]).toBe('x');
  });

  test('doubled quotes become a single quote', () => {
    const { records } = parse('"a""b",c');
    expect(records[0][0]).toBe('a"b');
  });

  test('CRLF, LF and CR produce identical record counts', () => {
    const crlf = parse('a,b\r\n1,2\r\n').records.length;
    const lf = parse('a,b\n1,2\n').records.length;
    const cr = parse('a,b\r1,2\r').records.length;
    expect(crlf).toBe(2);
    expect(lf).toBe(2);
    expect(cr).toBe(2);
  });

  test('strips a leading UTF-8 BOM', () => {
    const { records } = parse('\uFEFFa,b\n1,2\n');
    expect(records[0][0]).toBe('a');
    expect(records.some((r) => r.some((c) => c.startsWith('\uFEFF')))).toBe(false);
  });

  test('blank records are dropped and consume no record number', () => {
    const { records } = parse('a,b\n\n1,2\n   \n3,4\n');
    expect(records).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  test('a trailing delimiter yields an extra empty cell', () => {
    const { records } = parse('a,b,');
    expect(records[0]).toEqual(['a', 'b', '']);
  });

  test('an unterminated quote is warned and still parsed', () => {
    const { records, warnings } = parse('"a,b\n1,2');
    expect(records).toHaveLength(1);
    expect(warnings.map((w) => w.code)).toContain('UNTERMINATED_QUOTE');
  });
});

describe('delimiter detection', () => {
  test('detects a consistent semicolon file', () => {
    const det = detectDelimiter('a;b;c\n1;2;3\n4;5;6\n');
    expect(det.delimiter).toBe(';');
    expect(det.confidence).toBeGreaterThan(0.5);
  });

  test('detects a comma file with quoted semicolons', () => {
    const det = detectDelimiter('a,b\n"x;y",2\n"p;q",3\n');
    expect(det.delimiter).toBe(',');
  });

  test('throws UNDETECTABLE_DELIMITER when no candidate yields > 1 column', () => {
    expect(() => detectDelimiter('a\nb\nc\n')).toThrow();
    try {
      detectDelimiter('a\nb\nc\n');
    } catch (err) {
      expect(err.code).toBe('UNDETECTABLE_DELIMITER');
    }
  });
});

describe('ragged rows', () => {
  test('padRecord pads short records to the column count', () => {
    expect(padRecord(['a', 'b', 'c'], 5)).toEqual({
      cells: ['a', 'b', 'c', '', ''],
      ragged: true,
    });
    expect(padRecord(['a', 'b'], 2).ragged).toBe(false);
  });

  test('buildRows pads and warns about a ragged row under a 5-column header', async () => {
    const text = 'd,t,a,x,y\n2026-03-01,Shop,-10.00,1,2\n2026-03-02,Cafe,-5.00\n';
    const { rows } = await buildRows(text, {
      delimiter: ',',
      headerRow: 1,
      mapping: { date: 0, title: 1, amount: 2, sign: null },
      dateFormat: 'YYYY-MM-DD',
      decimalFormat: 'dot',
    });
    const ragged = rows.find((r) => r.record === 3);
    expect(ragged.raw).toHaveLength(5);
    expect(ragged.warnings.map((w) => w.code)).toContain('RAGGED_ROW');
  });
});
