/**
 * Pure ISO date / calendar helpers for the custom date picker (018).
 * No DOM, storage or network access; dates are ISO `YYYY-MM-DD` and calendar
 * grids are computed in UTC to avoid DST/timezone drift.
 */
define(function () {
  'use strict';

  var ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  /**
   * @param {number} year
   * @param {number} month 1-12
   * @param {number} day
   * @returns {string}
   */
  function formatIsoDate(year, month, day) {
    return (
      String(year).padStart(4, '0') +
      '-' +
      String(month).padStart(2, '0') +
      '-' +
      String(day).padStart(2, '0')
    );
  }

  /**
   * @param {number} year
   * @param {number} month 1-12
   * @returns {number}
   */
  function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  /**
   * Parse a strict ISO date value into components, or null when invalid.
   * @param {unknown} value
   * @returns {{year: number, month: number, day: number}|null}
   */
  function parseIsoDate(value) {
    if (typeof value !== 'string') return null;
    var match = ISO_RE.exec(value.trim());
    if (!match) return null;
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
    if (month < 1 || month > 12) return null;
    if (day < 1 || day > daysInMonth(year, month)) return null;
    return { year: year, month: month, day: day };
  }

  /**
   * Monday-first month grid (UTC-based).
   * @param {number} year
   * @param {number} month 1-12
   * @returns {{leadingBlanks: number, days: Array<{day: number, date: string}>}}
   */
  function monthGrid(year, month) {
    var firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    var leadingBlanks = (firstWeekday + 6) % 7;
    var total = daysInMonth(year, month);
    var days = [];
    for (var day = 1; day <= total; day++) {
      days.push({ day: day, date: formatIsoDate(year, month, day) });
    }
    return { leadingBlanks: leadingBlanks, days: days };
  }

  /**
   * Add a signed month delta, carrying across year boundaries.
   * @param {number} year
   * @param {number} month 1-12
   * @param {number} delta
   * @returns {{year: number, month: number}}
   */
  function addMonths(year, month, delta) {
    var total = year * 12 + (month - 1) + delta;
    var nextYear = Math.floor(total / 12);
    var nextMonth = total % 12;
    if (nextMonth < 0) {
      nextMonth += 12;
      nextYear -= 1;
    }
    return { year: nextYear, month: nextMonth + 1 };
  }

  /**
   * Local today's date formatted as ISO `YYYY-MM-DD`.
   * @param {Date|number|string} [now]
   * @returns {string}
   */
  function todayIso(now) {
    var date = now instanceof Date ? now : now !== undefined ? new Date(now) : new Date();
    return formatIsoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
  }

  return {
    parseIsoDate: parseIsoDate,
    formatIsoDate: formatIsoDate,
    daysInMonth: daysInMonth,
    monthGrid: monthGrid,
    addMonths: addMonths,
    todayIso: todayIso,
  };
});
