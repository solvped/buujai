# 040 — Transaction comments

> Status: implemented
> Owner: javascript-architect
> Implementation note: implemented in `f2949f8`; that change also amended this
> spec with the final validation, chunked upgrade and copy-path details. The
> file was renamed to `.md` for consistency with the other specs.
> Depends on: `005-transaction-editing.md`, `008-list-pagination-and-actions.md`,
> `010-zero-knowledge-encryption.md`, `014-client-store-performance.md`,
> `016-report-live-updates.md`, `018-ux-refinements.md`, `020-modal-autofocus.md`,
> `037-import-only-tagging-and-bulk-tags.md`, `AGENTS.md`,
> `docs/style-guide.md`.
> Related: `003-reporting.md` / `007-report-overview-refinements.md` (monthly
> transaction rows reuse the same shared row actions), `013-encryption-performance-benchmarks.md`.
> Revises (read `040` as authoritative where it differs):
> - `005` — the transaction edit form and editable fields gain an optional
>   `comment`; the encrypted transaction record advances from format version 1
>   to 2 (see §Format upgrade). Title edits keep the `037` rule: tags are copied
>   unchanged, never re-evaluated.
> - `010` — `CURRENT_RECORD_VERSION` and `RECORD_FORMAT_VERSION` are now `2`;
>   `RECORD_UPGRADES[1]` upgrades every v1 record kind to v2. `RECORD_AAD_PREFIX`
>   stays `buujai-record-v1:` and the vault version stays `3`.
> - `013` / `014` — the bench dataset generator emits v2 transactions with
>   `comment: ''`; `record.v` is now `2` (still no schema, API or vault change).
> - `017` — the `account_settings` record `v` is the current
>   `RECORD_FORMAT_VERSION` (`2`), not a literal `1`.
>
> Revised by `043-data-export-import.md` — transactions CSV export and the
> `#/import` wizard's optional Comment column carry comments; JSON backup
> export/import preserves comments. Redaction still processes titles only.
> Revised by `050-transactions-page-enhancements.md` — the Transactions page
> search (`q`) matches `title` **or** `comment`, case-insensitively; the
> "Searching/filtering by comment" non-goal is replaced for that search only.
> The add-transaction modal also edits the same optional `comment` field.
>
> Decisions taken for this draft:
> - One optional free-text comment per transaction (not a threaded list of
>   comments). The field is stored on the transaction record itself so it is
>   encrypted, exported/reset/deleted atomically with the transaction.
> - The comment is edited in the existing transaction edit modal, beside date,
>   title and amount. There is no separate comment modal or row action.
> - A non-empty comment is shown as a muted, two-line-clamped excerpt beneath
>   the title in both transaction tables (Transactions and monthly report).
> - CSV import does not map a comment column; imported/migrated transactions
>   start with an empty comment.

## Summary & motivation

Transactions can be edited (date, title, amount), tagged and deleted, but there
is nowhere to record why a transaction looks the way it does: a reimbursement
to claim, a split bill, a corrected title, or a note for later. Users currently
have to remember that context or put it in the title, which pollutes titles and
tag-rule matching.

This spec adds an optional **Comment** to each transaction. It is ordinary
free text, stored inside the transaction's encrypted record payload, edited in
the existing edit modal, and shown as a short excerpt under the title in the
transaction lists. No server endpoint, database schema, dependency or build
step changes.

## Goals

- Add an optional `comment` field to every transaction record (empty string
  when absent), validated at 0–2000 characters.
- Let the user add, edit and clear the comment in `#transaction-edit-modal`
  alongside the existing editable fields.
- Keep the comment atomic with the transaction: one record save, one delete,
  included in migration export/import, reset and data deletion.
- Preserve existing semantics: comments do **not** affect duplicate detection
  (`fingerprint`), rule tag assignment, report totals, dates or amounts.
- Show a comment excerpt under the title in the Transactions table and the
  monthly report transaction table; show nothing when the comment is empty.
- Upgrade existing v1 encrypted records losslessly to v2 on load, once, and
  keep newer-version records unsupported rather than corrupt.
- Keep zero-knowledge guarantees: comment text is encrypted in the browser
  before it leaves it and never appears in requests, server rows or logs.

## Non-goals

- **Multiple comments/threads, authors, timestamps, editing history or
  mentions.** One comment string per transaction.
- **CSV comment column mapping or parsing comments from imports.** Import,
  legacy migration, redaction and any other transaction creator initialise
  `comment: ''`; a later edit can add text.
