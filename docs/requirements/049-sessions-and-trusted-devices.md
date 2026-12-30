# 049 — Sessions and trusted devices

> Status: ready
> Owner: javascript-architect
> Depends on: `011-account-sessions-and-auth-refinements.md`,
> `012-remote-forget-and-session-sync.md`, `018-ux-refinements.md`,
> `022-trusted-device-key-storage.md`, `028-multi-account.md`,
> `029-remembered-device-and-operator-cli.md`,
> `043-data-export-import.md`, `045-login-passkey-and-account-ui-refinements.md`,
> `046-settings-sections.md`, `047-account-storage-quota.md`,
> `048-undo-last-action.md`
> Revises: the session/device UX and lifecycle requirements in `011`, `012`,
> `018`, `022`, `028`, and `029`; supersedes the draft
> `030-sessions-and-trusted-devices.md`; details are recorded in Task
> breakdown.

## Summary & motivation

Settings currently combines signed-in sessions and remembered-device controls
in one list, even though signing out a session and removing a browser's trusted
key have different effects. This spec separates **Sessions** from **Trusted
devices** so users can see which sessions are active and which browsers remain
trusted, including after logout. Signing out ends only the selected session;
forgetting a trusted device revokes its trust and ends every session associated
with it. Forgetting the browser in use also ends the current session and
immediately leaves the authenticated UI.

The server cannot erase local key material from a closed or offline browser. A
remote forget revokes server access immediately; the affected browser clears
its key material the next time it contacts the app. Existing sessions are
invalidated during upgrade so sessions without new device associations cannot
be shown or managed as if their association were known. Existing remembered
browsers must unlock afresh before they can be registered as trusted again.

## Goals

- Show active sessions independently from trusted devices, with the current
  browser identified in both relevant sections.
- Keep trusted devices listed after their sessions are signed out.
- Provide a red **Sign out** action for each active session, including the
  current session; signing out alone does not remove device trust.
- Provide a red **Forget device** action for each trusted device; confirmed
  removal revokes trust and signs out all sessions linked to that device.
- Forgetting the current browser ends its session and takes the user out of
  authenticated views as soon as the server confirms the operation.
- Explain that a remote browser can clear its local key only when it next
  connects; offline local data cannot be remotely erased.
- After upgrade, require fresh authentication/unlock before a browser can
  establish trust under the new device registry.

## Non-goals

- Remotely erasing local browser storage or data from a closed/offline browser.
- Rotating the vault DEK, changing the vault envelope or encrypted-record
  format, or re-encrypting user data when a device is forgotten.
- Treating a device identifier as an authentication credential or replacing
  the existing session authorization model.
- Showing a device's locally stored key, password, Secret Key, vault data, or
  other secrets in Settings or sending them to the server.

## User stories & flows

- As a user, I want to see every currently active session, including this
  browser, so I can identify where my account is signed in.
- As a user, I want to sign out one session without losing that browser's
  remembered-device status, so I can end access while retaining convenient
  unlock on that browser.
- As a user, I want trusted browsers to remain visible after sign-out, so I can
  remove their trust separately.
- As a user, I want to forget a trusted browser and end its linked sessions, so
  it cannot keep using its existing authenticated session or silently unlock
  from its old stored key.

### Flow A — Sign out an active session

1. In the **Sessions** section, the user finds an active browser row. The
   current row is marked **This browser**.
2. The user activates that row's red **Sign out** action and confirms in the
   session sign-out confirmation dialog.
3. The server revokes only the selected session. The trusted-device record is
   unchanged, and the browser remains in **Trusted devices** if it is listed
   there.
4. If the selected session is current, the client clears the authenticated
   in-memory state and navigates to login immediately after successful
   revocation. A remote browser is signed out on its next session check or
   authenticated request.

### Flow B — Forget a trusted device

1. In the separate **Trusted devices** section, the user finds a browser row
   and activates its red **Forget device** action.
2. A warning confirmation dialog explains that forgetting revokes the browser's
   trust and signs out its linked sessions, and that an offline browser cannot
   have its local key erased until it next connects.
