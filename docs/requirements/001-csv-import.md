# 001 — CSV transaction import

> Status: implemented
> Owner: javascript-architect
> Depends on: none (this is the first spec)
> Related: `002-tagging-rules.md` (rule CRUD + re-apply — written),
> `003-reporting.md` (yearly/monthly overview — written),
> `004-auth.md` (sessions/users — not yet written)

## Summary & motivation

Buujai's whole reason to exist is turning a bank's CSV export into a readable
budget. Every downstream feature (tagging, reporting) depends on transactions
existing, and the only realistic way to create them is to import a file whose
shape we do not control: different delimiters, different column order, unknown
header position, localised dates and amounts.

This spec defines a **staged, server-side CSV import**: the user uploads a file,
the server parses it once into an authoritative in-memory/DB representation,
detects its structure, and hands the frontend enough information to drive a
mapping wizard. The user confirms the mapping, previews the parsed rows with
per-row validation, and commits — which inserts `Transaction` rows in a single
database transaction and applies tagging rules.

The importer must never fail the whole file because of one bad row. Bad rows are
reported, good rows import.

## Goals

- Accept a CSV of arbitrary layout and produce a canonical list of transactions
  with `date` (ISO `YYYY-MM-DD`), `title` (string), and `amount` (integer minor
  units, signed).
- Auto-detect delimiter, encoding, header row, column mapping, date format, and
  decimal format; allow the user to override every one of them.
- Preview parsed + validated rows before committing, with duplicates flagged.
- Commit atomically, apply tagging rules, and report a summary.
- Parse CSV with plain JavaScript — **no new runtime dependency**.
- Keep the frontend network surface to the single `api` AMD module.

## Non-goals

- **Authentication / users.** Single implicit user for now. `transactions` keeps
  a `user_id` column (nullable, unused) so `004-auth` can adopt it without a
  data migration.
- **Tag rule CRUD and re-application to existing transactions.** Owned by
  `002-tagging-rules.md`. This spec only consumes stored rules at commit time.
- **Reporting UI / charts.** Owned by `003-reporting.md`.
- **Manual transaction entry, editing, deletion.** Separate spec.
- **Multi-currency conversion.** One app-wide currency; a `currency` column
  exists per transaction but is always the configured value.
- **OFX / QIF / XLSX parsing.** CSV only (a delimiter-separated text file).
- **Scheduled/automatic re-import of a file from disk.** Upload only.
- **CSV export.**

## User stories & flows

- As a user, I want to upload my bank's CSV and tell Buujai which column is the
  date, so that my transactions are created without renaming the file.
- As a user, I want to see what Buujai thinks each row means before I commit, so
  that I can catch a wrong date format before it pollutes a whole year.
- As a user, I want duplicates detected so that importing an overlapping export
  does not double my spending.
- As a user, I want one broken row to be skipped and explained, not to abort the
  import.

### Flow — mapping wizard

1. **Select file.** User opens `#/import`, picks or drops a `.csv`/`.txt` file.
2. **Upload.** Client decodes the file to a string (BOM-aware, see §CSV import),
   then `api.imports.create({ filename, content })`. Server stages the batch,
   sniffs structure, returns `structure`.
3. **Map.** Wizard shows: detected delimiter (editable), header-row selector
   (radio list of the first 10 records, each rendered as a row of cells, plus
   "No header"), one `<select>` per required field (`date`, `title`, `amount`)
   and optional `sign` column, date-format `<select>`, decimal-format `<select>`,
   sign-handling `<select>`. Defaults come from `suggested*`.
4. **Preview.** Any option change triggers a debounced (300 ms)
   `api.imports.preview({ id, options })`. The response renders the first page of
   parsed rows with a status per row (`ok` / `duplicate` / `error`) and a summary
   of counts plus warnings.
5. **Confirm.** "Import N transactions" button calls
   `api.imports.commit({ id, options })`. Button is disabled while any required
   mapping is unset or while zero rows are valid.
6. **Result.** Wizard shows imported / duplicates skipped / rows with errors /
   tags applied. Links to the transactions list and the yearly report.
7. **Discard.** Closing the wizard without committing offers to discard the
   staged batch (`api.imports.discard({ id })`). Staged batches not committed
   are garbage-collected after 7 days (see §Edge cases).

## Domain model

Money is stored as **integer minor units** (cents). Dates are stored as ISO
`YYYY-MM-DD` strings. All timestamps are ISO-8601 UTC strings.

### `ImportBatch` — table `import_batches`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | autoincrement |
| `filename` | text | yes | as supplied by client; sanitised to basename, max 255 chars |
| `byte_size` | integer | yes | byte length of the uploaded text (UTF-8) |
| `raw_content` | text | yes | decoded CSV text, kept until commit/discard/GC |
| `detected_delimiter` | text(1) | no | `,` `;` `\t` `\|` |
| `detected_encoding` | text | yes | `utf-8`, `utf-16le`, `utf-16be`, `latin-1`; default `utf-8` |
| `status` | text | yes | `staged` \| `committed` \| `discarded` \| `failed`; default `staged` |
| `row_count` | integer | no | data records after header, excluding blank records |
| `imported_count` | integer | yes | default 0 |
| `duplicate_count` | integer | yes | default 0 |
| `error_count` | integer | yes | default 0 |
| `options_json` | text | no | last options used for preview/commit |
| `warnings_json` | text | no | array of `{ code, message, count }` |
| `created_at` | text | yes | ISO-8601 UTC |
| `committed_at` | text | no | ISO-8601 UTC |

### `Transaction` — table `transactions`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | autoincrement |
| `occurred_on` | text | yes | ISO `YYYY-MM-DD` |
| `title` | text | yes | trimmed, 1–512 chars |
| `amount_minor` | integer | yes | signed minor units; negative = money out |
| `currency` | text | yes | ISO-4217, default from `BUUJAI_CURRENCY` (default `EUR`) |
| `fingerprint` | text | yes | 64-char hex SHA-256, see §Duplicate detection |
| `source` | text | yes | `csv` \| `manual`; default `csv` |
| `import_batch_id` | integer FK → `import_batches.id` | no | null for manual rows |
| `source_row` | integer | no | 1-based record number in the source file |
| `user_id` | integer | no | reserved for `004-auth`, always null for now |
| `created_at` | text | yes | ISO-8601 UTC |

Indexes: `(occurred_on)`, `(fingerprint)` (non-unique — the user may choose to
import duplicates), `(import_batch_id)`.

### `Tag` — table `tags`

Owned by `002-tagging-rules.md`, listed here because import writes to it.

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | |
| `name` | text | yes | unique case-insensitively (`name COLLATE NOCASE UNIQUE`), 1–64 chars |
| `color` | text | no | `#RRGGBB` |
| `created_at` | text | yes | |

### `TagRule` — table `tag_rules`

