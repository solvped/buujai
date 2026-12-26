/**
 * Pure-JS WebAuthn verification for passkey registration/assertion (023).
 *
 * No runtime dependency: CBOR/COSE parsing and ES256/RS256 signature
 * verification use the standard library / built-in Bun crypto (`node:crypto`).
 * Attestation statements are not trusted (`attestation: 'none'`).
 */
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { effectiveRequestOrigin } from '../lib/origin.js';

export const RP_NAME = 'Buujai';
export const CHALLENGE_BYTES = 32;
export const CHALLENGE_TTL_MS = 300000;
export const COSE_ALG_ES256 = -7;
export const COSE_ALG_RS256 = -257;
export const ALLOWED_ALGS = Object.freeze([COSE_ALG_ES256, COSE_ALG_RS256]);
export const ALLOWED_TRANSPORTS = Object.freeze(['usb', 'nfc', 'ble', 'internal']);
export const WEBAUTHN_TIMEOUT_MS = 60000;

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_BE = 0x08;
const FLAG_BS = 0x10;
const FLAG_AT = 0x40;

/**
 * @param {string} code
 * @param {string} [internal]
 * @returns {Error & {code: string}}
 */
function webauthnError(code, internal) {
  const err = new Error(internal || code);
  err.code = code;
  return err;
}

/**
 * Encode bytes as unpadded base64url.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function encodeBase64Url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

/**
 * Strict base64url decode (no padding, canonical characters).
 * @param {unknown} value
 * @returns {Uint8Array}
 */
export function decodeBase64Url(value) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Invalid base64url value');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
    throw new Error('Invalid base64url value');
  }
  const buf = Buffer.from(value, 'base64url');
  if (buf.toString('base64url') !== value) {
    throw new Error('Invalid base64url value');
  }
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * @param {Uint8Array|Buffer|ArrayBuffer} value
 * @returns {Buffer}
 */
function toBuffer(value) {
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  throw new Error('Expected bytes');
}

/**
 * @param {Uint8Array|Buffer|string} value
 * @returns {string} lowercase hex sha-256
 */
export function sha256Hex(value) {
  const hash = createHash('sha256');
  if (typeof value === 'string') hash.update(value, 'utf8');
  else hash.update(toBuffer(value));
  return hash.digest('hex');
}

// ---------------------------------------------------------------------------
// Minimal CBOR (RFC 8949 subset used by WebAuthn)
// ---------------------------------------------------------------------------

/**
 * Decode one CBOR item starting at `offset`.
 * @param {Buffer} buf
 * @param {number} offset
 * @returns {{value: unknown, offset: number}}
 */
function decodeItem(buf, offset) {
  if (offset >= buf.length) throw new Error('Truncated CBOR');
  const initial = buf[offset];
  offset += 1;
  const major = initial >> 5;
  const ai = initial & 0x1f;

  /** @param {number} n */
  function readUint(n) {
    if (offset + n > buf.length) throw new Error('Truncated CBOR');
    let value = 0;
    for (let i = 0; i < n; i++) {
      value = value * 256 + buf[offset + i];
    }
    offset += n;
    if (!Number.isSafeInteger(value)) throw new Error('CBOR integer too large');
    return value;
  }

  /** @returns {number} */
  function readLength() {
    if (ai < 24) return ai;
    if (ai === 24) return readUint(1);
    if (ai === 25) return readUint(2);
    if (ai === 26) return readUint(4);
    if (ai === 27) return readUint(8);
    throw new Error('Unsupported CBOR length');
  }

  if (major === 0) {
    return { value: readLength(), offset };
  }
  if (major === 1) {
    return { value: -1 - readLength(), offset };
  }
  if (major === 2 || major === 3) {
    const length = readLength();
    if (offset + length > buf.length) throw new Error('Truncated CBOR');
    const bytes = buf.subarray(offset, offset + length);
    offset += length;
    if (major === 2) return { value: new Uint8Array(bytes), offset };
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true });
      return { value: decoder.decode(bytes), offset };
    } catch {
      throw new Error('Invalid CBOR text');
    }
  }
  if (major === 4) {
    const length = readLength();
    const arr = [];
    for (let i = 0; i < length; i++) {
      const item = decodeItem(buf, offset);
      arr.push(item.value);
      offset = item.offset;
    }
    return { value: arr, offset };
  }
  if (major === 5) {
    const length = readLength();
    /** @type {Array<[unknown, unknown]>} */
    const entries = [];
    let allStringKeys = true;
    for (let i = 0; i < length; i++) {
      const keyItem = decodeItem(buf, offset);
      offset = keyItem.offset;
      const valueItem = decodeItem(buf, offset);
      offset = valueItem.offset;
      if (typeof keyItem.value !== 'string') allStringKeys = false;
      entries.push([keyItem.value, valueItem.value]);
    }
    if (allStringKeys) {
      /** @type {Record<string, unknown>} */
      const obj = {};
      for (const [key, value] of entries) obj[/** @type {string} */ (key)] = value;
      return { value: obj, offset };
    }
    return { value: new Map(entries), offset };
  }
  if (major === 6) {
    // Tag: skip the tag number and decode the wrapped value.
    readLength();
    return decodeItem(buf, offset);
  }
  if (major === 7) {
    if (ai === 20) return { value: false, offset };
    if (ai === 21) return { value: true, offset };
    if (ai === 22) return { value: null, offset };
    if (ai === 23) return { value: undefined, offset };
    throw new Error('Unsupported CBOR simple value');
  }
  throw new Error('Invalid CBOR major type');
}

