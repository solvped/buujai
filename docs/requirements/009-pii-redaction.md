# 009 — PII redaction & client-side content retention

> Status: ready
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `002-tagging-rules.md`,
> `004-auth.md`, `005-transaction-editing.md`, `006-ui-refresh.md`,
> `007-report-overview-refinements.md`, `008-list-pagination-and-actions.md`
> Supersedes, in part: `001-csv-import.md` (raw CSV persistence and the
> preview/commit/record payloads; see `§Revision 001.1` there),
> `005-transaction-editing.md` (adds bulk title-only update for scrubbing),
> `006-ui-refresh.md` (nav grows from 5 to 6 items with Privacy).
> Related: `docs/style-guide.md`, `AGENTS.md`.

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
  with AES-GCM using a key that stays in browser storage. The server stores only
  the opaque ciphertext envelope; its API can create/read/replace/delete the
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
- Add a `#/privacy` route and sidebar item with: rule list (patterns masked by
  default with Show/Hide), rule create/edit/delete/reorder, vault lock/reset
  handling, and the existing-transactions scrub card.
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
- **Password-derived keys, key recovery, export/import of rules, or vault sync
  across browsers.** The key is a per-browser secret; losing it makes the
  encrypted vault unreadable (reset is provided).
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
- As a user, I want my rule keywords encrypted in the browser and stored only as
  ciphertext on the server, so that neither the database nor the API exposes
  them.
- As a user, I want the rule list to mask patterns until I click Show, so that
  the sensitive keywords are not on screen by default.
- As a user, I want to preview an import with redacted titles and see duplicate/
  tag matching computed on the redacted title.
- As a user, I want to apply my rules to already-imported transactions after
  creating a new rule, with a preview and count before anything is rewritten.
- As a user whose browser key was cleared, I want a clear explanation and a way
  to reset the unreadable encrypted vault.

### Flow — first redaction rule (vault key creation)

1. Open `#/privacy` → “Redaction rules” card. No vault exists yet → empty table
   `No redaction rules yet.`; `#new-redaction-rule` enabled.
2. Click `+ New rule` → `#redaction-rule-modal` opens with defaults:
   `match = word`, `pattern = ""`, `caseSensitive = false`, `flags = null`,
   `replacement = "***"`.
3. User enters pattern `"John Smith"`, leaves `word` and `***`, clicks Save.
4. The view validates the rule (`util/redaction.js`). Valid → generate a
   client-side rule id; if no browser key exists, generate a random 256-bit
   AES-GCM key and store it in browser `localStorage` under
   `buujai.redaction.key.v1` (base64 raw key). Encrypt the vault JSON (all
   rules) with a fresh 12-byte IV, base64-encode `iv`/`ciphertext`, and call
   `api.redactionRules.save({ version: 1, alg: 'AES-GCM', iv, ciphertext })`.
5. On success: close modal, update the in-memory rule list, render the table
   with the pattern masked (`••••••`), toast `Redaction rule saved`.
6. On failure (network/422): keep the modal open and show `error.message` in
   `#redaction-error`.

### Flow — reveal / edit / delete / reorder rules

1. Rule table rows `tr[data-redaction-rule-id]`: Match (`code`), Pattern
   (`[data-redaction-pattern]` shows `••••••`; `[data-action="reveal"]` text
   `Show`/`Hide` toggles the plaintext pattern in this browser only), Replacement
   (`code`), Actions.
2. `Show` sets `rule.revealed = true` in view state; `Hide` clears it. Revealed
   state is not persisted. Editing re-opens the modal with the plaintext pattern
   in `#redaction-pattern` (editing requires seeing/replacing it).
3. Actions are a `btn-group.btn-group-sm`: `Up` / `Down` (disabled at bounds;
   reorders the in-memory array, re-encrypts, saves vault), `Edit`
   (`data-action="edit"`), `Delete` (`data-action="delete"`).
4. Delete opens `#redaction-delete-modal` (“Delete this redaction rule? This
   cannot be undone.” + pattern masked); confirm removes it, re-encrypts and
   saves the vault, updates the list, toast `Redaction rule deleted`.
5. If the vault has no rules after a delete, saving an empty rules list is
   allowed; the vault row remains with `{ rules: [] }` (the view shows the empty
   table). Deleting all rules is different from resetting the vault (which also
   removes the key).