Owned by `002-tagging-rules.md`. The importer **reads** this table only.

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | |
| `tag_id` | integer FK → `tags.id` | yes | `ON DELETE RESTRICT`; deleting a tag requires force (see `002`) |
| `match` | text | yes | `regex` \| `contains` \| `starts_with` \| `ends_with` \| `equals` |
| `pattern` | text | yes | 1–256 chars |
| `flags` | text | no | regex flags, e.g. `i`; ignored by non-regex matches |
| `case_sensitive` | integer(bool) | yes | default 0; ignored when `match = 'regex'` (flags govern) |
| `priority` | integer | yes | default 100; lower runs first |
| `enabled` | integer(bool) | yes | default 1 |
| `created_at` | text | yes | |
| `updated_at` | text | yes | |

### `TransactionTag` — table `transaction_tags`

Join table. `source` lets `002` re-apply rules without clobbering manual tags.

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `transaction_id` | integer FK | yes | part of PK, `ON DELETE CASCADE` |
| `tag_id` | integer FK | yes | part of PK, `ON DELETE CASCADE` |
| `source` | text | yes | `rule` \| `manual`; import writes `rule` |
| `created_at` | text | yes | |

PK `(transaction_id, tag_id)`.

Additional index, required by `003-reporting.md` for tag-filtered aggregation
(queries that look up `transaction_tags` by `tag_id` first):

```sql
CREATE INDEX IF NOT EXISTS idx_tx_tags_tag ON transaction_tags(tag_id, transaction_id);
```

### Constants

| Constant | Value |
| -------- | ----- |
| `MAX_UPLOAD_BYTES` | 10 485 760 (10 MiB) |
| `MAX_RECORDS` | 50 000 data records |
| `MAX_TITLE_LENGTH` | 512 |
| `PREVIEW_PAGE_SIZE` | 50 (max 200) |
| `STAGED_BATCH_TTL_DAYS` | 7 |
| `CURRENCY` | `process.env.BUUJAI_CURRENCY \|\| 'EUR'` |

## API contract

Base path `/api`. Success bodies are `{ "data": ... }`. Errors are
`{ "error": { "code": "...", "message": "..." } }`. `api.*` names map 1:1.

> **Note on `AGENTS.md`:** the illustrative snippet previously showed
> `api.transactions.import({ source, headerRow, mapping, tagRules })`. This spec
> refines that into a staged `imports` resource (`create` → `preview` →
> `commit`), because the wizard must preview parsed rows before writing. Tagging
> is applied from stored rules, so no `tagRules` payload is needed at commit.
> `AGENTS.md` has been updated to match.

### Shared: `options`

Every option is optional on input; the server fills defaults from detection.

```jsonc
{
  "delimiter": ",",              // one of ",", ";", "\t", "|"  (default: detected)
  "headerRow": 1,                // 1-based record number of the header, or null for "no header"
  "mapping": {                   // 0-based column indices into the split record
    "date": 0,
    "title": 2,
    "amount": 3,
    "sign": null                 // optional column with direction markers
  },
  "dateFormat": "auto",          // see §Date parsing
  "decimalFormat": "auto",       // "auto" | "dot" | "comma"
  "amountSign": "as-is",         // "as-is" | "invert"
  "signValues": { "debit": ["D", "-"], "credit": ["C", "+"] }, // only when mapping.sign set
  "duplicates": "skip",          // "skip" | "import"
  "applyTagRules": true          // default true
}
```

Rules: `date`, `title`, `amount` are required for `preview` and `commit`.
Unknown keys are rejected with `422 UNKNOWN_OPTION`.

### `POST /api/imports`

- **Frontend call:** `api.imports.create({ filename, content })`
- **Request:**
  ```json
  { "filename": "statement-2026.csv", "content": "Datum;Empfänger;Betrag\n..." }
  ```
- **Response `201`:**
  ```json
  {
    "data": {
      "importId": 12,
      "filename": "statement-2026.csv",
      "byteSize": 48213,
      "encoding": "utf-8",
      "delimiter": ";",
      "delimiterConfidence": 0.97,
      "columnCount": 5,
      "recordCount": 215,
      "headerCandidates": [
        { "record": 1, "cells": ["Datum", "Empfänger", "Verwendungszweck", "Betrag", "Währung"] },
        { "record": 2, "cells": ["01.03.2026", "REWE", "Einkauf", "-42,10", "EUR"] }
      ],
      "suggestedHeaderRow": 1,
      "suggestedMapping": { "date": 0, "title": 1, "amount": 3, "sign": null },
      "detectedDateFormat": "DD.MM.YYYY",
      "detectedDecimalFormat": "comma",
      "warnings": [
        { "code": "RAGGED_ROWS", "message": "3 records have a different column count than the header", "count": 3 }
      ]
    }
  }
  ```
  `headerCandidates` holds the first 10 records, each `cells` trimmed, truncated
  to 12 cells per record.
- **Errors:** `400 MALFORMED_JSON`; `413 UPLOAD_TOO_LARGE` (content over
  `MAX_UPLOAD_BYTES`); `422 EMPTY_FILE` (no records after blank-line removal);
  `422 TOO_MANY_RECORDS` (over `MAX_RECORDS`); `422 UNDETECTABLE_DELIMITER` (no
  candidate delimiter yields > 1 column).

### `GET /api/imports/:id`

- **Frontend call:** `api.imports.get({ id })`
- **Response `200`:** same `structure` shape as `create`, plus
  `status`, `createdAt`, `options` (last used, may be `null`).
- **Errors:** `404 IMPORT_NOT_FOUND`.

### `GET /api/imports`

- **Frontend call:** `api.imports.list({ status, limit, offset })`
- **Query:** `status` optional filter; `limit` default 20 max 100; `offset`
  default 0.
- **Response `200`:** `{ "data": { "items": [ { "importId", "filename", "status", "recordCount", "importedCount", "createdAt", "committedAt" } ], "total": 34 } }`

### `DELETE /api/imports/:id`

- **Frontend call:** `api.imports.discard({ id })`
- Deletes `raw_content` and sets `status = 'discarded'` (row kept for history).
- **Response `204`.**
- **Errors:** `404 IMPORT_NOT_FOUND`; `409 IMPORT_ALREADY_COMMITTED`.

### `POST /api/imports/:id/preview`

