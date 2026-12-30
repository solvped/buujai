# 043 — Data export and import (transactions CSV and full backup)

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `003-reporting.md`, `010-zero-knowledge-encryption.md`,
> `014-client-store-performance.md`, `017-account-settings-theme-and-session-security.md`,
> `020-modal-autofocus.md`, `036-mobile-and-small-screens.md`,
> `037-import-only-tagging-and-bulk-tags.md`, `040-transaction-comments.md`,
> `041-import-wizard-refinements.md`, `docs/style-guide.md`, `AGENTS.md`.
> Revises (read `043` as authoritative where it differs):
> - `001` / `041` — the `#/import` wizard gains optional **Comment column** and
>   **Tags column** mapping (the mapping step becomes six fields) and creates
>   missing tags from an imported Tags column. Its CSV format/detection/header/
>   preview/result flow is otherwise unchanged.
> - `017` — Settings gains `#data-card` **above** `#danger-zone-card` for the
>   JSON backup export/import; the danger-zone card keeps only Delete data /
>   Delete account.
> - `037` — enabled tagging rules still always run in `#/import`; when a Tags
>   column is mapped, imported tag names are added as **manual** assignments
>   alongside rule-sourced tags (manual wins if the same tag matches both). The
>   Settings backup import never evaluates rules and restores explicit tags as
>   manual assignments.
> - `040` — comments are imported via the wizard's optional Comment column and
>   carried in the JSON backup; the `#/import` bank CSV flow still works with no
>   Comment column mapped (empty comment).
> - `046` — Settings is sectioned (Account / Security); `#data-card` stays in
>   the Account section between `#appearance-card` and `#danger-zone-card` and
>   is visible on `#/settings` without switching sections. Card order here is
>   superseded by `046`.
> - `AGENTS.md` — Settings card order includes `#data-card` before
>   `#danger-zone-card`; Transactions page has `#transactions-tools-card`
>   above the All transactions card with `#export-csv-button`; exports require
>   password/passkey confirmation; the `#/import` mapping gains Comment/Tags
>   columns.
> Revised by `050-transactions-page-enhancements.md` —
> `#transactions-tools-card`'s context line is `Filters` and it holds only the
> search/filter controls (search, Year/Month defaulting to current year,
> labelled From/To date pickers, tags/untagged, clear, count pill);
> `#export-csv-button` moves out of the filter card into the All transactions
> header toolbar with class `btn btn-sm btn-outline-secondary`, left of the
> primary `#add-transaction-button` (header order `#bulk-tag-button`,
> `#bulk-delete-button`, `#export-csv-button`, `#add-transaction-button`).
> Export CSV still snapshots all transactions ignoring filters/search. This
> supersedes the 043 flow/test clauses placing Export CSV in
> `#transactions-tools-card`.
> Decisions confirmed with the user:
> - **CSV export** lives on the **Transactions page** (`#/transactions`) and
>   always exports **all transactions**, ignoring the current filters and
>   pagination.
> - **CSV import** happens on the **Import page** (`#/import`) through the
>   existing wizard, which gains optional Comment and Tags column mapping.
> - **JSON backup export and import** live together in a Settings Data card
>   immediately above the Danger zone card.
> - In `#/import`, enabled tagging rules always run when a Tags column is
>   mapped too; imported tags are manual and are added on top of rule tags.
> - The wizard's existing `Import duplicate rows` switch keeps its **default
>   off**; users can turn it on to import overlapping/exported rows.
> - JSON backup contains exactly four data sets: **transactions, tags, tagging
>   rules and redaction rules**. Account settings, import history, sessions,
>   passkeys and vault/recovery data are excluded.
> - JSON backup import is **merge only**, always adds every backup transaction,
>   reuses matching tags, skips exact duplicate rules, and writes all restored
>   assignments as `source: 'manual'`.
> - **Both exports require password/passkey confirmation** before a plaintext
>   file is downloaded (shared confirm modal, per action). Imports keep their
>   preview + confirm and do not ask for a password.
> - The **Transactions page** gets a compact `#transactions-tools-card` above
>   the All transactions card, laid out like the report filter card: title
>   line, then `#export-csv-button` in the toolbar **below** the title, with no
>   extra description copy (future date/title/comment filters use this card).
> - The **backup import modal** uses the wide modal class (`app-modal-wide`,
>   like About/What's new) so the summary and preview have room.
> - The export password prompt matches the other password-confirmation modals:
>   label `Confirm your password`, `autocomplete="current-password"`, no
>   helper copy. It is a real `<form>` with a hidden readonly username/email
>   field (`autocomplete="username"`) and a non-`confirm` password input id
>   (`#export-password`, `name="password"`), so password managers on Settings
>   treat it as confirming the existing password instead of offering a new
>   password (the old `#export-confirm-password` id is removed).

## Summary & motivation

Users need two ways to move data:

1. **A spreadsheet-friendly transactions CSV** with
   `date`, `title`, `amount`, `comment` and `tags`. Export belongs on the
   Transactions page where the data lives; import belongs on the Import page
   where CSV files already enter the app. The existing `#/import` wizard learns
   optional Comment and Tags columns, so both bank CSVs (unchanged) and Buujai
   exports import through one mapping/preview/commit flow.
2. **A full JSON backup/restore** containing transactions, tags, tagging rules
   and redaction rules, so a user can move their complete setup to a new
   instance or keep an off-site copy. Backup export/import lives in Settings
   near the destructive data controls.

All files are generated and read **entirely in the browser**. Exported files are
plaintext on the user's device (the UI warns about that); no file or plaintext
record is ever sent to the server. Import writes encrypted records through the
existing `encrypted-store` and `/api/records` batch API, preserving the
zero-knowledge model (`010`).

## Goals

- Add a compact `#transactions-tools-card` above the All transactions card on
  `#/transactions`, with `#export-csv-button` (**Export CSV**) in its toolbar
  for future date/title/comment filters. It downloads every transaction as
  `buujai-transactions-YYYY-MM-DD.csv` with header
  `date,title,amount,comment,tags`, regardless of active filters.
- Extend the `#/import` wizard with optional **Comment column** and **Tags
  column** mapping, header synonym suggestions, comment/tag preview display,
  new-tag creation on commit, and manual tag assignment alongside rule tags.
- Add a Settings `#data-card` above `#danger-zone-card` with
  `#export-backup-button` (**Export backup**) and `#import-backup-button`
  (**Import backup**) for the JSON backup format; the backup import modal uses
  `app-modal-wide`.
- Require password/passkey confirmation for both exports through a shared
  confirm modal; imports keep preview + confirm with no re-auth.
- Keep `#export-csv-button` visually separate from the selection-only bulk
  actions (`#bulk-tag-button`, `#bulk-delete-button`) in the All transactions
  header.
- Make JSON backup export/import strict, versioned, merge-only and lossless for
  the four data sets (tag colors, rule fields/order, transaction comments and
  tag references preserved).
- Keep all existing `#/import` bank CSV behaviour, duplicate default (skip),
  rules, reports and DOM contracts unchanged except for the two new optional
  mapping columns and manual imported tags.
- Keep zero-knowledge: no new server endpoint, schema migration, record format
  version bump, dependency, or plaintext in requests, server rows or logs.

## Non-goals

- **Account/settings migration**: no currency, inactivity timeout, theme,
  `account_settings`, sessions, trusted devices, passkeys, recovery codes,
  invites, vault envelope, Secret Key or password data in the backup.
- **Import history migration**: `import_batch` records are not exported or
  restored. Each import operation still writes its own new `import_batch`
  record as today.
- **Replace/overwrite/delete mode**: JSON backup import never deletes existing
  records and never overwrites an existing tag/rule. There is no "replace all"
  option.
- **Backup transaction deduplication**: every transaction in a backup is
  created as a new transaction even when an identical fingerprint exists or
  repeats within the file.
- **Changing the wizard's duplicate default**: `Import duplicate rows` remains
  off by default; users opt in to add duplicate rows.
- **Evaluating tagging rules during JSON backup import** or re-applying rules to
  existing transactions.
- **Scrubbing comments during PII redaction**: redaction continues to process
  titles only (`009`/`040`); imported comments are stored as given.
- **Column mapping for arbitrary rule/redaction data** or CSV carriage of
  tagging/redaction rules; rules travel only in the JSON backup.
- **Server-side parsing/storage/export**, encrypted/zip backups,
  spreadsheet-formula neutralisation, multiple files, XLSX/OFX/QIF, or any new
  runtime dependency.
- **Per-row selective restore / undo / import reports on other views.**

## User stories & flows

- As a user, I want an **Export CSV** button on my Transactions page so I can
  download all my transactions with dates, titles, amounts, comments and tag
  names and inspect them in a spreadsheet.
- As a user, I want to import that CSV back through the existing Import wizard,
  mapping the date, title, amount, comment and tags columns, so comments and
  tags come back and missing tags are created.
- As a user, I want a single JSON backup containing my tags, tagging rules and
  redaction rules so that I can restore my setup on a new instance from
  Settings.
- As a user, I want importing a backup into an account that already has data to
  be safe: it adds new data, reuses matching tags, skips exact duplicate rules
  and never deletes anything.
- As a user, I want to be clearly warned that exported files are not encrypted.

### Flow — export CSV from Transactions

1. Open `#/transactions` (signed in, vault unlocked). A compact
   `#transactions-tools-card` (`app-card app-filter-card`) sits above the All
   transactions table card: `Transactions tools` on the context/title line,
   then a `.app-toolbar` row **below** it containing `#export-csv-button`
   (**Export CSV**, `btn btn-outline-secondary app-pill`). There is no extra
   description/copy line. The All transactions card header keeps only
   `#bulk-tag-button` and `#bulk-delete-button`.
2. Click `#export-csv-button`. `#export-confirm-modal` opens (see
   §Flow — confirm plaintext export). Cancel/close stops with no download.
3. After confirmation, the client snapshots **all**
   `store.getAll('transaction')` and `store.getAll('tag')` records (ignoring the
   current hash filters and pagination) and the current account currency
   (`accountSettings.get().currency`), builds the CSV with
   `util/data-transfer.buildExportCsv`, and triggers a local download of
   `buujai-transactions-YYYY-MM-DD.csv` (UTC date).
4. A toast reads `Exported N transactions` (`N` = all transaction count,
   including `0`; a header-only file is still downloaded when there are no
   transactions). No fetch request is made beyond the password-confirmation
   verify call (password accounts only).

### Flow — confirm plaintext export (shared modal)

Both export buttons (`#export-csv-button` on Transactions and
`#export-backup-button` in Settings) open `#export-confirm-modal` in the view's
existing modal container (`#transactions-modals` / `#settings-modals`) before
building or downloading any file:

1. Modal content depends on the auth mode
   (`session.getState().authMode === 'passkey'`):
   - **Password account:** the password field sits in a real
     `<form id="export-confirm-form" novalidate>` with a visually-hidden,
     readonly username input `#export-username` (`name="username"`,
     `autocomplete="username"`, value = signed-in account email,
     `tabindex="-1"`, `aria-hidden="true"`). Password input `#export-password`
     (`name="password"`, label exactly `Confirm your password` — same wording
     as delete-data/delete-account/vault-reset modals, `[data-autofocus]`,
     `autocomplete="current-password"`); its id/name must not contain the word
     `confirm` (the old `#export-confirm-password` id is removed), and there
     is no helper text under the field. Submit button
     `#export-confirm-submit` (`Export`, `type="submit"` in the form / `form`
     attribute) is disabled until the password field is non-empty. Form submit
     (prevented default) calls `api.session.verify({ password })`.
   - **Passkey account** (including recovery-code sessions): no password
     field; copy says `Confirm with your passkey to export.` Submit calls
     `stepUp.confirm({ purpose: 'export-data' })` (a recovery-code grant within
     10 minutes passes without a prompt; otherwise the shared
     `#passkey-waiting` overlay and passkey prompt appear). No password is
     collected or sent.
2. Copy distinguishes the file:
   - CSV: title/body `Export transactions CSV`; `This downloads a plaintext CSV
     file of all transactions. Keep it somewhere safe.`
   - Backup: `Export backup`; `This downloads a plaintext JSON backup of your
     transactions, tags, tagging rules and redaction rules. Keep it somewhere
     safe.`
3. Cancel (`#export-confirm-cancel`), X, Escape/backdrop close with no file,
   no toast, and no fetch. While verifying, cancel/X are disabled and the
   submit button shows the spinner/disabled state.
4. Wrong password (`401 INVALID_PASSWORD`) shows `Incorrect password` in
   `#export-confirm-error`, keeps the modal open, enables submit again, and
   downloads nothing. Other verify/step-up errors show their message inline
   with the modal open and download nothing. A cancelled passkey prompt shows
   the existing cancelled message and downloads nothing.
5. On success the modal closes and the export proceeds (build snapshot,
   download, toast `Exported N transactions` / `Backup exported`). The same
   modal is used on both pages; no confirmation state is cached for later
   exports (each export confirms again). Imports do not use this modal.

### Flow — import CSV on Import page

1. Open `#/import` and select/drop a CSV file as today (`001`/`041`).
2. On the Map step, the Column mapping card shows six fields:
   - **Date column** (`#map-date`, required)
   - **Title column** (`#map-title`, required)
   - **Amount column** (`#map-amount`, required)
   - **Sign column (optional)** (`#map-sign`)
   - **Comment column (optional)** (`#map-comment`)
   - **Tags column (optional)** (`#map-tags`)
   Each optional select lists a `None` choice plus every column 1…`columnCount`.
3. For a Buujai export CSV (`date,title,amount,comment,tags` header), default
   mapping suggests date/title/amount by the existing suggestions and
   comment/tags by header synonyms (`comment`/`comments`/`note`/`notes`;
   `tags`/`tag`/`labels`/`label`). The user can change or clear any optional
   mapping. A headerless or unknown bank CSV leaves comment/tags at `None`.
4. Continue to preview as today. Preview rows show:
   - `comment` under the title in the preview table (escaped, using the
     transaction comment excerpt style) when the Comment column is mapped;
   - all tag names in the Tags column: names from the mapped Tags column plus
     any names produced by enabled tagging rules, deduplicated
     case-insensitively;
   - a warning `N new tag(s) will be created on import` when mapped tag names
     are not present in the store.
   Invalid comment (>2000 normalized chars) or tag cells (>64-char names) mark
   the row as an error and show the field error as today.
5. `Import duplicate rows` keeps its current default (`skip`); turning it on
   imports duplicate rows as today. Commit (`#commit-button`) imports all valid
   (or valid + duplicate, if switched on) rows exactly as `001`/`037` do,
   except:
   - missing tag records for mapped tag names are created once, using
     `#6c757d` and `createdAt = now`; existing tags match case-insensitively
     and keep their name/color;
   - each inserted transaction gets rule-sourced tag assignments from enabled
     rules (existing behaviour) **plus** manual assignments
     (`source: 'manual'`, `createdAt = now`) for its mapped tag names;
   - if a tag is produced by both a rule and the mapped Tags column, the
     transaction has one assignment for that tag and it is `manual`;
   - tags are created only from rows actually inserted (invalid rows and
     skipped duplicate rows create no tags or transactions);
   - comments from the mapped column are normalized (`CRLF`/`CR` → `LF`, trim)
     and stored on the transaction;
   - the single `store.applyBatch` still writes all new tags, transactions and
     the new `import_batch` record together (chunked internally).
6. Result page and toast flow are unchanged; `tagsApplied` counts include
   imported tag names. Rows without mapped Comment/Tags columns behave exactly
   as before (`comment: ''`, rule tags only).

### Flow — export JSON backup from Settings

1. Open `#/settings`. The `#data-card` appears between `#password-card` and
   `#danger-zone-card`.
2. Click `#export-backup-button` (**Export backup**). `#export-confirm-modal`
   opens (shared flow above); cancel makes no file.
3. After confirmation, the client snapshots all transactions, tags, tagging
   rules and redaction rules and downloads `buujai-backup-YYYY-MM-DD.json`
   built by `util/data-transfer.buildBackupJson`.
4. A toast reads `Backup exported`. No fetch request is made beyond the
   password-confirmation verify call (password accounts only).

### Flow — import JSON backup from Settings

1. On `#/settings`, click `#import-backup-button` (**Import backup**).
   `#backup-import-modal` opens in `#settings-modals` with a wide dialog
   (`app-modal-wide`) and `#backup-import-file` focused (020). Initially
   `#backup-import-confirm` is disabled and reads `Import backup`. No password
   or passkey confirmation is required for import; preview + confirm is the
   confirmation.
2. Choose or drop a `.json` file into `#backup-import-file` (accept
   `.json,application/json`). The file is read locally with
   `components/file-drop.readFile` (BOM/encoding aware); files larger than
   `MAX_DATA_IMPORT_BYTES` (25 MiB) are rejected.
3. While parsing/planning, confirm stays disabled and `#backup-import-status`
   reads `Reading file…`. JSON is parsed and validated strictly; any error
   shows in `#backup-import-error`, clears any previous plan and keeps confirm
   disabled.
4. A valid backup shows the summary counts in
   `#backup-import-summary-*`, the first 20 transactions in
   `#backup-import-preview-table`, and enables confirm (label `Import backup`)
   when at least one record would be created.
5. Confirm shows the standard spinner/disabled state and applies the prebuilt
   plan with **one** `store.applyBatch({ puts, deletes: [] })`. On success the
   modal closes, `#settings-view` re-renders, and the toast reads
   `Backup imported`. Imported records appear on their normal views.
6. On failure `#backup-import-error` shows the error, the modal stays open,
   confirm is re-enabled unless busy, and no partial cache changes remain.
7. Cancel (`#backup-import-cancel`), X or Escape closes with no writes and
   discards the plan. While busy, cancel/close are disabled and the modal does
   not close.

### Flow — restore a backup on a new instance

1. Old instance: Settings → Export backup. Old instance exports tags, rules and
   redaction rules as well as transactions.
2. New instance: sign in, open Settings → Import backup, select the JSON file.
3. Preview lists the transaction count, new/reused tags and new/skipped rules.
4. Confirm creates all transactions, tags (with original colors), tagging rules
   in their original relative order and redaction rules in their original
   relative order, plus one import batch. All restored assignments are
   `source: 'manual'`; rules are not evaluated during import.

## Domain model

No SQLite schema, encrypted record kind or record payload version changes. New
records use `upgrades.CURRENT_RECORD_VERSION` (`2`) and existing validators.
The CSV/backup file formats are plaintext **file formats** implemented in
`src/client/js/util/data-transfer.js` (export/backup) and
`src/client/js/util/import.js` (CSV import mapping/parsing).

### Constants

| Constant | Where | Value |
| -------- | ----- | ----- |
| `EXPORT_CSV_HEADERS` | `util/data-transfer.js` | `['date', 'title', 'amount', 'comment', 'tags']` |
| `BACKUP_FORMAT` | `util/data-transfer.js` | `'buujai-backup'` |
| `BACKUP_VERSION` | `util/data-transfer.js` | `1` |
| `MAX_DATA_IMPORT_BYTES` | `util/data-transfer.js` | `26214400` (25 MiB) |
| `MAX_DATA_IMPORT_TRANSACTIONS` | `util/data-transfer.js` | `50000` |
| `MAX_DATA_IMPORT_TAGS` | `util/data-transfer.js` | `10000` |
| `MAX_DATA_IMPORT_RULES` | `util/data-transfer.js` | `10000` (each of tagging and redaction rules) |
| `PREVIEW_ROW_LIMIT` | `util/data-transfer.js` | `20` |
| `DEFAULT_TAG_COLOR` | `util/data-transfer.js` | `'#6c757d'` |
| `TAG_SEPARATOR` | `util/import.js` | `';'` |
| `MAX_COMMENT_LENGTH` | `util/import.js` | `2000` |
| `MAX_TAG_NAME_LENGTH` | `util/import.js` | `64` |

### CSV export file

- Encoding UTF-8, **no BOM**, RFC 4180 style, line ending **CRLF** (`\r\n`)
  including after the header and after the final row.
- Header row exactly:
  ```
  date,title,amount,comment,tags
  ```
- One row per transaction in the account. Row order: `occurredOn` ascending,
  then `createdAt` ascending, then record `id` ascending (code-unit compare).
  Empty store produces the header row only.
- Columns:
  | Column | Value |
  | ------ | ----- |
  | `date` | Transaction `occurredOn` (`YYYY-MM-DD`). |
  | `title` | Transaction `title` as stored. |
  | `amount` | `money.minorToInput(amountMinor, accountCurrency)` — plain dot-decimal major units, leading `-` for negatives, no currency symbol/thousands separators, 0 decimals for JPY. |
  | `comment` | Transaction `comment` as stored (`''` when empty); may contain newlines. |
  | `tags` | Assigned tag names resolved from the tag snapshot, joined with `;`. Literal backslash → `\\`; literal semicolon → `\;`. Names sorted case-insensitively (`name.toLowerCase()` then raw code-unit compare; ties by tag id). Unknown tag ids are skipped. Empty string when untagged. |
- Field quoting: when a field contains `"`, `,`, `\r` or `\n`, wrap it in `"` and double internal `"`. Plain fields are unquoted. Empty fields are empty (e.g. `2026-03-01,Coffee,-4210,,Food`).
- CSV export contains **only** transactions and the tag names assigned to them;
  it does not export unassigned tags, tag colors, rules, redaction rules,
  account settings or import history.
- Filename `buujai-transactions-YYYY-MM-DD.csv` (UTC date); MIME
  `text/csv;charset=utf-8`.
- Tag cell helpers live in `util/import.js` (`escapeTagName`, `parseTagsCell`)
  and are shared by the exporter and the CSV importer.

### CSV import mapping (`#/import` wizard)

- `util/import.js` exports `escapeTagName`, `parseTagsCell`,
  `normalizeComment`, `MAX_COMMENT_LENGTH` and `MAX_TAG_NAME_LENGTH` in addition
  to its existing API. `parseTagsCell` semantics: split on unescaped `;`; `\\`
  → `\`; `\;` → `;`; any other backslash is literal; trim each name; drop
  empty names; deduplicate case-insensitively keeping first; each remaining
  name must be 1–64 characters or return an `INVALID_TAGS` error. Tag names may
  contain commas, quotes, newlines and unicode (CSV quoting handles them).
- `normalizeComment` matches `040`: CRLF/CR → LF, then trim outer whitespace;
  max 2000 characters after normalization (`COMMENT_TOO_LONG` otherwise).
- `FIELD_SYNONYMS` gains:
  - `comment`: `['comment', 'comments', 'note', 'notes']`
  - `tags`: `['tags', 'tag', 'labels', 'label']`
  `countSynonymMatches` includes these for header-row detection.
- `suggestMapping` returns `{ date, title, amount, sign, comment, tags }`;
  `comment`/`tags` are found from header synonyms when a header row exists and
  are `null` otherwise. `detectStructure.suggestedMapping` includes them.
- `views/import.js` `defaultOptions` includes
  `mapping: { date, title, amount, sign, comment, tags }` (comment/tags `null`
  unless suggested). `isMappingComplete` still requires only date/title/amount.
- `util/import.js#buildRows` reads `mapping.comment` and `mapping.tags`:
  - Unmapped (`null`/undefined/out of range) → row `comment: ''` and no
    imported tag names; existing behaviour unchanged.
  - Mapped comment: normalize the cell; >2000 normalized chars adds row error
    `{ field: 'comment', code: 'COMMENT_TOO_LONG', message: 'comment is more
    than 2000 characters long' }`; the row fails.
  - Mapped tags: parse with `parseTagsCell`; an error adds row error
    `{ field: 'tags', code: 'INVALID_TAGS', message }`; the row fails.
  - Valid rows include `row.comment` and `row.importedTagNames` (array of
    parsed names, in order, already deduped case-insensitively).
  - Existing `row.tagIds` remain rule-sourced tag ids; `row.tags` (preview
    names) is the case-insensitive deduplicated union of rule tag names and
    `importedTagNames`, preserving rule names first then imported names.
- Preview warning when any valid insertable row has an `importedTagNames` entry
  not matching an existing tag (case-insensitive): `{ code: 'NEW_TAGS',
  message: '<N> new tag(s) will be created on import', count: N }`. New tags
  are counted by distinct lowercased name across insertable rows.
- Redaction/scrubbing still processes titles only; mapped comments are not
  scrubbed. `applyTagRules` stays `true` (no new toggle, `037`).

### JSON backup file

Pretty-printed UTF-8 JSON (`JSON.stringify(value, null, 2) + '\n'`), no BOM,
filename `buujai-backup-YYYY-MM-DD.json` (UTC date), MIME `application/json`.

```json
{
  "format": "buujai-backup",
  "version": 1,
  "exportedAt": "2026-12-29T10:00:00.000Z",
  "tags": [
    { "id": "0123456789abcdef0123456789abcdef", "name": "Food", "color": "#6c757d" }
  ],
  "tagRules": [
    {
      "tagId": "0123456789abcdef0123456789abcdef",
      "match": "contains",
      "pattern": "coffee",
      "flags": null,
      "caseSensitive": false,
      "priority": 100,
      "enabled": true
    }
  ],
  "redactionRules": [
    {
      "position": 0,
      "match": "contains",
      "pattern": "Acme",
      "caseSensitive": false,
      "flags": null,
      "replacement": "[redacted]"
    }
  ],
  "transactions": [
    {
      "occurredOn": "2026-03-01",
      "title": "Coffee",
      "amountMinor": -4210,
      "comment": "",
      "tags": ["0123456789abcdef0123456789abcdef"]
    }
  ]
}
```

- `exportedAt`: ISO-8601 UTC timestamp; informational, ignored on import.
- `tags`: **all** tag records (including unused tags), sorted by
  `name.toLowerCase()`, raw `name`, then `id`; `color` is stored `#RRGGBB`; `id`
  is an opaque reference inside the file.
- `tagRules`: all tagging-rule records sorted by `priority` ascending, then
  `id` ascending. Fields exactly `tagId` (references a `tags[].id`), `match`,
  `pattern`, `flags`, `caseSensitive`, `priority`, `enabled`. Timestamps/record
  ids are not exported.
- `redactionRules`: all redaction-rule records sorted by `position` ascending
  (then record id). Fields exactly `position`, `match`, `pattern`,
  `caseSensitive`, `flags`, `replacement`. Timestamps/record ids are not
  exported.
- `transactions`: all transactions sorted by `occurredOn` ascending, then
  `createdAt` ascending, then `id` ascending. Fields exactly `occurredOn`,
  `title`, `amountMinor` (safe integer minor units, no conversion), `comment`,
  `tags` (tag reference ids in stored assignment order; no source/createdAt).
  Transaction `currency`, `fingerprint`, `source`, `importBatchId`, `sourceRow`,
  `createdAt` are not exported; import computes them from the target account.
- Empty data sets export as `[]`.
- Never includes `account_settings`, `import_batch`, sessions, vault data,
  invites or account info.

### JSON backup import validation

Strict and all-or-nothing: any schema/validation error rejects the whole file
with `#backup-import-error` and no writes. Unknown fields on known objects are
ignored (forward-compatible within version 1).

- Top level plain object with `format === 'buujai-backup'` and `version === 1`;
  `tags`, `tagRules`, `redactionRules`, `transactions` arrays. Item counts ≤
  `MAX_DATA_IMPORT_TRANSACTIONS` / `MAX_DATA_IMPORT_TAGS` /
  `MAX_DATA_IMPORT_RULES` (`IMPORT_TOO_LARGE`).
- Tags: plain object with unique non-empty `id` string (≤64 chars), `name`
  trimming to 1–64 chars (unique case-insensitively after trim in the file),
  `color` matching `^#[0-9a-fA-F]{6}$`.
- Tag rules: `tagId` references a tag `id` in the file; `match`, `pattern`,
  `flags`, `caseSensitive`, `priority`, `enabled` validated with the same rules
  as `tag_rule` records (`records.validateRecord` after mapping `tagId` to a
  placeholder valid id), including regex compilation/flags; `priority` safe
  integer ≥ `-10000`.
- Redaction rules: validated with `redaction.validateRule` and `redaction_rule`
  constraints (`position` non-negative integer unique within the file).
- Transactions: valid ISO `occurredOn`; `title` trims to 1–512; `amountMinor`
  safe integer; `comment` string ≤2000 raw UTF-16 units (normalized with
  `normalizeComment` on import and re-checked ≤2000); `tags` array of tag ids
  present in `tags`, no duplicates within the transaction.
- Errors name the section and 1-based index, e.g.
  `Invalid backup file: tagRules[2].pattern is required`. No partial import.
- `amountMinor` stays in minor units of the account currency at export time;
  import stamps the **current** account currency on every new transaction and
  never converts amounts (`017`).

### JSON backup merge planning

Plan built once at preview time, applied on confirm:

1. **Snapshot** existing tags, tag rules and redaction rules from `store` (no
   mutation). Existing records are never changed.
2. **Tags:** index existing tags by `String(name).trim().toLowerCase()` (same
   as `records.validateAll`). For each backup tag: reuse matching existing id
   (keep its name/color); otherwise create `{ name: trimmedName, color:
   backup.color, createdAt: now }` with a fresh id. Build
   `backupTagId -> targetTagId`.
3. **Transactions:** create every backup transaction in file order:
   - `v` current, `kind: 'transaction'`, `occurredOn`, `title.trim()`,
     `amountMinor`, `currency` = current account currency,
     `comment` = normalized comment,
     `fingerprint = importUtil.fingerprint({ occurredOn, title, amountMinor,
     currency })` (current account currency), `source: 'manual'`,
     `importBatchId` = new batch id, `sourceRow: null`, `createdAt: now`;
   - `tags`: one `{ tagId: targetTagId, source: 'manual', createdAt: now }` per
     mapped tag id in array order.
4. **Tagging rules:** sort backup rules by `priority` ascending (file order for
   ties). Duplicate key = resolved `targetTagId` + `match` + `pattern` + `flags`
   (`undefined`/`null` → `null`) + `caseSensitive` (ignore `enabled`, `priority`,
   timestamps). Compare against existing rules (same normalization) and rules
   already created in this import; skip exact duplicates
   (`tagRulesSkipped++`). Create new rules when absent:
   - new id, `tagId` target, `match`, `pattern`, `flags` (`null` for non-regex,
     backup value otherwise), `caseSensitive`, `enabled` from backup,
     `createdAt: now`, `updatedAt: now`;
   - `priority`: `nextPriority = max(100, highest valid existing rule priority
     + 100)` (ignore existing legacy priorities below `MIN_PRIORITY` when
     computing max; use `100` when none). Each **created** rule gets
     `nextPriority`, then increments by `100`; skipped rules do not consume a
     priority. Add the created key to the comparison set.
5. **Redaction rules:** sort backup rules by `position` ascending (file order
   for ties). Duplicate key = normalized `match`, `pattern`, `caseSensitive`,
   `flags`, `replacement` (ignore `position`, timestamps). Compare against
   existing rules and ones created in this import; skip duplicates
   (`redactionRulesSkipped++`). New rules get new ids, backup fields, and
   `position` = `highest existing position + 1` (or `0`) for the first created
   rule, incrementing by 1 per created rule; skipped rules do not consume a
   position. `createdAt: now`, `updatedAt: now`. Add created keys to the set.
6. **Import batch:** create exactly one new `import_batch` record for the
   operation (not restored from backup): new id, `filename` = sanitized basename
   of uploaded file (max 255), `byteSize` = UTF-8 byte length of uploaded text,
   `encoding` from `file-drop.readFile`, `status: 'committed'`, `rowCount` =
   number of backup transactions, `importedCount` = number of transactions
   created, `duplicateCount: 0`, `errorCount: 0`, `options: { format:
   'buujai-backup', version: 1 }`, `warnings: []`, `createdAt: now`,
   `committedAt: now`.
7. **Apply:** put every created tag, transaction, tagging rule, redaction rule
   and the import batch in one `store.applyBatch({ puts, deletes: [] })`.
   Nothing is written if planning/validation fails; the resulting set must pass
   `records.validateAll`.
8. Preview summary lines:
   - `Transactions to import: N`
   - `New tags: A (B reused)`
   - `New tagging rules: A (B duplicates skipped)`
   - `New redaction rules: A (B duplicates skipped)`
   Confirm is enabled when transactions + created tags + created tag rules +
   created redaction rules > 0; otherwise `#backup-import-status` shows
   `Nothing to import` and confirm stays disabled.

### CSV import commit planning (in `views/import.js`)

- Existing flow builds `insertable = rows` where `status === 'ok'` (or
  `duplicate` when `options.duplicates === 'import'`), `batchId`, transaction
  puts, and the `import_batch` put. New:
  - Collect `importedTagNames` from **insertable** rows only, deduped
    case-insensitively (trimmed).
  - Look up existing tags by lowercased trimmed name; create missing tag puts
    `{ v, kind: 'tag', name, color: '#6c757d', createdAt: now }` with fresh
    ids; build `nameKey -> tagId`.
  - Existing rule tag ids remain as before. For each inserted transaction,
    combine rule assignments and mapped-tag assignments: dedupe by `tagId`;
    mapped-tag assignments are `{ tagId, source: 'manual', createdAt: now }`
    and win over a rule assignment for the same tag id. Order: rule tags not
    also mapped (in existing rule order), then mapped tags (in parsed row
    order), each with `createdAt: now`.
  - Store `comment: row.comment || ''` on each transaction (always `''` when
    no Comment column is mapped).
  - `import_batch.options` contains the full mapping including `comment` and
    `tags`; counts and `warnings` (including `NEW_TAGS`) are as today.
  - All new tag puts, transaction puts and the batch put go into the single
    `store.applyBatch`; no plaintext/API change.
- `views/import.js` preview result/tag counts (`tagsApplied`) count the
  resolved names assigned to inserted transactions; the result table otherwise
  stays unchanged.

## API contract

**No new or changed endpoints, request/response shapes, status codes or server
files.** The frontend `api` module is unchanged. CSV/backup export makes **no**
network request. CSV import (`#/import`) and JSON backup import (Settings) read
local files in the browser and persist through existing `encrypted-store` →
`api.records.batch` (`POST /api/records/batch`), which receives only encrypted
record envelopes (AAD-bound, per-record IV) and existing quota limits (`021`).
Server tests continue to prove request bodies/DB rows never contain plaintext.

## CSV import

This spec changes the existing `#/import` wizard (`001`/`041`) by adding optional
Comment and Tags columns, as specified above. Existing delimiter/encoding
detection, header-row selection, date/number format detection, preview/errors,
duplicate handling default, redaction/title scrub, tagging rules and result step
are unchanged. Export CSV (`#export-csv-button`) and import CSV therefore
round-trip through the same mapping flow; Settings no longer imports or exports
CSV.

## Tagging rule engine

- No change to matching, validation, ordering, additive semantics or rules UI.
- `#/import` still always runs enabled tagging rules on imported titles
  (`037`). Mapped Tags-column names add manual assignments on top; if the same
  tag is both rule- and import-sourced, the single assignment is `manual`.
- Settings JSON backup import never compiles/evaluates rules; it restores tag
  rules as data only, in relative order after existing rules with fresh `100`-
  step priorities, skipping exact duplicates. Imported JSON assignments are
  always `source: 'manual'`.
- Redaction rules are restored only by JSON backup import, in relative order
  with fresh appended positions; no scrub runs automatically.

## Reporting

No change to yearly/monthly aggregation, charts, filters or tag grouping.
Imported CSV transactions/comments/tags and restored JSON data are visible to
reports after the store update; amounts use the account currency (CSV amount
strings parsed in that currency, JSON minor units not converted). Comments are
ignored by report totals.

## UI spec

- **Templates**
  - `templates/transactions-list.hbs`: add a compact
    `<section class="app-card app-filter-card" id="transactions-tools-card">`
    **above** the All transactions card, following the report filter card
    pattern: `<div class="app-filter-context">Transactions tools</div>` on the
    title line, then `.app-toolbar` **below it** containing
    `#export-csv-button` (`btn btn-outline-secondary app-pill`, text
    `Export CSV`). No description/helper paragraph is rendered. The All
    transactions card header keeps only `#bulk-tag-button` and
    `#bulk-delete-button`; keep all existing ids/disabled/selection behaviour.
    The tools card's toolbar is where future filters will sit.
  - `templates/import-step-map.hbs`: no structural change needed beyond the
    added fields from the view's `mappingFields` (comment/tags selects render
    in the existing Column mapping grid with ids `#map-comment`, `#map-tags`);
    keep 041 three-card layout and `#to-preview` disabled semantics.
  - `templates/import-preview-row.hbs`: render `comment` under the title when
    non-empty (escaped, `.app-transaction-comment` style) and render
    `row.tags` (union of rule + imported tag names) as today's Tags content;
    keep status/errors/raw columns and error rows.
  - `templates/settings.hbs`: insert `<section class="app-card" id="data-card">`
    between `#password-card` and `#danger-zone-card`. Title `Backup`; copy:
    `Export a full backup of your transactions, tags, tagging rules and redaction rules. Export files are not encrypted and are saved on this device. Import files are read in your browser only.`
    Buttons: `#export-backup-button` (`btn btn-outline-secondary`, text
    `Export backup`) and `#import-backup-button` (`btn btn-primary`, text
    `Import backup`). Danger zone keeps exactly `#delete-data-button` and
    `#delete-account-button`. No CSV controls in Settings.
  - `templates/backup-import-modal.hbs` (new): Bootstrap modal
    `modal fade`, dialog
    `modal-dialog modal-dialog-centered modal-dialog-scrollable modal-fullscreen-sm-down app-modal-wide`,
    id `backup-import-modal`, title `Import backup`, file input
    `#backup-import-file` (`type="file"`, `accept=".json,application/json"`,
    `data-autofocus`), help text, `#backup-import-status` (`role="status"`),
    `#backup-import-error` (`role="alert"`), `#backup-import-summary` (contains
    `#backup-import-summary-transactions`, `#backup-import-summary-tags`,
    `#backup-import-summary-tag-rules`,
    `#backup-import-summary-redaction-rules`), `#backup-import-preview-table`
    container; footer `#backup-import-cancel` (`btn btn-secondary`, `Cancel`)
    and `#backup-import-confirm` (`btn btn-primary`, `Import backup`, initially
    disabled). Preview/summary update in place.
  - `templates/export-confirm-modal.hbs` (new): shared Bootstrap modal
    `modal-dialog-centered modal-dialog-scrollable modal-fullscreen-sm-down`,
    id `export-confirm-modal`, title/body driven by the export kind.
    Password accounts render `<form id="export-confirm-form" novalidate>`
    wrapping the body + footer, containing hidden username
    `#export-username` (`type="email"` or `text`, `name="username"`,
    `autocomplete="username"`, `value="{{email}}"`, `readonly`,
    `tabindex="-1"`, `aria-hidden="true"`, `.visually-hidden`) and password
    field `#export-password` (`name="password"`, `type="password"`, label
    exactly `Confirm your password`, `data-autofocus`,
    `autocomplete="current-password"`, no `.form-text` helper). Passkey
    accounts show `#export-confirm-passkey-note` and no username/password
    fields (no password form). Includes `#export-confirm-error`
    (`role="alert"`), `#export-confirm-cancel` (`btn btn-secondary`, `Cancel`)
    and `#export-confirm-submit` (`btn btn-primary`, `Export`, disabled until
    a password is entered in password mode). Never use
    `#export-confirm-password`.
