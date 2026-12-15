import { ApiError } from '../lib/errors.js';

/** Candidate delimiters, in detection priority order. */
export const DELIMITER_CANDIDATES = [',', ';', '\t', '|'];

/**
 * Tokenise CSV text with a character state machine.
 *
 * Never uses `String.split('\n')`: quoted fields may contain newlines.
 * - `\r\n`, `\n` and `\r` all terminate a record (CRLF counts once).
 * - a leading `U+FEFF` BOM is stripped once.
 * - every cell is `trim()`-ed.
 * - blank records (zero fields, or every field empty after trimming) are
 *   dropped and consume no record number.
 *
 * @param {string} text
 * @param {{ delimiter?: string }} [opts]
 * @returns {{ records: string[][], warnings: Array<{code: string, message: string, count: number}> }}
 */
export function parse(text, opts = {}) {
  const delimiter = opts.delimiter || ',';
  let src = typeof text === 'string' ? text : '';
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);

  const raw = [];
  let field = '';
  let record = [];
  let state = 0; // 0 = field start, 1 = in field, 2 = in quoted field
  let unterminatedQuote = false;
  let i = 0;
  const n = src.length;

  while (i < n) {
    const c = src[i];

    if (state === 2) {
      // inside a quoted field
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        state = 1;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }

    if (c === '"' && state === 0) {
      state = 2;
      i++;
      continue;
    }

    if (c === delimiter) {
      record.push(field);
      field = '';
      state = 0;
      i++;
      continue;
    }

    if (c === '\r' || c === '\n') {
      record.push(field);
      field = '';
      raw.push(record);
      record = [];
      state = 0;
      i++;
      if (c === '\r' && src[i] === '\n') i++;
      continue;
    }

    field += c;
    state = 1;
    i++;
  }

  if (state === 2) unterminatedQuote = true;
  if (field !== '' || record.length > 0) {
    record.push(field);
    raw.push(record);
  }

  const records = raw
    .map((cells) => cells.map((cell) => cell.trim()))
    .filter((cells) => !(cells.length === 0 || cells.every((cell) => cell === '')));

  /** @type {Array<{code: string, message: string, count: number}>} */
  const warnings = [];
  if (unterminatedQuote) {
    warnings.push({
      code: 'UNTERMINATED_QUOTE',
      message: 'An unterminated quoted field was found; it was consumed to end of file',
      count: 1,
    });
  }

  return { records, warnings };
}

/**
 * Pad or truncate a record to `columnCount` cells.
 * @param {string[]} record
 * @param {number} columnCount
 * @returns {{ cells: string[], ragged: boolean }}
 */
export function padRecord(record, columnCount) {
  const cells = record.slice(0, columnCount);
  while (cells.length < columnCount) cells.push('');
  return { cells, ragged: record.length !== columnCount };
}

/**
 * Sniff the delimiter of a CSV text.
 *
 * Candidates are tried in priority order. For each candidate the first 20
 * non-blank records are considered; `columnCount = occurrences + 1` per record
 * and `modalCount` is the number of records whose `columnCount` equals the most
 * frequently occurring one. The candidate is scored by
 * `modalCount / recordsConsidered × (1 - variancePenalty)` — the **modal
 * frequency ratio** — where `variancePenalty` is the fraction of records whose
 * column count is not the modal one, so a file where every record has the same
 * column count scores `1.0`. The highest-scoring candidate whose modal
 * `columnCount > 1` wins; ties are broken by candidate priority.
 *
 * @param {string} text
 * @returns {{ delimiter: string, confidence: number, columnCount: number }}
 * @throws {ApiError} `UNDETECTABLE_DELIMITER` when no candidate yields > 1 column
 */
export function detectDelimiter(text) {
  /** @type {{delimiter: string, score: number, columnCount: number}|null} */
  let best = null;

  for (const delimiter of DELIMITER_CANDIDATES) {
    const { records } = parse(text, { delimiter });
    const sample = records.slice(0, 20);
    if (sample.length === 0) continue;

    /** @type {Map<number, number>} */
    const freq = new Map();
    for (const record of sample) freq.set(record.length, (freq.get(record.length) || 0) + 1);

    let modalValue = 1;
    let modalFrequency = 0;
    for (const [value, count] of freq) {
      if (count > modalFrequency || (count === modalFrequency && value > modalValue)) {
        modalValue = value;
        modalFrequency = count;
      }
    }
    if (modalValue <= 1) continue;

    const considered = sample.length;
    const variancePenalty = (considered - modalFrequency) / considered;
    const score = (modalFrequency / considered) * (1 - variancePenalty);

    if (best === null || score > best.score) {
      best = { delimiter, score, columnCount: modalValue };
    }
  }

  if (!best) {
    throw new ApiError('UNDETECTABLE_DELIMITER', 'No candidate delimiter produced more than one column', 422);
  }

  return {
    delimiter: best.delimiter,
    confidence: Math.round(best.score * 100) / 100,
    columnCount: best.columnCount,
  };
}
