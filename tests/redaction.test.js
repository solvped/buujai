import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const redaction = loader.load('util/redaction');

let seq = 0;
function rule(over) {
  seq++;
  return Object.assign(
    {
      id: 'r' + seq,
      match: 'contains',
      pattern: 'X',
      caseSensitive: false,
      flags: null,
      replacement: '***',
    },
    over
  );
}

describe('redaction validateRule', () => {
  test('accepts each supported match mode', () => {
    for (const match of ['word', 'contains', 'starts_with', 'ends_with', 'equals', 'regex']) {
      const r = rule({ match, pattern: match === 'regex' ? '\\d+' : 'abc', flags: match === 'regex' ? 'i' : null });
      expect(redaction.validateRule(r)).toEqual({ ok: true });
    }
  });

  test('returns specific error codes for invalid rules', () => {
    expect(redaction.validateRule(rule({ id: '' })).code).toBe('INVALID_ID');
    expect(redaction.validateRule(rule({ id: 'x'.repeat(65) })).code).toBe('INVALID_ID');
    expect(redaction.validateRule(rule({ match: 'bogus' })).code).toBe('INVALID_MATCH');
    expect(redaction.validateRule(rule({ pattern: '' })).code).toBe('INVALID_PATTERN');
    expect(redaction.validateRule(rule({ pattern: '   ' })).code).toBe('INVALID_PATTERN');
    expect(redaction.validateRule(rule({ pattern: 'x'.repeat(257) })).code).toBe('INVALID_PATTERN');
    expect(redaction.validateRule(rule({ match: 'regex', pattern: '(' })).code).toBe('INVALID_REGEX');
    expect(redaction.validateRule(rule({ match: 'regex', pattern: '(', flags: 'i' })).code).toBe('INVALID_REGEX');
    expect(redaction.validateRule(rule({ match: 'regex', pattern: 'x', flags: 'g' })).code).toBe('UNSUPPORTED_FLAG');
    expect(redaction.validateRule(rule({ match: 'regex', pattern: 'x', flags: 'y' })).code).toBe('UNSUPPORTED_FLAG');
    expect(redaction.validateRule(rule({ replacement: '' })).code).toBe('INVALID_REPLACEMENT');
    expect(redaction.validateRule(rule({ replacement: '   ' })).code).toBe('INVALID_REPLACEMENT');
    expect(redaction.validateRule(rule({ replacement: 'x'.repeat(65) })).code).toBe('INVALID_REPLACEMENT');
  });
});

describe('redaction redactTitle', () => {
  test('word: whole word/phrase replacement and Unicode boundaries', () => {
    const rules = [rule({ match: 'word', pattern: 'John Smith', replacement: '***' })];
    expect(redaction.redactTitle('Payment John Smith ref', rules)).toBe('Payment *** ref');

    const john = [rule({ match: 'word', pattern: 'John', replacement: '***' })];
    expect(redaction.redactTitle('Johnson', john)).toBe('Johnson');
    expect(redaction.redactTitle('Payment John ref', john)).toBe('Payment *** ref');
  });

  test('contains: case-insensitive default and caseSensitive option', () => {
    const insensitive = [rule({ match: 'contains', pattern: 'ACME', replacement: '###' })];
    expect(redaction.redactTitle('ACME Corp ACME', insensitive)).toBe('### Corp ###');

    const sensitive = [
      rule({ match: 'contains', pattern: 'ACME', caseSensitive: true, replacement: '###' }),
    ];
    expect(redaction.redactTitle('acme', sensitive)).toBe('acme');
    expect(redaction.redactTitle('ACME', sensitive)).toBe('###');
  });

  test('starts_with and ends_with replace only matching prefix/suffix', () => {
    const start = [rule({ match: 'starts_with', pattern: 'POS ', replacement: '[x]' })];
    expect(redaction.redactTitle('POS Terminal', start)).toBe('[x]Terminal');
    expect(redaction.redactTitle('A POS Terminal', start)).toBe('A POS Terminal');

    const end = [rule({ match: 'ends_with', pattern: ' GmbH', replacement: '[x]' })];
    expect(redaction.redactTitle('ACME GmbH', end)).toBe('ACME[x]');
    expect(redaction.redactTitle('GmbH AG', end)).toBe('GmbH AG');
  });

  test('equals: full-title comparison only', () => {
    const rules = [rule({ match: 'equals', pattern: 'Lohn', replacement: '***' })];
    expect(redaction.redactTitle('Lohn', rules)).toBe('***');
    expect(redaction.redactTitle('lohn', rules)).toBe('***');
    expect(redaction.redactTitle('Lohn März', rules)).toBe('Lohn März');
  });

  test('regex: flags govern matching and replacement is global', () => {
    const rules = [
      rule({ match: 'regex', pattern: '\\b\\d{10,}\\b', flags: 'i', replacement: '[redacted]' }),
    ];
    expect(redaction.redactTitle('Card 123456789012', rules)).toBe('Card [redacted]');

    const sensitive = [
      rule({ match: 'regex', pattern: '[a-z]+', flags: '', replacement: '[redacted]' }),
    ];
    expect(redaction.redactTitle('ABC abc', sensitive)).toBe('ABC [redacted]');
    expect(redaction.redactTitle('ABC', sensitive)).toBe('ABC');
  });

  test('replacement text is literal ($& and $$ are not interpreted)', () => {
    expect(
      redaction.redactTitle('ACME', [rule({ match: 'contains', pattern: 'ACME', replacement: '$&' })])
    ).toBe('$&');
    expect(
      redaction.redactTitle('ACME', [rule({ match: 'contains', pattern: 'ACME', replacement: '$$' })])
    ).toBe('$$');
  });

  test('rules apply sequentially', () => {
    const rules = [
      rule({ match: 'contains', pattern: 'John', replacement: 'X' }),
      rule({ match: 'contains', pattern: 'X', replacement: 'Y' }),
    ];
    expect(redaction.redactTitle('John Smith', rules)).toBe('Y Smith');
  });

  test('invalid rules are not applied', () => {
    expect(redaction.redactTitle('abc', [rule({ match: 'bogus', pattern: 'abc' })])).toBe('abc');
    expect(redaction.redactTitle('abc', [rule({ pattern: '' })])).toBe('abc');
    expect(redaction.redactTitle('abc', [rule({ match: 'regex', pattern: '(', flags: 'i' })])).toBe('abc');
    expect(redaction.redactTitle('abc', [rule({ match: 'regex', pattern: 'a', flags: 'g' })])).toBe('abc');
    expect(redaction.redactTitle('abc', [rule({ replacement: '   ' })])).toBe('abc');
    expect(redaction.redactTitle('abc', [rule({ id: undefined })])).toBe('abc');
  });

  test('over-long redacted titles are returned unchanged in length (server validates separately)', () => {
    const longReplacement = 'x'.repeat(520);
    const result = redaction.redactTitle('abc', [
      rule({ match: 'equals', pattern: 'abc', replacement: longReplacement }),
    ]);
    expect(result).toBe(longReplacement);
    expect(result).toHaveLength(520);
  });
});
