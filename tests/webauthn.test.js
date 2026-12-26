import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import {
  createAuthenticationOptions,
  createRegistrationOptions,
  decodeBase64Url,
  decodeCbor,
  encodeBase64Url,
  encodeCbor,
  resolveRpConfig,
  verifyAssertion,
  verifyRegistration,
} from '../src/server/services/webauthn.js';
import {
  createSoftAuthenticator,
  serializeAssertion,
  serializeRegistration,
} from './helpers/webauthn.js';

const CHALLENGE = encodeBase64Url(new Uint8Array(32).fill(7));
const RPNG = 'localhost';
const ORIGIN = 'http://localhost';

function storedCredential(reg, overrides = {}) {
  return Object.assign(
    {
      credential_id: reg.credentialId,
      public_key: encodeBase64Url(reg.publicKeyCoseBytes),
      alg: reg.alg,
      sign_count: reg.signCount || 0,
      backed_up: reg.backedUp ? 1 : 0,
    },
    overrides
  );
}

function expectCode(fn, code) {
  let caught = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).not.toBeNull();
  expect(caught.code).toBe(code);
}

describe('WebAuthn CBOR decoder', () => {
  test('decodes maps, arrays, byte/text strings, ints, bools and nested values', () => {
    const map = encodeCbor({
      int: 42,
      neg: -7,
      text: 'hello',
      bytes: new Uint8Array([1, 2, 3]),
      arr: [true, false, null, 1000],
    });
    const decoded = decodeCbor(map);
    expect(decoded.int).toBe(42);
    expect(decoded.neg).toBe(-7);
    expect(decoded.text).toBe('hello');
    expect(Array.from(decoded.bytes)).toEqual([1, 2, 3]);
    expect(decoded.arr).toEqual([true, false, null, 1000]);

    const intMap = decodeCbor(
      encodeCbor(
        new Map([
          [1, 2],
          [3, -7],
          [-1, new Uint8Array([9, 8])],
        ])
      )
    );
    expect(intMap).toBeInstanceOf(Map);
    expect(intMap.get(1)).toBe(2);
    expect(intMap.get(3)).toBe(-7);
    expect(Array.from(intMap.get(-1))).toEqual([9, 8]);
  });

  test('throws normalized errors on truncated/invalid input', () => {
    expect(() => decodeCbor(new Uint8Array([]))).toThrow();
    expect(() => decodeCbor(new Uint8Array([0x58, 0x05, 1, 2]))).toThrow();
    expect(() => decodeCbor(new Uint8Array([0x18]))).toThrow();
    expect(() => decodeCbor(new Uint8Array([0x01, 0x02]))).toThrow();
    expect(() => decodeCbor(new Uint8Array([0xff]))).toThrow();
  });
});

