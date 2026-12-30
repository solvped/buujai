import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { createSession, hashPassword } from '../src/server/services/auth.js';
import { generateRecoveryCodes } from '../src/server/services/recovery-codes.js';
import { seedAuth } from './helpers/auth.js';

const PASSWORD = 'test-passphrase-2026';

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

function cookieFrom(res) {
  const header = res.headers.get('set-cookie');
  return header ? header.split(';')[0] : null;
}

const b64 = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64');
const rid = (ch) => ch.repeat(32);
const IV = b64(12, 2);

function vaultEnvelope(marker) {
  return {
    version: 3,
    alg: 'AES-GCM',
    kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256',
    iterations: 650000,
    salt: b64(16, marker),
    iv: b64(12, marker + 1),
    ciphertext: b64(48, marker + 2),
  };
}

async function twoAccounts(db) {
  const passwordHash = await hashPassword(PASSWORD);
  const a = seedAuth(db, { email: 'a@example.com', passwordHash });
  const b = seedAuth(db, { email: 'b@example.com', passwordHash });
  return { a, b };
}

function insertCredential(db, userId, credentialId) {
  const now = new Date().toISOString();
  const res = db
    .query(
      `INSERT INTO webauthn_credentials
         (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at, last_used_at)
       VALUES (?, ?, 'pubkey', -7, 0, 'internal', 'Passkey', NULL, 0, ?, NULL)`
    )
    .run(userId, credentialId, now);
  return Number(res.lastInsertRowid);
}

