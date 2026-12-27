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
  var RELEASE_HEADING_RE = /^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2}) — (.+)$/;
  var SECTION_HEADINGS = {
    '### Added': 'added',
    '### Changed': 'changed',
    '### Fixed': 'fixed',
    '### Security': 'security',
  };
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
   * Parse the constrained-Markdown `src/client/CHANGELOG.md` dialect. Returns
   * `null` on any format violation so callers can silently skip the release UI.
   * @param {unknown} raw
   * @returns {{releases: Array<object>}|null}
   */
  function parseChangelog(raw) {
    if (typeof raw !== 'string') return null;
    var text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var lines = text.split('\n');
    var releases = [];
    var seenVersions = {};
    /** @type {object|null} */
    var current = null;
    /** @type {Record<string, boolean>} */
    var currentSections = {};
    /** @type {string|null} */
    var currentSection = null;

    function finishRelease() {
      if (!current) return true;
      var bullets = 0;
      for (var i = 0; i < SECTIONS.length; i++) {
        bullets += current[SECTIONS[i]].length;
      }
      if (bullets === 0) return false;
      releases.push(current);
      current = null;
      currentSections = {};
      currentSection = null;
      return true;
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.trim() === '') continue;

      var heading = RELEASE_HEADING_RE.exec(line);
      if (heading) {
        if (!finishRelease()) return null;
        var version = heading[1];
        var date = heading[2];
        var title = heading[3].trim();
        if (!isValidVersion(version) || !isValidDate(date)) return null;
        if (!title || title.length > 80) return null;
        if (Object.prototype.hasOwnProperty.call(seenVersions, version)) return null;
        seenVersions[version] = true;
        current = {
          version: version,
          date: date,
          title: title,
          added: [],
          changed: [],
          fixed: [],
          security: [],
        };
        currentSections = {};
        currentSection = null;
        continue;
      }

      // Everything before the first release heading is free-form and ignored.
      if (!current) continue;

      if (Object.prototype.hasOwnProperty.call(SECTION_HEADINGS, line)) {
        var section = SECTION_HEADINGS[line];
        if (currentSections[section]) return null;
        currentSections[section] = true;
        currentSection = section;
        continue;
      }

      if (line.indexOf('- ') === 0) {
        if (!currentSection) return null;
        var bullet = line.slice(2).trim();
        if (!bullet) return null;
        current[currentSection].push(bullet);
        continue;
      }

      // Any other line inside a release (wrapped continuation, unknown
      // heading, stray text, nested list item) invalidates the document.
      return null;
    }

    if (!finishRelease()) return null;
    if (releases.length === 0) return null;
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