/**
 * Decode a complete CBOR document (rejects trailing bytes / malformed input).
 * @param {Uint8Array|Buffer} input
 * @returns {unknown}
 */
export function decodeCbor(input) {
  const buf = toBuffer(input);
  if (buf.length === 0) throw new Error('Empty CBOR');
  const item = decodeItem(buf, 0);
  if (item.offset !== buf.length) throw new Error('Trailing CBOR bytes');
  return item.value;
}

/**
 * Encode a JS value as CBOR (used by test authenticators). Supports unsigned/
 * negative ints, bytes (Uint8Array/Buffer), strings, arrays, Maps/objects,
 * booleans and null.
 * @param {unknown} value
 * @returns {Uint8Array}
 */
export function encodeCbor(value) {
  /** @type {Buffer[]} */
  const chunks = [];

  /** @param {number} major @param {number} n */
  function head(major, n) {
    if (!Number.isInteger(n) || n < 0) throw new Error('CBOR length must be a non-negative integer');
    const prefix = major << 5;
    if (n < 24) {
      chunks.push(Buffer.from([prefix | n]));
    } else if (n < 0x100) {
      chunks.push(Buffer.from([prefix | 24, n]));
    } else if (n < 0x10000) {
      chunks.push(Buffer.from([prefix | 25, (n >> 8) & 0xff, n & 0xff]));
    } else if (n < 0x100000000) {
      const b = Buffer.alloc(5);
      b[0] = prefix | 26;
      b.writeUInt32BE(n, 1);
      chunks.push(b);
    } else {
      const b = Buffer.alloc(9);
      b[0] = prefix | 27;
      b.writeUInt32BE(Math.floor(n / 0x100000000), 1);
      b.writeUInt32BE(n >>> 0, 5);
      chunks.push(b);
    }
  }

  /** @param {unknown} v */
  function item(v) {
    if (typeof v === 'number') {
      if (!Number.isInteger(v)) throw new Error('CBOR only supports integer numbers');
      if (v >= 0) head(0, v);
      else head(1, -1 - v);
      return;
    }
    if (v instanceof Uint8Array) {
      const buf = toBuffer(v);
      head(2, buf.length);
      chunks.push(buf);
      return;
    }
    if (v instanceof ArrayBuffer) {
      const buf = Buffer.from(v);
      head(2, buf.length);
      chunks.push(buf);
      return;
    }
    if (typeof v === 'string') {
      const buf = Buffer.from(v, 'utf8');
      head(3, buf.length);
      chunks.push(buf);
      return;
    }
    if (Array.isArray(v)) {
      head(4, v.length);
      for (const entry of v) item(entry);
      return;
    }
    if (v instanceof Map) {
      head(5, v.size);
      for (const [key, val] of v) {
        item(key);
        item(val);
      }
      return;
    }
    if (v && typeof v === 'object') {
      const entries = Object.entries(v).filter(([, val]) => val !== undefined);
      head(5, entries.length);
      for (const [key, val] of entries) {
        item(key);
        item(val);
      }
      return;
    }
    if (v === false) {
      chunks.push(Buffer.from([0xf4]));
      return;
    }
    if (v === true) {
      chunks.push(Buffer.from([0xf5]));
      return;
    }
    if (v === null) {
      chunks.push(Buffer.from([0xf6]));
      return;
    }
    throw new Error('Unsupported CBOR value');
  }

  item(value);
  return new Uint8Array(Buffer.concat(chunks));
}

