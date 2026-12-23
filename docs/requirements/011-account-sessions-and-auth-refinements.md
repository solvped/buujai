# 011 — Account settings, device sessions & auth refinements

> Status: implemented
> Owner: javascript-architect
> Depends on: `004-auth.md`, `006-ui-refresh.md`, `010-zero-knowledge-encryption.md`
> Revised by: this spec supersedes/amends parts of
> `010-zero-knowledge-encryption.md` (auth-page zero-knowledge promotion,
> mandatory recovery-kit download, "Remember this device" wording, Privacy
> info banner and `#device-card`, privacy page title/route),
> `004-auth.md` (sessions gain user-agent/last-seen metadata, plus session
> list/revoke endpoints and optional `userAgent` on setup/login),
> `006-ui-refresh.md` (account menu gains Settings; Privacy nav item becomes
> Redaction; Privacy/Import layout rules updated), `docs/style-guide.md`.
> Related: `AGENTS.md`.
>
> **Revised by `012-remote-forget-and-session-sync.md`** — auth hero shield
> icon constrained to 32 px desktop / 28 px compact; non-current session rows
> gain a remote **Forget device** action (revokes session + tombstone tells
> that browser to clear its trusted-device record on next contact,
> `POST /api/sessions/:id/forget`, `GET /api/session.forgotten`,
> `401 SESSION_FORGOTTEN`, focus/visibility/60 s session sync watcher);
> migration `5 — session-forget` adds `revoked_at`/`revoked_forget`.
> Read `012` as authoritative where it adds/overrides.
>
> **Revised by `018-ux-refinements.md`** — every Settings session row now uses
> the same action order/styles (`Sign out` secondary then `Forget device`
> danger outline; label `Forget device` on the current row too, keeping
> `#forget-device-button` local-only), and the login hero zero-knowledge block
> uses the new single-line title + description copy.
>
> **Revised by `021-security-hardening.md` and
> `022-trusted-device-key-storage.md`** — trusted-device storage is v2
> (non-extractable DEK `CryptoKey` in IndexedDB + non-secret
> `localStorage['buujai.trustedDevice.v2']` marker; no stored Secret Key/device
> key/wrapped DEK; v1 records migrated then deleted); "Forget device" and
> session-forget wording now refers to the stored device key; Settings device
> status text is unchanged; password change uses the in-memory Secret Key or
> shows `#change-password-secret-key` when not in memory; the Settings
> recovery-kit card/download (`#recovery-kit-card` /
> `#download-recovery-kit-button`) is removed — the mandatory setup/migration
> recovery-kit modal is the only delivery and lost Secret Keys are not
> recoverable. Read `022` as authoritative for trusted-device storage and
> wording, and `021` for password/rate-limit/security-header/reset-session
> changes.
>
> **Revised by `023-passkeys.md`** — Settings gains a `#passkeys-card` (after
> `#sessions-card`) listing multiple named passkeys with Add/Remove and
> recovery-code status/regenerate controls; a passkey is opt-in there for
> password accounts (initial password setup unchanged), and the first
> registration shows the mandatory `#recovery-codes-modal`; login page becomes
> auth-mode aware (`#login-passkey-button` / `#login-recovery-link` for passkey
> accounts, existing password form otherwise); passkey accounts add
> `#vault-unlock-form` / `#vault-create-form` states after passkey login and a
> recovery-codes modal for first registration/regeneration; mode-aware
> password/delete/reset modals use passkey step-up. Read `023` as authoritative
> where it differs.

## Summary & motivation

A round of UX feedback after `010`:

1. The zero-knowledge promotion banner in the auth card squeezes the auth
   layout (icon and copy become narrow/vertical above the form). The message
   belongs on the **left hero** only, using the icon + text previously in the
   right-hand card. Account creation (`#/setup`) should not show it at all.
2. Encryption/device controls do not belong on the Privacy page. Remove the
   Privacy info admonition and move device/security controls into a new
   **Settings** page reachable from the account menu (next to Log out).
3. The Privacy page is only about redaction rules and sanitizing titles. The
   label **Privacy** no longer fits. Recommendation: rename it to
   **Redaction** (nav + topbar title + route `#/redaction`; `#/privacy`
   redirects). "Sanitization" describes only the scrub action and not the rule
   management, so `Redaction` is more accurate; the action button stays
   `Sanitize existing titles`.
4. "This device" is too weak for security: show all **account sessions**
   (server-backed signed-in browsers) with the browser **user agent**, mark the
   current browser/session, and align the per-session actions with that row:
   sign out other sessions, sign out the current one, and "Forget this device"
   for the local Secret Key/DEK cache. Forgetting a device needs a warning.
5. At account creation (and migration), force the user to **download the
   recovery kit** before continuing so they cannot lock themselves out when
   they sign out without selecting Remember this device. Rename "Keep me
   unlocked on this device" to **Remember this device** everywhere.
6. Clarify recovery-kit downloads: they are generated **locally from the
   in-memory Secret Key** (Blob download), never fetched from the server and
   never read from localStorage at click time (a remembered device already has
   the Secret Key in JS memory after boot; the server only has the wrapped DEK
   envelope).

No new runtime dependency.

## Goals

- Auth pages: zero-knowledge promotion only on the **left hero** of `#/login`
  with the icon + full text; remove `#login-zk-note` and `#setup-zk-note`;
  `#/setup` shows no zero-knowledge block (`#auth-hero-zk` omitted via partial
  flag).
- Add `#/settings` accessed from the account dropdown (`#nav-settings-link`);
  move device/security controls there. Add real session management:
  - migration `4 — account-sessions` adds `user_agent` and `last_seen_at` to
    `sessions`;
  - setup/login accept/derive a browser user agent; server stores it on the
    session row and updates `last_seen_at` lazily;
  - `GET /api/sessions` lists the account's active sessions with `current`
    flag, user agent, created/last-seen/expires timestamps, never token hashes;
  - `DELETE /api/sessions/:id` revokes one session (`{ revoked, current }`),
    clearing the cookie when revoking the current one.