- **Searching/filtering by comment.** The `q` filter, report filters and
  sorting remain title/tag/date based.
- **Scrubbing comments during PII redaction.** `009`/`010` redaction and title
  scrubbing continue to operate on titles only; comments are preserved.
- **Server/API/schema changes.** No new endpoints, SQLite migrations, record
  kinds or changes to the opaque records API.
- **Changing the edit modal's other fields, autofocus order, row action set,
  tag editor or delete confirmations.**
- **Rich text/Markdown rendering.** Comments are plain text; HTML is escaped,
  line breaks are preserved as text, URLs are not linkified.
- **A comment column or comment-specific badge/filter in reports.**
- **New runtime dependencies, CSS framework, icon font, external fonts or CDN.**

## User stories & flows

- As a user, I want to annotate a transaction with a note (for example "split
  with Sam, Sam owes $20") so that I remember the context months later.
- As a user, I want to fix or remove that note later without changing the
  transaction's title, amount, date or tags.
- As a user, I want to see at a glance which listed transactions have a note
  and read the beginning of it without opening every row.
- As a user, I want my notes private and encrypted like the rest of my data.

### Flow — add or edit a comment

1. On `#/transactions`, the monthly report transaction table, or any other
   place that uses the shared `components/transaction-actions`, click **Edit**
   (`data-action="edit-transaction"`) for a row. The existing
   `#transaction-edit-modal` opens and stays the only edit form.
2. `#transaction-edit-form` contains, after the Amount field, a new field:
   - label `Comment` (`for="edit-comment"`),
   - `<textarea class="form-control" id="edit-comment" rows="3" maxlength="2000" aria-describedby="edit-comment-help"></textarea>`,
   - help text `#edit-comment-help` (`.form-text`):
     `Optional. Up to 2,000 characters.`
   The textarea is pre-filled with the transaction's stored comment (empty for
   no comment). Existing fields keep their ids, order and prefill.
3. The user types, changes or clears the comment and clicks **Save**
   (`#edit-submit`) or presses Enter in a single-line field as today. Enter
   inside the textarea inserts a newline and does **not** submit the form.
4. On Save the client normalises the comment (see §Domain model), validates all
   fields as today, and writes the updated transaction through
   `transactionsUtil.updateTransaction` → `store.save('transaction', updated)`
   — one encrypted record PUT, exactly like an ordinary edit.
5. On success the modal closes, the toast remains `Transaction updated`, and
   the originating view updates in place (Transactions reloads the row;
   monthly report updates its transaction table as today). A non-empty comment
   appears as an excerpt under the title; an empty comment shows no excerpt.
6. Cancel, Escape or the close button discards the typed comment with no
   write and no request.

### Flow — clear a comment

1. Open Edit on a transaction that has a comment.
2. Select all text in `#edit-comment` and delete it (or enter only whitespace).
3. Save. The stored `comment` becomes `''`, the row excerpt disappears, and
   the toast is `Transaction updated`.

### Flow — view comments in lists

1. In the Transactions table (`#/transactions`) and the monthly report
   transaction table (`#/reports` month view), the Title cell renders the title
   as today, followed — only when `comment` is non-empty — by:
   ```hbs
   <div class="app-transaction-comment" data-comment-for="{{this.id}}" title="{{this.comment}}">{{this.comment}}</div>
   ```
2. The excerpt is muted text (`var(--buu-muted)`), smaller than the title,
   preserves line breaks (`white-space: pre-line`), and is clamped to two lines
   with ellipsis via `-webkit-line-clamp` (inline overflow hidden/box-orient).
   It never widens or breaks the table row layout; long unbroken strings wrap
   or clip within the title cell.
3. The `title` attribute exposes the complete plain-text comment on hover.
   Opening Edit shows the complete text in `#edit-comment`.
4. Empty comments render no `.app-transaction-comment` element and no empty
   spacing. The table column count, headers and empty-row `colspan` do not
   change.

### Flow — existing data after upgrade

1. A user with v1 encrypted records logs in / unlocks the vault as today.
2. `encrypted-store.load` decrypts each record, runs the v1 → v2 upgrade,
   validates v2, re-encrypts and batch-saves the upgraded records (chunked at
   200, no PUTs), then exposes them.
3. Existing transactions have `comment: ''`, so no excerpt appears and Edit
   opens with an empty textarea. Existing tags, rules, batches, settings and
   redaction rules are otherwise byte-for-byte equivalent at the payload-field
   level (only `v` changes; transactions gain `comment: ''`).
