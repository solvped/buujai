# 022 — Trusted-device key storage (IndexedDB non-extractable DEK)

> Status: implemented
> Owner: javascript-architect
> Depends on: `010-zero-knowledge-encryption.md`,
> `011-account-sessions-and-auth-refinements.md`,
> `012-remote-forget-and-session-sync.md`,
> `017-account-settings-theme-and-session-security.md`,
> `021-security-hardening.md` (CSP/headers and password policy),
> `013`/`015` (bench/e2e conventions).
> Source: `docs/security-review.md` finding SEC-01
> ("high 1") — chosen approach: **persist only a non-extractable DEK
> `CryptoKey` in IndexedDB plus a non-secret fingerprint marker**.
> Supersedes: `011` Settings recovery-kit card/re-download
> (`#recovery-kit-card` / `#download-recovery-kit-button`) — removed in this
> spec; the mandatory one-time kit at setup/migration is the only delivery.
> Password-change Secret Key requirement is conditional on memory (see flow).
> **Revised by `023-passkeys.md`** — passkeys are opt-in from Settings
> (initial password setup unchanged); once opted in, passkey login reuses the v2
> device key for passwordless unlock (on a new browser `afterPasskeyLogin`
> shows a local vault unlock/create step); passkey-account password change
> sends `{ vault, stepUpToken }` after local `rewrapVaultEnvelope`; login views
> are auth-mode aware. Device storage format (`buujai.trustedDevice.v2` +
> IndexedDB non-extractable DEK) is unchanged and still never stores the
> password or Secret Key. Read `023` as authoritative for passkey flows.

## Summary & motivation

Today `localStorage['buujai.trustedDevice.v1']` stores the Secret Key, the device
wrapping key, the wrapped DEK and the vault fingerprint in one JSON object
(`src/client/js/util/crypto.js` `createTrustedDeviceRecord`). The key that
unwraps the DEK sits beside the ciphertext, and the Secret Key is in clear text,
so any localStorage scrape, profile copy or allowed extension read yields full
decryption. A browser script that can execute in the page can still use the
app's decryption while a session is open (mitigated by the CSP/escaping work in
`021`), but raw key material does not need to be stored at rest at all.

This spec replaces the v1 record with **v2 device storage**:

- the DEK is persisted as a **non-extractable WebCrypto `CryptoKey`** in
  IndexedDB (`extractable: false`, usages `['encrypt', 'decrypt']`); it cannot be
  exported with `crypto.subtle.exportKey`;
- `localStorage['buujai.trustedDevice.v2']` holds only
  `{ "version": 2, "vaultFingerprint": "<64 hex>" }` — no key material;
- no Secret Key, device key or wrapped DEK is stored anywhere;
- the raw-DEK `WeakMap` (`rawDekByKey`/`getRawDekBytes`) is removed; the raw DEK
  is only derived transiently while unwrapping the vault envelope;
- password change requires the Secret Key with the current password and
  rewraps the DEK from the existing envelope; the Secret Key is taken from memory
  when present (setup/manual login/migration) and requested via
  `#change-password-secret-group` only when it is not in memory (after a
  reload/device unlock);
- Settings no longer offers a recovery-kit re-download: the
  `#recovery-kit-card` / `#download-recovery-kit-button` card and the
  prompt modal are removed (a kit contains the Secret Key, so "re-download"
  requires already knowing the key and adds a sensitive regeneration surface;
  the mandatory setup/migration modal is the only delivery);
- existing v1 records are migrated once on load/login and their localStorage
  value is deleted.

Server API, database schema, vault envelope format (`v3`) and record payload
format (`v1`) are **unchanged**.

## Goals

- Remove all raw key material (Secret Key, device key, DEK, wrapped DEK) from
  persistent browser storage; persist only a non-extractable DEK `CryptoKey` in
  IndexedDB plus a non-secret marker in localStorage.
- Keep the existing UX: reload with valid session + remembered browser unlocks
  automatically; login with a remembered browser needs only password; logout
  keeps the remembered device; forget device (local and remote) clears it;
  session expiry behaves as today; recovery-kit modal at setup/migration
  unchanged; vault reset clears it.
- Make password change a two-secret operation: current password + Secret Key
  rewrap the existing DEK; the Secret Key comes from memory when available and
  is requested only when not in memory; the vault fingerprint marker is updated
  without changing the stored DEK key.
- Remove the Settings recovery-kit card, download button and any re-download
  prompt; the mandatory one-time recovery-kit modal at setup/migration remains
  the only place the Secret Key is shown/downloaded.
- Migrate v1 trusted-device records transparently and erase them.
- Keep all existing tests green after updating fixtures/assertions, and add
  real-browser coverage for IndexedDB persistence and non-exportable keys.

## Non-goals

- Server/API/database/vault-envelope/record-payload changes (none).
- Changing the Secret Key value, recovery-kit file format/lines, or DK derivation
  (`2SKD-PBKDF2-SHA-256+HKDF-SHA-256`, 650 000 iterations).
- Re-issuing/re-downloading the recovery kit from Settings or recovering a lost
  Secret Key. Removed/out of scope deliberately: the kit is generated once at
  setup/migration from the just-created Secret Key; regenerating it later
  requires already possessing the Secret Key (so it does not help a user who
  lost it) and only adds a sensitive display/download surface. Losing the
  Secret Key cannot be recovered by the app/server.
- WebAuthn/passkeys, OS keychain, or encrypting the IndexedDB value with a
  password-derived key (that would remove password-less reload unlock).
- Making the device key hardware-backed; the non-extractable flag prevents
  `exportKey` and raw JS exfiltration, not a browser-profile/OS compromise.