- **Frontend call:** `api.imports.preview({ id, options, limit, offset })`
- **Request:** `{ "options": { ... }, "limit": 50, "offset": 0 }`
- **Response `200`:**
  ```json
  {
    "data": {
      "importId": 12,
      "summary": {
        "totalRecords": 214,
        "valid": 205,
        "duplicates": 6,
        "errors": 3
      },
      "rows": [
        {
          "record": 2,
          "status": "ok",
          "occurredOn": "2026-03-01",
          "title": "REWE Einkauf",
          "amountMinor": -4210,
          "currency": "EUR",
          "raw": ["01.03.2026", "REWE", "Einkauf", "-42,10", "EUR"],
          "tags": ["groceries"],
          "errors": []
        },
        {
          "record": 7,
          "status": "error",
          "raw": ["31.02.2026", "Apotheke", "", "12,00", "EUR"],
          "errors": [
            { "field": "date", "code": "INVALID_DATE", "message": "31.02.2026 is not a valid DD.MM.YYYY date" }
          ]
        }
      ],
      "rowsTotal": 214,
      "rowsOffset": 0,
      "rowsTruncated": true,
      "warnings": [
        { "code": "AMBIGUOUS_DATE_FORMAT", "message": "All day values are ≤ 12; assumed DD.MM.YYYY. Change the date format if wrong.", "count": null }
      ]
    }
  }
  ```
  `status` is one of `ok` | `duplicate` | `error`. A row is `duplicate` when
  `duplicates = "skip"` and the fingerprint matches an existing transaction or an
  earlier row in the same file; the row still carries parsed `occurredOn` /
  `title` / `amountMinor`. Rows are returned in record order; pagination is over
  **all** records, not only valid ones.
  `tags` is the tag names that *would* be applied on commit (empty array when
  `applyTagRules` is false or no rules match).
- **Errors:** `404 IMPORT_NOT_FOUND`; `409 IMPORT_ALREADY_COMMITTED`;
  `409 IMPORT_DISCARDED` (raw content has been deleted — see §Batch lifecycle);
  `422 MISSING_REQUIRED_MAPPING`; `422 UNKNOWN_OPTION`; `422 INVALID_OPTION`
  (e.g. `dateFormat` not in the allowed list, `mapping.date` out of range).

### `POST /api/imports/:id/commit`

- **Frontend call:** `api.imports.commit({ id, options })`
- **Request:** `{ "options": { ... } }`
- **Behaviour:** re-runs the exact parse used by `preview` (same code path, same
  options), then inserts all rows with `status = "ok"` plus — when
  `duplicates = "import"` — the rows with `status = "duplicate"`. Rows with
  `status = "error"` are never inserted. Tagging rules are applied to every
  inserted row when `applyTagRules` is true. Whole operation runs inside one
  `bun:sqlite` transaction.
- **Response `200`:**
  ```json
  {
    "data": {
      "importId": 12,
      "imported": 205,
      "duplicatesSkipped": 6,
      "duplicatesImported": 0,
      "errors": 3,
      "errorRows": [
        { "record": 7, "errors": [ { "field": "date", "code": "INVALID_DATE", "message": "..." } ] }
      ],
      "tagsApplied": { "groceries": 88, "transport": 31 },
      "untagged": 86,
      "durationMs": 142,
      "reportYear": 2028
    }
  }
  ```
  `errorRows` is capped at the first 100 offending records.
  `reportYear` is the calendar year of the newest inserted transaction, so the
  wizard's result step can link straight to `#/reports/<reportYear>`. It is
  `null` when nothing was imported. (Added by `003-reporting.md`; the field is
  additive and clients that ignore it are unaffected.)
- **Errors:** `404 IMPORT_NOT_FOUND`; `409 IMPORT_ALREADY_COMMITTED` (batch
  `status` is already `committed`); `409 IMPORT_DISCARDED` (raw content has been
  deleted — see §Batch lifecycle); `422 MISSING_REQUIRED_MAPPING`;
  `422 NO_VALID_ROWS` (every record is an error — nothing to import);
  `422 UNKNOWN_OPTION`; `500 IMPORT_FAILED` (transaction rolled back, batch set
  to `status = 'failed'`).
- **Retry:** committing a batch whose `status` is `failed` is allowed and is the
  intended recovery path — `failed` is not a terminal state.

### Batch lifecycle

`status` transitions: `staged` → `committed` | `discarded` | `failed`;
`failed` → `committed` | `discarded`.

| Status | `raw_content` | `preview` / `commit` | `GET` |
| ------ | ------------- | -------------------- | ----- |
| `staged` | present | allowed | full `structure` |
| `committed` | present until GC | `409 IMPORT_ALREADY_COMMITTED` | full `structure` + stored counts |
| `failed` | present | allowed (retry) | full `structure` |
| `discarded` | deleted | `409 IMPORT_DISCARDED` | stored fields only; `structure`-derived fields are `null` |

A `discarded` batch cannot be re-detected because its content is gone; `GET`
returns the persisted summary columns and `null` for anything that would require
re-parsing. The wizard treats `409 IMPORT_DISCARDED` by sending the user back to
step *File*.

## CSV import

All parsing lives in `src/server/services/csv.js` (tokenizer) and
`src/server/services/import.js` (structure detection, row building, commit).
Both are pure functions where possible so they are unit-testable with `bun test`.

### Delimiter / encoding detection

- **Encoding.** The client decodes the file before upload; the server records
  what it was told (`encoding` request field is optional, default `utf-8`) and
  additionally strips a leading BOM if present. Client-side detection order:
  1. bytes `EF BB BF` → `utf-8`, strip BOM;
  2. bytes `FF FE` → `utf-16le`;
  3. bytes `FE FF` → `utf-16be`;
  4. otherwise `utf-8` via `TextDecoder('utf-8', { fatal: false })`.
  If the decoded text contains `U+FFFD` (replacement character) the client
  retries with `TextDecoder('windows-1252')` and sends `encoding: "latin-1"`,
  and the server emits warning `REPLACEMENT_CHARS`.
- **Delimiter.** Candidates in priority order `,` `;` `\t` `|`. Take the first
  20 non-blank records and, for each candidate, count its occurrences **outside
  quoted fields** in each record, giving `columnCount = occurrences + 1`. Let
  `modalCount` be the number of records whose `columnCount` equals the most
  frequently occurring `columnCount` for that candidate, and let
  `recordsConsidered` be the number of records inspected. Score the candidate by
  `modalCount / recordsConsidered × (1 - variancePenalty)`, i.e. the **modal
  frequency ratio**: a file where every record has the same column count scores
  `1.0`. Choose the highest-scoring candidate whose modal `columnCount > 1`.
  Tie-break by candidate priority order. `delimiterConfidence` is the winning
  score, rounded to 2 decimals. If no candidate scores, throw
  `422 UNDETECTABLE_DELIMITER`.
- A user-supplied `delimiter` in `options` always wins and skips detection.

### Quoted fields, escapes, blank lines, BOM, CRLF

The tokenizer is a character state machine over the whole string — **never**
`String.split('\n')`, because quoted fields may contain newlines. Pseudo-logic:

```text
state = FIELD_START
for each char c:
  if state == FIELD_START:
    if c == '"'  -> state = IN_QUOTED
    elif c == delimiter -> push empty field
    elif c == '\r' or '\n' -> end record (handle CRLF as one)
    else -> append c, state = IN_FIELD
  if state == IN_FIELD:
    if c == delimiter -> end field
    elif c == '\r' or '\n' -> end record
    else -> append c
  if state == IN_QUOTED:
    if c == '"' and next == '"' -> append '"', skip next
    elif c == '"' -> state = IN_FIELD
    else -> append c
```