4. A record with `v: 3` (or newer than the app) still aborts load with the
   existing unsupported-version UI (`#vault-unsupported-card`); it is never
   treated as corrupt or silently rewritten.

## Domain model

The comment is a field on the existing `transaction` encrypted record payload
(`src/client/js/util/records.js`). No SQLite table or column changes.

| Entity | Field | Type | Required | Notes |
| ------ | ----- | ---- | -------- | ----- |
| transaction (v2) | `comment` | string | yes | Empty string means "no comment". Plain text, 0–2000 characters after trimming. |

### Record payload (v2 transaction)

```json
{
  "v": 2,
  "kind": "transaction",
  "occurredOn": "2026-03-01",
  "title": "Split dinner",
  "amountMinor": -8400,
  "currency": "CAD",
  "comment": "Sam owes $42; pay back next week",
  "fingerprint": "<64 lowercase hex>",
  "source": "csv",
  "tags": [],
  "createdAt": "2026-03-01T18:00:00.000Z",
  "importBatchId": null,
  "sourceRow": 4
}
```

- `comment` is required on v2 transactions and must be a string of raw
  length 0–2000 (`length` in UTF-16 code units; the validator does not trim);
  otherwise validation throws `INVALID_RECORD`. Missing, `null`, non-string or
  `length > 2000` comments are invalid.
- Normalisation, applied whenever an edit supplies a comment and by every
  creator that sets a non-empty comment: convert CRLF/CR line endings to LF
  (`\r\n?` → `\n`), then trim leading/trailing whitespace. Internal whitespace
  and line breaks are preserved. An all-whitespace comment normalises to
  `''`. The stored value is always normalised; the record validator only
  checks type/length (so values written by older/other clients remain
  readable, including unnormalised whitespace within the limit).
- The comment is **not** part of `fingerprint`; changing only the comment
  leaves the fingerprint unchanged. The fingerprint continues to use
  `occurredOn`, normalised `title`, `amountMinor` and `currency` exactly as
  `005`.
- Rule matching uses `title` only (`002`). Per `037`, rules run only during CSV
  import; editing the title or comment never adds, removes or reorders tags,
  manual or rule-sourced.
- Amount/report math ignores comments entirely.
- UI projections must carry the field through: `transactionsUtil.list` items
  and `reports.monthlyReport` transaction rows both include
  `comment: tx.comment || ''` so the tables can render excerpts.

### Edit input contract (`transactionsUtil.validateTransactionEdit` / `updateTransaction`)

- `ALLOWED_EDIT_KEYS` gains `comment: true`; unknown fields still throw
  `UNKNOWN_FIELD` with status 422.
- `comment` is optional **in the utility input** so existing callers and tests
  that pass only date/title/amount keep working:
  - omitted (`undefined`) → the transaction's existing `comment` is preserved;
  - a string → validated, normalised and stored (including `''` to clear);
  - any other value (`null`, number, object, array, boolean) → 422
    `INVALID_COMMENT` (`comment must be a string`);
  - a string whose normalised length exceeds 2000 → 422 `COMMENT_TOO_LONG`
    (`comment is more than 2000 characters long`).
- `validateTransactionEdit` returns `{ occurredOn, title, amountMinor }` plus
  `comment` **only when the input supplied it** (normalised). The edit modal
  always supplies `comment: textarea.value`, so UI saves set or clear it.
- `updateTransaction` writes `comment` from the validated result when present,
  otherwise copies `transaction.comment` (or `''` if a legacy in-memory object
  lacks it). All other payload fields keep their existing behaviour.
- Validation runs before any fingerprint/rule work or store write, so an
  invalid comment produces `#edit-error` and makes **no** request.

### Transaction creators & copy paths

Every path that constructs a new record payload stamps
`v: upgrades.CURRENT_RECORD_VERSION` (never a literal `1`) and, for
transactions, `comment: ''`:

- CSV import commit (`views/import.js`; also its `import_batch` payload),
- legacy plaintext / v2-vault migration (`util/migration.js` — **every** mapped
  kind is validated by `records.validateAll` before reaching the store, so all
  of them must be v2; transactions also get `comment: ''`),
- data reset building replacement records (`util/delete-data.js` — stop
  hard-coding `v: 1`),
- account-settings writes (`components/account-settings.js` — drop the literal
  `v: 1`; the store restamps it, but keep one source of truth),
- test/browser/e2e fixtures (`tests/browser/crypto-fixtures.js#insertEncryptedRecord`
  defaulting to the current version with an explicit option for legacy v1
  seeding, `tests/browser/fixtures.js#seedTransaction` accepting/passing
  `comment`, screen/e2e seed helpers) and the bench dataset
  (`src/client/js/bench/data.js` `RECORD_VERSION = 2`, transactions include
  `comment: ''`) and any other generator that constructs record payloads.

