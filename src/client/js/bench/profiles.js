/**
 * Fixed scale profiles for the encryption performance benchmarks (013).
 *
 * Pure AMD module: no crypto, no api, no DOM. Loaded by both the Bun bench
 * runner and the standalone browser bench page.
 */
define(function () {
  'use strict';

  /** Default deterministic dataset seed. */
  var DEFAULT_SEED = 20261220;

  /** Fixed (non-scaling) profiles from 013 §Scale profiles. */
  var PROFILES = {
    smoke: { transactions: 50, tags: 5, tagRules: 5, redactionRules: 2, importBatches: 1, years: 1 },
    year: { transactions: 2000, tags: 30, tagRules: 60, redactionRules: 5, importBatches: 12, years: 1 },
    heavy: { transactions: 25000, tags: 150, tagRules: 300, redactionRules: 25, importBatches: 100, years: 5 },
    extreme: { transactions: 100000, tags: 500, tagRules: 1000, redactionRules: 50, importBatches: 400, years: 10 },
  };

  /** Transaction counts for the scaling curve. */
  var SCALING_NS = [1000, 2000, 5000, 10000, 25000, 50000, 100000];

  /** All valid `--profile=` values (including the parameterised scaling profile). */
  var PROFILE_NAMES = ['smoke', 'year', 'heavy', 'extreme', 'scaling'];

  function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
  }

  /**
   * Derive the scaling profile counts for a transaction count N.
   * @param {number} N
   * @returns {{name: string, n: number, transactions: number, tags: number, tagRules: number, redactionRules: number, importBatches: number, years: number}}
   */
  function scalingProfile(N) {
    var n = Number(N);
    if (!Number.isInteger(n) || n < 1) {
      var err = new Error('scalingProfile(N): N must be a positive integer');
      err.code = 'INVALID_SCALING_N';
      throw err;
    }
    return {
      transactions: n,
      tags: clamp(Math.round(n / 80), 10, 500),
      tagRules: clamp(Math.round(n / 40), 20, 1000),
      redactionRules: clamp(Math.round(n / 10000), 2, 10),
      importBatches: Math.max(1, Math.round(n / 250)),
      years: clamp(Math.ceil(n / 5000), 1, 10),
    };
  }

  /**
   * @param {unknown} name
   * @returns {boolean}
   */
  function isProfileName(name) {
    return typeof name === 'string' && PROFILE_NAMES.indexOf(name) !== -1;
  }

  /**
   * Return a copy of a fixed profile's counts.
   * @param {string} name - `smoke` | `year` | `heavy` | `extreme`
   * @returns {{name: string, transactions: number, tags: number, tagRules: number, redactionRules: number, importBatches: number, years: number}}
   */
  function getProfile(name) {
    if (name === 'scaling') {
      var err = new Error('Profile "scaling" is parameterised; use scalingProfile(N)');
      err.code = 'UNKNOWN_PROFILE';
      throw err;
    }
    if (!Object.prototype.hasOwnProperty.call(PROFILES, name)) {
      var unknown = new Error(
        'Unknown profile: ' + String(name) + ' (valid: ' + PROFILE_NAMES.join(', ') + ')'
      );
      unknown.code = 'UNKNOWN_PROFILE';
      throw unknown;
    }
    var base = PROFILES[name];
    return {
      transactions: base.transactions,
      tags: base.tags,
      tagRules: base.tagRules,
      redactionRules: base.redactionRules,
      importBatches: base.importBatches,
      years: base.years,
    };
  }

  /**
   * List all profile names in display order.
   * @returns {string[]}
   */
  function listProfiles() {
    return PROFILE_NAMES.slice();
  }

  return {
    DEFAULT_SEED: DEFAULT_SEED,
    PROFILES: PROFILES,
    SCALING_NS: SCALING_NS,
    PROFILE_NAMES: PROFILE_NAMES,
    SMOKE: getProfile('smoke'),
    clamp: clamp,
    scalingProfile: scalingProfile,
    isProfileName: isProfileName,
    getProfile: getProfile,
    listProfiles: listProfiles,
  };
});
