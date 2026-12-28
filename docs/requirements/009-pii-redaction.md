# 009 — PII redaction & client-side content retention

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `002-tagging-rules.md`,
> `004-auth.md`, `005-transaction-editing.md`, `006-ui-refresh.md`,
> `007-report-overview-refinements.md`, `008-list-pagination-and-actions.md`
> Supersedes, in part: `001-csv-import.md` (raw CSV persistence and the
> preview/commit/record payloads; see `§Revision 001.1` there),
> `005-transaction-editing.md` (adds bulk title-only update for scrubbing),
> `006-ui-refresh.md` (nav grows from 5 to 6 items with Privacy).
> Related: `docs/style-guide.md`, `AGENTS.md`.
>
> **Superseded in part by `010-zero-knowledge-encryption.md`** — the v2
> password-only redaction vault, server-stored plaintext rules, locked/corrupt
> cards, `#vault-password-modal`, import/Privacy vault gating,
> `api.redactionRules.*`, `api.transactions.updateTitles` and the
> "deleting the last rule deletes the vault" rule are replaced by the v3
> zero-knowledge record store (all app data encrypted client-side, Secret
> Key + recovery kit + trusted device, no separate lock/unlock UI). The
> redaction rule model/validation/matching engine, Privacy rules card
> layout/ids, pagination and scrub preview/apply UX remain authoritative as
> described here, with rules and transactions read/written through the local
> encrypted store. Read `010` as authoritative where they differ.
>
> **Superseded in part by `037-import-only-tagging-and-bulk-tags.md`** —
> scrubbing a title still recomputes the fingerprint, but it no longer
> re-evaluates tagging rules; existing tags are left unchanged.
>
> **Revision 009.5** — Spacing consistency on **Import**: all Import states
> (loading, locked, corrupt, wizard) render inside the same page-stack root
> `<div id="import-view" class="app-import app-content">` whose **first child is
> the empty `#import-alert` slot**, followed by state content (admonition card or
> stepper + step) and `#import-modals` last — the exact structure Privacy uses
> (`#privacy-view.app-content` + `#privacy-alert` first). This gives the same
> title→first-content gap and inter-card gap (`1.25rem`; `0.9rem` mobile) as
> Privacy/Tags/Rules/Reports and keeps the `#app > .app-import` contract from
> `006`. Added to `docs/style-guide.md` as the general view-stack rule.
>
> **Revision 009.4** — (1) **Admonitions vs notifications:** persistent/important
> page states/guidance only use admonition cards; transactional feedback (e.g.
> sanitize “No transaction titles match…” or action errors) uses toasts
> (`util/toast.js`), never a static alert/admonition. Privacy no longer stores
> `state.info`; scrub no-match and action errors are toast-only. (2) **Spacing:**
> `#privacy-view` becomes a stacked page container (`class="app-content"`) so
> its children (empty `#privacy-alert` slot, info admonition, rules card) get
> the same `1.25rem` vertical gap (0.9rem mobile) as other pages — consistent
> gap between page title and info card and between info card and rules card.
> Both rules are added to `docs/style-guide.md`.
>
> **Revision 009.3** — UI polish & admonition cards: (1) Locked/corrupt states
> on Privacy **and Import** are **standalone full-colour admonition cards**
> (`.app-admonition app-admonition--warning|--danger`, no white card wrapper,
> no nested `.alert`). (2) Import locked uses the **same pattern as Privacy**:
> copy + `Unlock` button; the password input lives in the shared
> `#vault-password-modal`, not in the card (forms in modals, no inline form).
> (3) Import copy states redaction rules are **required to import**. (4) The
> Privacy explanatory note moves to a standalone **info admonition**
> (`#privacy-info-admonition`, `.app-admonition--info`) above `#redaction-rules-card`.
> (5) Admonitions use a **short bold lead/key phrases** (`<strong>`), never the
> whole paragraph. (6) Adds the admonition pattern (info/warning/danger) to
> `docs/style-guide.md` (applied to Privacy + Import now; other views later).
>
> **Revision 009.2** — UX refinements: (1) **single modal at a time** — New rule
> prompts for the password (unlock or first-vault setup) *before* opening the
> rule form; no stacked modals. (2) A locked vault renders **only** a yellow
> unlock warning card on **Privacy and Import** (its own card; no rules card,
> no table, no New rule/Sanitize, no reset button in the locked card); Import
> is blocked until unlocked (no unredacted/skip path); Transactions and Reports
> are **not** gated. Warning copy states the rules are in a private vault only
> the user can access and that reloading locks the vault. (3) **Login
> auto-unlocks** the vault (derived from the typed account password); only a
> reload/session without the password shows the locked card. (4) Patterns are
> **always shown while unlocked** — no Show/Hide masking. (5) Resetting/deleting
> all rules deletes the vault row (any vault row = rules exist).
>
> **Revision 009.1 (implemented)** — (1) vault key is now **password-derived**
> (PBKDF2-SHA-256 + random per-vault salt → AES-256-GCM); the browser stores no
> key and unlocks with the account password only when needed; legacy random-key
> vaults are reset; adds `POST /api/session/verify`. (2) Privacy uses **one**
> `Redaction rules` card with `#scrub-existing-button` left of
> `#new-redaction-rule` (like Rules); the `Existing transactions` card is
> removed. (3) `#redaction-rules-table` is paginated 50 rows/page with
> `partials/pagination.hbs`.

## Summary & motivation

Bank CSV rows can contain personally identifiable information (PII): names,
account references, addresses, places, or long numeric identifiers. Today the
database keeps the **full raw CSV** in `import_batches.raw_content` after a
successful commit, and transaction titles are stored verbatim.

The user asked for redaction rules that remove keywords from transactions, with
two extra requirements:

1. **Raw CSV must not be stored on the server at all** — only in the browser.
2. **The rules themselves must not appear in plaintext on the server** — if the
   keyword list is stored as-is, the rules table becomes the remaining copy of
   the PII. A “rules will show the sensitive information” problem.

This spec solves both with a zero-trust-shaped design:

- **No raw CSV persistence.** The wizard keeps the decoded CSV in browser
  memory; every server call that parses it sends the content in the request body
  and the server discards it after the response. `import_batches.raw_content` is
  removed, legacy values are cleared/vacuumed, and only non-content metadata
  (counts, status, mapping options, generic warnings) is retained.
- **Client-encrypted redaction vault.** Rules are created, validated, and
  applied only in the browser. Before leaving the browser the rule list
  (`match`, `pattern`, `flags`, `caseSensitive`, `replacement`) is encrypted
  with AES-256-GCM under a key **derived from the user's account password**
  (PBKDF2-HMAC-SHA-256 with a random per-vault salt and 600 000 iterations).
  Nothing key-related is persisted in browser storage: the derived
  non-extractable `CryptoKey` and decrypted rules live in JS memory only for
  the current page session, and the user re-enters the account password to
  unlock after a reload (only when a sensitive action needs the rules). The
  server stores only the opaque ciphertext envelope plus non-secret KDF params
  (`salt`, `iterations`, `kdf`); its API can create/read/replace/delete the
  blob but cannot decrypt or validate rule patterns. The Privacy view masks
  patterns by default.
- **Title-only redaction.** Rules are applied to the mapped **transaction
  title** before preview/commit (so stored titles, fingerprints, and tag
  matching all see the redacted text). The rest of the CSV is not rewritten.
- **Existing data cleanup.** A browser-driven scrub fetches existing
  transaction titles, applies the rules locally, previews the diff, and sends
  only the already-redacted titles to a new bulk endpoint; the server recomputes
  fingerprints and re-evaluates rule tags. A startup cleanup clears all legacy
  committed/discarded/raw CSV content.

No server-side rule application, no server-side decryption, and no new runtime
dependency (WebCrypto is built into browsers and Bun).

## Goals

- Never persist raw CSV content in the database; hold it in browser memory only
  during an import and clear it on commit/discard/reset.
- Remove the `import_batches.raw_content` column; purge legacy values on
  migration; keep non-content import metadata/history.
- Add a single encrypted `redaction_vault` blob stored on the server, with an
  opaque CRUD API (`api.redactionRules.get/save/delete`). The server never
  receives or stores plaintext rules.
- Derive the vault key from the account password (PBKDF2-SHA-256, random salt,
  AES-256-GCM), keep key/plaintext only in JS memory, auto-unlock on login,
  and require the password again after a reload on Privacy/Import (the locked
  warning cards).
- Provide client-side rule model: ordered rules with match modes `word`
  (whole word/phrase), `contains`, `starts_with`, `ends_with`, `equals`, and
  `regex`; case-sensitivity/flags; per-rule replacement (`***`, `###`, or custom
  text, default `***`); validation before encryption.
- Apply rules to transaction titles:
  - during import (client scrubs the mapped title column of the CSV before
    preview/commit, so previews, stored titles, fingerprints, duplicate
    detection, and tag-rule matches all use the redacted title);
  - to existing transactions through a Privacy view “Sanitize existing
    transactions” preview/apply flow, using a new bulk-redacted-title endpoint
    (`POST /api/transactions/update-titles`) that receives only redacted titles
    and recomputes fingerprints/rule tags server-side.
- Add a `#/privacy` route and sidebar item with one `Redaction rules` card:
  `#scrub-existing-button` left of `#new-redaction-rule` in the card head,
  paginated rule list (50/page, patterns always visible while unlocked),
  rule create/edit/delete/reorder, and a locked-vault warning card. Import is
  gated by the same warning card; Transactions/Reports are not gated.
- Keep the import wizard working end-to-end with content supplied per request,
  including header-row cell lookup and 7-day staged-batch GC, without storing
  content on the server.
- Keep all existing tests green after updating the affected `001` payloads and
  `006` nav assertions; add unit/api/browser coverage with verification tiers.

## Non-goals

- **Whole-CSV or multi-column redaction.** Only the mapped transaction `title`
  is redacted. Other CSV cells and preview `raw` cells for other columns retain
  their original values in the browser response; stored transactions only
  contain `title`, date, amount, currency, tags, fingerprint.
- **Redacting `filename`, import metadata, tag names, or `options_json`.** See
  §Open questions about `filename`.
- **Server-side rule storage/application/reapply or server-side decryption.**
  The server is treated as unable to interpret the vault blob.
- **Client-side CSV structure detection/parsing from scratch.** The server still
  parses the content transiently inside each request (it is never written to
  DB/storage). Moving the whole importer into the browser is a separate,
  much larger change (see §Open questions).
- **Key recovery, password reset for the vault, export/import of rules, or
  vault sync across browsers.** The key is derived from the account password;
  forgetting the password (and `004` has no password reset) makes the encrypted
  vault unreadable (reset is provided). There is no separate vault passphrase:
  the account password is the unlock secret, and the derived key is never
  persisted (no localStorage/sessionStorage key). A vault encrypted with a
  forgotten/wrong password cannot be recovered; reset is the only recovery.
- **Per-vault password differing from the account password, password change
  re-wrap, or background auto-unlock after reload.** Unlocking always asks for
  the account password in the current page session (memory only).
- **Automatic redaction during manual transaction edits** (`Edit` modal) or
  report actions. The existing-transactions scrub can be re-run; see §Open
  questions.
- **Per-user vaults** — app is single-account (`004`); one vault row (`id = 1`).
- **Rule previews/simulations against the whole file before import** beyond the
  normal preview table showing redacted titles.
- **Multi-tab conflict resolution, audit log, or undo for scrubbing.** Scrub is
  destructive; the preview is the safeguard.
- **New dependencies.** WebCrypto (`crypto.subtle`) and existing pure JS only.

## User stories & flows

- As a privacy-conscious user, I want my raw statement CSV to never be stored on
  the server, so that only the parsed transactions remain after import.
- As a user, I want to define redaction rules with a visible replacement
  (`***`, `###`, or custom text) so that I can remove names/places/identifiers
  from transaction titles.
- As a user, I want my rule keywords encrypted in the browser with a key
  derived from my account password and stored only as ciphertext on the server,
  so that neither the database nor the API exposes them and only someone who
  knows my password can decrypt them.
- As a user, I want logging into my account to unlock my redaction vault
  automatically, and reloading the page (session stays active) to lock it with a
  clear private-vault notice on Privacy and Import.
- As a user with many redaction rules, I want the rule table paginated 50 rows
  per page like the Tags and Rules tables, and the sanitize action in the card
  header next to New rule.
- As a user, once the vault is unlocked I want to see my rule patterns right
  away (no extra Show click), and I never want two modals stacked on top of each
  other.
- As a user, I want to preview an import with redacted titles and see duplicate/
  tag matching computed on the redacted title.
- As a user, I want to apply my rules to already-imported transactions after
  creating a new rule, with a preview and count before anything is rewritten.
- As a user who reloaded or logged out, I want a clear locked-vault explanation
  and an unlock prompt that appears only when I need the rules, plus a way to
  reset a vault whose password is lost or whose data is damaged.

### Flow — first redaction rule (vault key creation, single modal at a time)

1. Open `#/privacy` → “Redaction rules” card. No vault exists yet → empty table
   `No redaction rules yet.`; `#new-redaction-rule` enabled.
2. Click `New rule`. Because no vault/derived key exists, open
   `#vault-password-modal` **first** in create mode (title “Protect redaction
   rules”, copy: “Enter your account password to encrypt your redaction
   rules.”, `#vault-password-input` type=password, `#vault-password-error`,
   `#vault-password-submit` “Unlock”, `#vault-password-cancel`). **Never open
   the rule form and password modal at the same time.**
   - Submit → `api.session.verify({ password })`. Wrong password
     (`401 INVALID_PASSWORD`) → keep the modal open, show `Incorrect password.`
     in `#vault-password-error`, clear the input; no key/salt created, no rule
     form.
   - Success → generate a random 16-byte salt, derive the AES-256 key with
     PBKDF2-SHA-256 (600 000 iterations), cache the non-extractable `CryptoKey`
     + salt/iterations in JS memory only (no PUT yet). Close
     `#vault-password-modal`, then open `#redaction-rule-modal`.
3. Rule form opens with defaults: `match = word`, `pattern = ""`,
   `caseSensitive = false`, `flags = null`, `replacement = "***"`.
4. User enters pattern `"John Smith"`, leaves `word` and `***`, clicks Save.
   Validate via `util/redaction.js`; on error show it in `#redaction-error`
   (no API call). Valid → generate a client-side rule id, encrypt the vault
   JSON `{ version: 2, rules }` with the cached key and a fresh 12-byte IV, and
   call `api.redactionRules.save({ version: 2, alg: 'AES-GCM', kdf:
   'PBKDF2-SHA-256', iterations: 600000, salt, iv, ciphertext })`.
5. On success: close the rule modal, update the in-memory rule list, render the
   table with the plaintext pattern visible, toast `Redaction rule saved`.
6. On failure (network/422): keep the rule modal open and show the error in
   `#redaction-error` (no toast). Cancelling the rule modal after step 2 drops
   the pending key/salt (state stays `empty`, no vault row is created).
