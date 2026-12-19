import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';
import { parse } from '../src/server/services/csv.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const scrub = loader.load('util/csv-scrub');

function replaceTitle(replacement = '***') {
  return function (cell) {
    return cell.replace(/John Smith/g, replacement);
  };
}

describe('csv-scrub scrubTitleColumn', () => {
  test('preserves quoted fields/newlines/escaped quotes and only changes title cells', () => {
    const csv = [
      'date;title;note',
      '2026-03-01;"Payment John Smith";"line1\nline2; ""quoted"""',
      '2026-03-02;John Smith;plain',
      '',
    ].join('\r\n');
    const out = scrub.scrubTitleColumn(csv, {
      delimiter: ';',
      headerRow: 1,
      titleIndex: 1,
      redactTitle: replaceTitle(),
    });

    const original = parse(csv, { delimiter: ';' }).records;
    const parsed = parse(out, { delimiter: ';' }).records;
    expect(parsed.length).toBe(original.length);
    for (let i = 0; i < original.length; i++) {
      for (let j = 0; j < original[i].length; j++) {
        if (j === 1 && i > 0) expect(parsed[i][j]).toBe(original[i][j].replace(/John Smith/g, '***'));
        else expect(parsed[i][j]).toBe(original[i][j]);
      }
    }
    expect(parsed[1][1]).toBe('Payment ***');
    expect(parsed[1][2]).toBe('line1\nline2; "quoted"');
  });

  test('headerRow = 2 is excluded and blank records do not consume a number', () => {
    const csv = [
      '2026-03-01;John Smith;data', // record 1 -> redacted
      'Date;Title;Amount', // record 2 -> header, unchanged
      '', // blank, not numbered
      '2026-03-02;John Smith;data', // record 3 -> redacted
      '2026-03-03;Other;data', // record 4 -> unchanged title
    ].join('\n');
    const out = scrub.scrubTitleColumn(csv, {
      delimiter: ';',
      headerRow: 2,
      titleIndex: 1,
      redactTitle: replaceTitle(),
    });
    const parsed = parse(out, { delimiter: ';' }).records;
    expect(parsed).toEqual([
      ['2026-03-01', '***', 'data'],
      ['Date', 'Title', 'Amount'],
      ['2026-03-02', '***', 'data'],
      ['2026-03-03', 'Other', 'data'],
    ]);
  });

  test('requotes cells containing delimiter, quote or newline correctly', () => {
    const csv = 'date;title;amount\r\n2026-03-01;John Smith;1\r\n';
    const out = scrub.scrubTitleColumn(csv, {
      delimiter: ';',
      headerRow: 1,
      titleIndex: 1,
      redactTitle: function () {
        return 'a;b "c"\nd';
      },
    });
    const parsed = parse(out, { delimiter: ';' }).records;
    expect(parsed[1][1]).toBe('a;b "c"\nd');
    expect(parsed[1][0]).toBe('2026-03-01');
    expect(parsed[1][2]).toBe('1');
    expect(out.endsWith('\n')).toBe(true);
  });

  test('identity redact (no rules) returns the original content unchanged', () => {
    const csv = 'date;title;amount\r\n2026-03-01;John Smith;-1\r\n';
    const out = scrub.scrubTitleColumn(csv, {
      delimiter: ';',
      headerRow: 1,
      titleIndex: 1,
      redactTitle: function (cell) { return cell; },
    });
    expect(out).toBe(csv);
  });

  test('works for comma delimiter and preserves missing trailing newline', () => {
    const csv = 'date,title,amount\n2026-03-01,"John Smith",-1';
    const out = scrub.scrubTitleColumn(csv, {
      delimiter: ',',
      headerRow: 1,
      titleIndex: 1,
      redactTitle: replaceTitle('###'),
    });
    expect(out).toBe('date,title,amount\n2026-03-01,###,-1');
  });
});