// ---------------------------------------------------------------------------
// RP config & options
// ---------------------------------------------------------------------------

/**
 * Resolve the WebAuthn RP ID / expected origin for a request.
 * `BUUJAI_RP_ID` optionally overrides the RP ID (default: effective origin
 * hostname). Origin follows the effective request origin (proxy mode per 021).
 * @param {Request} request
 * @param {URL} url
 * @param {{trustProxy?: boolean}} [options]
 * @returns {{origin: string, rpId: string, rpName: string}}
 */
export function resolveRpConfig(request, url, options = {}) {
  const origin = effectiveRequestOrigin(request, url, { trustProxy: !!(options && options.trustProxy) });
  let hostname;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    hostname = 'localhost';
  }
  const envRpId = typeof process !== 'undefined' && process.env && typeof process.env.BUUJAI_RP_ID === 'string'
    ? process.env.BUUJAI_RP_ID.trim()
    : '';
  return {
    origin,
    rpId: envRpId || hostname,
    rpName: RP_NAME,
  };
}

/**
 * Build a fresh WebAuthn challenge (32 random bytes, base64url).
 * @returns {string}
 */
export function createChallenge() {
  const bytes = new Uint8Array(CHALLENGE_BYTES);
  crypto.getRandomValues(bytes);
  return encodeBase64Url(bytes);
}

/**
 * @param {string|Array<string>|undefined} transports
 * @returns {string[]|undefined}
 */
function normalizeTransports(transports) {
  if (transports === undefined || transports === null) return undefined;
  const list = Array.isArray(transports)
    ? transports
    : typeof transports === 'string'
      ? transports.split(',')
      : [];
  const filtered = [];
  for (const entry of list) {
    const value = String(entry).trim().toLowerCase();
    if (ALLOWED_TRANSPORTS.includes(value) && !filtered.includes(value)) filtered.push(value);
  }
  return filtered.length ? filtered : undefined;
}

/**
 * @param {unknown} transports
 * @returns {string} comma-separated transports (may be empty)
 */
export function transportsToString(transports) {
  const list = normalizeTransports(transports);
  return list ? list.join(',') : '';
}

/**
 * @param {Array<object>} [list]
 * @returns {Array<object>}
 */
function mapCredentials(list) {
  const out = [];
  for (const item of list || []) {
    if (!item) continue;
    const id = item.credential_id || item.credentialId || item.id;
    if (!id) continue;
    const mapped = { type: 'public-key', id };
    const transports = normalizeTransports(item.transports);
    if (transports && transports.length) mapped.transports = transports;
    out.push(mapped);
  }
  return out;
}

/**
 * Registration options (`navigator.credentials.create`).
 * @param {{rp: {id: string, name?: string} | {rpId: string, rpName?: string}, user: {id: string, name?: string}, challenge: string, excludeCredentials?: Array<object>, name?: string}} opts
 * @returns {object}
 */
export function createRegistrationOptions(opts) {
  const rp = opts.rp || {};
  const rpId = rp.id || rp.rpId;
  const rpName = rp.name || rp.rpName || RP_NAME;
  const user = opts.user || {};
  return {
    challenge: opts.challenge,
    rp: { id: rpId, name: rpName },
    user: {
      id: user.id,
      name: user.name || '',
      displayName: user.name || '',
    },
    pubKeyCredParams: [
      { type: 'public-key', alg: COSE_ALG_ES256 },
      { type: 'public-key', alg: COSE_ALG_RS256 },
    ],
    timeout: WEBAUTHN_TIMEOUT_MS,
    attestation: 'none',
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'required',
    },
    excludeCredentials: mapCredentials(opts.excludeCredentials),
  };
}

/**
 * Authentication/assertion options (`navigator.credentials.get`).
 * @param {{rpId: string, challenge: string, allowCredentials?: Array<object>}} opts
 * @returns {object}
 */