- **RequireJS modules**
  - `js/util/data-transfer.js` (new, pure): export constants;
    `buildExportCsv({ transactions, tags, currency, now })` returning
    `{ filename, text, count }`; `buildBackupJson({ transactions, tags, tagRules,
    redactionRules, now })` returning `{ filename, text }`; `parseBackupFile`
    / `validateBackup` / `planBackupImport` (or equivalent) returning preview
    model + put list; pure, no DOM/network, unit-testable. Uses
    `importUtil` (`fingerprint`, `escapeTagName`, `normalizeComment`,
    `MAX_COMMENT_LENGTH`), `money`, `format`, `records`, `redaction`,
    `tag-rules`, `crypto`, `upgrades`.
  - `js/util/import.js`: add constants/helpers and `buildRows`/mapping changes
    in §CSV import mapping; keep existing exports/behaviour.
  - `js/components/export-confirm.js` (new): `confirm({ container, kind,
    onConfirmed })` opens `export-confirm-modal.hbs` via
    `components/modal-focus.show` (password field focused for password
    accounts; `[data-autofocus]` on `#export-confirm-submit` for passkey
    accounts), passes the signed-in account email
    (`session.getState().user.email`) into `#export-username`, binds the form
    `submit` event with `preventDefault` to the same submit path as the
    button, handles password-account `api.session.verify({ password })` and
    passkey-account `stepUp.confirm({ purpose: 'export-data' })` (showing the
    shared passkey waiting overlay), inline errors, busy/cancel rules and
    closes before calling `onConfirmed()`. Cancel/close resolves with no
    callback. Uses `session.getState().authMode === 'passkey'` to choose the
    mode; recovery-code sessions use step-up's recovery grant path.
  - `js/components/data-transfer.js` (new): `exportCsv({ container })`,
    `exportBackup({ container })`, `openBackupImportModal({ container,
    onImported })`, and `downloadFile({ filename, text, mime })`. Both export
    functions first call `exportConfirm.confirm(...)` for the matching kind,
    and only after confirmation snapshot/build/download and show the export
    toast. `downloadFile` mirrors `components/recovery-kit.js#download` (Blob +
    `URL.createObjectURL` + temporary `<a download>`; never clicks under
    HappyDOM; revokes URL; returns `{ filename, text }` when download APIs are
    unavailable).
  - `js/views/transactions.js`: require `../components/data-transfer`, wire
    `#export-csv-button` click → `dataTransfer.exportCsv({ container:
    el.querySelector('#transactions-modals') })` (all transactions, regardless
    of list filters/pagination); keep every existing handler.
  - `js/views/settings.js`: require `../components/data-transfer` and
    `hbs!templates/backup-import-modal`; wire `#export-backup-button` →
    `dataTransfer.exportBackup({ container: el.querySelector('#settings-modals')
    })` and `#import-backup-button` →
    `dataTransfer.openBackupImportModal({ container:
    el.querySelector('#settings-modals'), onImported: render })`. Keep all
    existing wiring; render must not close an open import modal.
  - `js/views/import.js`: add comment/tags mappingFields and `defaultOptions`
    fields, bind mapping changes for `#map-comment`/`#map-tags` (existing
    loop handles fields), pass mapping/comment/tags through preview/commit,
    compute `NEW_TAGS` warning, create tag puts and manual assignments in
    `doCommit`, and keep existing rules/duplicates/result behaviour.
  - `js/templates/...` partial updates as above; no new server/API/record
    modules.