3. On confirmation, the server revokes the trusted-device registration and all
   linked sessions. The device disappears from the trusted list after the
   server confirms the change.
4. If this is the current browser, it also clears its local remembered-key
   material and immediately leaves authenticated UI after successful server
   revocation. If it is remote, its local key material is cleared when that
   browser next contacts the app; the server does not claim that offline
   storage has already been erased.

### Flow C — Return after an upgrade or remote forget

1. After deployment of this change, an old authenticated session is no longer
   accepted; the user signs in again.
2. A browser remembered under the previous local-only scheme cannot use its
   old key to auto-unlock or silently register as trusted. The user performs a
   fresh vault unlock using the applicable password/passkey and Secret
   Key/recovery flow.
3. Only after successful fresh unlock may the user opt to remember/register
   this browser. A device revoked by another session must clear its stored key
   when it next contacts the app and require the same fresh-unlock path before
   it can be trusted again.

### Settings presentation

- Render **Sessions** and **Trusted devices** as separate Settings cards in the
  Security section (`046`), not as one combined session/device table.
- The Sessions card lists active sessions only, shows a **This browser** badge
  on the current session, and gives every row its own red `btn-outline-danger`
  **Sign out** action. It has an explicit empty state when no sessions are
  active.
- The Trusted devices card lists registered devices independently of active
  sessions, identifies the current browser, and gives every row its own red
  `btn-outline-danger` **Forget device** action. Signing out a session does not
  remove this row.
- Both actions require confirmation in the existing centered confirmation
  modal pattern. Forget confirmation uses warning text about ending linked
  sessions and delayed local-key cleanup for offline browsers. Confirmation
  controls follow the existing keyboard, focus-return, and accessible-name
  conventions; the action remains available by keyboard.

## Domain model

### Migration `11 — trusted-device-registry`

Append migration 11 after `10 — account-quota` (`047`) in
`src/server/db/migrations.js`; do not edit any applied migration. In the same
transaction:

- Create `trusted_devices`, keyed by `(user_id, device_id)`, with
  `user_id` referencing `users(id) ON DELETE CASCADE`, a random opaque
  `device_id`, a user-agent snapshot, `created_at`, `last_seen_at`, and nullable
  `revoked_at`. Add an owner/status/last-seen index.
- Add nullable `trusted_device_id` to `sessions` and an index for owner/device
  lookups. A session may be unassociated while the browser is not trusted.
  Association is enforced by services against both the authenticated owner and
  an active device row; no request-supplied owner or session id is trusted.
- Invalidate every pre-migration session row. Existing cookies therefore
  require a fresh sign-in and no old session is guessed into a device
  association. Do not backfill trust from user-agent strings or legacy browser
  storage.

This changes only server metadata and session validity. `data_vault`,
`encrypted_records`, vault-envelope version, encrypted-record payload version,
and the 2SKD key derivation remain unchanged.

### Entities and invariants

| Entity | Field | Type | Required | Notes |
| ------ | ----- | ---- | -------- | ----- |
| `trusted_devices` | `user_id` | integer | yes | Account owner; sourced only from authenticated `ctx.user.id`. |
| `trusted_devices` | `device_id` | text | yes | Random UUID generated by the browser after a fresh unlock; public identifier, never an authentication credential. Unique within the owner. |
| `trusted_devices` | `user_agent` | text | yes | Normalized snapshot from the registering request; display metadata only, not hardware identity. |
| `trusted_devices` | `created_at`, `last_seen_at` | ISO-8601 UTC text | yes | Creation and most recent authenticated device check/association. |
| `trusted_devices` | `revoked_at` | ISO-8601 UTC text or null | yes | Non-null is a retained revocation tombstone; revoked rows are omitted from the active-device list. |
| `sessions` | `trusted_device_id` | text or null | no | Links the session to a device owned by the same `user_id`; sign-out removes the session but not the device. |

- A device row belongs to one account and remains active after all its sessions
  end. A device may have zero or many active sessions. Untrusted sessions still
  appear in **Sessions**, but are not fabricated into **Trusted devices**.