`normalizeEntry` in `encrypted-store` strips `v`/`kind` and restamps the
current version on `save`/`applyBatch`, so legacy literal `v: 1` payloads in
store-write paths are harmless; direct validation paths (`migration.js`,
fixtures inserted straight into SQLite) are not.

Paths that copy an existing transaction (`util/transactions.js`
`updateTransaction` / `applySetTags` / `applyBulkTags` /
`updateTransactionTitles`, `util/tag-rules.js#mergeTagState`,
`views/tags.js` tag delete and merge, `components/tag-chips.js`,
`util/delete-data.js` tag cleanup) must preserve `comment` (and the current
version) unchanged. `components/rule-actions.js` only reads transactions for
the preference preview and never copies or writes them.

## Format upgrade

Per `010`/`AGENTS.md`, a change to a decrypted record payload bumps its format
version. Because all record kinds share one payload version and validator:

- `util/records.js`: `RECORD_FORMAT_VERSION = 2`.
- `util/upgrades.js`: `CURRENT_RECORD_VERSION = 2` and append
  `RECORD_UPGRADES[1]` as a pure `v1 → v2` transform for **every** kind:
  1. Shallow-clone the payload and set `v: 2` (never mutate the input).
  2. For `kind === 'transaction'`, also set `comment: ''` (v1 transactions
     cannot carry a comment). If a v1 fixture somehow already has a `comment`
     string, preserve it; otherwise initialise `''`.
  3. All other fields and kinds (`tag`, `tag_rule`, `redaction_rule`,
     `import_batch`, `account_settings`, and any future kind) are copied
     unchanged apart from `v`.
  4. Unknown/non-object payloads behave as today (`runRecordUpgrades` rejects
     invalid objects/versions and missing steps as `DATA_CORRUPT`).
- `util/crypto.js`: keep `RECORD_FORMAT_VERSION` in sync at `2` (it is exported
  but unused by the record codec); **`RECORD_AAD_PREFIX` remains
  `buujai-record-v1:`** and `CURRENT_VAULT_VERSION` stays `3`.
- Validation after upgrade uses version 2 for all records. New writes from
  `encrypted-store` use `v: 2`; `validateAll` defaults to version 2, so direct
  callers (`migration.js`) must emit v2 payloads.
- Records at `v: 2` pass through unchanged with `changed: false` and no write.
  Records at `v: 1` are re-encrypted and persisted via one or more
  `POST /api/records/batch` requests, chunked at `MAX_PUTS_PER_BATCH` (200)
  with no PUTs; a second load performs none. Records at `v > 2` still throw
  `UNSUPPORTED_RECORD_VERSION`.
- The upgrade is lossless: decrypted fields other than transaction `comment`
  and every `v` are identical before and after. Any missing upgrade step or
  invalid result is `DATA_CORRUPT` (existing behaviour).

## API contract

**No new or changed endpoints.** Comments live inside the encrypted record
payload and travel through the existing:

- `PUT /api/records/:id` (`api.records.put({ id, iv, ciphertext })`) for an
  edit; the ciphertext size quota applies as usual.
- `POST /api/records/batch` (`api.records.batch(...)`) for the one-time v1 → v2
  upgrade persist and migration/import batches.
- `GET /api/records` / `GET /api/records/:id` for load.
- `DELETE /api/records/:id` for deletion (comment is deleted with the record).

The server remains oblivious: it validates only envelope shape/size/AAD-bound
ciphertext. No request/response shape, status code, error code, DB schema or
server file changes. The frontend `api` module is unchanged.

## Reporting, tagging & import effects

- **Tagging:** no change. Rules match titles only (`002`) and run only during
  CSV import (`037`); comments cannot trigger rules and editing a comment or
  title never changes tags.
- **Yearly overview / monthly report totals, charts and grouping:** no change;
  comments are never aggregated.
- **Monthly report transaction table:** same model addition and excerpt
  rendering as the Transactions list; the View key, pagination, actions and
  live-update behaviour are unchanged. Clicking a different report filter or
  series does not alter comment text.
- **CSV import / duplicates:** no comment mapping; imported transactions get
  `comment: ''`. Duplicate handling and fingerprints are unchanged. Re-import
  never overwrites an existing transaction or its comment.
