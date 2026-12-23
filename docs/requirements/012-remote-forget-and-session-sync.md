# 012 — Remote device forget, session sync & hero icon sizing

> Status: implemented
> Owner: javascript-architect
> Depends on: `004-auth.md`, `011-account-sessions-and-auth-refinements.md`,
> `010-zero-knowledge-encryption.md`
> Revises: `011` (other-session **Forget device** action, session refresh/
> remote-forget handling, warning modal, auth hero icon size),
> `004` (session tombstones + `SESSION_FORGOTTEN` signal),
> `AGENTS.md`, `docs/style-guide.md`.
> Revised by: `018-ux-refinements.md` — Settings rows render `Sign out`
> (secondary) then `Forget device` (danger outline) on every row, with the
> current row also labelled `Forget device` (still local-only, `#forget-device-button`);
> login hero copy/layout updated.
> Revised by: `022-trusted-device-key-storage.md` — the "trusted-device record"
> is now the v2 device store (`localStorage['buujai.trustedDevice.v2']` marker +
> non-extractable DEK `CryptoKey` in IndexedDB); remote forget / forgotten
> sessions clear both; wording says "stored device key". Read `022` as
> authoritative where it differs.

## Summary & motivation

Two follow-ups from `011`:

1. **Auth hero icon is too large.** In `#auth-hero-zk` the shield icon fills
   most of the hero panel height. It should be a compact inline icon sized
   relative to the text (≈32 px desktop / 28 px compact) so the copy reads as
   the primary element.
2. **"Forget this device" is currently local-only.** On Settings, the current
   browser row can be forgotten (removes `localStorage['buujai.trustedDevice.v1']`),
   and other browser rows can only be signed out (server session revoked; that
   browser keeps its trusted-device Secret Key/wrapped DEK and can still log in
   with password only). Users expect to be able to **forget another browser
   too** — like kicking a device.

**What is technically possible:** the server cannot erase another computer's
`localStorage` while that browser is closed/offline. What it *can* do is keep
a tombstone for a forgotten session and signal that browser the next time it
contacts the server (`GET /api/session` or any authenticated API request):
the browser then clears its local trusted-device record, memory keys and
decrypted store, and sends the user to `#/login` where the Secret Key/recovery
kit is required. If that browser never connects again, its local files remain
on that disk (documented limitation; the server session is still revoked, so
it cannot fetch new ciphertext). A periodic/focus session check makes an
open browser notice the revocation/forget promptly instead of only on its next
action.

## Goals

- `.auth-hero-zk .app-icon` is **2rem × 2rem** (32 px) on desktop and
  **1.75rem × 1.75rem** (28 px) at compact widths, top-aligned with the copy;
  the hero card keeps its existing padding/background/palette.
- Add **Forget device** for non-current sessions in Settings, aligned in the
  same row as the browser/user agent, with a warning confirmation modal.
- Server session revocation/forget semantics:
  - migration `5 — session-forget` adds `sessions.revoked_at TEXT` and
    `sessions.revoked_forget INTEGER NOT NULL DEFAULT 0`;
  - `POST /api/sessions/:id/forget`: revokes that session and marks it
    forgotten (soft delete/tombstone kept until `expires_at`), returns
    `{ id, current }` (clears cookie if current);
  - `GET /api/session` gains `forgotten: boolean` (true when the request cookie
    matches a forgotten tombstone; `authenticated: false`);
  - authenticated gate returns `401 SESSION_FORGOTTEN` for a forgotten
    tombstone cookie (details-free error), `401 UNAUTHENTICATED` for normal
    revoked/expired/unknown cookies;
  - `GET /api/sessions` excludes revoked/expired rows; `last_seen_at`/UA
    behavior from `011` unchanged.
- Client:
  - `api.onUnauthenticated` also fires for `SESSION_FORGOTTEN` and passes the
    error code; router handles forgotten by removing the trusted-device record
    + clearing memory/store + redirecting to `#/login` with notice
    `This device was forgotten by another session. Sign in with your recovery
    kit.` (normal unauthenticated keeps the trusted device and existing notice).
  - boot `GET /api/session` with `forgotten: true` performs the same local
    forget/notice flow; login shows the Secret Key field (no trusted device).
  - while authenticated, the app checks `GET /api/session` on window `focus`,
    `visibilitychange` (when visible) and every 60 s (`SESSION_CHECK_INTERVAL_MS
    = 60000`): if the session disappeared, clear memory/store and redirect to
    `#/login` (forgotten notice vs `Your session ended. Please sign in again.`).
  - Settings other-session rows get `Sign out` + `Forget device`; remote forget
    opens `#session-forget-modal` warning, calls `api.sessions.forget({id})`,
    removes row and toasts `Device forgotten`.
