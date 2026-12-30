/**
 * Pure client-side CSV import parser/validator (port of 001).
 * All parsing, structure detection, duplicate fingerprints and tagging happen
 * locally in the browser; nothing here touches the network or a database.
 */
define(['./csv', './tag-rules', './crypto', './format'], function (csv, tagRules, crypto, format) {
  'use strict';

  const parse = csv.parse;
  const padRecord = csv.padRecord;
  const detectDelimiter = csv.detectDelimiter;

  function apiError(code, message, status) {
    const err = new Error(message);
    err.code = code;
    if (status !== undefined) err.status = status;
    return err;
  }

/** Maximum accepted upload size in bytes (10 MiB). */
const MAX_UPLOAD_BYTES = 10_485_760;
/** Maximum number of data records in a single import. */
const MAX_RECORDS = 50_000;
/** Maximum stored title length. */
const MAX_TITLE_LENGTH = 512;
/** Default preview page size. */
const PREVIEW_PAGE_SIZE = 50;
/** Maximum preview page size. */
const PREVIEW_PAGE_SIZE_MAX = 200;
/** Default import currency (ISO-4217). */
const DEFAULT_CURRENCY = 'CAD';
/** Backwards-compatible alias for the default import currency. */
const CURRENCY = DEFAULT_CURRENCY;
/** Separator between tag names in a CSV Tags cell. */
const TAG_SEPARATOR = ';';
/** Maximum stored comment length (after normalization). */
const MAX_COMMENT_LENGTH = 2000;
/** Maximum imported tag-name length. */
const MAX_TAG_NAME_LENGTH = 64;

/** Allowed date format identifiers. */
const DATE_FORMATS = [
  'auto',
  'YYYY-MM-DD',
  'YYYY/MM/DD',
  'DD.MM.YYYY',
  'DD-MM-YYYY',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'YYYYMMDD',
];

/** Default sign-column value sets. */
const DEFAULT_SIGN_VALUES = {
  debit: ['D', '-', 'debit', 'soll'],
  credit: ['C', '+', 'credit', 'haben'],
};

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

/** @param {number} n @returns {string} */
function pad2(n) {
  return String(n).padStart(2, '0');
}
/** @param {number} n @returns {string} */
function pad4(n) {
  return String(n).padStart(4, '0');
}
/** @param {unknown} value @param {number} [max=80] @returns {string} */
function truncate(value, max = 80) {
  const s = String(value ?? '');
  return s.length > max ? s.slice(0, max) : s;
}
/** @param {string} s @returns {string} */
function stripDiacritics(s) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}
/** @param {number[]} values @returns {number} */
function modalValue(values) {
  /** @type {Map<number, number>} */
  const freq = new Map();
  for (const v of values) freq.set(v, (freq.get(v) || 0) + 1);
  let best = 0;
  let bestFreq = -1;
  for (const [v, f] of freq) {
    if (f > bestFreq || (f === bestFreq && v > best)) {
      best = v;
      bestFreq = f;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// dates
// ---------------------------------------------------------------------------

/**
 * Strip decorations from a date cell: surrounding whitespace and quotes, and a
 * trailing time component (` 12:34`, `T12:34:56`, ` 12:34:56`).
 * @param {unknown} cell
 * @returns {string}
 */
function cleanDateCell(cell) {
  let s = String(cell ?? '').trim();
  let start = 0;
  let end = s.length;
  while (start < end && (s.charAt(start) === "'" || s.charAt(start) === '"')) start++;
  while (end > start && (s.charAt(end - 1) === "'" || s.charAt(end - 1) === '"')) end--;
  s = s.slice(start, end).trim();
  s = s.replace(/[T ]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\s*$/, '').trim();
  return s;
}

/**
 * Build an ISO `YYYY-MM-DD` string for a real calendar date, or `null`.
 * @param {number} y
 * @param {number} m
 * @param {number} d
 * @returns {string|null}
 */
function buildIso(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
}

/** @param {number} y @returns {number} */
function expandYear(y) {
  if (y < 100) return y <= 69 ? 2000 + y : 1900 + y;
  return y;
}

/** @param {number} serial @returns {string} */
function excelSerialToIso(serial) {
  const base = Date.UTC(1899, 11, 30);
  return new Date(base + serial * 86_400_000).toISOString().slice(0, 10);
}

const RE_YMD_SEP = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/;
const RE_YMD_COMPACT = /^(\d{4})(\d{2})(\d{2})$/;
const RE_DMY_SEP = /^(\d{1,2})([./-])(\d{1,2})[./-](\d{2}|\d{4})$/;

/** @param {string} s @param {string} format @returns {string|null} */
function tryFormat(s, format) {
  let m;
  switch (format) {
    case 'YYYY-MM-DD':
    case 'YYYY/MM/DD':
      m = RE_YMD_SEP.exec(s);
      return m ? buildIso(Number(m[1]), Number(m[2]), Number(m[3])) : null;
    case 'YYYYMMDD':
      m = RE_YMD_COMPACT.exec(s);
      return m ? buildIso(Number(m[1]), Number(m[2]), Number(m[3])) : null;
    case 'DD.MM.YYYY':
    case 'DD-MM-YYYY':
    case 'DD/MM/YYYY':
      m = RE_DMY_SEP.exec(s);
      return m ? buildIso(expandYear(Number(m[4])), Number(m[3]), Number(m[1])) : null;
    case 'MM/DD/YYYY':
      m = RE_DMY_SEP.exec(s);
      return m ? buildIso(expandYear(Number(m[4])), Number(m[1]), Number(m[3])) : null;
    default:
      return null;
  }
}

/**
 * Parse a date cell into an ISO `YYYY-MM-DD` string.
 * @param {unknown} cell
 * @param {string} [format='auto']
 * @returns {{ iso: string, excelSerial?: boolean } | { error: { field: string, code: string, message: string } }}
 */
function parseDate(cell, format = 'auto') {
  const raw = String(cell ?? '');
  const s = cleanDateCell(cell);
  if (s === '') {
    return { error: { field: 'date', code: 'MISSING_DATE', message: 'date cell is empty' } };
  }

  const formats =
    format === 'auto'
      ? ['YYYY-MM-DD', 'YYYY/MM/DD', 'YYYYMMDD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD.MM.YYYY']
      : [format];

  for (const f of formats) {
    const iso = tryFormat(s, f);
    if (iso) return { iso };
  }

  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n >= 20000 && n <= 60000) {
      return { iso: excelSerialToIso(n), excelSerial: true };
    }
  }

  const label = format === 'auto' ? 'date' : format;
  return {
    error: {
      field: 'date',
      code: 'INVALID_DATE',
      message: `${truncate(raw)} is not a valid ${label} date`,
    },
  };
}

/**
 * Detect the date format of a set of raw date cells.
 *
 * `auto` detection is two-dimensional: it determines the component order and
 * the separator independently, then reports the concrete format string that
 * combines them (so a German `01.03.2026` file reports `DD.MM.YYYY`). Only the
 * order decision can be ambiguous, and that is what raises the `ambiguous` flag.
 * @param {unknown[]} cells
 * @returns {{ format: string, ambiguous: boolean }}
 */
function detectDateFormat(cells) {
  const samples = cells.map(cleanDateCell).filter((s) => s !== '');
  if (samples.length === 0) return { format: 'auto', ambiguous: false };

  // Compact `YYYYMMDD` cells have no separator at all.
  if (samples.every((s) => /^\d{8}$/.test(s))) return { format: 'YYYYMMDD', ambiguous: false };

  // The observed separator is the first `.`, `/` or `-` seen.
  let separator = null;
  for (const s of samples) {
    const m = /[./-]/.exec(s);
    if (m) {
      separator = m[0];
      break;
    }
  }

  const componentRe = /^(\d{1,4})[./-](\d{1,2})[./-](\d{2}|\d{4})$/;
  let yearFirst = false;
  let anyFirstGt12 = false;
  let anySecondGt12 = false;
  let matched = 0;
  for (const s of samples) {
    const m = componentRe.exec(s);
    if (!m) continue;
    matched++;
    if (m[1].length === 4) yearFirst = true;
    if (Number(m[1]) > 12) anyFirstGt12 = true;
    if (Number(m[2]) > 12) anySecondGt12 = true;
  }
  if (matched === 0) return { format: 'auto', ambiguous: false };

  if (yearFirst) {
    return { format: separator === '/' ? 'YYYY/MM/DD' : 'YYYY-MM-DD', ambiguous: false };
  }

  let dayFirst;
  let ambiguous = false;
  if (anyFirstGt12 && !anySecondGt12) dayFirst = true;
  else if (anySecondGt12 && !anyFirstGt12) dayFirst = false;
  else if (anyFirstGt12 && anySecondGt12) dayFirst = true;
  else {
    dayFirst = true;
    ambiguous = true;
  }

  let format;
  if (dayFirst) {
    format = separator === '.' ? 'DD.MM.YYYY' : separator === '-' ? 'DD-MM-YYYY' : 'DD/MM/YYYY';
  } else {
    format = 'MM/DD/YYYY';
  }
  return { format, ambiguous };
}

// ---------------------------------------------------------------------------
// numbers
// ---------------------------------------------------------------------------

const CURRENCY_SYMBOL_RE = /[€$£¥₽¢]/g;
const CURRENCY_CODE_RE = /\b(?:EUR|USD|GBP|CHF|JPY|PLN|SEK|NOK|DKK|CZK|HUF|RON|BGN)\b/gi;
const KR_RE = /\bkr\b/gi;
const SPACE_RE = /[\s\u00a0\u202f\u2009]/g;

/** @param {unknown} cell @returns {string} */
function stripAmountNoise(cell) {
  return String(cell ?? '')
    .replace(CURRENCY_SYMBOL_RE, '')
    .replace(CURRENCY_CODE_RE, '')
    .replace(KR_RE, '')
    .replace(SPACE_RE, '');
}

/**
 * Convert a cleaned numeric string into integer minor units without floating
 * point arithmetic. More fractional digits than `decimals` are rejected unless
 * the extra digits are all zeros (trailing zeros are accepted).
 * @param {string} numeric
 * @param {string} [decimalSeparator='.']
 * @param {number} [decimals=2]
 * @returns {number|null} minor units, or `null` when unparseable
 */
function toMinorUnits(numeric, decimalSeparator = '.', decimals = 2) {
  if (typeof numeric !== 'string') return null;
  const places = decimals === 0 ? 0 : decimals;
  const other = decimalSeparator === '.' ? ',' : '.';
  const s = numeric.split(other).join('');
  const idx = s.indexOf(decimalSeparator);
  let intPart = idx === -1 ? s : s.slice(0, idx);
  let fracPart = idx === -1 ? '' : s.slice(idx + 1);
  if (intPart === '') intPart = '0';
  if (!/^\d+$/.test(intPart)) return null;
  if (fracPart !== '' && !/^\d+$/.test(fracPart)) return null;

  if (fracPart.length > places) {
    const extra = fracPart.slice(places);
    if (/^0+$/.test(extra)) fracPart = fracPart.slice(0, places);
    else return null;
  }
  if (fracPart.length < places) fracPart = fracPart.padEnd(places, '0');

  const intVal = Number.parseInt(intPart, 10);
  const frac = fracPart === '' ? 0 : Number.parseInt(fracPart, 10);
  const scale = Math.pow(10, places);
  const minor = intVal * scale + frac;
  return Number.isSafeInteger(minor) ? minor : null;
}

/**
 * @param {string} s
 * @param {string} sep
 * @returns {'decimal'|'thousands'|'ambiguous'|null}
 */
function inferSingleSeparator(s, sep) {
  const parts = s.split(sep);
  const occurrences = parts.length - 1;
  if (occurrences === 0) return null;
  if (occurrences === 1) {
    const after = parts[1];
    if (/^\d{1,2}$/.test(after)) return 'decimal';
    if (/^\d{3}$/.test(after)) return 'thousands';
    return 'ambiguous';
  }
  if (parts.slice(1).every((p) => /^\d{3}$/.test(p))) return 'thousands';
  return 'ambiguous';
}

/** @param {unknown} cell @returns {'dot'|'comma'|null} */
function inferDecimalSeparator(cell) {
  const s = stripAmountNoise(cell).replace(/[()+\-]/g, '');
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  if (hasDot && hasComma) return s.lastIndexOf('.') > s.lastIndexOf(',') ? 'dot' : 'comma';
  if (hasComma) {
    const r = inferSingleSeparator(s, ',');
    if (r === 'decimal') return 'comma';
    if (r === 'thousands') return 'dot';
    return null;
  }
  if (hasDot) {
    const r = inferSingleSeparator(s, '.');
    if (r === 'decimal') return 'dot';
    if (r === 'thousands') return 'comma';
    return null;
  }
  return null;
}

/**
 * Detect the decimal separator used by a set of amount cells.
 * @param {unknown[]} cells
 * @returns {'dot'|'comma'}
 */
function detectDecimalFormat(cells) {
  let dot = 0;
  let comma = 0;
  for (const cell of cells) {
    const sep = inferDecimalSeparator(cell);
    if (sep === 'dot') dot++;
    else if (sep === 'comma') comma++;
  }
  return comma > dot ? 'comma' : 'dot';
}

/**
 * Parse an amount cell into signed integer minor units.
 * @param {unknown} cell
 * @param {string} [decimalFormat='auto'] - `auto` | `dot` | `comma`
 * @param {number} [decimals=2] - currency minor-unit exponent
 * @returns {{ amountMinor: number, ambiguous: boolean } | { error: { field: string, code: string, message: string } }}
 */
function parseAmount(cell, decimalFormat = 'auto', decimals = 2) {
  const raw = String(cell ?? '');
  let s = raw.trim();
  if (s === '') {
    return { error: { field: 'amount', code: 'MISSING_AMOUNT', message: 'amount cell is empty' } };
  }

  let negative = false;
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) {
    negative = true;
    s = paren[1];
  }

  s = stripAmountNoise(s);

  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1);
  } else if (s.endsWith('+')) {
    s = s.slice(0, -1);
  }

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  let decimalSep = '.';
  let ambiguous = false;

  if (decimalFormat === 'dot') {
    decimalSep = '.';
  } else if (decimalFormat === 'comma') {
    decimalSep = ',';
  } else if (hasDot && hasComma) {
    decimalSep = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
  } else if (hasComma) {
    const r = inferSingleSeparator(s, ',');
    if (r === 'decimal') decimalSep = ',';
    else if (r === 'thousands') decimalSep = '.';
    else {
      decimalSep = '.';
      ambiguous = true;
    }
  } else if (hasDot) {
    const r = inferSingleSeparator(s, '.');
    if (r === 'decimal') decimalSep = '.';
    else if (r === 'thousands') decimalSep = ',';
    else {
      decimalSep = '.';
      ambiguous = true;
    }
  }

  const minor = toMinorUnits(s, decimalSep, decimals);
  if (minor === null) {
    return {
      error: { field: 'amount', code: 'INVALID_AMOUNT', message: `${truncate(raw)} is not a valid amount` },
    };
  }

  return { amountMinor: negative ? -minor : minor, ambiguous };
}

