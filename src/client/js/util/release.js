/**
 * Release/changelog helpers (spec 032): semver comparison, unread release
 * selection, changelog parsing and per-account seen-version storage.
 *
 * Pure module: no DOM, network or timers.
 */
define(function () {
  'use strict';

  var SEEN_RELEASE_PREFIX = 'buujai.seenRelease.v1.';
  var VERSION_RE = /^\d+\.\d+\.\d+$/;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var SECTIONS = ['added', 'changed', 'fixed', 'security'];
  var MAX_AUTO_RELEASES = 5;

  /**
   * @param {unknown} value
   * @returns {boolean}
   */
  function isValidVersion(value) {
    return typeof value === 'string' && VERSION_RE.test(value);
  }

  /**
   * @param {string} version
   * @returns {number[]|null}
   */
  function parseVersion(version) {
    if (!isValidVersion(version)) return null;
    return version.split('.').map(function (part) {
      return Number(part);
    });
  }

  /**
   * Compare two `MAJOR.MINOR.PATCH` versions numerically.
   * Returns `1` when `a` is newer, `-1` when `b` is newer and `0` when equal
   * (or when either value is not a valid version).
   * @param {string} a
   * @param {string} b
   * @returns {number}
   */
  function compareVersions(a, b) {
    var left = parseVersion(a);
    var right = parseVersion(b);
    if (!left || !right) return 0;
    for (var i = 0; i < 3; i++) {
      if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
    }
    return 0;
  }

  /**
   * @param {unknown} value
   * @returns {boolean}
   */
  function isValidDate(value) {
    if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
    var parts = value.split('-').map(Number);
    var date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    return (
      date.getUTCFullYear() === parts[0] &&
      date.getUTCMonth() === parts[1] - 1 &&
      date.getUTCDate() === parts[2]
    );
  }

  /**
   * @param {unknown} value
   * @returns {boolean}
   */
  function isStringArray(value) {
    if (!Array.isArray(value)) return false;
    for (var i = 0; i < value.length; i++) {
      if (typeof value[i] !== 'string' || value[i].trim() === '') return false;
    }
    return true;
  }

  /**
   * Validate and sanitize one changelog release entry.
   * @param {unknown} entry
   * @returns {{version: string, date: string, title: string, added: string[], changed: string[], fixed: string[], security: string[]}|null}
   */
  function normalizeRelease(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    if (!isValidVersion(entry.version)) return null;
    if (!isValidDate(entry.date)) return null;
    if (
      typeof entry.title !== 'string' ||
      entry.title.trim() === '' ||
      entry.title.length > 80
    ) {
      return null;
    }
    /** @type {Record<string, string[]>} */
    var sections = {};
    var nonEmpty = 0;
    for (var i = 0; i < SECTIONS.length; i++) {
      var name = SECTIONS[i];
      if (!isStringArray(entry[name])) return null;
      sections[name] = entry[name].slice();
      if (sections[name].length > 0) nonEmpty++;
    }
    if (nonEmpty === 0) return null;
    return {
      version: entry.version,
      date: entry.date,
      title: entry.title,
      added: sections.added,
      changed: sections.changed,
      fixed: sections.fixed,
      security: sections.security,
    };
  }

  /**
   * Parse a changelog JSON string (or already-parsed object). Returns `null`
   * for invalid JSON or an invalid document so callers can silently skip the
   * release UI.
   * @param {unknown} raw
   * @returns {{releases: Array<object>}|null}
   */
  function parseChangelog(raw) {
    var parsed = raw;
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        return null;
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (!Array.isArray(parsed.releases)) return null;
    var releases = [];
    var seen = {};
    for (var i = 0; i < parsed.releases.length; i++) {
      var entry = normalizeRelease(parsed.releases[i]);
      if (!entry) return null;
      if (Object.prototype.hasOwnProperty.call(seen, entry.version)) return null;
      seen[entry.version] = true;
      releases.push(entry);
    }
    releases.sort(function (a, b) {
      return compareVersions(b.version, a.version);
    });
    return { releases: releases };
  }

  /**
   * Releases sorted newest first (all of them).
   * @param {Array<object>} releases
   * @returns {Array<object>}
   */
  function selectAllReleases(releases) {
    var list = Array.isArray(releases) ? releases.slice() : [];
    list.sort(function (a, b) {
      return compareVersions(b.version, a.version);
    });
    return list;
  }

  /**
   * Select the releases to show in the automatic "What's new" modal:
   * - no (or invalid) stored version: the latest release only;
   * - stored version: up to 5 newer releases, newest first;
   * - stored version newer than everything (rollback): none.
   * @param {Array<object>} releases
   * @param {string|null|undefined} seenVersion
   * @returns {Array<object>}
   */
  function selectUnreadReleases(releases, seenVersion) {
    var list = selectAllReleases(releases);
    if (list.length === 0) return [];
    if (!isValidVersion(seenVersion)) return list.slice(0, 1);
    var newer = list.filter(function (release) {
      return compareVersions(release.version, seenVersion) > 0;
    });
    return newer.slice(0, MAX_AUTO_RELEASES);
  }

  /**
   * @param {Array<object>} releases
   * @returns {string|null}
   */
  function latestVersion(releases) {
    var list = selectAllReleases(releases);
    return list.length ? list[0].version : null;
  }

  /**
   * @param {string|number} userId
   * @returns {string}
   */
  function seenStorageKey(userId) {
    return SEEN_RELEASE_PREFIX + String(userId);
  }

  /**
   * @param {Storage|null} storage
   * @param {string|number} userId
   * @returns {string|null}
   */
  function readSeenVersion(storage, userId) {
    if (!storage || userId === null || userId === undefined || userId === '') return null;
    try {
      var raw = storage.getItem(seenStorageKey(userId));
      return isValidVersion(raw) ? raw : null;
    } catch (err) {
      return null;
    }
  }

  /**
   * @param {Storage|null} storage
   * @param {string|number} userId
   * @param {string} version
   * @returns {boolean} whether the write succeeded
   */
  function writeSeenVersion(storage, userId, version) {
    if (!storage || userId === null || userId === undefined || userId === '') return false;
    if (!isValidVersion(version)) return false;
    try {
      storage.setItem(seenStorageKey(userId), version);
      return true;
    } catch (err) {
      return false;
    }
  }

  return {
    SEEN_RELEASE_PREFIX: SEEN_RELEASE_PREFIX,
    MAX_AUTO_RELEASES: MAX_AUTO_RELEASES,
    isValidVersion: isValidVersion,
    isValidDate: isValidDate,
    compareVersions: compareVersions,
    parseChangelog: parseChangelog,
    selectAllReleases: selectAllReleases,
    selectUnreadReleases: selectUnreadReleases,
    latestVersion: latestVersion,
    seenStorageKey: seenStorageKey,
    readSeenVersion: readSeenVersion,
    writeSeenVersion: writeSeenVersion,
  };
});