- Protecting secrets from same-origin script execution while a session is
  unlocked (CSP/escaping in `021` is the control; documented residual risk).
- `__Host-` cookie rename, server hardening, password policy (all in `021`).
- Identity-key deletion when a different vault is created on the same browser
  (the marker fingerprint mismatch already invalidates the previous record).

## User stories & flows

- As the user, I want "Remember this device" to keep working across reloads
  without storing my Secret Key or exportable keys in localStorage.
- As the user, I want to change my password with my current password and my
  Secret Key; the Secret Key is reused from this session when I just entered or
  was shown it, and asked for only after a reload/device unlock.
- As the user, I understand the recovery kit is shown/downloaded once at setup
  or migration and cannot be re-downloaded or recovered from Settings.
- As an existing user with a v1 remembered browser, I want my next load/login to
  migrate silently and delete the old localStorage record.
- As the user, I want Forget device / remote forget / vault reset to remove the
  browser's stored data key.

### Flow — setup with "Remember this device" (default checked)

1. `POST /api/session/setup` + client `crypto.createVaultEnvelope` (DEK is a
   non-extractable `CryptoKey`; raw bytes are used only inside the envelope
   wrap and zeroed).
2. Recovery-kit modal as today; `#recovery-kit-remember` default checked.
3. On Continue: `PUT /api/vault`; if remembered, `device-key-store.save(dekKey,
   fingerprint)` writes the IndexedDB record `{ version: 2, vaultFingerprint,
   dekKey }` and then the localStorage marker
   `buujai.trustedDevice.v2 = { version: 2, vaultFingerprint }`.
4. No Secret Key, device key or wrapped DEK is written to storage. Secret Key
   remains in memory for this session only (`state.secretKey`).
5. If `#recovery-kit-remember` was unchecked, no key/marker is written.

### Flow — reload with a remembered browser

1. Boot calls `GET /api/session` (authenticated), `GET /api/vault`.
2. `vault.ensureReady()` computes the vault fingerprint, checks the marker
   fingerprint equals it, loads the `CryptoKey` from IndexedDB
   (`device-key-store.load(fingerprint)`), calls `store.load(dekKey)`, and
   renders the target view directly — no login/unlock (`state.secretKey` is
   `null`).
3. If the marker is missing/invalid, fingerprint mismatches, IndexedDB is
   unavailable, or no key is stored: clear the record (`clear()` removes marker
   synchronously and deletes the key), log out (`POST /api/session/logout`) and
   show `#/login?next=…` with notice
   `Sign in to unlock your data on this device.`; the login form shows
   `#login-secret-key`.
4. If no marker exists but a v1 localStorage record does, run the v1 migration
   flow (below).

### Flow — login

1. `POST /api/session/login` succeeds.
2. If a valid v2 marker + matching key exist and `vaultFingerprint` matches:
   unlock from the stored `CryptoKey` (no Secret Key field on the form —
   `showSecretKeyField()` is false when `hasTrustedDevice()` is true), no password
   derivation; `state.secretKey = null`.
3. Otherwise (no marker): the form shows the Secret Key field; the client
   derives the KEK from password + Secret Key + email via the existing v3
   `deriveKek`/`unwrapDek`. `rememberDevice` checked → after `store.load`,
   save the `CryptoKey` + marker through `device-key-store.save`. `state.secretKey`
   stays in memory for the session.
4. Failed unlock (`UNLOCK_FAILED`/`INVALID_SECRET_KEY`) logs out and shows
   `Incorrect password or Secret Key.` (per `021`).

### Flow — v1 → v2 migration (boot, login, or `loadStoreForExisting`)

1. If `buujai.trustedDevice.v1` exists (validated by
   `crypto.isValidLegacyTrustedDeviceRecord`): verify its `vaultFingerprint`
   matches the server envelope fingerprint; unwrap the DEK with
   `crypto.unwrapLegacyTrustedDek(v1, envelope)` (returns a non-extractable
   `CryptoKey`); call `device-key-store.save(dekKey, fingerprint)`.
2. On success: remove `buujai.trustedDevice.v1` from localStorage; keep the
   legacy record's `secretKey` in memory (`state.secretKey`) for this session
   only (never re-persist it); continue unlocking.
3. On fingerprint mismatch, corrupt record, or IDB unavailable/failed save:
   remove `buujai.trustedDevice.v1` from localStorage and fall back to login
   requiring password + Secret Key (or logout-to-login with the notice during
   boot). The v1 record is never left behind.

### Flow — password change (Settings)

