import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { hashPassword, createSession } from '../src/server/services/auth.js';
import { seedUser, seedInvite } from './helpers/auth.js';
import { generateRecoveryCodes } from '../src/server/services/recovery-codes.js';
import { encodeBase64Url } from '../src/server/services/webauthn.js';
import {
  createSoftAuthenticator,
  serializeAssertion,
  serializeRegistration,
} from './helpers/webauthn.js';

function setup(options = {}) {
  const db = openDatabase(':memory:');
  const fetch = createFetchHandler(db, options);
  const req = (method, path, payload, headers) => {
    const h = Object.assign({}, headers || {});
    if (payload !== undefined) h['content-type'] = 'application/json';
    return fetch(
      new Request('http://localhost' + path, {
        method,
        headers: h,
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
    );
  };
  req.db = db;
  return { db, req, fetch };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

function cookieFrom(res) {
  const header = res.headers.get('set-cookie');
  return header ? header.split(';')[0] : null;
}

async function setupAccount(req, email = 'me@example.com', password = 'test-passphrase-2026') {
  const invite = seedInvite(req.db, { email });
  const res = await req('POST', '/api/session/setup', { email, password, invite });
  const payload = await body(res);
  return { res, cookie: cookieFrom(res), setCookie: res.headers.get('set-cookie'), data: payload.data };
}

const b64 = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64');
const vaultEnvelope = (marker) => ({
  version: 3,
  alg: 'AES-GCM',
  kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256',
  iterations: 650000,
  salt: b64(16, marker),
  iv: b64(12, marker + 1),
  ciphertext: b64(48, marker + 2),
});

const ORIGIN = 'http://localhost';
const RP_ID = 'localhost';

function newAuthenticator() {
  return createSoftAuthenticator({ origin: ORIGIN, rpId: RP_ID });
}

function seedPasskeyAccount(db, authenticator, opts = {}) {
  const email = opts.email || 'pk@example.com';
  const userHandleBytes = new Uint8Array(16);
  crypto.getRandomValues(userHandleBytes);
  const userHandle = encodeBase64Url(userHandleBytes);
  const now = new Date().toISOString();
  const user = seedUser(db, { email, passwordHash: '' });
  db.query("UPDATE users SET password_hash = '', webauthn_user_handle = ?, email = ? WHERE id = ?").run(
    userHandle,
    email,
    user.id
  );
  const challenge = encodeBase64Url(new Uint8Array(32).fill(1));
  const reg = authenticator.register({
    challenge,
    userHandle,
    rpId: RP_ID,
    origin: ORIGIN,
    name: opts.name || 'Laptop',
    email,
  });
  const inserted = db
    .query(
      `INSERT INTO webauthn_credentials
         (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .run(
      user.id,
      reg.credentialId,
      encodeBase64Url(reg.publicKeyCoseBytes),
      reg.alg,
      reg.signCount || 0,
      'internal',
      opts.name || 'Laptop',
      reg.aaguid,
      0,
      now
    );
  const recoveryCodes = opts.recoveryCodes === false ? [] : generateRecoveryCodes(db, user.id, now);
  const session = createSession(db, user.id, opts.userAgent || 'Test Browser');
  return {
    user: db.query('SELECT * FROM users WHERE id = ?').get(user.id),
    userHandle,
    credentialId: reg.credentialId,
    credentialRowId: Number(inserted.lastInsertRowid),
    recoveryCodes,
    cookie: 'buujai_session=' + session.token,
    session,
  };
}

async function doPasskeyLogin(req, authenticator, credentialId, email = 'pk@example.com') {
  const optRes = await req('POST', '/api/session/passkey/options', { email });
  expect(optRes.status).toBe(200);
  const optData = (await body(optRes)).data;
  const assertion = authenticator.assert({
    credentialId,
    challenge: optData.publicKey.challenge,
    rpId: RP_ID,
    origin: ORIGIN,
  });
  const verifyRes = await req('POST', '/api/session/passkey/verify', {
    challengeId: optData.challengeId,
    response: serializeAssertion(assertion),
  });
  return verifyRes;
}

async function stepUpToken(req, cookie, authenticator, credentialId) {
  const optRes = await req('POST', '/api/passkeys/step-up/options', {}, { cookie });
  expect(optRes.status).toBe(200);
  const optData = (await body(optRes)).data;
  const assertion = authenticator.assert({
    credentialId,
    challenge: optData.publicKey.challenge,
    rpId: RP_ID,
    origin: ORIGIN,
  });
  const verifyRes = await req(
    'POST',
    '/api/passkeys/step-up/verify',
    { challengeId: optData.challengeId, response: serializeAssertion(assertion) },
    { cookie }
  );
  expect(verifyRes.status).toBe(200);
  return (await body(verifyRes)).data.stepUpToken;
}

async function optInPasskey(req, cookie, authenticator, opts = {}) {
  const optionsRes = await req(
    'POST',
    '/api/passkeys/register/options',
    { currentPassword: opts.currentPassword || 'test-passphrase-2026' },
    { cookie }
  );
  expect(optionsRes.status).toBe(200);
  const optionsData = (await body(optionsRes)).data;
  const reg = authenticator.register({
    challenge: optionsData.publicKey.challenge,
    userHandle: optionsData.publicKey.user.id,
    rpId: RP_ID,
    origin: ORIGIN,
    name: opts.name || 'Laptop',
  });
  const verifyRes = await req(
    'POST',
    '/api/passkeys/register/verify',
    { challengeId: optionsData.challengeId, response: serializeRegistration(reg), name: opts.name || 'Laptop' },
    { cookie }
  );
  expect(verifyRes.status).toBe(200);
  return { optionsData, reg, result: (await body(verifyRes)).data };
}

describe('passkey opt-in from password account', () => {
  test('setup stays password-based, then opt-in clears hash, revokes other sessions and returns recovery codes', async () => {
    const { db, req } = setup();
    const setupRes = await setupAccount(req);
    expect(setupRes.res.status).toBe(201);
    expect(setupRes.data.authMode).toBe('password');
    expect(db.query('SELECT password_hash FROM users').get().password_hash).not.toBe('');
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM recovery_codes').get().c).toBe(0);

    let sessionRes = await body(
      await req('GET', '/api/session', undefined, { cookie: setupRes.cookie })
    );
    expect(sessionRes.data.authMode).toBe('password');
    let optionsRes = await req(
      'POST',
      '/api/passkeys/register/options',
      { currentPassword: 'test-passphrase-2026' },
      { cookie: setupRes.cookie }
    );
    // Password account password login/verify still work before opt-in.
    const preVerify = await req(
      'POST',
      '/api/session/verify',
      { password: 'test-passphrase-2026' },
      { cookie: setupRes.cookie }
    );
    expect(preVerify.status).toBe(200);
    expect((await req('POST', '/api/session/passkey/options', { email: 'me@example.com' })).status).toBe(409);

    // Create another session to be revoked by the first passkey registration.
    const otherLogin = await req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    expect(otherLogin.status).toBe(200);
    const otherCookie = cookieFrom(otherLogin);
    expect((await body(otherLogin)).data.authMode).toBe('password');

    const auth = newAuthenticator();
    const { reg, result } = await optInPasskey(req, setupRes.cookie, auth, { name: 'Laptop' });
    expect(result.authMode).toBe('passkey');
    expect(result.credential).toMatchObject({ name: 'Laptop' });
    expect(result.recoveryCodes).toHaveLength(10);
    expect(result.recoveryCodes[0]).toMatch(/^[0-9A-F]{8}(-[0-9A-F]{4})+$/);
    expect(optionsRes.status).toBe(200);
    void reg;

    const userRow = db.query('SELECT * FROM users').get();
    expect(userRow.password_hash).toBe('');
    expect(userRow.webauthn_user_handle).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const credRow = db.query('SELECT * FROM webauthn_credentials').get();
    expect(credRow.credential_id).toBe(reg.credentialId);
    expect(credRow.alg).toBe(-7);
    expect(credRow.name).toBe('Laptop');
    const codeRows = db.query('SELECT * FROM recovery_codes').all();
    expect(codeRows).toHaveLength(10);
    for (const code of result.recoveryCodes) {
      const normalized = code.replace(/-/g, '');
      for (const row of codeRows) {
        expect(row.secret_hash).not.toBe(normalized.slice(8));
      }
    }
    // Other session revoked; current retained.
    expect((await req('GET', '/api/records', undefined, { cookie: otherCookie })).status).toBe(401);
    expect((await req('GET', '/api/records', undefined, { cookie: setupRes.cookie })).status).toBe(200);
    expect((await req('GET', '/api/records', undefined, { cookie: otherCookie })).status).toBe(401);

    // Public password login/reset are generic for passkey accounts; authenticated verify refuses them.
    const pwLogin = await req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    expect(pwLogin.status).toBe(401);
    expect((await body(pwLogin)).error).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
    const verifyRes = await req(
      'POST',
      '/api/session/verify',
      { password: 'test-passphrase-2026' },
      { cookie: setupRes.cookie }
    );
    expect(verifyRes.status).toBe(409);
    expect((await body(verifyRes)).error.code).toBe('PASSKEY_REQUIRED');
    const resetRes = await req('POST', '/api/vault/reset', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    expect(resetRes.status).toBe(401);
    expect((await body(resetRes)).error).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
    sessionRes = await body(
      await req('GET', '/api/session', undefined, { cookie: setupRes.cookie })
    );
    expect(sessionRes.data.authMode).toBe('passkey');
    sessionRes = await body(await req('GET', '/api/session'));
    expect(sessionRes.data.authMode).toBeNull();
  });

  test('GET /api/session exposes authMode only for the authenticated account', async () => {
    const { req } = setup();
    let data = (await body(await req('GET', '/api/session'))).data;
    expect(data.setupRequired).toBe(true);
    expect(data.authMode).toBeNull();
    const setupRes = await setupAccount(req);
    data = (await body(await req('GET', '/api/session', undefined, { cookie: setupRes.cookie }))).data;
    expect(data.authMode).toBe('password');
    data = (await body(await req('GET', '/api/session'))).data;
    expect(data.authenticated).toBe(false);
    expect(data.authMode).toBeNull();
    expect(data.vaultExists).toBe(false);
    expect(data.migrationRequired).toBe(false);
  });

  test('passkey login verifies assertion, updates counters/last_used, rejects bad signature and reuses challenge', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth);
    const before = db.query('SELECT * FROM webauthn_credentials WHERE id = ?').get(seeded.credentialRowId);
    expect(before.last_used_at).toBeNull();

    const loginRes = await doPasskeyLogin(req, auth, seeded.credentialId);
    expect(loginRes.status).toBe(200);
    const loginData = (await body(loginRes)).data;
    expect(loginData.authMode).toBe('passkey');
    expect(loginData.user.email).toBe('pk@example.com');
    expect(typeof loginData.expiresAt).toBe('string');
    expect(loginRes.headers.get('set-cookie')).toContain('buujai_session=');
    const after = db.query('SELECT * FROM webauthn_credentials WHERE id = ?').get(seeded.credentialRowId);
    expect(after.sign_count).toBe(1);
    expect(after.last_used_at).toBeTruthy();

    // Invalid assertion -> generic 401; challenge consumed.
    const optRes = await req('POST', '/api/session/passkey/options', { email: 'pk@example.com' });
    const optData = (await body(optRes)).data;
    const bad = auth.assert({
      credentialId: seeded.credentialId,
      challenge: optData.publicKey.challenge,
      rpId: RP_ID,
      origin: ORIGIN,
      uv: false,
    });
    const badRes = await req('POST', '/api/session/passkey/verify', {
      challengeId: optData.challengeId,
      response: serializeAssertion(bad),
    });
    expect(badRes.status).toBe(401);
    expect((await body(badRes)).error).toEqual({
      code: 'PASSKEY_VERIFICATION_FAILED',
      message: 'Could not verify that passkey.',
    });
    const reuse = await req('POST', '/api/session/passkey/verify', {
      challengeId: optData.challengeId,
      response: serializeAssertion(bad),
    });
    expect(reuse.status).toBe(422);
    expect((await body(reuse)).error.code).toBe('CHALLENGE_INVALID');
  });

  test('recovery code login is single-use and malformed bodies return 422', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth);
    const code = seeded.recoveryCodes[0];
    const res = await req('POST', '/api/session/recovery/login', {
      code: ' ' + code.toLowerCase().replace(/-/g, ' ') + ' ',
    });
    expect(res.status).toBe(200);
    const data = (await body(res)).data;
    expect(data.authMode).toBe('passkey');
    expect(data.recoveryCodeUsed).toBe(true);
    expect(data.recoveryCodesRemaining).toBe(9);
    expect(cookieFrom(res)).toContain('buujai_session=');
    const sessionRow = db.query('SELECT * FROM sessions ORDER BY id DESC LIMIT 1').get();
    expect(sessionRow.recovery_login).toBe(1);

    const reused = await req('POST', '/api/session/recovery/login', { code });
    expect(reused.status).toBe(401);
    expect((await body(reused)).error).toEqual({
      code: 'INVALID_RECOVERY_CODE',
      message: 'Invalid or already used recovery code.',
    });

    for (const payload of [{}, { code: 123 }, { code: 'x', extra: true }, null, [1]]) {
      const malformed = await req('POST', '/api/session/recovery/login', payload);
      expect(malformed.status).toBe(422);
      expect((await body(malformed)).error.code).toBe('INVALID_RECOVERY_CODE');
    }
    expect((await req('POST', '/api/session/recovery/login', { code: 'wrong-code' })).status).toBe(401);
    const noCreds = setup();
    const noCredsSetup = await setupAccount(noCreds.req);
    const passwordOnlyCodes = generateRecoveryCodes(noCreds.db, noCredsSetup.data.user.id);
    const noPasskey = await noCreds.req('POST', '/api/session/recovery/login', {
      code: passwordOnlyCodes[0],
    });
    expect(noPasskey.status).toBe(409);
    expect((await body(noPasskey)).error).toEqual({
      code: 'PASSKEY_NOT_CONFIGURED',
      message: 'Passkey sign-in failed.',
    });
  });

  test('passkey verify reports generic PASSKEY_NOT_CONFIGURED when the account has no credentials', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth);
    const optionsRes = await req('POST', '/api/session/passkey/options', {
      email: seeded.user.email,
    });
    expect(optionsRes.status).toBe(200);
    const optionsData = (await body(optionsRes)).data;
    db.query('DELETE FROM webauthn_credentials WHERE user_id = ?').run(seeded.user.id);
    const assertion = auth.assert({
      credentialId: seeded.credentialId,
      challenge: optionsData.publicKey.challenge,
      rpId: RP_ID,
      origin: ORIGIN,
    });
    const verifyRes = await req('POST', '/api/session/passkey/verify', {
      challengeId: optionsData.challengeId,
      response: serializeAssertion(assertion),
    });
    expect(verifyRes.status).toBe(409);
    expect((await verifyRes.json()).error).toEqual({
      code: 'PASSKEY_NOT_CONFIGURED',
      message: 'Passkey sign-in failed.',
    });
  });

  test('rate limits: recovery-login 5 failures, passkey-login 10 failures and challenge-issue 30', async () => {
    {
      const { db, req } = setup();
      const auth = newAuthenticator();
      const seeded = seedPasskeyAccount(db, auth);
      const normalized = seeded.recoveryCodes[0].replace(/-/g, '');
      const wrongSecret = normalized.slice(8) === '0'.repeat(32) ? '1'.repeat(32) : '0'.repeat(32);
      const wrongCode = normalized.slice(0, 8) + wrongSecret;
      for (let i = 0; i < 5; i++) {
        const res = await req('POST', '/api/session/recovery/login', { code: wrongCode });
        expect(res.status).toBe(401);
      }
      const limited = await req('POST', '/api/session/recovery/login', { code: wrongCode });
      expect(limited.status).toBe(429);
      expect((await body(limited)).error.code).toBe('TOO_MANY_ATTEMPTS');
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    }
    {
      const { db, req } = setup();
      const auth = newAuthenticator();
      const seeded = seedPasskeyAccount(db, auth);
      for (let i = 0; i < 10; i++) {
        const optRes = await req('POST', '/api/session/passkey/options', { email: seeded.user.email });
        expect(optRes.status).toBe(200);
        const optData = (await body(optRes)).data;
        const bad = auth.assert({
          credentialId: seeded.credentialId,
          challenge: optData.publicKey.challenge,
          rpId: RP_ID,
          origin: ORIGIN,
          uv: false,
        });
        const res = await req('POST', '/api/session/passkey/verify', {
          challengeId: optData.challengeId,
          response: serializeAssertion(bad),
        });
        expect(res.status).toBe(401);
      }
      const optRes = await req('POST', '/api/session/passkey/options', { email: seeded.user.email });
      const optData = (await body(optRes)).data;
      const good = auth.assert({
        credentialId: seeded.credentialId,
        challenge: optData.publicKey.challenge,
        rpId: RP_ID,
        origin: ORIGIN,
      });
      const limited = await req('POST', '/api/session/passkey/verify', {
        challengeId: optData.challengeId,
        response: serializeAssertion(good),
      });
      expect(limited.status).toBe(429);
      expect((await body(limited)).error.code).toBe('TOO_MANY_ATTEMPTS');
    }
    {
      const { db, req } = setup();
      const auth = newAuthenticator();
      const seeded = seedPasskeyAccount(db, auth);
      for (let i = 0; i < 30; i++) {
        expect(
          (await req('POST', '/api/session/passkey/options', { email: seeded.user.email })).status
        ).toBe(200);
      }
      const limited = await req('POST', '/api/session/passkey/options', { email: seeded.user.email });
      expect(limited.status).toBe(429);
      expect((await body(limited)).error.code).toBe('TOO_MANY_ATTEMPTS');
    }
  });

  test('password lockout persists for password accounts but does not block passkey/recovery login', async () => {
    const pw = setup();
    await setupAccount(pw.req);
    for (let i = 0; i < 5; i++) {
      expect(
        (
          await pw.req('POST', '/api/session/login', {
            email: 'me@example.com',
            password: 'wrong-passphrase-2026',
          })
        ).status
      ).toBe(401);
    }
    const locked = await pw.req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    expect(locked.status).toBe(429);

    const pk = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(pk.db, auth);
    pk.db
      .query("UPDATE users SET failed_login_attempts = 5, locked_until = ? WHERE id = ?")
      .run(new Date(Date.now() + 300000).toISOString(), seeded.user.id);
    const login = await doPasskeyLogin(pk.req, auth, seeded.credentialId);
    expect(login.status).toBe(200);
    const recovery = await pk.req('POST', '/api/session/recovery/login', { code: seeded.recoveryCodes[0] });
    expect(recovery.status).toBe(200);
  });

  test('registration options/verify validation errors', async () => {
    const { db, req } = setup();
    const setupRes = await setupAccount(req);
    const cookie = setupRes.cookie;
    const wrong = await req(
      'POST',
      '/api/passkeys/register/options',
      { currentPassword: 'wrong-passphrase-2026' },
      { cookie }
    );
    expect(wrong.status).toBe(401);
    expect((await body(wrong)).error.code).toBe('INVALID_PASSWORD');

    const missing = await req('POST', '/api/passkeys/register/options', {}, { cookie });
    expect(missing.status).toBe(422);
    expect((await body(missing)).error.code).toBe('INVALID_REQUEST');

    const auth = newAuthenticator();
    const { optionsData } = await (async () => {
      const opt = await req(
        'POST',
        '/api/passkeys/register/options',
        { currentPassword: 'test-passphrase-2026' },
        { cookie }
      );
      return { optionsData: (await body(opt)).data };
    })();

    // name validation happens before verifying the response.
    for (const name of ['', '   ', 'x'.repeat(81), 123]) {
      const res = await req(
        'POST',
        '/api/passkeys/register/verify',
        { challengeId: optionsData.challengeId, response: { id: 'x' }, name },
        { cookie }
      );
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_PASSKEY_NAME');
    }

    // Re-issue options, verify first passkey, then test passkey-account errors.
    const opt2 = await req(
      'POST',
      '/api/passkeys/register/options',
      { currentPassword: 'test-passphrase-2026' },
      { cookie }
    );
    const opt2Data = (await body(opt2)).data;
    const reg = auth.register({
      challenge: opt2Data.publicKey.challenge,
      userHandle: opt2Data.publicKey.user.id,
      rpId: RP_ID,
      origin: ORIGIN,
    });
    const verify = await req(
      'POST',
      '/api/passkeys/register/verify',
      { challengeId: opt2Data.challengeId, response: serializeRegistration(reg), name: 'First' },
      { cookie }
    );
    expect(verify.status).toBe(200);

    // Passkey account with currentPassword -> PASSKEY_REQUIRED.
    const passwordBody = await req(
      'POST',
      '/api/passkeys/register/options',
      { currentPassword: 'test-passphrase-2026' },
      { cookie }
    );
    expect(passwordBody.status).toBe(409);
    expect((await body(passwordBody)).error.code).toBe('PASSKEY_REQUIRED');

    // Passkey account missing step-up -> STEP_UP_REQUIRED.
    const noStep = await req('POST', '/api/passkeys/register/options', {}, { cookie });
    expect(noStep.status).toBe(403);
    const noStepError = (await body(noStep)).error;
    expect(noStepError.code).toBe('STEP_UP_REQUIRED');
    expect(noStepError.message).toBe('Confirm with your passkey to continue.');

    // Duplicate registration -> CREDENTIAL_EXISTS.
    const token = await stepUpToken(req, cookie, auth, reg.credentialId);
    const opt3 = await req(
      'POST',
      '/api/passkeys/register/options',
      { stepUpToken: token },
      { cookie }
    );
    expect(opt3.status).toBe(200);
    const opt3Data = (await body(opt3)).data;
    const reg2 = auth.register({
      challenge: opt3Data.publicKey.challenge,
      userHandle: opt3Data.publicKey.user.id,
      rpId: RP_ID,
      origin: ORIGIN,
    });
    const dupReg = {
      credentialId: reg.credentialId,
      ...reg2,
    };
    // Duplicate credential id with a valid attestation for that id requires the
    // signed registration; insert a conflicting row first instead.
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO webauthn_credentials
         (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at)
       VALUES ((SELECT id FROM users LIMIT 1), ?, 'key', -7, 0, 'internal', 'Conflict', NULL, 0, ?)`
    ).run(reg2.credentialId, now);
    const dup = await req(
      'POST',
      '/api/passkeys/register/verify',
      { challengeId: opt3Data.challengeId, response: serializeRegistration(reg2), name: 'Second' },
      { cookie }
    );
    expect(dup.status).toBe(409);
    expect((await body(dup)).error.code).toBe('CREDENTIAL_EXISTS');
    void dupReg;
  });

  test('register/options returns MIGRATION_REQUIRED while data migration is pending', async () => {
    const { db, req } = setup();
    const setupRes = await setupAccount(req);
    db.query("UPDATE app_meta SET value = 'pending' WHERE key = 'data_migration'").run();
    const res = await req(
      'POST',
      '/api/passkeys/register/options',
      { currentPassword: 'test-passphrase-2026' },
      { cookie: setupRes.cookie }
    );
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('MIGRATION_REQUIRED');
  });
});