- Tests (API/browser) and docs updates (revision notes) with green suites.

## Non-goals

- **Remote erasure of an offline browser's local storage.** Impossible from the
  server; the forgotten browser clears its trusted-device record when it next
  contacts the server. Document this in modal copy.
- **Rotating the DEK / re-encrypting all records on device forget.** Existing
  ciphertext/session revocation is the boundary; a browser that already
  decrypted data in memory or copied the Secret Key offline is outside remote
  control. Account password + Secret Key remain the data-access root.
- **Per-session token blacklists with streaming push/WebSocket.** Polling on
  focus/visibility + 60 s interval and request-time enforcement is enough for a
  single-account local app.
- **Remembering multiple trusted devices server-side.** The server only knows
  sessions; `trustedDevice` storage remains local.
- **New CSS framework/tokens.** Hero icon uses existing spacing/colour rules.

## Domain model

### Migration `5 — session-forget`

Append to `src/server/db/migrations.js` (never edit earlier migrations):

- `sessions` gains:
  | Field | Type | Required | Notes |
  | ----- | ---- | -------- | ----- |
  | `revoked_at` | text | no (null while active) | ISO-8601 UTC; set when revoked by remote forget |
  | `revoked_forget` | integer (0/1) | yes (default 0) | `1` = the browser must forget its trusted device on next contact |
- Idempotent `ALTER TABLE` checks via `columnsOf(db, 'sessions')`.
- `DELETE /api/sessions/:id` (plain sign out) stays a hard delete (no tombstone
  → next contact is ordinary `UNAUTHENTICATED`/`authenticated:false`).
- `POST /api/sessions/:id/forget` sets `revoked_at = now`,
  `revoked_forget = 1` and keeps `token_hash`/`expires_at`; tombstone is
  removed by normal expired-session GC (`expires_at <= now`) or if the row is
  later hard-deleted.
- `schema_migrations` versions `1..5`; fresh DBs run all five.

### Service rules (`services/auth.js`)

- `SESSION_CHECK_INTERVAL_MS = 60000` (client constant, documented here).
- `MAX_USER_AGENT_LENGTH`/`DEFAULT_USER_AGENT`/touch behavior unchanged.
- `findSessionRecord(db, token)` (or extended `findSession`):
  - missing row → `null`;
  - `expires_at <= now` → delete row, return `null`;
  - `revoked_at != null` → return `{ id, revoked: true, forgotten: revoked_forget === 1 }`
    (no user data needed; do not touch `last_seen_at`);
  - otherwise active session as `011` (touch `last_seen_at` lazily).
- `listActiveSessions`: only `revoked_at IS NULL AND expires_at > now`; same
  ordering current first then `last_seen_at DESC, id DESC`.
- `revokeSessionForget(db, userId, id)`: row must exist, belong to account,
  `revoked_at IS NULL`, `expires_at > now` (else `404 SESSION_NOT_FOUND`); sets
  `revoked_at`, `revoked_forget = 1`; returns `{ id, current }`.

## API contract

Base `/api`, session gate + CSRF origin check + `Cache-Control: no-store` as
`004`/`011`. `api.*` adds `api.sessions.forget({ id })` which maps to
`POST /api/sessions/:id/forget`.

### `POST /api/sessions/:id/forget`

- **Frontend call:** `api.sessions.forget({ id })`
- **Request:** no body required; `:id` positive integer (`422
  INVALID_SESSION_ID` otherwise).
- **Behaviour:** requires auth; marks that account session revoked + forgotten;
  if it is the current session also clears the cookie (`Set-Cookie` Max-Age=0).
  Other sessions cannot be affected. The tombstone stays until expiry.
- **Response `200`:** `{ "data": { "id": 2, "current": false } }`.
- **Errors:** `401 UNAUTHENTICATED`, `403 FORBIDDEN_ORIGIN`, `404
  SESSION_NOT_FOUND`, `422 INVALID_SESSION_ID`.

