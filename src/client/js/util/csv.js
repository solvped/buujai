/**
 * Pure client-side CSV tokeniser and delimiter detection (port of 001).
 */
define(function () {
  'use strict';

  var DELIMITER_CANDIDATES = [',', ';', '\t', '|'];

  function apiError(code, message) {
    var err = new Error(message);
    err.code = code;
    err.status = 422;
    return err;
  }

  /**
   * Tokenise CSV text with a character state machine.
   * @param {string} text
   * @param {{delimiter?: string}} [opts]
   * @returns {{records: string[][], warnings: Array<{code: string, message: string, count: number}>}}
   */
  function parse(text, opts) {
    var options = opts || {};
    var delimiter = options.delimiter || ',';
    var src = typeof text === 'string' ? text : '';
    if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);

    var raw = [];
    var field = '';
    var record = [];
    var state = 0;
    var unterminatedQuote = false;
    var i = 0;
    var n = src.length;

    while (i < n) {
      var c = src[i];

      if (state === 2) {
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

    var records = raw
      .map(function (cells) {
        return cells.map(function (cell) {
          return cell.trim();
        });
      })
      .filter(function (cells) {
        return !(cells.length === 0 || cells.every(function (cell) { return cell === ''; }));
      });

    var warnings = [];
    if (unterminatedQuote) {
      warnings.push({
        code: 'UNTERMINATED_QUOTE',
        message: 'An unterminated quoted field was found; it was consumed to end of file',
        count: 1,
      });
    }

    return { records: records, warnings: warnings };
  }

  /**
   * @param {string[]} record
   * @param {number} columnCount
   * @returns {{cells: string[], ragged: boolean}}
   */
  function padRecord(record, columnCount) {
    var cells = record.slice(0, columnCount);
    while (cells.length < columnCount) cells.push('');
    return { cells: cells, ragged: record.length !== columnCount };
  }

  /**
   * Sniff the delimiter of a CSV text.
   * @param {string} text
   * @returns {{delimiter: string, confidence: number, columnCount: number}}
   */
  function detectDelimiter(text) {
    var best = null;

    for (var ci = 0; ci < DELIMITER_CANDIDATES.length; ci++) {
      var delimiter = DELIMITER_CANDIDATES[ci];
      var parsed = parse(text, { delimiter: delimiter });
      var sample = parsed.records.slice(0, 20);
      if (sample.length === 0) continue;

      var freq = {};
      sample.forEach(function (record) {
        freq[record.length] = (freq[record.length] || 0) + 1;
      });

      var modalValue = 1;
      var modalFrequency = 0;
      Object.keys(freq).forEach(function (key) {
        var value = Number(key);
        var count = freq[key];
        if (count > modalFrequency || (count === modalFrequency && value > modalValue)) {
          modalValue = value;
          modalFrequency = count;
        }
      });
      if (modalValue <= 1) continue;

      var considered = sample.length;
      var variancePenalty = (considered - modalFrequency) / considered;
      var score = (modalFrequency / considered) * (1 - variancePenalty);

      if (best === null || score > best.score) {
        best = { delimiter: delimiter, score: score, columnCount: modalValue };
      }
    }

    if (!best) {
      throw apiError('UNDETECTABLE_DELIMITER', 'No candidate delimiter produced more than one column');
    }

    return {
      delimiter: best.delimiter,
      confidence: Math.round(best.score * 100) / 100,
      columnCount: best.columnCount,
    };
  }

  return {
    DELIMITER_CANDIDATES: DELIMITER_CANDIDATES,
    parse: parse,
    padRecord: padRecord,
    detectDelimiter: detectDelimiter,
  };
});