describe('passkey management, step-up and sensitive actions', () => {
  test('step-up token is single-use and bound to session; recovery session satisfies for 10 minutes', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth);
    const loginRes = await doPasskeyLogin(req, auth, seeded.credentialId);
    const cookieA = cookieFrom(loginRes);
    const loginResB = await doPasskeyLogin(req, auth, seeded.credentialId);
    const cookieB = cookieFrom(loginResB);

    const token = await stepUpToken(req, cookieA, auth, seeded.credentialId);
    const regenA = await req(
      'POST',
      '/api/passkeys/recovery-codes/regenerate',
      { stepUpToken: token },
      { cookie: cookieA }
    );
    expect(regenA.status).toBe(200);
    const regeneratedCodes = (await body(regenA)).data.recoveryCodes;
    expect(regeneratedCodes).toHaveLength(10);
    const reuse = await req(
      'POST',
      '/api/passkeys/recovery-codes/regenerate',
      { stepUpToken: token },
      { cookie: cookieA }
    );
    expect(reuse.status).toBe(403);
    expect((await body(reuse)).error.code).toBe('STEP_UP_REQUIRED');

    const tokenForSessionB = await stepUpToken(req, cookieB, auth, seeded.credentialId);
    const wrongSession = await req(
      'POST',
      '/api/passkeys/recovery-codes/regenerate',
      { stepUpToken: tokenForSessionB },
      { cookie: cookieA }
    );
    expect(wrongSession.status).toBe(403);
    expect((await body(wrongSession)).error.code).toBe('STEP_UP_REQUIRED');

    const recovery = await req('POST', '/api/session/recovery/login', {
      code: regeneratedCodes[0],
    });
    expect(recovery.status).toBe(200);
    const recoveryCookie = cookieFrom(recovery);
    const regenRecovery = await req(
      'POST',
      '/api/passkeys/recovery-codes/regenerate',
      {},
      { cookie: recoveryCookie }
    );
    expect(regenRecovery.status).toBe(200);
    expect((await body(regenRecovery)).data.recoveryCodes).toHaveLength(10);

    db.query("UPDATE sessions SET created_at = ? WHERE token_hash IN (SELECT token_hash FROM sessions)").run(
      new Date(Date.now() - 700000).toISOString()
    );
    const expiredRecovery = await req(
      'POST',
      '/api/passkeys/recovery-codes/regenerate',
      {},
      { cookie: recoveryCookie }
    );
    expect(expiredRecovery.status).toBe(403);
    expect((await body(expiredRecovery)).error.code).toBe('STEP_UP_REQUIRED');
    void cookieA;
  });

  test('GET /api/passkeys lists metadata without secrets; non-last delete validates ids/shape and keeps passkey mode', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth, { name: 'Laptop' });
    const recovery = await req('POST', '/api/session/recovery/login', {
      code: seeded.recoveryCodes[0],
    });
    const cookie = cookieFrom(recovery);

    let list = (await body(await req('GET', '/api/passkeys', undefined, { cookie }))).data;
    expect(list.authMode).toBe('passkey');
    expect(list.total).toBe(1);
    expect(list.recoveryCodesRemaining).toBe(9);
    expect(list.items[0]).toMatchObject({ name: 'Laptop', transports: 'internal', backedUp: false });
    expect(list.items[0].lastUsedAt).toBeNull();
    expect(list.items[0]).not.toHaveProperty('credentialId');
    expect(list.items[0]).not.toHaveProperty('publicKey');
    expect(JSON.stringify(list)).not.toContain(seeded.credentialId);

    // Last-passkey request shape requires newPassword.
    const missingNewPassword = await req(
      'DELETE',
      '/api/passkeys/' + seeded.credentialRowId,
      {},
      { cookie }
    );
    expect(missingNewPassword.status).toBe(422);
    expect((await body(missingNewPassword)).error).toEqual({
      code: 'INVALID_REQUEST',
      message: 'newPassword is required to remove the last passkey.',
    });
    const shortNewPassword = await req(
      'DELETE',
      '/api/passkeys/' + seeded.credentialRowId,
      { newPassword: 'a'.repeat(14) },
      { cookie }
    );
    expect(shortNewPassword.status).toBe(422);
    expect((await body(shortNewPassword)).error.code).toBe('INVALID_PASSWORD');
    const blockedNewPassword = await req(
      'DELETE',
      '/api/passkeys/' + seeded.credentialRowId,
      { newPassword: 'passwordpassword' },
      { cookie }
    );
    expect(blockedNewPassword.status).toBe(422);
    expect((await body(blockedNewPassword)).error.code).toBe('PASSWORD_BLOCKED');
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(1);

    expect((await req('DELETE', '/api/passkeys/abc', {}, { cookie })).status).toBe(422);
    expect((await body(await req('DELETE', '/api/passkeys/0', {}, { cookie }))).error.code).toBe('INVALID_PASSKEY_ID');
    const unknown = await req('DELETE', '/api/passkeys/999', {}, { cookie });
    expect(unknown.status).toBe(404);
    expect((await body(unknown)).error.code).toBe('PASSKEY_NOT_FOUND');

    // Add a second passkey using the recovery session grant (no token needed).
    const opt1 = await req('POST', '/api/passkeys/register/options', {}, { cookie });
    expect(opt1.status).toBe(200);
    const opt1Data = (await body(opt1)).data;
    const reg2 = auth.register({
      challenge: opt1Data.publicKey.challenge,
      userHandle: opt1Data.publicKey.user.id,
      rpId: RP_ID,
      origin: ORIGIN,
      name: 'Phone',
    });
    const add2 = await req(
      'POST',
      '/api/passkeys/register/verify',
      { challengeId: opt1Data.challengeId, response: serializeRegistration(reg2), name: 'Phone' },
      { cookie }
    );
    expect(add2.status).toBe(200);
    const add2Data = (await body(add2)).data;
    expect(add2Data.authMode).toBe('passkey');
    expect(add2Data.recoveryCodes).toBeUndefined();
    expect(add2Data.credential.name).toBe('Phone');

    list = (await body(await req('GET', '/api/passkeys', undefined, { cookie }))).data;
    expect(list.total).toBe(2);

    const withNewPassword = await req(
      'DELETE',
      '/api/passkeys/' + seeded.credentialRowId,
      { newPassword: 'new-passphrase-2026' },
      { cookie }
    );
    expect(withNewPassword.status).toBe(422);
    expect((await body(withNewPassword)).error.code).toBe('INVALID_REQUEST');

    const removed = await req(
      'DELETE',
      '/api/passkeys/' + seeded.credentialRowId,
      { stepUpToken: undefined },
      { cookie }
    );
    // recovery session satisfies step-up; undefined stepUpToken is omitted.
    expect(removed.status).toBe(200);
    expect((await body(removed)).data).toEqual({
      id: seeded.credentialRowId,
      deleted: true,
      authMode: 'passkey',
    });
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(1);

    const legacy = setup();
    await setupAccount(legacy.req);
    const legacyCookie = cookieFrom(
      await legacy.req('POST', '/api/session/login', {
        email: 'me@example.com',
        password: 'test-passphrase-2026',
      })
    );
    const legacyList = (await body(await legacy.req('GET', '/api/passkeys', undefined, { cookie: legacyCookie }))).data;
    expect(legacyList).toEqual({
      items: [],
      total: 0,
      authMode: 'password',
      recoveryCodesRemaining: 0,
    });
    const legacyRegen = await legacy.req(
      'POST',
      '/api/passkeys/recovery-codes/regenerate',
      {},
      { cookie: legacyCookie }
    );
    expect(legacyRegen.status).toBe(409);
    expect((await body(legacyRegen)).error.code).toBe('PASSKEY_REQUIRED');
  });

  test('removing the last passkey requires policy-valid newPassword + step-up and reverts to password sign-in', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth, { name: 'Only' });
    const loginRes = await doPasskeyLogin(req, auth, seeded.credentialId);
    expect(loginRes.status).toBe(200);
    const cookie = cookieFrom(loginRes);
    const other = createSession(db, seeded.user.id, 'Other Browser');
    db.query("UPDATE users SET failed_login_attempts = 3, locked_until = ? WHERE id = ?").run(
      new Date(Date.now() + 300000).toISOString(),
      seeded.user.id
    );
    const url = '/api/passkeys/' + seeded.credentialRowId;

    const missing = await req('DELETE', url, {}, { cookie });
    expect(missing.status).toBe(422);
    expect((await body(missing)).error).toEqual({
      code: 'INVALID_REQUEST',
      message: 'newPassword is required to remove the last passkey.',
    });
    const short = await req('DELETE', url, { newPassword: 'a'.repeat(14) }, { cookie });
    expect(short.status).toBe(422);
    expect((await body(short)).error.code).toBe('INVALID_PASSWORD');
    const blocked = await req('DELETE', url, { newPassword: 'passwordpassword' }, { cookie });
    expect(blocked.status).toBe(422);
    expect((await body(blocked)).error.code).toBe('PASSWORD_BLOCKED');
    const extraKey = await req(
      'DELETE',
      url,
      { newPassword: 'new-passphrase-2026', extra: true },
      { cookie }
    );
    expect(extraKey.status).toBe(422);
    expect((await body(extraKey)).error.code).toBe('INVALID_REQUEST');

    const noStepUp = await req(
      'DELETE',
      url,
      { newPassword: 'new-passphrase-2026' },
      { cookie }
    );
    expect(noStepUp.status).toBe(403);
    expect((await body(noStepUp)).error.code).toBe('STEP_UP_REQUIRED');
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(1);

    const token = await stepUpToken(req, cookie, auth, seeded.credentialId);
    const res = await req(
      'DELETE',
      url,
      { newPassword: 'new-passphrase-2026', stepUpToken: token },
      { cookie }
    );
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({
      id: seeded.credentialRowId,
      deleted: true,
      authMode: 'password',
    });
    const userRow = db.query('SELECT * FROM users WHERE id = ?').get(seeded.user.id);
    expect(userRow.password_hash).toMatch(/^\$argon2/);
    expect(userRow.password_hash).not.toBe('new-passphrase-2026');
    expect(userRow.failed_login_attempts).toBe(0);
    expect(userRow.locked_until).toBeNull();
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM recovery_codes').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(seeded.user.id).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(other.id).c).toBe(0);

    const sessionData = (await body(await req('GET', '/api/session', undefined, { cookie }))).data;
    expect(sessionData.authMode).toBe('password');
    expect(sessionData.authenticated).toBe(true);

    const oldPw = await req('POST', '/api/session/login', {
      email: 'pk@example.com',
      password: 'old-password-whatever',
    });
    expect(oldPw.status).toBe(401);
    const login = await req('POST', '/api/session/login', {
      email: 'pk@example.com',
      password: 'new-passphrase-2026',
    });
    expect(login.status).toBe(200);
    expect((await body(login)).data.authMode).toBe('password');

    const optInAgain = await req(
      'POST',
      '/api/passkeys/register/options',
      { currentPassword: 'new-passphrase-2026' },
      { cookie }
    );
    expect(optInAgain.status).toBe(200);
    expect((await body(optInAgain)).data.challengeId).toMatch(/^[0-9a-f]{32}$/);
  });

  test('removing the last passkey conflicts with a concurrent credential-set change', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth, { name: 'Only' });
    const loginRes = await doPasskeyLogin(req, auth, seeded.credentialId);
    const cookie = cookieFrom(loginRes);
    const token = await stepUpToken(req, cookie, auth, seeded.credentialId);
    const pending = req(
      'DELETE',
      '/api/passkeys/' + seeded.credentialRowId,
      { newPassword: 'new-passphrase-2026', stepUpToken: token },
      { cookie }
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    db.query(
      `INSERT INTO webauthn_credentials
         (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at)
       VALUES (?, 'concurrent-credential-id', 'key', -7, 0, 'internal', 'Concurrent', NULL, 0, ?)`
    ).run(seeded.user.id, new Date().toISOString());
    const res = await pending;
    expect(res.status).toBe(409);
    expect((await body(res)).error).toEqual({
      code: 'PASSKEY_CONFLICT',
      message: 'Passkeys changed. Refresh and try again.',
    });
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials WHERE id = ?').get(seeded.credentialRowId).c).toBe(1);
  });

  test('recovery-code regeneration invalidates old codes', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth);
    const recovery = await req('POST', '/api/session/recovery/login', {
      code: seeded.recoveryCodes[0],
    });
    const cookie = cookieFrom(recovery);
    const regen = await req(
      'POST',
      '/api/passkeys/recovery-codes/regenerate',
      {},
      { cookie }
    );
    expect(regen.status).toBe(200);
    const codes = (await body(regen)).data.recoveryCodes;
    expect(codes).toHaveLength(10);
    const oldUnused = await req('POST', '/api/session/recovery/login', {
      code: seeded.recoveryCodes[1],
    });
    expect(oldUnused.status).toBe(401);
    const newCode = await req('POST', '/api/session/recovery/login', { code: codes[0] });
    expect(newCode.status).toBe(200);
    expect((await body(newCode)).data.recoveryCodesRemaining).toBe(9);
  });

  test('passkey account password change uses step-up and keeps password_hash empty; legacy payload rejected', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth);
    const recovery = await req('POST', '/api/session/recovery/login', {
      code: seeded.recoveryCodes[0],
    });
    const cookie = cookieFrom(recovery);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie });
    // another session to revoke
    const other = await doPasskeyLogin(req, auth, seeded.credentialId);
    const otherCookie = cookieFrom(other);

    const nextVault = vaultEnvelope(4);
    const changed = await req(
      'POST',
      '/api/account/password',
      { vault: nextVault },
      { cookie }
    );
    expect(changed.status).toBe(200);
    expect((await body(changed)).data).toEqual({ changed: true });
    const vaultRow = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(seeded.user.id);
    expect(vaultRow.salt).toBe(nextVault.salt);
    expect(db.query('SELECT password_hash FROM users WHERE id = ?').get(seeded.user.id).password_hash).toBe('');
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(200);
    expect((await req('GET', '/api/records', undefined, { cookie: otherCookie })).status).toBe(401);

    const legacyPayload = await req(
      'POST',
      '/api/account/password',
      { currentPassword: 'x', newPassword: 'new-password-456', vault: vaultEnvelope(5) },
      { cookie }
    );
    expect(legacyPayload.status).toBe(422);
    expect((await body(legacyPayload)).error.code).toBe('INVALID_REQUEST');

    const normalCookie = cookieFrom(await doPasskeyLogin(req, auth, seeded.credentialId));
    const missingStep = await req(
      'POST',
      '/api/account/password',
      { vault: vaultEnvelope(5) },
      { cookie: normalCookie }
    );
    expect(missingStep.status).toBe(403);
    expect((await body(missingStep)).error.code).toBe('STEP_UP_REQUIRED');
    const token = await stepUpToken(req, normalCookie, auth, seeded.credentialId);
    const withToken = await req(
      'POST',
      '/api/account/password',
      { vault: vaultEnvelope(6), stepUpToken: token },
      { cookie: normalCookie }
    );
    expect(withToken.status).toBe(200);

    // Legacy account payload still follows 021.
    const legacy = setup();
    const l = await setupAccount(legacy.req);
    await legacy.req('PUT', '/api/vault', vaultEnvelope(1), { cookie: l.cookie });
    const legacyChange = await legacy.req(
      'POST',
      '/api/account/password',
      { currentPassword: 'test-passphrase-2026', newPassword: 'new-password-456', vault: vaultEnvelope(7) },
      { cookie: l.cookie }
    );
    expect(legacyChange.status).toBe(200);
  });

  test('passkey account delete requires step-up and removes all rows; legacy password unchanged', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth);
    const recovery = await req('POST', '/api/session/recovery/login', {
      code: seeded.recoveryCodes[0],
    });
    const cookie = cookieFrom(recovery);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie });
    await req(
      'PUT',
      '/api/records/0123456789abcdef0123456789abcdef',
      { iv: b64(12, 2), ciphertext: b64(48, 3) },
      { cookie }
    );
    const wrongBody = await req('POST', '/api/account/delete', { password: 'x' }, { cookie });
    expect(wrongBody.status).toBe(422);
    expect((await body(wrongBody)).error.code).toBe('INVALID_REQUEST');
    const res = await req('POST', '/api/account/delete', {}, { cookie });
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_challenges').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM recovery_codes').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
  });

  test('passkey vault reset is authenticated + step-up, keeps account/credentials/recovery codes', async () => {
    const { db, req } = setup();
    const auth = newAuthenticator();
    const seeded = seedPasskeyAccount(db, auth);
    const recovery = await req('POST', '/api/session/recovery/login', {
      code: seeded.recoveryCodes[0],
    });
    const cookie = cookieFrom(recovery);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie });
    await req(
      'PUT',
      '/api/records/0123456789abcdef0123456789abcdef',
      { iv: b64(12, 2), ciphertext: b64(48, 3) },
      { cookie }
    );

    const publicReset = await req('POST', '/api/vault/reset', {
      email: 'pk@example.com',
      password: 'test-passphrase-2026',
    });
    expect(publicReset.status).toBe(401);
    expect((await body(publicReset)).error).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });

    const unauthenticated = await req('POST', '/api/vault/reset/passkey', {});
    expect(unauthenticated.status).toBe(401);

    const res = await req('POST', '/api/vault/reset/passkey', {}, { cookie });
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM recovery_codes WHERE used_at IS NULL').get().c).toBe(9);
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(401);

    const legacy = setup();
    const l = await setupAccount(legacy.req);
    await legacy.req('PUT', '/api/vault', vaultEnvelope(1), { cookie: l.cookie });
    const legacyPasskeyReset = await legacy.req(
      'POST',
      '/api/vault/reset/passkey',
      {},
      { cookie: l.cookie }
    );
    expect(legacyPasskeyReset.status).toBe(409);
    expect((await body(legacyPasskeyReset)).error.code).toBe('PASSKEY_REQUIRED');
  });
});