7. Subsequent rule creation (vault already `ready`) opens the rule form
   directly — one modal only; Save reuses the cached key/salt and PUTs.

### Flow — edit / delete / reorder rules (patterns always visible when unlocked)

1. Rule table rows `tr[data-redaction-rule-id]`: Match (`code`), Pattern
   (`[data-redaction-pattern]` shows the plaintext pattern — there is no
   Show/Hide toggle/masking while the vault is unlocked), Replacement (`code`),
   Actions.
2. Editing opens `#redaction-rule-modal` (one modal) prefilled with the
   plaintext pattern in `#redaction-pattern`; the table is only rendered when
   the vault is `ready` (locked/corrupt render the warning cards instead — see
   §Flow — vault locked / unlock / reset), so no action ever opens a modal while
   locked.
3. The table is paginated client-side at 50 rows/page (`util/pagination.js`,
   `partials/pagination.hbs`, `#page-prev`/`#page-next`, `pageStart–pageEnd of
   total`, footer hidden when total is 0, offset clamped after delete).
   Actions apply to the **full** rule array: `Up`/`Down` swap with the
   neighbouring rule in global order (disabled at global first/last, even
   across page boundaries), persist the full reordered list, and keep/clamp the
   current page offset.
4. Actions are a `btn-group.btn-group-sm`: `Up` / `Down` (disabled at bounds;
   reorders the in-memory array, re-encrypts with the cached key/salt and a
   fresh IV, saves vault), `Edit` (`data-action="edit"`), `Delete`
   (`data-action="delete"`).
5. Delete opens `#redaction-delete-modal` (“Delete this redaction rule? This
   cannot be undone.” + the plaintext pattern); confirm removes it, re-encrypts
   and saves the vault, updates the list, clamps the page offset, toast
   `Redaction rule deleted`.
6. **Deleting the last rule deletes the vault row**: when the remaining rules
   array is empty, call `api.redactionRules.delete()` instead of saving an
   empty blob, clear the in-memory key/rules, and return to the `empty` state
   (`No redaction rules yet.`, `#scrub-existing-button` disabled, no locked
   cards). `vault row exists` therefore means `there are redaction rules` for
   gating purposes. If that DELETE fails, keep the previous rule list and show
   the error (no local change).

### Flow — import with redaction (raw CSV client-side)

0. **Import view gating (revision 009.2, polished in 009.3).** On mount,
   `views/import.js` calls `vault.load()` (metadata only). Any existing vault
   row means rules exist. The page must **resemble Privacy**: standalone
   full-colour admonition card(s), buttons only, all forms in modals.
   - `locked` → render **only** the standalone yellow warning card
     `#import-vault-locked-card` (`.app-admonition.app-admonition--warning`,
     no white `.app-card` wrapper and no nested `.alert`). Copy:
     “**Vault locked.** Your redaction rules are **required to import**
     transactions and are stored in a private vault that only you can access.
     **Reloading the page locks the vault.**” + `#import-unlock-button` (`btn
     btn-sm btn-primary`, `Unlock`). **No password input in the card** — the
     button opens the shared `#vault-password-modal` (unlock mode); wrong
     password shows `Incorrect password.` in `#vault-password-error` inside the
     modal. No file drop, no wizard steps, no preview, and **no “continue
     without redaction” path** — nothing can be imported until unlocked.
     Successful unlock closes the modal and renders the normal wizard (File
     step, no reload).
   - `corrupt` → render only the standalone danger admonition card
     `#import-vault-corrupt-card` (`.app-admonition.app-admonition--danger`):
     “**Vault damaged.** Your redaction rules cannot be unlocked. Reset them on
     the Privacy page before importing.” + link `<a href="#/privacy"
     id="import-vault-privacy-link">Go to Privacy</a>`. No wizard/unlock/form.
   - `empty` (no vault) or `ready` (unlocked this page session or auto-unlocked
     by login) → normal wizard, no prompt/card. A vault row can never decrypt
     to an empty rule list (deleting the last rule deletes the vault row).
   `load()` must complete before deciding what to render (show the loading
   spinner meanwhile).
1. The wizard reads the file in the browser (`file-drop.readFile`) and stores
   the decoded content in `views/import.js` state (`state.content`) **in memory
   only** — not localStorage/sessionStorage. It also reads the vault rules
   (`getRules()`): unlocked/ready rules are used silently; empty vault means
   original content (no rules).
2. `api.imports.create({ filename, content, encoding })` is called to detect the
   structure. The server parses the content in the request and returns
   `structure`; it stores only metadata in `import_batches` (no `raw_content`).
3. On Map, when `options.mapping` is complete, the wizard builds
   `state.scrubbedContent` with `util/csv-scrub.js`:
   - tokenize `state.content` using the same CSV rules as `001`;
   - skip blank records; exclude `options.headerRow` from data records;
   - apply `redaction.redactTitle(cell, rules)` to the mapped title column of
     every data record (using the current rule list); keep all other cells
     (including the header row) unchanged;
   - reserialize with the same delimiter. If `rules` is empty, use the original
     content unchanged.
4. Every subsequent server call that needs CSV data sends `scrubbedContent`
   (`preview`, `commit`, `record` header lookup):
   - `api.imports.preview({ id, content: scrubbedContent, options, limit, offset })`
   - `api.imports.commit({ id, content: scrubbedContent, options })`
   - `api.imports.record({ id, record, content: currentContent })`
   The preview table therefore shows redacted titles (and the `title` cell in
   the `raw` preview columns is the redacted cell), and tag previews,
   fingerprints, duplicate checks, and inserted titles all use the redacted
   value.
5. Because a locked/corrupt vault never reaches the wizard (step 0), every
   preview/commit in the wizard has a known rule set: zero rules (no vault) or
   the unlocked rules. If a session expiry/logout clears vault memory mid-import
   (`vault.getState()` becomes `locked`), abort the preview/commit attempt and
   re-render the `#import-vault-locked-card` gate; re-unlocking resumes (in-memory
   wizard state is kept). Existing `#import-redaction-warning` is no longer used
   for locked/skipped imports (there is no skip path); keep the id reserved for
   the corrupt gate card if ever rendered inline.
6. Changing an option (delimiter/header row/mapping/date/decimal/etc.) or the
   in-memory rules invalidates `scrubbedContent`; the next debounced preview
   recomputes it before sending.
7. On successful commit, the result step renders as before; `state.content` and
   `state.scrubbedContent` are cleared. On `Start over` / discard / reset, both
   are also cleared. Navigating away without committing still triggers the
   existing discard-confirmation modal; the raw content remains only in the
   wizard's in-memory state until discard/commit/reset. A page reload loses the
   in-memory content, so the wizard starts at File again (no server-stored
   content to recover).

### Flow — scrub existing transactions

1. On `#/privacy`, `#scrub-existing-button` (`Sanitize existing titles`,
   `btn btn-sm btn-outline-secondary`) sits in the `Redaction rules` card head
   toolbar immediately **left of** `#new-redaction-rule`, matching the Rules
   page (`#reapply-button` + `#new-rule`). There is no separate “Existing
   transactions” card. The button exists only while the vault is `ready`
   (a locked/corrupt vault renders only the warning card — the rules card and
   this button are not in the DOM), and is disabled when the rule list is empty,
   during `loading`, or while a scrub is busy. With no vault (`empty`) the rules
   card renders with the empty table and the button disabled.
2. Clicking it fetches all transactions in pages
   with `api.transactions.list({ limit: 200, offset })` until all `total` rows
   are read, applies `redactTitle(tx.title, rules)` in the browser, and
   collects changed rows `{ id, before, title: after }`.
3. Zero changes → show **toast only** (`util/toast.js`)
   `No transaction titles match the redaction rules.`; do not write to
   `#privacy-alert` / any static alert or admonition, and do nothing else.
   Scrub fetch failures also toast `error.message` (action errors are
   transactional notifications, not static page alerts).
4. Otherwise open `#scrub-preview-modal`: shows
   `#scrub-count` (“N title(s) will be rewritten”), a warning that rewriting
   cannot be undone, and a sample table (`#scrub-preview-rows`, up to 10 rows)
   with columns ID, Current title, Redacted title (truncated for display), plus
   Cancel (`#scrub-cancel-button`) and Confirm (`#scrub-confirm-button`).
5. Confirm splits updates into chunks of at most 500 and calls
   `api.transactions.updateTitles({ updates: [{ id, title }] })` sequentially,
   showing a spinner/disabled button while busy. Only redacted titles leave the
   browser; no patterns are sent.
6. Success: close modal, show toast `N transaction title(s) redacted` (sum of
   `updated`), clear preview, and clear the pending diff. The server has
   recomputed each changed transaction's fingerprint and re-evaluated enabled
   rule tags from the redacted title (`manual` tags untouched).
7. Error: show `error.message` in `#scrub-preview-alert` (keep the modal open so
   the user can retry; already-applied chunks are not rolled back, and because
   replacements generally no longer match, a retry is idempotent for them).
8. Missing ids in a response (`missingIds`) are ignored; the toast counts
   `updated`.

### Flow — vault locked / unlock / reset

1. A vault exists server-side but the derived key is not in JS memory (true
   after a page reload while the session cookie is still valid, and after a
   wrong-password attempt) → vault state is `locked`. **Logging in with the
   account password auto-unlocks** (see step 6); a vault row always means
   “there are redaction rules” (deleting the last rule deletes the row). A
   legacy v1 random-key vault is removed by the startup migration and starts
   `empty` (or is `corrupt` if an old blob is still returned; see §Domain
   model).
2. **Privacy, locked:** render **only** the standalone yellow admonition card
   `#vault-locked-card` (`.app-admonition.app-admonition--warning` — the card
   itself is yellow; no white card wrapper, no nested `.alert`). Copy:
   “**Vault locked.** Your redaction rules are stored in a private vault that
   only you can access. **Reloading the page locks the vault.**” +
   `#unlock-vault-button` (`btn btn-sm btn-primary`, text `Unlock`). Hide
   everything else: no info note, no `#redaction-rules-card`, no
   `#redaction-rules-table`, no `#new-redaction-rule`,
   no `#scrub-existing-button`, **no `#reset-vault-button`** (reset is not
   offered for a locked vault — the user is logged in and can unlock).
   **No password prompt opens automatically** on page load. Unlocking opens
   `#vault-password-modal` (one modal; nothing stacked behind it).
3. **Privacy, corrupt:** render only the standalone danger admonition card
   `#vault-corrupt-card` (`.app-admonition.app-admonition--danger`): copy
   “**Vault damaged.** Your redaction rules cannot be unlocked and must be
   reset.” + `#reset-vault-button` (`btn btn-sm btn-outline-danger`, `Delete
   encrypted rules`) and nothing else (no Unlock, no rules card, no New
   rule/scrub). Reset opens `#redaction-reset-modal`; confirm calls
   `api.redactionRules.delete()`, clears memory, returns to `empty`.
4. Password submission in `#vault-password-modal` (unlock mode) calls
   `vault.unlock(password)`:
   - success → cache the derived key + decrypted rules in memory, state
     `ready`, close the modal, render the rules card with the **plaintext
     patterns visible** (no masking/Show toggle); on Import, render the wizard
     in place.
   - wrong password (decryption fails) → keep the modal open, show
     `Incorrect password.` in `#vault-password-error`, state stays `locked`,
     clear the input (retry or cancel).
   - decrypted JSON/rule validation fails → state `corrupt`, close the modal,
     render the corrupt card (reset only; no unlock retry).
5. **Not gated:** Transactions, Reports, Tags, Rules and the rest of the app
   stay fully usable while the vault is locked (stored titles have already been
   scrubbed on import/sanitize). Unlocking is required only on Privacy and
   Import while a vault is locked.
6. **Auto-unlock on login:** when `POST /api/session/login` (or setup) succeeds,
   `views/auth.js` passes the just-typed password to
   `vault.autoUnlock(password)` before navigating: the module fetches vault
   metadata (`api.redactionRules.get()`); if a v2 vault exists it derives the
   key (`salt`/`iterations`), decrypts, validates, and caches `ready` in JS
   memory. The password is not stored anywhere and is not sent anywhere except
   the login request; failures leave the vault `locked`/`corrupt` without
   blocking navigation. On a page reload the session cookie stays valid and no
   password is typed, so the vault stays `locked` until unlocked or the user
   logs out and back in. `clearMemory()` on logout/session expiry still applies.
7. Deleting all rules deletes the vault row (flow above) and returns to
   `empty`, which is ungated on Privacy and Import.

## Domain model

No new tables/columns on transactions or tags. Two changes:

### `import_batches` — raw content removed

`raw_content` is removed from the schema for fresh databases and cleared from
existing databases. Existing metadata columns stay (`filename`, `byte_size`,
`detected_delimiter`, `detected_encoding`, `status`, counts, `options_json`,
`warnings_json`, timestamps).

**Legacy cleanup (startup migration):**

- Open connections with `PRAGMA secure_delete = ON` before migration.
- If `import_batches` has a `raw_content` column:
  1. `UPDATE import_batches SET raw_content = NULL WHERE raw_content IS NOT NULL`;
     batches with `status IN ('staged', 'failed')` become `status = 'discarded'`
     (their content is gone; they cannot be resumed).
  2. Drop the column in the schema for new databases; for existing databases
     either `ALTER TABLE import_batches DROP COLUMN raw_content` (when supported)
     or leave the column present but never read/written and always `NULL`.
  3. Run `VACUUM` once after clearing content so the freed pages/WAL do not
     retain plaintext CSV bytes; `secure_delete = ON` covers subsequent deletes.
- `runGc(db)` continues to mark old `staged` batches `discarded`; there is no
  raw content to delete.

### `redaction_vault` — encrypted rule blob (new)

Exactly one row (`id = 1`), single-account like `tags`/`tag_rules`:

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | must be `1` (`CHECK (id = 1)`) |
| `version` | integer | yes | envelope version; only `2` accepted |
| `alg` | text | yes | only `AES-GCM` accepted by the API |
| `kdf` | text | yes | only `PBKDF2-SHA-256` accepted by the API |
| `iterations` | integer | yes | PBKDF2 iteration count; 100 000–2 000 000 (client uses 600 000) |
| `salt` | text | yes | base64 16-byte random per-vault KDF salt |
| `iv` | text | yes | base64 12-byte AES-GCM IV |
| `ciphertext` | text | yes | base64 AES-GCM ciphertext; max 1 MiB (1 048 576 chars) |
| `created_at` | text | yes | ISO-8601 UTC |
| `updated_at` | text | yes | ISO-8601 UTC |

The server treats `salt`/`iv`/`ciphertext` as opaque strings; it never derives
a key, decrypts, or interprets the plaintext payload. `salt`/`iterations`/`kdf`
are non-secret metadata required by the client to re-derive the key.