- **Redaction / PII scrub:** redaction rules and `scrub` continue to process
  titles only and preserve each transaction's comment and v2 payload. Users
  are responsible for not putting secrets in comments; the data is still
  client-side encrypted and covered by full-account deletion/reset/export.
- **Export/migration (`GET /api/migration/export` + finalize/import):** v2
  transaction records are exported/imported like any other encrypted record;
  comments round-trip because they are inside the ciphertext.

## UI spec

- **Templates**
  - `templates/transaction-edit-modal.hbs`: add the Comment `.mb-3` field
    after Amount with the exact ids/attributes in §User stories flow.
  - `templates/transactions-list.hbs` and
    `templates/partials/transactions-table.hbs`: render the title cell as
    title text plus the conditional `.app-transaction-comment` excerpt.
- **RequireJS modules**
  - `js/components/transaction-actions.js#openEditModal`: include
    `comment: transaction.comment || ''` in the template model (set the
    textarea value from the model; `env.change`/DOM value contract stays).
    `submitEdit`: read `#edit-comment`, pass `comment` to
    `updateTransaction`, keep the existing busy/spinner/error path and
    `Transaction updated` toast.
  - `js/util/transactions.js#list`: include `comment: tx.comment || ''` in each
    returned item (the view maps `list().items`; without this the field is
    lost). `validateTransactionEdit` / `updateTransaction` as specified above.
  - `js/util/reports.js#monthlyReport`: include `comment: tx.comment || ''` in
    each `transactions` row (`txView`); the monthly report does not read raw
    store records.
  - `js/views/transactions.js`: keep the item `comment` when mapping
    `state.transactions` (`comment: tx.comment || ''`).
  - `js/views/reports.js#transactionsModel`: include
    `comment: tx.comment || ''`.
  - `js/util/records.js`, `js/util/upgrades.js`, `js/util/crypto.js`
    (`RECORD_FORMAT_VERSION = 2`), `js/util/migration.js`,
    `js/util/delete-data.js`, `js/views/import.js`, `js/util/tag-rules.js`,
    `js/views/tags.js`: as specified above. Define `MAX_COMMENT_LENGTH = 2000`
    once (e.g. exported from `util/transactions.js`); the template keeps its
    literal `maxlength="2000"`.
- **Bootstrap 5 components:** existing modal, form controls and `.form-text`;
  no new component or plugin. The Comment textarea uses the standard
  `.form-control` styling in light and dark themes.
- **CSS (`src/client/css/app.css`):** add `.app-transaction-comment` using
  only `--buu-*` tokens (muted colour, `font-weight: 400` so it is not bold
  inside the stacked card's bold title cell, smaller font size,
  `white-space: pre-line`, two-line clamp with hidden overflow,
  `overflow-wrap: anywhere`, modest top margin). No inline colour literals.
  It sits inside the existing `.app-cell-title` cell, so it works unchanged in
  the `≤ 1000px` stacked card grid (`036`/`038`); no new media query is
  required. Add a short entry to `docs/style-guide.md` if the class is
  reusable.
- **Mobile behaviour (`036`/`038`/`039`):**
  - At `≤ 1000px` both transaction tables are compact stacked cards. The
    comment renders inside the title cell under the title with no extra
    `Title` label, clamped to two lines with normal weight; the row grows
    naturally. Amount, date, tags and the “⋯” row-menu popup keep their
    existing grid areas; nothing adds a horizontal scrollbar.
  - On Transactions, tapping/clicking the excerpt follows the row rule: the
    comment is non-interactive, so a tap toggles row selection like the title.
    The 500 ms long-press on a stacked card still opens that row's action
    popup; no comment-specific event handler is added.
  - The edit modal is already full-screen and scrollable at `≤ 575.98px`
    (`modal-fullscreen-sm-down modal-dialog-scrollable`). `#edit-comment` is
    full width after Amount, `rows="3"`, and scrolls with the modal body when
    the on-screen keyboard opens; the footer (with its safe-area padding)
    stays reachable. Autofocus stays on Date, Enter inserts a newline, and the
    Save spinner/disabled path is unchanged.
  - Touch has no hover `title`; the full comment is always available in Edit
    and is plain text in the row for screen readers. The monthly report table
    uses the same partial, so behaviour matches beyond the Transactions page.
- **Accessibility / focus:** label is programmatically associated
  (`for`/`id`); help text is linked with `aria-describedby`; the textarea is a
  normal tab stop with visible focus. Modal autofocus (`020`) remains on the
  first usable field (Date): `[data-autofocus]` is not added to the comment.
  The excerpt is plain text in the title cell; the `title` attribute is
  supplementary, not the only way to read the comment (Edit shows it in full).
