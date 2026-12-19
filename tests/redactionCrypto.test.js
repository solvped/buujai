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

const PASSWORD = 'correct horse battery staple';

describe('redaction vault PBKDF2 WebCrypto helpers', () => {
  test('deriveKey returns a non-extractable AES-256-GCM key with 600k iterations and 16-byte salt', async () => {
    expect(crypto.PBKDF2_ITERATIONS).toBe(600000);
    expect(crypto.SALT_BYTES).toBe(16);
    const salt = crypto.generateSalt();
    expect(typeof salt).toBe('string');
    expect(crypto.base64ToBytes(salt).length).toBe(16);

    const key = await crypto.deriveKey(PASSWORD, salt, crypto.PBKDF2_ITERATIONS);
    expect(key.extractable).toBe(false);
    expect(key.algorithm.name).toBe('AES-GCM');
    expect(key.algorithm.length).toBe(256);
  });

  test('same password + salt + iterations derive equivalent keys; different salt or password fails to decrypt', async () => {
    const salt = crypto.generateSalt();
    const keyA = await crypto.deriveKey(PASSWORD, salt, crypto.PBKDF2_ITERATIONS);
    const keyB = await crypto.deriveKey(PASSWORD, salt, crypto.PBKDF2_ITERATIONS);
    const vault = { version: 2, rules: [{ id: 'rr-1', pattern: 'John Smith' }] };
    const envelope = await crypto.encryptJson(vault, keyA);
    expect(await crypto.decryptJson(envelope, keyB)).toEqual(vault);

    const otherSalt = crypto.generateSalt();
    const wrongSaltKey = await crypto.deriveKey(PASSWORD, otherSalt, crypto.PBKDF2_ITERATIONS);
    await expect(crypto.decryptJson(envelope, wrongSaltKey)).rejects.toBeTruthy();

    const wrongPasswordKey = await crypto.deriveKey('wrong password', salt, crypto.PBKDF2_ITERATIONS);
    await expect(crypto.decryptJson(envelope, wrongPasswordKey)).rejects.toBeTruthy();
  });

  test('round-trips JSON without leaking plaintext keyword or password into ciphertext/envelope', async () => {
    const salt = crypto.generateSalt();
    const key = await crypto.deriveKey(PASSWORD, salt, crypto.PBKDF2_ITERATIONS);
    const vault = {
      version: 2,
      rules: [
        {
          id: 'rr-1',
          match: 'word',
          pattern: 'John Smith',
          caseSensitive: false,
          flags: null,
          replacement: '***',
        },
      ],
    };
    const envelope = await crypto.encryptJson(vault, key);
    expect(crypto.base64ToBytes(envelope.iv).length).toBe(12);
    expect(envelope.ciphertext).not.toContain('John Smith');
    expect(envelope.ciphertext).not.toContain(PASSWORD);
    const decodedCiphertext = Buffer.from(envelope.ciphertext, 'base64').toString('utf8');
    expect(decodedCiphertext).not.toContain('John Smith');
    expect(decodedCiphertext).not.toContain(PASSWORD);
    expect(JSON.stringify(envelope)).not.toContain('John Smith');
    expect(JSON.stringify(envelope)).not.toContain(PASSWORD);

    expect(await crypto.decryptJson(envelope, key)).toEqual(vault);
  });

  test('encrypting the same JSON twice uses fresh IVs and ciphertexts', async () => {
    const salt = crypto.generateSalt();
    const key = await crypto.deriveKey(PASSWORD, salt, crypto.PBKDF2_ITERATIONS);
    const vault = { version: 2, rules: [{ id: 'rr-1', pattern: 'secret' }] };
    const a = await crypto.encryptJson(vault, key);
    const b = await crypto.encryptJson(vault, key);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(await crypto.decryptJson(a, key)).toEqual(vault);
    expect(await crypto.decryptJson(b, key)).toEqual(vault);
  });

  test('modified ciphertext, modified IV, or wrong key fails AEAD verification', async () => {
    const salt = crypto.generateSalt();
    const key = await crypto.deriveKey(PASSWORD, salt, crypto.PBKDF2_ITERATIONS);
    const otherSalt = crypto.generateSalt();
    const otherKey = await crypto.deriveKey(PASSWORD, otherSalt, crypto.PBKDF2_ITERATIONS);
    const envelope = await crypto.encryptJson({ version: 2, rules: [] }, key);

    const ctBytes = crypto.base64ToBytes(envelope.ciphertext);
    ctBytes[0] ^= 0xff;
    const tamperedCt = { iv: envelope.iv, ciphertext: crypto.bytesToBase64(ctBytes) };
    await expect(crypto.decryptJson(tamperedCt, key)).rejects.toBeTruthy();

    const ivBytes = crypto.base64ToBytes(envelope.iv);
    ivBytes[0] ^= 0xff;
    const tamperedIv = { iv: crypto.bytesToBase64(ivBytes), ciphertext: envelope.ciphertext };
    await expect(crypto.decryptJson(tamperedIv, key)).rejects.toBeTruthy();

    await expect(crypto.decryptJson(envelope, otherKey)).rejects.toBeTruthy();
  });
});