**Legacy migration (revision 009.1):** the previous implementation (version 1)
used a random browser key in `localStorage`. On startup, if `redaction_vault`
exists with the old schema (missing `kdf`/`iterations`/`salt`) or any row with
`version <> 2`, the migration **drops and recreates** the table (deleting the
legacy blob — those vaults must be reset) and fresh schemas create the 009.1
shape. No `localStorage` key is written; any legacy
`buujai.redaction.key.v1` value is removed by the client on load.

### Client-side plaintext rule model (encrypted inside the vault)

Plaintext JSON encrypted into `ciphertext`:

```json
{
  "version": 2,
  "rules": [
    {
      "id": "rr-lq3k9c-1",
      "match": "word",
      "pattern": "John Smith",
      "caseSensitive": false,
      "flags": null,
      "replacement": "***"
    },
    {
      "id": "rr-lq3k9c-2",
      "match": "regex",
      "pattern": "\\b\\d{10,}\\b",
      "caseSensitive": false,
      "flags": "i",
      "replacement": "[redacted]"
    }
  ]
}
```

| Field | Type | Required | Constraints |
| ----- | ---- | -------- | ----------- |
| `id` | string | yes | client-generated unique id, 1–64 chars; used as DOM `data-redaction-rule-id` |
| `match` | string | yes | `word` \| `contains` \| `starts_with` \| `ends_with` \| `equals` \| `regex` |
| `pattern` | string | yes | 1–256 chars (after trim for literal modes; regex preserved as typed) |
| `caseSensitive` | boolean | yes | default `false`; ignored for `regex` |
| `flags` | string\|null | no | only for `regex`; subset of `i`, `m`, `s`, `u`; no `g`/`y`; default `i` when null/empty? Default `i`; empty string means case-sensitive |
| `replacement` | string | yes | trimmed non-empty, 1–64 chars; literal text, `$` has no special meaning |

Array order is application order (top to bottom). New rules append. The UI
up/down actions reorder.

### Password-derived client key

- **KDF:** PBKDF2-HMAC-SHA-256 (`crypto.subtle.deriveKey` with
  `name: 'PBKDF2'`, `hash: 'SHA-256'`, UTF-8 password bytes, random 16-byte
  `salt`, `PBKDF2_ITERATIONS = 600000`) deriving a **non-extractable**
  AES-256-GCM `CryptoKey` (`length: 256`, usages `encrypt`/`decrypt`). The
  account password is the unlock secret; there is no separate vault password
  and no password-derived value is stored.
- **No persistent key:** nothing key-related is written to `localStorage`,
  `sessionStorage`, IndexedDB, or the server. The `CryptoKey`, decrypted rules,
  salt and iteration count live in `redaction-vault`'s JS memory cache for the
  page session only; a page reload or logout clears them and the vault becomes
  `locked` until `unlock(password)` succeeds again.
- **Per-vault salt:** generated with `crypto.getRandomValues` (16 bytes) when
  the vault is first created and reused for every subsequent save (fresh
  12-byte IV per save). Changing to a different vault/password requires reset
  and recreate (no password change in `004`).
- **Password verification on create:** because encryption cannot detect a
  mistyped password, creating the first vault calls
  `api.session.verify({ password })` before deriving/encrypting; a wrong
  password creates nothing. Unlocking verifies implicitly: a wrong password
  makes AES-GCM decryption reject (`Incorrect password.`).
- **Never persisted:** `localStorage`/`sessionStorage` never holds the raw CSV
  content, password, key, or decrypted rule list. Legacy
  `buujai.redaction.key.v1` is ignored and removed on load.
- **Threat model:** only someone who knows the account password (or can read
  it in memory while the page is unlocked) can decrypt the vault; the server
  stores ciphertext + non-secret KDF params and cannot decrypt. A forgotten
  password means the vault is unrecoverable (there is no reset button while
  locked; a corrupt vault can be reset from its warning card).

## API contract

Base path `/api`; session gate and CSRF origin check from `004` apply to every
endpoint below. Success `{ "data": ... }`, error
`{ "error": { "code": "...", "message": "..." } }`.

### Redaction vault

#### `GET /api/redaction-rules`

- **Frontend call:** `api.redactionRules.get()`
- **Response `200` (no vault):**
  ```json
  { "data": { "exists": false } }
  ```
- **Response `200` (vault exists):**
  ```json
  {
    "data": {
      "exists": true,
      "version": 2,
      "alg": "AES-GCM",
      "kdf": "PBKDF2-SHA-256",
      "iterations": 600000,
      "salt": "base64…",
      "iv": "base64…",
      "ciphertext": "base64…",
      "updatedAt": "2026-03-01T10:00:00Z"
    }
  }
  ```
  The response contains only the opaque envelope + non-secret KDF params; no
  plaintext rule fields.
- **Errors:** `401 UNAUTHENTICATED`; `500`.

#### `PUT /api/redaction-rules`

- **Frontend call:** `api.redactionRules.save({ version, alg, kdf, iterations, salt, iv, ciphertext })`
- **Request:** exactly these seven keys:
  ```json
  {
    "version": 2,
    "alg": "AES-GCM",
    "kdf": "PBKDF2-SHA-256",
    "iterations": 600000,
    "salt": "base64…",
    "iv": "base64…",
    "ciphertext": "base64…"
  }
  ```
- **Validation:** body must be a JSON object; unknown or missing keys → `422
  INVALID_VAULT`; `version === 2`; `alg === 'AES-GCM'`; `kdf ===
  'PBKDF2-SHA-256'`; `iterations` an integer 100 000–2 000 000; `salt` base64
  string of a 16-byte value (24 base64 chars); `iv` base64 string of a 12-byte
  value (16 base64 chars); `ciphertext` non-empty base64 string ≤ 1 048 576
  chars. The server does **not** derive a key, decrypt, or inspect the
  ciphertext.
- **Behaviour:** upsert the single row (`id = 1`), set `created_at` on first
  insert, `updated_at = now`. A legacy `version: 1` request is rejected with
  `422 INVALID_VAULT` (clients must reset and recreate).
- **Response `200`:** `{ "data": { "exists": true, "version", "alg", "kdf", "iterations", "salt", "iv", "ciphertext", "updatedAt" } }`
- **Errors:** `400 MALFORMED_JSON`; `401 UNAUTHENTICATED`;
  `413 VAULT_TOO_LARGE` (ciphertext over the limit);
  `422 INVALID_VAULT` (bad shape/fields/base64).

#### `DELETE /api/redaction-rules`

- **Frontend call:** `api.redactionRules.delete({})` (or no payload)
- **Behaviour:** delete the vault row if present (idempotent). The client also
  clears its in-memory key/rules when resetting the vault.
- **Response `204`.**
- **Errors:** `401 UNAUTHENTICATED`.

### Session password verification (used to protect vault creation)

#### `POST /api/session/verify`

- **Frontend call:** `api.session.verify({ password })`
- **Request:** `{ "password": "…" }` (must be an object with a non-empty
  string `password`; unknown keys rejected with `422 INVALID_PASSWORD`).
- **Behaviour:** requires a valid session (cookie) but does not create,
  extend, rotate, or delete it. Verifies `password` against the account's
  stored hash using `verifyPassword`/`verifyUnknownPassword`-equivalent timing.
  Used by the client only before creating a new redaction vault with the
  password-derived key; wrong password returns `401 INVALID_PASSWORD` without
  touching the session (must **not** trigger the `UNAUTHENTICATED` redirect).
- **Response `200`:** `{ "data": { "valid": true } }`
- **Errors:** `400 MALFORMED_JSON`; `401 UNAUTHENTICATED` (no/invalid session);
  `401 INVALID_PASSWORD` (wrong password); `422 INVALID_PASSWORD` (missing or
  non-string password).

### Bulk title update (for existing-transaction scrub)

#### `POST /api/transactions/update-titles`

- **Frontend call:** `api.transactions.updateTitles({ updates })`
- **Request:**
  ```json
  {
    "updates": [
      { "id": 5, "title": "REWE ***" },
      { "id": 7, "title": "[redacted]" }
    ]
  }
  ```
- **Validation:**
  - `updates` must be a non-empty array of at most 500 objects
    (`422 INVALID_UPDATES`).
  - Each item must have exactly `id` and `title` keys (`422 INVALID_UPDATES`);
    `id` a positive integer; duplicate ids rejected (`422 INVALID_UPDATES`).
  - `title` must be a string; trimmed non-empty (`422 MISSING_TITLE`) and
    ≤ 512 chars (`422 TITLE_TOO_LONG`).
  - Any validation error rejects the whole request atomically (nothing changes).
- **Behaviour (one DB transaction):** for every existing id: update
  `title`, recompute `fingerprint` from the new title with the current
  `occurred_on`/`amount_minor`/`currency` using `001`'s helper, and re-evaluate
  enabled tag rules against the new title exactly as `005` does (add/remove
  `source='rule'` rows; `manual` rows untouched). Unknown ids are ignored and
  reported. No other fields change (`occurred_on`, `amount_minor`, `currency`,
  `source`, `import_batch_id`, `source_row`, `created_at`).
- **Response `200`:**
  ```json
  { "data": { "updated": 2, "updatedIds": [5, 7], "missingIds": [999] } }
  ```
- **Errors:** `400 MALFORMED_JSON`; `401 UNAUTHENTICATED`; `422 INVALID_UPDATES`;
  `422 MISSING_TITLE`; `422 TITLE_TOO_LONG`.

### Import endpoints — content supplied per request (supersedes `001`)

No endpoint stores CSV content. All `content` fields are decoded strings and
are subject to `MAX_UPLOAD_BYTES` (10 MiB) validation; the server parses them in
memory per request.

#### `POST /api/imports` (changed storage behaviour)

- **Frontend call:** `api.imports.create({ filename, content, encoding })` —
  request/response shape unchanged from `001`.
- **Behaviour:** detect structure from `content`, insert the batch row with
  metadata only (no raw content), return `201` structure as before.
- **Errors:** unchanged (`400 MALFORMED_JSON`, `413 UPLOAD_TOO_LARGE`,
  `422 EMPTY_FILE`, `422 TOO_MANY_RECORDS`, `422 UNDETECTABLE_DELIMITER`).

#### `POST /api/imports/:id/preview` (changed request)

- **Frontend call:** `api.imports.preview({ id, content, options, limit, offset })`
- **Request:** `{ "content": "…", "options": { … }, "limit": 50, "offset": 0 }`
  — `content` is required and is the current (typically scrubbed) CSV text.
- **Behaviour:** same preview pipeline as `001`, using the supplied `content`
  instead of a DB column; updates `options_json`/`warnings_json` metadata; does
  not store `content`.
- **Response `200`:** unchanged from `001` (no `days`, `003`/`007`).
- **Errors:** unchanged from `001` plus `422 INVALID_CONTENT` (missing/non-string
  content) and `413 UPLOAD_TOO_LARGE`; `409 IMPORT_DISCARDED` now means the
  batch metadata is discarded/invalid (content is never recoverable from the
  server).

#### `POST /api/imports/:id/commit` (changed request)

- **Frontend call:** `api.imports.commit({ id, content, options })`
- **Request:** `{ "content": "…", "options": { … } }`.
- **Behaviour:** same as `001`, parsing the supplied `content`; inserts the
  transactions from that content (so scrubbed titles are stored), applies tag
  rules, marks batch `committed`, updates counts; stores no content.
- **Response `200`:** unchanged from `001`.
- **Errors:** unchanged from `001` plus `422 INVALID_CONTENT`;
  `413 UPLOAD_TOO_LARGE`; `409 IMPORT_ALREADY_COMMITTED`;
  `409 IMPORT_DISCARDED`; `422 NO_VALID_ROWS`; `500 IMPORT_FAILED`.

#### `POST /api/imports/:id/records/:record` (GET → POST)

- **Frontend call:** `api.imports.record({ id, record, content })`
- **Request:** `{ "content": "…" }`; `:record` is a 1-based record number of the
  supplied content.
- **Behaviour:** parses the supplied content with the batch's
  `detected_delimiter`, returns the record's trimmed cells (max `columnCount`
  entries, each truncated to 200 chars) as before. Does not store content.
- **Response `200`:** `{ "data": { "record": 3, "cells": [...] } }`.
- **Errors:** `404 IMPORT_NOT_FOUND`; `409 IMPORT_DISCARDED`; `413 UPLOAD_TOO_LARGE`;
  `422 INVALID_CONTENT`; `422 INVALID_RECORD`.

#### `GET /api/imports/:id` (metadata only)

- **Frontend call:** `api.imports.get({ id })` (kept for history/API parity; the
  wizard uses its cached in-memory `structure`).
- **Response `200`:** stored metadata only:
  ```json
  {
    "data": {
      "importId": 12,
      "filename": "statement-2026.csv",
      "byteSize": 48213,
      "encoding": "utf-8",
      "status": "committed",
      "rowCount": 215,
      "importedCount": 205,
      "duplicateCount": 6,
      "errorCount": 3,
      "delimiter": ";",
      "createdAt": "…",
      "committedAt": "…",
      "options": { … },
      "warnings": [ … ],
      "columnCount": null,
      "modalColumnCount": null,
      "recordTotal": null,
      "recordCount": 215,
      "headerCandidates": null,
      "suggestedHeaderRow": null,
      "suggestedMapping": null,
      "detectedDateFormat": null,
      "detectedDecimalFormat": null
    }
  }
  ```
  Structure-derived fields are `null` because content is not stored; the wizard
  never relies on `GET` to re-detect.
- **Errors:** `404 IMPORT_NOT_FOUND`.

#### `GET /api/imports` and `DELETE /api/imports/:id`

Unchanged (`GET` list; `DELETE` sets status `discarded`, now nothing raw to
clear). Batch lifecycle transitions remain as in `001`, except `raw_content` is
always absent.

## Redaction engine

Client-only, pure module `src/client/js/util/redaction.js`.

### Validation (`validateRule(rule)`)

Returns `{ ok: true }` or `{ ok: false, code, message }` with codes:

| Check | Code |
| ----- | ---- |
| `id` string 1–64 chars | `INVALID_ID` |
| `match` in the six modes | `INVALID_MATCH` |
| `pattern` string; trimmed length 1–256 (regex: raw length 1–256) | `INVALID_PATTERN` |
| regex compiles with allowed flags | `INVALID_REGEX` |
| flags characters subset of `i m s u`; no `g`/`y` | `UNSUPPORTED_FLAG` |
| `replacement` string, trimmed non-empty, length 1–64 | `INVALID_REPLACEMENT` |

Rules are validated on save and again when decrypting a vault; an invalid rule
set is treated as `corrupt` (no rules applied, Privacy shows the corrupt state
with reset only).

### Matching semantics

Applied per rule in list order; each rule's output is the next rule's input.
All replacements are literal strings (use a function replacer in JS so `$`
characters are not interpreted).