- **DOM/test contract:** keep every existing id, `data-action`, `data-*` hook
  and toast text stable. New hooks are `#edit-comment`,
  `#edit-comment-help`, and `data-comment-for="<transactionId>"`.
- **Events:** textarea Enter does not trigger form submit (native textarea
  behaviour; no keydown handler); Save click and single-line Enter submit as
  before; modal close/cancel discards input without writing.

## Edge cases

- **Whitespace-only comment** → normalises to `''`, clears the excerpt.
- **Line endings / multiline** → CRLF/CR stored as LF; internal blank lines and
  indentation preserved; excerpt respects line breaks and clamps at two lines;
  `title` and textarea show the full text.
- **Exactly 2000 characters** allowed; 2001 rejected with `#edit-error` and no
  request. Limits are measured after normalisation (trim).
- **Unicode/emoji** are stored/displayed as-is; the limit matches JS string
  length (UTF-16 code units) just like the title limit.
- **HTML/script-looking text** (`<img onerror=...>`, `{{...}}`) is rendered by
  Handlebars escaping and as text content/attribute — never as markup, never
  executed; no `innerHTML` interpolation of comment text.
- **Very long unbroken strings** wrap or clip inside the title cell without
  horizontal page overflow.
- **Comment-only edit** leaves date, title, amount, currency, fingerprint,
  tags, source, batch/source-row and createdAt untouched. **Title/amount/date
  edit** preserves the existing comment unless the textarea was changed.
- **Invalid comment + valid other fields** → error shown in `#edit-error`, no
  PUT/batch request, modal stays open, busy/spinner reset.
- **Comment on a transaction deleted via single or bulk delete** → gone with
  the record (no separate orphan cleanup).
- **v1 → v2 upgrade** → once; subsequent loads do not rewrite; upgraded records
  persist via chunked batch requests (no PUTs); a failure in
  upgrade/validation surfaces as today (`DATA_CORRUPT` without partial cache)
  and never deletes records. A v3 record shows unsupported, not corrupt.
- **Mobile stacked cards (`≤ 1000px`)** → the excerpt stays inside the title
  grid area under the title, clamps to two lines, and causes no horizontal
  overflow at phone width.
- **Store immutability (`014`)** → edit creates a new view object; previously
  captured transaction views and nested tag arrays are not mutated.
- **Performance (`013`)** → the extra empty string per transaction is
  negligible; the one-time v1 upgrade is bounded by existing upgrade work.
  Bench profiles generated at the current version include `comment: ''` and do
  not exercise upgrade unless a scenario explicitly seeds v1.

## Acceptance criteria

### Domain, validation & upgrades `[unit]`

- [ ] `[unit]` Given `records.validateRecord('transaction', payload)` at v2,
      then a payload with `comment: ''` or a ≤2000-char string validates, while
      missing `comment`, `null`, non-string or >2000-char values throw
      `INVALID_RECORD` (`tests/records.test.js`).
- [ ] `[unit]` Given `util/upgrades.CURRENT_RECORD_VERSION`,
      `records.RECORD_FORMAT_VERSION` and `crypto.RECORD_FORMAT_VERSION`, then
      all are `2`, while `crypto.RECORD_AAD_PREFIX` is still
      `buujai-record-v1:` and `CURRENT_VAULT_VERSION` is `3`
      (`tests/records.test.js` / crypto tests).
- [ ] `[unit]` Given one v1 payload of every record kind (including a
      transaction), when `runRecordUpgrades` runs, then the input is not
      mutated, every result has `v: 2` and `changed: true`, the transaction
      gains `comment: ''`, and every other field/kind is unchanged
      (`tests/records.test.js`).
- [ ] `[unit]` Given a v2 payload, `runRecordUpgrades` returns it unchanged
      with `changed: false`; given v3 it throws `UNSUPPORTED_RECORD_VERSION`;
      given a missing/invalid step it follows the existing `DATA_CORRUPT`
      contract.
- [ ] `[unit]` Given `transactionsUtil.validateTransactionEdit`, then a
      string comment is CRLF→LF normalised and trimmed (whitespace-only → `''`,
      no error), `''` is accepted, `undefined` omits `comment` from the result,
      non-strings throw `INVALID_COMMENT` (422) and >2000 normalised characters
      throw `COMMENT_TOO_LONG` (422) (`tests/transactions.test.js`).