Rules:

- A record ends at `\r\n`, `\n`, or `\r`; CRLF counts once. No trailing newline
  is required.
- A leading `U+FEFF` is stripped once from the start of the file.
- A **blank record** (zero fields, or every field is an empty string after
  trimming) is skipped entirely: it is not counted in `recordCount` and gets no
  record number. Record numbers are therefore 1-based over *non-blank* records
  and are what `headerRow`, `record`, and `source_row` refer to.
- Ragged records are never fatal:
  - fewer cells than `columnCount` → missing cells treated as `""`;
  - more cells than `columnCount` → extra cells ignored, but recorded once as
    warning `RAGGED_ROWS` with a `count`.
- Whitespace: every cell is `trim()`-ed. The title keeps internal whitespace
  (collapsed to single spaces only in the fingerprint, not in storage).
- Quotes: an unterminated quoted field consumes to end of file and emits
  warning `UNTERMINATED_QUOTE`; the record is still produced.

### Header row selection

- `options.headerRow` is a 1-based record number, or `null`/absent for "no
  header".
- Default suggestion: the first record whose cells are non-empty, non-numeric,
  and where at least 2 cells match a known field synonym (case-insensitive,
  diacritic-insensitive) — e.g. date: `date, datum, buchungstag, value date,
  transaction date`; title: `title, beschreibung, empfaenger, payee,
  description, purpose, verwendungszweck, name`; amount: `amount, betrag,
  value, umsatz, debit, credit, summe`. If no record matches, suggest `1`.
- The header record is excluded from data rows. With `headerRow = null`, record
  1 is a data record and column mapping is by index only (the wizard still shows
  cell values to help).

### Column → field mapping

- `mapping.date`, `mapping.title`, `mapping.amount` are **0-based column
  indices** into a split record. `mapping.sign` is optional.
- All three required indices must be present and within `[0, columnCount)`,
  else `422 MISSING_REQUIRED_MAPPING` / `422 INVALID_OPTION`.
- Two required fields may not point at the same column
  (`422 DUPLICATE_MAPPING`).
- `sign` column semantics: if set, the cell is compared case-insensitively
  against `signValues.debit` → force negative, `signValues.credit` → force
  positive. Default `signValues` = `{ "debit": ["D", "-", "debit", "soll"],
  "credit": ["C", "+", "credit", "haben"] }`. An unrecognised sign cell emits a
  row warning (not an error) and falls back to `amountSign`.
- `amountSign`:
  - `as-is` — keep the parsed sign.
  - `invert` — multiply the parsed amount by `-1` (for exports where debits are
    positive).

### Date parsing

`options.dateFormat` ∈ `auto` | `YYYY-MM-DD` | `YYYY/MM/DD` | `DD.MM.YYYY` |
`DD-MM-YYYY` | `DD/MM/YYYY` | `MM/DD/YYYY` | `YYYYMMDD`.

- **`auto`** detection is **two-dimensional**: it determines (a) the component
  order and (b) the separator independently, then reports the concrete format
  string that combines them.
  - **Separator.** Take the first separator character observed among `.`, `/`,
    `-` (or none, for `YYYYMMDD`-style cells). This is the *observed* separator.
  - **Component order.** Inspect all data rows:
    - if the first component is 4 digits → `YYYY`-first;
    - else if any first component `> 12` → day-first;
    - else if any second component `> 12` → month-first;
    - else ambiguous → day-first, plus warning `AMBIGUOUS_DATE_FORMAT` (the
      wizard shows this and lets the user switch).
  - **Reported format.** Combine order and separator: day-first + `.` →
    `DD.MM.YYYY`; day-first + `/` → `DD/MM/YYYY`; day-first + `-` →
    `DD-MM-YYYY`; month-first + `/` → `MM/DD/YYYY`; year-first + `-` →
    `YYYY-MM-DD`; year-first + `/` → `YYYY/MM/DD`; no separator → `YYYYMMDD`.
  - `detectedDateFormat` therefore reports what the file actually looks like
    (a German `01.03.2026` file reports `DD.MM.YYYY`), while the *order*
    decision — the only genuinely ambiguous part — is what raises
    `AMBIGUOUS_DATE_FORMAT`.
- Accepted cell decorations, for any format: surrounding whitespace; a trailing
  time part (` 12:34`, `T12:34:56`, ` 12:34:56`) which is ignored; a leading or
  trailing `"` or `'`.
- Two-digit years: `YY ≤ 69` → `20YY`, else `19YY`.
- Dot and slash separators are interchangeable within a chosen format (a
  `DD.MM.YYYY` selection also accepts `DD/MM/YYYY`).
- **Excel serial fallback:** a bare integer between `20000` and `60000` is
  interpreted as an Excel/1900 date serial (days since `1899-12-30`) and emits
  warning `EXCEL_SERIAL_DATES` once with a count. This runs only when the
  format-specific parse fails.
- Validity: the resulting date must be a real calendar date (reject
  `31.02.2026`). Invalid dates produce row error `INVALID_DATE` with the raw
  cell in the message.
- Empty date cell → row error `MISSING_DATE`.

### Number / currency parsing

Applies to the `amount` column (and, if present, the `sign` column is not
numeric).

- Strip, in order: surrounding whitespace; currency symbols and codes
  (`€ $ £ ¥ ₽ ¢ kr` and `EUR USD GBP CHF JPY PLN SEK NOK DKK CZK HUF RON BGN`);
  non-breaking spaces (`U+00A0`, `U+202F`) and ordinary spaces.
- Detect sign: leading `-`, trailing `-`, or wrapping parentheses
  (`(42,10)` → negative) → negative. Leading `+` → positive.
- Separator handling with `options.decimalFormat`:
  - `dot` — `.` is decimal, `,` is thousands;
  - `comma` — `,` is decimal, `.` is thousands;
  - `auto` — if both `.` and `,` appear, the **rightmost** one is the decimal
    separator and the other is thousands; if only one separator type appears
    exactly once and is followed by 1–2 digits → decimal; if followed by exactly
    3 digits and there is no other separator → thousands; otherwise ambiguous →
    fall back to `dot` and emit warning `AMBIGUOUS_NUMBER_FORMAT` once with a
    count.
- Convert without floating point: split on the decimal separator into integer
  and fractional parts; `amountMinor = sign × (intPart × 100 + fracPaddedTo2)`
  where the fractional part is right-padded to 2 digits; if it has more than 2
  digits, round half-away-from-zero on the third digit. Leading zeros, empty
  integer part (`,50`) and empty fractional part (`12.`) are accepted.
- Empty amount cell → row error `MISSING_AMOUNT`. Unparseable → row error
  `INVALID_AMOUNT`.
- Zero amounts are valid and imported as `0`.

### Duplicate detection

- `fingerprint = sha256hex(occurred_on + "\u0000" + normalized_title + "\u0000"
  + String(amount_minor) + "\u0000" + currency)`.