### Gate + `GET /api/session` changes (`004`)

- **Gate** (every authenticated `/api/*` endpoint):
  - active session → continue;
  - forgotten tombstone cookie → `401` `{ "error": { "code":
    "SESSION_FORGOTTEN", "message": "This device was forgotten" } }`;
  - anything else (missing/expired/revoked/unknown) → existing `401
    UNAUTHENTICATED` before route resolution.
- **`GET /api/session`** response always includes `forgotten: boolean`
  (`false` for normal/unauthenticated/missing cookie; `true` when the request
  cookie matches a forgotten tombstone, with `authenticated: false,
  user: null, expiresAt: null`, plus existing `setupRequired`/`vaultExists`/
  `migrationRequired` flags). Existing `authenticated: true` response has
  `forgotten: false`.
- `DELETE /api/sessions/:id`: unchanged hard-delete semantics from `011`
  (still clears cookie when current). `GET /api/sessions`: unchanged shape,
  excludes revoked tombstones.
- Client `api.request`: invoke `unauthenticatedHandler(error.code)` for codes
  `UNAUTHENTICATED` **and** `SESSION_FORGOTTEN`; handler receives the code
  string (or `{ code }`; spec: `onUnauthenticated(fn)` calls `fn(code)`).

## Client behavior

### Session state & watcher (`util/session.js`, `router.js`, `main.js`)

- `session.getState()` gains `forgotten: boolean` set by `refresh()` from
  `GET /api/session`. `session.clear()` resets `forgotten` to false? Keep
  `forgotten` until handled; spec: `refresh()` updates it, router consumes and
  calls `session.clear()` after setting notice.
- Router `handleUnauthenticated(code)`:
  - `code === 'SESSION_FORGOTTEN'`: `vault.forgetDevice()` (ignore storage
    failure), `vault.lock()`, `store.clear()`, `session.clear()`,
    `session.setNotice('This device was forgotten by another session. Sign in
    with your recovery kit.')`, redirect `#/login?next=<current>` (or re-render
    login if already there). Login view then shows `#login-secret-key-group`
    because the trusted-device record is gone and `vaultExists` is true.
  - otherwise existing behavior (`vault.lock()`, `session.clear()`, notice
    `Your session expired. Please sign in again.`, redirect login) — trusted
    device record stays.
- **Refresh/sync watcher** while authenticated:
  - When the app becomes authenticated, register:
    - `window.addEventListener('focus', checkSession)`
    - `document.addEventListener('visibilitychange', ...)` call when
      `document.visibilityState === 'visible'`
    - `setInterval(checkSession, 60000)` (`SESSION_CHECK_INTERVAL_MS`).
  - `checkSession()` coalesces concurrent calls and calls
    `session.refresh()`; handle result:
    - `forgotten === true` → same as `SESSION_FORGOTTEN` handling above
      (remove trusted device, lock/clear, notice, redirect login);
    - `authenticated === false` while previously authenticated → normal
      session-ended handling (keep trusted device, notice `Your session ended.
      Please sign in again.` or existing expired notice, redirect login);
    - authenticated → no DOM change (silent).
  - Do not run checks while on `#/login`/`#/setup` or when unauthenticated; stop
    interval/listeners on logout/session clear to avoid work after logout
    (start again after login). `handleLogout` path also clears watcher.
  - Boot `session.refresh()` in `router.start`: if result `forgotten === true`,
    apply forgotten handling before first render (remove trusted device, notice,
    login route); otherwise unchanged.

### Settings UI

- Non-current session row actions (same `.btn-group.btn-group-sm` aligned in
  the row, after browser/timestamps):
  - `Sign out`: `<button type="button" class="btn btn-sm btn-outline-secondary" data-action="signout">Sign out</button>`
    (opens `#session-revoke-modal` as in `011` — server session revoked only).
  - `Forget device`: `<button type="button" class="btn btn-sm btn-outline-danger" data-action="forget-device-remote">Forget device</button>`
    (opens `#session-forget-modal`; revokes + forgets).
- Current row actions unchanged from `011`: `#forget-device-button`
  (`Forget this device`, local-only warning modal `#forget-device-modal`) then
  `<button class="btn btn-sm btn-outline-danger" data-action="signout">Sign out</button>`
  (logout). `#device-status` unchanged.