- A device forget retains its revoked row and marks every currently active
  linked session revoked with the existing forgotten-session signal. Retaining
  the tombstone prevents the same device id from being re-registered. A
  freshly unlocked browser uses a new id.
- The browser stores a non-secret v3 marker
  `localStorage['buujai.trustedDevice.v3']` containing only `{ version: 3,
  deviceId, vaultFingerprint }`; the non-extractable DEK remains in
  `buujai-device` IndexedDB. The existing remembered-account hint remains
  non-secret and must agree with the marker/fingerprint. No password, Secret
  Key, raw/wrapped DEK, vault contents, record contents, or vault fingerprint is
  sent to the server.
- The v2 marker has no server device id. All v1/v2 remembered-key state is
  untrusted after this migration: the new client must not read its CryptoKey to
  unlock or auto-register it. It clears that state and requires fresh unlock
  before creating a v3 marker and new registry row. If local deletion fails,
  the old key remains unusable by the app and the UI reports that local cleanup
  needs retry; it must not report it erased.
- User-agent text and timestamps can be stale or change between browser
  versions. They help the user recognize an entry but do not prove a specific
  physical device. No IP address or location is collected for this feature.

## API contract

Every endpoint below is behind the existing authenticated-session gate, uses
the session's account as owner, returns `Cache-Control: no-store`, and follows
the JSON `{ data }` / `{ error: { code, message } }` envelope. A device id in a
path or body is only a lookup key; it never authenticates the caller. Foreign
and unknown device ids are indistinguishable (`404`) and do not disclose the
other account's rows.

### `GET /api/trusted-devices`

- **Frontend call:** `api.trustedDevices.list()`
- **Request:** no body; owner is derived from the session.
- **Response:** `{ "data": { "items": [{ "id": "<deviceId>", "userAgent": "<snapshot>", "createdAt": "<ISO-8601>", "lastSeenAt": "<ISO-8601>", "current": true }], "total": 1 } }`.
  `items` contains active devices only, including devices with no active
  sessions. `current` is computed for the caller's associated session, not
  stored as a global device property.
- **Errors:** `401 UNAUTHENTICATED`, `403 ACCOUNT_SUSPENDED`, `500 INTERNAL_ERROR`.

### `GET /api/trusted-devices/:id`

- **Frontend call:** `api.trustedDevices.status({ id })`
- **Request:** no body; `id` is the marker's opaque device id.
- **Response:** `{ "data": { "id": "<deviceId>", "trusted": true } }` for an
  active device owned by the caller. The client must make this check after
  authentication and before reading the IndexedDB key.
- **Errors:** `404 DEVICE_NOT_FOUND` for unknown/foreign ids; `409
  DEVICE_REVOKED` for a known revoked id; also `401`, `403`, and `500` as above.
  Both `404` and `409` mean the stored key cannot unlock and the browser must
  require a fresh unlock. A timeout/network/`5xx` result is not proof of trust
  or revocation and also must not permit stored-key unlock.

### `POST /api/trusted-devices`

- **Frontend call:** `api.trustedDevices.register({ id })`
- **Request:** `{ "id": "<new random UUID>" }`. The id is created only after
  the client completed a fresh unlock and is not a secret; user-agent metadata
  is read/normalized from the request header, not trusted from a body field.
- **Response:** `201` with `{ "data": { "id": "<deviceId>",
  "userAgent": "<snapshot>", "createdAt": "<ISO-8601>", "lastSeenAt":
  "<ISO-8601>" } }`. Creating the row and associating the current authenticated
  session are one transaction. Repeating an active registration for the same
  owner/id is idempotent and returns `200`; it may refresh metadata and
  associate the current session but cannot restore a revoked row.
- **Errors:** `422 INVALID_DEVICE_ID`, `409 DEVICE_REVOKED` (id is a retained
  tombstone), `401`, `403`, and `500`. The endpoint requires an authenticated
  session; the server cannot verify vault decryption and must not treat this
  identifier as proof of authentication.

### `POST /api/trusted-devices/:id/associate`

- **Frontend call:** `api.trustedDevices.associate({ id })`
- **Request:** empty JSON object; the server associates only the current
  authenticated session, obtained from its cookie. The client cannot choose a
  session id or owner.