- `normalized_title = title.normalize('NFC').trim().toLowerCase().replace(/\s+/g,
  ' ')`.
- A row is marked `duplicate` when its fingerprint matches:
  1. an existing `transactions` row, **or**
  2. a row earlier in the same file that was itself `ok`.
- When `duplicates = "skip"` (default) duplicates are excluded from the commit
  and counted in `duplicatesSkipped`. When `duplicates = "import"` they are
  inserted (and counted in `duplicatesImported`), with the same fingerprint — the
  index on `fingerprint` is intentionally non-unique.
- Duplicate detection does **not** compare against `source = 'manual'` rows
  differently; all transactions participate.

### Validation & per-row error reporting

Codes:

| Code | Level | Meaning |
| ---- | ----- | ------- |
| `MISSING_DATE` | error | date cell empty |
| `INVALID_DATE` | error | unparseable / impossible date |
| `MISSING_TITLE` | error | title empty after trim |
| `TITLE_TOO_LONG` | error | title over `MAX_TITLE_LENGTH` (message includes the length) |
| `MISSING_AMOUNT` | error | amount cell empty |
| `INVALID_AMOUNT` | error | unparseable amount |
| `DUPLICATE` | flag | fingerprint match (see above) |
| `UNKNOWN_SIGN_VALUE` | warning | sign cell not in `signValues` |
| `RAGGED_ROW` | warning | cell count ≠ `columnCount` |

A record is `error` if it has ≥1 error, else `duplicate` if flagged, else `ok`.
Multiple errors on one record are all reported. Error objects are
`{ field, code, message }` with `field ∈ date | title | amount | row`; messages
always contain the offending raw cell value (truncated to 80 chars).

## Tagging rule engine

The rule **engine** is specified in full in `002-tagging-rules.md`. This section
fixes only the semantics the importer depends on, so that 002 cannot silently
change import behaviour.

**Implementation note:** there is exactly **one** matching implementation, in
`src/server/services/tagRules.js` (owned by `002`). The importer calls
`compileRules()` from there rather than reimplementing matching, so import-time
and re-apply-time tagging can never diverge. `002`'s task breakdown originally
placed `applyRules` in `services/import.js`; it lives in `services/tagRules.js`
instead.

- Rules are evaluated per transaction against `transaction.title` (after
  trimming and truncating to `MAX_TITLE_LENGTH`).
- **Assignment semantics: purely additive.** Every enabled rule that matches
  contributes its `tag_id`. A transaction may receive multiple tags; duplicates
  within the same transaction collapse to one `transaction_tags` row with
  `source = 'rule'`.
- Evaluation order: `priority` ascending, then `id` ascending. Nothing
  short-circuits — all enabled rules are always evaluated. `priority` therefore
  affects evaluation and display order only, never which tags are assigned.
  There is no "first match wins" mode. (Authoritative detail in
  `002-tagging-rules.md` §Precedence and assignment.)
- Match types:
  - `regex` — `new RegExp(pattern, flags)`; flags default `i` when `flags` is
    absent, so matching is case-insensitive unless the rule sets flags
    explicitly (e.g. `""` for case-sensitive). The pattern is tested with
    `.test(title)`.
  - `contains` — `title.includes(pattern)`.
  - `starts_with` — `title.startsWith(pattern)`.
  - `ends_with` — `title.endsWith(pattern)`.
  - `equals` — `title === pattern`.
  - For the four non-regex types, comparison is case-insensitive when
    `case_sensitive = 0` (compare `toLowerCase()` of both sides); no
    normalisation beyond that.
- A rule whose regex fails to compile at import time is skipped and emits
  warning `INVALID_RULE` (with the rule id). Rules are validated at creation
  time by 002, so this is a defensive fallback only.
- **Re-application to existing transactions** (on rule create/update/delete) is
  owned by 002. Import never re-tags existing rows. `transaction_tags.source`
  exists so 002 can delete only `source = 'rule'` rows and leave `manual` tags
  intact.
- When `applyTagRules` is false, no tags are written and `tagsApplied` is `{}`.

## Reporting

Out of scope for this spec — the yearly/monthly overview, tag grouping, and
totals are specified in `003-reporting.md`. The importer's only obligations
towards reporting are:

- `occurred_on` is stored as ISO `YYYY-MM-DD` so month grouping is a
  `substr(occurred_on, 1, 7)` (or `strftime('%Y-%m', occurred_on)`) away;
- `amount_minor` is a signed integer so year/month sums are exact integer sums
  with no rounding drift;
- every imported transaction carries `import_batch_id`, so a future "undo this
  import" feature is possible without new columns.

`003-reporting.md` is now written. It resolves the additive-totals question in
its §Additive tag semantics: per-tag totals are **independent** and may exceed
the grand total, because a transaction is counted in full under every tag it
carries.

## UI spec

All views are Bootstrap 5 markup rendered with Handlebars; the router is a plain
hash router (`#/import`). No **API** call happens outside the `api` module:
static assets (vendor JS/CSS and `.hbs` templates) are fetched by the AMD loader
and are not API traffic.

Templates are loaded at runtime from `src/client/templates/` via the vendored
RequireJS `text` plugin (`src/client/vendor/text.js`), wrapped once by
`js/util/hbs.js`, which compiles each template with Handlebars and caches it:

```js
define(['hbs!templates/import-step-preview'], function (tpl) { /* compiled fn */ })
```

**Module ids use a path alias, not a relative id.** With `baseUrl: '/js'`, a
relative `../templates/...` id would resolve to `/js/templates/...`. The
RequireJS config therefore sets `paths: { templates: '../templates' }`, which
resolves `hbs!templates/<name>` to `/templates/<name>.hbs` — i.e. exactly
`src/client/templates/<name>.hbs`. The `hbs` plugin appends `.hbs` if absent.

**Partials.** Every template loaded through `hbs!` is also registered as a
Handlebars partial under its basename, so `{{> import-preview-row}}` and
`{{> row-errors}}` resolve without a separate registration step. Templates listed
under `templates/partials/` are loaded the same way (`hbs!templates/partials/row-errors`).

There is **no build step and no generated template artifact** — the `.hbs` files
are the single source of truth, and editing one and reloading the page is enough
to see the change. (Justification for the one vendored addition: the `text`
plugin is the official RequireJS loader for non-JS resources, ~1 file, no npm
dependency, and it keeps the `src/client/templates/*.hbs` layout that
`AGENTS.md` specifies.)

### Views & templates

| Template | Renders |
| -------- | ------- |
| `templates/import-wizard.hbs` | Wizard shell: stepper (`nav` + `nav-pills`, steps *File → Map → Preview → Done*), alert region, step container |
| `templates/import-step-file.hbs` | Drop zone + file input + "No file selected" state |
| `templates/import-step-map.hbs` | Delimiter select, header-row radio list, mapping selects, format selects, warnings list |
| `templates/import-header-candidate.hbs` | One header-row radio option rendering a record as `<td>`s |
| `templates/import-step-preview.hbs` | Summary counts, warnings, preview table, duplicates toggle, "Import N transactions" button |
| `templates/import-preview-row.hbs` | One preview row: record #, status badge, parsed values, raw cells, error list |
| `templates/import-step-result.hbs` | Result summary, tag counts, links to transactions and report |
| `templates/partials/row-errors.hbs` | Error list for a row |