- Add helper copy under the sessions card title:
  "Forget device signs that browser out and clears its stored Secret Key the
  next time it connects."
- **Remote forget modal** `templates/session-forget-modal.hbs`:
  - `#session-forget-modal` (`modal-dialog-centered`), title `Forget device?`;
    `#session-forget-target` shows the target row's full user agent;
  - warning copy: "**This browser will be signed out** and its **stored Secret
    Key** will be removed the next time it connects to Buujai. If it is closed
    or offline, the local copy is removed only when it next opens the app.
    Your current browser and account data are not affected."
  - `#session-forget-cancel` (`btn btn-secondary`, Cancel),
    `#session-forget-confirm` (`btn btn-danger`, `Forget device`),
    `#session-forget-error` alert region.
  - Confirm: disable/spinner while busy; `api.sessions.forget({ id })`; success
    removes the row, closes modal, toasts `Device forgotten`; `404
    SESSION_NOT_FOUND` treated as already gone (remove row, close, same
    toast); other errors inline in modal, re-enable.
- Current local forget modal copy remains `011`; optionally note "This affects
  this browser only. Use Forget device on another browser row to revoke it
  remotely." (no behavior change).

### Auth hero icon size

- `src/client/css/app.css`:
  ```css
  .auth-hero-zk .app-icon {
    flex: 0 0 auto;
    width: 2rem;
    height: 2rem;
    margin-top: 0.1rem;
    color: currentColor;
  }
  @media (max-width: 767.98px) {
    .auth-hero-zk .app-icon {
      width: 1.75rem;
      height: 1.75rem;
    }
  }
  ```
- Text remains beside the icon (`display:flex; align-items:flex-start; gap:
  0.65rem`) and dominates the card; no other hero styles change. (In the
  screenshot the icon was unconstrained and grew to ~130 px because no explicit
  width/height was set.)

## Edge cases

- **Forgotten browser is open and active**: its next API call (or focus/
  visibility/60 s check) gets `SESSION_FORGOTTEN` / `forgotten:true`; it clears
  trusted-device storage, memory/store and redirects to login with the
  forgotten notice + Secret Key field. Any in-flight view unloads; no decrypted
  data remains in DOM.
- **Forgotten browser is closed/offline**: server tombstone remains; on next
  boot `GET /api/session` with its cookie returns `forgotten:true`; local
  record is removed then. Cannot erase localStorage remotely while offline
  (copy in modal explains).
- **Tombstone expires** (`expires_at <= now`): GC deletes row; cookie later
  behaves as unknown `UNAUTHENTICATED` (no forgotten signal). Acceptable; the
  cookie itself is expired.
- **Plain `Sign out` on another browser**: no tombstone; that browser's next
  request is `401 UNAUTHENTICATED` / `authenticated:false`; it logs out but
  keeps its trusted-device record (can sign in with password only).
- **Remote forget current row via API**: `POST /api/sessions/:id/forget` with
  current id returns `current:true` and clears cookie; client handling optional
  (UI uses local modal) but must not crash.
- **Could not remove trusted-device storage on forgotten browser** (storage
  blocked): `vault.forgetDevice()` false; still clear memory/store, show notice
  and login; login view may still see a stale trusted record — treat forgotten
  notice as authoritative; best effort. (UI `#forget-device-button` reflects
  actual `hasTrustedDevice()` after removal.)
- **Focus/visibility/interval check races**: coalesce; ignore stale result if
  user logged out/logged in again mid-check; never trigger a redirect loop when
  already on `#/login`.
- **Interval checks on happy-dom tests**: dispatch `focus` or call exported
  `checkSession` helper rather than waiting 60 s; clear timers on unmount/
  logout to avoid Bun test hang.
- **Session list/UI**: revoked tombstones never appear in `GET /api/sessions`;
  after remote forget row disappears immediately on the acting browser.
- **Hero icon**: `svg` must have explicit CSS width/height (also works without
  `width`/`height` attributes); text wraps normally at narrow hero widths.
- **API shapes**: `GET /api/session` adds `forgotten` boolean; existing clients
  ignoring it still work. Error code `SESSION_FORGOTTEN` only for forgotten
  tombstone; all other unauth cases remain `UNAUTHENTICATED`.

## Acceptance criteria