1. `#password-card` has a `Secret Key` group `#change-password-secret-group`
   containing label/input `#change-password-secret-key` (placeholder
   `XXXX-XXXX-XXXX-XXXX`, autocomplete off, spellcheck false) with hint
   `Required to re-encrypt your vault. Found in your recovery kit.`
   When `vault.getSecretKey()` is non-null (Secret Key in memory from this
   session's setup/manual login/migration/v1 migration), the group is hidden
   (`d-none`) and the note `#change-password-secret-in-memory` (`Using the
   Secret Key from this session.`) is shown instead. After a reload/device
   unlock (`getSecretKey() === null`) the field is shown and required.
2. Client takes the Secret Key from memory when present, otherwise reads and
   validates `#change-password-secret-key` (32 hex, hyphens/spaces allowed via
   `crypto.normalizeSecretKey`; invalid → `#change-password-error` shows
   `Secret Key must be 32 hexadecimal characters.` and no API call). It validates
   current password non-empty, new password 15–200 code points, new === confirm,
   new !== current (existing messages).
3. `vault.preparePasswordChange(currentPassword, newPassword, secretKey)` calls
   `crypto.rewrapVaultEnvelope({ currentPassword, newPassword, email, secretKey,
   envelope: state.meta, iterations: state.meta.iterations })`:
   - derive the old KEK from `email`, `currentPassword`, the envelope's
     `salt`/`iterations` and `secretKey`; AES-GCM-decrypt the envelope
     ciphertext (`iv`, AAD `buujai-vault-dek-v3`) to the raw 32-byte DEK;
   - if decryption fails → rejects `UNLOCK_FAILED`
     (`Current password or Secret Key is incorrect.`);
   - derive the new KEK from `email`, `newPassword`, the same `secretKey`, a
     fresh 16-byte salt and `iterations`; encrypt the same DEK with a fresh
     12-byte IV; zero raw byte buffers; return the new v3 envelope.
4. `api.account.changePassword({ currentPassword, newPassword, vault })` (server
   verifies current password, hashes new, stores envelope, revokes other
   sessions — unchanged).
5. `vault.applyPasswordChange(envelope)`: compute the new fingerprint, update
   `state.meta`/`state.vaultFingerprint`; if this browser is remembered (v2
   marker exists), call `device-key-store.save(state.dekKey, newFingerprint)`
   (same `CryptoKey`, updated fingerprint); the device remains remembered with
   no Secret Key stored. If saving fails, clear the device record and return
   `{ trustedDeviceUpdated: false }` (no toast required). Fields are cleared and
   the `Password changed` toast shown as today.

### Flow — recovery kit lifecycle (one-time only)

1. The Secret Key is generated at setup/migration and shown in the mandatory
   `#recovery-kit-modal`; download must be clicked before Continue is enabled
   (`011`). The file download is local (`buujai-recovery-kit.txt`, no network).
2. Settings has **no** recovery-kit card, download button or prompt modal:
   `#recovery-kit-card`, `#download-recovery-kit-button` and
   `#recovery-kit-prompt-modal` do not exist. `views/settings.js` does not import
   `components/recovery-kit`.
3. Losing the Secret Key is unrecoverable by design; the app offers no
   regenerate/re-download flow (deleting encrypted data and starting over is the
   only reset path). `vault.getSecretKey()` remains an in-memory-only accessor
   used by the setup/migration modal and the conditional password-change
   secret-key reuse.

### Flow — forget device (local and remote)

1. Local `#forget-device-button` → `#forget-device-modal` (new wording below) →
   confirm calls `vault.forgetDevice()` which returns a `Promise<boolean>`:
   removes the localStorage marker synchronously, deletes the IndexedDB record,
   resolves `true` when both are gone. The session stays valid and the app keeps
   working with the in-memory key until logout/reload; status shows not
   remembered and `#forget-device-button` becomes disabled.
2. Remote `POST /api/sessions/:id/forget` (unchanged). A browser receiving
   `401 SESSION_FORGOTTEN` or `GET /api/session` `forgotten: true` calls
   `vault.forgetDevice()` (best effort) plus lock/clear and redirects as today;
   marker is removed synchronously and the IndexedDB key is deleted
   asynchronously.
3. Vault reset (`POST /api/vault/reset`) and setup-required also clear marker +
   IndexedDB key.

## Domain model

No server entities or DB tables change. New client storage contract:

### `localStorage['buujai.trustedDevice.v2']` — device marker

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `version` | number | yes | `2` |
| `vaultFingerprint` | string | yes | 64 lowercase hex (SHA-256 of envelope `salt\niv\nciphertext`) |

Exactly these two keys; no key material. Constant
`crypto.TRUSTED_DEVICE_STORAGE_KEY = 'buujai.trustedDevice.v2'`.

### `localStorage['buujai.trustedDevice.v1']` — legacy (read-only migration)

Old shape `{ version: 1, secretKey, deviceKey, iv, wrappedDek, vaultFingerprint }`.
Constant `crypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY =
'buujai.trustedDevice.v1'`. Read only for migration; deleted on first
load/login after migration/mismatch.

### IndexedDB `buujai-device` (version `1`), object store `keys`

| Key | Value | Notes |
| --- | ----- | ----- |
| `'vault'` | `{ version: 2, vaultFingerprint: string, dekKey: CryptoKey }` | `dekKey` is `AES-GCM`, 256-bit, `extractable: false`, usages `['encrypt', 'decrypt']`, structured-cloned into IndexedDB |

Constants exported from `components/device-key-store.js`: `DB_NAME =
'buujai-device'`, `DB_VERSION = 1`, `STORE_NAME = 'keys'`, `VAULT_KEY =
'vault'`.

### `components/device-key-store.js` — client module contract

AMD module (`define(['../util/crypto'], …)`) owning both the marker and the
IndexedDB key. All async operations resolve (never reject to UI); failures are
signalled by return values.

| Method | Returns | Behaviour |
| ------ | ------- | --------- |
| `isSupported()` | `boolean` (sync) | `typeof indexedDB !== 'undefined'` (sync capability check used to disable remember-device UI) |
| `hasMarker()` | `boolean` (sync) | true iff `localStorage` has a valid v2 marker (`crypto.isValidDeviceMarker`); invalid marker removed best-effort |
| `getMarker()` | `{version: 2, vaultFingerprint}` \| `null` (sync) | validated marker or null |
| `save(dekKey, vaultFingerprint)` | `Promise<boolean>` | validates `dekKey` is an AES-GCM `CryptoKey` and fingerprint shape; writes the IndexedDB record **first**, then the marker; if marker write fails, deletes the IDB record and resolves `false`; resolves `true` on success; IDB open/write failure resolves `false` |
| `load(vaultFingerprint)` | `Promise<CryptoKey\|null>` | reads marker + IDB record; if marker missing/invalid, fingerprint mismatch (marker vs expected or record vs marker), record missing, or value invalid → clears marker/key and resolves `null`; else resolves the stored `CryptoKey` |
| `clear()` | `Promise<void>` | removes the v2 marker **synchronously**, then deletes the IDB record (best effort); resolves when done; also removes legacy v1 key best-effort |

Test harness injects a fake via the AMD loader values (see §Testing).

### `util/crypto.js` — API changes

| Export | Change |
| ------ | ------ |
| `TRUSTED_DEVICE_STORAGE_KEY` | becomes `'buujai.trustedDevice.v2'` |
| `LEGACY_TRUSTED_DEVICE_STORAGE_KEY` | new: `'buujai.trustedDevice.v1'` |
| `TRUSTED_DEVICE_VERSION` | `2` |
| `isValidDeviceMarker(marker)` | new: exact `{ version: 2, vaultFingerprint }` with 64-hex fingerprint |
| `createVaultEnvelope(password, email, options)` | options gains optional `dekBytes` (32-byte `Uint8Array`, deterministic test/bench fixture use; validated length; copied and zeroed); `dekKey` remains a non-extractable AES-GCM `CryptoKey`; `secretKey`/`envelope` non-enumerable as today |
| `unwrapDek(envelope, kek)` | unchanged (returns non-extractable `CryptoKey`); no raw-DEK cache |
| `rewrapVaultEnvelope(params)` | new signature/behaviour: `{ currentPassword, newPassword, email, secretKey, envelope, salt?, iv?, iterations? }` → decrypts the existing envelope with current password + Secret Key, re-encrypts the same DEK under the new password + same Secret Key with fresh salt/IV (overrides `salt`/`iv`/`iterations` allowed for unit tests); rejects `INVALID_VAULT`, `INVALID_SECRET_KEY`, `UNLOCK_FAILED` (`Incorrect password or Secret Key.`) |
| `getRawDekBytes` | **removed** (and the `rawDekByKey` WeakMap) |
| `createTrustedDeviceRecord`, `isValidTrustedDeviceRecord`, `unwrapTrustedDek` | removed from the main API; replaced by legacy-only `createLegacyTrustedDeviceRecord({ secretKey, dekBytes, envelope })`, `isValidLegacyTrustedDeviceRecord(record)` and `unwrapLegacyTrustedDek(record, envelopeOrFingerprint)` (v1 migration/fixtures; `unwrapLegacyTrustedDek` returns a non-extractable `CryptoKey`) |

### `components/vault.js` — state & API changes

- `state.secretKey` holds the Secret Key **in memory only** for the current
  session (setup, migration, manual login, v1 migration); it is `null` after a
  reload-auto-unlock or device unlock and cleared by `lock()`/`clearKeyMemory`.
- New/changed public functions:
  - `hasTrustedDevice()` → `deviceStore.hasMarker()` and (if
    `state.vaultFingerprint`) fingerprint matches.
  - `getTrustedDevice()` → returns the v2 marker or `null`.
  - `forgetDevice()` → `Promise<boolean>` (marker removed synchronously, key
    deleted async; resolves true when marker absent).
  - `rememberDevice()` → `Promise<object|null>`; requires in-memory `dekKey` +
    `meta`/`pending` envelope; saves key+marker; resolves marker on success,
    rejects `VAULT_LOCKED` when no key/meta in memory.
  - `preparePasswordChange(currentPassword, newPassword, secretKey)` →
    `Promise<envelope>`; uses `rewrapVaultEnvelope`; no longer reads
    `getRawDekBytes` or `state.secretKey`.
  - `applyPasswordChange(envelope)` → updates meta/fingerprint and re-saves the
    same stored key with the new fingerprint when remembered (returns
    `{ fingerprint, trustedDeviceUpdated }`).
  - `reset(email, password)` → per `021` (`POST /api/vault/reset`), then clears
    device store + memory/store/session.
  - `prepareCreate`/`commitCreate`, `prepareMigration`/`commitMigration`:
    remember-device saves via `deviceStore.save`; `commitCreate` keeps
    `state.secretKey` in memory; `commitMigration` keeps pending
    `email`/`password` (021 rollback) and saves the device key.
  - `ensureReady()` / `loadStoreForExisting()`: v2 load/migrate-v1 logic above;
    clear orphan keys when no marker; `finishReady` accepts `secretKey|null`.
- `views/settings.js`:
  - `forgetDevice()` awaited; modal stays busy until resolved; error path uses
    `#forget-device-error` if false.
  - Password change form uses `vault.getSecretKey()` when non-null (hides
    `#change-password-secret-group`, shows `#change-password-secret-in-memory`);
    otherwise reads/validates `#change-password-secret-key`; calls
    `vault.preparePasswordChange(current, next, secretKey)`, maps
    `UNLOCK_FAILED` to `Current password or Secret Key is incorrect.` (shown in
    `#change-password-error`), then calls `api.account.changePassword` as today
    and `vault.applyPasswordChange(envelope)`.
  - No recovery-kit card, download button, prompt modal or `components/recovery-kit`
    import (`settings.hbs` removes `#recovery-kit-card`; the recovery kit is
    only shown/downloaded in the setup/migration modal in `views/auth.js`).
- `router.js`: `forgetLocalDeviceBestEffort()` calls `vault.forgetDevice()`
  (ignore result); reset modal uses `vault.reset(email, password)` per `021`.

## API contract

- **No server endpoints, request/response shapes, status codes, DB schema,
  vault envelope or record payload changes.** `api.session.*`, `api.vault.*`
  (including `api.vault.reset` from `021`), `api.records.*`, `api.sessions.*`
  are unchanged by `022`.
- Client module contracts are listed in §Domain model (`device-key-store`,
  `util/crypto`, `components/vault`) and are the implementation contract; the
  frontend still talks to the network only through `api.js`.

## UI spec

### Settings — Password card (`templates/settings.hbs`)

- Add below `#confirm-password` (the field is rendered only when
  `needsSecretKey` is true; otherwise `#change-password-secret-in-memory` is
  shown instead):
  ```html
  {{#if needsSecretKey}}
  <div class="mb-3" id="change-password-secret-group">
    <label class="form-label" for="change-password-secret-key">Secret Key</label>
    <input type="text" class="form-control" id="change-password-secret-key"
           placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false" />
    <div class="form-text">Required to re-encrypt your vault. Found in your recovery kit.</div>
  </div>
  {{else}}
  <div class="form-text mb-3" id="change-password-secret-in-memory">Using the Secret Key from this session.</div>
  {{/if}}
  ```
  `needsSecretKey = !vault.getSecretKey()` is computed in `views/settings.js`
  `render()` (in-memory key from setup/manual login/migration → false; after a
  reload/device unlock → true).
- Password card paragraph becomes:
  `Passwords must be at least 15 characters. Changing your password re-encrypts your vault with the new password and your Secret Key. Other browsers will be signed out and need the new password.`
- Password form validation/messages in `views/settings.js`:
  - empty current → `Current password is required` (existing)
  - new length / mismatch / unchanged → existing messages (15–200 per `021`)
  - when `needsSecretKey` and Secret Key format invalid →
    `Secret Key must be 32 hexadecimal characters.` (no API call)
  - `UNLOCK_FAILED` from `preparePasswordChange` →
    `Current password or Secret Key is incorrect.` (no API call made)
  - server errors unchanged (`INVALID_PASSWORD` mapping for wrong current
    password remains when server rejects — note client rewrap already requires
    the correct current password, so server rejection is unexpected).

### Settings — recovery-kit card removed

- Remove `#recovery-kit-card` (and its `#download-recovery-kit-button`) from
  `templates/settings.hbs`; Settings card order is
  `#settings-alert`, `#sessions-card`, `#account-settings-card`,
  `#appearance-card`, `#password-card`, `#danger-zone-card`, `#settings-modals`.
- Do not add `recovery-kit-prompt-modal.hbs` or any re-download control;
  `#recovery-kit-prompt-modal`, `#recovery-kit-prompt-input`,
  `#recovery-kit-prompt-error`, `#recovery-kit-prompt-cancel`,
  `#recovery-kit-prompt-confirm` must not exist.
- `views/settings.js` drops the `components/recovery-kit` dependency and the
  download handler; `templates/recovery-kit-card` content is not recreated.
- `views/auth.js` keeps the mandatory `#recovery-kit-modal` at setup/migration
  unchanged (with `#recovery-kit-download`, `#recovery-kit-confirm`,
  `#recovery-kit-remember`).

### Wording updates

- `templates/forget-device-modal.hbs` body:
  `This removes this browser's <strong>encrypted data key and device key</strong>. If you sign out or reload, you will need your <strong>recovery kit</strong> (Secret Key) together with your password to access your data. Your account and other sessions are not affected.`
- `templates/session-forget-modal.hbs` body:
  `<strong>This browser will be signed out</strong> and its <strong>stored device key</strong> will be removed the next time it connects to Buujai. If it is closed or offline, the local copy is removed only when it next opens the app. Your current browser and account data are not affected.`
- `templates/settings.hbs` sessions card paragraph:
  `Sign out ends that session. Forget device clears that browser's stored device key — immediately on this browser, or the next time another browser connects.`
- `REMEMBERED_STATUS` / `NOT_REMEMBERED_STATUS` in `views/settings.js` stay
  unchanged (`This browser is remembered and unlocks automatically after a
  reload.` / `This browser is not remembered. You will need your recovery kit
  (Secret Key) after signing in again.`).
- `recovery-kit-modal.hbs` text unchanged.

### Remember-device availability

- If `deviceKeyStore.isSupported()` is `false`:
  - recovery-kit modal: `#recovery-kit-remember` is disabled and unchecked; add
    form-text `#recovery-kit-remember-unavailable` with
    `Remembering this device is not available in this browser.`;
  - login form: `#login-remember-device` is disabled and unchecked; add
    form-text `#login-remember-device-unavailable` with the same text;
  - all password + Secret Key login/setup/migration flows still work; Settings
    shows not-remembered status and disabled Forget device.
- If IDB open/write fails at runtime, `deviceStore.save` resolves `false` and
  the flow continues unremembered (no error dialog); `load` returns `null` and
  boot logs out to login as above.

## Edge cases

- **No IndexedDB / private mode / blocked IDB**: `isSupported()` false or open
  fails; `save` false / `load` null; UI disables remember-device; normal login
  works; v1 record is deleted (never kept as a fallback).
- **Marker present, key missing** (IDB cleared, quota eviction): boot clears
  marker and logs out to login; login form shows Secret Key.
- **Key present, marker missing** (localStorage cleared): `hasTrustedDevice()`
  false; boot treats as no trusted device, clears the orphan key best-effort,
  logs out to login; next remembered login overwrites the key record.
- **Stale fingerprint** (vault changed on another browser/password change):
  marker mismatch → clear marker + key, require password + Secret Key.
- **v1 migration**: success (IDB key written, v1 deleted, Secret Key kept in
  memory for that session only); wrong fingerprint/corrupt v1 (v1 deleted,
  require password + Secret Key); IDB unavailable (v1 deleted, require
  password + Secret Key).
- **CryptoKey structured clone failure / save failure**: `save` resolves false,
  marker not written; user stays signed in but not remembered.
- **Password change**: in-memory Secret Key (setup/manual login/migration) →
  field hidden, note shown, no Secret Key prompt; reload/device-unlocked session
  → field required; wrong current password or wrong Secret Key (entered or
  in-memory mismatch) → `Current password or Secret Key is incorrect.`, no
  envelope/API change; valid → same DEK; old records still decrypt; remembered
  fingerprint updated; not remembered → no marker/key created; saving updated
  marker fails → device record cleared.
- **Password change while vault corrupt/unsupported**: settings unusable as
  today (vault not ready).
- **Recovery kit**: only the mandatory setup/migration modal shows/downloads it
  (download required before Continue); Settings has no recovery-kit card,
  button or prompt; a lost Secret Key cannot be re-downloaded or recovered.
- **Multiple tabs**: same IDB key record shared; password change in one tab
  changes marker fingerprint; another tab's reload sees mismatch and requires
  login; forget in one tab removes marker/key, another open tab keeps working
  in memory until reload.
- **Logout**: clears memory/store; marker + IndexedDB key remain (remembered
  device); next login needs password only.
- **Idle/session expiry**: existing behavior (keeps remembered device for plain
  expiry, clears on forgotten tombstone).
- **Network/storage invariants**: localStorage marker contains only `version`
  and `vaultFingerprint`; no Secret Key/deviceKey/wrappedDek/raw DEK in
  localStorage, request bodies, DB rows or logs; IndexedDB value holds a
  non-extractable `CryptoKey` (not serializable JSON).
- **Secrets in test artifacts**: e2e/browser fixtures may hold raw DEK bytes for
  deterministic seeding; never print or include them in e2e summaries/artifacts
  (existing secret redaction stays; add fixture raw key to tracked secrets
  where relevant).

## Acceptance criteria

### Crypto & unit ([unit] — `tests/vaultCrypto.test.js`, `tests/deviceKeyStore.test.js`)

- [ ] `[unit]` Given markers `{version:2, vaultFingerprint:<64 hex>}`,
      `version:1`, missing fingerprint, non-hex fingerprint, extra keys and
      non-objects, when validated by `isValidDeviceMarker`, then only the valid
      v2 marker is accepted.
- [ ] `[unit]` Given a legacy v1 record from
      `createLegacyTrustedDeviceRecord`, then `isValidLegacyTrustedDeviceRecord`
      is true; `unwrapLegacyTrustedDek(record, envelope)` resolves to an
      AES-GCM `CryptoKey` with `extractable === false`, and tampered record or
      wrong fingerprint rejects.
- [ ] `[unit]` Given an envelope created with known `dekBytes`, then
      `createVaultEnvelope(..., { dekBytes })` produces a valid v3 envelope
      whose `dekKey` is a non-extractable `CryptoKey`, and invalid `dekBytes`
      lengths reject.
- [ ] `[unit]` Given a vault envelope and a record encrypted with its DEK, when
      `rewrapVaultEnvelope({ currentPassword, newPassword, email, secretKey,
      envelope })` is called, then the returned envelope has fresh salt/IV,
      `iterations=650000` (or supplied), decrypts to the same DEK with
      `newPassword + secretKey` (record still decrypts), and unwrapping with
      the old password fails.
- [ ] `[unit]` Given a wrong current password or wrong Secret Key in
      `rewrapVaultEnvelope`, then it rejects with `UNLOCK_FAILED` (`Incorrect
      password or Secret Key.`); malformed Secret Key rejects
      `INVALID_SECRET_KEY`; malformed envelope rejects `INVALID_VAULT`.
- [ ] `[unit]` Given the `util/crypto` export surface, then
      `getRawDekBytes`, `createTrustedDeviceRecord`, `isValidTrustedDeviceRecord`
      and `unwrapTrustedDek` are absent, while
      `TRUSTED_DEVICE_STORAGE_KEY === 'buujai.trustedDevice.v2'`,
      `LEGACY_TRUSTED_DEVICE_STORAGE_KEY === 'buujai.trustedDevice.v1'` and
      `TRUSTED_DEVICE_VERSION === 2`.
- [ ] `[unit]` Given a fake IndexedDB adapter with a marker + stored key, when
      `device-key-store.save/load/clear` run, then save writes the record before
      the marker, load rejects fingerprint mismatches and clears both, clear
      removes the marker synchronously, and IDB failure resolves false/null
      without rejecting (`tests/deviceKeyStore.test.js`, injecting a fake
      IndexedDB object and storage).

### Browser UI ([browser] — `tests/browser/*.ui.test.js`)

- [ ] `[browser]` Given setup with Remember this device checked, then
      `localStorage['buujai.trustedDevice.v2']` equals
      `{version:2, vaultFingerprint}` (no `secretKey`/`deviceKey`/`wrappedDek`),
      `localStorage['buujai.trustedDevice.v1']` is null, the fake device store
      holds an AES-GCM `CryptoKey` with `extractable === false` for the vault
      fingerprint, and `fetchLog` bodies/db rows contain no Secret Key
      (`tests/browser/vault.ui.test.js`).
- [ ] `[browser]` Given a reload with the same db + storage/device store, then
      the report renders with no login/unlock, `vault.getSecretKey()` is null,
      and no `/api/session/login` request is made
      (`tests/browser/vault.ui.test.js`).
- [ ] `[browser]` Given a reload where the marker exists but the device store
      key was cleared, then the marker is removed, the app logs out with the
      notice `Sign in to unlock your data on this device.` and
      `#login-secret-key` is shown.
- [ ] `[browser]` Given a stale marker fingerprint, then marker+key are cleared
      and login requires the Secret Key.
- [ ] `[browser]` Given logout, then the marker and fake key remain and the
      next login needs password only (no Secret Key field).
- [ ] `[browser]` Given the Forget device modal, it shows the new wording
      (`encrypted data key and device key`, `recovery kit`); confirm removes the
      marker (synchronously) and the fake key, disables the button, updates
      status to not-remembered, and the current session remains usable
      (`tests/browser/settings.ui.test.js`).
- [ ] `[browser]` Given a forgotten session (boot with tombstone, focus
      watcher, or `401 SESSION_FORGOTTEN`), then the marker and fake key are
      cleared, the forgotten notice is shown and the login form shows the Secret
      Key field.
- [ ] `[browser]` Given a seeded legacy v1 record (and no v2 marker), when the
      app boots, then it migrates: marker v2 written, fake key stored
      (non-extractable), v1 key deleted, app unlocked; when IDB is unavailable
      or the v1 fingerprint mismatches, v1 is deleted and login requires the
      Secret Key.
- [ ] `[browser]` Given Settings password change in a session where the Secret
      Key is in memory (manual login/setup/migration), then
      `#change-password-secret-key` is absent/hidden,
      `#change-password-secret-in-memory` is shown, and a valid change sends
      `POST /api/account/password` with the rewrapped envelope using the
      in-memory Secret Key.
- [ ] `[browser]` Given Settings password change after a reload/device unlock
      (`vault.getSecretKey() === null`), then `#change-password-secret-group`
      and `#change-password-secret-key` are present; missing/malformed Secret
      Key shows `Secret Key must be 32 hexadecimal characters.` with no API
      call; wrong Secret Key shows
      `Current password or Secret Key is incorrect.` with no API call; valid
      current password + Secret Key + valid new password sends
      `POST /api/account/password` with a new envelope, updates both the server
      vault and the marker fingerprint, keeps the same fake DEK key, and still
      decrypts existing records; when not remembered no marker is created
      (`tests/browser/account-settings.ui.test.js`).
- [ ] `[browser]` Given Settings (`#/settings`), then `#recovery-kit-card` and
      `#download-recovery-kit-button` are absent, the card order is
      `settings-alert`, `sessions-card`, `account-settings-card`,
      `appearance-card`, `password-card`, `danger-zone-card`,
      `settings-modals`, and no recovery-kit prompt modal exists; the setup/
      migration recovery-kit modal still requires download before Continue
      (`tests/browser/settings.ui.test.js`, `vault.ui.test.js`).
- [ ] `[browser]` Given `device-key-store` reporting unsupported, then
      `#recovery-kit-remember` and `#login-remember-device` are disabled with
      `#recovery-kit-remember-unavailable`/`#login-remember-device-unavailable`
      text; setup/login/migration still work without remembering.
- [ ] `[browser]` Given the existing network zero-knowledge invariants, then
      localStorage contains only the v2 marker (plus theme/activity keys) with
      no Secret Key/device key/wrapped DEK/password, and request bodies/DB rows
      still contain no plaintext or Secret Key
      (`tests/browser/network.ui.test.js`).
- [ ] `[browser]` Given the session-forget modal wording and settings session
      card, then they say `stored device key` (not `stored Secret Key`).

### Real-browser ([e2e])

- [ ] `[e2e]` Given a fresh browser context in Firefox with a seeded session +
      fixture vault and no trusted device, when the user signs in at `#/login`
      with the Secret Key and Remember this device checked, then the marker v2
      is present and contains no Secret Key, the IndexedDB `buujai-device`/`keys`
      record exists with a `CryptoKey` whose `extractable === false` and
      `crypto.subtle.exportKey` rejects; after `page.reload()` the app renders
      the target view without `#login-form`; Settings shows
      `#change-password-secret-key` (Secret Key not in memory) and has no
      `#recovery-kit-card`/`#download-recovery-kit-button`/prompt modal; Forget
      device → reload shows the login form with `#login-secret-key` (scenario
      `trusted-device-key-storage` in
      `tests/e2e/scenarios/trusted-device-key-storage.e2e.js`).
- [ ] `[e2e]` Given the existing seeded-session e2e scenarios (using the updated
      v2 seed helper), then reload/unlock behavior, imports, reports, chart
      scenarios and `auth-setup-recovery-kit` still pass with no console/page
      errors and no external requests (all existing scenarios).

### Performance ([bench] — smoke profile only)

- [ ] `[bench]` Given the changed `util/crypto.js` and bench page, when running
      the scoped **smoke** scenarios
      `bun run bench -- --profile=smoke --only=crypto.deriveKek,crypto.encrypt.record,crypto.decrypt.record`,
      then all pass their existing budgets (no budget changes). Only
      `--profile=smoke` may be run for this spec (no year/heavy/extreme/scaling
      or full-profile bench). The bench page trusted-device unlock path and
      `tests/benchHarness.test.js` source assertions are updated to the v2 APIs
      (`tests/benchHarness.test.js` is a normal `bun test` file).

## Browser acceptance tests

- Fake `components/device-key-store` injected via `tests/browser/env.js` +
  `amd.js` values (a `WeakMap<localStorage, Map>` profile store holding real
  `CryptoKey` objects; marker operations use `globalThis.localStorage`;
  `isSupported()` configurable via `createEnv({ deviceStoreSupported: false })`).
  `createEnv` exposes `env.deviceStore` for assertions/seeding; reload tests
  reuse the same `storage`/profile so the key persists.
- `tests/browser/crypto-fixtures.js`: fixture vault uses deterministic
  `dekBytes` (e.g. 32 bytes derived from a fixed constant), stores
  `fixture.dekBytes` (base64), `fixture.fingerprint`,
  `fixture.legacyTrustedDevice` (v1 record); helpers
  `writeFixtureDeviceKey(env.deviceStore, fixture)` and
  `writeLegacyTrustedDevice(storage, fixture)` replace
  `writeFixtureTrustedDevice`.
- Update suites: `vault.ui.test.js`, `settings.ui.test.js`,
  `account-settings.ui.test.js`, `idle.ui.test.js`, `privacy.ui.test.js`,
  `migration.ui.test.js`, `network.ui.test.js`, `auth.ui.test.js`, plus any
  test reading `localStorage` trusted-device JSON (`JSON.parse(...).secretKey`
  → marker assertions).
- New tests for v1 migration, missing key, stale marker, unsupported device
  store, conditional password-change Secret Key (in-memory vs reload), removed
  Settings recovery-kit card/prompt, new modal wording, as listed in
  §Acceptance criteria. Update `settings.ui.test.js` card-order/settings
  assertions and remove the old Settings recovery-kit download test (the
  setup/migration modal download stays tested in `vault.ui.test.js`).
- Per `021`, the happy-dom `createEnv` harness and e2e `startAppServer`
  disable the general request rate limiter by default (`requestLimits: {
  enabled: false }`; limiter-specific tests opt in with explicit limits), so
  repeated full reloads in browser/e2e tests don't need sleeps; production
  defaults stay on.
- `[browser-manual]`: none.

## Task breakdown

1. **Crypto (`src/client/js/util/crypto.js`):** v2 constants + device marker
   validator; remove `rawDekByKey`/`getRawDekBytes`; make `importDekKey`
   non-caching; deterministic `dekBytes` option on `createVaultEnvelope`; new
   `rewrapVaultEnvelope`; rename v1 helpers to legacy-only
   (`createLegacyTrustedDeviceRecord`, `isValidLegacyTrustedDeviceRecord`,
   `unwrapLegacyTrustedDek`); update `tests/vaultCrypto.test.js`.
2. **Device store:** add `src/client/js/components/device-key-store.js` with the
   contract in §Domain model; add unit tests (`tests/deviceKeyStore.test.js`)
   using a fake IndexedDB/storage.
3. **Vault component (`src/client/js/components/vault.js`):** replace v1
   localStorage read/write with device store; v1 migration in `ensureReady` and
   `loadStoreForExisting`; v2 save/load/clear; failed-unlock/logout behavior per
   `021`; `forgetDevice` async; `commitCreate`/`commitMigration` save key;
   `preparePasswordChange`/`applyPasswordChange` new flow; `reset(email,password)`
   clears device store; expose `hasTrustedDevice/getTrustedDevice`; keep
   `state.secretKey` in memory only.
4. **Views/templates:** `settings.hbs` (conditional Secret Key group +
   `#change-password-secret-in-memory`, remove `#recovery-kit-card`, wording),
   `views/settings.js` (password change validation + rewrap call + error
   mapping, in-memory key reuse, remove `components/recovery-kit` import and
   download handler, await forgetDevice, wording/modal), `views/auth.js`
   (remember checkbox availability + hint; mandatory recovery-kit modal
   unchanged), `forget-device-modal.hbs`, `session-forget-modal.hbs`,
   `router.js` (`forgetDevice` best-effort, reset flow per 021). Do **not** add
   a recovery-kit prompt modal.
5. **Test harness & fixtures:** update `tests/browser/amd.js` usage in
   `env.js` (inject fake device store, `deviceStoreSupported` option, expose
   `env.deviceStore`), `crypto-fixtures.js` (deterministic `dekBytes`, legacy
   fixture/helpers), `fixtures.js`; update all browser suites listed above; add
   new browser tests per §Acceptance criteria.
6. **E2E:** update `tests/e2e/lib/seed.js` to seed v2 **awaited** before the
   app boots: after adding the session cookie, navigate the scenario page to a
   same-origin non-scripting static resource (e.g. `baseURL + '/css/app.css'`)
   when not already on the origin, then `page.evaluate` an async function that
   opens `buujai-device`/`keys`, imports `fixture.dekBytes` as a non-extractable
   `CryptoKey` and stores `{version:2, vaultFingerprint, dekKey}` and the v2
   marker localStorage entry when no marker/legacy record exists; await it
   before returning (scenarios then call `ctx.open(...)`). Do **not** use
   `context.addInitScript` for the async IndexedDB write (race with app boot and
   re-seeding after forget). Update `run.e2e.js` secret tracking so raw fixture
   DEK bytes are never printed/saved; add
   `tests/e2e/scenarios/trusted-device-key-storage.e2e.js`; update existing
   scenario assertions that inspect `localStorage` trusted-device JSON.
7. **Bench:** update `src/client/js/bench/page.js` trusted-device unlock path
   to v2 `device-key-store` (+ legacy migration fallback or clear instruction)
   and `tests/benchHarness.test.js` source assertions; run the scoped smoke
   bench gate (smoke profile only).
8. **Docs:** update `AGENTS.md` (zero-knowledge trusted-device v2 storage,
   conditional password-change Secret Key, Settings recovery-kit card removal,
   test harness fake device store, e2e seed); add supersession notes in `010`,
   `011`, `017`; mark SEC-01 addressed in `docs/security-review.md`.

## Open questions

- None for this spec. Chosen storage approach (IndexedDB non-extractable DEK)
  was decided with the product owner; accepted residuals are in §Non-goals and
  `docs/security-review.md`.
