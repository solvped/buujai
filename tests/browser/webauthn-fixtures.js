/**
 * Real-crypto fake WebAuthn authenticator for the happy-dom browser harness
 * (023). Installed on `window.navigator.credentials` (create/get) with P-256
 * keys (or RSA for alg switch), correct clientDataJSON/authData/attestation
 * CBOR and signature; switches for cancel, missing UV/UP, wrong origin,
 * unsupported alg, counter regression, wrong userHandle and unsupported.
 */
import { randomBytes } from 'node:crypto';
import {
  browserAssertionCredential,
  browserRegistrationCredential,
  createSoftAuthenticator,
} from '../helpers/webauthn.js';
import { encodeBase64Url } from '../../src/server/services/webauthn.js';

/** @type {WeakMap<object, Array<object>>} */
const seededByDb = new WeakMap();

/**
 * Register a stored credential snapshot so browser envs created for `db` can
 * adopt its private key (used by `seedPasskeyUser`).
 * @param {object} db
 * @param {object} snapshot
 */
export function registerSeededCredential(db, snapshot) {
  if (!db || typeof db !== 'object') return;
  let list = seededByDb.get(db);
  if (!list) {
    list = [];
    seededByDb.set(db, list);
  }
  list.push(snapshot);
}

/**
 * @param {object} db
 * @returns {Array<object>}
 */
export function getSeededCredentials(db) {
  return db && typeof db === 'object' ? (seededByDb.get(db) || []).slice() : [];
}

function cancelError() {
  const err = new Error('The operation either timed out or was not allowed.');
  err.name = 'NotAllowedError';
  return err;
}

/**
 * Create + install a fake credentials implementation on a happy-dom window.
 * @param {import('happy-dom').Window} win
 * @param {{unsupported?: boolean, credentials?: Array<object>}} [opts]
 */