New/updated suites: `tests/migrations.test.js`,
`tests/sessions.route.test.js`, `tests/session.route.test.js`,
`tests/browser/settings.ui.test.js`, `tests/browser/auth.ui.test.js`,
`tests/browser/vault.ui.test.js`, `tests/browser/network.ui.test.js`,
`tests/uiTokens.test.js` (or CSS rule test).

### Server/API — migration 5 & session forget

- [ ] `[api]` Given a fresh DB or DB after migration 4, then migration `5`
      adds `revoked_at` (nullable) and `revoked_forget` (not null default 0)
      idempotently; existing sessions keep `revoked_at = NULL`,
      `revoked_forget = 0`; `schema_migrations` has versions `1..5`; reopening
      is a no-op.
- [ ] `[api]` Given an active session A (other) and current session B, then
      `POST /api/sessions/A/forget` returns `200 { id: A, current: false }`;
      `GET /api/sessions` as B no longer includes A; A's `token_hash` row
      remains with `revoked_at` set and `revoked_forget = 1`; B unaffected.
- [ ] `[api]` Given forgotten session A's cookie, then any authenticated
      endpoint returns `401` with `code: "SESSION_FORGOTTEN"` (not
      `UNAUTHENTICATED`), no route side effects occur, and `GET /api/session`
      with A's cookie returns `200` with `authenticated: false, forgotten:
      true, user: null, expiresAt: null` (and existing flags); with B's cookie
      it has `authenticated: true, forgotten: false`; with no/plain-revoked/
      expired cookie `forgotten: false`, `authenticated: false`.
- [ ] `[api]` Given `DELETE /api/sessions/A` (plain sign out), then token A
      gets `401 UNAUTHENTICATED` (no `SESSION_FORGOTTEN`) and
      `GET /api/session` with A's cookie reports `forgotten: false`; row is
      deleted; B unaffected.
- [ ] `[api]` Given `POST /api/sessions/:id/forget` for unknown/already
      forgotten/expired/other-account id, then `404 SESSION_NOT_FOUND`;
      invalid id → `422 INVALID_SESSION_ID`; no session cookie → `401
      UNAUTHENTICATED`; Origin mismatch → `403 FORBIDDEN_ORIGIN`.
- [ ] `[api]` Given current session calls `POST /api/sessions/<current>/forget`,
      then `200 { id, current: true }` and `Set-Cookie` clears
      `buujai_session` (`Max-Age=0`); subsequent calls with that cookie get
      `401 SESSION_FORGOTTEN`.
- [ ] `[api]` Given a forgotten tombstone whose `expires_at` is past, then
      expired-session GC deletes the row; its cookie yields `401
      UNAUTHENTICATED` / `GET /api/session` `forgotten:false`.
- [ ] `[api]` Given `GET /api/sessions`, then a forgotten tombstone is never
      listed; existing `user_agent`/`last_seen_at`/`current` ordering tests
      from `011` still pass.

### Browser — Settings remote forget & session sync

- [ ] `[browser]` Given two active sessions (current + another with distinct
      UA), then the non-current row shows both `[data-action="signout"]` `Sign
      out` (secondary) and `[data-action="forget-device-remote"]` `Forget
      device` (danger outline) in the same row `.btn-group`; the current row
      still shows `#forget-device-button` + `Sign out`.
- [ ] `[browser]` Given clicking `Forget device` on the other row, then
      `#session-forget-modal` opens BEFORE any request and shows the target UA
      and warning copy mentioning stored Secret Key/next connection; Cancel
      closes with no request/row change; Confirm calls `POST
      /api/sessions/<id>/forget`, removes the row, closes the modal and toasts
      `Device forgotten`; the target session's cookie gets `401
      SESSION_FORGOTTEN` from the test env and no longer appears in
      `GET /api/sessions`.
- [ ] `[browser]` Given `404 SESSION_NOT_FOUND` on remote forget confirm, then
      the row is removed and `Device forgotten` is toasted; other errors stay
      inline in `#session-forget-error` and the modal stays open with confirm
      re-enabled.
- [ ] `[browser]` Given the app has a trusted-device record and its session is
      forgotten remotely (or an API call returns `401 SESSION_FORGOTTEN`),
      then the app removes `buujai.trustedDevice.v1`, clears decrypted data
      from DOM/memory, redirects to `#/login?next=…` with `#auth-notice`
      `This device was forgotten by another session. Sign in with your
      recovery kit.` and the login form shows `#login-secret-key-group`
      (Secret Key required).