- **Response:** `204` after atomically linking the current session to an active
  device belonging to the caller. Repeating the same association is
  idempotent.
- **Errors:** `404 DEVICE_NOT_FOUND`, `409 DEVICE_REVOKED` or
  `409 SESSION_DEVICE_MISMATCH` if that session is already bound to another
  device; also `401`, `403`, and `500`.

### `DELETE /api/trusted-devices/:id`

- **Frontend call:** `api.trustedDevices.forget({ id })`
- **Request:** no body; `id` is scoped to the authenticated owner.
- **Response:** `{ "data": { "id": "<deviceId>", "current": true,
  "revokedSessions": 2 } }`. The mutation is one database transaction: mark
  the device revoked, mark all linked active sessions revoked/forgotten, and
  identify whether the caller's current session was among them. If so, clear
  the session cookie in the response. A repeated request for an already
  revoked owner row is idempotent and does not restore it.
- **Errors:** `404 DEVICE_NOT_FOUND` for unknown/foreign ids, `401`, `403`, and
  `500`. The client does not remove its local record or claim success until it
  has confirmed server revocation. If the response is lost, it re-reads the
  owner-scoped device/session state before deciding what succeeded.

### Existing session endpoints

- `GET /api/sessions` continues to list all active owner sessions, including
  the current session; `DELETE /api/sessions/:id` revokes only that session.
  Its response still identifies whether the current cookie was cleared.
- Session sign-out never revokes or deletes the associated device row.
- The old UI/API action `POST /api/sessions/:id/forget` is superseded: remote
  forgetting is now `DELETE /api/trusted-devices/:id`, so a device remains
  forgettable after its last session has signed out. The existing
  `SESSION_FORGOTTEN`/`GET /api/session.forgotten` mechanism remains the signal
  for a linked browser to clear its key on next contact.

All list, status, association, and removal queries include the authenticated
`user_id`; no owner is accepted in a body, path, or query string. Existing
origin checks, request-size/content-type validation, rate limiting, and generic
unknown-error handling remain in force.

## UI spec

### Settings cards

- Settings keeps the `046` Account / Security split. Both cards live in the
  **Security** section (`#/settings/security`), in this exact order:
  `#sessions-card`, `#trusted-devices-card`, `#passkeys-card`,
  `#password-card`. The Account section (`#account-details-card`,
  `#account-settings-card`, `#appearance-card`, `#storage-card` from `047`,
  `#data-card`, `#danger-zone-card`) is unchanged. In-view section changes use
  `update(hash)` without remounting or refetching.
- Keep `#sessions-card` for the live session list and add a separate
  `#trusted-devices-card` for the persistent account-scoped device list. Move
  `#device-status` into the trusted-device card; do not keep a combined table
  or put remote forget on a session row. Card titles are `Sessions` and
  `Trusted devices`; remove the combined `Devices & sessions` copy.
- Sessions show user-agent metadata, last activity, a **This browser** badge
  for the current session, and only the red `btn-outline-danger` **Sign out**
  action on each row. A successful current-session sign-out exits authenticated
  UI immediately; it does not clear the trusted-device key or registry row.
  Preserve the `039` session details modal (`data-action="session-details"`,
  `#session-details-modal`) and friendly browser labels.
- Trusted devices show user-agent snapshot, created/last-seen metadata, current
  browser status, and a red `btn-outline-danger` **Forget device** action on
  every active row. This list includes trusted devices with no active sessions.
  Do not imply that the user-agent string is a hardware identity.
- Trusted-device browser labels are clickable buttons matching the session
  pattern: `data-action="device-details"`, `data-device-id`, same
  `.app-session-details-trigger`/`.app-session-agent` styling and `title`
  fallback. They open `#device-details-modal` showing the friendly browser
  label, full user agent in `<code>`, `Added`, `Last seen`, and the
  `This browser` badge. The session details modal (`#session-details-modal`,
  `Signed in` / `Last active`) is unchanged.
- Use separate empty states for no active sessions and no trusted devices.
  The forget dialog explains that all linked sessions end and remote local-key
  deletion waits until the browser next connects. A current-device confirmation
  explicitly warns that confirming immediately signs this browser out.