- **Bootstrap 5 components:** existing modal, file input, buttons, spinner,
  tables, badges, inline notes; no new plugin.
- **CSS:** reuse `.app-card`, `.app-filter-card`, `.app-filter-context`,
  `.app-toolbar`, `.app-pill`, `.table-responsive`, `.app-inline-note`,
  `.app-transaction-comment`, `.app-modal-wide` and Bootstrap utilities with
  `--buu-*` tokens; no new colour literals/framework. On phones
  (`≤ 575.98px`) the Transactions tools card toolbar wraps; the
  backup modal is full-screen/scrollable (`036`) and preview tables stay in
  `.table-responsive` with no horizontal page overflow.
- **Accessibility / focus:** backup modal autofocuses `#backup-import-file`
  (`data-autofocus` + `components/modal-focus.show`); export confirm modal
  autofocuses `#export-password` for password accounts and
  `#export-confirm-submit` for passkey accounts; error `role="alert"`, status
  `role="status"`; file label associated. Import wizard mapping selects keep
  their existing labels/ids and keyboard behaviour.
- **DOM/test contract:** keep all existing ids/hooks; new hooks are
  `#transactions-tools-card`, `#export-csv-button`, `#map-comment`,
  `#map-tags`, `#data-card`, `#export-backup-button`, `#import-backup-button`,
  `#export-confirm-modal`, `#export-confirm-form`, `#export-username`,
  `#export-password`, `#export-confirm-submit`, `#export-confirm-cancel`,
  `#export-confirm-error`, `#export-confirm-password` (removed; must not
  exist), `#backup-import-modal`, `#backup-import-file`,
  `#backup-import-status`, `#backup-import-error`, `#backup-import-summary*`,
  `#backup-import-preview-table`, `#backup-import-cancel`,
  `#backup-import-confirm`.