describe('cross-account isolation (hard gate)', () => {
  test('records list, cursor pagination, get/put/delete and batch are owner-scoped', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    const a1 = rid('1');
    const a2 = rid('2');
    const b1 = rid('3');
    const b2 = rid('4');
    for (const [cookie, id, fill] of [
      [a.cookie, a1, 10],
      [a.cookie, a2, 11],
      [b.cookie, b1, 20],
      [b.cookie, b2, 21],
    ]) {
      const res = await req('PUT', '/api/records/' + id, { iv: IV, ciphertext: b64(20, fill) }, { cookie });
      expect(res.status).toBe(200);
    }

    let data = (await body(await req('GET', '/api/records?limit=1', undefined, { cookie: a.cookie }))).data;
    expect(data.items.map((i) => i.id)).toEqual([a1]);
    expect(data.nextCursor).toBe(a1);
    data = (
      await body(await req('GET', '/api/records?limit=1&cursor=' + a1, undefined, { cookie: a.cookie }))
    ).data;
    expect(data.items.map((i) => i.id)).toEqual([a2]);
    expect(data.nextCursor).toBeNull();
    data = (await body(await req('GET', '/api/records', undefined, { cookie: b.cookie }))).data;
    expect(data.items.map((i) => i.id)).toEqual([b1, b2]);
    for (const item of data.items) {
      expect(item.id).not.toBe(a1);
      expect(item.id).not.toBe(a2);
    }

    // GET another account's record is 404.
    let res = await req('GET', '/api/records/' + a1, undefined, { cookie: b.cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('RECORD_NOT_FOUND');

    // PUT of A's id by B does not change A's row and writes only B's own row.
    const aRowBefore = db.query('SELECT * FROM encrypted_records WHERE user_id = ? AND id = ?').get(a.userId, a1);
    res = await req('PUT', '/api/records/' + a1, { iv: IV, ciphertext: b64(20, 30) }, { cookie: b.cookie });
    expect(res.status).toBe(200);
    const aRowAfter = db.query('SELECT * FROM encrypted_records WHERE user_id = ? AND id = ?').get(a.userId, a1);
    expect(aRowAfter).toEqual(aRowBefore);
    const bRow = db.query('SELECT * FROM encrypted_records WHERE user_id = ? AND id = ?').get(b.userId, a1);
    expect(bRow.ciphertext).toBe(b64(20, 30));

    // DELETE of A's id by B is a 204 no-op for A.
    res = await req('DELETE', '/api/records/' + a1, undefined, { cookie: b.cookie });
    expect(res.status).toBe(204);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ? AND id = ?').get(a.userId, a1).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ? AND id = ?').get(b.userId, a1).c).toBe(0);

    // Batch deletes/upserts only B's rows and reports B's affected count.
    res = await req(
      'POST',
      '/api/records/batch',
      {
        puts: [{ id: rid('5'), iv: IV, ciphertext: b64(20, 31) }],
        deletes: [b2, a2, b1],
      },
      { cookie: b.cookie }
    );
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ put: 1, deleted: 2 });
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ? AND id = ?').get(a.userId, a2).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ? AND id = ?').get(b.userId, rid('5')).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(a.userId).c).toBe(2);
  });

  test('the same 32-hex record id can exist independently in two accounts', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    const id = rid('e');
    await req('PUT', '/api/records/' + id, { iv: IV, ciphertext: b64(20, 40) }, { cookie: a.cookie });
    await req('PUT', '/api/records/' + id, { iv: IV, ciphertext: b64(20, 41) }, { cookie: b.cookie });

    expect((await body(await req('GET', '/api/records/' + id, undefined, { cookie: a.cookie }))).data.ciphertext).toBe(b64(20, 40));
    expect((await body(await req('GET', '/api/records/' + id, undefined, { cookie: b.cookie }))).data.ciphertext).toBe(b64(20, 41));

    await req('PUT', '/api/records/' + id, { iv: IV, ciphertext: b64(20, 42) }, { cookie: b.cookie });
    expect((await body(await req('GET', '/api/records/' + id, undefined, { cookie: a.cookie }))).data.ciphertext).toBe(b64(20, 40));
    expect((await body(await req('GET', '/api/records/' + id, undefined, { cookie: b.cookie }))).data.ciphertext).toBe(b64(20, 42));

    await req('DELETE', '/api/records/' + id, undefined, { cookie: b.cookie });
    expect((await req('GET', '/api/records/' + id, undefined, { cookie: a.cookie })).status).toBe(200);
    expect((await req('GET', '/api/records/' + id, undefined, { cookie: b.cookie })).status).toBe(404);
  });

  test('vault GET/PUT are per account and never touch the other account envelope', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    const vaultA = vaultEnvelope(1);
    const vaultB = vaultEnvelope(2);
    const vaultB2 = vaultEnvelope(5);
    expect((await req('PUT', '/api/vault', vaultA, { cookie: a.cookie })).status).toBe(200);
    expect((await req('PUT', '/api/vault', vaultB, { cookie: b.cookie })).status).toBe(200);

    expect((await body(await req('GET', '/api/vault', undefined, { cookie: a.cookie }))).data.ciphertext).toBe(vaultA.ciphertext);
    expect((await body(await req('GET', '/api/vault', undefined, { cookie: b.cookie }))).data.ciphertext).toBe(vaultB.ciphertext);

    const aRowBefore = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(a.userId);
    expect((await req('PUT', '/api/vault', vaultB2, { cookie: b.cookie })).status).toBe(200);
    expect(db.query('SELECT * FROM data_vault WHERE user_id = ?').get(a.userId)).toEqual(aRowBefore);
    expect(db.query('SELECT * FROM data_vault WHERE user_id = ?').get(b.userId).ciphertext).toBe(vaultB2.ciphertext);
    expect((await body(await req('GET', '/api/vault', undefined, { cookie: a.cookie }))).data.ciphertext).toBe(vaultA.ciphertext);
  });

  test('password-confirmed vault reset affects only the matching account', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie: a.cookie });
    await req('PUT', '/api/vault', vaultEnvelope(2), { cookie: b.cookie });
    await req('PUT', '/api/records/' + rid('a'), { iv: IV, ciphertext: b64(20, 3) }, { cookie: a.cookie });
    await req('PUT', '/api/records/' + rid('b'), { iv: IV, ciphertext: b64(20, 4) }, { cookie: b.cookie });

    const res = await req('POST', '/api/vault/reset', { email: 'b@example.com', password: PASSWORD });
    expect(res.status).toBe(204);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect((await req('GET', '/api/records', undefined, { cookie: b.cookie })).status).toBe(401);

    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(a.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(a.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(a.userId).c).toBe(1);
    expect((await req('GET', '/api/records', undefined, { cookie: a.cookie })).status).toBe(200);
    expect((await req('GET', '/api/vault', undefined, { cookie: a.cookie })).status).toBe(200);
  });

  test('passkey vault reset affects only the authenticated account', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    db.query("UPDATE users SET password_hash = '' WHERE id = ?").run(b.userId);
    insertCredential(db, b.userId, 'b-cred');
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie: a.cookie });
    await req('PUT', '/api/vault', vaultEnvelope(2), { cookie: b.cookie });
    await req('PUT', '/api/records/' + rid('a'), { iv: IV, ciphertext: b64(20, 3) }, { cookie: a.cookie });
    await req('PUT', '/api/records/' + rid('b'), { iv: IV, ciphertext: b64(20, 4) }, { cookie: b.cookie });
    const recoverySession = createSession(db, b.userId, 'Recovery Browser', { recoveryLogin: true });

    const res = await req(
      'POST',
      '/api/vault/reset/passkey',
      {},
      { cookie: 'buujai_session=' + recoverySession.token }
    );
    expect(res.status).toBe(204);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(a.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(a.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(a.userId).c).toBe(1);
    expect((await req('GET', '/api/records', undefined, { cookie: a.cookie })).status).toBe(200);
  });

  test('account password change by B rewraps/revokes only B state', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie: a.cookie });
    await req('PUT', '/api/vault', vaultEnvelope(2), { cookie: b.cookie });
    const otherLogin = await req('POST', '/api/session/login', {
      email: 'b@example.com',
      password: PASSWORD,
    });
    expect(otherLogin.status).toBe(200);
    const otherBCookie = cookieFrom(otherLogin);
    const aVaultBefore = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(a.userId);
    const aHashBefore = db.query('SELECT password_hash FROM users WHERE id = ?').get(a.userId).password_hash;
    const aSessionsBefore = db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY id').all(a.userId);

    const newVault = vaultEnvelope(6);
    const res = await req(
      'POST',
      '/api/account/password',
      { currentPassword: PASSWORD, newPassword: 'new-password-456', vault: newVault },
      { cookie: b.cookie }
    );
    expect(res.status).toBe(200);
    expect(db.query('SELECT * FROM data_vault WHERE user_id = ?').get(a.userId)).toEqual(aVaultBefore);
    expect(db.query('SELECT * FROM data_vault WHERE user_id = ?').get(b.userId).ciphertext).toBe(newVault.ciphertext);
    expect(db.query('SELECT password_hash FROM users WHERE id = ?').get(a.userId).password_hash).toBe(aHashBefore);
    expect(db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY id').all(a.userId)).toEqual(aSessionsBefore);
    expect((await req('GET', '/api/records', undefined, { cookie: a.cookie })).status).toBe(200);
    expect((await req('GET', '/api/records', undefined, { cookie: otherBCookie })).status).toBe(401);
    expect((await req('GET', '/api/records', undefined, { cookie: b.cookie })).status).toBe(200);
  });

  test('password-confirmed account delete removes only B and leaves A fully usable', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie: a.cookie });
    await req('PUT', '/api/vault', vaultEnvelope(2), { cookie: b.cookie });
    await req('PUT', '/api/records/' + rid('a'), { iv: IV, ciphertext: b64(20, 3) }, { cookie: a.cookie });
    await req('PUT', '/api/records/' + rid('b'), { iv: IV, ciphertext: b64(20, 4) }, { cookie: b.cookie });
    db.query(
      "INSERT INTO webauthn_challenges (id, challenge, purpose, user_id, created_at, expires_at) VALUES (?, 'c', 'login', ?, '2026-01-01', '2030-01-01')"
    ).run(rid('c'), b.userId);
    db.query(
      "INSERT INTO recovery_codes (user_id, code_id, secret_hash, used_at, created_at) VALUES (?, 'BBBB0000', 'h', NULL, '2026-01-01')"
    ).run(b.userId);
    db.query(
      "INSERT INTO invites (code_hash, email, created_at, expires_at, used_at, used_by_user_id) VALUES (?, 'b@example.com', '2026-01-01', '2030-01-01', '2026-01-01', ?)"
    ).run('f'.repeat(64), b.userId);

    const res = await req('POST', '/api/account/delete', { password: PASSWORD }, { cookie: b.cookie });
    expect(res.status).toBe(204);
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_challenges WHERE user_id = ?').get(b.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM recovery_codes WHERE user_id = ?').get(b.userId).c).toBe(0);
    const inviteRow = db.query("SELECT * FROM invites WHERE email = 'b@example.com'").get();
    expect(inviteRow.used_by_user_id).toBeNull();

    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(a.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(a.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(a.userId).c).toBe(1);
    expect((await req('GET', '/api/records', undefined, { cookie: a.cookie })).status).toBe(200);
    expect((await req('GET', '/api/vault', undefined, { cookie: a.cookie })).status).toBe(200);
  });

  test('sessions list/delete and trusted-device registry never include or affect another account', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    const listB = (await body(await req('GET', '/api/sessions', undefined, { cookie: b.cookie }))).data;
    expect(listB.items.every((item) => item.id !== a.sessionId)).toBe(true);
    expect(listB.items.map((item) => item.id)).toEqual([b.sessionId]);

    let res = await req('DELETE', '/api/sessions/' + a.sessionId, undefined, { cookie: b.cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('SESSION_NOT_FOUND');
    expect((await req('GET', '/api/records', undefined, { cookie: a.cookie })).status).toBe(200);

    const deviceA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const deviceB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    res = await req('POST', '/api/trusted-devices', { id: deviceA }, { cookie: a.cookie });
    expect(res.status).toBe(201);
    res = await req('POST', '/api/trusted-devices', { id: deviceB }, { cookie: b.cookie });
    expect(res.status).toBe(201);

    const devicesA = (await body(await req('GET', '/api/trusted-devices', undefined, { cookie: a.cookie }))).data;
    const devicesB = (await body(await req('GET', '/api/trusted-devices', undefined, { cookie: b.cookie }))).data;
    expect(devicesA.items.map((item) => item.id)).toEqual([deviceA]);
    expect(devicesB.items.map((item) => item.id)).toEqual([deviceB]);
    expect(JSON.stringify(devicesB.items)).not.toContain('a@example.com');
    expect(JSON.stringify(devicesB.items)).not.toContain(deviceA);

    res = await req('GET', '/api/trusted-devices/' + deviceA, undefined, { cookie: b.cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('DEVICE_NOT_FOUND');
    res = await req('POST', '/api/trusted-devices/' + deviceA + '/associate', {}, { cookie: b.cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('DEVICE_NOT_FOUND');
    res = await req('DELETE', '/api/trusted-devices/' + deviceA, undefined, { cookie: b.cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('DEVICE_NOT_FOUND');
    expect(
      db.query('SELECT revoked_at FROM trusted_devices WHERE user_id = ? AND device_id = ?').get(a.userId, deviceA).revoked_at
    ).toBeNull();
    expect((await req('GET', '/api/records', undefined, { cookie: a.cookie })).status).toBe(200);

    const listJson = JSON.stringify(listB.items);
    expect(listJson).not.toContain('a@example.com');
  });

  test('passkeys list/delete and recovery-code regeneration are owner-scoped', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    db.query("UPDATE users SET password_hash = '' WHERE id IN (?, ?)").run(a.userId, b.userId);
    const aCredRowId = insertCredential(db, a.userId, 'a-cred');
    const bCredRowId = insertCredential(db, b.userId, 'b-cred');
    db.query('UPDATE webauthn_credentials SET name = ? WHERE id = ?').run('A passkey', aCredRowId);
    db.query('UPDATE webauthn_credentials SET name = ? WHERE id = ?').run('B passkey', bCredRowId);
    const aCodes = generateRecoveryCodes(db, a.userId, '2026-01-01T00:00:00.000Z');
    const bCodes = generateRecoveryCodes(db, b.userId, '2026-01-01T00:00:00.000Z');

    const listA = (await body(await req('GET', '/api/passkeys', undefined, { cookie: a.cookie }))).data;
    const listB = (await body(await req('GET', '/api/passkeys', undefined, { cookie: b.cookie }))).data;
    expect(listA.authMode).toBe('passkey');
    expect(listA.items.map((c) => c.id)).toEqual([aCredRowId]);
    expect(listA.items.every((c) => c.name === 'A passkey')).toBe(true);
    expect(listB.authMode).toBe('passkey');
    expect(listB.items.map((c) => c.id)).toEqual([bCredRowId]);
    expect(listB.recoveryCodesRemaining).toBe(10);

    const del = await req('DELETE', '/api/passkeys/' + aCredRowId, {}, { cookie: b.cookie });
    expect(del.status).toBe(404);
    expect((await body(del)).error.code).toBe('PASSKEY_NOT_FOUND');
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials WHERE id = ?').get(aCredRowId).c).toBe(1);

    const aHashesBefore = db
      .query('SELECT code_id, secret_hash, used_at FROM recovery_codes WHERE user_id = ? ORDER BY id')
      .all(a.userId);
    const bHashesBefore = db
      .query('SELECT code_id, secret_hash, used_at FROM recovery_codes WHERE user_id = ? ORDER BY id')
      .all(b.userId);
    const recoverySession = createSession(db, b.userId, 'Recovery Browser', { recoveryLogin: true });
    const regen = await req(
      'POST',
      '/api/passkeys/recovery-codes/regenerate',
      {},
      { cookie: 'buujai_session=' + recoverySession.token }
    );
    expect(regen.status).toBe(200);
    expect((await body(regen)).data.recoveryCodes).toHaveLength(10);
    expect(
      db.query('SELECT code_id, secret_hash, used_at FROM recovery_codes WHERE user_id = ? ORDER BY id').all(a.userId)
    ).toEqual(aHashesBefore);
    expect(
      db.query('SELECT code_id, secret_hash, used_at FROM recovery_codes WHERE user_id = ? ORDER BY id').all(b.userId)
    ).not.toEqual(bHashesBefore);
    expect(aCodes).toHaveLength(10);
    expect(bCodes).toHaveLength(10);
  });

  test('migration endpoints and flags are owner-only while legacy data is pending', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie: a.cookie });
    db.run('CREATE TABLE transactions (id INTEGER PRIMARY KEY, marker TEXT)');
    db.query("INSERT INTO transactions (marker) VALUES ('LEGACY_MARKER')").run();
    db.query("UPDATE app_meta SET value = 'pending' WHERE key = 'data_migration'").run();

    let sessionA = (await body(await req('GET', '/api/session', undefined, { cookie: a.cookie }))).data;
    let sessionB = (await body(await req('GET', '/api/session', undefined, { cookie: b.cookie }))).data;
    expect(sessionA.migrationRequired).toBe(true);
    expect(sessionB.migrationRequired).toBe(false);
    expect((await body(await req('GET', '/api/vault', undefined, { cookie: a.cookie }))).data.migrationRequired).toBe(true);
    expect((await body(await req('GET', '/api/vault', undefined, { cookie: b.cookie }))).data.migrationRequired).toBe(false);

    let res = await req('GET', '/api/migration/export', undefined, { cookie: b.cookie });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('MIGRATION_OWNER_ONLY');
    res = await req('POST', '/api/migration/finalize', {}, { cookie: b.cookie });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('MIGRATION_OWNER_ONLY');
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(1);

    res = await req('GET', '/api/migration/export', undefined, { cookie: a.cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data.required).toBe(true);

    res = await req('POST', '/api/migration/finalize', {}, { cookie: a.cookie });
    expect(res.status).toBe(200);
    expect(db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'").get()).toBeNull();
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
  });

  test('recordQuota limits apply independently per account', async () => {
    const { db, req } = setup({ recordQuota: { maxRecords: 1 } });
    const { a, b } = await twoAccounts(db);
    let res = await req('PUT', '/api/records/' + rid('1'), { iv: IV, ciphertext: b64(20, 1) }, { cookie: a.cookie });
    expect(res.status).toBe(200);
    res = await req('PUT', '/api/records/' + rid('2'), { iv: IV, ciphertext: b64(20, 2) }, { cookie: a.cookie });
    expect(res.status).toBe(413);
    expect((await body(res)).error.code).toBe('STORAGE_QUOTA_EXCEEDED');

    res = await req('PUT', '/api/records/' + rid('3'), { iv: IV, ciphertext: b64(20, 3) }, { cookie: b.cookie });
    expect(res.status).toBe(200);
    res = await req('PUT', '/api/records/' + rid('4'), { iv: IV, ciphertext: b64(20, 4) }, { cookie: b.cookie });
    expect(res.status).toBe(413);
    expect((await body(res)).error.code).toBe('STORAGE_QUOTA_EXCEEDED');
  });

  test('responses never leak another account data and unauthenticated calls are 401', async () => {
    const { db, req } = setup();
    const { a, b } = await twoAccounts(db);
    const aVault = vaultEnvelope(1);
    const aCiphertext = b64(20, 55);
    await req('PUT', '/api/vault', aVault, { cookie: a.cookie });
    await req('PUT', '/api/records/' + rid('a'), { iv: IV, ciphertext: aCiphertext }, { cookie: a.cookie });

    const bRecordsText = JSON.stringify((await body(await req('GET', '/api/records', undefined, { cookie: b.cookie }))).data);
    const bVaultText = JSON.stringify((await body(await req('GET', '/api/vault', undefined, { cookie: b.cookie }))).data);
    const bSessionText = JSON.stringify((await body(await req('GET', '/api/session', undefined, { cookie: b.cookie }))).data);
    for (const text of [bRecordsText, bVaultText, bSessionText]) {
      expect(text).not.toContain('a@example.com');
      expect(text).not.toContain(aCiphertext);
      expect(text).not.toContain(aVault.ciphertext);
      expect(text).not.toContain(rid('a'));
    }

    const protectedCalls = [
      ['GET', '/api/records'],
      ['POST', '/api/records/batch'],
      ['PUT', '/api/records/' + rid('f')],
      ['GET', '/api/vault'],
      ['PUT', '/api/vault'],
      ['GET', '/api/passkeys'],
      ['GET', '/api/sessions'],
      ['GET', '/api/trusted-devices'],
      ['POST', '/api/trusted-devices'],
      ['GET', '/api/trusted-devices/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
      ['POST', '/api/trusted-devices/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/associate'],
      ['DELETE', '/api/trusted-devices/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
      ['PUT', '/api/account/idle-timeout'],
      ['POST', '/api/account/password'],
      ['POST', '/api/account/delete'],
      ['GET', '/api/migration/export'],
      ['POST', '/api/migration/finalize'],
    ];
    for (const [method, path] of protectedCalls) {
      const res = await req(method, path, method === 'GET' || method === 'DELETE' ? undefined : {});
      expect(res.status, `${method} ${path}`).toBe(401);
      expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    }
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(2);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(1);
  });
});