- Both confirmation actions use the existing centered modal, danger-confirm,
  accessible label, busy/disabled-control, keyboard, and focus-return
  conventions. Sign out keeps `#session-revoke-modal`; device forget uses
  `#forget-device-modal` with the new warning copy; remove the superseded
  `#session-forget-modal`. Keep existing stable session hooks where their
  meaning remains valid; add unique `data-device-id` hooks for device rows
  rather than duplicate DOM ids.
- On network error, keep the affected row and show an inline actionable error
  with retry. Do not optimistically remove a session/device before server
  confirmation. After server forget succeeds for this browser, always clear
  in-memory state and leave authenticated UI immediately. Local key removal is
  a separate result: if it fails, show a login notice explaining that server
  access was revoked but local cleanup could not be confirmed, and offer retry
  without claiming local deletion succeeded.
- **Undo (`048`):** session sign-out and trusted-device forget are server
  metadata/security actions, not encrypted-record mutations. They offer no
  undo and do not call `undo.clear()`; the `048` exclusion list already covers
  sessions and trusted devices.
- **Backup (`043`):** the JSON backup covers transactions, tags, tagging rules
  and redaction rules only. Sessions and trusted devices are server metadata
  and are not exported or imported.

### Authentication, registration, and reload

- `views/auth.js`, `components/vault.js`, and `components/device-key-store.js`
  coordinate trust; `api.js` remains a thin transport wrapper.
- After password, passkey, or recovery-code authentication creates a session,
  check the v3 marker's account/fingerprint and call device status before
  reading a stored key. On active status, associate the authenticated session
  first (the association operation rechecks active status atomically), then
  validate the IndexedDB key and vault fingerprint and unlock. On revoked or
  missing status, clear the device marker/key/hint, show the existing local
  unlock form, and require password/Secret Key as applicable. A status or
  association network failure is fail-closed for automatic unlock; it is never
  interpreted as an active registry entry. The `029` remembered-account hint
  remains non-secret and must agree with the v3 marker/fingerprint; `045`
  login behavior (prefilled email hides the Secret Key group for a remembered
  account) is unchanged.
- Password login may unlock a new/untrusted browser with the account password
  plus the local Secret Key. Passkey login authenticates the server session but
  does not unlock a new browser's vault: require the local vault password plus
  Secret Key (or the existing vault-create path if no vault exists). Recovery
  code login likewise authenticates only; it does not replace the vault
  password/Secret Key unlock. Never send a passkey-account vault password or
  Secret Key to the server.
- Setup creates the vault and shows/downloads the one-time recovery kit as
  today. If the user chooses **Remember this device**, register only after the
  vault is saved and its key is available in memory. Apply the same explicit
  remember choice after fresh password/passkey/recovery unlock. If not chosen,
  keep the session unassociated and do not persist a device key.
- After a successful fresh unlock with remember enabled, reuse the id only if
  its registry row is still active for this account; otherwise generate a new
  random id (never reuse a revoked id). Save the non-extractable DEK plus v3
  marker locally, then register; new row creation and current-session
  association are atomic on the server. An active-id registration is
  idempotent. A marker alone never confers trust: the next unlock must pass
  registry status and local-key checks. If registration fails or its response
  is lost, retry the same idempotent registration while the fresh unlock is
  still in memory.
- A same-session reload performs the status check before automatic unlock. If
  the browser has no authenticated server session, it first signs in; local
  key material alone never bypasses server authentication. Legacy v1/v2
  markers are invalidated, not transparently migrated into registry trust.
- Preserve the authenticated-session `GET /api/session` checks on focus,
  visible `visibilitychange`, and the existing 60-second interval. A remote
  device forget is enforced at the server immediately and causes the affected
  browser to clear local key/memory and leave authenticated UI at its next such
  check or authenticated request.
- When a forgotten linked session next checks `GET /api/session` or makes an
  authenticated request, handle `SESSION_FORGOTTEN` by clearing memory/store
  and attempting IndexedDB/localStorage cleanup before rendering login. If
  storage deletion fails, block all stored-key unlock, show a retry/error
  notice, and do not claim that local cleanup completed.