- Settings view: `Devices & sessions` card with session rows, browser user
  agent, `This browser` badge on the current row, status for remembered
  browser, aligned row actions (`Sign out`; current row also
  `Forget this device` with confirmation warning), and a `Recovery kit` card
  with `Download recovery kit`.
- Privacy page: remove `#privacy-info-admonition` and `#device-card`; rename
  visible title/nav to **Redaction**; route `#/redaction` (redirect
  `#/privacy`); keep all redaction-rules DOM ids/behavior (`#privacy-view`
  root id stays for compatibility).
- Recovery kit modal: `#recovery-kit-confirm` starts disabled and is enabled
  only after `#recovery-kit-download` is clicked; status text updates;
  download is client-local from memory. Rename remember checkbox labels to
  `Remember this device`.
- Forget this device: requires a warning confirmation modal
  (`#forget-device-modal`) that explains the consequence and mentions the
  recovery kit; confirming removes only the local trusted-device record.
- Keep all existing 010 security properties and tests green; add unit/API/
  browser coverage.

## Non-goals

- **Per-device cryptographic revocation/rotation.** Revoking a session ends
  server access (cookie invalid) and removing another browser does not erase
  that browser's local trusted-device Secret Key/wrapped DEK (it cannot
  recover the account data server-side without a session, but if that browser
  already cached data/keys in memory it can still read what it had). A revoked
  session cannot fetch new ciphertext; there is no server-side key rotation.
- **Last-seen IP/geolocation/device fingerprint.** Only browser-supplied
  `navigator.userAgent` (fallback header) is stored/displayed.
- **Session naming/renaming, trusted-device sync, or multi-account.** Single
  account as in `004`.
- **Account profile editing, password change, or contact email change.**
- **Paginating sessions.** Personal single-account app; list is small (cap
  display to all active sessions, sorted current first).
- **New auth endpoints for recovery kit.** The kit is generated in-browser;
  the server has no Secret Key.

## User stories & flows

- As a visitor on `#/login`, I want the zero-knowledge explanation on the left
  hero with the shield icon, so the form stays clean and the message is still
  prominent.
- As a first-time user on `#/setup`, I want a clean signup form without a
  security banner above it.
- As a user creating an account or migrating, I want to be forced to download
  my recovery kit before I can continue, so I don't get locked out if I sign
  out without selecting Remember this device.
- As a user, I want Settings in my account menu (next to Log out) showing all
  browsers/sessions signed in to my account, with user agents, a clear "This
  browser" indicator, and actions aligned to each browser row.
- As a user, I want "Forget this device" to warn me what will happen before
  removing the local Secret Key/wrapped DEK.
- As a user, I want the page previously called Privacy to be called Redaction,
  because it now only manages redaction rules and title sanitization.

### Flow — login page (`#/login`)

1. `#/login` renders the split layout. Left `.auth-hero` contains the existing
   brand/copy and, **below `.auth-hero-copy`**, the zero-knowledge block:
   ```html
   <div id="auth-hero-zk" class="auth-hero-zk">
     <svg class="app-icon" aria-hidden="true" focusable="false"><use href="#icon-privacy"></use></svg>
     <div><strong>Zero-knowledge encryption.</strong> Your data is <strong>encrypted in your browser</strong>. Only <strong>your password and Secret Key</strong> can decrypt it — never the server.</div>
   </div>
   ```
2. The right `.auth-card` has **no** zero-knowledge banner (`#login-zk-note`
   and `.auth-zk-note` removed). It shows title/subtitle, alerts, form
   (email/password, optional Secret Key group), Remember checkbox
   `#login-remember-device` labelled `Remember this device`, submit, and the
   failed-decryption reset link.
3. Existing login behavior from `010` is unchanged otherwise.

### Flow — setup page (`#/setup`)

1. `#/setup` renders the split layout with the shared hero, but **without**
   any zero-knowledge block: `#auth-hero-zk` is not rendered and
   `#setup-zk-note` is removed.
2. The form fields/submit and recovery-kit flow stay, except the recovery-kit
   modal now requires the download (see below) and its remember checkbox is
   labelled `Remember this device`.

### Flow — recovery kit modal (mandatory download)

1. Opened after setup, migration, or login when creating a new vault (never
   dismissable: static backdrop, no X/cancel; same lifecycle as `010`).
2. Content:
   - title `Save your Secret Key`; existing password + Secret Key explanation;
     add: "Download your recovery kit before continuing. If you do not select
     Remember this device, you will need this file and your password next
     time."
   - `#recovery-kit-account`, `#recovery-kit-secret` (formatted key);
   - `#recovery-kit-download` (`Download recovery kit`, secondary outline);
   - `#recovery-kit-download-status` (small text; initially `Download your
     recovery kit to continue.`, after a click `Recovery kit downloaded.`);
   - `#recovery-kit-remember` checkbox label **`Remember this device`**
     (default checked);
   - `#recovery-kit-confirm` (`Continue`, `btn btn-primary`) **disabled**
     initially; `#recovery-kit-error`.
3. Clicking `#recovery-kit-download` calls `recoveryKit.download({ email,
   secretKey })` using the Secret Key held in JS memory: builds
   `buujai-recovery-kit.txt` as a local `Blob` and triggers an anchor download.
   No network request and no localStorage read. On completion set
   `downloaded = true`, update `#recovery-kit-download-status`, and enable
   `#recovery-kit-confirm`. Clicking download more than once is allowed and
   keeps Continue enabled.
4. `#recovery-kit-confirm` must remain disabled (and its click handler must
   ignore calls) while `downloaded === false`; no `PUT /api/vault`, record
   batch, migration commit, or trusted-device write occurs before the download
   click + Continue.