### Flow — import with redaction (raw CSV client-side)

1. The wizard reads the file in the browser (`file-drop.readFile`) and stores
   the decoded content in `views/import.js` state (`state.content`) **in memory
   only** — not localStorage/sessionStorage. It also asks the vault module for
   the decrypted rules (see §Vault lifecycle).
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
5. If the vault is locked/corrupt in this browser, the wizard shows a warning
   alert `#import-redaction-warning` (“Redaction rules could not be unlocked in
   this browser. Imported titles will not be redacted.”) and proceeds with an
   empty rule set (original content is sent). The user can reset/unlock from
   `#/privacy`.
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

1. On `#/privacy`, the “Existing transactions” card shows
   `#scrub-existing-button` (`Sanitize existing titles`), disabled when the rule
   list is empty or the vault is locked.
2. Clicking it fetches all transactions in pages with
   `api.transactions.list({ limit: 200, offset })` until all `total` rows are
   read, applies `redactTitle(tx.title, rules)` in the browser, and collects
   changed rows `{ id, before, title: after }`.
3. Zero changes → show info in `#privacy-alert` / toast
   `No transaction titles match the redaction rules.` and do nothing.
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

### Flow — vault locked / reset

1. A vault exists server-side but the browser has no
   `buujai.redaction.key.v1`, the key cannot decrypt it, or decrypted JSON is
   invalid → vault state is `locked` (or `corrupt`).
2. `#/privacy` shows `#vault-locked-alert` explaining that the encrypted rules
   cannot be decrypted in this browser (wrong browser or cleared site data) and
   a `#reset-vault-button` (`Delete encrypted rules`). The rule list/actions are
   hidden/disabled; scrubbing is disabled.
3. Clicking reset requires a confirmation modal (`#redaction-reset-modal`,
   “Delete the encrypted redaction rules? They cannot be recovered.”); confirm
   calls `api.redactionRules.delete()`, removes `buujai.redaction.key.v1`, clears
   the in-memory rules, and returns to the empty “no vault” state.
4. Importing while locked proceeds unredacted with
   `#import-redaction-warning` as described above.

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
| `version` | integer | yes | envelope version; only `1` accepted |
| `alg` | text | yes | only `AES-GCM` accepted by the API |
| `iv` | text | yes | base64 12-byte AES-GCM IV |
| `ciphertext` | text | yes | base64 AES-GCM ciphertext; max 1 MiB (1 048 576 chars) |
| `created_at` | text | yes | ISO-8601 UTC |
| `updated_at` | text | yes | ISO-8601 UTC |

The server treats `iv`/`ciphertext` as opaque strings; it never decrypts or
interprets the plaintext payload.

### Client-side plaintext rule model (encrypted inside the vault)

Plaintext JSON encrypted into `ciphertext`:

```json
{
  "version": 1,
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

### Client key

- Browser `localStorage` key `buujai.redaction.key.v1` holds the base64 raw
  32-byte AES-GCM key.
- Key never leaves the browser; it is not sent to the server (not in requests,
  not in the vault envelope).
- `localStorage`/`sessionStorage` never holds the raw CSV content or the
  decrypted rule list persistently (decrypted rules are kept only in JS memory
  for the page session; `state.revealed` is UI-only).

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
      "version": 1,
      "alg": "AES-GCM",
      "iv": "base64…",
      "ciphertext": "base64…",
      "updatedAt": "2026-03-01T10:00:00Z"
    }
  }
  ```
  The response contains only the opaque envelope; no plaintext rule fields.
- **Errors:** `401 UNAUTHENTICATED`; `500`.

#### `PUT /api/redaction-rules`

- **Frontend call:** `api.redactionRules.save({ version, alg, iv, ciphertext })`
- **Request:** exactly these four keys:
  ```json
  { "version": 1, "alg": "AES-GCM", "iv": "base64…", "ciphertext": "base64…" }
  ```
- **Validation:** body must be a JSON object; unknown keys → `422 INVALID_VAULT`;
  `version === 1`; `alg === 'AES-GCM'`; `iv` base64 string of a 12-byte value
  (16 base64 chars); `ciphertext` non-empty base64 string ≤ 1 048 576 chars.
  The server does **not** decrypt or inspect the ciphertext.