- [ ] `[unit]` Given `updateTransaction` with a comment, then the new payload
      stores the normalised comment with `v: 2` and the same fingerprint/tags
      as a comment-free edit with the same date/title/amount; given no
      `comment` input, the existing comment is preserved; given `''`, the
      comment is cleared (`tests/transactions.test.js`).
- [ ] `[unit]` Given `transactionsUtil.list` and
      `reports.monthlyReport`, then their returned transaction rows include
      `comment` (`''` when absent) alongside the existing display fields
      (`tests/transactions.test.js`, `tests/reports.test.js`).
- [ ] `[unit]` Given `updateTransactionTitles`, `applySetTags`,
      `applyBulkTags`, `tagRules.mergeTagState`, tag delete/merge and other
      copy-existing-transaction paths, then `comment` and `v: 2` are preserved
      unchanged (`tests/transactions.test.js`, `tests/tags.test.js`,
      `tests/tagRules.test.js`).
- [ ] `[unit]` Given CSV import processing, legacy migration (all mapped
      kinds), and delete-data batch building, then newly created record
      payloads have the current version and new transaction payloads have
      `comment: ''`; reset preserves existing comments where the record is
      kept (as defined by `017`) and drops them with deleted transactions.
- [ ] `[unit]` Given records containing v1 and v2 records, `records.validateAll`
      accepts the upgraded set; an unupgraded v1 payload passed with
      `version: 2` is rejected as before.

### Client-store upgrade & zero-knowledge `[browser]` / `[api]`

- [ ] `[unit]` Given the encrypted store seeded with v1 records, when `load`
      runs, then it performs one or more chunked batch saves of v2 records (no
      PUTs; one batch per `MAX_PUTS_PER_BATCH` = 200 records), exposes only v2
      payloads with empty transaction comments, and a second load performs no
      upgrade write (`tests/records.test.js` / store tests).
- [ ] `[api]` Given an edit that adds a comment, the `PUT /api/records/:id`
      request body and stored `encrypted_records` row/ciphertext never contain
      the comment plaintext (`tests/records.route.test.js`).
- [ ] `[browser]` Given an edit that adds a comment, decryption in a fresh
      browser session (reloaded env over the same DB) returns the exact
      comment, and the row renders it (`tests/browser/transactions.ui.test.js`).

### UI & view behaviour `[browser]`

- [ ] `[browser]` Given a transaction with no comment, when Edit opens, then
      `#edit-comment` exists after `#edit-amount`, is empty, has
      `maxlength="2000"` and `aria-describedby="edit-comment-help"`, and
      autofocus remains on the Date field (`tests/browser/transactions.ui.test.js`).
- [ ] `[browser]` Given a transaction with a multiline comment, when Edit
      opens, then `#edit-comment.value` equals the stored full comment.
- [ ] `[browser]` Given the user types a comment and saves, then exactly one
      record PUT is made with no plaintext comment/title in the body, the
      modal closes, the toast reads `Transaction updated`, the row shows
      `.app-transaction-comment[data-comment-for="<id>"]` with the exact text
      and `title` attribute, and the old captured view object is not mutated.
- [ ] `[browser]` Given an existing comment, when the user clears the textarea
      (or enters only whitespace) and saves, then stored `comment` is `''`,
      the row excerpt is removed, and the toast is `Transaction updated`.
- [ ] `[browser]` Given a comment longer than 2000 characters (or invalid
      field combination), when Save is clicked, then `#edit-error` shows the
      message, the modal stays open, no request is sent, and the busy state is
      reset.
- [ ] `[browser]` Given a comment containing `<img onerror=...>`/HTML,
      when the row renders, then it is escaped as text, no element is injected
      and the `<img>` is not created.
- [ ] `[browser]` Given a comment-only edit, then the transaction's
      fingerprint, tags (manual and rule), date, title, amount, currency and
      source metadata are unchanged; a title edit preserves tags unchanged
      (rules are import-only, `037`) and preserves the comment.
- [ ] `[browser]` Given Enter is pressed inside `#edit-comment`, then no edit
      is submitted; Enter in `#edit-title` still submits as before.
- [ ] `[browser]` Given the monthly report month view, then its transaction
      rows show the same `.app-transaction-comment` excerpt, and editing a
      comment from a report row updates that table while preserving the report
      filter/card state and open dropdowns (`016`); the yearly overview has no
      comment excerpt because it has no transaction table.
- [ ] `[browser]` Given a width-390 env on `#/transactions`, then the excerpt
      is inside `td.app-cell-title` under the title, tapping it toggles row
      selection (`tr.app-row-selected`) without opening Edit, long-press still
      opens the row action popup (`039`), and opening Edit shows the full-screen
      modal with `#edit-comment` and the full stored text
      (`tests/browser/mobile.ui.test.js`).