5. On Continue, the `010` commit logic runs (`commitCreate` /
   `commitMigration` with `rememberDevice` from `#recovery-kit-remember`).
   Commit errors show in `#recovery-kit-error` and keep the modal open
   (Continue re-enabled because download already happened).

### Flow — Settings / account menu

1. Topbar account dropdown (`partials/app-topbar.hbs`) gains a Settings item
   above Log out:
   ```html
   <li><button type="button" class="dropdown-item" id="nav-settings-link">Settings</button></li>
   <li><button type="button" class="dropdown-item" id="logout-button">Log out</button></li>
   ```
   Clicking `#nav-settings-link` navigates to `#/settings`; router topbar
   title is `Settings` (no sidebar item; sidebar stays 6 links).
2. `#/settings` renders `<div id="settings-view" class="app-content">` with
   `#settings-alert` (empty first child), `#sessions-card`,
   `#recovery-kit-card`, `#settings-modals`.
3. **Load:** `settings.js` calls `Promise.all([api.sessions.list(),
   session.refresh()])` (uses session user email for kit download) and reads
   `vault.hasTrustedDevice()`. Shows a spinner while loading; errors in
   `#settings-alert` (retry button optional) without breaking the shell.
4. **Sessions card** (`#sessions-card`, `.app-card`):
   - title `Devices & sessions`; short copy: "Browsers signed in to your
     account. Signing out a session ends it immediately."
   - table `#sessions-table` inside `.table-responsive`:
     - columns `Browser`, `Signed in`, `Last active`, `Actions` (right
       aligned).
     - one row per session `tr[data-session-id="<id>"]` with
       `data-current="true"` only for the current browser session.
     - Browser cell: `<span data-session-user-agent title="<full userAgent>">{userAgent}</span>`
       (full escaped UA text, wrapping allowed) and, when current,
       `<span id="current-session-badge" class="badge rounded-pill app-session-badge">This browser</span>`.
     - Signed in / Last active: formatted `createdAt` / `lastSeenAt`
       (existing `util/format` date-time style).
     - Actions cell: one `.btn-group.btn-group-sm` aligned in that row:
       - non-current rows: `<button type="button" class="btn btn-sm btn-outline-danger" data-action="signout">Sign out</button>`;
       - current row: `<button type="button" class="btn btn-sm btn-outline-secondary" id="forget-device-button" data-action="forget-device"{{#unless remembered}} disabled{{/unless}}>Forget this device</button>` followed by `<button type="button" class="btn btn-sm btn-outline-danger" data-action="signout">Sign out</button>`
         (order: Forget this device, then Sign out).
   - below the table: `<p id="device-status" class="text-muted small mb-0">` with:
     - remembered: `This browser is remembered and unlocks automatically after a reload.`
     - not remembered: `This browser is not remembered. You will need your recovery kit (Secret Key) after signing in again.`
   - actions:
     - `[data-action="signout"]` on a **non-current** row opens
       `#session-revoke-modal` showing the target session's user agent
       (`#session-revoke-target`), text "Sign out this session? That browser
       will need to sign in again.", Cancel (`#session-revoke-cancel`) and
       `Sign out` (`#session-revoke-confirm`, danger). Confirm calls
       `api.sessions.delete({ id })`; on success removes the row (or reloads
       list), closes modal, toasts `Session signed out`; `404 SESSION_NOT_FOUND`
       is treated as already gone (remove row, close, same toast); other
       errors shown in `#session-revoke-error` inside the modal.
     - `[data-action="signout"]` on the **current** row invokes the same logout
       flow as `#logout-button` (`api.session.logout`, `vault.lock()`,
       `store.clear()`, `session.clear()`, navigate `#/login`).
     - `#forget-device-button` is disabled when there is no trusted-device
       record. Clicking it opens `#forget-device-modal` (see warning flow).
   - After forgetting/revoking, the affected row/status updates without a full
     page reload (for current row, `#forget-device-button` becomes disabled
     and `#device-status` changes to not-remembered; other list data
     unchanged).
5. **Forget this device warning modal** `templates/forget-device-modal.hbs`:
   - `#forget-device-modal` (`modal-dialog-centered`), title `Forget this
     device?`.
   - Copy: "This removes your **Secret Key and encrypted data key** from this
     browser. If you sign out or reload, you will need your **recovery kit**
     (Secret Key) together with your password to access your data. Your
     account and other sessions are not affected."
   - `#forget-device-cancel` (`btn btn-secondary`, `Cancel`) and
     `#forget-device-confirm` (`btn btn-danger`, `Forget this device`).
   - Confirm closes the modal, removes `buujai.trustedDevice.v1` via
     `vault.forgetDevice()`, updates the current row/status, toasts
     `This device was forgotten`. It does **not** end the current server
     session or clear the in-memory key; the app keeps working until logout or
     reload, after which the Secret Key/recovery kit is required on this
     browser.
6. **Recovery kit card** (`#recovery-kit-card`, `.app-card`):
   - title `Recovery kit`; copy "Your recovery kit contains your Secret Key.
     Keep it somewhere safe and offline. You need it with your password to
     unlock your data on a new browser."
   - `#download-recovery-kit-button` (`Download recovery kit`, secondary
     outline). Click calls `recoveryKit.download({ email, secretKey })` from
     the in-memory Secret Key (same helper/locality as the modal; no API call),
     toasts `Recovery kit downloaded` on completion, or an error toast if the
     Secret Key is unavailable.
7. **Sessions list scope:** server returns only unexpired sessions for the
   single account after lazily deleting expired ones. `current` is computed
   server-side from the request cookie. The UI does not expose session ids
   except in `data-session-id` on rows.

### Flow — Privacy → Redaction page