| `match` | Test / replacement behaviour | Case handling |
| ------- | ---------------------------- | ------------- |
| `word` | Whole word/phrase: escaped pattern surrounded by `(?<![\p{L}\p{N}])` / `(?![\p{L}\p{N}])` (`u` flag); replace every match | case-insensitive unless `caseSensitive` |
| `contains` | Escaped literal substring; replace every occurrence | case-insensitive unless `caseSensitive` |
| `starts_with` | Anchored at `^`; replace the leading match | case-insensitive unless `caseSensitive` |
| `ends_with` | Anchored at `$`; replace the trailing match | case-insensitive unless `caseSensitive` |
| `equals` | Whole title equals pattern → replace entire title | case-insensitive unless `caseSensitive` |
| `regex` | `new RegExp(pattern, flagsWithG)`; replace every match | governed by `flags` (default `i`; empty string = case-sensitive); `caseSensitive` ignored |

- Title input is the trimmed title string (same trimming the importer/005 apply).
- For literal modes the UI trims the pattern before saving; regex patterns are
  stored as typed (leading/trailing spaces preserved).
- `g` and `y` are rejected because `g` is added internally for replace and `y`
  is stateful; allowed flags are `i`, `m`, `s`, `u`.
- Replacement may change the title length; if the result is > 512 chars or
  whitespace-only, the normal server validations apply (`TITLE_TOO_LONG` /
  `MISSING_TITLE` on import rows or 422 on `update-titles`).
- Examples:
  - `word`, `"John Smith"`, `false`, `"***"`: `"Payment John Smith ref"` →
    `"Payment *** ref"`.
  - `contains`, `"ACME"`, `false`, `"###"`: `"ACME Corp ACME"` →
    `"### Corp ###"`.
  - `regex`, `"\\b\\d{10,}\\b"`, `flags: "i"`, `"[redacted]"`:
    `"Card 123456789012"` → `"Card [redacted]"`.

### Applying during import (`js/util/csv-scrub.js`)

`scrubTitleColumn(content, { delimiter, headerRow, titleIndex, redactTitle })`:

- Tokenises `content` with the same rules as `001` (quoted fields, `""`
  escapes, `\r\n`/`\n`/`\r`, leading BOM stripped, blank records skipped and
  not numbered; record numbers are 1-based over non-blank records).
- Excludes the record whose 1-based number equals `headerRow` (when non-null)
  from data records; all other non-blank records are data records.
- For each data record, replaces cell `titleIndex` with
  `redactTitle(cell)`; every other cell/header cell is unchanged.
- Reserialises records with the same delimiter: quote a cell only when it
  contains the delimiter, `"`, `\r`, or `\n` (doubling internal `"`); otherwise
  emit the raw cell value. Records are joined with `\n`, with a trailing `\n`
  when the original ended with a newline (server parsing is agnostic).
- Parsed cell values of all non-title cells are identical to the original; the
  title cell holds the redacted value. If there are no rules, the caller sends
  the original content unchanged.

### Applying to existing transactions

The Privacy view fetches all transactions (`limit: 200`, paginated), computes
`redactTitle` for each `title`, and builds `{ id, title }` updates for changed
rows only. Server-side `POST /api/transactions/update-titles` handles
fingerprint/rule-tag recomputation. No plaintext patterns or non-redacted
content are sent by the scrub.

## UI spec

### Route, nav & shell

- Add `#/privacy` route in `js/router.js` (`ROUTES` before `#/reports`/`#/`),
  topbar title `Privacy`, active nav key `privacy`.
- Add a 6th sidebar item in `NAV_ITEMS`:
  `{ key: 'privacy', label: 'Privacy', href: '#/privacy', icon: 'privacy' }`.
  This supersedes `006`'s “5 nav links” contract; update the 006 test and
  `docs/requirements/006-ui-refresh.md` revision note.
- Add `privacy` to `js/util/icons.js` (`ICON_NAMES` + sprite symbol
  `icon-privacy`: a shield/lock-style inline SVG using the same stroke rules).

### Privacy view (`js/views/privacy.js`, `templates/privacy.hbs`)

Root `<div id="privacy-view" class="app-content">` with `#privacy-alert`, an
info admonition card (`#privacy-info-admonition`) above the ONE rules card
(`#redaction-rules-card`), and `#privacy-modals`. The former `#scrub-card`
(Existing transactions) is **removed**; its action moves into the rules card
head, left of New rule, matching the Rules page (`#reapply-button` +
`#new-rule` in `templates/rules-list.hbs`).

- **View root spacing (009.4):** `class="app-content"` gives `#privacy-view` the
  shared flex-column stack gap (`1.25rem`; `0.9rem` at `≤767.98px`), with the
  empty `#privacy-alert` slot as first child — matching multi-root views
  (Tags/Rules/Reports) direct children of `#app.app-content`. Spacing between
  the page title and the first card, and between `#privacy-info-admonition` and
  `#redaction-rules-card`, is the standard gap; no ad-hoc margins.
- **No transactional static alerts (009.4):** `state.info` is removed. The
  scrub no-match message (`No transaction titles match the redaction rules.`),
  scrub fetch failure, reorder save failure and other action errors are shown
  as **toasts** via `util/toast.js` (`#toast-container .toast-body`) only — not
  in `#privacy-alert` / admonitions. `#privacy-alert` remains the page-level
  load-error slot (e.g. vault metadata fetch failure), rendered only on such
  errors. Modal/field errors stay inline in the modal.

**Info admonition (shown for `ready` and `empty`):** its own standalone
full-colour card above the rules card, using the style-guide admonition pattern
(`.app-admonition.app-admonition--info`, no white wrapper, no nested alert):

```html
<section class="app-admonition app-admonition--info" id="privacy-info-admonition">
  <p class="mb-0">Rules are <strong>encrypted with your account password</strong> before being stored. <strong>Sanitize existing titles</strong> applies the rules to stored titles after a preview.</p>
</section>
```

(The paragraph is removed from inside `#redaction-rules-card`.) Not rendered
while locked/corrupt (those cards are the only thing visible).

**When `vault === 'ready'` or `'empty'`** (rules card):

```html
<section class="app-card" id="redaction-rules-card">
  <div class="app-card-head">
    <h2 class="app-card-title">Redaction rules</h2>
    <div class="app-toolbar">
      <button type="button" class="btn btn-sm btn-outline-secondary" id="scrub-existing-button"{{#if scrubDisabled}} disabled{{/if}}>Sanitize existing titles</button>
      <button type="button" class="btn btn-sm btn-primary" id="new-redaction-rule">New rule</button>
    </div>
  </div>
  <div class="table-responsive">
    <table class="table table-hover align-middle" id="redaction-rules-table">
      <thead><tr><th>Match</th><th>Pattern</th><th>Replacement</th><th class="text-end">Actions</th></tr></thead>
      <tbody>
        <!-- per rule: tr[data-redaction-rule-id]; max 50 rows (page slice) -->
      </tbody>
    </table>
  </div>
  {{#if total}}{{> pagination}}{{/if}}
</section>
```

- Rule row:
  - Match cell: `<code>{{match}}</code>` plus `/{{flags}}` for regex.
  - Pattern cell: `<span data-redaction-pattern>{{pattern}}</span>` — the
    plaintext pattern is always shown while the vault is unlocked. **No
    mask, no Show/Hide toggle, no `revealed` state.**
  - Replacement cell: `<code>{{replacement}}</code>`.
  - Actions cell: one `.btn-group.btn-group-sm` with Up (`data-action="up"`,
    disabled at global first), Down (`data-action="down"`, disabled at global
    last), Edit (`data-action="edit"`), Delete (`data-action="delete"`,
    `btn btn-sm btn-outline-danger`); non-destructive buttons
    `btn btn-sm btn-outline-secondary`.
- Empty body row (`No redaction rules yet.`) when the rule array is empty;
  no pagination footer when total is 0.
- **Pagination:** client-side using `js/util/pagination.js` + `hbs!templates/partials/pagination`
  after `.table-responsive`: 50 rows per page, text `pageStart–pageEnd of
  total`, `#page-prev`/`#page-next` (disabled per `hasPrev`/`hasNext`), offset
  clamped after delete, no API request on page change. Up/Down operate on the
  full rules array and keep the page offset; boundaries are global
  (`isFirst`/`isLast` from global index).
- **`#scrub-existing-button` state:** exists only in this card; disabled when
  the rules array is empty (`vault === 'empty'` or `rules.length === 0`) or
  `scrub.busy`. Clicking with rules performs the scrub diff flow.
- **`#new-redaction-rule` state:** enabled for `ready` and `empty`.
  - `ready`: opens the blank rule form directly (one modal).
  - `empty` (no vault): opens `#vault-password-modal` (create mode) **first**;
    after password verification + derived key caching and closing that modal,
    opens the blank rule form. Never both modals at once.
- **Empty (`vault === 'empty'`):** empty table `No redaction rules yet.`,
  `#new-redaction-rule` enabled, `#scrub-existing-button` disabled, no locked/
  corrupt cards.

**When `vault === 'locked'`:** render **only** the standalone full-yellow
admonition card — the info admonition and rules card are NOT in the DOM (no
rules table, no New rule, no Sanitize button, no Reset button). The card itself
is yellow (`.app-admonition.app-admonition--warning`, **no white `.app-card`
wrapper and no nested `.alert`**):

```html
<section class="app-admonition app-admonition--warning" id="vault-locked-card">
  <div id="vault-locked-alert">
    <p class="mb-2"><strong>Vault locked.</strong> Your redaction rules are stored in a private vault that only you can access. <strong>Reloading the page locks the vault.</strong></p>
    <button type="button" class="btn btn-sm btn-primary" id="unlock-vault-button">Unlock</button>
  </div>
</section>
```

- No password prompt opens automatically on mount. `#unlock-vault-button` opens
  `#vault-password-modal` (unlock mode); on success the card is replaced by the
  info admonition + rules card with plaintext patterns visible. Wrong password
  stays in the modal with `Incorrect password.`. No `#reset-vault-button` in
  this state. Bold `<strong>` is limited to short key phrases (never the whole
  paragraph).

**When `vault === 'corrupt'`:** render **only** the standalone danger
admonition card `#vault-corrupt-card`
(`.app-admonition.app-admonition--danger`, red/danger soft background; no white
wrapper) with `#vault-corrupt-alert`:
“<strong>Vault damaged.</strong> Your redaction rules cannot be unlocked and
must be reset.” + `#reset-vault-button` (`btn btn-sm btn-outline-danger`,
`Delete encrypted rules`). No Unlock, no info/rules card, no New rule/Sanitize.
Reset opens `#redaction-reset-modal`.

### Vault unlock / protect modal (`templates/vault-password-modal.hbs`)

Modal `#vault-password-modal`, `modal-dialog modal-dialog-centered`:

- Title `#vault-password-title`: `Unlock redaction rules` (mode unlock) or
  `Protect redaction rules` (mode create).
- Copy: unlock → “Enter your account password to decrypt your redaction rules
  for this page.”; create → “Enter your account password to encrypt your
  redaction rules.”
- `#vault-password-input` (`.form-control`, `type="password"`, `autocomplete="current-password"`),
  label `Account password`.
- `#vault-password-error` alert region (`.alert.alert-danger`, hidden when
  empty); `#vault-password-submit` (`btn btn-primary`, text `Unlock`),
  `#vault-password-cancel` (`btn btn-secondary`).
- Submit:
  - unlock mode → `vault.unlock(password)`; success closes the modal, clears
    the input, updates state to `ready`/rules, renders the rules card with
    plaintext patterns, and on Import renders the wizard in place; wrong
    password shows `Incorrect password.` in `#vault-password-error`, clears the
    input, keeps the modal open; corrupt payload closes the modal and shows the
    corrupt card.
  - create mode → `api.session.verify({ password })` then
    `vault.prepareCreate(password)` (generate salt + derive + cache pending key,
    no PUT); wrong password (`401 INVALID_PASSWORD`) shows `Incorrect password.`
    and creates nothing; other errors show `error.message`; success closes the
    password modal first and then opens the blank `#redaction-rule-modal` (one
    modal at a time).
  - While busy the submit button is disabled with a `spinner-border-sm`.
  - Cancel closes the modal with no request; in create mode it drops the pending
    key and does not open the rule form.
- Closing the modal always clears `#vault-password-input` and any error.

### Redaction rule modal (`templates/redaction-rule-form.hbs`)

Modal `#redaction-rule-modal`, `modal-dialog modal-dialog-centered`:

- `#redaction-match` `<select>`: `Word / phrase` (`word`), `Contains`
  (`contains`), `Starts with` (`starts_with`), `Ends with` (`ends_with`),
  `Equals` (`equals`), `Regex` (`regex`).
- `#redaction-pattern` text input (`maxlength="256"`), label `Pattern`.
- `#redaction-flags` text input (`maxlength="4"`, placeholder `i`) shown only
  when `match === 'regex'`; label `Regex flags (i, m, s, u)`; default `i`.
- `#redaction-case-sensitive` checkbox shown only for non-regex matches; label
  `Case sensitive`.
- `#redaction-replacement` text input (`maxlength="64"`), default `***`, label
  `Replace with`; helper text `Use ***, ###, or custom text`.
- `#redaction-error` alert region; `#redaction-rule-save` (`btn btn-primary`)
  and `#redaction-rule-cancel` (`btn btn-secondary`).
- Changing `#redaction-match` toggles the flags vs case-sensitive controls.
- Save: validate via `util/redaction.js`; on error show message in
  `#redaction-error` and no API call. On success build/update rule:
  - vault `empty` with a prepared pending key (from the create-mode password
    modal opened by New rule) → `vault.save(nextRules)` encrypts and PUTs the
    initial vault, closes the rule modal, state becomes `ready`, refresh list,
    toast `Redaction rule saved` (or `Redaction rule updated`).
  - vault `ready` → `vault.save(nextRules)` with the cached key, close, refresh
    list, toast.
  - If `save` finds the rules array empty after a delete, `vault.removeEmpty()`
    / `api.redactionRules.delete()` is used (handled by the delete flow).
  - On save failure keep the rule modal open and show the error in
    `#redaction-error` (no toast). Saving never opens another modal.

### Delete / reset / scrub-preview modals

- `templates/vault-password-modal.hbs`: see §Vault unlock / protect modal
  (reused for unlock and vault creation; no separate modal).

- `templates/redaction-delete-modal.hbs`: `#redaction-delete-modal` with
  `#redaction-delete-text` = `Delete this redaction rule? This cannot be undone.`,
  `#redaction-delete-confirm` (`btn btn-danger`), `#redaction-delete-cancel`
  (`btn btn-secondary`).
- `templates/redaction-reset-modal.hbs`: `#redaction-reset-modal` with text
  `Delete the encrypted redaction rules? They cannot be recovered.`,
  `#redaction-reset-confirm` (`btn btn-danger`), `#redaction-reset-cancel`.