- **Behaviour:** upsert the single row (`id = 1`), set `created_at` on first
  insert, `updated_at = now`.
- **Response `200`:** `{ "data": { "exists": true, "version", "alg", "iv", "ciphertext", "updatedAt" } }`
- **Errors:** `400 MALFORMED_JSON`; `401 UNAUTHENTICATED`;
  `413 VAULT_TOO_LARGE` (ciphertext over the limit);
  `422 INVALID_VAULT` (bad shape/fields/base64).

#### `DELETE /api/redaction-rules`

- **Frontend call:** `api.redactionRules.delete({})` (or no payload)
- **Behaviour:** delete the vault row if present (idempotent). The client also
  clears its browser key when resetting the vault.
- **Response `204`.**
- **Errors:** `401 UNAUTHENTICATED`.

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
set is treated as `corrupt` (no rules applied, Privacy shows the locked/corrupt
state with reset).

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

Root `<div id="privacy-view">` with `#privacy-alert`, cards, and
`#privacy-modals`.

**Card 1 — Redaction rules:**

```html
<section class="app-card" id="redaction-rules-card">
  <div class="app-card-head">
    <h2 class="app-card-title">Redaction rules</h2>
    <div class="app-toolbar">
      <button type="button" class="btn btn-sm btn-primary" id="new-redaction-rule">New rule</button>
    </div>
  </div>
  <!-- locked/corrupt alert + reset button when applicable -->
  <div id="vault-locked-alert" class="alert alert-warning d-none">…</div>
  <p class="text-body-secondary small">Rules are encrypted in this browser before being stored. Patterns are hidden by default.</p>
  <div class="table-responsive">
    <table class="table table-hover align-middle" id="redaction-rules-table">
      <thead><tr><th>Match</th><th>Pattern</th><th>Replacement</th><th class="text-end">Actions</th></tr></thead>
      <tbody>
        <!-- per rule: tr[data-redaction-rule-id] -->
      </tbody>
    </table>
  </div>
</section>
```

- Rule row:
  - Match cell: `<code>{{match}}</code>` plus `/{{flags}}` for regex.
  - Pattern cell: `<span data-redaction-pattern>{{#if revealed}}{{pattern}}{{else}}••••••{{/if}}</span>`
    and `<button type="button" class="btn btn-sm btn-link" data-action="reveal">{{#if revealed}}Hide{{else}}Show{{/if}}</button>`.
  - Replacement cell: `<code>{{replacement}}</code>`.
  - Actions cell: one `.btn-group.btn-group-sm` with Up (`data-action="up"`,
    disabled at first), Down (`data-action="down"`, disabled at last), Edit
    (`data-action="edit"`), Delete (`data-action="delete"`,
    `btn btn-sm btn-outline-danger`); non-destructive buttons
    `btn btn-sm btn-outline-secondary`.
- Empty body row (`No redaction rules yet.`) when rules array is empty.

**Card 2 — Existing transactions:**

```html
<section class="app-card" id="scrub-card">
  <div class="app-card-head">
    <h2 class="app-card-title">Existing transactions</h2>
    <div class="app-toolbar">
      <button type="button" class="btn btn-sm btn-outline-secondary" id="scrub-existing-button">Sanitize existing titles</button>
    </div>
  </div>
  <p class="text-body-secondary mb-0">Apply the redaction rules to titles already stored. You will preview the changes before anything is rewritten.</p>
</section>
```

- `#scrub-existing-button` is disabled when rules are empty or vault is
  locked/corrupt.

**Locked/corrupt state:** `#vault-locked-alert` (shown, `alert alert-warning`)
contains explanation text and `#reset-vault-button` (`btn btn-sm btn-outline-danger`,
text `Delete encrypted rules`). While locked, the rules table is not editable
and `#new-redaction-rule` is disabled; reset opens `#redaction-reset-modal`.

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
  `#redaction-error` and no API call. On success build/update rule, persist the
  encrypted vault, close, refresh list, toast `Redaction rule saved` (or
  `Redaction rule updated`).

