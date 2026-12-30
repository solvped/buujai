import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const crypto = loader.load('util/crypto');
const importUtil = loader.load('util/import');

const PASSWORD = 'correct horse battery staple';
const EMAIL = 'me@example.com';

async function manualKek(password, email, saltBase64, iterations, secretKeyCanonical) {
  const subtle = globalThis.crypto.subtle;
  const enc = new TextEncoder();
  const storedSalt = crypto.base64ToBytes(saltBase64);
  const emailBytes = enc.encode(String(email).trim().toLowerCase());
  const saltKey = await subtle.importKey('raw', storedSalt, 'HKDF', false, ['deriveBits']);
  const pbkdf2Salt = new Uint8Array(
    await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: emailBytes, info: enc.encode(crypto.ACCOUNT_SALT_INFO) },
      saltKey,
      256
    )
  );
  const pwKey = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const passwordKey = new Uint8Array(
    await subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: pbkdf2Salt, iterations },
      pwKey,
      256
    )
  );
  const skKey = await subtle.importKey('raw', crypto.hexToBytes(secretKeyCanonical), 'HKDF', false, ['deriveBits']);
  const secretStream = new Uint8Array(
    await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: emailBytes, info: enc.encode(crypto.SECRET_KEY_INFO) },
      skKey,
      256
    )
  );
  const kekBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) kekBytes[i] = passwordKey[i] ^ secretStream[i];
  return subtle.importKey('raw', kekBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

let cachedEnvelope = null;
async function fixtureEnvelope() {
  if (!cachedEnvelope) {
    cachedEnvelope = await crypto.createVaultEnvelope(PASSWORD, EMAIL);
  }
  return cachedEnvelope;
}

describe('010 vault crypto — key hierarchy', () => {
  test('constants match the spec', () => {
    expect(crypto.VAULT_VERSION).toBe(3);
    expect(crypto.ALG).toBe('AES-GCM');
    expect(crypto.KDF).toBe('2SKD-PBKDF2-SHA-256+HKDF-SHA-256');
    expect(crypto.PBKDF2_ITERATIONS).toBe(650000);
    expect(crypto.SALT_BYTES).toBe(16);
    expect(crypto.SECRET_KEY_BYTES).toBe(16);
    expect(crypto.DEK_BYTES).toBe(32);
    expect(crypto.IV_BYTES).toBe(12);
    expect(crypto.RECORD_FORMAT_VERSION).toBe(2);
    expect(crypto.RECORD_AAD_PREFIX).toBe('buujai-record-v1:');
  });

  test('deriveKek equals independently computed 2SKD key and is non-extractable', async () => {
    const salt = crypto.generateSalt();
    const secretKey = crypto.generateSecretKey();
    const key = await crypto.deriveKek(PASSWORD, EMAIL, salt, 1000, secretKey);
    expect(key.extractable).toBe(false);
    expect(key.algorithm.name).toBe('AES-GCM');
    expect(key.algorithm.length).toBe(256);

    const manual = await manualKek(PASSWORD, EMAIL, salt, 1000, secretKey);
    const iv = new Uint8Array(12);
    const plaintext = new TextEncoder().encode('two-secret key derivation');
    const ct = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
    const dec = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, manual, ct);
    expect(new TextDecoder().decode(dec)).toBe('two-secret key derivation');
  });

  test('normalizeAccountEmail and changed secrets produce a different KEK', async () => {
    expect(crypto.normalizeAccountEmail(' Me@Example.com ')).toBe('me@example.com');
    const salt = crypto.generateSalt();
    const secretKey = crypto.generateSecretKey();
    const key = await crypto.deriveKek(PASSWORD, ' Me@Example.com ', salt, 1000, secretKey);
    const key2 = await crypto.deriveKek(PASSWORD, 'me@example.com', salt, 1000, secretKey);
    const iv = new Uint8Array(12);
    const ct = await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode('same')
    );
    expect(
      new TextDecoder().decode(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key2, ct))
    ).toBe('same');
  });

  test('unwrapDek succeeds only with the matching KEK; wrong password/email/salt/Secret Key fails', async () => {
    const envelope = await fixtureEnvelope();
    const kek = await crypto.deriveKek(PASSWORD, EMAIL, envelope.salt, envelope.iterations, envelope.secretKey);
    const dekKey = await crypto.unwrapDek(envelope, kek);
    expect(dekKey.extractable).toBe(false);
    expect(dekKey.algorithm.name).toBe('AES-GCM');
    const ct = await crypto.encryptRecord('0123456789abcdef0123456789abcdef', { v: 2, kind: 'tag' }, dekKey);
    expect(ct.ciphertext.length).toBeGreaterThan(0);

    const wrongPassword = await crypto.deriveKek('wrong password', EMAIL, envelope.salt, envelope.iterations, envelope.secretKey);
    await expect(crypto.unwrapDek(envelope, wrongPassword)).rejects.toBeTruthy();
    const wrongEmail = await crypto.deriveKek(PASSWORD, 'other@example.com', envelope.salt, envelope.iterations, envelope.secretKey);
    await expect(crypto.unwrapDek(envelope, wrongEmail)).rejects.toBeTruthy();
    const wrongSecret = await crypto.deriveKek(PASSWORD, EMAIL, envelope.salt, envelope.iterations, crypto.generateSecretKey());
    await expect(crypto.unwrapDek(envelope, wrongSecret)).rejects.toBeTruthy();
    const otherSalt = crypto.generateSalt();
    const wrongSalt = await crypto.deriveKek(PASSWORD, EMAIL, otherSalt, envelope.iterations, envelope.secretKey);
    await expect(crypto.unwrapDek(envelope, wrongSalt)).rejects.toBeTruthy();
  });

  test('vault envelope shape, fresh salt/IV/ciphertext and no plaintext/secrets', async () => {
    const a = await crypto.createVaultEnvelope(PASSWORD, EMAIL);
    const b = await crypto.createVaultEnvelope(PASSWORD, EMAIL);
    expect(a.version).toBe(3);
    expect(a.alg).toBe('AES-GCM');
    expect(a.kdf).toBe('2SKD-PBKDF2-SHA-256+HKDF-SHA-256');
    expect(a.iterations).toBe(650000);
    expect(crypto.base64ToBytes(a.salt).length).toBe(16);
    expect(crypto.base64ToBytes(a.iv).length).toBe(12);
    expect(crypto.base64ToBytes(a.ciphertext).length).toBe(48);
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    const json = JSON.stringify({
      version: a.version,
      alg: a.alg,
      kdf: a.kdf,
      iterations: a.iterations,
      salt: a.salt,
      iv: a.iv,
      ciphertext: a.ciphertext,
    });
    expect(json).not.toContain(PASSWORD);
    expect(json).not.toContain(a.secretKey);
    expect(Buffer.from(a.ciphertext, 'base64').toString('utf8')).not.toContain(PASSWORD);

    // wrong AAD fails
    const kek = await crypto.deriveKek(PASSWORD, EMAIL, a.salt, a.iterations, a.secretKey);
    const iv = new Uint8Array(12);
    const wrongAad = await globalThis.crypto.subtle
      .encrypt(
        { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('wrong-aad') },
        await manualKek(PASSWORD, EMAIL, a.salt, a.iterations, a.secretKey),
        new Uint8Array(32)
      )
      .catch(() => null);
    expect(wrongAad).not.toBeNull();
    const badAadEnvelope = {
      ...a,
      iv: crypto.bytesToBase64(iv),
      ciphertext: crypto.bytesToBase64(new Uint8Array(wrongAad)),
    };
    await expect(crypto.unwrapDek(badAadEnvelope, kek)).rejects.toBeTruthy();
  });

  test('Secret Key generate/format/normalize', () => {
    const key = crypto.generateSecretKey();
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    const formatted = crypto.formatSecretKey(key);
    expect(formatted).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/);
    expect(formatted.length).toBe(35);
    expect(crypto.normalizeSecretKey(formatted.toUpperCase())).toBe(key);
    expect(crypto.normalizeSecretKey('  ' + formatted.replace(/-/g, ' ') + ' ')).toBe(key);
    expect(() => crypto.normalizeSecretKey('abc')).toThrow();
    expect(() => crypto.normalizeSecretKey('z'.repeat(32))).toThrow(/32 hexadecimal/);
    try {
      crypto.normalizeSecretKey('abc');
    } catch (err) {
      expect(err.message).toBe('Secret Key must be 32 hexadecimal characters.');
    }
  });
});