describe('WebAuthn registration/assertion verification', () => {
  test('verifies ES256 registration and assertion fixtures and returns normalized credential', () => {
    const auth = createSoftAuthenticator({ rpId: RPNG, origin: ORIGIN });
    const userHandle = encodeBase64Url(new Uint8Array(16).fill(3));
    const reg = auth.register({
      challenge: CHALLENGE,
      userHandle,
      rpId: RPNG,
      origin: ORIGIN,
      backedUp: true,
      transports: ['internal', 'usb'],
    });
    const verified = verifyRegistration({
      response: serializeRegistration(reg),
      expectedChallenge: CHALLENGE,
      expectedOrigin: ORIGIN,
      rpId: RPNG,
    });
    expect(verified.credentialId).toBe(reg.credentialId);
    expect(verified.alg).toBe(-7);
    expect(verified.signCount).toBe(0);
    expect(verified.backedUp).toBe(true);
    expect(verified.transports).toBe('internal,usb');
    expect(typeof verified.aaguid).toBe('string');
    expect(typeof verified.publicKey).toBe('string');
    expect(verified.publicKey.length).toBeGreaterThan(10);

    const assertion = auth.assert({ credentialId: reg.credentialId, challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN });
    const result = verifyAssertion({
      response: serializeAssertion(assertion),
      expectedChallenge: CHALLENGE,
      expectedOrigin: ORIGIN,
      rpId: RPNG,
      credential: storedCredential(reg),
      expectedUserHandle: userHandle,
    });
    expect(result.credentialId).toBe(reg.credentialId);
    expect(result.signCount).toBe(1);
  });

  test('verifies RS256 registration and assertion fixtures', () => {
    const auth = createSoftAuthenticator({ rpId: RPNG, origin: ORIGIN });
    const reg = auth.register({
      challenge: CHALLENGE,
      rpId: RPNG,
      origin: ORIGIN,
      alg: 'RS256',
      backedUp: false,
    });
    const verified = verifyRegistration({
      response: serializeRegistration(reg),
      expectedChallenge: CHALLENGE,
      expectedOrigin: ORIGIN,
      rpId: RPNG,
    });
    expect(verified.alg).toBe(-257);
    const assertion = auth.assert({ credentialId: reg.credentialId, challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN });
    const result = verifyAssertion({
      response: serializeAssertion(assertion),
      expectedChallenge: CHALLENGE,
      expectedOrigin: ORIGIN,
      rpId: RPNG,
      credential: storedCredential(reg),
    });
    expect(result.signCount).toBe(1);
  });

  test('rejects tampered clientData type/challenge/origin, crossOrigin, rpIdHash, UP/UV and unsupported alg', () => {
    const auth = createSoftAuthenticator({ rpId: RPNG, origin: ORIGIN });
    const reg = auth.register({ challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN });

    function mutateClientData(result, mutate) {
      const data = JSON.parse(Buffer.from(result.clientDataJSONBytes).toString('utf8'));
      mutate(data);
      const bytes = new Uint8Array(Buffer.from(JSON.stringify(data), 'utf8'));
      return serializeRegistration({ ...result, clientDataJSONBytes: bytes });
    }
    const base = { expectedChallenge: CHALLENGE, expectedOrigin: ORIGIN, rpId: RPNG };
    expectCode(
      () => verifyRegistration({ response: mutateClientData(reg, (d) => (d.challenge = encodeBase64Url(new Uint8Array(32)))), ...base }),
      'REGISTRATION_FAILED'
    );
    expectCode(
      () => verifyRegistration({ response: mutateClientData(reg, (d) => (d.origin = 'https://evil.example')), ...base }),
      'REGISTRATION_FAILED'
    );
    expectCode(
      () => verifyRegistration({ response: mutateClientData(reg, (d) => (d.type = 'webauthn.get')), ...base }),
      'REGISTRATION_FAILED'
    );
    expectCode(
      () => verifyRegistration({ response: mutateClientData(reg, (d) => (d.crossOrigin = true)), ...base }),
      'REGISTRATION_FAILED'
    );
    expectCode(
      () => verifyRegistration({ response: serializeRegistration(auth.register({ challenge: CHALLENGE, rpId: 'evil.example', origin: ORIGIN })), ...base }),
      'REGISTRATION_FAILED'
    );
    expectCode(
      () => verifyRegistration({ response: serializeRegistration(auth.register({ challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN, up: false })), ...base }),
      'REGISTRATION_FAILED'
    );
    expectCode(
      () => verifyRegistration({ response: serializeRegistration(auth.register({ challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN, uv: false })), ...base }),
      'REGISTRATION_FAILED'
    );
    expectCode(
      () => verifyRegistration({ response: serializeRegistration(auth.register({ challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN, alg: 'UNSUPPORTED' })), ...base }),
      'REGISTRATION_FAILED'
    );

    const assertion = auth.assert({ credentialId: reg.credentialId, challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN });
    const assertionBase = {
      ...base,
      credential: storedCredential(reg),
    };
    expectCode(
      () => verifyAssertion({ response: serializeAssertion(auth.assert({ credentialId: reg.credentialId, challenge: CHALLENGE, rpId: RPNG, origin: 'https://evil.example' })), ...assertionBase }),
      'PASSKEY_VERIFICATION_FAILED'
    );
    expectCode(
      () => verifyAssertion({ response: serializeAssertion(auth.assert({ credentialId: reg.credentialId, challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN, uv: false })), ...assertionBase }),
      'PASSKEY_VERIFICATION_FAILED'
    );
    expectCode(
      () => verifyAssertion({ response: serializeAssertion(auth.assert({ credentialId: reg.credentialId, challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN, up: false })), ...assertionBase }),
      'PASSKEY_VERIFICATION_FAILED'
    );
    expectCode(
      () => verifyAssertion({
        response: serializeAssertion({ ...assertion, signatureBytes: new Uint8Array(randomBytes(64)) }),
        ...assertionBase,
      }),
      'PASSKEY_VERIFICATION_FAILED'
    );
    const other = auth.register({ challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN });
    expectCode(
      () => verifyAssertion({ response: serializeAssertion(assertion), ...assertionBase, credential: storedCredential(other) }),
      'PASSKEY_VERIFICATION_FAILED'
    );
    const handle = new Uint8Array(16).fill(4);
    const withHandle = auth.assert({
      credentialId: reg.credentialId,
      challenge: CHALLENGE,
      rpId: RPNG,
      origin: ORIGIN,
      userHandle: handle,
    });
    expectCode(
      () => verifyAssertion({
        response: serializeAssertion(withHandle),
        ...assertionBase,
        expectedUserHandle: encodeBase64Url(new Uint8Array(16).fill(9)),
      }),
      'PASSKEY_VERIFICATION_FAILED'
    );
  });

  test('enforces sign counter rules (increasing, equal/regressed rejected, synced 0 allowed)', () => {
    const auth = createSoftAuthenticator({ rpId: RPNG, origin: ORIGIN });
    const reg = auth.register({ challenge: CHALLENGE, rpId: RPNG, origin: ORIGIN, backedUp: false });
    const base = {
      expectedChallenge: CHALLENGE,
      expectedOrigin: ORIGIN,
      rpId: RPNG,
    };
    const credential = storedCredential(reg);

    function withCounter(stored, counter, backedUp = false) {
      credential.sign_count = stored;
      credential.backed_up = backedUp ? 1 : 0;
      const assertion = auth.assert({
        credentialId: reg.credentialId,
        challenge: CHALLENGE,
        rpId: RPNG,
        origin: ORIGIN,
        counter,
        backedUp: false,
      });
      return verifyAssertion({ response: serializeAssertion(assertion), ...base, credential });
    }

    expectCode(() => withCounter(5, 5), 'PASSKEY_VERIFICATION_FAILED');
    expectCode(() => withCounter(5, 4), 'PASSKEY_VERIFICATION_FAILED');
    const updated = withCounter(5, 6);
    expect(updated.signCount).toBe(6);
    const synced = withCounter(0, 0);
    expect(synced.signCount).toBe(0);
    expectCode(() => withCounter(5, 0, false), 'PASSKEY_VERIFICATION_FAILED');
  });
});

