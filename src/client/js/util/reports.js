/**
 * Pure client-side report aggregation (ports 003/007 report math).
 * Accepts decrypted transaction/tag arrays and produces the exact API shapes.
 */
define(['./format'], function (format) {
  'use strict';

  var MIN_YEAR = 1900;
  var MAX_YEAR = 2200;
  var DEFAULT_CURRENCY = 'CAD';
  var CURRENCY = DEFAULT_CURRENCY;

  function resolveCurrency(opts) {
    if (opts && format.isSupportedCurrency(opts.currency)) return opts.currency;
    return DEFAULT_CURRENCY;
  }

  function reportError(code, message, status, details) {
    var err = new Error(message);
    err.code = code;
    if (status !== undefined) err.status = status;
    if (details) err.details = details;
    return err;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function parseYear(raw) {
    var year = Number(raw);
    if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
      throw reportError('INVALID_YEAR', 'year must be an integer in ' + MIN_YEAR + '-' + MAX_YEAR, 422);
    }
    return year;
  }

  function parseMonth(raw) {
    var month = Number(raw);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw reportError('INVALID_MONTH', 'month must be an integer in 1-12', 422);
    }
    return month;
  }

  function parsePagination(query) {
    var limit = 50;
    var offset = 0;
    if (query && typeof query.get === 'function') {
      var limitRaw = query.get('limit');
      if (limitRaw !== null && limitRaw !== '') {
        var n = Number(limitRaw);
        if (!Number.isInteger(n) || n < 1 || n > 200) {
          throw reportError('INVALID_PAGINATION', 'limit must be an integer in 1-200', 422);
        }
        limit = n;
      }
      var offsetRaw = query.get('offset');
      if (offsetRaw !== null && offsetRaw !== '') {
        var o = Number(offsetRaw);
        if (!Number.isInteger(o) || o < 0) {
          throw reportError('INVALID_PAGINATION', 'offset must be a non-negative integer', 422);
        }
        offset = o;
      }
      return { limit: limit, offset: offset };
    }
    var src = query || {};
    if (src.limit !== undefined && src.limit !== null && src.limit !== '') {
      var l = Number(src.limit);
      if (!Number.isInteger(l) || l < 1 || l > 200) {
        throw reportError('INVALID_PAGINATION', 'limit must be an integer in 1-200', 422);
      }
      limit = l;
    }
    if (src.offset !== undefined && src.offset !== null && src.offset !== '') {
      var off = Number(src.offset);
      if (!Number.isInteger(off) || off < 0) {
        throw reportError('INVALID_PAGINATION', 'offset must be a non-negative integer', 422);
      }
      offset = off;
    }
    return { limit: limit, offset: offset };
  }

  function assignmentTagId(assignment) {
    return assignment.tagId !== undefined ? assignment.tagId : assignment.id;
  }

  function tagIdsOf(tx) {
    var ids = [];
    (tx.tags || []).forEach(function (assignment) {
      var id = assignmentTagId(assignment);
      if (id !== undefined && ids.indexOf(id) === -1) ids.push(id);
    });
    return ids;
  }

  /**
   * Resolve the shared tags/untagged filter and validate tag ids.
   * Accepts `(tags, raw)` or `({tags}, raw)`.
   * @returns {{tags: any[], untagged: boolean, noFilter: boolean}}
   */
  function resolveFilter(tagListOrCtx, raw) {
    var tagsList = Array.isArray(tagListOrCtx)
      ? tagListOrCtx
      : tagListOrCtx && Array.isArray(tagListOrCtx.tags)
        ? tagListOrCtx.tags
        : [];
    var options = raw || {};
    var ids = [];
    if (options.tags !== undefined && options.tags !== null && options.tags !== '') {
      var parts = Array.isArray(options.tags) ? options.tags : String(options.tags).split(',');
      for (var i = 0; i < parts.length; i++) {
        var rawId = String(parts[i]).trim();
        if (rawId === '') {
          throw reportError('INVALID_TAG_FILTER', 'tags must be a comma-separated list of tag ids', 422);
        }
        if (ids.indexOf(rawId) === -1) ids.push(rawId);
      }
    }
    ids.sort(function (a, b) {
      return a.localeCompare(b);
    });

    if (ids.length && tagsList.length) {
      var known = {};
      tagsList.forEach(function (tag) {
        known[tag.id] = true;
      });
      var unknown = ids.filter(function (id) {
        return !known[id];
      });
      if (unknown.length) {
        throw reportError('UNKNOWN_TAG', 'Unknown tag id(s): ' + unknown.join(', '), 422, { tagIds: unknown });
      }
    }

    var includeUntagged =
      options.untagged === true || options.untagged === 'true' || options.untagged === '1';
    return {
      tags: ids,
      untagged: includeUntagged,
      noFilter: ids.length === 0 && !includeUntagged,
    };
  }

  function ensureFilter(tagsList, rawFilter) {
    if (rawFilter && typeof rawFilter.noFilter === 'boolean') return rawFilter;
    return resolveFilter(tagsList, rawFilter || {});
  }

  function monthRange(year, month) {
    return {
      from: year + '-' + pad2(month) + '-01',
      to: (month === 12 ? year + 1 : year) + '-' + pad2(month === 12 ? 1 : month + 1) + '-01',
    };
  }

  function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  function matchesFilter(tx, filter) {
    if (filter.noFilter) return true;
    var ids = tagIdsOf(tx);
    var hasTag = false;
    for (var i = 0; i < filter.tags.length; i++) {
      if (ids.indexOf(filter.tags[i]) !== -1) {
        hasTag = true;
        break;
      }
    }
    if (hasTag) return true;
    return filter.untagged && ids.length === 0;
  }

  function emptyTotals() {
    return { expenseMinor: 0, incomeMinor: 0, netMinor: 0, transactionCount: 0 };
  }

  function addAmount(totals, amountMinor) {
    if (amountMinor < 0) totals.expenseMinor += -amountMinor;
    else if (amountMinor > 0) totals.incomeMinor += amountMinor;
    totals.netMinor += amountMinor;
    totals.transactionCount += 1;
  }

  function totalsFor(transactions, from, to, filter) {
    var totals = emptyTotals();
    transactions.forEach(function (tx) {
      if (tx.occurredOn < from || tx.occurredOn >= to) return;
      if (!matchesFilter(tx, filter)) return;
      addAmount(totals, tx.amountMinor);
    });
    return totals;
  }

  function tagTotalsFor(transactions, tags, from, to, filter) {
    var tagMap = {};
    (tags || []).forEach(function (tag) {
      tagMap[tag.id] = tag;
    });
    var rows = {};
    transactions.forEach(function (tx) {
      if (tx.occurredOn < from || tx.occurredOn >= to) return;
      if (!matchesFilter(tx, filter)) return;
      tagIdsOf(tx).forEach(function (tagId) {
        var tag = tagMap[tagId];
        if (!tag) return;
        if (!rows[tagId]) {
          rows[tagId] = {
            tagId: tagId,
            name: tag.name,
            color: tag.color === undefined ? null : tag.color,
            expenseMinor: 0,
            incomeMinor: 0,
            netMinor: 0,
            transactionCount: 0,
          };
        }
        addAmount(rows[tagId], tx.amountMinor);
      });
    });
    return Object.keys(rows)
      .map(function (id) { return rows[id]; })
      .sort(function (a, b) {
        if (b.expenseMinor !== a.expenseMinor) return b.expenseMinor - a.expenseMinor;
        var an = String(a.name).toLowerCase();
        var bn = String(b.name).toLowerCase();
        if (an < bn) return -1;
        if (an > bn) return 1;
        return String(a.tagId) < String(b.tagId) ? -1 : String(a.tagId) > String(b.tagId) ? 1 : 0;
      });
  }

  function untaggedTotalsFor(transactions, from, to, filter) {
    var totals = emptyTotals();
    transactions.forEach(function (tx) {
      if (tx.occurredOn < from || tx.occurredOn >= to) return;
      if (!matchesFilter(tx, filter)) return;
      if (tagIdsOf(tx).length !== 0) return;
      addAmount(totals, tx.amountMinor);
    });
    return totals;
  }

  function dayTotalsFor(transactions, year, month, from, to, filter) {
    var byDate = {};
    transactions.forEach(function (tx) {
      if (tx.occurredOn < from || tx.occurredOn >= to) return;
      if (!matchesFilter(tx, filter)) return;
      if (!byDate[tx.occurredOn]) byDate[tx.occurredOn] = emptyTotals();
      addAmount(byDate[tx.occurredOn], tx.amountMinor);
    });
    var totalDays = daysInMonth(year, month);
    var days = [];
    for (var day = 1; day <= totalDays; day++) {
      var date = year + '-' + pad2(month) + '-' + pad2(day);
      var row = byDate[date] || emptyTotals();
      days.push({
        day: day,
        date: date,
        expenseMinor: row.expenseMinor,
        incomeMinor: row.incomeMinor,
        netMinor: row.netMinor,
        transactionCount: row.transactionCount,
      });
    }
    return days;
  }

  function transactionTagsView(tx, tagMap) {
    var fragments = (tx.tags || []).map(function (assignment) {
      var id = assignmentTagId(assignment);
      var tag = tagMap[id];
      if (!tag) return null;
      return {
        id: tag.id,
        name: tag.name,
        color: tag.color === undefined ? null : tag.color,
        source: assignment.source,
      };
    }).filter(Boolean);
    fragments.sort(function (a, b) {
      var an = String(a.name).toLowerCase();
      var bn = String(b.name).toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      return 0;
    });
    return fragments;
  }

  function compareTransactionsDesc(a, b) {
    if (a.occurredOn !== b.occurredOn) return a.occurredOn < b.occurredOn ? 1 : -1;
    var ac = a.createdAt || '';
    var bc = b.createdAt || '';
    if (ac !== bc) return ac < bc ? 1 : -1;
    var aid = String(a.id);
    var bid = String(b.id);
    if (aid === bid) return 0;
    return aid < bid ? 1 : -1;
  }

  function extractTransactions(input) {
    if (input && typeof input === 'object' && !Array.isArray(input) && Array.isArray(input.transactions)) {
      return input.transactions;
    }
    return Array.isArray(input) ? input : [];
  }

  function availableYears(input) {
    var transactions = extractTransactions(input);
    var seen = {};
    transactions.forEach(function (tx) {
      var year = Number(String(tx.occurredOn || '').slice(0, 4));
      if (Number.isInteger(year)) seen[year] = true;
    });
    var years = Object.keys(seen)
      .map(Number)
      .sort(function (a, b) { return b - a; });
    var current = new Date().getFullYear();
    var fallback = years.indexOf(current) !== -1 ? current : years.length ? years[0] : current;
    return { years: years, default: fallback, current: current };
  }

  function normalizeReportArgs(a, b, c, d) {
    var transactions;
    var tags;
    var opts;
    if (a && typeof a === 'object' && !Array.isArray(a) && Array.isArray(a.transactions)) {
      transactions = a.transactions;
      tags = a.tags || (b && b.tags) || [];
      opts = Object.assign({}, a, b || {});
    } else if (a && typeof a === 'object' && !Array.isArray(a) && (Array.isArray(b) || Array.isArray(a.tags))) {
      transactions = a.transactions || a.items || [];
      tags = a.tags || b || [];
      opts = typeof c === 'object' && c ? c : c === undefined ? {} : d || {};
    } else {
      transactions = Array.isArray(a) ? a : [];
      tags = Array.isArray(b) ? b : [];
      if (c && typeof c === 'object') {
        opts = d ? Object.assign({}, c, d) : c;
      } else {
        opts = { year: c, filter: d };
      }
    }
    return { transactions: transactions, tags: tags, opts: opts || {} };
  }

  function yearlyReport(a, b, c, d) {
    var args = normalizeReportArgs(a, b, c, d);
    var transactions = args.transactions;
    var tags = args.tags;
    var year = args.opts.year;
    if (!Number.isInteger(year)) year = parseYear(year);
    var filter = ensureFilter(tags, args.opts.filter);
    var currency = resolveCurrency(args.opts);
    var from = year + '-01-01';
    var to = (year + 1) + '-01-01';

    var months = [];
    var totals = emptyTotals();
    var byMonth = {};
    transactions.forEach(function (tx) {
      if (tx.occurredOn < from || tx.occurredOn >= to) return;
      if (!matchesFilter(tx, filter)) return;
      if (!byMonth[tx.occurredOn.slice(0, 7)]) byMonth[tx.occurredOn.slice(0, 7)] = emptyTotals();
      addAmount(byMonth[tx.occurredOn.slice(0, 7)], tx.amountMinor);
    });
    for (var month = 1; month <= 12; month++) {
      var monthKey = year + '-' + pad2(month);
      var row = byMonth[monthKey] || emptyTotals();
      months.push({
        month: month,
        monthKey: monthKey,
        expenseMinor: row.expenseMinor,
        incomeMinor: row.incomeMinor,
        netMinor: row.netMinor,
        transactionCount: row.transactionCount,
      });
      totals.expenseMinor += row.expenseMinor;
      totals.incomeMinor += row.incomeMinor;
      totals.netMinor += row.netMinor;
      totals.transactionCount += row.transactionCount;
    }

    var maxMonthExpenseMinor = months.reduce(function (max, entry) {
      return Math.max(max, entry.expenseMinor);
    }, 0);

    return {
      year: year,
      currency: currency,
      filter: { tags: filter.tags, untagged: filter.untagged },
      months: months,
      totals: totals,
      tagTotals: tagTotalsFor(transactions, tags, from, to, filter),
      untagged: untaggedTotalsFor(transactions, from, to, filter),
      maxMonthExpenseMinor: maxMonthExpenseMinor,
    };
  }

  function monthlyReport(a, b, c, d) {
    var args = normalizeReportArgs(a, b, c, d);
    var transactions = args.transactions;
    var tags = args.tags;
    var year = args.opts.year;
    if (!Number.isInteger(year)) year = parseYear(year);
    var month = args.opts.month;
    if (!Number.isInteger(month)) month = parseMonth(month);
    var filter = ensureFilter(tags, args.opts.filter);
    var currency = resolveCurrency(args.opts);
    var paging = parsePagination({ limit: args.opts.limit, offset: args.opts.offset });
    var limit = paging.limit;
    var offset = paging.offset;
    var range = monthRange(year, month);
    var from = range.from;
    var to = range.to;

    var monthTx = transactions.filter(function (tx) {
      return tx.occurredOn >= from && tx.occurredOn < to && matchesFilter(tx, filter);
    });
    monthTx.sort(compareTransactionsDesc);
    var page = monthTx.slice(offset, offset + limit);
    var tagMap = {};
    tags.forEach(function (tag) {
      tagMap[tag.id] = tag;
    });
    var txView = page.map(function (tx) {
      return {
        id: tx.id,
        occurredOn: tx.occurredOn,
        title: tx.title,
        amountMinor: tx.amountMinor,
        currency: tx.currency,
        comment: tx.comment || '',
        tags: transactionTagsView(tx, tagMap),
      };
    });

    return {
      year: year,
      month: month,
      monthKey: year + '-' + pad2(month),
      currency: currency,
      filter: { tags: filter.tags, untagged: filter.untagged },
      totals: totalsFor(transactions, from, to, filter),
      byTag: tagTotalsFor(transactions, tags, from, to, filter),
      untagged: untaggedTotalsFor(transactions, from, to, filter),
      days: dayTotalsFor(transactions, year, month, from, to, filter),
      transactions: txView,
      transactionsTotal: monthTx.length,
      transactionsOffset: offset,
      transactionsTruncated: offset + txView.length < monthTx.length,
    };
  }

  return {
    MIN_YEAR: MIN_YEAR,
    MAX_YEAR: MAX_YEAR,
    CURRENCY: CURRENCY,
    DEFAULT_CURRENCY: DEFAULT_CURRENCY,
    parseYear: parseYear,
    parseMonth: parseMonth,
    parsePagination: parsePagination,
    resolveFilter: resolveFilter,
    availableYears: availableYears,
    yearlyReport: yearlyReport,
    monthlyReport: monthlyReport,
  };
});