- **Events:** Transactions export button click; export confirm modal
  submit/cancel/close; Import wizard mapping select changes (existing delegated
  handler); backup modal file change / drop / confirm / cancel; cancel/X/Escape
  close only when not busy.

## Edge cases

- **Empty store export CSV:** header-only + trailing CRLF; toast
  `Exported 0 transactions`; downloads filename with UTC date.
- **Transactions filters:** exporting ignores the current hash filter/search/
  pagination and includes every stored transaction.
- **CSV quoting / multiline comments / CRLF:** export quotes commas/quotes/CR/
  LF; importing through the wizard parses quoted multiline comments and
  normalizes CRLF→LF and trims. Leading/trailing whitespace is trimmed by
  `csv.parse` (comments normalize anyway).
- **Ragged rows / blank rows:** existing wizard padding/blank-record handling
  applies; all-blank logical rows fail required fields as today.
- **Comment mapping:** unmapped column → `comment: ''`; empty cell → `''`;
  >2000 normalized chars → row error `COMMENT_TOO_LONG`; HTML/script-like text
  renders escaped in preview and lists; comments are not scrubbed by redaction.
- **Tags mapping:** `;`/`\` escapes round-trip; empty segments/whitespace
  ignored; case-insensitive duplicates within the cell collapse to first;
  names >64 chars fail the row; names matching existing tags case-insensitively
  reuse them (keep color); new names create `#6c757d` tags on commit; tags
  from invalid or skipped duplicate rows are not created; rule and imported
  tags union in preview; same tag from both is one manual assignment.