1. Sidebar item becomes
   `{ key: 'redaction', label: 'Redaction', href: '#/redaction', icon: 'privacy' }`
   (label `Redaction`; icon may stay the shield `icon-privacy`). Topbar title
   for `#/redaction` is `Redaction`; active nav key `redaction`.
2. Router:
   - route `#/redaction` mounts the existing `views/privacy.js` controller;
   - visiting `#/privacy` (with or without query) replaces the hash with
     `#/redaction` (preserving query string) — no broken links;
   - navMeta for `#/privacy` also resolves to `{key:'redaction', title:'Redaction'}`
     before redirect if needed.
3. `templates/privacy.hbs` / `views/privacy.js`:
   - remove `#privacy-info-admonition` entirely (no info admonition);
   - remove `#device-card`, `#device-status`, `#download-recovery-kit-button`,
     `#forget-device-button` and the related recovery/vault imports from the
     privacy view (those live in Settings now);
   - root remains `<div id="privacy-view" class="app-content">` with
     `#privacy-alert` first child, then `#redaction-rules-card`, then
     `#privacy-modals`;
   - `#redaction-rules-card` keeps every `009`/`010` id/action/pagination/
     plaintext behavior (`#scrub-existing-button`, `#new-redaction-rule`,
     `#redaction-rules-table`, `[data-redaction-rule-id]`,
     `[data-redaction-pattern]`, Up/Down/Edit/Delete, empty row, pagination).
   - Deleting the last rule and local scrub behave as `010`.
4. Sidebar remains 6 items; labels are `Overview`, `Transactions`, `Import`,
   `Tags`, `Rules`, `Redaction`.

### Flow — session metadata capture & listing

1. On `POST /api/session/setup` and `POST /api/session/login`:
   - request may include optional `userAgent` string (client sends
     `(navigator.userAgent || '').slice(0, 512)`); if provided it must be a
     string ≤ 512 chars (`422 INVALID_USER_AGENT` otherwise);
   - effective agent = trimmed `body.userAgent` if non-empty, else trimmed
     `User-Agent` request header if non-empty, else `Unknown browser`;
     truncated to 512 chars;
   - `createSession(db, userId, userAgent)` stores it in
     `sessions.user_agent` and sets `sessions.last_seen_at = created_at`.
2. Every authenticated request looks up the session; `findSession` returns
   `id`, `userAgent`, `lastSeenAt`, `createdAt`, `expiresAt`. A lazy touch
   updates `last_seen_at = now` at most once per 60 s
   (`SESSION_TOUCH_INTERVAL_MS = 60000`) when the stored value is older,
   ignoring write errors? (write errors should surface as 500 via normal path;
   keep simple synchronous update).
3. `GET /api/sessions` uses the same account (`user.id`) and current session
   id; returns sessions ordered current first, then `last_seen_at DESC,
   id DESC`. Never returns `token_hash` or cookie values.
4. `DELETE /api/sessions/:id` deletes the matching session for the account.
   If it is the current session, also sets `Set-Cookie` clearing the cookie
   (Max-Age=0); server-side token is already gone so later calls are 401.

## Domain model

### Migration `4 — account-sessions`

Append to `src/server/db/migrations.js` (do not edit applied migrations `1`–`3`):

- `sessions` gains:
  | Field | Type | Required | Notes |
  | ----- | ---- | -------- | ----- |
  | `user_agent` | text | yes (default `'Unknown browser'`) | trimmed, ≤ 512 chars; raw browser UA |
  | `last_seen_at` | text | yes after backfill | ISO-8601 UTC; backfilled to `created_at` for existing rows |
- `up(db)` idempotently checks `columnsOf(db, 'sessions')` and only adds
  missing columns (SQLite `ALTER TABLE sessions ADD COLUMN ...`), then
  `UPDATE sessions SET last_seen_at = created_at WHERE last_seen_at IS NULL`;
  existing rows get `user_agent = 'Unknown browser'`.
- `schema_migrations` now records versions `1..4`; fresh DBs run all four.
  Update migration tests (`latest version 4`, fresh DB, upgrade from 010 DB
  preserves sessions/backfills fields, re-open idempotent).

### Constants

| Constant | Value |
| -------- | ----- |
| `DEFAULT_USER_AGENT` | `'Unknown browser'` |
| `MAX_USER_AGENT_LENGTH` | `512` |
| `SESSION_TOUCH_INTERVAL_MS` | `60000` |

No new encrypted record kinds/fields; the encrypted store is unchanged.
Local storage remains only `buujai.trustedDevice.v1` (unchanged shape).

## API contract

Base path `/api`; `004` session gate and CSRF origin check apply; success
`{ "data": ... }`, error `{ "error": { "code", "message" } }`; responses keep
`Cache-Control: no-store`. `api.*` is a thin wrapper with only `session`,
`sessions`, `vault`, `records`, `migration`.

### `GET /api/sessions`

- **Frontend call:** `api.sessions.list()`
- **Auth:** required session cookie.
- **Behaviour:** deletes expired session rows lazily (as `004`), returns all
  active sessions of the account, current first then `last_seen_at DESC,
  id DESC`.
- **Response `200`:**
  ```json
  { "data": {
      "items": [
        { "id": 3, "current": true,
          "userAgent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0",
          "createdAt": "2026-12-20T08:00:00.000Z",
          "lastSeenAt": "2026-12-20T08:10:00.000Z",
          "expiresAt": "2027-01-19T08:00:00.000Z" },
        { "id": 2, "current": false,
          "userAgent": "Mozilla/5.0 (Macintosh; …) Safari/605.1.15",
          "createdAt": "2026-12-18T12:00:00.000Z",
          "lastSeenAt": "2026-12-19T22:00:00.000Z",
          "expiresAt": "2027-01-17T12:00:00.000Z" }
      ],
      "total": 2
  } }
  ```
  No `token_hash`, cookie token, or password hash is ever returned.
