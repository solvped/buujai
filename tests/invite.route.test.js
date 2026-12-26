import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { hashToken } from '../src/server/services/auth.js';
import { createInvite, revokeInvite } from '../src/server/services/accounts.js';
import { seedUser, seedInvite } from './helpers/auth.js';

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
  const reqRaw = (method, path, body, headers) =>
    fetch(
      new Request('http://localhost' + path, {
        method,
        headers: Object.assign({ 'content-type': 'application/json' }, headers || {}),
        body,
      })
    );
  return { db, req, reqRaw, fetch };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

function cookieFrom(res) {
  const header = res.headers.get('set-cookie');
  return header ? header.split(';')[0] : null;
}

const PASSWORD = 'test-passphrase-2026';

describe('invite-only setup', () => {
  test('setup without an invite returns 422 INVITE_REQUIRED on an empty install and creates nothing', async () => {
    const { db, req } = setup();
    let res = await req('GET', '/api/session');
    expect((await body(res)).data.setupRequired).toBe(true);

    res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: PASSWORD });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVITE_REQUIRED');
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(0);

    for (const invite of ['', '   ', null, 123, 'x'.repeat(513)]) {
      res = await req('POST', '/api/session/setup', {
        email: 'me@example.com',
        password: PASSWORD,
        invite,
      });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVITE_REQUIRED');
    }
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
  });

  test('invite validation errors: unknown/revoked/expired/used/mismatch/email-in-use create nothing', async () => {
    const { db, req } = setup();

    // Unknown token.
    let res = await req('POST', '/api/session/setup', {
      email: 'me@example.com',
      password: PASSWORD,
      invite: 'unknown-token',
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('INVITE_INVALID');

    // Revoked token.
    const revoked = createInvite(db, { email: 'revoked@example.com' });
    revokeInvite(db, revoked.id);
    res = await req('POST', '/api/session/setup', {
      email: 'revoked@example.com',
      password: PASSWORD,
      invite: revoked.token,
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('INVITE_INVALID');

    // Expired token.
    const expired = createInvite(db, { email: 'expired@example.com', days: 1, now: Date.now() - 2 * 86400000 });
    res = await req('POST', '/api/session/setup', {
      email: 'expired@example.com',
      password: PASSWORD,
      invite: expired.token,
    });
    expect(res.status).toBe(410);
    expect((await body(res)).error.code).toBe('INVITE_EXPIRED');

    // Email mismatch (case-insensitive normalization on the submitted address).
    const mismatch = createInvite(db, { email: 'alice@example.com' });
    res = await req('POST', '/api/session/setup', {
      email: 'bob@example.com',
      password: PASSWORD,
      invite: mismatch.token,
    });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('INVITE_EMAIL_MISMATCH');

    // Existing account email (the invite was issued before the account existed).
    const inUse = createInvite(db, { email: 'taken@example.com' });
    seedUser(db, { email: 'taken@example.com' });
    res = await req('POST', '/api/session/setup', {
      email: 'TAKEN@example.com',
      password: PASSWORD,
      invite: inUse.token,
    });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('EMAIL_IN_USE');

    // Used token.
    const used = createInvite(db, { email: 'used@example.com' });
    res = await req('POST', '/api/session/setup', {
      email: 'used@example.com',
      password: PASSWORD,
      invite: used.token,
    });
    expect(res.status).toBe(201);
    const cookie = cookieFrom(res);
    res = await req('POST', '/api/session/setup', {
      email: 'used@example.com',
      password: 'another-passphrase-2026',
      invite: used.token,
    });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('INVITE_USED');
    // The used invite row is marked and no additional user/session was created.
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(2);
    const usedRow = db.query('SELECT * FROM invites WHERE id = ?').get(used.id);
    expect(usedRow.used_at).toBeTruthy();
    expect(usedRow.used_by_user_id).toBeTruthy();
    void cookie;
  });

  test('valid invite creates the user, marks the invite used, returns 201 and stores only the hash', async () => {
    const { db, req } = setup();
    const created = createInvite(db, { email: 'friend@example.com' });
    const token = created.token;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const res = await req('POST', '/api/session/setup', {
      email: ' Friend@Example.COM ',
      password: PASSWORD,
      invite: '  ' + token + '  ',
      userAgent: 'Test Browser',
    });
    expect(res.status).toBe(201);
    expect(res.headers.get('set-cookie')).toContain('buujai_session=');
    const data = (await body(res)).data;
    expect(data.user.email).toBe('friend@example.com');
    expect(data.authMode).toBe('password');
    expect(data.idleTimeoutMinutes).toBe(30);
    expect(typeof data.expiresAt).toBe('string');

    const user = db.query('SELECT * FROM users WHERE id = ?').get(data.user.id);
    expect(user.status).toBe('active');
    expect(user.last_active_at).toBeTruthy();
    const inviteRow = db.query('SELECT * FROM invites WHERE id = ?').get(created.id);
    expect(inviteRow.used_at).toBeTruthy();
    expect(inviteRow.used_by_user_id).toBe(data.user.id);
    expect(inviteRow.code_hash).toBe(hashToken(token));
    const inviteDump = JSON.stringify(inviteRow);
    expect(inviteDump).not.toContain(token);

    // Reusing the invite fails with INVITE_USED.
    const second = await req('POST', '/api/session/setup', {
      email: 'friend@example.com',
      password: PASSWORD,
      invite: token,
    });
    expect(second.status).toBe(409);
    expect((await body(second)).error.code).toBe('INVITE_USED');
  });

  test('first account on an empty install is invite-only and setupRequired flips false', async () => {
    const { db, req } = setup();
    const created = createInvite(db, { email: 'first@example.com' });
    let res = await req('GET', '/api/session');
    expect((await body(res)).data.setupRequired).toBe(true);

    const noInvite = await req('POST', '/api/session/setup', {
      email: 'first@example.com',
      password: PASSWORD,
    });
    expect(noInvite.status).toBe(422);
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);

    res = await req('POST', '/api/session/setup', {
      email: 'first@example.com',
      password: PASSWORD,
      invite: created.token,
    });
    expect(res.status).toBe(201);
    res = await req('GET', '/api/session');
    expect((await body(res)).data.setupRequired).toBe(false);
  });

  test('concurrent setup calls with the same invite produce exactly one 201', async () => {
    const { db, req } = setup();
    const created = createInvite(db, { email: 'race@example.com' });
    const payload = { email: 'race@example.com', password: PASSWORD, invite: created.token };
    const results = await Promise.all([
      req('POST', '/api/session/setup', payload),
      req('POST', '/api/session/setup', payload),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s !== 201)).toHaveLength(1);
    const failed = results.find((r) => r.status !== 201);
    const code = (await body(failed)).error.code;
    expect(['INVITE_USED', 'INVITE_EXPIRED', 'INVITE_INVALID']).toContain(code);
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM invites WHERE used_at IS NOT NULL').get().c).toBe(1);
  });

  test('existing payload validation still applies', async () => {
    const { db, req, reqRaw } = setup();
    const email = 'me@example.com';
    const inviteFor = () => {
      const row = db
        .query('SELECT id FROM invites WHERE email = ? AND used_at IS NULL AND revoked_at IS NULL')
        .get(email);
      if (row) revokeInvite(db, row.id);
      return seedInvite(db, { email });
    };

    let res = await req('POST', '/api/session/setup', {
      email: 'not-an-email',
      password: PASSWORD,
      invite: 'x',
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_EMAIL');

    res = await req('POST', '/api/session/setup', {
      email,
      password: 'short',
      invite: inviteFor(),
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');

    res = await req('POST', '/api/session/setup', {
      email,
      password: 'a'.repeat(201),
      invite: inviteFor(),
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');

    res = await req('POST', '/api/session/setup', {
      email,
      password: 'passwordpassword',
      invite: inviteFor(),
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('PASSWORD_BLOCKED');

    res = await req('POST', '/api/session/setup', {
      email,
      password: PASSWORD,
      invite: inviteFor(),
      userAgent: 'x'.repeat(513),
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_USER_AGENT');

    const invite = inviteFor();
    res = await reqRaw('POST', '/api/session/setup', '{bad json', {});
    expect(res.status).toBe(400);
    expect((await body(res)).error.code).toBe('MALFORMED_JSON');

    res = await reqRaw('POST', '/api/session/setup', JSON.stringify({ email, password: PASSWORD, invite }), {
      'content-type': 'text/plain',
    });
    expect(res.status).toBe(415);

    res = await reqRaw(
      'POST',
      '/api/session/setup',
      JSON.stringify({ email, password: PASSWORD, invite, pad: 'x'.repeat(20000) }),
      {}
    );
    expect(res.status).toBe(413);
  });

  test('no invite-management HTTP route exists', async () => {
    const { db, req } = setup();
    const created = createInvite(db, { email: 'me@example.com' });
    const setupRes = await req('POST', '/api/session/setup', {
      email: 'me@example.com',
      password: PASSWORD,
      invite: created.token,
    });
    const cookie = cookieFrom(setupRes);
    for (const path of ['/api/invites', '/api/accounts', '/api/admin']) {
      const unauthGet = await req('GET', path);
      expect(unauthGet.status).toBe(401);
      expect((await body(unauthGet)).error.code).toBe('UNAUTHENTICATED');
      for (const method of ['GET', 'POST']) {
        const res = await req(method, path, method === 'POST' ? {} : undefined, { cookie });
        expect(res.status).toBe(404);
        expect((await body(res)).error.code).toBe('NOT_FOUND');
      }
    }
  });
});