- **Duplicates:** wizard default skips duplicates unless `Import duplicate
  rows` is on; when on, rows import with their comments and mapped tags. JSON
  backup import always creates every backup transaction.
- **Header detection:** export CSV header `date,title,amount,comment,tags`
  detects header row via synonyms and suggests all five columns; headerless
  CSVs leave comment/tags `None`; unknown columns ignored as today.
- **Existing bank CSV unchanged:** no comment/tags mappings → empty comments,
  rule tags only, same preview columns/errors/summary/result.
- **JSON backup edge cases:** malformed JSON, wrong format/version,
  missing/non-array sections, duplicate tag ids/names, unknown tag references,
  invalid regex/flags, duplicate redaction positions, duplicate transaction
  tag references, missing fields, wrong types, over-cap arrays → whole-file
  error, no writes.
- **Merge collisions:** matching tags reused by name; appended tagging-rule
  priorities (`100` steps) and redaction-rule positions avoid duplicates;
  duplicate rules skipped; no existing record updated/deleted.
- **Backup with only tags/rules:** imports them plus import batch; enabled when
  at least one record would be created; empty backup/all duplicates with no
  transactions shows `Nothing to import` and stays disabled.
- **Export confirmation:** both exports require a fresh confirmation per click;
  wrong password/cancelled passkey/cancel downloads nothing and makes no
  export request; password accounts only call `api.session.verify` (never
  persist the password); passkey accounts never send a password. Import never
  asks for a password/passkey.