export function createAuthenticationOptions(opts) {
  return {
    challenge: opts.challenge,
    rpId: opts.rpId,
    timeout: WEBAUTHN_TIMEOUT_MS,
    userVerification: 'required',
    allowCredentials: mapCredentials(opts.allowCredentials),
  };
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

/**
 * @param {Map<unknown, unknown>|Record<string, unknown>} map
 * @param {unknown} key
 */
function mapGet(map, key) {
  if (map instanceof Map) return map.get(key);
  if (map && typeof map === 'object') return map[String(key)];
  return undefined;
}

/**
 * Parse an authData byte string.
 * @param {Uint8Array} bytes
 * @returns {{rpIdHash: Uint8Array, flags: number, signCount: number, be: boolean, bs: boolean, at: boolean, aaguid?: Uint8Array, credentialId?: Uint8Array, coseBytes?: Uint8Array}}
 */
function parseAuthData(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 37) {
    throw new Error('Malformed authenticator data');
  }
  const buf = toBuffer(bytes);
  const rpIdHash = new Uint8Array(buf.subarray(0, 32));
  const flags = buf[32];
  const signCount = buf.readUInt32BE(33);
  const result = {
    rpIdHash,
    flags,
    signCount,
    be: (flags & FLAG_BE) !== 0,
    bs: (flags & FLAG_BS) !== 0,
    at: (flags & FLAG_AT) !== 0,
  };
  let offset = 37;
  if (result.at) {
    if (offset + 18 > buf.length) throw new Error('Truncated attested credential data');
    result.aaguid = new Uint8Array(buf.subarray(offset, offset + 16));
    offset += 16;
    const idLength = buf.readUInt16BE(offset);
    offset += 2;
    if (idLength === 0 || offset + idLength > buf.length) {
      throw new Error('Malformed credential id length');
    }
    result.credentialId = new Uint8Array(buf.subarray(offset, offset + idLength));
    offset += idLength;
    if (offset >= buf.length) throw new Error('Missing credential public key');
    const decoded = decodeItem(buf, offset);
    // The COSE key bytes are the encoded CBOR item.
    result.coseBytes = new Uint8Array(buf.subarray(offset, decoded.offset));
  }
  return result;
}

/**
 * Parse and validate a COSE credential public key (ES256 or RS256 only).
 * @param {Uint8Array} coseBytes
 * @returns {{alg: number, jwk: object}}
 */
function parseCoseKey(coseBytes) {
  let cose;
  try {
    cose = decodeCbor(coseBytes);
  } catch {
    throw new Error('Malformed COSE key');
  }
  const kty = mapGet(cose, 1);
  const alg = mapGet(cose, 3);
  if (kty === 2 && alg === COSE_ALG_ES256) {
    const crv = mapGet(cose, -1);
    const x = mapGet(cose, -2);
    const y = mapGet(cose, -3);
    if (crv !== 1 || !(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
      throw new Error('Unsupported EC2 key');
    }
    return {
      alg: COSE_ALG_ES256,
      jwk: { kty: 'EC', crv: 'P-256', x: encodeBase64Url(x), y: encodeBase64Url(y) },
    };
  }
  if (kty === 3 && alg === COSE_ALG_RS256) {
    const n = mapGet(cose, -1);
    const e = mapGet(cose, -2);
    if (
      !(n instanceof Uint8Array) ||
      !(e instanceof Uint8Array) ||
      n.length < 128 ||
      e.length === 0 ||
      e.length > 8
    ) {
      throw new Error('Unsupported RSA key');
    }
    return {
      alg: COSE_ALG_RS256,
      jwk: { kty: 'RSA', n: encodeBase64Url(n), e: encodeBase64Url(e) },
    };
  }
  throw new Error('Unsupported credential key algorithm');
}

/**
 * Validate the clientDataJSON structure and return parsed JSON.
 * @param {Uint8Array} bytes
 * @param {{type: string, challenge: string, origin: string}} expected
 * @returns {object}
 */
function verifyClientData(bytes, expected) {
  let parsed;
  try {
    parsed = JSON.parse(toBuffer(bytes).toString('utf8'));
  } catch {
    throw new Error('Malformed clientDataJSON');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('Malformed clientDataJSON');
  if (parsed.type !== expected.type) throw new Error('Unexpected clientData type');
  if (parsed.challenge !== expected.challenge) throw new Error('Challenge mismatch');
  if (parsed.origin !== expected.origin) throw new Error('Origin mismatch');
  if (parsed.crossOrigin === true) throw new Error('Cross-origin ceremony rejected');
  return parsed;
}

/**
 * @param {unknown} response
 * @param {string} expectedType
 * @returns {{id: string, rawIdBytes: Uint8Array, data: object}}
 */
function parseResponseEnvelope(response, expectedType) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw new Error('Malformed response');
  }
  if (response.type !== 'public-key') throw new Error('Unexpected credential type');
  if (typeof response.id !== 'string' || typeof response.rawId !== 'string') {
    throw new Error('Missing credential id');
  }
  const rawIdBytes = decodeBase64Url(response.rawId);
  const idBytes = decodeBase64Url(response.id);
  if (!bytesEqual(rawIdBytes, idBytes)) throw new Error('Credential id mismatch');
  if (!response.response || typeof response.response !== 'object') {
    throw new Error('Malformed credential response');
  }
  if (typeof response.response.clientDataJSON !== 'string') {
    throw new Error('Missing clientDataJSON');
  }
  void expectedType;
  return { id: response.id, rawIdBytes, data: response.response };
}

