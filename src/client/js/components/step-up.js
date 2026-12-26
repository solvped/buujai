/**
 * Passkey step-up confirmation helper (023).
 *
 * `confirm({ purpose })` runs a fresh passkey assertion
 * (`stepUpOptions` -> `webauthn.getCredential` -> `stepUpVerify`) and returns
 * `{ stepUpToken }`. A fresh recovery-code session (within 10 minutes)
 * resolves `{ recovery: true }` without prompting (callers omit `stepUpToken`;
 * the server accepts `{}` for those requests).
 */
define(['../api', '../util/webauthn', './passkey-waiting'], function (api, webauthn, passkeyWaiting) {
  'use strict';

  var RECOVERY_WINDOW_MS = 600000;
  var recoveryGrantAt = null;

  function noteRecoveryLogin() {
    recoveryGrantAt = Date.now();
  }

  function clearRecoveryGrant() {
    recoveryGrantAt = null;
  }

  function hasRecoveryGrant() {
    if (recoveryGrantAt === null) return false;
    return Date.now() - recoveryGrantAt <= RECOVERY_WINDOW_MS;
  }

  function makeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function availability() {
    return {
      supported: webauthn.isSupported(),
      recoveryGrant: hasRecoveryGrant(),
    };
  }

  /**
   * @param {{purpose?: string}} [opts]
   * @returns {Promise<{stepUpToken?: string, recovery?: boolean}>}
   */
  function confirm(opts) {
    void opts;
    if (hasRecoveryGrant()) return Promise.resolve({ recovery: true });
    if (!webauthn.isSupported()) {
      return Promise.reject(
        makeError('WEBAUTHN_UNAVAILABLE', 'Passkeys are not supported in this browser.')
      );
    }
    return passkeyWaiting
      .withWaiting(function () {
        var challengeId = null;
        return api.passkeys
          .stepUpOptions()
          .then(function (data) {
            challengeId = data && data.challengeId;
            return webauthn.getCredential(data && data.publicKey);
          })
          .then(function (response) {
            return api.passkeys.stepUpVerify({ challengeId: challengeId, response: response });
          })
          .then(function (data) {
            if (!data || !data.stepUpToken) {
              throw makeError('STEP_UP_REQUIRED', 'Passkey confirmation failed. Try again.');
            }
            return { stepUpToken: data.stepUpToken };
          });
      })
      .catch(function (err) {
        var code = err && err.code;
        var message = err && err.message ? err.message : 'Passkey confirmation failed.';
        if (code === 'WEBAUTHN_CANCELLED') {
          throw makeError('WEBAUTHN_CANCELLED', 'Passkey confirmation was cancelled.');
        }
        if (code === 'WEBAUTHN_UNAVAILABLE') {
          throw makeError('WEBAUTHN_UNAVAILABLE', 'Passkeys are not supported in this browser.');
        }
        if (code === 'WEBAUTHN_FAILED') {
          throw makeError('WEBAUTHN_FAILED', message || 'Passkey confirmation failed.');
        }
        throw makeError(code || 'STEP_UP_FAILED', message);
      });
  }

  /**
   * Resolve a step-up result into an optional `stepUpToken` payload field.
   * @param {{stepUpToken?: string, recovery?: boolean}} grant
   * @returns {{stepUpToken?: string}}
   */
  function tokenPayload(grant) {
    if (grant && grant.recovery) return {};
    if (grant && grant.stepUpToken) return { stepUpToken: grant.stepUpToken };
    return {};
  }

  return {
    availability: availability,
    confirm: confirm,
    tokenPayload: tokenPayload,
    noteRecoveryLogin: noteRecoveryLogin,
    clearRecoveryGrant: clearRecoveryGrant,
    hasRecoveryGrant: hasRecoveryGrant,
  };
});