export function createFakeAuthenticator(win, opts = {}) {
  const soft = createSoftAuthenticator({
    origin: win.location.origin,
    rpId: win.location.hostname,
  });
  for (const snapshot of opts.credentials || []) {
    soft.importCredential(snapshot);
  }
  const switches = {
    cancel: false,
    missingUV: false,
    missingUP: false,
    wrongOrigin: false,
    wrongUserHandle: false,
    counterRegression: false,
    alg: 'ES256',
    unsupported: !!opts.unsupported,
  };

  /** @type {Array<{kind: string, entered: Promise<void>, resolve: Function, reject: Function, _signalEntered: Function, _gate: Promise<void>}>} */
  const holds = [];

  /**
   * Hold the next `create` or `get` ceremony until `resolve()` or `reject(err)`
   * is called. `entered` resolves once the fake ceremony reaches the barrier.
   * @param {'get'|'create'|'any'} [kind='any']
   */
  function holdNext(kind) {
    const normalized = kind || 'any';
    let signalEntered;
    const entered = new Promise((resolve) => {
      signalEntered = resolve;
    });
    let resolveGate;
    let rejectGate;
    const gate = new Promise((resolve, reject) => {
      resolveGate = resolve;
      rejectGate = reject;
    });
    let enteredFlag = false;
    const ticket = {
      kind: normalized,
      entered,
      isEntered() {
        return enteredFlag;
      },
      resolve() {
        resolveGate();
      },
      reject(err) {
        const failure =
          err ||
          Object.assign(new Error('The operation either timed out or was not allowed.'), {
            name: 'NotAllowedError',
          });
        rejectGate(failure);
      },
      _signalEntered: () => {
        enteredFlag = true;
        signalEntered();
      },
      _gate: gate,
    };
    holds.push(ticket);
    return ticket;
  }

  function takeHold(kind) {
    for (let i = 0; i < holds.length; i++) {
      const entry = holds[i];
      if (entry.kind === kind || entry.kind === 'any') {
        holds.splice(i, 1);
        return entry;
      }
    }
    return null;
  }

  async function waitAtHold(kind) {
    const hold = takeHold(kind);
    if (!hold) return;
    hold._signalEntered();
    await hold._gate;
  }

  async function create(options) {
    const publicKey = options && options.publicKey ? options.publicKey : {};
    if (switches.unsupported) throw cancelError();
    if (switches.cancel) throw cancelError();
    await waitAtHold('create');
    const challenge = publicKey.challenge;
    const rpId = (publicKey.rp && publicKey.rp.id) || win.location.hostname;
    const origin = switches.wrongOrigin ? 'https://evil.example' : win.location.origin;
    const userHandle = publicKey.user && publicKey.user.id ? publicKey.user.id : undefined;
    const result = soft.register({
      challenge,
      userHandle,
      rpId,
      origin,
      alg: switches.alg || 'ES256',
      uv: !switches.missingUV,
      up: !switches.missingUP,
      transports: ['internal'],
    });
    return browserRegistrationCredential(result);
  }

  async function get(options) {
    const publicKey = options && options.publicKey ? options.publicKey : {};
    if (switches.unsupported) throw cancelError();
    if (switches.cancel) throw cancelError();
    await waitAtHold('get');
    const allow = Array.isArray(publicKey.allowCredentials) ? publicKey.allowCredentials : [];
    const stored = soft.listCredentials();
    let match = null;
    if (allow.length > 0) {
      const allowedIds = allow.map((item) =>
        typeof item.id === 'string' ? item.id : encodeBase64Url(item.id)
      );
      match = stored.find((entry) => allowedIds.includes(entry.credentialId)) || null;
    }
    if (!match && stored.length > 0) match = stored[stored.length - 1];
    if (!match) throw cancelError();
    const rpId = publicKey.rpId || win.location.hostname;
    const origin = switches.wrongOrigin ? 'https://evil.example' : win.location.origin;
    let counter;
    if (switches.counterRegression) {
      counter = Math.max(0, match.signCount);
    }
    let userHandle;
    if (switches.wrongUserHandle) userHandle = new Uint8Array(randomBytes(16));
    const result = soft.assert({
      credentialId: match.credentialId,
      challenge: publicKey.challenge,
      rpId,
      origin,
      uv: !switches.missingUV,
      up: !switches.missingUP,
      counter,
      userHandle,
    });
    return browserAssertionCredential(result);
  }

  const credentialsApi = { create, get };
  let installed = false;

  function install() {
    if (switches.unsupported) {
      try {
        win.PublicKeyCredential = undefined;
      } catch {
        /* ignore */
      }
      try {
        Object.defineProperty(win.navigator, 'credentials', {
          value: undefined,
          configurable: true,
          writable: true,
        });
      } catch {
        /* ignore */
      }
      installed = true;
      return;
    }
    try {
      win.PublicKeyCredential = function PublicKeyCredential() {};
    } catch {
      /* ignore */
    }
    try {
      Object.defineProperty(win.navigator, 'credentials', {
        value: credentialsApi,
        configurable: true,
        writable: true,
      });
    } catch {
      /* existing navigator may be non-configurable; best effort */
    }
    installed = true;
  }

  function uninstall() {
    try {
      win.PublicKeyCredential = undefined;
    } catch {
      /* ignore */
    }
    try {
      Object.defineProperty(win.navigator, 'credentials', {
        value: undefined,
        configurable: true,
        writable: true,
      });
    } catch {
      /* ignore */
    }
  }

  function set(values) {
    Object.assign(switches, values || {});
  }

  function reset() {
    switches.cancel = false;
    switches.missingUV = false;
    switches.missingUP = false;
    switches.wrongOrigin = false;
    switches.wrongUserHandle = false;
    switches.counterRegression = false;
    switches.alg = 'ES256';
  }

  if (opts.install !== false) install();

  return {
    installed: () => installed,
    install,
    uninstall,
    credentials: credentialsApi,
    switches,
    set,
    reset,
    holdNext,
    soft,
    listCredentials: () => soft.listCredentials(),
    getCredentialRecord: (id) => soft.getCredentialRecord(id),
    snapshotCredential: (id) => soft.snapshotCredential(id),
  };
}