- `templates/scrub-preview-modal.hbs`: `#scrub-preview-modal` with
  `#scrub-count`, warning text, `#scrub-preview-alert`, a sample table
  `#scrub-preview-rows` (up to 10 rows: ID, current title, redacted title;
  each truncated to 120 chars; caption/note `Showing first 10 of N` when
  `changes.length > 10`), `#scrub-cancel-button` (`btn btn-secondary`),
  `#scrub-confirm-button` (`btn btn-danger`), and spinner while busy. The
  modal sample is intentionally NOT paginated (rules table is the only
  paginated table in this view).

### Import wizard changes (`views/import.js`)

- **View root & spacing (009.5):** every Import render state (loading, locked,
  corrupt, wizard) puts its content inside ONE page-stack root:
  ```html
  <div id="import-view" class="app-import app-content">
    <div id="import-alert"></div>   <!-- empty alert slot, ALWAYS first child -->
    <!-- state content: stepper + #import-step, OR locked/corrupt admonition -->
    <div id="import-modals"></div>  <!-- modals last -->
  </div>
  ```
  The wizard's stepper and `#import-step` are direct children of this root
  (the old `#import-alert` that sat between stepper and step moves to the top
  slot — still one `#import-alert` id). The `#app > .app-import` contract from
  `006` is preserved (`app-import` stays on the root alongside `app-content`);
  `.app-content` supplies the shared `1.25rem` gap (`0.9rem` mobile). This
  matches Privacy's `#privacy-view.app-content` + `#privacy-alert` first-child
  structure, giving the same title→first-content gap and inter-card gap; no
  per-view margins.
- State additions: `content` (decoded original CSV in memory), `scrubbedContent`
  (derived, `null` if not needed/stale), `redactionRules` (in-memory decrypted
  rules), `vaultGate` (`'loading' | 'empty' | 'ready' | 'locked' | 'corrupt'`).
  The unlock password form lives in `#vault-password-modal` (same modal/template
  and ids as Privacy), not inline in the view.
- **Mount:** call `vault.load()` (metadata only; if already loaded/ready use
  cache). While loading render a centered `.spinner-border` (or preserve the
  current wizard state if already in progress). If `locked` → render only the
  admonition card below; if `corrupt` → render only the corrupt admonition card;
  if `empty` or `ready` → render the normal wizard (load saved `state`; if none,
  File step).
- **Locked card (`vaultGate === 'locked'`):** standalone full-yellow admonition
  card, identical pattern to Privacy (no white `.app-card` wrapper, no nested
  `.alert`, no inline input):
  ```html
  <section class="app-admonition app-admonition--warning" id="import-vault-locked-card">
    <div id="import-vault-locked-alert">
      <p class="mb-2"><strong>Vault locked.</strong> Your redaction rules are <strong>required to import</strong> transactions and are stored in a private vault that only you can access. <strong>Reloading the page locks the vault.</strong></p>
      <button type="button" class="btn btn-sm btn-primary" id="import-unlock-button">Unlock</button>
    </div>
  </section>
  ```
  No file drop, no wizard step, no preview, no `preview`/`commit` request until
  unlocked. Clicking `#import-unlock-button` opens the shared
  `#vault-password-modal` (unlock mode; rendered in the import view container or
  a modal container in its template). Submit calls `vault.unlock(password)`:
  success closes the modal, clears the card and renders the wizard in place
  with the unlocked rules (if the user had wizard state in memory before a
  session expiry, restore it); wrong password shows `Incorrect password.` in
  `#vault-password-error` inside the modal; corrupt payload closes the modal
  and renders the corrupt card. No skip / continue unredacted option; no form
  outside a modal.
- **Corrupt card (`vaultGate === 'corrupt'`):** standalone danger admonition
  card `#import-vault-corrupt-card` (`.app-admonition.app-admonition--danger`,
  `#import-vault-corrupt-alert`): “<strong>Vault damaged.</strong> Your
  redaction rules cannot be unlocked. Reset them on the Privacy page before
  importing.” + `<a class="btn btn-sm btn-outline-danger" href="#/privacy"
  id="import-vault-privacy-link">Go to Privacy</a>`. No wizard/unlock/form.
- On `handleFile`: store `state.content = read.content`; call
  `api.imports.create({ filename, content, encoding })`; use
  `state.redactionRules = vault.getRules()`; do not persist content anywhere.
- `ensureHeaderCells(record)`: `api.imports.record({ id, record, content:
  state.scrubbedContent || state.content })`.
- Before preview/commit: if rules are non-empty and mapping is complete,
  compute `state.scrubbedContent` via `scrubTitleColumn(state.content, {
  delimiter: state.options.delimiter, headerRow: state.options.headerRow,
  titleIndex: state.options.mapping.title, redactTitle: (cell) =>
  redaction.redactTitle(cell, state.redactionRules) })`; otherwise
  `state.scrubbedContent = state.content`.
- `api.imports.preview({ id, content: state.scrubbedContent, options, limit: 50,
  offset: 0 })`; `api.imports.commit({ id, content: state.scrubbedContent,
  options })`.
- If `vault.getState()` becomes `locked`/`corrupt` mid-wizard (logout/session
  expiry), abort the pending preview/commit and switch to the gate card;
  re-unlocking returns to the wizard (memory state kept while mounted).
- Clear `state.content = null; state.scrubbedContent = null` on successful
  commit (after storing result), `resetState()`, `startOverHandler`, and
  discard-confirm discard. Keep them during navigation-away-keep so the user
  can return and continue (existing staged-batch guard).
- `hasStagedBatch()` semantics unchanged (based on `importId`/step).

### `js/components/redaction-vault.js`

Responsibilities (in-memory only; **no browser storage**):

- `load(force)`: call `api.redactionRules.get()`; if `exists === false` →
  `{ state: 'empty', rules: [] }`; if a row exists with `version !== 2`
  (legacy v1) → `{ state: 'corrupt', rules: [] }`; if `cache` already holds
  the derived `CryptoKey` + matching salt/iv meta + rules → `{ state: 'ready',
  rules }` (no re-decrypt); otherwise store the envelope meta (`salt`,
  `iterations`, `iv`, `ciphertext`, etc.) in memory and return `{ state:
  'locked', rules: [] }`. `cache.inFlight` coalesces concurrent loads.
- `unlock(password)`: requires a locked/ready meta; call
  `crypto.deriveKey(password, meta.salt, meta.iterations)` → non-extractable
  `CryptoKey`; `crypto.decryptJson({ iv, ciphertext }, key)`; validate payload
  `{ version: 2, rules }` and every rule (`validateRule`, unique ids). On
  success set cache `{ state:'ready', key, rules, meta }` and return rules. On
  decrypt failure (wrong password/tamper) reject with
  `{ code: 'UNLOCK_FAILED', message: 'Incorrect password.' }` and keep the
  cache `locked`; on invalid plaintext payload set cache `corrupt` and reject
  `{ code: 'VAULT_CORRUPT', ... }`.
- `autoUnlock(password)`: called by `views/auth.js` after a successful login
  (or setup) with the just-typed password. Lazily loads vault metadata
  (`api.redactionRules.get()`); if a v2 vault exists, derives/decrypts with
  `password` and caches `ready` (rules/key/meta). Password is never stored on
  the module, never written to storage, never sent elsewhere. Errors (wrong
  password/corrupt) leave state `locked`/`corrupt` and resolve (never reject
  into the login flow).
- `prepareCreate(password)`: only when no vault exists / pending create: call
  `api.session.verify({ password })` (errors propagate as-is, e.g.
  `INVALID_PASSWORD`), generate a random 16-byte salt
  (`crypto.generateSalt()`), derive the key, cache `{ pendingCreate: true, key,
  salt, iterations }` in memory **without PUT**. Throws `CRYPTO_UNAVAILABLE`
  when WebCrypto is missing. `cancelCreate()` clears the pending key.
- `save(rules)`: validate all rules; require cached key (+ salted meta or
  pending create). If `rules.length === 0`, delegate to reset/delete the vault
  row instead of saving an empty blob (caller delete flow can also call
  `reset()`). Otherwise encrypt `{ version: 2, rules }` with the cached key and
  a fresh IV; use the existing `metaSalt`/`metaIterations` or the pending
  create salt/iterations; PUT `{ version: 2, alg: 'AES-GCM', kdf:
  'PBKDF2-SHA-256', iterations: 600000, salt, iv, ciphertext }`; on success
  cache `ready` (rules, meta, key, pendingCreate false). If no key is cached
  reject `{ code: 'VAULT_LOCKED', message: 'Unlock redaction rules first.' }`.
- `reset()`: `api.redactionRules.delete()`, clear memory cache (key/rules/meta),
  state `empty`.
- `clearMemory()`: clear key/rules/envelope cache/pending create; if a vault
  existed set state `locked` (used on logout/session expiry; the next `load()`
  re-fetches metadata).
- `getRules()` → cached rules or `[]`; `getState()` → state; `isUnlocked()` →
  `cache.state === 'ready' && !!cache.key`; `getMeta()` → non-secret meta.
- On module load, attempt `localStorage.removeItem('buujai.redaction.key.v1')`
  in a try/catch (legacy cleanup only; never read it).
- All derive/encrypt/decrypt/base64 helpers live in `js/util/crypto.js` so
  they are testable with WebCrypto/Bun. No key, password, or rule plaintext is
  ever written to localStorage/sessionStorage.

### RequireJS modules & client state

| Module | Responsibility |
| ------ | -------------- |
| `js/util/crypto.js` | WebCrypto helpers: base64 ↔ bytes, `generateSalt`, `deriveKey(password, salt, iterations)` (PBKDF2-SHA-256 → non-extractable AES-256-GCM `CryptoKey`), `encryptJson(value, key)`, `decryptJson(envelope, key)`, `randomIv`, `isAvailable`; constants `PBKDF2_ITERATIONS = 600000`, `SALT_BYTES = 16`, `IV_BYTES = 12`, `KEY_BYTES = 32`. |
| `js/util/redaction.js` | Rule validation + `compileRule`/`redactTitle(title, rules)` with match modes, flags, literal replacement. |
| `js/util/csv-scrub.js` | Tokenise/serialize CSV preserving structure and scrub one column with `redactTitle`. |
| `js/components/redaction-vault.js` | In-memory derived key + `autoUnlock`/`prepareCreate`/`save`/`reset`/`clearMemory` via `api.redactionRules` and `api.session.verify`; no browser storage. |
| `js/views/privacy.js` | Privacy view controller: vault states, warning cards (locked/corrupt only), unlock password modal, paginated rules table with plaintext patterns, CRUD/reorder (delete-last deletes vault), existing-transactions diff/scrub flow. |
| `js/views/import.js` | Import view gating (locked/corrupt cards, no wizard until unlocked), in-memory content, scrubbed content, rules, updated `api.imports` payloads, memory clearing. |
| `js/api.js` | Add `redactionRules.{get,save,delete}` (7-field save payload), `session.verify`, `transactions.updateTitles`; update `imports.preview/commit/record` to accept `content`; keep `imports.create` unchanged. |
| `js/views/auth.js` | Call `vault.autoUnlock(password)` after successful login/setup (with the typed password, not stored) before navigating; logout/session-expiry paths keep `vault.clearMemory()`. |
| `js/router.js`, `js/util/icons.js` | `#/privacy` route, 6th nav item, `icon-privacy`; clear vault memory on logout and session expiry (`UNAUTHENTICATED`). |
| `templates/privacy.hbs`, `templates/import.hbs`, `templates/import-vault-locked.hbs`, `templates/import-vault-corrupt.hbs`, `templates/vault-password-modal.hbs`, `partials/pagination.hbs` | `#privacy-info-admonition` (`.app-admonition--info`), rules card with scrub button left of New rule, standalone locked/corrupt admonition cards (`.app-admonition--warning|--danger`), pagination footer, shared unlock/create password modal; import locked/corrupt admonition cards (dedicated templates rendered by `views/import.js`) with Unlock opening the shared modal. |
| `src/client/css/app.css` + `docs/style-guide.md` | Admonition card classes/tokens: `.app-admonition`, `.app-admonition--info`, `.app-admonition--warning`, `.app-admonition--danger` (standalone full-colour card, no white wrapper); bold key phrases only. Applied to Privacy/Import now. |

Client state (`views/privacy.js`):

```js
{
  vault: 'loading' | 'empty' | 'ready' | 'locked' | 'corrupt',
  meta: null,                   // non-secret vault params when one exists
  rules: [],                    // decrypted in memory only (full list)
  pageOffset: 0,                // pagination offset (50/page)
  editing: null,                // rule object being edited, or null
  pendingDelete: null,
  unlock: { mode: null, busy: false, error: null }, // 'unlock' | 'create'
  scrub: { busy: false, changes: [], truncated: false }, // client diff
  busy: false,
  error: null,
  info: null
}
```

### Bootstrap 5 components & style

- Cards/headers/toolbars/row-action groups per `docs/style-guide.md`
  (`.app-card`, `.app-card-head`, `.btn-group.btn-group-sm`, secondary/danger
  outlines, modals `modal-dialog-centered`, toasts via `util/toast.js`).
- Patterns are plain text inside `<span data-redaction-pattern>` while
  unlocked (no bullets, no Show/Hide link).
- Locked/corrupt warning cards are their own `.app-card` wrapping an
  `.alert.alert-warning` (Privacy and Import); they replace the whole view's
  content while gated.
- Modal forms use `.form-select`/`.form-control`/`.form-check`; errors in
  `.alert.alert-danger` inside the modal/card; scrub busy uses
  `spinner-border spinner-border-sm` inside the confirm button.
- Privacy card text uses muted small copy; no new colors/tokens.
- **Never stack modals:** the unlock/create password modal must be closed before
  the rule form, delete modal, or reset modal is shown; no action opens a second
  modal while one is visible.

### Events