- **Zero-knowledge:** export uses decrypted in-memory records only; imports
  send only ciphertext via `store.applyBatch`; failures leave cache/DB unchanged
  (store rollback); toasts/errors never show Secret Keys.
- **Store immutability (`014`):** planning reads `getAll` snapshots and builds
  new payload objects; never mutates cached view objects/tag arrays.
- **Large files:** backup import caps 25 MiB / 50k transactions / 10k tags /
  10k rules with clear errors; preview renders 20 rows max; CSV wizard retains
  its 10 MiB / 50k row limits (existing); `applyBatch` chunks writes.
- **Mobile:** Transactions tools-card toolbar wraps; Import map/preview tables
  stay scrollable within cards; backup/export-confirm modals are full-screen
  scrollable with reachable footers; no horizontal page overflow. The wide
  `.app-modal-wide` dialog still becomes full-screen at `≤ 575.98px`.

## Acceptance criteria

Tag every criterion with its verification tier (`AGENTS.md` §Browser acceptance
testing).

### Pure export/import logic `[unit]` (`tests/dataTransfer.test.js`, `tests/import.test.js`)

- [ ] `[unit]` Given transactions with empty/multiline comments, tags, no tags,
      and tag names containing `;` and `\`, when `buildExportCsv` runs, then it
      emits exact header `date,title,amount,comment,tags`, CRLF endings, RFC
      4180 quoting, ISO dates, dot-decimal amounts in the passed currency (JPY
      0 decimals), escaped semicolon/backslash tag names, deterministic row/tag
      order, and filename `buujai-transactions-YYYY-MM-DD.csv`; empty store
      yields header + CRLF.
- [ ] `[unit]` Given tags (used and unused), tag rules and redaction rules,
      when `buildBackupJson` runs, then the parsed JSON has `format:
      'buujai-backup'`, `version: 1`, `exportedAt`, all tags with original ids,
      names and `#RRGGBB` colors, all tag rules (incl. `flags`, `priority`,
      `enabled`) sorted by priority, all redaction rules sorted by `position`,
      all transactions with `amountMinor`, `comment` and tag ids, no account
      settings/import batches/item timestamps, and filename
      `buujai-backup-YYYY-MM-DD.json`.