### Delete / reset / scrub-preview modals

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
  each truncated to 120 chars), `#scrub-cancel-button` (`btn btn-secondary`),
  `#scrub-confirm-button` (`btn btn-primary` or `btn btn-danger`? it rewrites
  data irreversibly — use `btn btn-danger`), and spinner while busy.

### Import wizard changes (`views/import.js`)

- State additions: `content` (decoded original CSV in memory), `scrubbedContent`
  (derived, `null` if not needed/stale), `redactionRules` (in-memory decrypted
  rules), `redactionLocked` (bool).
- On mount/test: load `state`; if no state, empty. On `handleFile`: store
  `state.content = read.content`; call `api.imports.create({ filename,
  content, encoding })`; load vault rules in parallel/after; do not persist
  content anywhere.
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
- When vault is locked/corrupt, render an `#import-redaction-warning` alert
  (warning) in Map/Preview and use zero rules.
- Clear `state.content = null; state.scrubbedContent = null` on successful
  commit (after storing result), `resetState()`, `startOverHandler`, and
  discard-confirm discard. Keep them during navigation-away-keep so the user
  can return and continue (existing staged-batch guard).
- `hasStagedBatch()` semantics unchanged (based on `importId`/step).

### `js/components/redaction-vault.js`

Responsibilities:

- `getKey()` / `ensureKey()`: read/create base64 raw AES-256 key at
  `localStorage['buujai.redaction.key.v1']`; use `crypto.subtle.generateKey({
  name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])`, export raw
  bytes.
- `load()`: `api.redactionRules.get()`; if `exists === false` → `{ state: 'empty',
  rules: [] }`; if exists and key missing/decrypt fails/invalid JSON/rules →
  `{ state: 'locked' | 'corrupt', rules: [] }`; else `{ state: 'ready', rules }`.
- `save(rules)`: validate all rules, ensure key, encrypt
  `{ version: 1, rules }` with fresh 12-byte IV (`crypto.getRandomValues`),
  base64 encode, `api.redactionRules.save({ version: 1, alg: 'AES-GCM', iv,
  ciphertext })`; update cache.
- `reset()`: `api.redactionRules.delete()`, remove localStorage key, clear
  cache.
- `getRules()`: returns cached decrypted rules (or `[]` if locked/empty) for
  import wizard/scrub; exposes a small cache/in-flight promise so import does
  not re-fetch unnecessarily.
- All decrypt/encrypt helpers live in `js/util/crypto.js` so they are testable
  with WebCrypto/Bun.

### RequireJS modules & client state

| Module | Responsibility |
| ------ | -------------- |
| `js/util/crypto.js` | WebCrypto AES-GCM helpers: base64 ↔ bytes, generate/export/import key, `encryptJson`, `decryptJson`, `randomIv`. |
| `js/util/redaction.js` | Rule validation + `compileRule`/`redactTitle(title, rules)` with match modes, flags, literal replacement. |
| `js/util/csv-scrub.js` | Tokenise/serialize CSV preserving structure and scrub one column with `redactTitle`. |
| `js/components/redaction-vault.js` | Browser key storage + fetch/decrypt/encrypt/save/reset vault via `api.redactionRules`. |
| `js/views/privacy.js` | Privacy view controller: vault state, masked/reveal list, rule CRUD/reorder, locked/reset, existing-transactions diff/scrub flow. |
| `js/views/import.js` | In-memory content, scrubbed content, vault rules/warning, updated `api.imports` payloads, memory clearing. |
| `js/api.js` | Add `redactionRules.{get,save,delete}`, `transactions.updateTitles`; update `imports.preview/commit/record` to accept `content`; keep `imports.create` unchanged. |

Client state (`views/privacy.js`):

```js
{
  vault: 'loading' | 'empty' | 'ready' | 'locked' | 'corrupt',
  rules: [],                    // decrypted in memory only
  revealed: new Set(),          // rule ids currently showing plaintext
  editing: null,                // rule object being edited, or null
  pendingDelete: null,
  scrub: { busy: false, changes: [], truncated: false }, // client diff
  busy: false,
  error: null
}
```

### Bootstrap 5 components & style

- Cards/headers/toolbars/row-action groups per `docs/style-guide.md`
  (`.app-card`, `.app-card-head`, `.btn-group.btn-group-sm`, secondary/danger
  outlines, modals `modal-dialog-centered`, toasts via `util/toast.js`).