| Event | Handler |
| ----- | ------- |
| `click` `#new-redaction-rule` | `ready` → open blank rule modal; `empty` → open `#vault-password-modal` (create mode); on success close it, then open blank rule modal (single modal at a time); button not rendered when locked/corrupt/loading |
| `click` `#unlock-vault-button` | open `#vault-password-modal` (unlock mode) |
| `click` `#vault-password-submit` | mode unlock → `vault.unlock(password)` → render rules card/wizard; mode create → `vault.prepareCreate(password)` → close modal → open rule modal; wrong password `Incorrect password.` in `#vault-password-error` |
| `click` `#vault-password-cancel` | close modal, clear input/error, cancel pending create, no request, no second modal |
| `click` `#reset-vault-button` (corrupt card or reset modal) | open reset modal; confirm `vault.reset()` (DELETE vault + clear memory), return to empty state |
| `change` `#redaction-match` | toggle flags vs case-sensitive fields |
| `click` `#redaction-rule-save` | validate → `vault.save` → PUT (initial or update) → refresh list + toast; error in `#redaction-error`; deleting last rule handled in delete |
| `click` `#redaction-rule-cancel` | close modal, drop pending create key if first vault, no request |
| `click` `[data-action="edit"]` | open rule modal prefilled with plaintext pattern |
| `click` `[data-action="up"]` / `down` | swap in full rules array (global order), re-encrypt+PUT, refresh list keeping/clamping `pageOffset` |
| `click` `[data-action="delete"]` | open delete modal; confirm removes rule; if rules remain re-encrypt+PUT, else `DELETE /api/redaction-rules` + clear memory → empty state; clamp page offset; toast `Redaction rule deleted` |
| `click` `#page-prev` / `#page-next` (privacy) | change `pageOffset` by 50 and re-render page slice; no API request |
| `click` `#scrub-existing-button` | fetch all transaction pages, compute diff; if 0 show empty message; else open scrub preview modal |
| `click` `#scrub-cancel-button` | close scrub modal, drop diff, no request |
| `click` `#scrub-confirm-button` | send `POST /api/transactions/update-titles` in chunks ≤ 500, toast, close |
| `drop`/file input in import wizard | read file → memory content → `imports.create`; subsequent calls send content |
| `click` `#import-unlock-button` | open shared `#vault-password-modal` (unlock mode); submit runs `vault.unlock(password)` → close modal, render import wizard in place; wrong password `Incorrect password.` in `#vault-password-error` |
| option/mapping change in import wizard | recompute scrubbed content; debounced preview sends `content` |
| commit success in import wizard | clear in-memory `content`/`scrubbedContent`; show result |
| login/setup success in auth view | call `vault.autoUnlock(password)` before navigating (password not stored/sent elsewhere) |
| logout (account menu / session expiry) | call `vault.clearMemory()` |

## Edge cases

- **No vault / no rules** — imports proceed unredacted with no password prompt;
  scrubbing disabled; privacy list empty; no locked cards.
- **Locked vault** — a vault exists but the derived key is not in JS memory
  (page reload with valid session, or wrong-password attempt). No password
  prompt on page load. **Privacy** renders only the standalone full-yellow
  `#vault-locked-card` (private vault + reload copy, `#unlock-vault-button`; no
  info note/rules card/table, no New rule/Sanitize, no reset button).
  **Import** renders only the standalone full-yellow
  `#import-vault-locked-card` (same style, copy says rules are **required to
  import** + Unlock button; no inline password field, no file
  drop/wizard/preview and no unredacted/skip path until unlocked). Unlocking on
  both pages uses the modal `#vault-password-modal` (forms live in modals).
  **Transactions, Reports, Tags and Rules stay usable** while the vault is
  locked. Never crashes the app.
- **Wrong password** — `vault.unlock`/decryption fails → `Incorrect password.`
  in `#vault-password-error` in `#vault-password-modal` (both Privacy and
  Import); state stays `locked`; input cleared; retry (reset is not offered
  while merely locked). Creating the first vault verifies the password via
  `POST /api/session/verify` before deriving a key.
- **Auto-unlock on login** — successful login/setup calls
  `vault.autoUnlock(password)`; if a vault exists it becomes `ready` without a
  prompt, so Privacy shows rules with plaintext patterns and Import shows the
  wizard. A reload (session still valid) has no password to derive from →
  `locked` until unlocked or until logging out and back in. `clearMemory()` runs
  on logout/session expiry.
- **Corrupt vault** — AES-GCM decryption succeeds but the plaintext JSON/rules
  fail validation, or the row is a legacy `version: 1` blob → state `corrupt`;
  Privacy renders only the full-danger admonition card `#vault-corrupt-card`
  (reset only); Import renders only the full-danger admonition card
  `#import-vault-corrupt-card` (no wizard/unlock; link to Privacy).
- **Key loss / forgotten password** — derived from the account password with no
  recovery; reset (available for corrupt state) deletes the vault and memory
  cache. Clearing browser site data loses nothing secret (no key was stored);
  the user can still unlock on any browser with the password.
- **Legacy vault (`version: 1`)** — startup migration drops/recreates the
  table (or client treats a v1 payload as `corrupt`); old random-key vaults
  must be reset. Legacy `buujai.redaction.key.v1` is deleted from localStorage
  and never read.
- **Deleting the last rule** — calls `DELETE /api/redaction-rules`, clears
  memory, returns to `empty`; the vault row no longer exists, so Privacy shows
  the empty rules card and Import is ungated.
- **No stacked modals** — only one modal may be open at a time: the password
  modal closes before the rule form opens (first-vault flow); edit/delete/
  reset are single modals; Import unlocks through the same password modal, not
  an inline form (all forms live in modals).
- **Admonition cards** — locked/corrupt/info states use `.app-admonition`
  standalone full-colour cards (yellow warning, red danger, blue info) with no
  white `.app-card` wrapper and no nested `.alert`; short `<strong>` key phrases
  only, never whole sentences. Applied on Privacy + Import now; other views
  still use their existing `.alert`s (future migration per style guide).
- **WebCrypto unavailable** — e.g. non-secure context: show an error on Privacy
  when trying to prepare/save (`#privacy-alert` / `#redaction-error` /
  `#vault-password-error`) or unlock; do not store plaintext or fall back to an
  unencrypted format.
- **Rule order** — sequential; `word` vs `contains` overlap depends on order;
  `Up`/`Down` actions make order explicit. Replacements are literal (`$` not
  special). Pagination never changes application order: `Up`/`Down` operate on
  the full rules array across page boundaries.
- **Pagination** — `#redaction-rules-table` shows 50 rows per page (shared
  `partials/pagination.hbs`); footer hidden when total is 0; deleting the last
  rule on the last page clamps to the previous page; page changes make no API
  request. The scrub preview modal remains a capped 10-row sample and is not
  paginated.
- **Single-card Privacy layout (when unlocked)** — `#scrub-existing-button` sits
  left of `#new-redaction-rule` in `#redaction-rules-card`; there is no
  `#scrub-card`. Order in the DOM/`.app-toolbar` is scrub button then New rule
  (same pattern as `#reapply-button` then `#new-rule`). When locked/corrupt only
  their warning card is in the DOM.
- **Plaintext patterns** — while the vault is `ready`, `[data-redaction-pattern]`
  contains the pattern text directly; there is no `••••••` mask, no `Show`/`Hide`
  button, and no `data-action="reveal"`. Locked/corrupt render no rows at all.
- **Pattern/word boundaries** — `word` uses Unicode letter/number boundaries;
  `"John"` does not match `"Johnson"`; `"John Smith"` matches as a phrase.
- **Empty pattern / invalid regex / unsupported flags / bad replacement** —
  client validation blocks save with the specific message; no API call.
- **Empty match result / over-long result** — replacement text is non-empty and
  ≤ 64 chars, but if the resulting title exceeds 512 chars or trims to empty
  the server's existing validation rejects the row (`TITLE_TOO_LONG` /
  `MISSING_TITLE` in import preview/commit; `422` in `update-titles`).
- **Title keyword appears in other CSV columns** — not redacted (title-only
  scope); preview `raw` cells for other columns still show original values in
  the browser. Raw CSV is never stored server-side.
- **Raw content in transit** — `POST /api/imports` still receives original
  content to detect structure; `preview`/`commit` receive the scrubbed content
  (so original title cells are not re-sent). Server never writes content to DB
  or disk; see §Open questions if zero server exposure is required.
- **Huge files** — `MAX_UPLOAD_BYTES` still enforced on every content-bearing
  request; client-side scrubbing runs only when mapping is complete and rules
  exist; preview remains paginated.
- **Wizard reload/navigation** — in-memory content lost on reload → user picks
  file again; staged metadata batches remain listed until GC/discard; old
  `staged`/`failed` batches from legacy schema become `discarded` during
  migration.
- **Legacy `raw_content`** — migration clears all values for every status,
  drops/ignores the column, marks unusable staged/failed batches discarded, and
  runs `VACUUM` with `secure_delete = ON`; committed batch history/counts stay.
- **Scrub atomicity/chunking** — each `update-titles` request is atomic and
  capped at 500 updates; if a later chunk fails, earlier chunks remain applied;
  the modal shows the error and can be retried.
- **Scrub + rule changes** — refetched titles are recomputed from the latest
  decrypted rules each time the scrub button is clicked; no server rule state.
- **Fingerprints/duplicates after redaction** — fingerprints are based on the
  redacted title, so re-importing the same scrubbed file still detects
  duplicates; two different original titles that redact to the same title share
  a fingerprint (non-unique index, duplicates allowed per `001`/`005`).
- **Manual tags** — scrub/update-titles never modifies `source='manual'` tags;
  `source='rule'` tags are re-evaluated from redacted titles.
- **`filename`** — unchanged from `001`; it may contain PII (e.g. a person's
  name in a downloaded statement filename). See §Open questions.
- **Multi-tab edits** — last write wins (single encrypted blob); no conflict
  detection.
- **`GET /api/imports/:id`** — returns metadata only; detection fields are
  `null`; clients cannot re-download raw CSV because it is never stored.
- **Session/CSRF** — all new endpoints are behind the `004` gate and origin
  check; unauthenticated calls get `401 UNAUTHENTICATED`.

## Acceptance criteria

Tag every criterion with its verification tier (`[unit]`, `[api]`, `[browser]`,
`[browser-manual]`). New/updated suites:
`tests/redaction.test.js`, `tests/redactionCrypto.test.js`,
`tests/csvScrub.test.js`, `tests/redactionRules.route.test.js`,
`tests/transactions.route.test.js`, `tests/imports.route.test.js`,
`tests/browser/privacy.ui.test.js`, `tests/browser/import.ui.test.js`,
`tests/browser/ui-refresh.ui.test.js`.

### Redaction engine (`[unit]` — `tests/redaction.test.js`)

- [ ] `[unit]` Given a `word` rule `"John Smith"` and title
      `"Payment John Smith ref"`, then `redactTitle` returns `"Payment *** ref"`;
      `"Johnson"` is unchanged for rule `"John"`.
- [ ] `[unit]` Given `contains` `"ACME"` (case-insensitive default), then
      `"ACME Corp ACME"` becomes `"### Corp ###"` with replacement `###`;
      `caseSensitive: true` leaves `"acme"` unchanged.
- [ ] `[unit]` Given `starts_with` `"POS "` and `ends_with` `" GmbH"`, then only
      the matching prefix/suffix is replaced.
- [ ] `[unit]` Given `equals` `"Lohn"` (case-insensitive), then `"Lohn"` →
      replacement and `"Lohn März"` is unchanged.
- [ ] `[unit]` Given `regex` pattern `"\\b\\d{10,}\\b"` flags `"i"`, then
      `"Card 123456789012"` → `"Card [redacted]"`; flags `""` are
      case-sensitive; `g`/`y` fail validation with `UNSUPPORTED_FLAG`.
- [ ] `[unit]` Given replacement text `"$&"` or `"$$"`, then it is inserted
      literally (not interpreted as a regex replacement pattern).
- [ ] `[unit]` Given two rules where rule 2 matches text produced by rule 1,
      then rule 2 sees and transforms rule 1's output (sequential order).
- [ ] `[unit]` Given invalid rules (bad match, empty/257-char pattern, invalid
      regex, 65-char/empty replacement, missing id), then `validateRule` returns
      the matching error code and no redaction is applied.
- [ ] `[unit]` Given title `"abc"` and a rule replacing it with 520 chars, then
      `redactTitle` returns the long string (server validation reports
      `TITLE_TOO_LONG` separately).

### Crypto & vault helpers (`[unit]` — `tests/redactionCrypto.test.js`)

- [ ] `[unit]` Given a password (`"correct horse battery staple"`) and a random
      16-byte salt, then `deriveKey` returns a non-extractable AES-GCM
      `CryptoKey` (`key.extractable === false`, `algorithm.length === 256`) and
      `PBKDF2_ITERATIONS === 600000`, `SALT_BYTES === 16`.
- [ ] `[unit]` Given the same password + salt + iterations, then deriving twice
      produces equivalent keys (`encryptJson` with one decrypts with the other);
      a different salt or different password produces a key that fails to
      decrypt (rejects with `UNLOCK_FAILED`/decrypt error).
- [ ] `[unit]` Given a derived key and a JSON vault, then
      `encryptJson`/`decryptJson` round-trips the exact object; ciphertext text
      and base64 envelope do not contain the plaintext keyword or password.
- [ ] `[unit]` Given the same JSON encrypted twice, then the IVs/ciphertexts
      differ (fresh random IV per save).
- [ ] `[unit]` Given a modified ciphertext, modified IV, or wrong key, then
      `decryptJson` rejects (AEAD tamper detection).

### CSV scrubber (`[unit]` — `tests/csvScrub.test.js`)

- [ ] `[unit]` Given a CSV with quoted fields/newlines/`""`, when scrubbed for
      the title column, then all non-title cells parse back identically and only
      the title cells are replaced.
- [ ] `[unit]` Given `headerRow = 2`, then record 2 (header) is not redacted;
      data records before/after it (record 1, 3, …) are redacted by their
      non-blank record numbers; blank records do not consume a number.
- [ ] `[unit]` Given a cell containing the delimiter/quote/newline, then the
      scrubbed output re-quotes it correctly so `001`'s parser reads the same
      cell value.
- [ ] `[unit]` Given no rules (empty identity redact), then scrubbed output is
      the original content unchanged.

### Backend vault API (`[api]` — `tests/redactionRules.route.test.js`)

- [ ] `[api]` Given no vault, then `GET /api/redaction-rules` returns `200`
      `{ data: { exists: false } }`.
- [ ] `[api]` Given a valid v2 encrypted blob (`version: 2`, `alg: 'AES-GCM'`,
      `kdf: 'PBKDF2-SHA-256'`, `iterations: 600000`, base64 16-byte `salt`,
      base64 12-byte `iv`, `ciphertext`), then `PUT /api/redaction-rules`
      returns `200` with `exists: true` and the same
      `kdf/iterations/salt/iv/ciphertext`, and a subsequent `GET` returns the
      blob; the database row and response contain no plaintext rule/pattern and
      no password/key.
- [ ] `[api]` Given a second `PUT`, then the vault is replaced and `updatedAt`
      advances; `createdAt` is preserved/not required.
- [ ] `[api]` Given `version: 1` (legacy) or `3`, `alg: 'none'`,
      `kdf: 'scrypt'`, `iterations` missing/99999/2000001/non-integer,
      `salt` wrong length/non-base64, non-base64 `iv`/`ciphertext`, unknown
      keys, missing fields, or ciphertext over 1 MiB, then `PUT` returns
      `413 VAULT_TOO_LARGE` / `422 INVALID_VAULT` and the stored vault is
      unchanged.
- [ ] `[api]` Given a legacy database with the old `redaction_vault` schema
      (missing `kdf`/`iterations`/`salt`) or a `version = 1` row, when startup
      migration runs, then the table is recreated empty and `GET` returns
      `{ exists: false }`.
- [ ] `[api]` Given `DELETE /api/redaction-rules`, then `204`; a repeated
      `DELETE` is also `204`; subsequent `GET` returns `exists: false`.