### RequireJS modules & client state

| Module | Responsibility |
| ------ | -------------- |
| `js/router.js` | Hash routing; mounts `views/import` at `#/import` |
| `js/api.js` | The single HTTP wrapper; exposes `api.imports.{create,get,list,preview,commit,discard}` |
| `js/views/import.js` | Wizard controller: state machine, option changes, debounced preview, commit |
| `js/components/file-drop.js` | Drop zone + file picker; BOM/encoding-aware `FileReader` helper returning `{ filename, content, encoding }` |
| `js/components/stepper.js` | Renders/advances the step indicator |
| `js/util/format.js` | `formatMinor(minor, currency)` for display only (e.g. `-4210` → `−42,10 €`) |
| `js/util/debounce.js` | 300 ms debounce for preview |
| `js/util/hbs.js` | Wraps the vendored `text!` plugin; compiles and caches `.hbs` templates |

Client state (single object inside `views/import.js`, no global store):

```js
{
  step: 'file',        // file | map | preview | result
  importId: null,
  filename: null,
  structure: null,     // response from create/get
  options: { /* §Shared options */ },
  preview: null,       // last preview response
  previewStale: false, // true while an option change is un-flushed
  commitResult: null,
  busy: false,
  error: null          // { code, message }
}
```

Interactions:

- Any `options` change → mark `previewStale`, debounce 300 ms, call
  `api.imports.preview`, replace `preview`, clear `previewStale`.
- While `busy`, all inputs and the commit button are disabled; the button shows
  `spinner-border spinner-border-sm`.
- Commit success → `step = 'result'`. Commit failure → Bootstrap alert with
  `error.message`, stay on preview.
- Leaving `#/import` with a staged, uncommitted batch → Bootstrap modal
  ("Discard this import?") offering Discard / Keep; Discard calls
  `api.imports.discard`.

### Bootstrap 5 components

Drop zone (`border border-2 border-dashed rounded p-5 text-center`), form
controls/selects with `form-label` + `form-select`, `input-group` for the
delimiter select, `btn-group`/`nav-pills` for the stepper, `table table-sm
table-hover align-middle` for preview and header candidates, `badge` (`success`
/ `warning` / `danger`) for row status, `alert alert-warning` for warnings,
`alert alert-danger` for errors, `form-check form-switch` for the duplicates
toggle, `spinner-border` for busy states, `modal` for discard confirmation,
`progress` bar showing valid/total rows.

### Events

| Event | Handler |
| ----- | ------- |
| `change` on file input / `drop` on drop zone | read file, `api.imports.create`, → `step = 'map'` |
| `change` on delimiter / header / mapping / format selects | update `options`, schedule preview |
| `change` on duplicates toggle | update `options.duplicates`, schedule preview |
| `click` on "Import N transactions" | `api.imports.commit` |
| `click` on "Start over" | discard current batch, reset state to `file` |
| `hashchange` away from `#/import` | discard-confirmation modal |

## Edge cases

- **BOM** at file start (UTF-8/UTF-16) — stripped before parsing; never appears
  in a title or a header cell.
- **CRLF / LF / CR** mixed in one file — all treated as one record separator.
- **Blank lines** anywhere — skipped, no record number consumed.
- **Quoted fields** containing the delimiter, newlines, and `""` escapes.
- **Unterminated quote** — consumes to EOF, warning `UNTERMINATED_QUOTE`, record
  still parsed.
- **Ragged rows** — short rows padded with `""`, long rows truncated with
  `RAGGED_ROW` warning; never fatal.
- **Trailing delimiter** (`a,b,`) — produces a third empty cell.
- **Thousands separators** — `1.234,56` / `1,234.56` / `1 234,56` (with
  non-breaking space) all parsed; `1,234` alone → `1234` (thousands) because it
  is a single separator followed by exactly 3 digits.
- **Negative amounts / refunds** — `-42,10`, `42,10-`, `(42,10)` → negative;
  refunds are simply positive amounts and sum correctly.
- **Locale date formats** — `DD.MM.YYYY`, `DD/MM/YYYY`, `MM/DD/YYYY`,
  `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYYMMDD`, 2-digit years, trailing times.
- **Ambiguous dates** (`03/04/2026`) — resolved by the file-wide rule, surfaced
  as `AMBIGUOUS_DATE_FORMAT`, overridable in the wizard.
- **Excel serial dates** (`45300`) — recognised via fallback, warning emitted.
- **Very large files** — rejected up front: > `MAX_UPLOAD_BYTES` → `413`; >
  `MAX_RECORDS` → `422 TOO_MANY_RECORDS`. Preview paginates, so the browser
  never renders more than 200 rows at once.
- **Header not in row 1** — supported via `headerRow`; any record may be chosen.
- **No header at all** — `headerRow = null`; mapping is by index.
- **Duplicate file re-uploaded** — every row is flagged duplicate; with the
  default `skip` nothing is inserted.
- **Same transaction twice within one file** — second occurrence flagged.
- **Zero-amount rows** — imported.
- **Non-UTF-8 bytes** — client falls back to `windows-1252`, server warns.
- **Commit failure mid-way** — single DB transaction rolls back, batch becomes
  `failed`, client shows the error and can retry the commit.
- **Stale staged batches** — a startup/GC routine deletes `raw_content` and sets
  `status = 'discarded'` for `staged` batches older than
  `STAGED_BATCH_TTL_DAYS`.
- **Rule with invalid regex** — skipped with `INVALID_RULE` warning; import
  proceeds.
- **Empty file / header-only file** — `422 EMPTY_FILE` on create; header-only
  → `422 NO_VALID_ROWS` on commit.

## Acceptance criteria

### Parsing (unit — `tests/csv.test.js`)

- [ ] Given `a,b\n1,2\n`, when tokenised, then the result is `[["a","b"],["1","2"]]`.
- [ ] Given a quoted field containing the delimiter (`"a,b",c`), when tokenised,
      then the first record has exactly 2 cells and the first is `a,b`.
- [ ] Given a quoted field containing `\n` and `\r\n`, when tokenised, then it
      remains one record.
- [ ] Given `""` inside a quoted field, when tokenised, then the cell contains a
      single `"`.
- [ ] Given CRLF, LF, and CR line endings, when tokenised, then all three
      produce identical record counts.
- [ ] Given a leading UTF-8 BOM, when tokenised, then no cell starts with
      `U+FEFF`.
- [ ] Given blank lines between records, when tokenised, then they are absent
      from the result and do not consume a record number.
- [ ] Given a file with `;` as its consistent separator, when detection runs,
      then `delimiter === ";"` and `delimiterConfidence > 0.5`.