## Edge cases

- **Local persistence failure:** if IndexedDB/localStorage is unavailable or
  throws, do not complete registration or mark the browser trusted. Surface an
  actionable retry/error and do not call the registration endpoint until both
  the key and non-secret marker are locally saved. If a later device-status or
  session-association request fails, do not unlock with the key; let the user
  retry or use a fresh local unlock.
- **Registry request failure:** never use a stored key without an affirmative
  status response. Preserve enough non-secret UI state to retry; allow a fresh
  manual unlock only when the vault data needed for it is available. Do not
  reinterpret a timeout or `5xx` as “trusted” or “forgotten.”
- **Lost response/concurrent forget:** re-query the owner-scoped registry and
  session state before repeating an action. The database transaction serializes
  association and forget: association after revocation fails; association
  before revocation is included in the linked-session revocation.
- **Sign-out vs. forget race:** a session may disappear while its device remains
  active. A stale session action returns the existing not-found result; a
  device forget still works from the persistent device row. Concurrent forgets
  are idempotent and cannot restore trust.
- **Stale metadata:** user-agent labels can change or be truncated; update the
  snapshot on authenticated contact and use `last_seen_at` to clarify
  recency. Do not promise that labels uniquely identify hardware.
- **Password change:** preserve active device registrations and the existing
  DEK key semantics. Existing password-change behavior may revoke other
  sessions; those devices remain in the registry and can sign in again. A
  changed vault fingerprint invalidates stale local markers until a successful
  fresh unlock updates local trust.
- **Vault reset/account deletion:** reset revokes the account's trusted devices
  and their sessions before a replacement vault is trusted; account deletion
  removes registry rows through owner cascade. Neither action remotely erases
  local storage from offline browsers; their keys are unusable by the app once
  the revoked/missing registry state is checked.
- **Local cleanup after server forget:** revocation is authoritative even when
  localStorage/IndexedDB removal fails. Immediately clear memory and leave the
  authenticated UI; retain a non-authenticated retry notice and never use the
  remaining marker/key for auto-unlock. The UI distinguishes confirmed server
  revocation from unconfirmed local deletion.
- **Multiple sessions on one device:** signing out one session leaves other
  sessions and the device row alone; forgetting the device revokes every
  linked session atomically, including concurrent sessions on other tabs.
- **Cross-account isolation:** all device/session operations scope by
  authenticated `user_id`. A marker or id from another account is not trusted;
  an unknown/foreign id returns the same 404, and a browser changing accounts
  cannot use the other account's key through the new account's session.

## Acceptance criteria

Every criterion is automatable; no `[browser-manual]` check is required.

- [ ] `[api]` Applying migration 11 to a version-10 database invalidates every
  old session, creates the registry/session association schema, and leaves
  vault envelopes and encrypted-record rows unchanged; migration failure rolls
  back atomically. Cover in `tests/sessions.route.test.js`.
- [ ] `[api]` A registered device remains in the owner's list after logout or
  after its last session signs out; a new account/session cannot list, check,
  associate, or forget another account's device. Cover in
  `tests/sessions.route.test.js` and `tests/multiAccount.route.test.js`.
- [ ] `[api]` Registration is authenticated, owner-scoped and idempotent for
  an active id; association is restricted to the current session; malformed,
  unknown, foreign, and revoked ids return the specified normalized errors.
  A revoked tombstone cannot be re-registered. Cover in
  `tests/sessions.route.test.js`.
- [ ] `[api]` `DELETE /api/sessions/:id` revokes only that session and leaves
  the device and sibling sessions active. `DELETE /api/trusted-devices/:id`
  atomically revokes every linked active session, clears the cookie when the
  current session is linked, and causes those remote sessions to receive the
  forgotten signal on next contact. Cover current/remote and duplicate/racing
  requests in `tests/sessions.route.test.js`.
- [ ] `[api]` The superseded `POST /api/sessions/:id/forget` route is removed
  (unknown routes return the standard 404), `api.sessions.forget` is removed
  from `api.js`, and `api.trustedDevices.{list,status,register,associate,forget}`
  are exposed 1:1 with the new endpoints.