- [ ] `[api]` Given no session cookie, then `GET`/`PUT`/`DELETE`
      `/api/redaction-rules` return `401 UNAUTHENTICATED`.

### Session password verification (`[api]` — `tests/session.route.test.js`)

- [ ] `[api]` Given a valid session and the correct account password, then
      `POST /api/session/verify` returns `200 { data: { valid: true } }` and
      the existing session cookie still works (`GET /api/session` stays
      authenticated).
- [ ] `[api]` Given a valid session and a wrong password, then
      `POST /api/session/verify` returns `401 INVALID_PASSWORD` (not
      `UNAUTHENTICATED`) and does not delete the session.
- [ ] `[api]` Given no/invalid session cookie, then `POST /api/session/verify`
      returns `401 UNAUTHENTICATED`.
- [ ] `[api]` Given a missing/empty/non-string `password` or unknown key, then
      `POST /api/session/verify` returns `422 INVALID_PASSWORD`.

### Bulk title update (`[api]` — `tests/transactions.route.test.js`)

- [ ] `[api]` Given an existing transaction, when
      `POST /api/transactions/update-titles` with `{ updates: [{ id, title }] }`,
      then `200` with `updated: 1`, the title changes, and the fingerprint
      equals `001`'s `fingerprint(newValues)`.
- [ ] `[api]` Given a title change that starts/stops matching a tag rule, then
      rule tags are added/removed and `source='manual'` tags are preserved.
- [ ] `[api]` Given an update for a nonexistent id, then it is reported in
      `missingIds` and other updates still succeed.
- [ ] `[api]` Given invalid payloads (empty/501 updates, duplicate ids, extra
      keys, non-positive id, whitespace title, 513-char title), then
      `422 INVALID_UPDATES` / `MISSING_TITLE` / `TITLE_TOO_LONG` and no
      transaction changes.
- [ ] `[api]` Given no session cookie, then `401 UNAUTHENTICATED`.

### Import without raw-content persistence (`[api]` — `tests/imports.route.test.js`)

- [ ] `[api]` Given a committed import, then no `import_batches` row stores the
      CSV (`raw_content` column absent or `NULL`), and reading the DB contains no
      raw CSV text/metadata beyond expected columns.
- [ ] `[api]` Given `POST /api/imports/:id/preview` without `content`, then
      `422 INVALID_CONTENT`; with `content`, preview works and still returns
      the `001` shape.
- [ ] `[api]` Given `POST /api/imports/:id/commit` with `content` containing a
      scrubbed title, then the inserted transaction title is the scrubbed title
      and its fingerprint matches the scrubbed title.
- [ ] `[api]` Given `POST /api/imports/:id/records/:record` (POST) with
      `content`, then it returns the requested record cells; the old GET route
      is not registered.
- [ ] `[api]` Given a legacy database with `raw_content`, when migration runs,
      then `raw_content` values are cleared/dropped, legacy staged/failed
      batches become `discarded`, committed batch metadata survives, and the
      connection has `secure_delete = ON`.
- [ ] `[api]` Given a `staged` batch older than `STAGED_BATCH_TTL_DAYS`, then
      GC marks it `discarded` without needing raw content.

### Browser — Privacy view & vault (`[browser]` — `tests/browser/privacy.ui.test.js`)

- [ ] `[browser]` Given an authenticated boot, then `#app-nav` has 6
      `a.app-nav-link` links including `data-nav="privacy"` with href
      `#/privacy` and `svg use[href="#icon-privacy"]`; navigating to `#/privacy`
      sets `#app-topbar-title` to `Privacy` and the active nav to `privacy`.
- [ ] `[browser]` Given `#/privacy` with no vault, then the standalone info
      admonition `#privacy-info-admonition` (`.app-admonition.app-admonition--info`)
      appears above `#redaction-rules-card` and contains `<strong>` phrases (not
      the whole sentence); the note paragraph is NOT inside
      `#redaction-rules-card`. The rules card exists, no `#scrub-card`,
      `#scrub-existing-button` appears before `#new-redaction-rule` in the
      card-head `.app-toolbar`, the empty rules table shows `No redaction rules
      yet.`, `#new-redaction-rule` is enabled, and `#scrub-existing-button` is
      disabled; no pagination footer is rendered.
- [ ] `[browser]` Given `#/privacy` locked or corrupt, then
      `#privacy-info-admonition` is NOT in the DOM; the single visible card is
      `.app-admonition.app-admonition--warning` (`#vault-locked-card`) or
      `.app-admonition.app-admonition--danger` (`#vault-corrupt-card`), with no
      ancestor/descendant `.app-card` or `.alert` class inside the admonition,
      and contains `<strong>` key-phrase markup.
- [ ] `[browser]` Given I click `#new-redaction-rule` with no vault, then
      `#vault-password-modal` opens first and `#redaction-rule-modal` is NOT in
      the DOM; a wrong password calls `session/verify`, shows `Incorrect
      password.` in `#vault-password-error`, sends no vault PUT, and still does
      not open the rule form; Cancel closes the password modal with nothing
      saved. With the correct password the password modal closes/removes before
      `#redaction-rule-modal` opens (never two modals at once).
- [ ] `[browser]` Given the first-rule flow, entering pattern `"John Smith"`,
      replacement `***` and saving sends `PUT /api/redaction-rules` with exactly
      `version: 2, alg: 'AES-GCM', kdf: 'PBKDF2-SHA-256', iterations: 600000,
      salt, iv, ciphertext` (no plaintext `John Smith` in the request body); the
      returned server ciphertext does not contain `John Smith`;
      `localStorage`/`sessionStorage` contain no key/password/plaintext rules
      (legacy `buujai.redaction.key.v1` is absent); the row renders with
      `[data-redaction-pattern]` text `John Smith` (plaintext, no `Show`/`Hide`
      toggle and no `data-action="reveal"` in the DOM).
- [ ] `[browser]` Given a saved vault and a fresh env after a **page reload**
      (same browser session/cookie, no JS vault memory), when I open `#/privacy`
      then no password prompt opens automatically and the **only** visible card
      is `#vault-locked-card` (`.app-admonition.app-admonition--warning`;
      `#vault-locked-alert` has bold `<strong>` phrases mentioning the private
      vault only the user can access and that reloading locks it,
      `#unlock-vault-button`); `#redaction-rules-card`,
      `#redaction-rules-table`, `#new-redaction-rule`, `#scrub-existing-button`
      and `#reset-vault-button` are NOT in the DOM. Clicking
      `#unlock-vault-button` opens `#vault-password-modal`; a wrong password
      shows `Incorrect password.` and keeps the locked card; the correct
      account password replaces it with `#redaction-rules-card` showing the
      plaintext pattern.
- [ ] `[browser]` Given a `locked` vault after reload, then Transactions
      (`#/transactions`), Reports (`#/reports`) and other views are NOT gated
      (transactions table/list still renders); only Privacy and Import show the
      locked cards.
- [ ] `[browser]` Given a saved vault, when I **log in** (fresh env completing
      `#/login` with the correct account password), then `vault.autoUnlock`
      runs automatically: navigating to `#/privacy` shows the rules card
      directly with plaintext patterns (no locked card/password prompt) and
      `#/import` shows the wizard (no locked card). Logging out clears memory;
      the next login auto-unlocks again. Reloading without logging in keeps the
      vault locked.
- [ ] `[browser]` Given a corrupt vault (decrypted payload fails validation or a
      legacy `version: 1` row), then `#/privacy` renders ONLY
      `#vault-corrupt-card` (`.app-admonition.app-admonition--danger`) with
      `#reset-vault-button` (no unlock button, no info/rules card, no New
      rule/Sanitize); confirming `#redaction-reset-modal`
      calls `DELETE /api/redaction-rules`, clears memory, and returns to the
      empty `No redaction rules yet.` state with no lock/corrupt card.
- [ ] `[browser]` Given two rules, then `[data-action="down"]`/`up` reorder the
      rows globally and re-encrypt+PUT the vault with a fresh IV and the same
      salt/iterations; editing a rule opens prefilled fields and saves with
      toast; deleting a rule asks for confirmation and removes it. Deleting the
      **last** rule calls `DELETE /api/redaction-rules` (no empty-blob PUT),
      clears memory, shows `No redaction rules yet.`, disables
      `#scrub-existing-button`, and `#/import` is ungated.
- [ ] `[browser]` Given 55 rules in the vault, then `#redaction-rules-table`
      renders 50 `tr[data-redaction-rule-id]` rows and the footer reads
      `1–50 of 55` with `#page-prev` disabled and `#page-next` enabled; clicking
      `#page-next` renders the remaining 5 rows (`51–55 of 55`) with no API
      request; Up on the rule at global index 50 (first on page 2) swaps it with
      index 49 across the page boundary and persists the full order.
- [ ] `[browser]` Given the rule form with invalid regex/flags/empty
      replacement, then Save shows the validation error in `#redaction-error`
      and makes no vault request; no other modal opens.

### Browser — existing transaction scrub (`[browser]` — `privacy.ui.test.js`)

- [ ] `[browser]` Given two transactions, one titled `"Payment John Smith"` and
      one `"REWE"`, and a `word` rule `"John Smith"` → `***`, when I click
      `#scrub-existing-button`, then a diff is computed client-side and
      `#scrub-preview-modal` opens showing `#scrub-count` = 1 and a sample row
      with the before/after titles; no `update-titles` request has been sent
      yet.
- [ ] `[browser]` Given the preview modal, when I confirm, then
      `POST /api/transactions/update-titles` is called with `{ updates: [{ id,
      title: "Payment ***" }] }` (no plaintext pattern in the request body), the
      transaction's stored title is redacted, rule tags are recomputed, the
      modal closes, and a toast reports `1 transaction title(s) redacted`.
- [ ] `[browser]` Given the preview modal, when I cancel, then no request is
      sent and titles are unchanged.
- [ ] `[browser]` Given rules that match no existing title, then clicking
      `#scrub-existing-button` shows a **toast only** (`#toast-container
      .toast-body` contains `No transaction titles match the redaction rules.`)
      and no modal/request; `#privacy-alert` is empty (no static alert/
      admonition is rendered for the no-match result). Given a scrub fetch
      failure, the error is also shown as a toast (not `#privacy-alert`).
- [ ] `[browser]` Given `#/privacy` is ready/empty, then `#privacy-view` has
      class `app-content` (flex-column stack gap) with `#privacy-alert` as its
      first child followed by `#privacy-info-admonition` and
      `#redaction-rules-card`; no ad-hoc/inline vertical margins are used on
      the admonition or cards (spacing matches Tags/Rules/Reports at desktop and
      mobile breakpoints).
- [ ] `[browser]` Given no vault, `#scrub-existing-button` is disabled. Given a
      locked vault (after reload), on Privacy the button is not in the DOM at
      all (only `#vault-locked-card`); after unlocking it appears enabled (with
      rules) and the scrub flow works. No scrub request is sent while locked;
      no request body ever contains plaintext patterns; all requests remain
      `/api/...`.

### Browser — import redaction & no server raw storage (`[browser]` — `import.ui.test.js`)

- [ ] `[browser]` Given a redaction rule `"John Smith"` → `***`, when I upload a
      CSV whose title cell contains `"Payment John Smith"`, then the preview
      table shows `"Payment ***"` (title and raw title cell), and the preview
      request body contains the scrubbed content, not `"John Smith"`.
- [ ] `[browser]` Given the same preview, when I commit, then the stored
      transaction title is `"Payment ***"`, the commit request body contains the
      scrubbed content, and the `import_batches` table/row has no raw CSV
      content stored (metadata only).
- [ ] `[browser]` Given an option/mapping change, then the next preview request
      sends recomputed scrubbed content; header-row `record` lookup sends
      content and still resolves labels for a header row outside the first 10.
- [ ] `[browser]` Given a vault exists but is locked (fresh env after reload),
      when I open `#/import` then ONLY `#import-vault-locked-card` is rendered,
      as a standalone `.app-admonition.app-admonition--warning` (no `.app-card`
      wrapper, no nested `.alert`) containing `#import-vault-locked-alert` with
      bold `<strong>` phrases including the private vault, reload-locks copy,
      and that rules are **required to import**; there is NO password input in
      the card (no `#import-unlock-password`), only
      `#import-unlock-button`; no file drop, no wizard steps, no
      `#import-redaction-warning`, no skip button. Clicking
      `#import-unlock-button` opens `#vault-password-modal`; a wrong password
      shows `Incorrect password.` in `#vault-password-error` inside the modal;
      the correct password closes the modal and replaces the card with the
      normal Import File step (no page reload), and a subsequent upload/preview
      uses the scrubbed content.
- [ ] `[browser]` Given a locked vault on `#/import`, no `preview`/`commit`/
      `imports.create` request is sent while the card is shown; there is no
      way to import unredacted in that state. With no vault (`empty`) or the
      vault auto-unlocked by login/ready, the wizard renders directly with no
      card/warning.
- [ ] `[browser]` Given `#/import` in every state (locked, corrupt, wizard file
      step, wizard map/preview step), the page has a single root
      `#import-view.app-import.app-content` directly under `#app` with child
      order: `#import-alert` first, then the state content (admonition card, or
      `#import-stepper` + `#import-step`), then `#import-modals` last; there is
      exactly one `#import-alert` and no ad-hoc/page-level margins — matching
      `#privacy-view.app-content` child order (`#privacy-alert` first).
- [ ] `[browser]` Given a corrupt vault, `#/import` renders only
      `#import-vault-corrupt-card` (`.app-admonition.app-admonition--danger`,
      no wizard/file drop, no unlock form) with `#import-vault-privacy-link`
      linking to `#/privacy`.
- [ ] `[browser]` Given a successful import, then `state` in-memory content is
      cleared (e.g. starting over / navigating does not retain/upload old CSV
      after reset); `env.fetchLog` bodies never include `.hbs`/static URLs and
      every request stays `/api/...`.
- [ ] `[browser]` Existing import UI cases (`import.ui.test.js`) pass with
      `content` included in preview/commit/record calls; existing transaction/
      tag/report/pagination suites stay green.

### Visual / real-browser checklist (`[browser-manual]`)

- [ ] On `#/privacy` at 1440px, the info admonition card, rules card, plaintext
      patterns, action buttons, pagination footer, and modal forms look
      consistent with the style guide; rule input controls hide flags/
      case-sensitive appropriately.
- [ ] `#scrub-existing-button` sits left of `#new-redaction-rule` in the card
      head and matches the Rules page toolbar spacing.
- [ ] The Privacy nav icon is legible in the sidebar and collapses correctly to
      the mobile icon rail; 6 nav items fit without overflow.
- [ ] Full-colour admonition cards (info blue, warning yellow, danger red) are
      styled as standalone cards with no white wrapper; bold key phrases are
      legible without bolding whole sentences; Privacy and Import locked cards
      look consistent; unlock modal and import corrupt link are clear.