- **Errors:** `401 UNAUTHENTICATED`, `500`.

### `DELETE /api/sessions/:id`

- **Frontend call:** `api.sessions.delete({ id })`
- **Request:** no body required; `:id` positive integer (`422 INVALID_SESSION_ID`
  otherwise).
- **Behaviour:** delete that session row if it belongs to the account. If it
  is the current session, respond with `Set-Cookie` clearing
  `buujai_session` (`Max-Age=0`; `Secure` when HTTPS). Other sessions are
  unaffected; the current session can only revoke its own/account rows.
- **Response `200`:** `{ "data": { "id": 2, "current": false } }`
  (`current: true` when the caller revoked its own session).
- **Errors:** `401 UNAUTHENTICATED`, `404 SESSION_NOT_FOUND` (unknown id or
  already expired/deleted), `422 INVALID_SESSION_ID`.

### Session endpoints changed (`004`)

- `POST /api/session/setup` and `POST /api/session/login`:
  - accept optional `userAgent` (string ≤ 512; otherwise `422
    INVALID_USER_AGENT`); store effective UA on the new session row (see flow);
  - response shapes/cookies/other errors unchanged.
- `GET /api/session`: unchanged shape/flags from `004.2`/`010` (no session
  list here).
- `POST /api/session/logout` and `POST /api/session/verify`: unchanged.

### Frontend `api` additions

```js
api.session.setup({ email, password, userAgent }) // userAgent sent
api.session.login({ email, password, userAgent }) // userAgent sent
api.sessions.list()
api.sessions.delete({ id })
```

`api.session.setup/login` client wrapper always sends
`userAgent: (navigator.userAgent || '').slice(0, 512)` (or empty string).

## UI spec

### Templates & modules

| File | Change |
| ---- | ------ |
| `templates/partials/auth-hero.hbs` | Move zero-knowledge note into hero as `#auth-hero-zk` (icon `#icon-privacy` + previous right-side text); render only when `showZk` is truthy. |
| `templates/login.hbs` | Remove `#login-zk-note`; pass `showZk: true` to hero; label `#login-remember-device` → `Remember this device`. |
| `templates/setup.hbs` | Remove `#setup-zk-note`; pass `showZk: false` to hero (no zero-knowledge block). |
| `templates/recovery-kit-modal.hbs` | `#recovery-kit-confirm` disabled initially; add `#recovery-kit-download-status`; label `#recovery-kit-remember` → `Remember this device`; copy mentions required download. |
| `templates/partials/app-topbar.hbs` | Add `#nav-settings-link` `Settings` item above `#logout-button`. |
| `templates/settings.hbs` (new) | `#settings-view.app-content` → `#settings-alert`, `#sessions-card` (table `#sessions-table`, `#device-status`), `#recovery-kit-card` (`#download-recovery-kit-button`), `#settings-modals`. |
| `templates/forget-device-modal.hbs` (new) | `#forget-device-modal`, `#forget-device-cancel`, `#forget-device-confirm`, warning copy. |
| `templates/session-revoke-modal.hbs` (new) | `#session-revoke-modal`, `#session-revoke-target`, `#session-revoke-error`, `#session-revoke-cancel`, `#session-revoke-confirm`. |
| `templates/privacy.hbs` | Remove `#privacy-info-admonition` and `#device-card`; root stays `#privacy-view.app-content` → `#privacy-alert`, `#redaction-rules-card`, `#privacy-modals`. |
| `js/views/auth.js` | Render auth-hero with `showZk` (login true/setup false); send `userAgent` on setup/login; require download before enabling Continue; update remember labels/copy. |
| `js/views/settings.js` (new) | Load sessions + session email + trusted-device status; render table/status/cards; wire sign out, revoke modal, forget warning modal, recovery kit download; refresh list after actions; unmount cleanup. |
| `js/views/privacy.js` | Remove device/recovery/vault controls and `#privacy-info-admonition` usage; keep rules CRUD/scrub; no recovery-kit module dependency. |
| `js/components/vault.js` | Expose `forgetDevice()` (already exists via trusted-device helpers) and ensure recovery kit `getSecretKey()` works for Settings download; no lock/unlock UI changes. |
| `js/components/recovery-kit.js` | Add optional completion callback or keep synchronous return; download always builds text locally from passed in-memory `secretKey`; no server/storage access. |
| `js/router.js` | Add `#/settings` route (`views/settings.js`) + topbar title `Settings` + navMeta; replace `#/privacy` route with `#/redaction` (same view), add redirect `#/privacy` → `#/redaction`; nav item `{ key:'redaction', label:'Redaction', href:'#/redaction', icon:'privacy' }`; keep 6 sidebar items. |
| `js/api.js` | Add `sessions.list/delete`; include `userAgent` in setup/login payloads. |
| `templates/partials/app-nav.hbs` / `views/auth.js` / `router.js` | Ensure account menu event wiring for `#nav-settings-link` (delegate or topbar click handler), closes dropdown and navigates `#/settings`. |
| `src/client/css/app.css` | Replace `.auth-zk-note` card styles with `.auth-hero-zk` layout (icon + text, existing hero palette/tokens, no new tokens); add small `.app-session-badge` (reuse existing badge/tokens) and UA wrapping style if needed; remove device-card-specific styles if any. |

### Events