// ---------------------------------------------------------------------------
// comments & tag cells (043)
// ---------------------------------------------------------------------------

/**
 * Normalise a comment: CRLF/CR line endings become LF, then trim outer
 * whitespace. Internal whitespace and line breaks are preserved.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeComment(value) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .trim();
}

/**
 * Escape a tag name for a CSV Tags cell: backslash becomes `\\` and semicolon
 * becomes `\;`.
 * @param {unknown} name
 * @returns {string}
 */
function escapeTagName(name) {
  return String(name == null ? '' : name)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;');
}

/**
 * Parse a CSV Tags cell into tag names. Splits on unescaped `;`, unescapes
 * `\\` and `\;` (other backslashes stay literal), trims, drops empty names and
 * collapses case-insensitive duplicates (first wins). Names must be at most
 * `MAX_TAG_NAME_LENGTH` characters.
 * @param {unknown} cell
 * @returns {{ names: string[] } | { error: { field: string, code: string, message: string } }}
 */
function parseTagsCell(cell) {
  const raw = String(cell == null ? '' : cell);
  /** @type {string[]} */
  const parts = [];
  let current = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === '\\') {
        current += '\\';
        i += 2;
        continue;
      }
      if (next === ';') {
        current += ';';
        i += 2;
        continue;
      }
      current += '\\';
      i += 1;
      continue;
    }
    if (ch === TAG_SEPARATOR) {
      parts.push(current);
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  parts.push(current);

  /** @type {string[]} */
  const names = [];
  const seen = new Set();
  for (const part of parts) {
    const name = part.trim();
    if (name === '') continue;
    if (name.length > MAX_TAG_NAME_LENGTH) {
      return {
        error: {
          field: 'tags',
          code: 'INVALID_TAGS',
          message: `tag name is ${name.length} characters long (max ${MAX_TAG_NAME_LENGTH})`,
        },
      };
    }
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return { names };
}

// ---------------------------------------------------------------------------
// header & mapping suggestions
// ---------------------------------------------------------------------------

const FIELD_SYNONYMS = {
  date: ['date', 'datum', 'buchungstag', 'value date', 'transaction date', 'valuta', 'wertstellung'],
  title: [
    'title',
    'beschreibung',
    'empfaenger',
    'payee',
    'description',
    'purpose',
    'verwendungszweck',
    'name',
    'memo',
    'details',
    'text',
  ],
  amount: ['amount', 'betrag', 'value', 'umsatz', 'debit', 'credit', 'summe', 'montant', 'importe', 'total'],
  sign: ['sign', 'soll', 'haben', 'richtung', 'direction', 'typ', 'type'],
  comment: ['comment', 'comments', 'note', 'notes'],
  tags: ['tags', 'tag', 'labels', 'label'],
};

/**
 * Count how many cells of a record match any known field synonym.
 * @param {string[]} cells
 * @returns {number}
 */
function countSynonymMatches(cells) {
  const all = [
    ...FIELD_SYNONYMS.date,
    ...FIELD_SYNONYMS.title,
    ...FIELD_SYNONYMS.amount,
    ...FIELD_SYNONYMS.sign,
    ...FIELD_SYNONYMS.comment,
    ...FIELD_SYNONYMS.tags,
  ];
  const set = new Set(all);
  let count = 0;
  for (const cell of cells) {
    const key = stripDiacritics(cell);
    if (key !== '' && set.has(key)) count++;
  }
  return count;
}

/**
 * A "text-like" cell: non-empty and parses as neither a date nor an amount.
 * @param {string} cell
 * @returns {boolean}
 */
function isTextLike(cell) {
  const value = String(cell ?? '').trim();
  if (value === '') return false;
  if (!parseDate(value, 'auto').error) return false;
  if (!parseAmount(value, 'auto').error) return false;
  return true;
}

/**
 * Find the 1-based record number of the most likely header row.
 * 1. the first record where >= 2 cells match a known field synonym;
 * 2. otherwise the first record whose width is >= `modalColumnCount` and which
 *    has at least one text-like cell;
 * 3. otherwise `null` (caller falls back to `1`).
 * @param {string[][]} records
 * @param {number} modalColumnCount
 * @returns {number|null}
 */
function findHeaderRow(records, modalColumnCount) {
  for (let i = 0; i < records.length; i++) {
    const cells = records[i];
    if (cells.length === 0) continue;
    if (cells.every((c) => c === '')) continue;
    if (countSynonymMatches(cells) >= 2) return i + 1;
  }
  for (let i = 0; i < records.length; i++) {
    const cells = records[i];
    if (cells.length < modalColumnCount) continue;
    if (cells.some(isTextLike)) return i + 1;
  }
  return null;
}

/**
 * @param {string[]} headerCells
 * @param {string[]} synonyms
 * @returns {number|null}
 */
function findColumn(headerCells, synonyms) {
  const wanted = synonyms.map(stripDiacritics);
  for (let i = 0; i < headerCells.length; i++) {
    if (wanted.includes(stripDiacritics(headerCells[i]))) return i;
  }
  return null;
}

/**
 * Infer date/title/amount columns by content type from up to the first 10 data
 * records. Columns that cannot be inferred are left `null`.
 * @param {string[][]} records
 * @param {number|null} headerRow
 * @param {number} columnCount
 * @returns {{ date: number|null, amount: number|null, title: number|null }}
 */
function inferColumns(records, headerRow, columnCount) {
  const data = [];
  for (let i = 0; i < records.length && data.length < 10; i++) {
    if (headerRow && i + 1 === headerRow) continue;
    data.push(records[i]);
  }
  let date = null;
  let amount = null;
  let title = null;
  for (let col = 0; col < columnCount; col++) {
    const cells = data.map((r) => r[col]).filter((c) => c !== undefined && c !== '');
    if (cells.length === 0) continue;
    const allDates = cells.every((c) => !parseDate(c, 'auto').error);
    const allNumeric = cells.every((c) => !parseAmount(c, 'auto').error);
    if (date === null && allDates) date = col;
    else if (amount === null && allNumeric) amount = col;
    else if (title === null) title = col;
  }
  return { date, amount, title };
}

/**
 * Suggest a column mapping for the required and optional fields.
 * @param {string[][]} records
 * @param {number|null} headerRow
 * @param {number} columnCount
 * @returns {{ date: number|null, title: number|null, amount: number|null, sign: number|null, comment: number|null, tags: number|null }}
 */
function suggestMapping(records, headerRow, columnCount) {
  if (headerRow) {
    const header = records[headerRow - 1] || [];
    let date = findColumn(header, FIELD_SYNONYMS.date);
    let title = findColumn(header, FIELD_SYNONYMS.title);
    let amount = findColumn(header, FIELD_SYNONYMS.amount);
    const sign = findColumn(header, FIELD_SYNONYMS.sign);
    const comment = findColumn(header, FIELD_SYNONYMS.comment);
    const tags = findColumn(header, FIELD_SYNONYMS.tags);
    if (date === null || title === null || amount === null) {
      const inferred = inferColumns(records, headerRow, columnCount);
      if (date === null && inferred.date !== null) date = inferred.date;
      if (title === null && inferred.title !== null) title = inferred.title;
      if (amount === null && inferred.amount !== null) amount = inferred.amount;
    }
    return { date, title, amount, sign, comment, tags };
  }

  // no header: infer from the first few data records by content type
  const inferred = inferColumns(records, null, columnCount);
  return {
    date: inferred.date ?? 0,
    title: inferred.title ?? 1,
    amount: inferred.amount ?? 2,
    sign: null,
    comment: null,
    tags: null,
  };
}

// ---------------------------------------------------------------------------
// structure detection
// ---------------------------------------------------------------------------

/**
 * Detect the structure of a CSV text: delimiter, header row, mapping, formats.
 * @param {string} text
 * @returns {object} the `structure` object returned by `POST /api/imports`
 * @throws {ApiError} `EMPTY_FILE`, `TOO_MANY_RECORDS`, `UNDETECTABLE_DELIMITER`
 */
function detectStructure(text) {
  // A blank/empty file has no records at all — report that before sniffing.
  const probe = parse(text, { delimiter: ',' });
  if (probe.records.length === 0) {
    throw apiError('EMPTY_FILE', 'No records found in file', 422);
  }

  const detection = detectDelimiter(text);
  const { records, warnings: parseWarnings } = parse(text, { delimiter: detection.delimiter });

  if (records.length === 0) {
    throw apiError('EMPTY_FILE', 'No records found in file', 422);
  }

  const modalColumnCount = modalValue(records.map((r) => r.length));
  const columnCount = computeColumnCount(records);
  const recordTotal = records.length;
  const suggestedHeaderRow = findHeaderRow(records, modalColumnCount) ?? 1;

  const dataRecords = records.filter((_, i) => i + 1 !== suggestedHeaderRow);
  if (dataRecords.length > MAX_RECORDS) {
    throw apiError('TOO_MANY_RECORDS', `File contains more than ${MAX_RECORDS} records`, 422);
  }

  const suggestedMapping = suggestMapping(records, suggestedHeaderRow, columnCount);
  const dateCells = dataRecords.map((r) => r[suggestedMapping.date]);
  const amountCells = dataRecords.map((r) => r[suggestedMapping.amount]);
  const dateDet = detectDateFormat(dateCells);
  const detectedDecimalFormat = detectDecimalFormat(amountCells);

  const headerCandidates = records.slice(0, 10).map((cells, i) => ({
    record: i + 1,
    cells: cells.slice(0, 12),
  }));

  const warnings = [...parseWarnings];
  const raggedCount = records.filter((r) => r.length !== modalColumnCount).length;
  if (raggedCount > 0) {
    warnings.push({
      code: 'RAGGED_ROWS',
      message: `${raggedCount} records have a different column count than the header`,
      count: raggedCount,
    });
  }

  return {
    delimiter: detection.delimiter,
    delimiterConfidence: detection.confidence,
    columnCount,
    modalColumnCount,
    recordTotal,
    recordCount: dataRecords.length,
    headerCandidates,
    suggestedHeaderRow,
    suggestedMapping,
    detectedDateFormat: dateDet.format,
    detectedDecimalFormat,
    ambiguousDateFormat: dateDet.ambiguous,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// duplicate fingerprints
// ---------------------------------------------------------------------------

/**
 * Normalise a title for fingerprinting: NFC, trimmed, lower-cased, internal
 * whitespace collapsed to single spaces.
 * @param {string} title
 * @returns {string}
 */
function normalizeTitle(title) {
  return String(title ?? '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Compute the SHA-256 fingerprint of a transaction (async WebCrypto).
 * @param {{occurredOn: string, title: string, amountMinor: number, currency: string}} tx
 * @returns {Promise<string>} 64-char hex
 */
function fingerprint(tx) {
  const payload = `${tx.occurredOn}\u0000${normalizeTitle(tx.title)}\u0000${String(tx.amountMinor)}\u0000${tx.currency}`;
  return crypto.sha256Hex(payload);
}

// ---------------------------------------------------------------------------
// tagging rule engine (consumer side)
// --------------------------------------------------------------------------- (consumer side)
// ---------------------------------------------------------------------------

/**
 * Compile tag rules into matcher functions, skipping rules with invalid regex.
 * Delegates to the pure client engine in util/tag-rules.js.
 * @param {Array<object>} rules
 * @returns {{compiled: Array<{rule: object, test: (title: string) => boolean}>, invalidRuleIds: any[]}}
 */
function compileRules(rules) {
  return tagRules.compileRules(rules);
}

/**
 * Apply tag rules additively to a title.
 * @param {string} title
 * @param {Array<object>} rules
 * @returns {{tagIds: any[], invalidRuleIds: any[]}}
 */
function applyRules(title, rules) {
  return tagRules.applyRules(title, rules);
}

// ---------------------------------------------------------------------------
// row building
// ---------------------------------------------------------------------------

/** @param {unknown} value @returns {{debit: string[], credit: string[]}} */
function normalizeSignValues(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    debit: Array.isArray(source.debit) ? source.debit.map((v) => String(v).toLowerCase()) : DEFAULT_SIGN_VALUES.debit.map((v) => v.toLowerCase()),
    credit: Array.isArray(source.credit)
      ? source.credit.map((v) => String(v).toLowerCase())
      : DEFAULT_SIGN_VALUES.credit.map((v) => v.toLowerCase()),
  };
}

/**
 * The mapping domain: the maximum record width across the whole file (never the
 * header row's own length).
 * @param {string[][]} records
 * @returns {number}
 */
function computeColumnCount(records) {
  let max = 0;
  for (const record of records) {
    if (record.length > max) max = record.length;
  }
  return max;
}

/**
 * Compute the effective column count for a file given the chosen delimiter.
 * Always the maximum record width, independent of the header row.
 * @param {string} text
 * @param {{delimiter?: string}} [options]
 * @returns {number}
 */
function resolveColumnCount(text, options = {}) {
  const delimiter = options.delimiter || detectDelimiter(text).delimiter;
  const { records } = parse(text, { delimiter });
  return computeColumnCount(records);
}

/**
 * Parse and validate every data record of a file.
 * @param {string} text
 * @param {object} options - resolved options (see §Shared options)
 * @param {{existingFingerprints?: Set<string>, rules?: Array<object>, tagNames?: Map<number,string>, existingTagNames?: Iterable<string>}} [context]
 * @returns {{ rows: object[], summary: object, warnings: object[], columnCount: number, dateFormat: string, delimiter: string, ignoredBeforeHeader: number }}
 */
async function buildRows(text, options, context = {}) {
  const { existingFingerprints = new Set(), rules = [], tagNames = new Map(), existingTagNames = null } = context;

  const delimiter = options.delimiter || detectDelimiter(text).delimiter;
  const { records, warnings: parseWarnings } = parse(text, { delimiter });

  const rawHeaderRow = options.headerRow ?? null;
  const headerRow =
    Number.isInteger(rawHeaderRow) && rawHeaderRow > 0 ? rawHeaderRow : null;
  const ignoredBeforeHeader = headerRow
    ? Math.min(headerRow - 1, records.length)
    : 0;
  const columnCount = computeColumnCount(records);
  const modalColumnCount = modalValue(records.map((r) => r.length));
  const mapping = options.mapping || {};
  const commentColumn =
    Number.isInteger(mapping.comment) && mapping.comment >= 0 && mapping.comment < columnCount
      ? mapping.comment
      : null;
  const tagsColumn =
    Number.isInteger(mapping.tags) && mapping.tags >= 0 && mapping.tags < columnCount
      ? mapping.tags
      : null;
  const existingNames = new Set();
  if (existingTagNames) {
    for (const name of existingTagNames) existingNames.add(String(name == null ? '' : name).trim().toLowerCase());
  }
  for (const name of tagNames.values()) existingNames.add(String(name == null ? '' : name).trim().toLowerCase());
  const dateFormatOpt = options.dateFormat || 'auto';
  const decimalFormat = options.decimalFormat || 'auto';
  const amountSign = options.amountSign || 'as-is';
  const signValues = normalizeSignValues(options.signValues);
  const applyTagRules = options.applyTagRules !== false;
  const currency = format.isSupportedCurrency(options.currency) ? options.currency : DEFAULT_CURRENCY;
  const currencyDecimals = format.getCurrency(currency).decimals;

  const dataRecords = [];
  for (let i = 0; i < records.length; i++) {
    const record = i + 1;
    if (headerRow !== null && record <= headerRow) continue;
    dataRecords.push({ record, cells: records[i] });
  }

  // resolve `auto` date format once, over post-header data records only
  let resolvedDateFormat = dateFormatOpt;
  let ambiguousDateFormat = false;
  if (dateFormatOpt === 'auto') {
    const dateCells = dataRecords.map((d) => d.cells[mapping.date]);
    const det = detectDateFormat(dateCells);
    resolvedDateFormat = det.format;
    ambiguousDateFormat = det.ambiguous;
  }

  const { compiled, invalidRuleIds } = applyTagRules ? compileRules(rules) : { compiled: [], invalidRuleIds: [] };

  let excelCount = 0;
  let ambiguousNumberCount = 0;
  let unknownSignCount = 0;
  const raggedCount = dataRecords.filter((d) => d.cells.length !== modalColumnCount).length;

  /** @type {Set<string>} */
  const seenFingerprints = new Set();
  /** @type {object[]} */
  const rows = [];

  for (const { record, cells: sourceCells } of dataRecords) {
    const { cells } = padRecord(sourceCells, columnCount);
    const ragged = sourceCells.length !== modalColumnCount;

    /** @type {Array<{field: string, code: string, message: string}>} */
    const errors = [];
    /** @type {Array<{code: string, message: string}>} */
    const rowWarnings = [];
    if (ragged) {
      rowWarnings.push({
        code: 'RAGGED_ROW',
        message: `record has ${sourceCells.length} cells, expected ${modalColumnCount}`,
      });
    }

    const rawDate = cells[mapping.date];
    const rawTitle = cells[mapping.title];
    const rawAmount = cells[mapping.amount];

    const dateRes = parseDate(rawDate, resolvedDateFormat);
    if (dateRes.error) errors.push(dateRes.error);
    else if (dateRes.excelSerial) excelCount++;

    const title = String(rawTitle ?? '').trim();
    if (title === '') {
      errors.push({ field: 'title', code: 'MISSING_TITLE', message: 'title cell is empty' });
    } else if (title.length > MAX_TITLE_LENGTH) {
      errors.push({
        field: 'title',
        code: 'TITLE_TOO_LONG',
        message: `title is ${title.length} characters long (max ${MAX_TITLE_LENGTH})`,
      });
    }

    let amountMinor = null;
    const amountRes = parseAmount(rawAmount, decimalFormat, currencyDecimals);
    if (amountRes.error) {
      errors.push(amountRes.error);
    } else {
      if (amountRes.ambiguous) ambiguousNumberCount++;
      amountMinor = amountRes.amountMinor;

      const signColumn = mapping.sign;
      if (signColumn !== null && signColumn !== undefined && cells[signColumn] !== undefined) {
        const signCell = String(cells[signColumn]).trim().toLowerCase();
        if (signCell !== '') {
          if (signValues.debit.includes(signCell)) {
            amountMinor = -Math.abs(amountMinor);
          } else if (signValues.credit.includes(signCell)) {
            amountMinor = Math.abs(amountMinor);
          } else {
            unknownSignCount++;
            rowWarnings.push({
              code: 'UNKNOWN_SIGN_VALUE',
              message: `unrecognised sign value ${truncate(cells[signColumn])}; falling back to amountSign`,
            });
            if (amountSign === 'invert') amountMinor = -amountMinor;
          }
        } else if (amountSign === 'invert') {
          amountMinor = -amountMinor;
        }
      } else if (amountSign === 'invert') {
        amountMinor = -amountMinor;
      }
    }

    let comment = '';
    let importedTagNames = [];
    if (commentColumn !== null) {
      comment = normalizeComment(cells[commentColumn]);
      if (comment.length > MAX_COMMENT_LENGTH) {
        errors.push({
          field: 'comment',
          code: 'COMMENT_TOO_LONG',
          message: `comment is more than ${MAX_COMMENT_LENGTH} characters long`,
        });
      }
    }
    if (tagsColumn !== null) {
      const parsedTags = parseTagsCell(cells[tagsColumn]);
      if (parsedTags.error) errors.push(parsedTags.error);
      else importedTagNames = parsedTags.names;
    }

    let status = 'error';
    let rowFingerprint = null;
    let tagIds = [];
    let tags = [];

    if (errors.length === 0) {
      rowFingerprint = await fingerprint({
        occurredOn: dateRes.iso,
        title,
        amountMinor,
        currency,
      });
      if (existingFingerprints.has(rowFingerprint) || seenFingerprints.has(rowFingerprint)) {
        status = 'duplicate';
      } else {
        status = 'ok';
        seenFingerprints.add(rowFingerprint);
      }

      if (applyTagRules) {
        /** @type {Set<number>} */
        const ids = new Set();
        for (const { rule, test } of compiled) {
          if (test(title)) ids.add(tagRules.ruleTagId(rule));
        }
        tagIds = [...ids];
        tags = tagIds.map((id) => tagNames.get(id)).filter((name) => name !== undefined);
      }
      const seenPreview = new Set(tags.map((name) => String(name).trim().toLowerCase()));
      for (const name of importedTagNames) {
        const key = name.trim().toLowerCase();
        if (seenPreview.has(key)) continue;
        seenPreview.add(key);
        tags.push(name);
      }
    }

    /** @type {Record<string, unknown>} */
    const row = { record, status, raw: cells, tags, errors, comment, importedTagNames };
    if (!dateRes.error) row.occurredOn = dateRes.iso;
    if (title !== '') row.title = title;
    if (amountMinor !== null) {
      row.amountMinor = amountMinor;
      row.currency = currency;
    }
    if (rowFingerprint) row.fingerprint = rowFingerprint;
    if (tagIds.length) row.tagIds = tagIds;
    if (rowWarnings.length) row.warnings = rowWarnings;
    rows.push(row);
  }

  const summary = {
    totalRecords: dataRecords.length,
    valid: rows.filter((r) => r.status === 'ok').length,
    duplicates: rows.filter((r) => r.status === 'duplicate').length,
    errors: rows.filter((r) => r.status === 'error').length,
  };

  /** @type {Array<{code: string, message: string, count: number|null}>} */
  const warnings = [];
  for (const w of parseWarnings) warnings.push(w);
  if (ambiguousDateFormat) {
    warnings.push({
      code: 'AMBIGUOUS_DATE_FORMAT',
      message: 'All day values are ≤ 12; assumed DD.MM.YYYY. Change the date format if wrong.',
      count: null,
    });
  }
  if (ambiguousNumberCount > 0) {
    warnings.push({
      code: 'AMBIGUOUS_NUMBER_FORMAT',
      message: `${ambiguousNumberCount} amounts had an ambiguous decimal separator`,
      count: ambiguousNumberCount,
    });
  }
  if (excelCount > 0) {
    warnings.push({
      code: 'EXCEL_SERIAL_DATES',
      message: `${excelCount} dates were interpreted as Excel serial numbers`,
      count: excelCount,
    });
  }
  if (unknownSignCount > 0) {
    warnings.push({
      code: 'UNKNOWN_SIGN_VALUE',
      message: `${unknownSignCount} sign cells were not recognised`,
      count: unknownSignCount,
    });
  }
  if (invalidRuleIds.length > 0) {
    warnings.push({
      code: 'INVALID_RULE',
      message: `Skipped ${invalidRuleIds.length} tag rule(s) with an invalid regex`,
      count: invalidRuleIds.length,
    });
  }
  if (raggedCount > 0) {
    warnings.push({
      code: 'RAGGED_ROWS',
      message:
        raggedCount === 1
          ? '1 record has a different column count than the header'
          : `${raggedCount} records have a different column count than the header`,
      count: raggedCount,
    });
  }
  const importDuplicates = options.duplicates === 'import';
  const newTagNames = new Set();
  for (const row of rows) {
    if (row.status !== 'ok' && !(importDuplicates && row.status === 'duplicate')) continue;
    for (const name of row.importedTagNames || []) {
      const key = name.trim().toLowerCase();
      if (key !== '' && !existingNames.has(key)) newTagNames.add(key);
    }
  }
  if (newTagNames.size > 0) {
    warnings.push({
      code: 'NEW_TAGS',
      message: `${newTagNames.size} new tag(s) will be created on import`,
      count: newTagNames.size,
    });
  }

  return {
    rows,
    summary,
    warnings,
    columnCount,
    dateFormat: resolvedDateFormat,
    delimiter,
    ignoredBeforeHeader,
  };
}

  return {
    MAX_UPLOAD_BYTES,
    MAX_RECORDS,
    MAX_TITLE_LENGTH,
    PREVIEW_PAGE_SIZE,
    PREVIEW_PAGE_SIZE_MAX,
    CURRENCY,
    DEFAULT_CURRENCY,
    TAG_SEPARATOR,
    MAX_COMMENT_LENGTH,
    MAX_TAG_NAME_LENGTH,
    DATE_FORMATS,
    DEFAULT_SIGN_VALUES,
    parseDate,
    detectDateFormat,
    toMinorUnits,
    detectDecimalFormat,
    parseAmount,
    suggestMapping,
    detectStructure,
    normalizeComment,
    escapeTagName,
    parseTagsCell,
    normalizeTitle,
    fingerprint,
    compileRules,
    applyRules,
    resolveColumnCount,
    buildRows,
  };
});
