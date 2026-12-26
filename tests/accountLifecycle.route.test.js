import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { createSession, hashPassword } from '../src/server/services/auth.js';
import { generateRecoveryCodes } from '../src/server/services/recovery-codes.js';
import { encodeBase64Url } from '../src/server/services/webauthn.js';
import { createSoftAuthenticator, serializeAssertion } from './helpers/webauthn.js';
import { seedAuth, seedUser } from './helpers/auth.js';

const PASSWORD = 'test-passphrase-2026';
const b64 = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64');

function setup(options = {}) {
  const db = openDatabase(':memory:');
  const fetch = createFetchHandler(db, {
    requestLimits: { enabled: false },
    ...options,
  });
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
  return { db, req, fetch };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

async function seedPasskey(db, email, opts = {}) {
  const auth = createSoftAuthenticator({ origin: 'http://localhost', rpId: 'localhost' });
  const handleBytes = new Uint8Array(16);
  crypto.getRandomValues(handleBytes);
  const userHandle = encodeBase64Url(handleBytes);
  const user = seedUser(db, {
    email,
    passwordHash: '',
    status: opts.status || 'active',
  });
  db.query(
    "UPDATE users SET password_hash = '', webauthn_user_handle = ?, status = ? WHERE id = ?"
  ).run(userHandle, opts.status || 'active', user.id);
  const reg = auth.register({
    challenge: encodeBase64Url(new Uint8Array(32)),
    userHandle,
    rpId: 'localhost',
    origin: 'http://localhost',
    name: 'Passkey',
    email,
  });
  db.query(
    `INSERT INTO webauthn_credentials
       (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at, last_used_at)
     VALUES (?, ?, ?, ?, 0, 'internal', 'Passkey', ?, 0, ?, NULL)`
  ).run(
    user.id,
    reg.credentialId,
    encodeBase64Url(reg.publicKeyCoseBytes),
    reg.alg,
    reg.aaguid,
    new Date().toISOString()
  );
  return { user: db.query('SELECT * FROM users WHERE id = ?').get(user.id), auth, reg, userHandle };
}

describe('suspended accounts and passkey/recovery lifecycle', () => {
  test('suspended password account: correct password is 403 ACCOUNT_SUSPENDED, wrong stays 401, old sessions are rejected', async () => {
    const { db, req } = setup();
    const passwordHash = await hashPassword(PASSWORD);
    const active = seedAuth(db, { email: 'alice@example.com', passwordHash });
    const auth = seedAuth(db, { email: 'bob@example.com', passwordHash });
    const sessionCountBefore = db.query('SELECT COUNT(*) AS c FROM sessions').get().c;

    db.query("UPDATE users SET status = 'suspended', suspended_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      auth.userId
    );
    // Existing session is rejected immediately by the gate.
    let res = await req('GET', '/api/records', undefined, { cookie: auth.cookie });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');

    // Wrong password stays generic 401.
    res = await req('POST', '/api/session/login', {
      email: 'bob@example.com',
      password: 'wrong-passphrase-2026',
    });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('INVALID_CREDENTIALS');

    // Correct password returns 403 ACCOUNT_SUSPENDED and creates no session.
    const bobSessionsBefore = db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(auth.userId).c;
    res = await req('POST', '/api/session/login', {
      email: 'bob@example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error).toEqual({
      code: 'ACCOUNT_SUSPENDED',
      message: 'This account has been suspended.',
    });
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(auth.userId).c).toBe(bobSessionsBefore);

    // The other account is unaffected.
    expect((await req('GET', '/api/records', undefined, { cookie: active.cookie })).status).toBe(200);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(sessionCountBefore);
  });

  test('vault reset for a suspended account returns 403 and deletes nothing', async () => {
    const { db, req } = setup();
    const passwordHash = await hashPassword(PASSWORD);
    const auth = seedAuth(db, { email: 'bob@example.com', passwordHash });
    await req('PUT', '/api/vault', {
      version: 3,
      alg: 'AES-GCM',
      kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256',
      iterations: 650000,
      salt: b64(16, 1),
      iv: b64(12, 2),
      ciphertext: b64(48, 3),
    }, { cookie: auth.cookie });
    db.query("UPDATE users SET status = 'suspended' WHERE id = ?").run(auth.userId);
    const res = await req('POST', '/api/vault/reset', {
      email: 'bob@example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('ACCOUNT_SUSPENDED');
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(auth.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(auth.userId).c).toBe(1);
  });

  test('passkey options require email, hide unknown/no-passkey differences, reject suspended accounts and bind challenges to the account', async () => {
    const { db, req } = setup();
    const hash = await hashPassword(PASSWORD);
    seedUser(db, { email: 'password-only@example.com', passwordHash: hash });
    const a = await seedPasskey(db, 'a@example.com');
    const b = await seedPasskey(db, 'b@example.com');
    const suspended = await seedPasskey(db, 'suspended@example.com', { status: 'suspended' });

    let res = await req('POST', '/api/session/passkey/options', {});
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_EMAIL');

    const unknown = await req('POST', '/api/session/passkey/options', {
      email: 'nobody@example.com',
    });
    const noPasskey = await req('POST', '/api/session/passkey/options', {
      email: 'password-only@example.com',
    });
    expect(unknown.status).toBe(409);
    expect(noPasskey.status).toBe(409);
    const unknownError = (await body(unknown)).error;
    const noPasskeyError = (await body(noPasskey)).error;
    expect(unknownError).toEqual({
      code: 'PASSKEY_NOT_CONFIGURED',
      message: 'No passkey is configured for this account.',
    });
    expect(noPasskeyError).toEqual(unknownError);

    res = await req('POST', '/api/session/passkey/options', { email: 'suspended@example.com' });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('ACCOUNT_SUSPENDED');
    void suspended;

    const optionsA = await body(await req('POST', '/api/session/passkey/options', { email: 'a@example.com' }));
    expect(optionsA.data.publicKey.allowCredentials.map((c) => c.id)).toEqual([a.reg.credentialId]);

    // B's credential cannot verify A's challenge.
    const assertionB = b.auth.assert({
      credentialId: b.reg.credentialId,
      challenge: optionsA.data.publicKey.challenge,
      rpId: 'localhost',
      origin: 'http://localhost',
    });
    res = await req('POST', '/api/session/passkey/verify', {
      challengeId: optionsA.data.challengeId,
      response: serializeAssertion(assertionB),
    });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('PASSKEY_VERIFICATION_FAILED');
  });

  test('recovery login looks up codes globally by code_id, signs in only that account and does not burn suspended codes', async () => {
    const { db, req } = setup();
    const a = await seedPasskey(db, 'a@example.com');
    const b = await seedPasskey(db, 'b@example.com');
    const codesA = generateRecoveryCodes(db, a.user.id);
    const codesB = generateRecoveryCodes(db, b.user.id);

    // A valid recovery code signs in account A only.
    let res = await req('POST', '/api/session/recovery/login', { code: codesA[0] });
    expect(res.status).toBe(200);
    const loginData = (await body(res)).data;
    expect(loginData.user.id).toBe(a.user.id);
    expect(loginData.user.email).toBe('a@example.com');
    expect(loginData.recoveryCodesRemaining).toBe(9);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(b.user.id).c).toBe(0);

    // Suspended account returns ACCOUNT_SUSPENDED without consuming its code.
    db.query("UPDATE users SET status = 'suspended' WHERE id = ?").run(b.user.id);
    const codeB = codesB[0];
    const normalizedB = codeB.replace(/-/g, '');
    res = await req('POST', '/api/session/recovery/login', { code: codeB });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('ACCOUNT_SUSPENDED');
    const codeRow = db
      .query('SELECT used_at FROM recovery_codes WHERE user_id = ? AND code_id = ?')
      .get(b.user.id, normalizedB.slice(0, 8));
    expect(codeRow.used_at).toBeNull();

    // Unsuspend restores access and the same code still works once.
    db.query("UPDATE users SET status = 'active', suspended_at = NULL WHERE id = ?").run(b.user.id);
    res = await req('POST', '/api/session/recovery/login', { code: codeB });
    expect(res.status).toBe(200);
    expect((await body(res)).data.user.id).toBe(b.user.id);
    res = await req('POST', '/api/session/recovery/login', { code: codeB });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('INVALID_RECOVERY_CODE');
  });

  test('login and POST /api/session/activity update users.last_active_at; GET /api/session does not', async () => {
    const { db, req } = setup();
    const passwordHash = await hashPassword(PASSWORD);
    const auth = seedAuth(db, { email: 'alice@example.com', passwordHash });
    const old = '2026-01-01T00:00:00.000Z';
    db.query('UPDATE users SET last_active_at = ? WHERE id = ?').run(old, auth.userId);

    let res = await req('GET', '/api/session', undefined, { cookie: auth.cookie });
    expect(res.status).toBe(200);
    expect(db.query('SELECT last_active_at FROM users WHERE id = ?').get(auth.userId).last_active_at).toBe(old);

    const activityAt = new Date().toISOString();
    res = await req('POST', '/api/session/activity', undefined, { cookie: auth.cookie });
    expect(res.status).toBe(200);
    const afterActivity = db.query('SELECT last_active_at FROM users WHERE id = ?').get(auth.userId).last_active_at;
    expect(Date.parse(afterActivity)).toBeGreaterThanOrEqual(Date.parse(activityAt));

    db.query('UPDATE users SET last_active_at = ? WHERE id = ?').run(old, auth.userId);
    res = await req('POST', '/api/session/login', {
      email: 'alice@example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    const afterLogin = db.query('SELECT last_active_at FROM users WHERE id = ?').get(auth.userId).last_active_at;
    expect(Date.parse(afterLogin)).toBeGreaterThan(Date.parse(old));
    void createSession;
  });

  test('GET /api/session per-account flags stay independent', async () => {
    const { db, req } = setup();
    const passwordHash = await hashPassword(PASSWORD);
    const a = seedAuth(db, { email: 'a@example.com', passwordHash });
    const b = seedAuth(db, { email: 'b@example.com', passwordHash });
    await req('PUT', '/api/vault', {
      version: 3,
      alg: 'AES-GCM',
      kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256',
      iterations: 650000,
      salt: b64(16, 1),
      iv: b64(12, 2),
      ciphertext: b64(48, 3),
    }, { cookie: a.cookie });
    await req('PUT', '/api/account/idle-timeout', { minutes: 60 }, { cookie: a.cookie });

    const sessionA = (await body(await req('GET', '/api/session', undefined, { cookie: a.cookie }))).data;
    const sessionB = (await body(await req('GET', '/api/session', undefined, { cookie: b.cookie }))).data;
    expect(sessionA.vaultExists).toBe(true);
    expect(sessionA.idleTimeoutMinutes).toBe(60);
    expect(sessionA.authMode).toBe('password');
    expect(sessionB.vaultExists).toBe(false);
    expect(sessionB.idleTimeoutMinutes).toBe(30);
    expect(sessionB.authMode).toBe('password');
    expect((await body(await req('GET', '/api/session'))).data).toMatchObject({
      authenticated: false,
      vaultExists: false,
      migrationRequired: false,
      authMode: null,
      user: null,
    });
  });
});
