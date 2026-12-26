/**
 * Shared password policy (023): 15–200 Unicode code points + common/context
 * blocklist. Reads the same JSON as the server blocklist so client-side vault
 * passphrase checks and legacy server checks agree.
 */
define(['text!./password-policy.json'], function (policyText) {
  'use strict';

  var policy = JSON.parse(policyText);
  var MIN_PASSWORD_LENGTH = policy.minLength;
  var MAX_PASSWORD_LENGTH = policy.maxLength;
  var COMMON_PASSWORDS = (policy.commonPasswords || []).slice();
  var COMMON_SET = {};
  COMMON_PASSWORDS.forEach(function (entry) {
    COMMON_SET[String(entry).toLowerCase()] = true;
  });

  var INVALID_MESSAGE =
    'Password must be between ' + MIN_PASSWORD_LENGTH + ' and ' + MAX_PASSWORD_LENGTH + ' characters';
  var BLOCKED_MESSAGE =
    'This password is too common or easy to guess. Choose a different password.';

  function countCodePoints(value) {
    return Array.from(String(value === undefined || value === null ? '' : value)).length;
  }

  function isBlockedPassword(value, opts) {
    if (typeof value !== 'string') return false;
    var candidate = value.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(COMMON_SET, candidate)) return true;
    var email =
      opts && typeof opts.email === 'string' ? opts.email.trim().toLowerCase() : '';
    var localPart = email ? email.split('@')[0] : '';
    if (!localPart) return false;
    var contextEntries = [
      localPart + localPart,
      localPart + localPart + localPart,
      localPart + '1234567890',
      localPart + 'buujai',
      'buujai' + localPart,
    ];
    for (var i = 0; i < contextEntries.length; i++) {
      if (contextEntries[i] === candidate) return true;
    }
    return false;
  }

  function validateNewPassword(value, opts) {
    if (typeof value !== 'string') {
      return { ok: false, code: 'INVALID_PASSWORD', message: 'Password is required' };
    }
    var length = countCodePoints(value);
    if (length < MIN_PASSWORD_LENGTH || length > MAX_PASSWORD_LENGTH) {
      return { ok: false, code: 'INVALID_PASSWORD', message: INVALID_MESSAGE };
    }
    if (isBlockedPassword(value, opts || {})) {
      return { ok: false, code: 'PASSWORD_BLOCKED', message: BLOCKED_MESSAGE };
    }
    return { ok: true };
  }

  return {
    MIN_PASSWORD_LENGTH: MIN_PASSWORD_LENGTH,
    MAX_PASSWORD_LENGTH: MAX_PASSWORD_LENGTH,
    COMMON_PASSWORDS: Object.freeze(COMMON_PASSWORDS),
    countCodePoints: countCodePoints,
    isBlockedPassword: isBlockedPassword,
    validateNewPassword: validateNewPassword,
  };
});