- [ ] `[browser]` Given a v1 transaction loaded from the database, then after
      load its row shows no excerpt, Edit shows an empty comment, and saving a
      new comment persists a v2 record; a v3 record still shows the
      unsupported-version UI and is not rewritten.
- [ ] `[browser]` Given an existing comment, then CSV import, tag edits
      (including delete/merge), title scrub and delete-data keep the comment
      intact as specified; bulk delete removes comments with their transactions
      (`tests/browser/import.ui.test.js`, `tagging.ui.test.js`,
      `privacy.ui.test.js`, `transactions.ui.test.js`).

### Real-browser presentation `[e2e]`

- [ ] `[e2e]` Given a transaction with a long multiline comment, when the
      Transactions and monthly report tables render in a real browser
      (desktop and 390×844 stacked cards), then the excerpt is visible under
      the title, muted, clamped to at most two lines without overflowing the
      title cell or causing horizontal page scroll, its `title` attribute
      holds the full comment, and a comment-free row has no excerpt element
      (covered by scenario `transaction-comments` in
      `tests/e2e/scenarios/`).

### Performance `[bench]`

- [ ] `[bench]` Given the affected record encode/decode/validation and
      load/write smoke scenarios, when
      `bun run bench -- --profile=smoke --only=<affected ids>` runs, then all
      budgets pass with no budget weakened.

No `[browser-manual]` criteria: all visual checks above are scriptable in the
real-browser suite.

## Task breakdown

1. **Format & codecs (frontend only):** update `util/records.js`
   (`RECORD_FORMAT_VERSION`, transaction v2 validation with required string
   `comment`); `util/upgrades.js` (`CURRENT_RECORD_VERSION`, pure v1→v2 step
   for all kinds); `util/crypto.js` (`RECORD_FORMAT_VERSION = 2`, keep
   `RECORD_AAD_PREFIX`); update all fixtures (`tests/browser/crypto-fixtures.js`
   `insertEncryptedRecord`, `tests/browser/fixtures.js#seedTransaction`,
   screen/e2e seeds) to emit v2 payloads and `comment: ''` so seeded records do
   not trigger load-time upgrades, plus synthetic-version tests.
2. **Transaction mutation & creators:** extend `util/transactions.js`
   (`MAX_COMMENT_LENGTH`, allow/validate/normalise `comment`, preserve on
   omit, update `updateTransaction`, add `comment` to `list()` items); update
   `views/import.js`, `util/migration.js` (all mapped kinds v2),
   `util/delete-data.js`, `components/account-settings.js` (drop the literal
   `v: 1`), `src/client/js/bench/data.js` (`RECORD_VERSION = 2`, transaction
   `comment: ''`) and `tests/bench/lib/scenarios.js` as needed; verify copy
   paths (`util/tag-rules.js`, `views/tags.js`, `components/tag-chips.js`,
   `updateTransactionTitles`, delete-data) preserve `comment`.
3. **UI:** add `#edit-comment` to `transaction-edit-modal.hbs`, wire read/save
   in `components/transaction-actions.js`, add `comment` to
   `util/reports.js#monthlyReport` and `views/transactions.js` /
   `views/reports.js` models, add excerpts to both table templates, add
   `.app-transaction-comment` CSS using `--buu-*` tokens.
4. **Tests:** add/update unit (`tests/records.test.js`,
   `tests/transactions.test.js`, `tests/reports.test.js`,
   `tests/tagRules.test.js`, `tests/recordIndex.test.js`,
   `tests/vaultCrypto.test.js`, import/migration tests), route/privacy
   assertions, happy-dom browser tests (`tests/browser/transactions.ui.test.js`,
   `reports.ui.test.js`, fixtures), and the real-browser scenario
   `transaction-comments`. Run the scoped smoke bench (`--only` affected ids)
   because record codecs/load/shared engines are benchmarked.
5. **Docs:** add a `Revised by 040-transaction-comments.md` note to `005`, `010`,
   `013`, `014` and `017`; update `AGENTS.md` (editable transaction
   fields/comment, record version 2 and v1→v2 upgrade) and
   `docs/style-guide.md` (excerpt class) as needed; keep this spec as the
   source of truth.

## Open questions

- None blocking implementation. Follow-ups deliberately out of scope for this
  spec: CSV comment column mapping, comment search/filter, scrubbing comments
  during redaction, and multiple comments per transaction.