- Masked pattern shown as inline `••••••`; `Show`/`Hide` is a `btn btn-sm btn-link`.
- Modal forms use `.form-select`/`.form-control`/`.form-check`; errors in
  `.alert.alert-danger` inside the modal; locked state uses
  `.alert.alert-warning`; scrub busy uses `spinner-border spinner-border-sm`
  inside the confirm button.
- Privacy card text uses muted small copy; no new colors/tokens.

### Events

| Event | Handler |
| ----- | ------- |
| `click` `#new-redaction-rule` | open rule modal (blank defaults) |
| `change` `#redaction-match` | toggle flags vs case-sensitive fields |
| `click` `#redaction-rule-save` | validate → encrypt+`PUT /api/redaction-rules` → refresh list + toast |
| `click` `#redaction-rule-cancel` | close modal, no request |
| `click` `[data-action="reveal"]` | toggle `revealed` for that rule and re-render list (no request) |
| `click` `[data-action="edit"]` | open rule modal prefilled with plaintext pattern |
| `click` `[data-action="up"]` / `down` | reorder rules array, re-encrypt+PUT, refresh list |
| `click` `[data-action="delete"]` | open delete modal; confirm removes rule, re-encrypt+PUT, refresh list + toast |
| `click` `#reset-vault-button` | open reset modal; confirm `DELETE /api/redaction-rules` + remove key, return to empty state |
| `click` `#scrub-existing-button` | fetch all transaction pages, compute diff; if 0 show empty message; else open scrub preview modal |
| `click` `#scrub-cancel-button` | close scrub modal, drop diff, no request |
| `click` `#scrub-confirm-button` | send `POST /api/transactions/update-titles` in chunks ≤ 500, toast, close |
| `drop`/file input in import wizard | read file → memory content → `imports.create`; subsequent calls send content |
| option/mapping change in import wizard | recompute scrubbed content; debounced preview sends `content` |
| commit success in import wizard | clear in-memory `content`/`scrubbedContent`; show result |

## Edge cases

- **No vault / no rules** — imports proceed unredacted; scrubbing disabled;
  privacy list empty.
- **Locked vault** — key missing (different browser/cleared storage), decrypt
  fails, or decrypted payload fails validation → no rules applied, import warns
  and proceeds unredacted, privacy shows reset; never crashes the app.
- **Key loss** — encrypted vault is unrecoverable; reset deletes it and the key;
  correct behaviour for zero-trust.
- **WebCrypto unavailable** — e.g. non-secure context: show an error on Privacy
  when trying to save (`#privacy-alert` / `#redaction-error`), do not store
  plaintext or fall back to an unencrypted format.
- **Rule order** — sequential; `word` vs `contains` overlap depends on order;
  `Up`/`Down` actions make order explicit. Replacements are literal (`$` not
  special).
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

- [ ] `[unit]` Given a generated 256-bit key and a JSON vault, then
      `encryptJson`/`decryptJson` round-trips the exact object; ciphertext text
      does not contain the plaintext keyword.
- [ ] `[unit]` Given the same JSON encrypted twice, then the IVs/ciphertexts
      differ (fresh random IV per save).
- [ ] `[unit]` Given a modified ciphertext or wrong key, then `decryptJson`
      rejects (AEAD tamper detection).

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
- [ ] `[api]` Given a valid encrypted blob, then `PUT /api/redaction-rules`
      returns `200` with `exists: true` and the same `iv`/`ciphertext`, and a
      subsequent `GET` returns the blob; the database row and response contain
      no plaintext rule/pattern.
- [ ] `[api]` Given a second `PUT`, then the vault is replaced and `updatedAt`
      advances; `createdAt` is preserved/not required.
- [ ] `[api]` Given `version: 2`, `alg: 'none'`, non-base64 `iv`/`ciphertext`,
      unknown keys, missing fields, or ciphertext over 1 MiB, then `PUT`
      returns `413 VAULT_TOO_LARGE` / `422 INVALID_VAULT` and the stored vault
      is unchanged.
- [ ] `[api]` Given `DELETE /api/redaction-rules`, then `204`; a repeated
      `DELETE` is also `204`; subsequent `GET` returns `exists: false`.
