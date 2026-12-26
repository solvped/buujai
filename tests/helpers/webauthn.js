/**
 * Pure test authenticator for WebAuthn fixtures (023). Uses real node:crypto
 * P-256 / RSA keys, correct clientDataJSON/authData/attestation CBOR and
 * ECDSA DER / PKCS1 signatures. Shared by route tests and the happy-dom fake
 * `navigator.credentials` authenticator.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import {
  decodeBase64Url,
  encodeBase64Url,
  encodeCbor,
} from '../../src/server/services/webauthn.js';

function toBytes(value) {
  if (typeof value === 'string') return decodeBase64Url(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value && value.buffer instanceof ArrayBuffer) {
    return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
  }
  if (Array.isArray(value)) return new Uint8Array(value);
  throw new Error('Unsupported challenge/id value');
}

function concatBytes(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function sha256(bytes) {
  return new Uint8Array(createHash('sha256').update(Buffer.from(bytes)).digest());
}

function uint16(n) {
  return new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
}

function uint32(n) {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function buildCoseKey(publicKeyJwk, alg) {
  if (alg === 'ES256') {
    return encodeCbor(
      new Map([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, decodeBase64Url(publicKeyJwk.x)],
        [-3, decodeBase64Url(publicKeyJwk.y)],
      ])
    );
  }
  if (alg === 'RS256') {
    return encodeCbor(
      new Map([
        [1, 3],
        [3, -257],
        [-1, decodeBase64Url(publicKeyJwk.n)],
        [-2, decodeBase64Url(publicKeyJwk.e)],
      ])
    );
  }
  if (alg === 'UNSUPPORTED') {
    const x = decodeBase64Url(publicKeyJwk.x || '');
    const y = decodeBase64Url(publicKeyJwk.y || '');
    return encodeCbor(
      new Map([
        [1, 2],
        [3, -8],
        [-1, 1],
        [-2, x.length ? x : new Uint8Array(32)],
        [-3, y.length ? y : new Uint8Array(32)],
      ])
    );
  }
  throw new Error('Unsupported test alg: ' + alg);
}

function keyPairFor(alg) {
  if (alg === 'RS256') {
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    return {
      privateKey: pair.privateKey,
      publicKeyJwk: pair.publicKey.export({ format: 'jwk' }),
    };
  }
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    privateKey: pair.privateKey,
    publicKeyJwk: pair.publicKey.export({ format: 'jwk' }),
  };
}

/**
 * @param {{origin?: string, rpId?: string}} [defaults]
 */