/**
 * @param {Uint8Array} a @param {Uint8Array} b
 * @returns {boolean}
 */
function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Verify a registration response and return normalized credential fields.
 * @param {{response: object, expectedChallenge: string, expectedOrigin: string, rpId: string}} input
 * @returns {{credentialId: string, publicKey: string, alg: number, signCount: number, aaguid: string, backedUp: boolean, transports: string}}
 */
export function verifyRegistration(input) {
  try {
    const { response, expectedChallenge, expectedOrigin, rpId } = input || {};
    if (!rpId || typeof rpId !== 'string') throw new Error('Missing RP ID');
    const envelope = parseResponseEnvelope(response, 'webauthn.create');
    const clientDataBytes = decodeBase64Url(envelope.data.clientDataJSON);
    verifyClientData(clientDataBytes, {
      type: 'webauthn.create',
      challenge: expectedChallenge,
      origin: expectedOrigin,
    });
    if (typeof envelope.data.attestationObject !== 'string') {
      throw new Error('Missing attestationObject');
    }
    const attestationBytes = decodeBase64Url(envelope.data.attestationObject);
    const attestation = decodeCbor(attestationBytes);
    if (!attestation || typeof attestation !== 'object' || attestation instanceof Map) {
      throw new Error('Malformed attestation object');
    }
    if (typeof attestation.fmt !== 'string') throw new Error('Missing attestation fmt');
    if (!(attestation.authData instanceof Uint8Array)) throw new Error('Missing authData');
    if (!attestation.attStmt || typeof attestation.attStmt !== 'object') {
      throw new Error('Missing attStmt');
    }

    const authData = parseAuthData(attestation.authData);
    const expectedRpIdHash = sha256Hex(rpId);
    if (Buffer.from(authData.rpIdHash).toString('hex') !== expectedRpIdHash) {
      throw new Error('RP ID hash mismatch');
    }
    if ((authData.flags & FLAG_UP) === 0) throw new Error('User presence missing');
    if ((authData.flags & FLAG_UV) === 0) throw new Error('User verification missing');
    if (!authData.at || !authData.credentialId || !authData.coseBytes) {
      throw new Error('Attested credential data missing');
    }
    if (!bytesEqual(authData.credentialId, envelope.rawIdBytes)) {
      throw new Error('Credential id does not match attested data');
    }
    const parsedKey = parseCoseKey(authData.coseBytes);
    return {
      credentialId: encodeBase64Url(authData.credentialId),
      publicKey: encodeBase64Url(authData.coseBytes),
      alg: parsedKey.alg,
      signCount: authData.signCount,
      aaguid: encodeBase64Url(authData.aaguid),
      backedUp: authData.bs,
      transports: transportsToString(envelope.data.transports),
    };
  } catch (err) {
    if (err && err.code === 'REGISTRATION_FAILED') throw err;
    throw webauthnError('REGISTRATION_FAILED', err && err.message ? err.message : 'Registration failed');
  }
}

/**
 * Verify an authentication/assertion response.
 * @param {{response: object, expectedChallenge: string, expectedOrigin: string, rpId: string, credential: object, expectedUserHandle?: string|null}} input
 * @returns {{credentialId: string, signCount: number, backedUp: boolean}}
 */