- [ ] The scrub preview modal shows before/after sample rows readably on desktop
      and mobile, with the destructive confirm clearly styled.
- [ ] Import preview shows redacted titles and the result step looks unchanged.

## Task breakdown

1. **Backend — remove raw content storage.** Update `src/server/db/schema.js`
   (drop `raw_content` from fresh schema), `src/server/db/index.js`
   (`PRAGMA secure_delete = ON`, startup legacy cleanup/VACUUM/drop column, GC),
   and `src/server/routes/imports.js` + `services/import.js` so `create`,
   `preview`, `commit`, `record` (POST) accept/parse `content` per request and
   never persist it; update `GET /api/imports/:id` metadata response. Update
   `001` route tests and add no-raw-content/migration tests.
2. **Backend — redaction vault.** Add `redaction_vault` table, route file
   `src/server/routes/redactionRules.js` (`get/save/remove` + validation),
   register in `src/server/index.js`; add `tests/redactionRules.route.test.js`.
3. **Backend — bulk title updates.** Add `updateTransactionTitles` service
   (reuse fingerprint + rule re-evaluation; atomic), `POST
   /api/transactions/update-titles` route, register; add route/service tests in
   `tests/transactions.test.js` / `tests/transactions.route.test.js`.
4. **Client utilities — crypto, redaction, CSV scrub.** Add
   `js/util/crypto.js`, `js/util/redaction.js`, `js/util/csv-scrub.js` +
   `js/components/redaction-vault.js`; add unit tests
   (`tests/redaction.test.js`, `tests/redactionCrypto.test.js`,
   `tests/csvScrub.test.js`).
5. **Client API surface.** Update `js/api.js`: add
   `api.redactionRules.{get,save,delete}`, `api.transactions.updateTitles`, and
   `content` to `api.imports.preview/commit/record`; keep `create`.
6. **Client — Privacy view, route & nav.** Add `js/views/privacy.js`,
   `templates/privacy.hbs`, `redaction-rule-form.hbs`,
   `redaction-delete-modal.hbs`, `redaction-reset-modal.hbs`,
   `scrub-preview-modal.hbs`; add `privacy` route/nav item + icon in
   `router.js`/`icons.js`; implement the rule list, CRUD/reorder, vault
   locked/corrupt states, and scrub preview/apply; add
   `tests/browser/privacy.ui.test.js`. (Superseded in part by 009.2 tasks below:
   plaintext patterns, locked-card-only gating, single-modal create flow.)
7. **Client — import wizard.** Store `content` in memory, load/decrypt vault
   rules (+ locked warning), compute scrubbed content with
   `csv-scrub.scrubTitleColumn`, send `content` on preview/commit/record,
   clear in-memory content on commit/start-over/discard; update
   `tests/browser/import.ui.test.js` (payload assertions) and add redaction
   import tests.
8. **Tests & harness.** Ensure browser test env provides WebCrypto
   (`window.crypto.subtle`/`crypto` in happy-dom) and localStorage; update
   `ui-refresh.ui.test.js` nav assertions (6 items) and any `001` payload
   expectations; run `bun test`.
9. **Docs sync.** Add `§Revision 001.1` to `001-csv-import.md` (raw content
   removal + content-per-request API), update `005-transaction-editing.md`
   (bulk title update), `006-ui-refresh.md` (6th nav item / Privacy), add
   Privacy/redaction conventions to `docs/style-guide.md` and `AGENTS.md`
   (single API surface snippets for `imports`/`redactionRules`/
   `transactions.updateTitles`).

### Revision 009.1 tasks (password-derived vault, single-card layout, pagination)

10. **Backend — vault v2 & session verify.** Update `redaction_vault` schema
    (`version=2`, `alg`, `kdf`, `iterations`, `salt`, `iv`, `ciphertext`,
    timestamps) with startup migration that drops/recreates legacy v1 vaults;
    update `routes/redactionRules.js` validation/response to the 7-field
    envelope; add `POST /api/session/verify` in `routes/session.js` and
    `api.session.verify` in `js/api.js`; update
    `tests/redactionRules.route.test.js`, `tests/session.route.test.js` and
    `js/api.js` (`redactionRules.save` sends the 7 fields).
11. **Client — crypto & vault.** Update `js/util/crypto.js`
    (`generateSalt`, `deriveKey(password, salt, iterations)` → non-extractable
    AES-256-GCM key, `encryptJson/decryptJson` accept `CryptoKey`,
    `PBKDF2_ITERATIONS = 600000`, `SALT_BYTES = 16`; remove raw key
    generation/export/import usage); rewrite `js/components/redaction-vault.js`
    to memory-only `load/unlock/create/save/reset/clearMemory/getRules/getState/
    isUnlocked/getMeta`, remove any `localStorage` key usage (delete legacy
    `buujai.redaction.key.v1` on load), implement wrong-password vs corrupt
    handling; call `clearMemory` on logout/session expiry; update
    `tests/redactionCrypto.test.js` and add vault component unit tests if
    needed (`unlock` wrong password, corrupt payload, create/save round-trip,
    no localStorage writes).
12. **Client — Privacy layout, unlock UI, pagination.** Update
    `templates/privacy.hbs`: single `#redaction-rules-card`,
    `#scrub-existing-button` left of `#new-redaction-rule`, remove
    `#scrub-card`, locked/corrupt alert with `#unlock-vault-button` +
    `#reset-vault-button`, pagination partial; add
    `templates/vault-password-modal.hbs`; update `js/views/privacy.js` for
    memory-only vault states, pending action after unlock, create-vault flow on
    first rule save, paginated 50-row client slice with global Up/Down and
    clamped offset, locked scrub button continues after unlock; update
    `tests/browser/privacy.ui.test.js` (unlock helper, no localStorage key,
    pagination, single-card toolbar/order, password flows).
13. **Client — import unlock prompt.** Update `js/views/import.js` +
    `templates/import-step-map.hbs` for locked-vault handling (superseded by
    009.2 task 17: whole-Import-view gate card, no skip path); update
    `tests/browser/import.ui.test.js` (helpers unlock vault or seed ready state
    with password).
14. **Tests, harness & docs.** Update browser env helpers (`fixtures.js` /
    `env.js`) for unlocking/creating a vault with the fixture account password
    and clearing vault memory between envs; keep all existing suites green;
    sync docs (`AGENTS.md`, `docs/style-guide.md`, `004-auth.md`,
    `006-ui-refresh.md` pointer if needed); run `bun test`.

### Revision 009.2 tasks (single-modal UX, locked gating, auto-unlock, plaintext patterns)

15. **Vault component.** Add `vault.autoUnlock(password)` (called from
    `views/auth.js` after successful login/setup; metadata fetch + derive/decrypt
    + cache `ready`; never stores the password; failures resolve without
    blocking login) and `vault.prepareCreate(password)` / `cancelCreate()`
    (verify password via `POST /api/session/verify`, generate salt + derive +
    cache pending key **without PUT**; `save(rules)` writes the initial vault on
    first rule save). Make `save([])` / delete-last-rule delete the vault row
    (`DELETE /api/redaction-rules`) and clear memory → `empty`. Keep
    `load/unlock/save/reset/clearMemory` signatures; no browser storage.
16. **Privacy view.** Locked state renders ONLY `#vault-locked-card` (private
    vault/reload copy + `#unlock-vault-button`; no rules card/table/buttons, no
    `#reset-vault-button`); corrupt renders ONLY `#vault-corrupt-card` (+
    `#reset-vault-button`). Removing reveal/mask: `[data-redaction-pattern]`
    shows the plaintext pattern while unlocked; delete `data-action="reveal"`
    and `revealed` state. New rule on `empty`: open `#vault-password-modal`
    (create) → on success close it → then open `#redaction-rule-modal`; rule
    Save with the pending key PUTs the vault (never two modals at once).
    Deleting the last rule calls `vault.reset()`/DELETE and returns to empty.
    Scrub button exists only in the ready/empty rules card.
17. **Import view gating.** Move the lock handling to the whole Import view on
    mount after `vault.load()`: `locked` → only `#import-vault-locked-card`
    (Unlock button opening the shared `#vault-password-modal`; see 009.3 task
    20 for the final markup), no file drop / no wizard/preview/import until
    unlocked; unlock renders the wizard in place.
    `corrupt` → only `#import-vault-corrupt-card`. Remove the inline Map-step
    `#import-redaction-unlock` prompt, `#import-redaction-skip` and the
    skipped/corrupt-unredacted paths; `empty`/`ready` render the wizard directly.
    If vault memory clears mid-import, abort preview/commit and show the gate.
18. **Tests & docs.** Update `tests/browser/privacy.ui.test.js`,
    `tests/browser/import.ui.test.js`, `tests/browser/auth.ui.test.js` (if
    needed for auto-unlock) and fixtures/helpers for: single-modal first-rule
    flow, locked-card-only Privacy/Import, plaintext patterns/no reveal,
    login auto-unlock vs reload locked, delete-last-rule vault removal,
    unlocked Transactions/Reports unchanged, corrupt cards. Re-run `bun test`.

### Revision 009.3 tasks (admonition cards, modal-only unlock on Import, Privacy info note)

19. **Style & tokens.** Add the admonition pattern to `docs/style-guide.md`
    and `src/client/css/app.css`: `.app-admonition` (standalone full-colour
    card: `border-radius: var(--buu-radius-card)`, padding `1.25rem 1.5rem`,
    `--buu-shadow-card`, no white wrapper), modifiers `.app-admonition--info`
    (background new token `--buu-info-soft: #eaf2ff`), `--warning` (background
    `var(--buu-warning-soft)`, accent `var(--buu-warning)`),
    `--danger` (background `var(--buu-danger-soft)`, accent
    `var(--buu-danger)`). No nested `.alert` inside admonitions. Bold
    `<strong>` only for short key phrases. Apply the classes on Privacy and
    Import now; leave other views' `.alert`s unchanged. Update
    `tests/uiTokens.test.js`/style-guide references as needed.
20. **Privacy UI.** Move the note into the standalone info admonition
    `#privacy-info-admonition` above `#redaction-rules-card` with `<strong>`
    around “encrypted with your account password” and “Sanitize existing
    titles”; render it only for `ready`/`empty`. Convert locked
    `#vault-locked-card` (`.app-admonition--warning`) and corrupt
    `#vault-corrupt-card` (`.app-admonition--danger`) to standalone admonition
    cards with no `.app-card`/`.alert` inside; copy: locked “<strong>Vault
    locked.</strong> Your redaction rules are stored in a private vault that
    only you can access. <strong>Reloading the page locks the vault.</strong>”
    + `#unlock-vault-button`; corrupt “<strong>Vault damaged.</strong> Your
    redaction rules cannot be unlocked and must be reset.” +
    `#reset-vault-button`. No reset while locked.
21. **Import UI.** Make locked/corrupt Import match Privacy: locked
    `#import-vault-locked-card` is a standalone `.app-admonition--warning`
    (no `.app-card`/`.alert`), copy “<strong>Vault locked.</strong> Your
    redaction rules are <strong>required to import</strong> transactions and
    are stored in a private vault that only you can access. <strong>Reloading
    the page locks the vault.</strong>” + only `#import-unlock-button`, which
    opens the shared `#vault-password-modal` (unlock mode; requires
    `hbs!templates/vault-password-modal` in `views/import.js`, rendered in the
    import view's modal container); remove `#import-unlock-password`/
    `#import-unlock-error` inline fields and handle `Incorrect password.` in
    `#vault-password-error`. Corrupt `#import-vault-corrupt-card` is a
    standalone `.app-admonition--danger` with
    `#import-vault-privacy-link` → `#/privacy`. Update browser tests
    (`privacy.ui.test.js`, `import.ui.test.js`) and run `bun test`.

### Revision 009.4 tasks (notifications vs admonitions; Privacy stack spacing)

22. **Style & Privacy spacing/notifications.** Document admonition-vs-toast
    rules and `.app-content` stack spacing in `docs/style-guide.md` (done).
    Update `templates/privacy.hbs`: `<div id="privacy-view" class="app-content">`
    keeping `#privacy-alert` as first child (empty), info admonition, rules
    card, modals; remove ad-hoc margins if any. Update `views/privacy.js`:
    delete `state.info`; scrub no-match → `toast.show(...)` only (no
    `#privacy-alert`); scrub fetch failure and other action errors (move/delete
    save failures) → toast only; keep `#privacy-alert` only for page-level load
    errors. Update `tests/browser/privacy.ui.test.js`: no-match toast-only and
    `#privacy-alert` empty; `#privacy-view.app-content` structure/order; run
    `bun test`.

### Revision 009.5 task (Import page-stack consistency)

23. **Import root & spacing.** Update `templates/import-wizard.hbs`,
    `templates/import-vault-locked.hbs`, `templates/import-vault-corrupt.hbs`
    and `views/import.js` so every state renders inside `<div id="import-view"
    class="app-import app-content">` with `#import-alert` as the first child,
    then state content (stepper + `#import-step`, or the admonition card), then
    `#import-modals` last (single root, single `#import-alert`). Keep the
    `#app > .app-import` DOM contract (006) and all existing ids/hooks.
    Remove the old `#import-alert` between stepper and step from
    `import-wizard.hbs` (renderAlert still populates the top slot). Update
    `tests/browser/import.ui.test.js`, `tests/browser/ui-refresh.ui.test.js`
    (`#app > .app-import` still passes; assert `#import-view.app-content` root
    and child order across states) and `tests/uiTokens.test.js` as needed; run
    `bun test`.

## Open questions

- **Transient server processing vs zero server exposure.** This spec keeps
  server-side CSV parsing/preview for `001` compatibility and sends `content`
  in request bodies (never persisted). If “raw CSV only client-side” means the
  server must never even *receive* raw rows, the whole CSV parser/detector would
  have to move into the browser (large rewrite of `001`). Confirm transient
  request-body processing is acceptable.
- ~~**Key storage.**~~ **Resolved (revision 009.1):** the key is derived from
  the account password with PBKDF2-SHA-256 + per-vault salt; the derived key
  lives in JS memory only and the user unlocks when a sensitive action needs
  the rules; legacy localStorage-key vaults are reset. A future follow-up could
  use a wrapped data key for password changes or exportable recovery.
- **`filename` PII.** Imported filenames are still stored in
  `import_batches.filename` and may contain a person's name/account number.
  Should filenames also be redacted/cleared on commit or on user-defined rules?
- **Manual edits.** Should the Edit transaction modal automatically apply the
  current redaction rules to a manually edited title (to prevent reintroducing
  PII), or is the scrub action sufficient?
- **Rule ordering UI.** The spec includes Up/Down buttons; if drag-and-drop
  reorder is preferred, reuse the rules-view drag pattern in a follow-up.
- **Scrub scale.** Client-side fetch-all + 500-per-request chunks is sized for
  personal datasets. If tens of thousands of transactions need rewriting, a
  server-side job/queue would be needed (without sending patterns; only redacted
  titles).