- [ ] `[api]` Failed registry writes do not partially revoke a device or linked
  sessions; concurrent association vs. forget has only the documented serial
  outcomes. Device/session queries and mutations remain owner-scoped throughout
  the race. Cover in `tests/sessions.route.test.js` and
  `tests/multiAccount.route.test.js`.
- [ ] `[api]` Request/DB assertions contain no password, Secret Key, raw or
  wrapped DEK, vault contents, decrypted record content, or vault fingerprint;
  only opaque device ids, user-agent metadata, and timestamps are persisted.
  Preserve the zero-knowledge assertions in the affected route suites.
- [ ] `[browser]` Settings renders distinct Sessions and Trusted devices cards
  in the Security section (`#sessions-card`, `#trusted-devices-card`,
  `#passkeys-card`, `#password-card`; Account cards unchanged), red per-row
  sign-out/forget actions, current-browser indication, empty states,
  confirmations, and error/retry states. Session details (`data-action="session-details"`)
  still opens `#session-details-modal`; trusted-device browser buttons
  (`data-action="device-details"`) open `#device-details-modal` with the full
  user agent, `Added`, `Last seen`, and current-browser badge. Signing out
  leaves trust visible; current sign-out exits authenticated UI; current forget
  exits immediately; remote forget removes the device row only after server
  confirmation. Extend `tests/browser/settings.ui.test.js` and
  `tests/browser/security.ui.test.js`.
- [ ] `[browser]` Network failures do not optimistically remove rows; an
  IndexedDB/localStorage failure does not complete local registration or
  falsely report deletion; a current-device cleanup failure still exits
  authenticated UI and shows a retry notice at login. Extend
  `tests/browser/settings.ui.test.js`, `tests/browser/vault.ui.test.js` and
  `tests/browser/network.ui.test.js`.
- [ ] `[browser]` Password, passkey, recovery-code, setup, and reload flows
  check registry status before using a stored key; active devices associate
  before auto-unlock, while revoked, missing, legacy, mismatched, or
  indeterminate status requires a fresh unlock or retry. Verify passkey vault
  passwords and Secret Keys never reach the server. Extend
  `tests/browser/auth.ui.test.js`, `tests/browser/passkeys.ui.test.js` and
  `tests/browser/vault.ui.test.js`.
- [ ] `[browser]` A forgotten remote browser receives the existing forgotten
  session signal on focus, visible visibility change, periodic check, or next
  authenticated request, blocks key reuse, clears its local marker/key when
  possible, and requires fresh unlock before re-registration. Extend
  `tests/browser/auth.ui.test.js`, `tests/browser/settings.ui.test.js` and
  `tests/browser/session-details.ui.test.js`.
- [ ] `[e2e]` With real IndexedDB and WebCrypto, remembering stores only the
  non-extractable DEK plus the v3 non-secret marker, forgetting this browser
  removes them and forces fresh unlock after login/reload. Revise scenario
  `trusted-device-key-storage` in
  `tests/e2e/scenarios/trusted-device-key-storage.e2e.js`.
- [ ] `[e2e]` With two separate browser contexts, forgetting a remote device
  immediately revokes its sessions, does not claim to erase its offline local
  key before contact, and clears that key/marker when the context reconnects;
  it cannot auto-unlock or re-register without fresh unlock. Add scenario
  `remote-trusted-device-forget` under `tests/e2e/scenarios/`.
- [ ] `[e2e]` These scenarios retain the runner's no-external-request,
  no-page-error, and secret-free-artifact invariants; no password, cookie,
  recovery-kit contents, key bytes, ciphertext, or seeded plaintext appears in
  output/artifacts.

### Eventual implementation verification commands

Run the narrow API and browser suites first, then the focused real-browser
scenarios and full suites:

```sh
bun test tests/sessions.route.test.js tests/multiAccount.route.test.js
bun test tests/browser/settings.ui.test.js tests/browser/security.ui.test.js tests/browser/session-details.ui.test.js tests/browser/auth.ui.test.js tests/browser/passkeys.ui.test.js tests/browser/vault.ui.test.js tests/browser/network.ui.test.js tests/browser/mobile.ui.test.js
bun run e2e -- --only=trusted-device-key-storage,remote-trusted-device-forget
bun test
bun run e2e
```