export function verifyAssertion(input) {
  try {
    const {
      response,
      expectedChallenge,
      expectedOrigin,
      rpId,
      credential,
      expectedUserHandle,
    } = input || {};
    if (!rpId || typeof rpId !== 'string') throw new Error('Missing RP ID');
    if (!credential || typeof credential !== 'object') throw new Error('Missing credential');

    const storedCredentialId = credential.credential_id || credential.credentialId;
    const storedPublicKey = credential.public_key || credential.publicKey;
    if (typeof storedCredentialId !== 'string' || typeof storedPublicKey !== 'string') {
      throw new Error('Invalid stored credential');
    }
    const storedAlg = Number(credential.alg);
    const storedSignCount = Number(credential.signCount ?? credential.sign_count ?? 0) || 0;
    const storedBackedUp =
      credential.backedUp === true ||
      credential.backed_up === true ||
      Number(credential.backed_up) === 1 ||
      Number(credential.backedUp) === 1;

    const envelope = parseResponseEnvelope(response, 'webauthn.get');
    if (envelope.id !== storedCredentialId) throw new Error('Unknown credential id');
    if (!bytesEqual(envelope.rawIdBytes, decodeBase64Url(storedCredentialId))) {
      throw new Error('Credential id mismatch');
    }

    const clientDataBytes = decodeBase64Url(envelope.data.clientDataJSON);
    verifyClientData(clientDataBytes, {
      type: 'webauthn.get',
      challenge: expectedChallenge,
      origin: expectedOrigin,
    });
    if (typeof envelope.data.authenticatorData !== 'string') {
      throw new Error('Missing authenticatorData');
    }
    if (typeof envelope.data.signature !== 'string') throw new Error('Missing signature');
    const authenticatorDataBytes = decodeBase64Url(envelope.data.authenticatorData);
    const signatureBytes = decodeBase64Url(envelope.data.signature);

    const authData = parseAuthData(authenticatorDataBytes);
    if (Buffer.from(authData.rpIdHash).toString('hex') !== sha256Hex(rpId)) {
      throw new Error('RP ID hash mismatch');
    }
    if ((authData.flags & FLAG_UP) === 0) throw new Error('User presence missing');
    if ((authData.flags & FLAG_UV) === 0) throw new Error('User verification missing');

    if (envelope.data.userHandle !== undefined && envelope.data.userHandle !== null) {
      let userHandleBytes;
      try {
        userHandleBytes = decodeBase64Url(envelope.data.userHandle);
      } catch {
        throw new Error('Malformed userHandle');
      }
      if (expectedUserHandle) {
        if (encodeBase64Url(userHandleBytes) !== expectedUserHandle) {
          throw new Error('userHandle mismatch');
        }
      }
    }

    const storedKey = parseCoseKey(decodeBase64Url(storedPublicKey));
    if (storedAlg !== storedKey.alg) throw new Error('Stored algorithm mismatch');
    const clientHash = createHash('sha256').update(toBuffer(clientDataBytes)).digest();
    const signedData = Buffer.concat([toBuffer(authenticatorDataBytes), clientHash]);
    let verified = false;
    try {
      const key = createPublicKey({ key: storedKey.jwk, format: 'jwk' });
      if (storedKey.alg === COSE_ALG_ES256) {
        verified = cryptoVerify('sha256', signedData, { key, dsaEncoding: 'der' }, signatureBytes);
      } else {
        verified = cryptoVerify('sha256', signedData, key, signatureBytes);
      }
    } catch {
      verified = false;
    }
    if (!verified) throw new Error('Signature verification failed');

    const newCount = authData.signCount;
    if (newCount === 0) {
      if (!(storedSignCount === 0 || storedBackedUp || authData.bs)) {
        throw new Error('Sign counter regression');
      }
    } else if (newCount <= storedSignCount) {
      throw new Error('Sign counter not increasing');
    }

    return {
      credentialId: storedCredentialId,
      signCount: newCount > storedSignCount ? newCount : storedSignCount,
      backedUp: authData.bs,
    };
  } catch (err) {
    if (err && err.code === 'PASSKEY_VERIFICATION_FAILED') throw err;
    throw webauthnError(
      'PASSKEY_VERIFICATION_FAILED',
      err && err.message ? err.message : 'Assertion failed'
    );
  }
}