| Event | Handler |
| ----- | ------- |
| `click` `#nav-settings-link` | navigate `#/settings`; close account dropdown |
| `click` `[data-session-id] [data-action="signout"]` (non-current) | open `#session-revoke-modal`; confirm `api.sessions.delete({id})`; remove row + toast `Session signed out`; missing 404 treated as gone |
| `click` `[data-session-id][data-current="true"] [data-action="signout"]` | same as `#logout-button`: logout, lock/store clear/session clear, `#/login` |
| `click` `#forget-device-button` | open `#forget-device-modal` (not direct removal) |
| `click` `#forget-device-confirm` | `vault.forgetDevice()`; remove trusted-device storage; close modal; update `#device-status` and disable button; toast `This device was forgotten` |
| `click` `#forget-device-cancel` | close modal, no change |
| `click` `#download-recovery-kit-button` (Settings) | local `recoveryKit.download` from in-memory Secret Key; toast `Recovery kit downloaded` |
| `click` `#recovery-kit-download` | local download; mark downloaded; update `#recovery-kit-download-status`; enable `#recovery-kit-confirm` |
| `click` `#recovery-kit-confirm` | ignored while not downloaded/disabled; otherwise commit create/migration as `010` |
| `hashchange` `#/privacy*` | replace hash with `#/redaction*` |

### Bootstrap & style

- Reuse `.app-card`, `.app-card-head`, `.app-toolbar`, tables (`.table
  table-hover align-middle`), `.btn-group.btn-group-sm`, secondary/danger
  outline buttons, centered modals, `spinner-border-sm` for busy settings load,
  toasts via `util/toast.js`.
- Session actions stay in the same row (`btn-group` aligned right) so the
  action is visually tied to the browser/user-agent row.
- Forgetting a device uses a `btn btn-danger` confirmation inside the modal,
  not on the row (row button stays secondary outline).
- Auth hero zero-knowledge block uses the shield icon from `icons.js`
  (`#icon-privacy`) and the hero's existing light-on-orange palette; no new
  colour tokens. The right auth card has no banner, so the form keeps full
  width.
- No admonition cards on Privacy; `#privacy-info-admonition` CSS/usage removed
  from templates/style guide. Existing global corrupt/unsupported cards
  unchanged.

## Edge cases

- **User agent missing/empty** → stored `'Unknown browser'`; long UA truncated
  to 512 chars; HTML escaped in the table (never injected raw).
- **Sessions with same UA** → separate rows by `data-session-id`; only current
  row has `data-current="true"` and `#current-session-badge`.
- **Current session revoked from another browser** (e.g. settings in tab A
  signs out tab B) → tab B's next request gets `401 UNAUTHENTICATED`, existing
  auth guard clears memory/redirects login; tab A list no longer shows row.
- **Revoke current session from Settings** → row sign out triggers logout; if
  someone revokes own id via API, cookie cleared, subsequent calls 401.
- **Revoke unknown/expired id** → `404 SESSION_NOT_FOUND`; UI removes the row
  and toasts success (already gone).
- **Session list empty/failed** → load error in `#settings-alert` with retry;
  other app views unaffected.
- **Forget this device when not remembered** → button disabled; no modal
  possible via UI; API/localStorage unaffected.
- **Forget device storage failure** (localStorage blocked) → show error toast,
  keep status/row; still treated as not remembered.
- **Recovery kit download blocked/not triggered** → Continue remains disabled
  until a download click is registered; user can click again. Download happens
  entirely client-side; no request is made and no failure due to server/network.
- **Recovery kit on Settings when Secret Key unavailable** (should not happen
  while unlocked) → error toast; button does not send a request.
- **Remember this device** wording consistent in login checkbox, recovery-kit
  checkbox, modal copy, spec/tests; old phrase `Keep me unlocked on this device`
  appears nowhere in UI copy.
- **Account creation with setup hero** → no zero-knowledge block; login hero
  keeps it. Compact widths hide hero (as `006`) — no in-card fallback banner
  (intentional per feedback).
- **`#/privacy` bookmarks** → redirect to `#/redaction` preserving query;
  `#/redaction` active nav/topbar `Redaction`.
- **Migration/010 flows** → unchanged except recovery-kit modal requires
  download before Continue; tests updated.
- **Auth/session security** → session list never leaks token hashes/cookies;
  revoke endpoint only touches sessions of the single account; CSRF origin
  check applies to `DELETE /api/sessions/:id`; UA stored/displayed as
  untrusted text.

## Acceptance criteria

Tag tiers `[unit]`, `[api]`, `[browser]`, `[browser-manual]`. New/updated
suites: `tests/sessions.route.test.js`, `tests/migrations.test.js`,
`tests/session.route.test.js`, `tests/browser/settings.ui.test.js`,
`tests/browser/vault.ui.test.js`, `tests/browser/migration.ui.test.js`,
`tests/browser/privacy.ui.test.js`, `tests/browser/ui-refresh.ui.test.js`,
`tests/browser/network.ui.test.js`, `tests/browser/auth.ui.test.js`.

### Migration & session service `[unit]`/`[api]` — `tests/migrations.test.js`, `tests/sessions.route.test.js`

- [ ] `[api]` Given a fresh database, then `schema_migrations` contains
      versions `1,2,3,4`; `sessions` has `user_agent` (default `Unknown
      browser`) and `last_seen_at`; reopening is idempotent.
- [ ] `[api]` Given a database after migration `3` with existing session rows,
      then migration `4` adds the columns, backfills `last_seen_at =
      created_at` and `user_agent = 'Unknown browser'`, and preserves every
      session row/token.
- [ ] `[api]` Given `POST /api/session/setup` or `/api/session/login` with
      `userAgent: "Mozilla/5.0 Test"`, then the created session row stores that
      user agent and a `last_seen_at` equal to `created_at`; with missing/empty
      `userAgent` it falls back to the request `User-Agent` header or
      `Unknown browser`; non-string or >512 chars returns
      `422 INVALID_USER_AGENT` without creating a session.
- [ ] `[api]` Given an authenticated request after >60 s since
      `last_seen_at`, then `last_seen_at` advances on that session; within 60 s
      it is not rewritten.