describe('RP config and options', () => {
  test('resolveRpConfig defaults rpId to effective origin hostname and honours BUUJAI_RP_ID/proxy', () => {
    const prev = process.env.BUUJAI_RP_ID;
    try {
      delete process.env.BUUJAI_RP_ID;
      const req = new Request('http://localhost/api/session/passkey/options');
      const url = new URL('http://localhost/api/session/passkey/options');
      let rp = resolveRpConfig(req, url, {});
      expect(rp.origin).toBe('http://localhost');
      expect(rp.rpId).toBe('localhost');
      expect(rp.rpName).toBe('Buujai');

      const proxied = new Request('http://internal:3000/api/session/passkey/options', {
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'app.example',
        },
      });
      rp = resolveRpConfig(proxied, new URL('http://internal:3000/api/session/passkey/options'), {
        trustProxy: true,
      });
      expect(rp.origin).toBe('https://app.example');
      expect(rp.rpId).toBe('app.example');

      rp = resolveRpConfig(proxied, new URL('http://internal:3000/api/session/passkey/options'), {
        trustProxy: false,
      });
      expect(rp.origin).toBe('http://internal:3000');
      expect(rp.rpId).toBe('internal');

      process.env.BUUJAI_RP_ID = '  custom.example  ';
      rp = resolveRpConfig(req, url, {});
      expect(rp.rpId).toBe('custom.example');
    } finally {
      if (prev === undefined) delete process.env.BUUJAI_RP_ID;
      else process.env.BUUJAI_RP_ID = prev;
    }
  });

  test('options builders map credential descriptors and required security settings', () => {
    const regOptions = createRegistrationOptions({
      rp: { id: 'example.com', name: 'Buujai' },
      user: { id: 'dXNlcg', name: 'me@example.com' },
      challenge: CHALLENGE,
      excludeCredentials: [{ credential_id: 'cred1', transports: 'internal,usb' }],
    });
    expect(regOptions.attestation).toBe('none');
    expect(regOptions.authenticatorSelection).toEqual({
      residentKey: 'preferred',
      userVerification: 'required',
    });
    expect(regOptions.pubKeyCredParams).toEqual([
      { type: 'public-key', alg: -7 },
      { type: 'public-key', alg: -257 },
    ]);
    expect(regOptions.excludeCredentials).toEqual([
      { type: 'public-key', id: 'cred1', transports: ['internal', 'usb'] },
    ]);
    expect(regOptions.user).toEqual({ id: 'dXNlcg', name: 'me@example.com', displayName: 'me@example.com' });

    const authOptions = createAuthenticationOptions({
      rpId: 'example.com',
      challenge: CHALLENGE,
      allowCredentials: [{ credential_id: 'cred1', transports: 'internal' }],
    });
    expect(authOptions).toEqual({
      challenge: CHALLENGE,
      rpId: 'example.com',
      timeout: 60000,
      userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: 'cred1', transports: ['internal'] }],
    });
  });
});
