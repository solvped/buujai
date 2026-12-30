import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { hashToken } from '../src/server/services/auth.js';
import {
  AccountsError,
  createInvite,
  deleteAccountByEmail,
  findInviteByCode,
  listAccounts,
  listInvites,
  listPendingInvites,
  revokeInvite,
  revokePendingInviteByEmail,
  suspendAccount,
  unsuspendAccount,
} from '../src/server/services/accounts.js';
import { runCli } from '../src/server/cli/accounts.js';
import { createSession } from '../src/server/services/auth.js';
import { seedAuth, seedInvite, seedUser } from './helpers/auth.js';

function capture() {
  const out = [];
  const err = [];
  return {
    stdout: { write: (s) => out.push(s) },
    stderr: { write: (s) => err.push(s) },
    out: () => out.join(''),
    err: () => err.join(''),
  };
}

function setup(date) {
  const db = openDatabase(':memory:');
  return { db, now: date };
}

async function redeem(db, token, email, password = 'test-passphrase-2026') {
  const fetch = createFetchHandler(db, { requestLimits: { enabled: false } });
  const res = await fetch(
    new Request('http://localhost/api/session/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, invite: token }),
    })
  );
  let json = null;
  if (res.status !== 204) json = await res.json();
  return { res, json };
}

describe('operator accounts service & CLI', () => {
  test('invite normalizes email, defaults to 7 days, stores only the hash, returns token once and builds a link', () => {
    const { db } = setup();
    const now = '2026-03-01T10:00:00.000Z';
    const io = capture();
    const code = runCli(
      ['invite', ' Friend@Example.COM ', '--base-url', 'https://app.example/'],
      { db, now, ...io }
    );
    expect(code).toBe(0);
    const output = io.out();
    const tokenMatch = output.match(/Token: ([A-Za-z0-9_-]{43})/);
    expect(tokenMatch).toBeTruthy();
    const token = tokenMatch[1];

    const row = db.query('SELECT * FROM invites').get();
    expect(row.email).toBe('friend@example.com');
    expect(row.expires_at).toBe('2026-03-08T10:00:00.000Z');
    expect(row.code_hash).toBe(hashToken(token));
    expect(row.note).toBeNull();
    expect(JSON.stringify(db.query('SELECT * FROM invites').all())).not.toContain(token);
    expect(output).toContain(`Invite ID: ${row.id}`);
    expect(output).toContain('Email: friend@example.com');
    expect(output).toContain('Expires: 2026-03-08T10:00:00.000Z');
    expect(output.match(new RegExp('Token: ' + token, 'g'))).toHaveLength(1);
    expect(output).toContain(
      `Link: https://app.example/#/join?code=${encodeURIComponent(token)}&email=friend%40example.com`
    );

    const listed = listInvites(db, { now });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: row.id,
      email: 'friend@example.com',
      status: 'pending',
      expiresAt: '2026-03-08T10:00:00.000Z',
      usedByUserId: null,
    });
    expect(findInviteByCode(db, token).id).toBe(row.id);
    expect(findInviteByCode(db, 'not-the-token')).toBeNull();
  });

  test('invite replaces a pending invite, invalidates the old token, refuses active accounts and ignores expired/revoked rows', async () => {
    const { db } = setup();
    const now = Date.now();
    const first = createInvite(db, { email: 'first@example.com', now });
    expect(first.email).toBe('first@example.com');

    // A new invite for the same email revokes the pending one and issues a new token.
    const replacementIo = capture();
    const code = runCli(
      ['invite', '--email', 'first@example.com', '--base-url', 'https://app.example'],
      { db, now, ...replacementIo }
    );
    expect(code).toBe(0);
    expect(replacementIo.out()).toContain(`Replaced pending invite ID: ${first.id}`);
    const replacement = findInviteByCode(db, replacementIo.out().match(/Token: ([A-Za-z0-9_-]{43})/)[1]);
    expect(replacement.id).not.toBe(first.id);
    expect(replacement.email).toBe('first@example.com');
    // Old token redemption fails INVITE_INVALID.
    const oldAttempt = await redeem(db, first.token, 'first@example.com');
    expect(oldAttempt.res.status).toBe(403);
    expect(oldAttempt.json.error.code).toBe('INVITE_INVALID');
    // New token succeeds.
    const newAttempt = await redeem(db, replacementIo.out().match(/Token: ([A-Za-z0-9_-]{43})/)[1], 'first@example.com');
    expect(newAttempt.res.status).toBe(201);

    // Revoking allows a new invite for the same email.
    const toRevoke = createInvite(db, { email: 'revoke-me@example.com', now });
    revokeInvite(db, toRevoke.id, { now });
    const afterRevoke = createInvite(db, { email: 'revoke-me@example.com', now });
    expect(afterRevoke.id).not.toBe(toRevoke.id);
    expect(afterRevoke.replacedInviteIds).toEqual([]);

    // An expired invite does not block a new one (and is not listed as replaced).
    const expired = createInvite(db, {
      email: 'second@example.com',
      now: now - 10 * 86400000,
      days: 1,
    });
    expect(expired.token).toBeTruthy();
    const again = createInvite(db, { email: 'second@example.com', now });
    expect(again.status).toBe('pending');
    expect(again.replacedInviteIds).toEqual([]);

    // Existing account email is refused.
    seedUser(db, { email: 'existing@example.com' });
    try {
      createInvite(db, { email: 'existing@example.com', now });
      throw new Error('should throw');
    } catch (err) {
      expect(err.code).toBe('EMAIL_IN_USE');
      expect(err.exitCode).toBe(1);
    }
  });

  test('list returns only metadata, filters by inactive days and never prints hashes', () => {
    const { db } = setup();
    const now = Date.parse('2026-03-31T10:00:00.000Z');
    const a = seedAuth(db, { email: 'a@example.com' });
    const b = seedAuth(db, { email: 'b@example.com' });
    db.query("UPDATE users SET created_at = '2026-01-01T00:00:00.000Z', last_active_at = '2026-01-02T00:00:00.000Z' WHERE id = ?").run(a.userId);
    db.query("UPDATE users SET created_at = '2026-01-01T00:00:00.000Z', last_active_at = '2026-03-30T00:00:00.000Z' WHERE id = ?").run(b.userId);
    db.query("UPDATE users SET status = 'suspended' WHERE id = ?").run(b.userId);
    db.query(
      "INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at) VALUES (?, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, 'AAAAAAAAAAAAAAAAAAAAAA==', 'AAAAAAAAAAAAAAAA', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '2026-01-01', '2026-01-01')"
    ).run(a.userId);
    db.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(a.userId, 'a'.repeat(32), 'AAAAAAAAAAAAAAAA', 'AAAA', '2026-01-01');

    const all = listAccounts(db, { now });
    expect(all).toHaveLength(2);
    expect(Object.keys(all[0]).sort()).toEqual(
      ['createdAt', 'email', 'id', 'lastActiveAt', 'recordCount', 'status', 'vaultExists'].sort()
    );
    expect(all[0]).toMatchObject({
      id: a.userId,
      email: 'a@example.com',
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      lastActiveAt: '2026-01-02T00:00:00.000Z',
      vaultExists: true,
      recordCount: 1,
    });
    expect(all[1]).toMatchObject({ status: 'suspended', vaultExists: false, recordCount: 0 });

    const inactive = listAccounts(db, { now, inactiveDays: 30 });
    expect(inactive.map((row) => row.id)).toEqual([a.userId]);

    const invite = createInvite(db, { email: 'invitee@example.com', note: 'Welcome friend', now });
    const pending = listPendingInvites(db, { now });
    expect(pending).toEqual([
      {
        id: invite.id,
        email: 'invitee@example.com',
        createdAt: invite.createdAt,
        expiresAt: invite.expiresAt,
        note: 'Welcome friend',
      },
    ]);
    expect(pending[0]).not.toHaveProperty('code_hash');
    const listIo = capture();
    expect(runCli(['list'], { db, now, ...listIo })).toBe(0);
    expect(listIo.out()).toContain('Accounts:');
    expect(listIo.out()).toContain('Pending invites:');
    expect(listIo.out()).toContain('a@example.com');
    expect(listIo.out()).toContain('invitee@example.com');
    expect(listIo.out()).toContain('note=Welcome friend');
    expect(listIo.out()).not.toContain(invite.token);
    expect(listIo.out()).not.toContain(hashToken(invite.token));
    const invitesIo = capture();
    expect(runCli(['invites'], { db, now, ...invitesIo })).toBe(0);
    expect(invitesIo.out()).not.toContain(invite.token);
    expect(invitesIo.out()).not.toContain(hashToken(invite.token));
    const jsonIo = capture();
    expect(runCli(['list', '--json'], { db, now, ...jsonIo })).toBe(0);
    expect(JSON.parse(jsonIo.out())).toEqual({ accounts: all, pendingInvites: pending });

    // --inactive-days filters accounts only; pending invites always list all pending.
    const inactiveIo = capture();
    expect(runCli(['list', '--inactive-days', '30'], { db, now, ...inactiveIo })).toBe(0);
    expect(inactiveIo.out()).toContain('a@example.com');
    expect(inactiveIo.out()).not.toContain('\tb@example.com\t');
    expect(inactiveIo.out()).toContain('invitee@example.com');
    const inactiveJsonIo = capture();
    expect(runCli(['list', '--json', '--inactive-days', '30'], { db, now, ...inactiveJsonIo })).toBe(0);
    const inactiveJson = JSON.parse(inactiveJsonIo.out());
    expect(inactiveJson.accounts.map((row) => row.id)).toEqual([a.userId]);
    expect(inactiveJson.pendingInvites).toEqual(pending);

    // Empty sections.
    const emptyDb = openDatabase(':memory:');
    const emptyIo = capture();
    expect(runCli(['list'], { db: emptyDb, now, ...emptyIo })).toBe(0);
    expect(emptyIo.out()).toContain('No accounts.');
    expect(emptyIo.out()).toContain('No pending invites.');
    const emptyJsonIo = capture();
    expect(runCli(['list', '--json'], { db: emptyDb, now, ...emptyJsonIo })).toBe(0);
    expect(JSON.parse(emptyJsonIo.out())).toEqual({ accounts: [], pendingInvites: [] });
  });

  test('invites derives pending/used/expired/revoked statuses and revoke-invite makes the token invalid', async () => {
    const { db } = setup();
    const now = Date.now();
    const pending = createInvite(db, { email: 'pending@example.com', now });
    const revoked = createInvite(db, { email: 'revoked@example.com', now });
    revokeInvite(db, revoked.id, { now });
    const used = createInvite(db, { email: 'used@example.com', now });
    const expired = createInvite(db, { email: 'expired@example.com', now: now - 10 * 86400000, days: 1 });
    const redeemed = await redeem(db, used.token, 'used@example.com');
    expect(redeemed.res.status).toBe(201);

    const statuses = Object.fromEntries(listInvites(db, { now }).map((i) => [i.email, i.status]));
    expect(statuses).toEqual({
      'pending@example.com': 'pending',
      'revoked@example.com': 'revoked',
      'used@example.com': 'used',
      'expired@example.com': 'expired',
    });

    // Revoked token fails redemption with 403 INVITE_INVALID.
    const revokedAttempt = await redeem(db, revoked.token, 'revoked@example.com');
    expect(revokedAttempt.res.status).toBe(403);
    expect(revokedAttempt.json.error.code).toBe('INVITE_INVALID');

    // Revoking unknown/used/expired/revoked ids errors with exit 1.
    for (const id of [9999, used.id, expired.id, revoked.id]) {
      expect(() => revokeInvite(db, id, { now })).toThrow(AccountsError);
      try {
        revokeInvite(db, id, { now });
      } catch (err) {
        expect(err.exitCode).toBe(1);
      }
    }
    expect(pending.status).toBe('pending');
  });

  test('revoke-invite accepts an email, --email or id; unknown/no-pending/used/expired fail with exit 1', async () => {
    const { db } = setup();
    const now = Date.now();

    const byEmail = createInvite(db, { email: 'by-email@example.com', now });
    const ioEmail = capture();
    expect(runCli(['revoke-invite', 'BY-EMAIL@EXAMPLE.COM'], { db, now, ...ioEmail })).toBe(0);
    expect(ioEmail.out()).toContain(`Revoked invite ${byEmail.id} for by-email@example.com`);
    expect(listInvites(db, { now }).find((i) => i.id === byEmail.id).status).toBe('revoked');
    const revokedAttempt = await redeem(db, byEmail.token, 'by-email@example.com');
    expect(revokedAttempt.res.status).toBe(403);
    expect(revokedAttempt.json.error.code).toBe('INVITE_INVALID');

    const byFlag = createInvite(db, { email: 'by-flag@example.com', now });
    const ioFlag = capture();
    expect(runCli(['revoke-invite', '--email', 'by-flag@example.com'], { db, now, ...ioFlag })).toBe(0);
    expect(ioFlag.out()).toContain(`Revoked invite ${byFlag.id} for by-flag@example.com`);

    const byId = createInvite(db, { email: 'by-id@example.com', now });
    const ioId = capture();
    expect(runCli(['revoke-invite', String(byId.id)], { db, now, ...ioId })).toBe(0);
    expect(ioId.out()).toContain(`Revoked invite ${byId.id} for by-id@example.com`);

    // Unknown / no pending invite by email -> exit 1.
    const ioMissing = capture();
    expect(runCli(['revoke-invite', 'missing@example.com'], { db, now, ...ioMissing })).toBe(1);
    expect(ioMissing.err()).toContain('Error:');
    // Used / expired invite email -> no pending -> exit 1.
    const used = createInvite(db, { email: 'used-revoke@example.com', now });
    const redeemed = await redeem(db, used.token, 'used-revoke@example.com');
    expect(redeemed.res.status).toBe(201);
    const ioUsed = capture();
    expect(runCli(['revoke-invite', 'used-revoke@example.com'], { db, now, ...ioUsed })).toBe(1);
    const expired = createInvite(db, {
      email: 'expired-revoke@example.com',
      now: now - 10 * 86400000,
      days: 1,
    });
    const ioExpired = capture();
    expect(runCli(['revoke-invite', 'expired-revoke@example.com'], { db, now, ...ioExpired })).toBe(1);
    // Revoking by numeric id keeps exit 1 for unknown/used/expired/revoked.
    for (const id of [9999, used.id, expired.id, byEmail.id]) {
      expect(runCli(['revoke-invite', String(id)], { db, now, ...capture() })).toBe(1);
    }
    expect(() => revokePendingInviteByEmail(db, 'missing@example.com', { now })).toThrow(AccountsError);
  });

  test('base URL resolution: --base-url > BUUJAI_PUBLIC_URL > http://localhost:${PORT || 3000}', () => {
    const { db } = setup();
    const now = Date.parse('2026-03-01T10:00:00.000Z');

    const explicitIo = capture();
    expect(
      runCli(['invite', 'explicit@example.com', '--base-url', 'https://explicit.example///'], {
        db,
        now,
        env: { BUUJAI_PUBLIC_URL: 'https://env.example', PORT: '4100' },
        ...explicitIo,
      })
    ).toBe(0);
    expect(explicitIo.out()).toMatch(/Link: https:\/\/explicit\.example\/#\/join\?code=/);

    const envIo = capture();
    expect(
      runCli(['invite', 'env@example.com'], {
        db,
        now,
        env: { BUUJAI_PUBLIC_URL: 'https://env.example/', PORT: '4100' },
        ...envIo,
      })
    ).toBe(0);
    expect(envIo.out()).toMatch(/Link: https:\/\/env\.example\/#\/join\?code=/);

    const defaultIo = capture();
    expect(runCli(['invite', 'default@example.com'], { db, now, env: {}, ...defaultIo })).toBe(0);
    expect(defaultIo.out()).toMatch(/Link: http:\/\/localhost:3000\/#\/join\?code=/);

    const portIo = capture();
    expect(runCli(['invite', 'port@example.com'], { db, now, env: { PORT: '4100' }, ...portIo })).toBe(0);
    expect(portIo.out()).toMatch(/Link: http:\/\/localhost:4100\/#\/join\?code=/);

    const invalidPortIo = capture();
    expect(runCli(['invite', 'badport@example.com'], { db, now, env: { PORT: 'abc' }, ...invalidPortIo })).toBe(0);
    expect(invalidPortIo.out()).toMatch(/Link: http:\/\/localhost:3000\/#\/join\?code=/);

    const invalidEnvIo = capture();
    expect(
      runCli(['invite', 'bad-env@example.com'], {
        db,
        now,
        env: { BUUJAI_PUBLIC_URL: 'ftp://bad.example' },
        ...invalidEnvIo,
      })
    ).toBe(2);
    expect(invalidEnvIo.err()).toContain('Error:');

    const invalidExplicitIo = capture();
    expect(
      runCli(['invite', 'bad-explicit@example.com', '--base-url', 'not a url'], { db, now, ...invalidExplicitIo })
    ).toBe(2);
  });

  test('all email commands accept positional or --email; both/neither/mismatched exit 2', () => {
    const { db } = setup();
    seedUser(db, { email: 'suspended@example.com' });
    seedUser(db, { email: 'to-delete@example.com' });
    const now = '2026-03-01T10:00:00.000Z';

    const ok = (argv, expected = 0) => {
      const io = capture();
      expect(runCli(argv, { db, now, ...io }), argv.join(' ')).toBe(expected);
      return io;
    };

    ok(['suspend', 'suspended@example.com']);
    ok(['unsuspend', '--email', 'suspended@example.com']);
    ok(['suspend', 'suspended@example.com', '--email', 'SUSPENDED@example.com']);

    ok(['invite', '--email', 'flag-invite@example.com', '--base-url', 'https://app.example']);
    ok(['revoke-invite', '--email', 'flag-invite@example.com']);
    ok(['invite', 'flag2@example.com', '--email', 'flag2@example.com']);

    // Neither form.
    ok(['invite'], 2);
    ok(['suspend'], 2);
    ok(['delete'], 2);
    ok(['revoke-invite'], 2);
    // Mismatched forms.
    ok(['invite', 'a@example.com', '--email', 'b@example.com'], 2);
    ok(['suspend', 'a@example.com', '--email', 'b@example.com'], 2);
    // Invalid email forms.
    ok(['suspend', '--email', 'not-email'], 2);
    ok(['revoke-invite', '--email', '123'], 2);

    // delete still requires --yes.
    ok(['delete', 'to-delete@example.com'], 2);
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE email = ?').get('to-delete@example.com').c).toBe(1);
    ok(['delete', '--email', 'to-delete@example.com', '--yes']);
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE email = ?').get('to-delete@example.com').c).toBe(0);
  });

  test('suspend deletes only the target sessions and sets status; unsuspend restores; both idempotent', async () => {
    const { db } = setup();
    const a = seedAuth(db, { email: 'a@example.com' });
    const b = seedAuth(db, { email: 'b@example.com' });
    const extraA = createSession(db, a.userId, 'Second browser');
    const now = '2026-03-05T00:00:00.000Z';

    const first = suspendAccount(db, ' A@EXAMPLE.COM ', { now });
    expect(first).toMatchObject({ userId: a.userId, alreadySuspended: false, sessionsDeleted: 2 });
    const rowA = db.query('SELECT * FROM users WHERE id = ?').get(a.userId);
    expect(rowA.status).toBe('suspended');
    expect(rowA.suspended_at).toBe(now);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(a.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(b.userId).c).toBe(1);

    const again = suspendAccount(db, 'a@example.com', { now });
    expect(again.alreadySuspended).toBe(true);
    expect(again.sessionsDeleted).toBe(0);

    const unsuspend = unsuspendAccount(db, 'a@example.com');
    expect(unsuspend).toMatchObject({ userId: a.userId, alreadyActive: false, status: 'active' });
    const restored = db.query('SELECT * FROM users WHERE id = ?').get(a.userId);
    expect(restored.status).toBe('active');
    expect(restored.suspended_at).toBeNull();
    expect(unsuspendAccount(db, 'a@example.com').alreadyActive).toBe(true);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(b.userId).c).toBe(1);
    void extraA;

    try {
      suspendAccount(db, 'missing@example.com');
      throw new Error('should throw');
    } catch (err) {
      expect(err.code).toBe('ACCOUNT_NOT_FOUND');
      expect(err.exitCode).toBe(1);
    }
  });

  test('delete requires --yes, removes only the target account rows, and finalizes legacy tables only for the migration owner', async () => {
    const { db } = setup();
    const owner = seedAuth(db, { email: 'owner@example.com' });
    const other = seedAuth(db, { email: 'other@example.com' });
    for (const auth of [owner, other]) {
      db.query(
        "INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at) VALUES (?, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, 'AAAAAAAAAAAAAAAAAAAAAA==', 'AAAAAAAAAAAAAAAA', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '2026-01-01', '2026-01-01')"
      ).run(auth.userId);
      db.query(
        'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run(auth.userId, (auth.userId === owner.userId ? 'a' : 'b').repeat(32), 'AAAAAAAAAAAAAAAA', 'AAAA', '2026-01-01');
      db.query(
        'INSERT INTO webauthn_challenges (id, challenge, purpose, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        (auth.userId === owner.userId ? '1' : '2').repeat(32),
        'challenge',
        'login',
        auth.userId,
        '2026-01-01',
        '2030-01-01'
      );
      db.query(
        'INSERT INTO recovery_codes (user_id, code_id, secret_hash, used_at, created_at) VALUES (?, ?, ?, NULL, ?)'
      ).run(auth.userId, (auth.userId === owner.userId ? 'AAAA' : 'BBBB') + '0000', 'h', '2026-01-01');
      db.query(
        'INSERT INTO webauthn_credentials (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at) VALUES (?, ?, ?, -7, 0, \'internal\', \'Passkey\', NULL, 0, ?)'
      ).run(auth.userId, 'cred-' + auth.userId, 'key', '2026-01-01');
    }
    db.run('CREATE TABLE transactions (id INTEGER PRIMARY KEY, marker TEXT)');
    db.query("INSERT INTO transactions (marker) VALUES ('keep me')").run();
    db.query("UPDATE app_meta SET value = 'pending' WHERE key = 'data_migration'").run();

    const io = capture();
    const code = runCli(['delete', 'other@example.com'], { db, ...io });
    expect(code).toBe(2);
    expect(io.err()).toContain('Error:');
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(2);
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');

    // Deleting a non-owner leaves legacy tables pending.
    const otherDeleted = runCli(['delete', 'other@example.com', '--yes'], { db, ...io });
    expect(otherDeleted).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_challenges WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM recovery_codes WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(owner.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(1);
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');

    // Deleting the migration owner finalizes/drops legacy tables, leaving no other account affected.
    const ownerIo = capture();
    const ownerDeleted = runCli(['delete', 'owner@example.com', '--yes'], { db, ...ownerIo });
    expect(ownerDeleted).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
    expect(db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'").get()).toBeNull();
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
    expect(() => deleteAccountByEmail(db, 'missing@example.com', { yes: true })).toThrow(AccountsError);
  });

  test('CLI usage and error exits follow the documented codes and help prints usage', () => {
    const { db } = setup();
    const now = Date.parse('2026-03-01T10:00:00.000Z');

    const checkExit = (argv, expected) => {
      const io = capture();
      const code = runCli(argv, { db, now, ...io });
      expect(code).toBe(expected);
      return io;
    };

    const missing = checkExit([], 2);
    expect(missing.err()).toMatch(/^Error:/);
    checkExit(['unknown-command'], 2);
    checkExit(['invite'], 2);
    checkExit(['invite', 'not-an-email'], 2);
    checkExit(['invite', 'a@example.com', '--days', '0'], 2);
    checkExit(['invite', 'a@example.com', '--days', '366'], 2);
    checkExit(['invite', 'a@example.com', '--base-url', 'ftp://example.com'], 2);
    checkExit(['list', '--inactive-days', '0'], 2);
    checkExit(['revoke-invite', 'nope'], 2);
    checkExit(['revoke-invite', '999'], 1);
    checkExit(['suspend', 'missing@example.com'], 1);
    checkExit(['unsuspend', 'missing@example.com'], 1);
    checkExit(['delete', 'missing@example.com', '--yes'], 1);

    const helpIo = capture();
    expect(runCli(['--help'], { db, now, ...helpIo })).toBe(0);
    expect(helpIo.out()).toContain('Usage:');
    expect(helpIo.out()).toContain('--email');
    expect(helpIo.out()).toContain('revoke-invite');
    expect(helpIo.out()).toContain('Pending invites');
    expect(helpIo.out()).toContain('BUUJAI_PUBLIC_URL');
    expect(helpIo.out()).toContain('pendingInvites');
    expect(helpIo.err()).toBe('');

    const helpCmd = capture();
    expect(runCli(['help'], { db, now, ...helpCmd })).toBe(0);
    expect(helpCmd.out()).toContain('revoke-invite');
    expect(helpCmd.out()).toContain('--base-url');

    // The CLI entry itself prints usage without opening a database.
    const root = path.resolve(import.meta.dir, '..');
    const spawn = spawnSync('bun', ['run', 'accounts', '--', '--help'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, BUUJAI_DB: path.join(os.tmpdir(), 'buujai-cli-never-opened.sqlite') },
    });
    expect(spawn.status).toBe(0);
    expect(spawn.stdout).toContain('Usage:');
    const cliPath = path.join(root, 'src/server/cli/accounts.js');
    expect(fs.existsSync(cliPath)).toBe(true);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.scripts.accounts).toContain('src/server/cli/accounts.js');

    // A successful invite prints the raw token once and always a Link; no other command prints the token.
    const inviteIo = capture();
    expect(runCli(['invite', 'friend@example.com', '--base-url', 'https://app.example'], { db, now, ...inviteIo })).toBe(0);
    const token = inviteIo.out().match(/Token: ([A-Za-z0-9_-]{43})/)[1];
    expect(inviteIo.out()).toContain('Link: https://app.example/#/join?code=');
    expect(inviteIo.out().match(new RegExp('Token: ' + token, 'g'))).toHaveLength(1);
    const defaultInviteIo = capture();
    expect(runCli(['invite', 'default-link@example.com'], { db, now, env: {}, ...defaultInviteIo })).toBe(0);
    expect(defaultInviteIo.out()).toContain('Link: http://localhost:3000/#/join?code=');
    for (const argv of [['invites'], ['invites', '--json'], ['list'], ['list', '--json']]) {
      const io = capture();
      expect(runCli(argv, { db, now, ...io })).toBe(0);
      expect(io.out()).not.toContain(token);
    }
  });
});

describe('047 operator quota CLI', () => {
  test('quota show reports usage, effective limits, defaults and ceilings without mutating', () => {
    const { db } = setup();
    const user = seedUser(db, { email: 'alice@example.com' });
    db.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, 'a'.repeat(32), 'AAAAAAAAAAAAAAAA', 'AAAA', '2026-03-01T00:00:00.000Z');
    db.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, 'b'.repeat(32), 'AAAAAAAAAAAAAAAA', 'AAAAAAAA', '2026-03-01T00:00:00.000Z');

    const io = capture();
    const code = runCli(['quota', 'alice@example.com'], { db, ...io });
    expect(code).toBe(0);
    expect(io.err()).toBe('');
    expect(io.out()).toBe(
      'Email: alice@example.com\n' +
        'Records: 2 / 25000 (default 25000, max 250000)\n' +
        'Ciphertext chars: 12 / 33554432 (default 33554432, max 268435456)\n'
    );
    const row = db.query('SELECT quota_max_records, quota_max_ciphertext_chars FROM users WHERE id = ?').get(user.id);
    expect(row).toEqual({ quota_max_records: null, quota_max_ciphertext_chars: null });

    const jsonIo = capture();
    expect(runCli(['quota', '--email', 'ALICE@example.com', '--json'], { db, ...jsonIo })).toBe(0);
    expect(JSON.parse(jsonIo.out())).toEqual({
      email: 'alice@example.com',
      used: { records: 2, ciphertextChars: 12 },
      limits: { records: 25000, ciphertextChars: 33554432 },
      defaults: { records: 25000, ciphertextChars: 33554432 },
      ceilings: { records: 250000, ciphertextChars: 268435456 },
      overrides: { records: null, ciphertextChars: null },
    });
  });

  test('quota set/clear updates overrides independently and prints exact status lines', () => {
    const { db } = setup();
    const user = seedUser(db, { email: 'alice@example.com' });

    const setIo = capture();
    expect(
      runCli(['quota', 'alice@example.com', '--records', '50000', '--size-mb', '64'], {
        db,
        ...setIo,
      })
    ).toBe(0);
    expect(setIo.out()).toBe(
      'Quota updated for alice@example.com: records=50000, ciphertextChars=67108864\n'
    );
    expect(
      db.query('SELECT quota_max_records, quota_max_ciphertext_chars FROM users WHERE id = ?').get(user.id)
    ).toEqual({ quota_max_records: 50000, quota_max_ciphertext_chars: 67108864 });

    // Setting only --records leaves the ciphertext override unchanged.
    const recordsIo = capture();
    expect(runCli(['quota', 'alice@example.com', '--records', '60000'], { db, ...recordsIo })).toBe(0);
    expect(recordsIo.out()).toBe(
      'Quota updated for alice@example.com: records=60000, ciphertextChars=67108864\n'
    );
    // Setting only --size-mb leaves the records override unchanged.
    const sizeIo = capture();
    expect(runCli(['quota', 'alice@example.com', '--size-mb', '128'], { db, ...sizeIo })).toBe(0);
    expect(sizeIo.out()).toBe(
      'Quota updated for alice@example.com: records=60000, ciphertextChars=134217728\n'
    );

    const jsonIo = capture();
    expect(runCli(['quota', 'alice@example.com', '--json'], { db, ...jsonIo })).toBe(0);
    expect(JSON.parse(jsonIo.out())).toEqual({
      email: 'alice@example.com',
      used: { records: 0, ciphertextChars: 0 },
      limits: { records: 60000, ciphertextChars: 134217728 },
      defaults: { records: 25000, ciphertextChars: 33554432 },
      ceilings: { records: 250000, ciphertextChars: 268435456 },
      overrides: { records: 60000, ciphertextChars: 134217728 },
    });

    // Boundaries up to the ceilings are accepted.
    const maxIo = capture();
    expect(
      runCli(['quota', 'alice@example.com', '--records', '250000', '--size-mb', '256'], {
        db,
        ...maxIo,
      })
    ).toBe(0);
    expect(maxIo.out()).toBe(
      'Quota updated for alice@example.com: records=250000, ciphertextChars=268435456\n'
    );

    const clearIo = capture();
    expect(runCli(['quota', 'alice@example.com', '--clear'], { db, ...clearIo })).toBe(0);
    expect(clearIo.out()).toBe(
      'Quota reset to defaults for alice@example.com: records=25000, ciphertextChars=33554432\n'
    );
    expect(
      db.query('SELECT quota_max_records, quota_max_ciphertext_chars FROM users WHERE id = ?').get(user.id)
    ).toEqual({ quota_max_records: null, quota_max_ciphertext_chars: null });
    const clearedJson = capture();
    expect(runCli(['quota', 'alice@example.com', '--json'], { db, ...clearedJson })).toBe(0);
    expect(JSON.parse(clearedJson.out()).overrides).toEqual({ records: null, ciphertextChars: null });
  });

  test('migrated/backfilled existing account shows 250000/268435456 and --clear lowers it to new defaults', () => {
    const { db } = setup();
    const user = seedUser(db, { email: 'old@example.com' });
    db.query(
      'UPDATE users SET quota_max_records = 250000, quota_max_ciphertext_chars = 268435456 WHERE id = ?'
    ).run(user.id);
    const io = capture();
    expect(runCli(['quota', 'old@example.com', '--json'], { db, ...io })).toBe(0);
    const json = JSON.parse(io.out());
    expect(json.limits).toEqual({ records: 250000, ciphertextChars: 268435456 });
    expect(json.defaults).toEqual({ records: 25000, ciphertextChars: 33554432 });
    expect(json.overrides).toEqual({ records: 250000, ciphertextChars: 268435456 });

    const clearIo = capture();
    expect(runCli(['quota', 'old@example.com', '--clear'], { db, ...clearIo })).toBe(0);
    const after = JSON.parse(
      (() => {
        const jsonIo = capture();
        runCli(['quota', 'old@example.com', '--json'], { db, ...jsonIo });
        return jsonIo.out();
      })()
    );
    expect(after.limits).toEqual({ records: 25000, ciphertextChars: 33554432 });
    expect(after.overrides).toEqual({ records: null, ciphertextChars: null });
  });

  test('quota validation errors exit 2, unknown accounts exit 1 and output contains no secrets', () => {
    const { db } = setup();
    seedUser(db, { email: 'alice@example.com', passwordHash: 'super-secret-hash' });
    const cases = [
      [['quota', 'alice@example.com', '--records', '0'], '--records must be an integer between 1 and 250000'],
      [['quota', 'alice@example.com', '--records', '250001'], '--records must be an integer between 1 and 250000'],
      [['quota', 'alice@example.com', '--records', '1.5'], '--records must be an integer between 1 and 250000'],
      [['quota', 'alice@example.com', '--records', 'abc'], '--records must be an integer between 1 and 250000'],
      [['quota', 'alice@example.com', '--size-mb', '0'], '--size-mb must be an integer between 1 and 256'],
      [['quota', 'alice@example.com', '--size-mb', '257'], '--size-mb must be an integer between 1 and 256'],
      [['quota', 'alice@example.com', '--size-mb', '1.5'], '--size-mb must be an integer between 1 and 256'],
      [['quota', 'alice@example.com', '--size-mb', 'abc'], '--size-mb must be an integer between 1 and 256'],
      [['quota', 'alice@example.com', '--clear', '--records', '1'], '--clear cannot be combined with --records or --size-mb'],
      [['quota', 'alice@example.com', '--clear', '--size-mb', '1'], '--clear cannot be combined with --records or --size-mb'],
      [['quota', 'alice@example.com', '--json', '--records', '1'], '--json cannot be combined with --records, --size-mb or --clear'],
      [['quota', 'alice@example.com', '--json', '--size-mb', '1'], '--json cannot be combined with --records, --size-mb or --clear'],
      [['quota', 'alice@example.com', '--json', '--clear'], '--json cannot be combined with --records, --size-mb or --clear'],
    ];
    for (const [argv, message] of cases) {
      const io = capture();
      expect(runCli(argv, { db, ...io }), argv.join(' ')).toBe(2);
      expect(io.err()).toContain(message);
      expect(io.out()).toBe('');
    }
    const missing = capture();
    expect(runCli(['quota', 'missing@example.com'], { db, ...missing })).toBe(1);
    expect(missing.err()).toContain('Account not found for missing@example.com');
    expect(missing.out()).toBe('');

    const showIo = capture();
    expect(runCli(['quota', 'alice@example.com'], { db, ...showIo })).toBe(0);
    expect(showIo.out()).not.toContain('super-secret-hash');
    expect(showIo.out()).not.toContain('seeded');
  });
});