- [ ] `[api]` Given no session cookie, then `GET`/`PUT`/`DELETE`
      `/api/redaction-rules` return `401 UNAUTHENTICATED`.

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
- [ ] `[browser]` Given `#/privacy` with no vault, then the empty rules table
      shows `No redaction rules yet.`, `#new-redaction-rule` is enabled, and
      `#scrub-existing-button` is disabled.
- [ ] `[browser]` Given I create a `word` rule with pattern `"John Smith"` and
      replacement `***`, then `localStorage['buujai.redaction.key.v1']` exists,
      `PUT /api/redaction-rules` is called with only `version/alg/iv/ciphertext`
      (no plaintext `John Smith` in the request body), the returned server
      ciphertext does not contain `John Smith`, the row renders with
      `[data-redaction-pattern]` text `••••••`, and clicking
      `[data-action="reveal"]` shows `John Smith` and toggles `Hide` back.
- [ ] `[browser]` Given a saved vault, when I reload the page in the same
      browser storage, then the rule list decrypts and renders again (pattern
      masked by default).
- [ ] `[browser]` Given a saved vault but `localStorage` key removed (or
      corrupted), then `#/privacy` shows `#vault-locked-alert`,
      `#new-redaction-rule` is disabled, and `#reset-vault-button` opens
      `#redaction-reset-modal`; confirming calls `DELETE /api/redaction-rules`,
      removes the key, and returns to the empty state.
- [ ] `[browser]` Given two rules, then `[data-action="down"]`/`up` reorder the
      rows and re-encrypt+PUT the vault; editing a rule opens prefilled fields
      and saves with toast; deleting asks for confirmation and removes it.
- [ ] `[browser]` Given no rules, the rule form with invalid regex/flags/empty
      replacement shows the validation error in `#redaction-error` and makes no
      vault request.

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
      `#scrub-existing-button` shows the no-match message and no modal/request.
- [ ] `[browser]` Given a locked vault or no rules, then `#scrub-existing-button`
      is disabled.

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
- [ ] `[browser]` Given the vault is locked, then the Map/Preview view shows
      `#import-redaction-warning` and import proceeds unredacted.
- [ ] `[browser]` Given a successful import, then `state` in-memory content is
      cleared (e.g. starting over / navigating does not retain/upload old CSV
      after reset); `env.fetchLog` bodies never include `.hbs`/static URLs and
      every request stays `/api/...`.
- [ ] `[browser]` Existing import UI cases (`import.ui.test.js`) pass with
      `content` included in preview/commit/record calls; existing transaction/
      tag/report/pagination suites stay green.

### Visual / real-browser checklist (`[browser-manual]`)

- [ ] On `#/privacy` at 1440px, cards, masked pattern bullets and Show/Hide
      links, action buttons, and modal forms look consistent with the style
      guide; rule input controls hide flags/case-sensitive appropriately.
- [ ] The Privacy nav icon is legible in the sidebar and collapses correctly to
      the mobile icon rail; 6 nav items fit without overflow.
- [ ] Masked `••••••` is visually clear and the reveal toggle is obvious; the
      locked-vault warning and reset button read clearly.
- [ ] The scrub preview modal shows before/after sample rows readably on desktop
      and mobile, with the destructive confirm clearly styled.
- [ ] Import preview shows redacted titles and the `#import-redaction-warning`
      looks like a non-blocking warning; the result step looks unchanged.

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
   `router.js`/`icons.js`; implement masked list/reveal, CRUD/reorder, vault
   locked/reset, and scrub preview/apply; add `tests/browser/privacy.ui.test.js`.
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

## Open questions

- **Transient server processing vs zero server exposure.** This spec keeps
  server-side CSV parsing/preview for `001` compatibility and sends `content`
  in request bodies (never persisted). If “raw CSV only client-side” means the
  server must never even *receive* raw rows, the whole CSV parser/detector would
  have to move into the browser (large rewrite of `001`). Confirm transient
  request-body processing is acceptable.
- **Key storage.** This spec uses a random per-browser key in `localStorage`
  (zero server knowledge, but clearing site data loses the rules). A
  password-derived key (PBKDF2/Argon2 in the browser, prompting to unlock after
  reload) or an exportable recovery key is a possible follow-up; confirm
  per-browser key is acceptable.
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