- [ ] `[api]` Given sessions for the account (including expired) and two
      different cookies, then `GET /api/sessions` lazily deletes expired rows,
      returns only active sessions, orders current first then `last_seen_at
      DESC, id DESC`, marks exactly one `current: true` matching the request
      cookie, and never returns `token_hash`/cookie/password fields.
- [ ] `[api]` Given `DELETE /api/sessions/:id` for another session, then `200
      { id, current: false }`, that session's token returns `401` on later
      requests, the current session still works, and no cookie-clearing header
      is sent; for the current session it returns `current: true` with
      `Set-Cookie` clearing `buujai_session` (`Max-Age=0`) and later calls
      with that cookie are `401`.
- [ ] `[api]` Given unknown/already-deleted id, `DELETE /api/sessions/:id`
      returns `404 SESSION_NOT_FOUND`; non-integer/<=0 id returns
      `422 INVALID_SESSION_ID`; no/invalid session cookie returns `401
      UNAUTHENTICATED` for `GET /api/sessions` and `DELETE /api/sessions/:id`;
      Origin mismatch on DELETE returns `403 FORBIDDEN_ORIGIN`.

### Auth pages & promotion `[browser]` — `tests/browser/auth.ui.test.js` / `vault.ui.test.js`

- [ ] `[browser]` Given `#/login`, then `#login-zk-note` and `.auth-zk-note`
      are NOT in the DOM; `#auth-hero-zk` exists inside `.auth-hero` with the
      shield `svg use[href="#icon-privacy"]` and text containing
      `Zero-knowledge encryption.`, `encrypted in your browser`, `your password
      and Secret Key`; `#login-form` remains full-width in `.auth-card` with
      no security banner above it.
- [ ] `[browser]` Given `#/setup`, then no zero-knowledge block is rendered:
      `#setup-zk-note`, `#login-zk-note`, `.auth-zk-note` and `#auth-hero-zk`
      are absent; the form fields/submit work as before.
- [ ] `[browser]` Given `#/login` or `#/setup`, then the remember checkbox
      label (when shown) reads `Remember this device`; the old text `Keep me
      unlocked on this device` does not appear in the login/setup DOM.
- [ ] `[browser]` Given setup succeeds, then `#recovery-kit-modal` opens with
      `#recovery-kit-confirm` disabled and
      `#recovery-kit-download-status` showing the download prompt; clicking
      `#recovery-kit-confirm` while disabled sends no vault/record write and
      leaves the modal open; clicking `#recovery-kit-download` makes no
      network request, updates the status to `Recovery kit downloaded.`, and
      enables `#recovery-kit-confirm`; `#recovery-kit-remember` label is
      `Remember this device` and is checked by default; Continue then writes
      the vault/records as in `010`.
- [ ] `[browser]` Given pending migration login, then the recovery kit modal
      also requires the download click before Continue can commit the
      migration (no writes before download + Continue).
- [ ] `[browser]` Given `#/login`, then `POST /api/session/login` request body
      includes `userAgent` equal to `navigator.userAgent`; setup sends it too;
      new session appears in Settings list with that UA.

### Settings, sessions & device controls `[browser]` — `tests/browser/settings.ui.test.js`

- [ ] `[browser]` Given an authenticated app, then the account dropdown
      (`#nav-user-menu` menu) contains `#nav-settings-link` `Settings` above
      `#logout-button`; clicking it navigates to `#/settings`, sets
      `#app-topbar-title` to `Settings`, and does not change the 6 sidebar
      links.
- [ ] `[browser]` Given the account has two active sessions with distinct user
      agents (current = the test session), when `#/settings` loads, then
      `#sessions-card` renders `#sessions-table` with two
      `tr[data-session-id]` rows; the current row has `data-current="true"`,
      contains `#current-session-badge` `This browser`, and its
      `[data-session-user-agent]` shows the current UA; the other row has
      `data-current="false"`, no badge, and shows the other UA; every row
      shows formatted signed-in/last-active values; no `token_hash` appears.
- [ ] `[browser]` Given the current browser has a trusted-device record, then
      the current row's `#forget-device-button` is enabled and `#device-status`
      says the browser is remembered/unlocks automatically; when not
      remembered it is disabled and `#device-status` says the recovery kit is
      needed.
- [ ] `[browser]` Given a non-current row, when I click its `Sign out`, then
      `#session-revoke-modal` opens showing that row's user agent; Cancel
      closes with no request; Confirm calls `DELETE /api/sessions/<id>`,
      removes the row, closes the modal and toasts `Session signed out`; the
      revoked session's subsequent API call gets `401` in the harness test.
- [ ] `[browser]` Given the current row, when I click its `Sign out`, then the
      app calls `POST /api/session/logout`, clears decrypted memory/store,
      navigates to `#/login`, and no data remains in the DOM.
- [ ] `[browser]` Given `#forget-device-button` is enabled, when clicked, then
      `#forget-device-modal` opens BEFORE any storage change and contains the
      warning copy mentioning Secret Key/encrypted data key/recovery kit;
      Cancel closes with `buujai.trustedDevice.v1` still present and no toast;
      Confirm removes `buujai.trustedDevice.v1`, closes the modal, disables
      `#forget-device-button`, updates `#device-status` to the not-remembered
      text, and toasts `This device was forgotten`; the current session still
      works until logout/reload.
- [ ] `[browser]` Given `#recovery-kit-card`, then `#download-recovery-kit-button`
      exists and clicking it triggers a local recovery-kit download with no
      network request (spy on download helper / no API call) and toasts
      `Recovery kit downloaded`; the downloaded text contains the in-memory
      Secret Key and email.
- [ ] `[browser]` Given `#/settings` load failure from `GET /api/sessions`,
      then `#settings-alert` shows the error and other app routes remain
      usable.

### Privacy → Redaction `[browser]` — `privacy.ui.test.js` / `ui-refresh.ui.test.js` / `pagination.ui.test.js`