- [ ] Given a file where no candidate delimiter yields more than one column,
      when detection runs, then `422 UNDETECTABLE_DELIMITER` is thrown.
- [ ] Given a ragged row (3 cells under a 5-column header), when parsed, then
      the row has 5 cells with `""` padding and a `RAGGED_ROW` warning.
- [ ] Given an unterminated quote, when parsed, then parsing completes and
      `UNTERMINATED_QUOTE` is warned.

### Dates & numbers (unit — `tests/import.test.js`)

- [ ] Given `01.03.2026` with `dateFormat = DD.MM.YYYY`, then `2026-03-01`.
- [ ] Given `31.02.2026`, then row error `INVALID_DATE`.
- [ ] Given `2026-03-01 12:34:56`, then `2026-03-01`.
- [ ] Given `01.03.26`, then `2026-03-01` (YY ≤ 69 → 20YY).
- [ ] Given `01.03.75`, then `1975-03-01`.
- [ ] Given `45300` and no format match, then it parses as an Excel serial date
      and `EXCEL_SERIAL_DATES` is warned.
- [ ] Given a file with `/` separators where every day component is ≤ 12 under
      `auto`, then day-first is assumed, `detectedDateFormat === "DD/MM/YYYY"`,
      and `AMBIGUOUS_DATE_FORMAT` is warned.
- [ ] Given a file with `.` separators where every day component is ≤ 12 under
      `auto`, then day-first is assumed, `detectedDateFormat === "DD.MM.YYYY"`,
      and `AMBIGUOUS_DATE_FORMAT` is warned.
- [ ] Given a file of `01.03.2026`-style dates, then
      `detectedDateFormat === "DD.MM.YYYY"` (observed separator is reported, not
      a normalised one).
- [ ] Given `-42,10` with `decimalFormat = comma`, then `amountMinor === -4210`.
- [ ] Given `(42,10)`, then `amountMinor === -4210`.
- [ ] Given `1.234,56` with `auto`, then `amountMinor === 123456`.
- [ ] Given `1,234.56` with `auto`, then `amountMinor === 123456`.
- [ ] Given `1,234` with `auto`, then `amountMinor === 123400`.
- [ ] Given `12.3456` with `decimalFormat = dot`, then `amountMinor === 1235`
      (half-away-from-zero on the third decimal).
- [ ] Given `12,3456` with `decimalFormat = comma`, then `amountMinor === 1235`
      (same rounding rule, comma as the decimal separator).
- [ ] Given `12,3456` with `decimalFormat = dot`, then the comma is a thousands
      separator and `amountMinor === 12345600`.
- [ ] Given `1 234,56 €` (non-breaking space, trailing symbol), then
      `amountMinor === 123456`.
- [ ] Given `€ 1,234.56`, then `amountMinor === 123456`.
- [ ] Given an empty amount cell, then row error `MISSING_AMOUNT`.
- [ ] Given `abc`, then row error `INVALID_AMOUNT`.
- [ ] Given `amountSign = invert` and `-42,10`, then `amountMinor === 4210`.
- [ ] Given a `sign` column containing `D` with a positive amount, then
      `amountMinor` is negative.
- [ ] Given a `sign` column containing `X`, then `UNKNOWN_SIGN_VALUE` is warned
      and `amountSign` decides the sign.

### Structure detection (unit)

- [ ] Given a file whose header is record 3, when detection runs, then
      `suggestedHeaderRow === 3`.
- [ ] Given a file with a German header
      (`Datum;Beschreibung;Betrag`), when detection runs, then
      `suggestedMapping` points at columns 0, 1, 2 and
      `detectedDateFormat === "DD.MM.YYYY"`.
- [ ] Given a file with no recognisable header, when detection runs, then
      `suggestedHeaderRow === 1` and `headerCandidates` contains the first 10
      records.

### Duplicate detection (unit)

- [ ] Given an existing transaction, when a row with the same date, normalised
      title, amount, and currency is previewed, then its `status` is
      `duplicate`.
- [ ] Given titles differing only in case and repeated internal spaces, when
      compared, then the fingerprints are equal.
- [ ] Given the same fingerprint twice in one file, then only the first row is
      `ok` and the second is `duplicate`.
- [ ] Given `duplicates = "import"`, when committed, then the duplicate row is
      inserted and `duplicatesImported` counts it.

### API (integration — `tests/imports.route.test.js`)

- [ ] Given a valid CSV, when `POST /api/imports`, then `201` with an
      `importId` and a `structure` object containing `delimiter`,
      `headerCandidates`, `suggestedHeaderRow`, and `suggestedMapping`.
- [ ] Given `content` larger than 10 MiB, when `POST /api/imports`, then `413
      UPLOAD_TOO_LARGE`.
- [ ] Given an empty `content`, when `POST /api/imports`, then `422 EMPTY_FILE`.
- [ ] Given an unknown option key, when `POST /api/imports/:id/preview`, then
      `422 UNKNOWN_OPTION`.
- [ ] Given a missing `mapping.amount`, when previewing, then `422
      MISSING_REQUIRED_MAPPING`.
- [ ] Given a valid mapping, when `POST /api/imports/:id/preview`, then the
      response `summary` equals the counts of the returned statuses over all
      records and `rowsTotal` equals the data-record count.
- [ ] Given `limit = 10`, when previewing, then at most 10 rows are returned and
      `rowsTruncated` is true.
- [ ] Given a batch already committed, when previewing or committing again, then
      `409 IMPORT_ALREADY_COMMITTED`.
- [ ] Given a valid commit, then `200` with `imported` equal to the number of
      `ok` rows, and `GET /api/imports/:id` reports `status === "committed"`.
- [ ] Given a commit where every record is invalid, then `422 NO_VALID_ROWS` and
      no transactions are inserted.
- [ ] Given a commit, when it fails partway (simulated DB error), then no
      transactions are inserted and the batch is `failed`.
- [ ] Given `applyTagRules = true` and a rule matching 3 of 10 rows, then
      `tagsApplied` reports that tag with count 3 and only those transactions
      have the tag.
- [ ] Given no matching rules, then `untagged` equals `imported` and
      `tagsApplied` is `{}`.
- [ ] Given a staged batch, when `DELETE /api/imports/:id`, then `204`, the
      batch is `discarded`, and `raw_content` is empty.
- [ ] Given a discarded batch, when previewing or committing, then `409
      IMPORT_DISCARDED`.
- [ ] Given a discarded batch, when `GET /api/imports/:id`, then `200` with
      `status: "discarded"` and `null` for re-parse-derived fields.
- [ ] Given a `failed` batch (simulated DB error on the first commit), when
      committing again, then the retry succeeds and the batch becomes
      `committed`.
- [ ] Given a nonexistent id, when fetching, previewing, committing, or
      deleting, then `404 IMPORT_NOT_FOUND`.

### UI ([browser] — automated in `tests/browser/import.ui.test.js`)