- [ ] `[unit]` Given `parseTagsCell`/`escapeTagName` in `util/import.js`, then
      empty/whitespace returns `[]`; `;` and `\\` escapes round-trip; unescaped
      `;` splits; empty segments drop; case-insensitive duplicates keep first;
      names >64 characters return `INVALID_TAGS`; other backslashes stay
      literal.
- [ ] `[unit]` Given the CSV wizard's mapping/suggestions, then header synonyms
      detect `comment`/`comments`/`note`/`notes` and
      `tags`/`tag`/`labels`/`label`; `detectStructure` suggests them; a
      headerless file leaves `comment`/`tags` `null`; existing date/title/amount
      suggestion behaviour and `isMappingComplete` requirements are unchanged.
- [ ] `[unit]` Given `buildRows` with mapped Comment/Tags columns, then valid
      rows carry normalized comment and parsed imported tag names; comments
      >2000 or invalid tag cells produce row errors (`COMMENT_TOO_LONG`,
      `INVALID_TAGS`) and exclude the row; unmapped columns produce
      `comment: ''` and unchanged rule-only tags; `row.tags` preview union
      dedupes rule/imported names; `NEW_TAGS` warning counts distinct new names
      across valid rows.
- [ ] `[unit]` Given enabled tagging rules and a mapped Tags column, then
      preview/commit rows include both rule tag ids and imported tag names;
      commit combines them with manual winning for the same tag id; if a tag
      name matches an existing tag case-insensitively the existing id/color is
      reused, missing names create `#6c757d` tags, and tags from invalid or
      skipped-duplicate rows are not created.
- [ ] `[unit]` Given JSON backup validation, then wrong `format`/`version`,
      non-arrays, missing fields, wrong types, invalid regex/flags, duplicate
      tag ids/names, duplicate redaction positions, unknown tag references,
      duplicate transaction tag references and over-cap arrays each reject the
      whole file with a descriptive error and no plan; malformed JSON fails.
- [ ] `[unit]` Given a JSON backup imported into an empty account, then tags
      are created with backup colors, every transaction is created with current
      account currency/computed fingerprint/normalized comment, every
      assignment is `source: 'manual'`, tagging rules are created in relative
      order with appended priorities, redaction rules in relative order with
      positions `0..n-1`, one import batch is included, and
      `records.validateAll` passes.
- [ ] `[unit]` Given a JSON backup imported into an account with existing
      tags/rules, then matching tags (case-insensitive trim) are reused with
      existing color, new tags appended, exact duplicate tagging/redaction
      rules skipped (ignoring priority/position/enabled/timestamps for the
      key), non-duplicates appended with priorities `+100` steps and positions
      after the existing max, existing records unchanged, and every backup
      transaction still created even with an existing fingerprint.
- [ ] `[unit]` Given invalid backup files or planning failures, then no records
      are mutated/created, errors carry the specified codes/messages, and
      builders/planners never mutate input transaction/tag/rule objects.

### Transactions/Import/Settings UI & store `[browser]`

- [ ] `[browser]` Given `#/transactions`, then `#transactions-tools-card`
      (`app-card app-filter-card`) exists above the All transactions card, its
      `Transactions tools` title/context renders above `#export-csv-button`
      (`Export CSV`, `app-pill`) in `.app-toolbar` (button appears after the
      title in the DOM and below it in layout), no
      `Export all transactions as CSV` description text is rendered, and the
      All transactions header has only `#bulk-tag-button` and
      `#bulk-delete-button`.
- [ ] `[browser]` Given seeded transactions (including a hash filter/pagination
      state) on `#/transactions`, when `#export-csv-button` is clicked, then
      `#export-confirm-modal` opens instead of downloading; for password
      accounts it renders `<form id="export-confirm-form">` with hidden
      `#export-username` (`autocomplete="username"`, value = account email,
      readonly/aria-hidden) and `#export-password` (`name="password"`, label
      `Confirm your password`, `autocomplete="current-password"`, no helper
      text), and `#export-confirm-password` does not exist; cancel/X/Escape
      closes with no download/toast/fetch; entering a wrong password shows
      `Incorrect password`, stays open and downloads nothing; entering the
      correct password calls `api.session.verify`, closes, downloads all
      transactions as `buujai-transactions-YYYY-MM-DD.csv` (MIME
      `text/csv;charset=utf-8`, full CSV text) and shows toast
      `Exported N transactions`; no other fetch request is made
      (`tests/browser/data-transfer.ui.test.js` / `transactions.ui.test.js`).
- [ ] `[browser]` Given a passkey account on `#/transactions` or `#/settings`,
      when an export is confirmed, then no username/password form fields
      (`#export-username`, `#export-password`,
      `#export-confirm-password` absent), copy mentions the passkey, submit
      runs `stepUp.confirm` (fake authenticator) / recovery grant, cancel
      shows the cancelled error and downloads nothing, and success downloads
      the file with no password sent (`tests/browser/passkeys.ui.test.js` /
      `data-transfer.ui.test.js`).
- [ ] `[browser]` Given `#/import` map step with a Buujai export CSV, then
      `#map-comment` and `#map-tags` exist and are preselected to the comment
      and tags columns, mapping change updates options/preview, and clearing
      them leaves optional fields unset while Continue stays enabled;
      `tests/browser/import.ui.test.js`.
- [ ] `[browser]` Given a CSV with mapped Comment/Tags and enabled tagging
      rules, when previewed and imported, then preview shows the comment under
      the title, Tags shows the union of rule/imported names, and the new-tags
      warning appears; committing creates missing tags, stores comments, adds
      manual imported assignments plus rule assignments, dedupes same tag with
      manual source, writes one batch, and shows the existing result/tags
      counts; unmapped bank CSV behaviour and duplicate default (skip) are
      unchanged; turning on `Import duplicate rows` imports duplicates with
      their comments/tags.