- [ ] `[browser]` Given the authenticated shell, then the sidebar has 6 links
      and `data-nav="redaction"` with label `Redaction`, href `#/redaction`,
      and `svg use[href="#icon-privacy"]`; there is no `Privacy` nav label.
- [ ] `[browser]` Given `#/redaction`, then `#app-topbar-title` is `Redaction`
      and active nav is `redaction`; `#privacy-view.app-content` has
      `#privacy-alert` first, then `#redaction-rules-card`, then
      `#privacy-modals`; `#privacy-info-admonition` and `#device-card` are NOT
      in the DOM; rules card ids/behavior (CRUD, reorder, pagination,
      plaintext patterns, scrub preview/confirm, deleting last rule) behave
      per `010`.
- [ ] `[browser]` Given `#/privacy` (or `#/privacy?x=1`), then the hash is
      replaced with `#/redaction` (or `#/redaction?x=1`) and the Redaction view
      renders; no leftover device/recovery controls are on the page.
- [ ] `[browser]` Given any auth/settings/privacy network activity, then
      requests stay under `/api/session*`, `/api/sessions*`, `/api/vault`,
      `/api/records*`, `/api/migration/*`; request bodies never contain
      plaintext titles/tags/patterns/filenames/CSV/Secret Key; `userAgent`
      only travels on setup/login.

### `[browser-manual]`

- [ ] `[browser-manual]` Visual check: login left-hero zero-knowledge block
      with shield icon and wrapped text looks balanced on desktop/hero widths;
      setup page has no security block; settings session table and action
      buttons align per row; forget-device warning modal reads clearly; auth
      form no longer squeezed by a banner.
- [ ] `[browser-manual]` Real-browser check: two browsers logged in show both
      sessions with their user agents and `This browser` on the right row;
      signing out the other browser kicks it on its next request; forgetting
      this device forces recovery-kit Secret Key entry after reload; recovery
      kit file downloads from Settings and from the mandatory modal.

## Task breakdown

1. **Backend — migration 4 & session metadata.**
   - Append `4 — account-sessions` in `src/server/db/migrations.js` (idempotent
     columns/backfill); update `tests/migrations.test.js`.
   - `services/auth.js`: `createSession(db, userId, userAgent)`, UA
     normalize/fallback/truncate, `last_seen_at` + lazy touch helper,
     `listActiveSessions(db, userId, currentSessionId)`,
     `deleteSessionById(db, userId, id)`; `findSession` returns new fields and
     touches last_seen lazily.
   - `routes/session.js`: accept/validate optional `userAgent` in setup/login;
     pass current request header fallback; keep response shapes.
2. **Backend — sessions routes.**
   - Add `src/server/routes/sessions.js` (`GET /api/sessions`,
     `DELETE /api/sessions/:id`) with cookie clearing on current revoke;
     register in `src/server/index.js`; `DELETE` passes Origin check via
     existing middleware; errors `INVALID_SESSION_ID`/`SESSION_NOT_FOUND`/
     `UNAUTHENTICATED`.
3. **Client — api & vault helpers.**
   - `api.js`: `sessions.list/delete`; add `userAgent` to setup/login payloads
     (`navigator.userAgent` capped).
   - Ensure `vault.forgetDevice()`/`hasTrustedDevice()`/`getSecretKey()` work
     for Settings/modal; `components/recovery-kit.js` stays local-only (no
     server/storage access), optionally accept callback/return status.
4. **Client — auth pages & recovery kit modal.**
   - `partials/auth-hero.hbs` (`showZk`, `#auth-hero-zk` icon+text),
     `login.hbs` (remove `#login-zk-note`, `Remember this device`),
     `setup.hbs` (remove `#setup-zk-note`, hero without ZK),
     `views/auth.js` pass `showZk`; `recovery-kit-modal.hbs` mandatory download
     (`#recovery-kit-confirm` disabled, `#recovery-kit-download-status`,
     `Remember this device`), download-before-Continue logic and copy;
     `app.css` `.auth-hero-zk` styles replacing `.auth-zk-note`.
5. **Client — Settings view & modals.**
   - Add `templates/settings.hbs`, `views/settings.js`,
     `templates/forget-device-modal.hbs`, `templates/session-revoke-modal.hbs`;
     `partials/app-topbar.hbs` `#nav-settings-link`; wire events and topbar
     navigation; move recovery kit download & forget-device with warning into
     Settings; add `sessions` API integration and host `settings.ui.test.js`.
6. **Client — Privacy → Redaction.**
   - Remove `#privacy-info-admonition`/`#device-card` and device/recovery
     logic from `templates/privacy.hbs`/`views/privacy.js`; update
     `router.js` nav item/hash/title/redirect (`#/redaction`, `#/privacy` →
     `#/redaction`); keep `#privacy-view`/rules ids/behavior; update
     `ui-refresh.ui.test.js`, `pagination.ui.test.js`, `privacy.ui.test.js`.
7. **Tests & docs.**
   - Add `tests/sessions.route.test.js`, `tests/browser/settings.ui.test.js`;
     update `session.route.test.js`, `migrations.test.js`,
     `browser/vault.ui.test.js`, `migration.ui.test.js`, `auth.ui.test.js`,
     `network.ui.test.js`, `ui-refresh.ui.test.js`, `privacy.ui.test.js`.
   - `bun test` and `bun run test:browser` green. (Architect updates
     `AGENTS.md`, `style-guide.md`, `010`/`004`/`006` revision notes.)

## Open questions

No blocking questions. Decision taken per feedback: page renamed **Redaction**
(not "Sanitization", which names only the scrub action); if the user prefers
"Sanitize"/"Sanitization" later it is a label-only change. "Remove for account
creation" is applied to the whole `#/setup` page (no zero-knowledge block in
its hero or card); `#/login` keeps the left-hero block.
