/**
 * CSV title-column scrubber (009). Tokenises with the same rules as the server
 * CSV parser (`001`), applies `redactTitle` only to the mapped title cells, and
 * reserialises preserving all other cells.
 */
define(function () {
  'use strict';

  /**
   * Tokenise CSV text. Mirrors `src/server/services/csv.js#parse`: quoted
   * fields, `""` escapes, `\r\n`/`\n`/`\r`, leading BOM stripped, cells trimmed,
   * blank records skipped (and therefore not numbered).
   * @param {string} text
   * @param {string} delimiter
   * @returns {string[][]}
   */
  function tokenise(text, delimiter) {
    var src = typeof text === 'string' ? text : '';
    if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);

    var raw = [];
    var field = '';
    var record = [];
    var state = 0; // 0 = field start, 1 = in field, 2 = in quoted field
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
    if (field !== '' || record.length > 0) {
      record.push(field);
      raw.push(record);
    }

    return raw
      .map(function (cells) {
        return cells.map(function (cell) {
          return cell.trim();
        });
      })
      .filter(function (cells) {
        return !(cells.length === 0 || cells.every(function (cell) { return cell === ''; }));
      });
  }

  /**
   * @param {string} cell
   * @param {string} delimiter
   * @returns {string}
   */
  function serialiseCell(cell, delimiter) {
    var value = String(cell);
    if (value.indexOf(delimiter) !== -1 || value.indexOf('"') !== -1 || value.indexOf('\r') !== -1 || value.indexOf('\n') !== -1) {
      return '"' + value.replace(/"/g, '""') + '"';
    }
    return value;
  }

  /**
   * Scrub the mapped title column of a CSV text.
   * @param {string} content
   * @param {{delimiter?: string, headerRow?: number|null, titleIndex?: number|null, redactTitle: (cell: string) => string}} opts
   * @returns {string} scrubbed CSV, or the original content when nothing changed
   */
  function scrubTitleColumn(content, opts) {
    var options = opts || {};
    var original = typeof content === 'string' ? content : '';
    var delimiter = options.delimiter || ',';
    var headerRow = options.headerRow === undefined ? null : options.headerRow;
    var titleIndex = options.titleIndex;
    var redactTitle = typeof options.redactTitle === 'function' ? options.redactTitle : function (cell) { return cell; };
    var hasTitleColumn = titleIndex !== null && titleIndex !== undefined && titleIndex >= 0;

    var records = tokenise(original, delimiter);
    var changed = false;

    for (var r = 0; r < records.length; r++) {
      var recordNumber = r + 1;
      if (headerRow !== null && recordNumber === headerRow) continue;
      if (!hasTitleColumn || titleIndex >= records[r].length) continue;
      var next = redactTitle(records[r][titleIndex]);
      if (next !== records[r][titleIndex]) {
        records[r][titleIndex] = next;
        changed = true;
      }
    }

    if (!changed) return original;

    var lines = records.map(function (cells) {
      return cells.map(function (cell) {
        return serialiseCell(cell, delimiter);
      }).join(delimiter);
    });
    var trailingNewline = /[\r\n]$/.test(original);
    return lines.join('\n') + (trailingNewline ? '\n' : '');
  }

  return {
    tokenise: tokenise,
    serialiseCell: serialiseCell,
    scrubTitleColumn: scrubTitleColumn,
  };
});