- [ ] Given the app is served, when I open `#/import`, then I see the four-step
      wizard at step *File*.
- [ ] Given I choose a CSV, when upload completes, then the wizard advances to
      *Map* with the detected delimiter, header row, and mapping preselected.
- [ ] Given I change the date format, when 300 ms pass, then the preview table
      updates without a full page reload.
- [ ] Given a file with 3 bad rows, when I reach *Preview*, then the summary
      shows the error count, bad rows carry a `danger` badge, and the good rows
      are still importable.
- [ ] Given I click "Import N transactions", when it succeeds, then I land on
      *Done* with imported / skipped / error counts and tag counts.
- [ ] Given I close the wizard with an uncommitted batch, then a discard
      confirmation modal appears.
- [ ] Given any wizard action, when I watch the network tab, then every **API**
      request goes to `/api/...` and originates from the `api` module; template
      loads are static `.hbs` requests from the AMD loader, not `/api/...` calls.
- [ ] Given a `.hbs` template file is edited, when the page is reloaded, then the
      change is visible without running any build or generator command.
- [ ] Given a staged batch is discarded (or GC'd) and I reopen its wizard, then I
      am returned to step *File* rather than shown a broken preview.

## Task breakdown

1. **Backend — schema.** Add `src/server/db/schema.js` with the tables and
   indexes from §Domain model (`import_batches`, `transactions`, `tags`,
   `tag_rules`, `transaction_tags`), plus a `migrate()` that is idempotent
   (`CREATE TABLE IF NOT EXISTS`).
2. **Backend — CSV tokenizer.** `src/server/services/csv.js`: state-machine
   `parse(text, { delimiter })` → `{ records, warnings }`; BOM strip; blank
   record removal; delimiter sniffing `detectDelimiter(text)`.
3. **Backend — value parsing.** `src/server/services/import.js`:
   `parseDate(cell, format)`, `detectDateFormat(cells)`, `parseAmount(cell,
   decimalFormat)`, `detectDecimalFormat(cells)`, `toMinorUnits(str)`. Pure
   functions.
4. **Backend — structure detection.** `detectStructure(text)` returning
   `delimiter`, `columnCount`, `recordCount`, `headerCandidates`,
   `suggestedHeaderRow`, `suggestedMapping`, `detectedDateFormat`,
   `detectedDecimalFormat`, `warnings`.
5. **Backend — row building & duplicates.** `buildRows(text, options)` →
   `{ rows, summary, warnings }` where each row has parsed values, `status`,
   `errors`; `fingerprint(tx)`.
6. **Backend — tagging application.** `applyRules(title, rules)` → tag ids;
   `loadEnabledRules(db)`; wire into commit.
7. **Backend — routes.** `src/server/routes/imports.js` implementing the six
   endpoints, validation at the boundary, `{ data }` / `{ error }` envelopes;
   register in `src/server/index.js`.
8. **Backend — GC.** Startup routine discarding staged batches older than 7
   days.
9. **Backend — tests.** `tests/csv.test.js`, `tests/import.test.js`,
   `tests/imports.route.test.js` covering the acceptance criteria above.
10. **Frontend — api module.** `src/client/js/api.js` with the `imports`
    resource (`create`, `get`, `list`, `preview`, `commit`, `discard`), a shared
    `request()` that unwraps `{ data }` and rejects with `{ code, message }`.
11. **Frontend — file reading.** `src/client/js/components/file-drop.js` with
    BOM/encoding detection and `FileReader`.
12. **Frontend — wizard.** `src/client/js/views/import.js` + the Handlebars
    templates in §UI spec, plus `stepper.js`, `debounce.js`, `format.js`, and
    `hbs.js` (the `text!` plugin wrapper). Vendor `src/client/vendor/text.js`.
13. **Frontend — routing.** `src/client/js/router.js` mounting `#/import`, and
    the navigation entry in `index.html`.
14. **Docs — done by the architect (no developer action).** `AGENTS.md` now shows
    the staged `imports` resource in the `require(['api'], ...)` snippet, and the
    vendored `text` plugin is recorded in the stack section.

## Resolved discrepancies (from implementation)

The `001` implementation surfaced five spec defects. All five are now fixed in
this document; the developer should re-check these five areas.

1. **`12,3456` with `dot` was an internally inconsistent acceptance criterion.**
   With `dot`, `,` is a *thousands* separator, so `12,3456` → `12345600`. The
   rounding rule is now tested as `12.3456` with `dot` → `1235`, plus a
   `12,3456` with `comma` → `1235` companion.
2. **`detectedDateFormat` conflated component order with separator.** `auto` is
   now specified as two independent dimensions (§Date parsing) and reports the
   *observed* separator, so a German `01.03.2026` file reports `DD.MM.YYYY`
   rather than a normalised `DD/MM/YYYY`. Only the order decision raises
   `AMBIGUOUS_DATE_FORMAT`.
3. **`discarded` / `failed` batch behaviour was unspecified.** Added
   §Batch lifecycle: `409 IMPORT_DISCARDED` for preview/commit of a discarded
   batch; a `failed` batch is explicitly re-committable.
4. **Delimiter confidence wording was ambiguous.** `mode(columnCount)` is now
   defined as the *modal frequency* (records whose column count equals the modal
   column count), so a consistent file scores `1.0`.
5. **Template loading.** Templates are loaded at runtime from
   `src/client/templates/*.hbs` via the vendored RequireJS `text` plugin and
   `js/util/hbs.js`. The generated `templates.js` artifact is **removed** — no
   build step, no drift. The "every request goes to `/api/...`" criterion now
   refers to API requests only.

## Open questions

- ~~**`AGENTS.md` example drift.**~~ **Resolved.** `AGENTS.md` now shows
  `api.imports.create/preview/commit` in the `require(['api'], ...)` snippet,
  replacing the old `api.transactions.import({ source, headerRow, mapping,
  tagRules })` line. The stale `api.tags.create({ name, match, pattern })` line
  was corrected to `api.tags.create({ name, color })` plus
  `api.tagRules.create({ tagId, match, pattern })`, consistent with
  `002-tagging-rules.md`.
- **Currency symbol set.** The list in §Number parsing is a starting point. Are
  there currencies the user's bank exports that are missing?
- **`amountSign` default.** Default is `as-is`. Some German bank exports use
  positive values for debits; should detection try to infer this (e.g. if a
  "Soll/Haben" sign column exists, or if all amounts are positive)? Currently
  left to the user.
- **Duplicate definition.** Should the fingerprint include a source/account
  identifier? Right now two identical purchases on the same day in the same
  amount are treated as duplicates. Is that acceptable, or should a running
  occurrence counter distinguish them?
- **Undo import.** Not in scope, but `import_batch_id` is stored to make it
  possible. Confirm whether a future "undo" should also delete the created
  transactions or only detach them.
- **Time zone.** Dates are treated as calendar dates with no time zone. Confirm
  that is acceptable (it is the norm for bank exports).