- [ ] `[browser]` Given an open authenticated app whose session is revoked
      via plain sign out remotely, when `window` `focus` is dispatched (or
      `visibilitychange` becomes visible), then `GET /api/session` is called,
      the app logs out to `#/login` without removing
      `buujai.trustedDevice.v1`, and shows the session-ended/expired notice.
- [ ] `[browser]` Given boot with a cookie for a forgotten session and a
      trusted-device record, then `GET /api/session` `forgotten:true` removes
      the local trusted-device record, redirects to login with the forgotten
      notice and Secret Key field; no data view renders.
- [ ] `[browser]` Given authenticated state and logout, then periodic/focus
      watcher is stopped/no further `GET /api/session` calls occur after
      logout (or callback is a no-op without network after clear).
- [ ] `[browser]` Given current browser forget (`#forget-device-button` flow),
      behavior and warning modal from `011` still pass (local removal only, no
      `/api/sessions/:id/forget` request).

### Browser/unit — auth hero icon

- [ ] `[unit]` Given `src/client/css/app.css`, then `.auth-hero-zk .app-icon`
      declares explicit `width: 2rem` and `height: 2rem` (and `1.75rem` in the
      compact media query), and `.auth-hero-zk` keeps flex top alignment/gap;
      `#auth-hero-zk` still contains the shield icon + zero-knowledge copy on
      `#/login` only (no changes to setup/login text).
- [ ] `[browser-manual]` Visual check: hero shield icon renders ~32 px on
      desktop (≈28 px compact), aligned with the text block, visually
      subordinate to the copy (no oversized icon).

## Task breakdown

1. **Backend migration & auth service.**
   - Append `5 — session-forget` to `src/server/db/migrations.js` (idempotent
     `revoked_at`, `revoked_forget`); update `migrations.test.js`.
   - `services/auth.js`: find session record with revoked/forgotten info,
     `revokeSessionForget`, keep active list excluding revoked; preserve
     `last_seen_at`/UA behavior.
   - `routes/session.js`: `GET /api/session` `forgotten` flag; setup/login
     unchanged.
   - `index.js` gate: `401 SESSION_FORGOTTEN` for forgotten tombstone;
     otherwise `UNAUTHENTICATED`.
2. **Backend sessions route.**
   - `routes/sessions.js`: `POST /api/sessions/:id/forget` (validate id,
     current cookie clear, errors); register; tests in
     `sessions.route.test.js`.
3. **Client API & session sync.**
   - `api.js`: `sessions.forget({id})`; `onUnauthenticated(fn)` passes code for
     `UNAUTHENTICATED`/`SESSION_FORGOTTEN`.
   - `util/session.js`: `forgotten` state from `GET /api/session`.
   - `router.js`/`main.js`: forgotten handling (remove trusted device, notice,
     login Secret Key), normal session-ended handling, watcher
     (focus/visibility/60 s interval coalesced, cleared on logout), boot
     `forgotten:true`.
4. **Settings remote forget UI.**
   - `templates/settings.hbs`: other-row `Sign out` (secondary) +
     `Forget device` (danger outline), helper copy.
   - `templates/session-forget-modal.hbs` + `views/settings.js` wiring/API
     call/toasts/errors; keep current local forget flow/modal unchanged.
5. **Hero icon CSS.**
   - `app.css`: constrain `.auth-hero-zk .app-icon` to 2rem (1.75rem compact);
     adjust only if needed for alignment; unit CSS test + manual check.
6. **Tests.**
   - Update `migrations.test.js`, `session.route.test.js`,
     `sessions.route.test.js`, browser `settings.ui.test.js`,
     `vault.ui.test.js`, `auth.ui.test.js`, `network.ui.test.js`; run
     `bun test` and `bun run test:browser` green.

## Open questions

No blocking questions. Decision: hero icon fixed at 32 px desktop / 28 px
compact (user said choose a reasonable size). Remote forget semantics/caveat
(offline local storage cannot be erased until next connection) are documented
in modal copy and threat model; "Sign out" remains available separately for a
plain server-side logout without clearing the other browser's remembered key.