describe('010 vault crypto — records & trusted device', () => {
  test('encryptRecord/decryptRecord round-trip, fresh IVs and tamper/swap rejection', async () => {
    const envelope = await fixtureEnvelope();
    const kek = await crypto.deriveKek(PASSWORD, EMAIL, envelope.salt, envelope.iterations, envelope.secretKey);
    const dekKey = await crypto.unwrapDek(envelope, kek);
    const id = crypto.generateRecordId();
    const payload = { v: 2, kind: 'tag', name: 'secret-tag', color: '#198754', createdAt: new Date().toISOString() };
    const a = await crypto.encryptRecord(id, payload, dekKey);
    const b = await crypto.encryptRecord(id, payload, dekKey);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(await crypto.decryptRecord(id, a, dekKey)).toEqual(payload);
    expect(JSON.stringify(a)).not.toContain('secret-tag');
    expect(Buffer.from(a.ciphertext, 'base64').toString('utf8')).not.toContain('secret-tag');

    const otherId = crypto.generateRecordId();
    await expect(crypto.decryptRecord(otherId, a, dekKey)).rejects.toBeTruthy();
    const ctBytes = crypto.base64ToBytes(a.ciphertext);
    ctBytes[0] ^= 0xff;
    await expect(
      crypto.decryptRecord(id, { iv: a.iv, ciphertext: crypto.bytesToBase64(ctBytes) }, dekKey)
    ).rejects.toBeTruthy();
    const ivBytes = crypto.base64ToBytes(a.iv);
    ivBytes[0] ^= 0xff;
    await expect(
      crypto.decryptRecord(id, { iv: crypto.bytesToBase64(ivBytes), ciphertext: a.ciphertext }, dekKey)
    ).rejects.toBeTruthy();
    const otherKey = crypto.hexToBytes(crypto.generateSecretKey() + crypto.generateSecretKey());
    const otherDek = await globalThis.crypto.subtle.importKey(
      'raw',
      new Uint8Array(32).fill(7),
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt']
    );
    await expect(crypto.decryptRecord(id, a, otherDek)).rejects.toBeTruthy();
    expect(otherKey.length).toBe(32);
  });

  test('legacy v1 trusted-device record wraps/unwraps the DEK, checks fingerprint and rejects tampering', async () => {
    const envelope = await fixtureEnvelope();
    const dekBytes = crypto.hexToBytes('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff');
    const record = await crypto.createLegacyTrustedDeviceRecord({
      secretKey: envelope.secretKey,
      dekBytes,
      envelope,
    });
    expect(record.version).toBe(1);
    expect(record.secretKey).toBe(envelope.secretKey);
    expect(crypto.isValidLegacyTrustedDeviceRecord(record)).toBe(true);
    expect(JSON.stringify(record)).not.toContain(PASSWORD);
    expect(JSON.stringify(record)).not.toContain('secret-tag');
    const dekKey = await crypto.unwrapLegacyTrustedDek(record, envelope);
    expect(dekKey.extractable).toBe(false);
    expect(dekKey.algorithm.name).toBe('AES-GCM');
    const id = crypto.generateRecordId();
    const enc = await crypto.encryptRecord(id, { v: 2, kind: 'tag', name: 'x' }, dekKey);
    expect((await crypto.decryptRecord(id, enc, dekKey)).name).toBe('x');

    await expect(crypto.unwrapLegacyTrustedDek(record, 'f'.repeat(64))).rejects.toBeTruthy();
    const tampered = { ...record, wrappedDek: 'A'.repeat(64) };
    await expect(crypto.unwrapLegacyTrustedDek(tampered, envelope)).rejects.toBeTruthy();
    expect(crypto.isValidLegacyTrustedDeviceRecord({ ...record, version: 2 })).toBe(false);
    expect(crypto.isValidLegacyTrustedDeviceRecord(null)).toBe(false);
    expect(crypto.isValidLegacyTrustedDeviceRecord({})).toBe(false);
  });

  test('isValidDeviceMarker accepts only exact v3 markers with a UUID deviceId and 64-hex fingerprint', () => {
    const fingerprint = 'a'.repeat(64);
    const deviceId = '11111111-1111-4111-8111-111111111111';
    expect(crypto.isValidDeviceMarker({ version: 3, deviceId, vaultFingerprint: fingerprint })).toBe(true);
    expect(crypto.isValidDeviceMarker({ version: 2, vaultFingerprint: fingerprint })).toBe(false);
    expect(crypto.isValidDeviceMarker({ version: 3, vaultFingerprint: fingerprint })).toBe(false);
    expect(crypto.isValidDeviceMarker({ version: 3, deviceId: 'not-a-uuid', vaultFingerprint: fingerprint })).toBe(false);
    expect(crypto.isValidDeviceMarker({ version: 3, deviceId, vaultFingerprint: 'z'.repeat(64) })).toBe(false);
    expect(crypto.isValidDeviceMarker({ version: 3, deviceId, vaultFingerprint: 'a'.repeat(63) })).toBe(false);
    expect(
      crypto.isValidDeviceMarker({ version: 3, deviceId, vaultFingerprint: fingerprint, secretKey: 'x' })
    ).toBe(false);
    expect(crypto.isValidDeviceMarker(null)).toBe(false);
    expect(crypto.isValidDeviceMarker('marker')).toBe(false);
    expect(crypto.isValidDeviceMarker([])).toBe(false);
    const generated = crypto.generateDeviceId();
    expect(crypto.isValidDeviceId(generated)).toBe(true);
    expect(generated).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(crypto.isValidDeviceId('not-a-uuid')).toBe(false);
  });

  test('createVaultEnvelope supports deterministic dekBytes and rejects invalid lengths', async () => {
    const dekBytes = crypto.hexToBytes('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff');
    const envelope = await crypto.createVaultEnvelope(PASSWORD, EMAIL, {
      secretKey: crypto.generateSecretKey(),
      iterations: 1000,
      dekBytes,
    });
    expect(envelope.version).toBe(3);
    expect(envelope.dekKey.extractable).toBe(false);
    expect(envelope.dekKey.algorithm.name).toBe('AES-GCM');
    expect(envelope.dekKey.usages).toEqual(['encrypt', 'decrypt']);
    // Caller's deterministic bytes are not mutated/zeroed.
    expect(Array.from(dekBytes).every((b) => b === 0)).toBe(false);
    for (const bad of [new Uint8Array(31), new Uint8Array(33), 'not-bytes', null]) {
      await expect(
        crypto.createVaultEnvelope(PASSWORD, EMAIL, { iterations: 1000, dekBytes: bad })
      ).rejects.toBeTruthy();
    }
  });

  test('rewrapVaultEnvelope re-wraps the same DEK from the existing envelope with a new password and fresh salt/IV', async () => {
    const envelope = await fixtureEnvelope();
    const newPassword = 'a brand new password';
    const rewrapped = await crypto.rewrapVaultEnvelope({
      currentPassword: PASSWORD,
      newPassword: newPassword,
      email: EMAIL,
      secretKey: envelope.secretKey,
      envelope: envelope,
    });
    expect(rewrapped.version).toBe(3);
    expect(rewrapped.alg).toBe('AES-GCM');
    expect(rewrapped.kdf).toBe('2SKD-PBKDF2-SHA-256+HKDF-SHA-256');
    expect(rewrapped.iterations).toBe(650000);
    expect(rewrapped.salt).not.toBe(envelope.salt);
    expect(rewrapped.iv).not.toBe(envelope.iv);
    expect(rewrapped.ciphertext).not.toBe(envelope.ciphertext);
    expect(crypto.base64ToBytes(rewrapped.salt).length).toBe(16);
    expect(crypto.base64ToBytes(rewrapped.iv).length).toBe(12);
    expect(crypto.base64ToBytes(rewrapped.ciphertext).length).toBe(48);

    const oldKek = await crypto.deriveKek(PASSWORD, EMAIL, rewrapped.salt, rewrapped.iterations, envelope.secretKey);
    await expect(crypto.unwrapDek(rewrapped, oldKek)).rejects.toBeTruthy();

    const newKek = await crypto.deriveKek(newPassword, EMAIL, rewrapped.salt, rewrapped.iterations, envelope.secretKey);
    const newDek = await crypto.unwrapDek(rewrapped, newKek);
    expect(newDek.extractable).toBe(false);

    // Existing record ciphertext still decrypts with the re-wrapped DEK.
    const id = crypto.generateRecordId();
    const payload = { v: 2, kind: 'tag', name: 'existing', color: '#198754', createdAt: new Date().toISOString() };
    const env = await crypto.encryptRecord(id, payload, envelope.dekKey);
    expect(await crypto.decryptRecord(id, env, newDek)).toEqual(payload);
  });

  test('rewrapVaultEnvelope rejects wrong secrets, malformed secret keys and malformed envelopes', async () => {
    const envelope = await crypto.createVaultEnvelope(PASSWORD, EMAIL, { iterations: 1000 });
    const newPassword = 'a brand new password';
    const wrongCurrent = crypto.rewrapVaultEnvelope({
      currentPassword: 'wrong password',
      newPassword,
      email: EMAIL,
      secretKey: envelope.secretKey,
      envelope,
      iterations: 1000,
    });
    await expect(wrongCurrent).rejects.toMatchObject({
      code: 'UNLOCK_FAILED',
      message: 'Incorrect password or Secret Key.',
    });
    const wrongSecret = crypto.rewrapVaultEnvelope({
      currentPassword: PASSWORD,
      newPassword,
      email: EMAIL,
      secretKey: crypto.generateSecretKey(),
      envelope,
      iterations: 1000,
    });
    await expect(wrongSecret).rejects.toMatchObject({
      code: 'UNLOCK_FAILED',
      message: 'Incorrect password or Secret Key.',
    });
    await expect(
      crypto.rewrapVaultEnvelope({
        currentPassword: PASSWORD,
        newPassword,
        email: EMAIL,
        secretKey: 'not-a-secret',
        envelope,
        iterations: 1000,
      })
    ).rejects.toMatchObject({ code: 'INVALID_SECRET_KEY' });
    await expect(
      crypto.rewrapVaultEnvelope({
        currentPassword: PASSWORD,
        newPassword,
        email: EMAIL,
        secretKey: envelope.secretKey,
        envelope: { version: 3 },
      })
    ).rejects.toMatchObject({ code: 'INVALID_VAULT' });
    await expect(
      crypto.rewrapVaultEnvelope({
        currentPassword: PASSWORD,
        newPassword,
        email: EMAIL,
        secretKey: envelope.secretKey,
        envelope: null,
      })
    ).rejects.toMatchObject({ code: 'INVALID_VAULT' });

    // Allowed test overrides for salt/iv/iterations.
    const salt = crypto.generateSalt();
    const iv = crypto.bytesToBase64(new Uint8Array(12).fill(9));
    const rewrapped = await crypto.rewrapVaultEnvelope({
      currentPassword: PASSWORD,
      newPassword,
      email: EMAIL,
      secretKey: envelope.secretKey,
      envelope,
      salt,
      iv,
      iterations: 1000,
    });
    expect(rewrapped.salt).toBe(salt);
    expect(rewrapped.iv).toBe(iv);
    expect(rewrapped.iterations).toBe(1000);
  });

  test('util/crypto export surface uses v3 constants and removes raw DEK / v1 API', () => {
    expect(crypto.TRUSTED_DEVICE_STORAGE_KEY).toBe('buujai.trustedDevice.v3');
    expect(crypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY).toBe('buujai.trustedDevice.v2');
    expect(crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY).toBe('buujai.trustedDevice.v1');
    expect(crypto.TRUSTED_DEVICE_VERSION).toBe(3);
    expect(crypto.getRawDekBytes).toBeUndefined();
    expect(crypto.createTrustedDeviceRecord).toBeUndefined();
    expect(crypto.isValidTrustedDeviceRecord).toBeUndefined();
    expect(crypto.unwrapTrustedDek).toBeUndefined();
    expect(typeof crypto.createLegacyTrustedDeviceRecord).toBe('function');
    expect(typeof crypto.isValidLegacyTrustedDeviceRecord).toBe('function');
    expect(typeof crypto.unwrapLegacyTrustedDek).toBe('function');
    expect(typeof crypto.isValidDeviceMarker).toBe('function');
  });

  test('remembered-account hint storage key and validation', () => {
    expect(crypto.REMEMBERED_ACCOUNT_STORAGE_KEY).toBe('buujai.rememberedAccount.v1');
    expect(crypto.REMEMBERED_ACCOUNT_VERSION).toBe(1);
    const fingerprint = 'a'.repeat(64);
    const valid = { version: 1, email: 'me@example.com', vaultFingerprint: fingerprint };
    expect(crypto.isValidRememberedAccount(valid)).toBe(true);
    expect(crypto.createRememberedAccount(' Me@Example.com ', fingerprint)).toEqual(valid);
    expect(crypto.createRememberedAccount('not-an-email', fingerprint)).toBeNull();
    expect(crypto.createRememberedAccount('me@example.com', 'xyz')).toBeNull();

    expect(crypto.isValidRememberedAccount(null)).toBe(false);
    expect(crypto.isValidRememberedAccount([])).toBe(false);
    expect(crypto.isValidRememberedAccount({ ...valid, version: 2 })).toBe(false);
    expect(crypto.isValidRememberedAccount({ ...valid, extra: 'x' })).toBe(false);
    expect(crypto.isValidRememberedAccount({ version: 1, email: 'me@example.com' })).toBe(false);
    expect(crypto.isValidRememberedAccount({ ...valid, email: ' Me@Example.com ' })).toBe(false);
    expect(crypto.isValidRememberedAccount({ ...valid, email: 'bad' })).toBe(false);
    expect(crypto.isValidRememberedAccount({ ...valid, email: '' })).toBe(false);
    expect(crypto.isValidRememberedAccount({ ...valid, vaultFingerprint: 'a'.repeat(63) })).toBe(false);
    expect(crypto.isValidRememberedAccount({ ...valid, vaultFingerprint: 'A'.repeat(64) })).toBe(false);
    expect(crypto.isValidRememberedAccount({ ...valid, vaultFingerprint: 123 })).toBe(false);
  });

  test('sha256Hex fingerprint matches the 001 formula and normalizeTitle', async () => {
    const tx = { occurredOn: '2026-03-01', title: '  RE WE  ', amountMinor: -4210, currency: 'EUR' };
    const expected = new Bun.CryptoHasher('sha256')
      .update(`2026-03-01\u0000${importUtil.normalizeTitle(tx.title)}\u0000-4210\u0000EUR`)
      .digest('hex');
    expect(importUtil.normalizeTitle(tx.title)).toBe('re we');
    expect(await crypto.sha256Hex(`2026-03-01\u0000${importUtil.normalizeTitle(tx.title)}\u0000-4210\u0000EUR`)).toBe(expected);
  });
});
