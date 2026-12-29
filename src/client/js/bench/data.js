/**
 * Deterministic synthetic dataset generator for the 013 benchmarks.
 *
 * Pure AMD module: no crypto, no api, no DOM, no `Math.random()`. Payloads are
 * shaped exactly like decrypted v2 records (`{ v: 2, kind, ...fields }`) so the
 * bench can encrypt them with the real record codec and validate them with the
 * real `util/records` module.
 */
define(['./profiles'], function (profiles) {
  'use strict';

  var RECORD_VERSION = 2;
  var KINDS = ['tag', 'tag_rule', 'transaction', 'redaction_rule', 'import_batch'];
  var END_YEAR = 2026;
  var TIMESTAMP_CUTOFF = '2026-12-01T00:00:00.000Z';

  var TAG_COLORS = [
    '#198754', '#0d6efd', '#dc3545', '#fd7e14', '#6f42c1',
    '#20c997', '#ffc107', '#0dcaf0', '#d63384', '#6c757d',
  ];

  var PREFIXES = [
    'NORTH', 'CENTRAL', 'RIVER', 'GREEN', 'GOLDEN', 'ROYAL', 'HARBOUR', 'PARK',
    'LAKE', 'HILL', 'SUNSET', 'METRO', 'URBAN', 'COASTAL', 'GRAND', 'PRIME',
    'CROWN', 'STAR', 'BLUE', 'RED',
  ];
  var NOUNS = [
    'MARKET', 'CAFE', 'PHARMACY', 'BAKERY', 'RESTAURANT',
    'BOOKS', 'CINEMA', 'DENTAL', 'ELECTRO', 'FITNESS',
  ];
  var MERCHANTS = [];
  for (var pi = 0; pi < PREFIXES.length; pi++) {
    for (var ni = 0; ni < NOUNS.length; ni++) {
      MERCHANTS.push(PREFIXES[pi] + ' ' + NOUNS[ni]);
    }
  }

  var PEOPLE = [
    'A. Muller', 'J. Smith', 'M. Rossi', 'L. Dubois', 'K. Novak',
    'S. Jensen', 'P. Garcia', 'T. Sato', 'E. Brown', 'R. Khan',
  ];
  var CITIES = ['Berlin', 'Paris', 'London', 'Madrid', 'Rome', 'Vienna', 'Oslo', 'Dublin', 'Lisbon', 'Prague'];
  var COUNTRIES = ['DE', 'FR', 'GB', 'ES', 'IT', 'AT', 'NO', 'IE', 'PT', 'CZ'];

  var CONTAINS_PATTERNS = [
    'market', 'coffee', 'pharmacy', 'bakery', 'restaurant', 'SEPA', 'REF', 'card',
    'fuel', 'rail', 'hotel', 'cinema', 'book', 'garden', 'pet', 'wine', 'gym',
    'dental', 'optic', 'travel',
  ];
  var REGEX_PATTERNS = [
    '^SEPA transfer',
    '\\*[0-9]{4,}',
    '(market|grocer)',
    'card\\s+\\*{2,}',
    '^POS PURCHASE',
    'REF\\s+[0-9]+',
    '(coffee|bakery|cafe)',
    '\\b[0-9]{6}\\b',
  ];
  var STARTS_WITH_PATTERNS = ['SEPA', 'MERCHANT', 'POS', 'CARD', 'ONLINE', 'DIRECT', 'ATM'];
  var ENDS_WITH_PATTERNS = ['GmbH', 'Ltd', 'REF', 'LTD', 'B.V.'];
  var EQUALS_PATTERNS = ['MONTHLY FEE', 'ACCOUNT FEE', 'INTEREST', 'ATM WITHDRAWAL'];

  var REDACTION_WORDS = ['market', 'coffee', 'pharmacy', 'SEPA', 'REF', 'card'];
  var REDACTION_CONTAINS = ['Market', 'Coffee', 'SEPA', 'REF', 'Card'];
  var REDACTION_STARTS = ['SEPA', 'POS', 'MERCHANT', 'CARD'];
  var REDACTION_ENDS = ['GmbH', 'Ltd', 'REF'];
  var REDACTION_EQUALS = ['MONTHLY FEE', 'ACCOUNT FEE', 'INTEREST'];
  var REDACTION_REGEX = [
    '\\b[0-9]{4}[- ]?[0-9]{4}[- ]?[0-9]{4}[- ]?[0-9]{4}\\b',
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}',
    '\\b[0-9]{6,}\\b',
  ];

  /** @param {number} seed @returns {number} 32-bit unsigned */
  function toUint32(seed) {
    return Number(seed) >>> 0;
  }

  /**
   * 32-bit mulberry32 PRNG.
   * @param {number} seed
   * @returns {(() => number) & {int: (lo: number, hi: number) => number}}
   */
  function createPrng(seed) {
    var state = toUint32(seed);
    function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    /** @param {number} lo @param {number} hi inclusive */
    next.int = function (lo, hi) {
      return lo + Math.floor(next() * (hi - lo + 1));
    };
    return next;
  }

  /** @param {number} n @param {number} width @returns {string} */
  function pad(n, width) {
    return String(n).padStart(width, '0');
  }

  /** @param {number} n @returns {string} */
  function pad2(n) {
    return pad(n, 2);
  }

  /** @param {number} n @returns {string} */
  function pad4(n) {
    return pad(n, 4);
  }

  /** @param {number} year @param {number} month @returns {number} */
  function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  /**
   * Pick a date in the profile's year range with a slightly heavier
   * December/January weighting.
   * @param {() => number} prng
   * @param {number} years
   * @returns {string} ISO `YYYY-MM-DD`
   */
  function pickDate(prng, years) {
    var startYear = END_YEAR - years + 1;
    var year = prng.int(startYear, END_YEAR);
    var month;
    var r = prng();
    if (r < 0.12) month = 12;
    else if (r < 0.24) month = 1;
    else month = 2 + Math.floor(((r - 0.24) / 0.76) * 10);
    if (month < 1) month = 1;
    if (month > 12) month = 12;
    var day = prng.int(1, daysInMonth(year, month));
    return year + '-' + pad2(month) + '-' + pad2(day);
  }

  /**
   * Build an ISO-8601 UTC timestamp derived from a record date. Always before
   * 2026-12-01T00:00:00.000Z.
   * @param {() => number} prng
   * @param {string} occurredOn ISO `YYYY-MM-DD`
   * @returns {string}
   */
  function timestampFor(prng, occurredOn) {
    var datePart = occurredOn;
    if (datePart >= '2026-12-01') {
      var day = ((Number(datePart.slice(8, 10)) - 1) % 30) + 1;
      datePart = '2026-11-' + pad2(day);
    }
    var hour = prng.int(0, 23);
    var minute = prng.int(0, 59);
    var second = prng.int(0, 59);
    return datePart + 'T' + pad2(hour) + ':' + pad2(minute) + ':' + pad2(second) + '.000Z';
  }

  /**
   * Draw a fresh 32-hex record id, retrying on (astronomically unlikely)
   * collision.
   * @param {() => number} prng
   * @param {Set<string>} used
   * @returns {string}
   */
  function makeId(prng, used) {
    for (;;) {
      var hex = '';
      for (var i = 0; i < 16; i++) {
        var byte = prng.int(0, 255);
        hex += (byte < 16 ? '0' : '') + byte.toString(16);
      }
      if (!used.has(hex)) {
        used.add(hex);
        return hex;
      }
    }
  }

  /** @param {() => number} prng @returns {string} */
  function fingerprint(prng) {
    var out = '';
    for (var i = 0; i < 32; i++) {
      var byte = prng.int(0, 255);
      out += (byte < 16 ? '0' : '') + byte.toString(16);
    }
    return out;
  }

  /** @param {() => number} prng @param {string[]} list @returns {string} */
  function pick(prng, list) {
    return list[prng.int(0, list.length - 1)];
  }

  /**
   * @param {() => number} prng
   * @param {string[]} recentTitles
   * @returns {string}
   */
  function makeTitle(prng, recentTitles) {
    if (recentTitles.length > 0 && prng() < 0.03) {
      return recentTitles[prng.int(0, recentTitles.length - 1)];
    }
    var merchant = pick(prng, MERCHANTS);
    var r = prng();
    var title;
    if (r < 0.6) {
      title = merchant + ' *' + prng.int(100000, 999999);
    } else if (r < 0.85) {
      title = 'SEPA transfer ' + pick(prng, PEOPLE) + ' ' + prng.int(1000000, 9999999);
    } else {
      title =
        'POS PURCHASE ' +
        merchant +
        ' CARD ****' +
        prng.int(1000, 9999) +
        ' ' +
        pick(prng, CITIES) +
        ' ' +
        pick(prng, COUNTRIES) +
        ' REF ' +
        prng.int(100000, 999999);
    }
    title = title.normalize('NFC').trim();
    if (title.length > 120) title = title.slice(0, 120).trim();
    return title;
  }

  /**
   * @param {() => number} prng
   * @returns {number}
   */
  function makeAmount(prng) {
    var r = prng();
    if (r < 0.85) return -prng.int(500, 25000);
    if (r < 0.95) return -prng.int(1, 500);
    return prng.int(10000, 300000);
  }

  /** @param {() => number} prng @returns {string} */
  function makeCurrency(prng) {
    var r = prng();
    if (r < 0.92) return 'EUR';
    if (r < 0.97) return 'USD';
    return 'GBP';
  }

  /** @param {() => number} prng @returns {string} */
  function makeMatch(prng) {
    var r = prng();
    if (r < 0.5) return 'contains';
    if (r < 0.75) return 'regex';
    if (r < 0.85) return 'starts_with';
    if (r < 0.93) return 'ends_with';
    return 'equals';
  }

  /** @param {() => number} prng @param {string} match @returns {string} */
  function makeTagPattern(prng, match) {
    switch (match) {
      case 'regex':
        return pick(prng, REGEX_PATTERNS);
      case 'starts_with':
        return pick(prng, STARTS_WITH_PATTERNS);
      case 'ends_with':
        return pick(prng, ENDS_WITH_PATTERNS);
      case 'equals':
        return pick(prng, EQUALS_PATTERNS);
      default:
        return pick(prng, CONTAINS_PATTERNS);
    }
  }

  /** @param {() => number} prng @returns {string} */
  function makeRedactionMatch(prng) {
    var modes = ['word', 'contains', 'starts_with', 'ends_with', 'equals', 'regex'];
    return pick(prng, modes);
  }

  /** @param {() => number} prng @param {string} match @returns {string} */
  function makeRedactionPattern(prng, match) {
    switch (match) {
      case 'word':
        return pick(prng, REDACTION_WORDS);
      case 'contains':
        return pick(prng, REDACTION_CONTAINS);
      case 'starts_with':
        return pick(prng, REDACTION_STARTS);
      case 'ends_with':
        return pick(prng, REDACTION_ENDS);
      case 'equals':
        return pick(prng, REDACTION_EQUALS);
      default:
        return pick(prng, REDACTION_REGEX);
    }
  }

  /**
   * @param {string} kind
   * @param {string} id
   * @param {object} fields
   * @returns {{id: string, kind: string, payload: object}}
   */
  function entry(kind, id, fields) {
    return {
      id: id,
      kind: kind,
      payload: Object.assign({ v: RECORD_VERSION, kind: kind }, fields),
    };
  }

  /**
   * @param {{id: string, kind: string, payload: object}} record
   * @returns {object} `{ id, ...fields }` without `v`/`kind`
   */
  function flatten(record) {
    var flat = { id: record.id };
    Object.keys(record.payload).forEach(function (key) {
      if (key === 'v' || key === 'kind') return;
      flat[key] = record.payload[key];
    });
    return flat;
  }

  /**
   * Normalise a profile argument into counts.
   * @param {string|object} profileInput
   * @returns {{name: string|null, transactions: number, tags: number, tagRules: number, redactionRules: number, importBatches: number, years: number}}
   */
  function normalizeProfile(profileInput) {
    if (typeof profileInput === 'string') {
      var named = profiles.getProfile(profileInput);
      named.name = profileInput;
      return named;
    }
    if (!profileInput || typeof profileInput !== 'object' || Array.isArray(profileInput)) {
      throw new Error('buildDataset(profile): profile must be a profile name or a counts object');
    }
    var fields = ['transactions', 'tags', 'tagRules', 'redactionRules', 'importBatches', 'years'];
    var out = { name: profileInput.name || null };
    fields.forEach(function (field) {
      var value = Number(profileInput[field]);
      if (!Number.isInteger(value) || value < 0) {
        throw new Error('buildDataset(profile): ' + field + ' must be a non-negative integer');
      }
      out[field] = value;
    });
    if (out.transactions < 1) throw new Error('buildDataset(profile): transactions must be at least 1');
    return out;
  }

  /**
   * Build a deterministic synthetic dataset.
   * @param {string|object} profileInput profile name or counts object
   * @param {{seed?: number}} [options]
   * @returns {{profile: string|null, seed: number, counts: object, records: Record<string, object[]>, flat: Record<string, object[]>}}
   */
  function buildDataset(profileInput, options) {
    var opts = options || {};
    var seed = opts.seed === undefined ? profiles.DEFAULT_SEED : Number(opts.seed);
    if (!Number.isInteger(seed)) throw new Error('buildDataset(seed): seed must be an integer');
    var profile = normalizeProfile(profileInput);
    var prng = createPrng(seed);
    var usedIds = new Set();

    var records = {
      tag: [],
      tag_rule: [],
      transaction: [],
      redaction_rule: [],
      import_batch: [],
    };

    // Tags
    for (var ti = 0; ti < profile.tags; ti++) {
      var tagId = makeId(prng, usedIds);
      var tagDate = pickDate(prng, profile.years);
      records.tag.push(
        entry('tag', tagId, {
          name: 'Tag ' + pad4(ti + 1),
          color: TAG_COLORS[ti % TAG_COLORS.length],
          createdAt: timestampFor(prng, tagDate),
        })
      );
    }

    // Import batches
    for (var bi = 0; bi < profile.importBatches; bi++) {
      var batchId = makeId(prng, usedIds);
      var batchDate = pickDate(prng, profile.years);
      var rowCount = prng.int(20, 2000);
      var duplicateCount = prng.int(0, Math.min(50, rowCount));
      var errorCount = prng.int(0, Math.min(20, rowCount - duplicateCount));
      var importedCount = rowCount - duplicateCount - errorCount;
      records.import_batch.push(
        entry('import_batch', batchId, {
          filename: 'export-' + batchDate.slice(0, 7) + '.csv',
          byteSize: prng.int(200, 200000),
          encoding: 'utf-8',
          status: 'committed',
          rowCount: rowCount,
          importedCount: importedCount,
          duplicateCount: duplicateCount,
          errorCount: errorCount,
          options: {},
          warnings: [],
          createdAt: timestampFor(prng, batchDate),
          committedAt: timestampFor(prng, batchDate),
        })
      );
    }

    // Transactions
    var hasIncome = false;
    var recentTitles = [];
    var tagIds = records.tag.map(function (record) {
      return record.id;
    });
    var batchIds = records.import_batch.map(function (record) {
      return record.id;
    });
    for (var xi = 0; xi < profile.transactions; xi++) {
      var txId = makeId(prng, usedIds);
      var occurredOn = pickDate(prng, profile.years);
      var title = makeTitle(prng, recentTitles);
      recentTitles.push(title);
      if (recentTitles.length > 50) recentTitles.shift();
      var amountMinor = makeAmount(prng);
      if (amountMinor > 0) hasIncome = true;
      var source = prng() < 0.9 ? 'csv' : 'manual';
      var assignments = [];
      var tagCount = (function (r) {
        if (r < 0.4) return 0;
        if (r < 0.75) return 1;
        if (r < 0.95) return 2;
        return 3;
      })(prng());
      if (tagIds.length > 0) {
        var chosen = {};
        while (assignments.length < Math.min(tagCount, tagIds.length)) {
          var idx = prng.int(0, tagIds.length - 1);
          if (chosen[idx]) continue;
          chosen[idx] = true;
          assignments.push({
            tagId: tagIds[idx],
            source: prng() < 0.7 ? 'rule' : 'manual',
            createdAt: timestampFor(prng, occurredOn),
          });
        }
      }
      records.transaction.push(
        entry('transaction', txId, {
          occurredOn: occurredOn,
          title: title,
          amountMinor: amountMinor,
          currency: makeCurrency(prng),
          comment: '',
          fingerprint: fingerprint(prng),
          source: source,
          importBatchId: source === 'csv' ? pick(prng, batchIds) : null,
          sourceRow: source === 'csv' ? prng.int(1, 10000) : null,
          tags: assignments,
          createdAt: timestampFor(prng, occurredOn),
        })
      );
    }

    // Guarantee at least one income row for the shape checks.
    if (!hasIncome && records.transaction.length > 0) {
      var last = records.transaction[records.transaction.length - 1];
      last.payload.amountMinor = prng.int(10000, 300000);
    }

    // Tag rules
    var tagRuleCount = profile.tagRules;
    for (var ri = 0; ri < tagRuleCount; ri++) {
      var ruleId = makeId(prng, usedIds);
      var ruleDate = pickDate(prng, profile.years);
      var match = makeMatch(prng);
      records.tag_rule.push(
        entry('tag_rule', ruleId, {
          tagId: tagIds.length ? tagIds[ri % tagIds.length] : null,
          match: match,
          pattern: makeTagPattern(prng, match),
          flags: match === 'regex' ? 'i' : null,
          caseSensitive: prng() < 0.2,
          // 013 §Fixed data shape: `(index + 1) * 100` up to 100 rules, and
          // evenly spaced strictly increasing in-range priorities for larger
          // profiles (heavy/extreme/scaling > 100).
          priority:
            tagRuleCount <= 100
              ? (ri + 1) * 100
              : Math.round(-10000 + ((ri + 1) * 20000) / (tagRuleCount + 1)),
          enabled: prng() < 0.9,
          createdAt: timestampFor(prng, ruleDate),
          updatedAt: timestampFor(prng, ruleDate),
        })
      );
    }

    // Redaction rules
    for (var di = 0; di < profile.redactionRules; di++) {
      var redactionId = makeId(prng, usedIds);
      var redactionDate = pickDate(prng, profile.years);
      var redactionMatch = makeRedactionMatch(prng);
      records.redaction_rule.push(
        entry('redaction_rule', redactionId, {
          match: redactionMatch,
          pattern: makeRedactionPattern(prng, redactionMatch),
          caseSensitive: prng() < 0.2,
          flags: redactionMatch === 'regex' ? 'i' : null,
          replacement: '[redacted]',
          position: di,
          createdAt: timestampFor(prng, redactionDate),
          updatedAt: timestampFor(prng, redactionDate),
        })
      );
    }

    var flat = {};
    KINDS.forEach(function (kind) {
      flat[kind] = records[kind].map(flatten);
    });

    return {
      profile: profile.name,
      seed: seed,
      counts: {
        transactions: profile.transactions,
        tags: profile.tags,
        tagRules: profile.tagRules,
        redactionRules: profile.redactionRules,
        importBatches: profile.importBatches,
        years: profile.years,
      },
      records: records,
      flat: flat,
    };
  }

  /**
   * Summarise counts and plaintext JSON byte totals per kind.
   * @param {object} dataset
   * @returns {{profile: string|null, seed: number, counts: object, recordCounts: Record<string, number>, plaintextBytes: Record<string, number>}}
   */
  function summaryOf(dataset) {
    var encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
    function bytes(value) {
      var text = JSON.stringify(value);
      return encoder ? encoder.encode(text).length : text.length;
    }
    var recordCounts = {};
    var plaintextBytes = {};
    var total = 0;
    KINDS.forEach(function (kind) {
      var list = (dataset.records && dataset.records[kind]) || [];
      recordCounts[kind] = list.length;
      var kindBytes = 0;
      list.forEach(function (record) {
        kindBytes += bytes(record.payload);
      });
      plaintextBytes[kind] = kindBytes;
      total += kindBytes;
    });
    plaintextBytes.total = total;
    return {
      profile: dataset.profile,
      seed: dataset.seed,
      counts: Object.assign({}, dataset.counts),
      recordCounts: recordCounts,
      plaintextBytes: plaintextBytes,
    };
  }

  return {
    RECORD_VERSION: RECORD_VERSION,
    KINDS: KINDS,
    END_YEAR: END_YEAR,
    TIMESTAMP_CUTOFF: TIMESTAMP_CUTOFF,
    MERCHANT_VOCABULARY: MERCHANTS.slice(),
    TAG_COLORS: TAG_COLORS.slice(),
    createPrng: createPrng,
    buildDataset: buildDataset,
    summaryOf: summaryOf,
  };
});