- [ ] `[browser]` Given an invalid comment/tags cell row in the wizard, then
      the row is an error with the field message, is not inserted, and creates
      no tag records; existing preview/error/duplicate flows still work.
- [ ] `[browser]` Given `#/settings`, then `#data-card` exists between
      `#password-card` and `#danger-zone-card` with `#export-backup-button`
      and `#import-backup-button` only (no CSV buttons in Settings); the
      Danger zone still contains only `#delete-data-button` and
      `#delete-account-button`.
- [ ] `[browser]` Given seeded data on Settings (where
      `#change-password-form` with `new-password` fields also exists), when
      `#export-backup-button` is clicked, then the shared
      `#export-confirm-modal` opens with backup copy and the same
      `<form id="export-confirm-form">` containing hidden `#export-username`
      (account email) and `#export-password` (label `Confirm your password`,
      `autocomplete="current-password"`), with no
      `#export-confirm-password`; after successful confirmation the download
      helper receives filename `buujai-backup-YYYY-MM-DD.json` and valid JSON
      containing all four data sets, toast reads `Backup exported`, and no
      fetch occurs except password verify; cancel/wrong password downloads
      nothing.
- [ ] `[browser]` Given `#import-backup-button` is clicked, then
      `#backup-import-modal` opens with class `app-modal-wide` and
      `#backup-import-file` auto-focused, `#backup-import-confirm` disabled
      reading `Import backup`, cancel/X/Escape closes without writes/requests,
      and no password or passkey prompt appears for import.
- [ ] `[browser]` Given a valid JSON backup selected, then summary lines show
      transactions/new/reused tags/new/skipped rules and first 20 transaction
      rows; confirm reads `Import backup` and is enabled when records would be
      created; confirming writes all backup transactions/tags/rules/redaction
      rules and one import batch via `store.applyBatch`, closes the modal,
      re-renders Settings, shows toast `Backup imported`, and the data appears
      on `#/transactions`, `#/tags`, `#/rules` and `#/redaction` after
      navigation.
- [ ] `[browser]` Given a JSON backup imported twice, then the second import
      adds all backup transactions again but reuses all tags and skips all
      duplicate tagging/redaction rules (summary counts reflect that).
- [ ] `[browser]` Given invalid JSON, wrong backup version, malformed schema,
      oversized backup, or a failed `applyBatch`, then
      `#backup-import-error` shows an error, confirm state resets
      appropriately, no partial records appear, and no plaintext is shown in
      errors/toasts.
- [ ] `[browser]` Given a CSV or backup import, then request bodies and DB rows
      contain no plaintext titles/comments/tag names/patterns/replacements/
      filenames (only encrypted envelopes), and parse/planning never mutates
      cached store view objects (`014`).
- [ ] `[browser]` Given a width-390 env, then the Transactions tools card
      toolbar wraps without horizontal page overflow, the Import
      mapping/preview cards remain usable/scrollable, the backup and
      export-confirm modals are full-screen scrollable with reachable footers
      (wide class stays full-screen at phone width), and no page-level
      horizontal scroll is introduced (`tests/browser/mobile.ui.test.js` /
      `data-transfer.ui.test.js`).

### Server ciphertext invariants `[api]` (`tests/records.route.test.js`)

- [ ] `[api]` Given imports that create transactions, tags, tagging rules,
      redaction rules and an import batch, then persisted `encrypted_records`
      rows and `/api/records/batch` request bodies contain only envelope
      metadata/ciphertext, decrypting them yields the original plaintext
      records, and no plaintext title/comment/tag/pattern/replacement/filename
      appears in requests, responses or logs.

### Real browser download/upload & presentation `[e2e]`

- [ ] `[e2e]` Given a seeded password account in a real browser (desktop and
      phone viewport), when the user confirms the password in
      `#export-confirm-modal` for the Transactions CSV export and the Settings
      backup export, then both downloads complete with the expected filenames,
      CSV starts with the exact header and contains the seeded comment/tag
      data, JSON parses with the four arrays, no external request or
      page/console error occurs, the tools card sits above All transactions
      with the button below its title and no description copy, and the
      Transactions cards render without horizontal overflow (covered by
      scenario `data-export-import` in `tests/e2e/scenarios/`).
- [ ] `[e2e]` Given those downloaded CSV and JSON files, when the user imports
      the CSV through `#/import` (mapping comment and tags) and imports the
      JSON backup through Settings in a real browser, then the wizard
      preview/commit succeeds and the backup modal is visibly wider than a
      standard modal (`.app-modal-wide` computed max-width/width, full-screen
      on phone), import needs no password/passkey prompt, and the restored
      transactions/tags/rules/redaction rules are visible on their pages; the
      mapping/backup modal layouts fit desktop and phone widths with no page
      overflow (covered by scenario `data-export-import`).

No `[browser-manual]` criteria. No `[bench]` criteria: this spec changes no
benchmarked crypto/store/engine path and adds no budget.

## Task breakdown

1. **Pure modules:** create `src/client/js/util/data-transfer.js` (CSV export
   builder using `importUtil.escapeTagName`, JSON backup builder, strict
   validator, merge planner, constants); extend `src/client/js/util/import.js`
   with `escapeTagName`/`parseTagsCell`/`normalizeComment`/constants, comment/
   tags synonyms and suggested mapping, `buildRows` comment/tags parsing and
   row fields/warnings. Keep pure logic DOM/network-free.
2. **CSV wizard UI:** update `views/import.js` mapping fields/options/bindings,
   preview model/template comment display and `NEW_TAGS` warning, and commit
   planning to create missing tags and add manual assignments alongside rule
   tags (manual precedence). Keep duplicate default off, result flow and
   existing bank CSV behaviour.
3. **Export confirmation:** add `components/export-confirm.js` and
   `templates/export-confirm-modal.hbs`; gate `exportCsv`/`exportBackup` behind
   password-account `api.session.verify` or passkey `stepUp.confirm` with
   inline errors/busy/cancel; no password on import.
4. **Transactions export UI:** add the compact `#transactions-tools-card`
   above the All transactions card in `templates/transactions-list.hbs` with
   `#export-csv-button` in its toolbar; remove the export button from the bulk
   selection toolbar; wire `views/transactions.js` to
   `components/data-transfer.js#exportCsv({ container })`.
5. **Settings backup UI:** update `templates/settings.hbs` (`#data-card` with
   `#export-backup-button` / `#import-backup-button` above Danger zone), add
   `templates/backup-import-modal.hbs` with `app-modal-wide`, wire
   `views/settings.js` / `components/data-transfer.js` JSON-only modal
   preview/confirm/errors and confirmed backup export.
6. **Docs:** update `AGENTS.md` (card order, `#transactions-tools-card`/
   export button, export confirmation, import mapping comment/tags, backup
   card) and revision notes in `001`, `017`, `037`, `040`; add any reusable
   style note to `docs/style-guide.md` only if new classes are introduced.
7. **Tests:** add `tests/dataTransfer.test.js`, extend `tests/import.test.js`,
   add/update `tests/browser/data-transfer.ui.test.js`,
   `transactions.ui.test.js`, `import.ui.test.js`, `passkeys.ui.test.js`,
   `mobile.ui.test.js` for `[browser]` criteria, add route ciphertext
   assertions, and update `tests/e2e/scenarios/data-export-import.e2e.js`.
8. **Verify:** run scoped `bun test tests/dataTransfer.test.js`,
   `bun test tests/import.test.js`, the browser suites, then `bun test`, and
   `bun run e2e -- --only=data-export-import` (`015`). No bench run required.

## Open questions

- None blocking implementation. Deliberately out of scope for follow-ups:
  encrypted/zip backups, account-settings backup, import-history backup,
  replace/delete import mode, scheduled backups, mapping rules/redaction data
  in CSV, and per-import apply-rules toggle.