If the Playwright browsers are unavailable, install them with
`bun run e2e:install` before the e2e commands. These commands are for the
eventual implementation; this spec-only task does not run them.

## Task breakdown

1. **Backend:** append migration 11; add owner-scoped trusted-device service
   and routes for list/status/register/associate/forget; remove the superseded
   `POST /api/sessions/:id/forget` route; bind sessions to a device only
   through the authenticated current session; make device forget and
   linked-session revocation transactional; preserve the forgotten-session
   signal and ensure account reset/delete handle registry rows.
2. **Frontend auth/key lifecycle:** extend `src/client/js/api.js`,
   `views/auth.js`, `components/vault.js`, and `components/device-key-store.js`
   for the v3 marker, registry-before-key checks, association, fresh unlock and
   registration across password/passkey/recovery/setup/reload paths. Preserve
   the non-extractable IndexedDB key and zero-knowledge boundaries; implement
   fail-closed retry and local cleanup error states.
3. **Settings UI:** update `templates/settings.hbs`, the confirmation modal
   templates, and `views/settings.js` to render separate session/device cards,
   clickable device details (`#device-details-modal`), red actions,
   confirmations, empty states, current-browser sign-out, and distinct
   server/local completion feedback.
4. **Automated coverage:** update `tests/sessions.route.test.js`,
   `tests/multiAccount.route.test.js`,
   `tests/browser/settings.ui.test.js`, `tests/browser/security.ui.test.js`,
   `tests/browser/session-details.ui.test.js`, `tests/browser/auth.ui.test.js`,
   `tests/browser/passkeys.ui.test.js`, `tests/browser/vault.ui.test.js`,
   `tests/browser/network.ui.test.js`, `tests/browser/mobile.ui.test.js`,
   `tests/browser/fixtures.js`, `tests/browser/env.js` and
   `tests/e2e/lib/seed.js` for the v3 marker/registry fixtures; revise
   `tests/e2e/scenarios/trusted-device-key-storage.e2e.js` and add a separate
   context-based remote-forget e2e scenario. Keep zero-knowledge assertions.
5. **Future documentation sync:** when implementation lands, update `AGENTS.md`
   to describe the implemented migration 11, v3 marker, registry/API, split
   Settings cards, and tests. Until then, `AGENTS.md` describes current
   implemented behavior (v2 local-only trust) and must not be edited or cited
   as if this proposed design already exists.

### Superseded requirement clauses

- `011-account-sessions-and-auth-refinements.md`: replace the combined
  `Devices & sessions` card and the same-row device/session actions with
  separate active-session and persistent trusted-device sections.
- `012-remote-forget-and-session-sync.md`: replace per-session remote forget
  (`POST /api/sessions/:id/forget`) and current-device local-only forget with
  registry-backed device removal; keep forgotten-session signaling as the
  deferred local-cleanup mechanism.
- `018-ux-refinements.md`: replace `Sign out` plus `Forget device` on every
  session row (and local-only current-row forget) with one red sign-out action
  per session and a separate red forget action per trusted-device row.
- `022-trusted-device-key-storage.md`: preserve non-extractable IndexedDB DEK
  storage and all zero-knowledge guarantees, but supersede unverified v2
  remembered-key auto-unlock; it must pass the server registry check and the
  new v3 marker/association contract.
- `028-multi-account.md`: preserve account isolation and session listing, but
  replace its session-only device controls with account-owned device records
  and current-session associations. Invite-only onboarding and operator CLI
  requirements are unchanged.
- `029-remembered-device-and-operator-cli.md`: retain the non-secret
  remembered-account hint and conditional Secret Key UX, but revise its v2
  marker association and assumption that local remembered state alone defines
  trusted status. Operator CLI refinements are unchanged.

## Open questions

- None blocking. User-agent snapshots remain best-effort labels, not verified
  hardware identity; additional editable device naming is out of scope.