export function createSoftAuthenticator(defaults = {}) {
  const defaultOrigin = defaults.origin || 'http://localhost';
  const defaultRpId = defaults.rpId || 'localhost';
  /** @type {Array<object>} */
  const credentials = [];

  function findCredential(credentialId) {
    const idStr = typeof credentialId === 'string' ? credentialId : encodeBase64Url(toBytes(credentialId));
    const found = credentials.find((entry) => entry.credentialId === idStr);
    if (!found) throw new Error('Unknown test credential: ' + idStr);
    return found;
  }

  /**
   * Register a new credential (registration bytes + stored private key).
   * @param {{challenge: unknown, userHandle?: unknown, name?: string, email?: string, alg?: string, backedUp?: boolean, transports?: string[], uv?: boolean, up?: boolean, crossOrigin?: boolean, origin?: string, rpId?: string, exportable?: boolean}} [opts]
   */
  function register(opts = {}) {
    const alg = opts.alg || 'ES256';
    const keyAlg = alg === 'RS256' ? 'RS256' : 'ES256';
    const pair = alg === 'UNSUPPORTED' ? keyPairFor('ES256') : keyPairFor(keyAlg);
    const credentialIdBytes = new Uint8Array(randomBytes(16));
    const credentialId = encodeBase64Url(credentialIdBytes);
    const coseBytes = buildCoseKey(pair.publicKeyJwk, alg);
    const aaguid = new Uint8Array(16);
    const userHandleBytes = opts.userHandle === undefined ? new Uint8Array(0) : toBytes(opts.userHandle);
    const userHandle = userHandleBytes.length ? encodeBase64Url(userHandleBytes) : null;
    const backedUp = !!opts.backedUp;
    const transports = Array.isArray(opts.transports) ? opts.transports : ['internal'];
    const origin = opts.origin || defaultOrigin;
    const rpId = opts.rpId || defaultRpId;
    const challengeBytes = toBytes(opts.challenge);
    const clientData = {
      type: 'webauthn.create',
      challenge: encodeBase64Url(challengeBytes),
      origin,
      crossOrigin: !!opts.crossOrigin,
    };
    const clientDataJSONBytes = new Uint8Array(Buffer.from(JSON.stringify(clientData), 'utf8'));
    let flags = 0x40; // AT
    if (opts.up !== false) flags |= 0x01;
    if (opts.uv !== false) flags |= 0x04;
    if (backedUp) flags |= 0x08 | 0x10;
    const authData = concatBytes(
      sha256(Buffer.from(rpId, 'utf8')),
      new Uint8Array([flags]),
      uint32(0),
      aaguid,
      uint16(credentialIdBytes.length),
      credentialIdBytes,
      coseBytes
    );
    const attestationObjectBytes = encodeCbor({
      fmt: 'none',
      authData,
      attStmt: {},
    });
    const record = {
      credentialId,
      credentialIdBytes,
      privateKey: pair.privateKey,
      publicKeyJwk: pair.publicKeyJwk,
      alg: alg === 'UNSUPPORTED' ? -8 : alg === 'RS256' ? -257 : -7,
      keyAlg,
      signCount: 0,
      backedUp,
      transports,
      userHandleBytes,
      userHandle,
      name: opts.name || 'Passkey',
      email: opts.email || '',
    };
    credentials.push(record);
    return {
      credentialId,
      credentialIdBytes,
      publicKeyCoseBytes: coseBytes,
      alg: record.alg,
      keyAlg,
      signCount: 0,
      backedUp,
      aaguid: encodeBase64Url(aaguid),
      transports,
      clientDataJSONBytes,
      attestationObjectBytes,
      userHandle,
    };
  }

  /**
   * Produce an assertion for a stored credential.
   * @param {{credentialId: string, challenge: unknown, uv?: boolean, up?: boolean, crossOrigin?: boolean, origin?: string, rpId?: string, counter?: number, backedUp?: boolean, userHandle?: unknown, includeUserHandle?: boolean}} opts
   */
  function assert(opts) {
    const record = findCredential(opts.credentialId);
    const origin = opts.origin || defaultOrigin;
    const rpId = opts.rpId || defaultRpId;
    const challengeBytes = toBytes(opts.challenge);
    const clientData = {
      type: 'webauthn.get',
      challenge: encodeBase64Url(challengeBytes),
      origin,
      crossOrigin: !!opts.crossOrigin,
    };
    const clientDataJSONBytes = new Uint8Array(Buffer.from(JSON.stringify(clientData), 'utf8'));
    const newCount = opts.counter !== undefined ? opts.counter : record.signCount + 1;
    let backedUpFlag = false;
    if (opts.backedUp !== undefined) {
      backedUpFlag = !!opts.backedUp;
    } else {
      backedUpFlag = !!record.backedUp;
    }
    let flags = 0;
    if (opts.up !== false) flags |= 0x01;
    if (opts.uv !== false) flags |= 0x04;
    if (backedUpFlag) flags |= 0x08 | 0x10;
    const authData = concatBytes(
      sha256(Buffer.from(rpId, 'utf8')),
      new Uint8Array([flags]),
      uint32(newCount)
    );
    const signedData = concatBytes(authData, sha256(clientDataJSONBytes));
    let signatureBytes;
    if (record.keyAlg === 'RS256') {
      signatureBytes = new Uint8Array(sign('sha256', Buffer.from(signedData), record.privateKey));
    } else {
      signatureBytes = new Uint8Array(
        sign('sha256', Buffer.from(signedData), { key: record.privateKey, dsaEncoding: 'der' })
      );
    }
    if (opts.counter === undefined) record.signCount = newCount;
    if (opts.backedUp !== undefined) record.backedUp = backedUpFlag;
    let userHandleBytes = record.userHandleBytes;
    if (opts.userHandle !== undefined) {
      userHandleBytes = opts.userHandle === null ? new Uint8Array(0) : toBytes(opts.userHandle);
    }
    const includeUserHandle = opts.includeUserHandle !== false && userHandleBytes.length > 0;
    return {
      credentialId: record.credentialId,
      credentialIdBytes: record.credentialIdBytes,
      clientDataJSONBytes,
      authenticatorDataBytes: authData,
      signatureBytes,
      userHandleBytes: includeUserHandle ? userHandleBytes : null,
      signCount: newCount,
      backedUp: backedUpFlag,
    };
  }

  function listCredentials() {
    return credentials.slice();
  }

  function getCredentialRecord(credentialId) {
    return findCredential(credentialId);
  }

  function importCredential(snapshot) {
    const copy = Object.assign({}, snapshot);
    credentials.push(copy);
    return copy;
  }

  function snapshotCredential(credentialId) {
    const record = findCredential(credentialId);
    return Object.assign({}, record);
  }

  function removeAllCredentials() {
    credentials.length = 0;
  }

  return {
    register,
    assert,
    listCredentials,
    getCredentialRecord,
    importCredential,
    snapshotCredential,
    removeAllCredentials,
  };
}

/**
 * Serialize a soft-authenticator registration result into the REST response
 * JSON shape.
 * @param {object} result
 */
export function serializeRegistration(result) {
  return {
    id: result.credentialId,
    rawId: result.credentialId,
    type: 'public-key',
    response: {
      clientDataJSON: encodeBase64Url(result.clientDataJSONBytes),
      attestationObject: encodeBase64Url(result.attestationObjectBytes),
      transports: result.transports,
    },
  };
}

/**
 * Serialize a soft-authenticator assertion result into the REST response JSON
 * shape.
 * @param {object} result
 */
export function serializeAssertion(result) {
  const response = {
    clientDataJSON: encodeBase64Url(result.clientDataJSONBytes),
    authenticatorData: encodeBase64Url(result.authenticatorDataBytes),
    signature: encodeBase64Url(result.signatureBytes),
  };
  if (result.userHandleBytes) response.userHandle = encodeBase64Url(result.userHandleBytes);
  return {
    id: result.credentialId,
    rawId: result.credentialId,
    type: 'public-key',
    response,
  };
}

/**
 * Browser credential-like object for `navigator.credentials.create`.
 * @param {object} result
 */
export function browserRegistrationCredential(result) {
  return {
    id: result.credentialId,
    rawId: result.credentialIdBytes,
    type: 'public-key',
    response: {
      clientDataJSON: result.clientDataJSONBytes,
      attestationObject: result.attestationObjectBytes,
      getTransports: () => result.transports.slice(),
    },
  };
}

/**
 * Browser credential-like object for `navigator.credentials.get`.
 * @param {object} result
 */
export function browserAssertionCredential(result) {
  return {
    id: result.credentialId,
    rawId: result.credentialIdBytes,
    type: 'public-key',
    response: {
      clientDataJSON: result.clientDataJSONBytes,
      authenticatorData: result.authenticatorDataBytes,
      signature: result.signatureBytes,
      userHandle: result.userHandleBytes || null,
    },
  };
}
