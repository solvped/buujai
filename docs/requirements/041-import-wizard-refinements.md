# 041 — Import wizard refinements

> Status: ready
> Owner: javascript-architect
> Related: `001-csv-import.md` (CSV import semantics), `009-pii-redaction.md`,
> `010-zero-knowledge-encryption.md` (local-only import), `036-mobile-and-small-screens.md`,
> `037-import-only-tagging-and-bulk-tags.md`.
> Supersedes in part: the import wizard UI/flow clauses of `001` (§UI spec,
> §Flow — mapping wizard), `001.1` (header-row number input), and the result-step
> navigation links described in `010`.

## Summary & motivation

The local CSV import wizard renders the Map and Preview steps on the same
screen. Any option change runs a debounced preview and then silently sets
`step = 'preview'`, but the renderer treats `map` and `preview` identically.
The Map step therefore looks skipped, and "Back to mapping" changes the step
state without changing what the user sees. The Map screen is also dense: it
mixes file-format options, column mapping, a header row table, a redundant row-number
input and the preview table.

Two smaller defects share the same root causes:

- Records above a chosen header row are still parsed and shown in the preview
  as data rows (and can show errors), even though they are not transactions.
- After a successful import, the wizard state stays on `result`; navigating
  away and back in the SPA returns to the Done screen instead of the File step.

This spec splits Map and Preview into distinct steps, simplifies the Map layout,
removes the redundant header-row number input, hides rows above the header,
removes the result-step navigation links, and resets the wizard after Done.

## Goals

- Make the four wizard steps (`File → Map → Preview → Done`) behave as distinct
  screens with no automatic step jumps.
- `Back to mapping` returns to the Map step with all choices preserved.
- Simplify the Map step into three clear cards in a fixed order: file format
  options, column mapping, header row selection. Keep automatic detection as
  the default for every option.
- Select the header row only from the first 10 records (plus "No header"). Remove
  `#opt-header-row`.
- In Preview, hide records above the selected header row; exclude them from all
  counts, warnings, duplicate detection, tagging and commit. Show a short note
  when such records are ignored.
- On the Done step, remove the `Transactions` and `Yearly report` buttons. Keep
  the summary, tag counts and `Start over`.
- After Done, leaving `#/import` (or mounting the view again) starts at the File
  step.
- Keep all parsing, preview, redaction and commit logic local to the browser
  (`010`); no API change and no new dependency.

## Non-goals

- Changing CSV tokenization, delimiter detection, date/number format parsing,
  duplicate fingerprinting, tag rule matching or redaction (`001`, `002`, `009`).
- Changing the encrypted record shapes (`transaction`, `import_batch`); only the
  set of rows written changes (pre-header rows are no longer candidates).
- Server routes or `src/server/**`. The import path stays client-only.
- Changing the mobile/stacked-table rules (`036`) beyond what the new Map card
  layout requires (existing responsive classes).
- Changing pagination of the preview table beyond hiding pre-header rows.
- Adding a preview pagination control.

## User stories & flows

- As a user, I want the mapping screen to stay open while I choose columns, so
  that I can review my choices before seeing the preview.
- As a user, I want "Back to mapping" to actually show the mapping screen, with
  my earlier selections intact.
- As a user, I want a clean Map screen that shows the important choices (header
  row and column mapping) without a duplicate row-number input, and file-format
  options in their own card.
- As a user, I want rows above the header row hidden from the preview and not
  counted as errors, because they are not transactions.
- As a user, I want a finished import to clear itself, so returning to Import
  starts with a fresh file picker.

### Flow — wizard

1. **File.** `#/import` shows the File step (`#file-input`, `#drop-zone`,
   `#file-status`). Choosing or dropping a CSV reads it, validates size/record
   limits, runs `importUtil.detectStructure`, builds default options, and moves
   to Map. No preview is computed yet.
2. **Map.** Three cards in order:
   - **File format** (`#import-format-card`): delimiter, date format, decimal
     format, sign handling.
   - **Column mapping** (`#import-mapping-card`): date, title, amount, sign
     selects.
   - **Header row** (`#import-header-card`): "No header" radio plus one radio row
     per record in `structure.headerCandidates` (first 10 records max).
   A single primary button `#to-preview` (`Continue to preview`) is disabled
   while the required mapping (`date`, `title`, `amount`) is incomplete or while
   `busy`. Option changes update `state.options` only; they never compute a
   preview and never change the step. Column labels update immediately when the
   header radio changes.
3. **Preview.** Clicking `#to-preview` runs `buildRows` asynchronously (button
   disabled, `busy` spinner), then sets `step = 'preview'` and renders the
   Preview step: a summary/controls card (summary badges, ignored-rows note,
   warnings and duplicates switch) above a table card (preview table,
   truncation note, `Import N transactions` `#commit-button` and
   `Back to mapping` `#back-to-map`). There is no progress bar. `#back-to-map`
   sets `step = 'map'` and renders Map with `state.options` and the header
   selection unchanged.
4. **Commit.** `#commit-button` runs the existing local commit. Success sets
   `step = 'result'`; failure shows the alert and stays on Preview.
5. **Done.** Shows the summary cards, tags applied and `Start over`
   (`#start-over`) only. No `Transactions` or `Yearly report` links.
   `Start over` resets the wizard to File. Leaving `#/import` or remounting
   after Done resets the wizard to File.

## Domain model

Wizard client state (`js/views/import.js`, no persisted change):

```js
{
  step: 'file',            // file | map | preview | result
  filename: null,
  encoding: 'utf-8',
  structure: null,         // detectStructure result (headerCandidates = first <= 10)
  options: null,           // same option shape as 001 §Shared options
  preview: null,           // { summary, rows, rowsTotal, rowsTruncated, warnings, ignoredBeforeHeader }
  commitResult: null,
  busy: false,
  error: null,
  content: null,           // decoded CSV, browser memory only
  scrubbedContent: null,
  redactionRules: []
}
```

Removed from state/view: `previewStale`, `recordCells` (only header candidates
are selectable, so their cells come from `structure.headerCandidates`),
`reportYear` in the result view, and `computeReportYear`.

### `buildRows` pre-header filtering (`src/client/js/util/import.js`)

- When `options.headerRow` is a positive integer `H`, only records with record
  number `> H` are data records. Records `1 … H−1` are **ignored** and the record
  `H` itself is the header (already excluded today).
- When `options.headerRow` is `null`, all records are data records (unchanged).
- Ignored records are not parsed, do not produce row errors or row warnings, do
  not affect `summary.totalRecords` / `valid` / `duplicates` / `errors`, do not
  take part in duplicate detection or tag matching, and are never written on
  commit.
- `buildRows` returns an additional field `ignoredBeforeHeader`: the count of
  non-blank records ignored because they are before the header
  (`headerRow ? Math.min(headerRow - 1, records.length) : 0`).
- `detectDateFormat`/`detectDecimalFormat` sampling inside `buildRows` uses only
  the data records after the header (so preamble text cannot skew sampling).
- File-level parse warnings (e.g. `UNTERMINATED_QUOTE`) and the `raggedCount` /
  `RAGGED_ROWS` warning continue to be derived from the whole tokenized file, as
  today.
- Commit (`doCommit`) uses the same `buildRows` result, so `imported`,
  `duplicatesSkipped`, `duplicatesImported`, `errors`, `tagsApplied`, `untagged`
  and `import_batch` counts reflect only post-header records. The batch's
  `rowCount` is `summary.totalRecords` (post-header data records).

### Header row selection

- The selectable header values are `null` ("No header") and the record numbers
  present in `structure.headerCandidates` (at most 10; the first 10 non-blank
  records). The UI never sends a `headerRow` greater than the candidate count or
  greater than `structure.recordTotal`.
- Default `options.headerRow` is `structure.suggestedHeaderRow` when that value
  is within `1 … headerCandidates.length`; otherwise `1` (first record). Mapping
  defaults still come from `structure.suggestedMapping`; column labels for the
  chosen row come from that row's cells where non-empty, else `Column n`.
- The `Row number` input (`#opt-header-row`) is removed from the template, DOM
  and event wiring. No `api.imports.record`/local arbitrary-record lookup is
  needed for the header selector.
- Changing the header row preserves the current mapping values (as in `001`),
  updates the mapping select option labels immediately and clears
  `scrubbedContent` (rebuilt on next preview/commit).

## API contract

No API change. The import wizard remains local-only (`010`): no
`/api/imports*` requests and no new `api.*` method. All parsing, preview and
commit continue through `util/import.js`, `util/csv-scrub.js`, `util/redaction.js`
and `encrypted-store`.

## CSV import

CSV parsing and value semantics are unchanged from `001`/`009`/`010`. The only
behaviour change is the pre-header filtering in `buildRows` described above:
records before a non-null `headerRow` are skipped entirely. The existing
file-format option defaults remain automatic:
`delimiter = structure.delimiter`,
`dateFormat = structure.detectedDateFormat || 'auto'`,
`decimalFormat = structure.detectedDecimalFormat || 'auto'`,
`amountSign = 'as-is'`, `duplicates = 'skip'`, `applyTagRules = true`.

## Tagging rule engine

Unchanged (`002`, `037`): rules still apply only during import, to imported
transactions. Rows hidden above the header are not imported, so they receive no
tags and do not appear in `tagsApplied`.

## Reporting

Unchanged (`003`). The Done step no longer links to the yearly report; imported
transactions still carry `importBatchId`, `sourceRow`, `occurredOn` and
`amountMinor`, with `sourceRow` remaining the 1-based non-blank record number in
the source file (so post-header rows keep their original record numbers).

## UI spec

### Templates

| Template | Change |
| -------- | ------ |
| `templates/import-wizard.hbs` | Unchanged (stepper + `#import-step`). |
| `templates/import-step-file.hbs` | Unchanged. |
| `templates/import-step-map.hbs` | Rewritten into three cards: `#import-format-card`, `#import-mapping-card`, `#import-header-card`, plus `#to-preview`. No `#opt-header-row`, no `#import-preview`, no preview list. |
| `templates/import-header-candidate.hbs` | Unchanged radio row partial (`name="headerRow"`, `id="header-{{record}}"`, `Record {{record}}`). |
| `templates/import-step-preview.hbs` | Rendered directly into `#import-step` on the Preview step (not inside Map). Two cards: `#import-preview-summary-card` (summary badges, `#ignored-before-header` note, warnings, `#opt-duplicates`) and `#import-preview-table-card` (preview table, truncation note, `#commit-button`, `#back-to-map`). No progress bar. |
| `templates/import-preview-row.hbs` | Unchanged. |
| `templates/import-step-result.hbs` | Remove the `Transactions` and `Yearly report` links. Keeps `alert-success`, summary cards, tag list and `#start-over`. |
| `templates/partials/row-errors.hbs` | Unchanged. |

### Map step layout (exact structure)

1. **Card `#import-format-card`** — heading `File format`. One responsive row
   (`row g-3`) with four `.col-md-3` fields in this order:
   - `#opt-delimiter` (`Delimiter`; keep the existing options list; a plain
     `<select class="form-select" id="opt-delimiter">` directly after its
     `form-label` — no `input-group`, no `input-group-text` and no `Sep` text).
   - `#opt-date-format` (`Date format`; existing option list incl.
     `Auto-detect`).
   - `#opt-decimal-format` (`Decimal format`; existing option list).
   - `#opt-amount-sign` (`Sign handling`; existing option list).
   Structure warnings (e.g. `RAGGED_ROWS`, `AMBIGUOUS_DATE_FORMAT`) render
   below this card as `alert alert-warning` only when non-empty.
2. **Card `#import-mapping-card`** — heading `Column mapping`. One responsive row
   with four `.col-md-3` fields in order: `#map-date` (`Date column`),
   `#map-title` (`Title column`), `#map-amount` (`Amount column`),
   `#map-sign` (`Sign column (optional)`). Each option label is
   `"<n>. <cell>"` from the selected header row when non-empty, else
   `"<n>. Column <n>"`. Required unmapped fields render and select the
   placeholder `Choose a column…` (value `""`); sign keeps `None`. When mapping
   is incomplete show the inline `text-danger` hint `Choose a date, title and
   amount column to continue.` and disable `#to-preview`.
3. **Card `#import-header-card`** — heading `Header row`. The candidate table
   (`table-responsive`, `table table-sm table-hover align-middle`) with:
   - a "No header" radio row (`#header-none`, `value=""`, label `No header`,
     hint `Record 1 is treated as data; map columns by position.`),
   - one `import-header-candidate` row per item in `structure.headerCandidates`
     (first 10 records max, never the whole file).
   Below the table: when `recordTotal > headerCandidates.length`, render the
   small muted note `Showing the first 10 records. Rows above the selected
   header are ignored.`; otherwise render
   `Rows above the selected header are ignored.`
4. **Actions**: `<button type="button" id="to-preview" class="btn btn-primary">`
   label `Continue to preview`; disabled when `!mappingComplete || busy`; shows
   `spinner-border spinner-border-sm` while `busy`. Optional secondary button
   `#change-file` (`Choose another file`) that resets to File without a modal
   (no committed batch exists at Map). Not required for acceptance except that
   it must not appear if omitted.

### Preview step layout

Rendered by `renderPreview()` into `#import-step` as two cards in this order:
a controls card, then a preview table card. The previous `progress` bar
(valid/total percentage) is **removed**: the badges already state the exact
counts, and the bar added no information while suggesting import progress that
does not exist (nothing is imported until commit).

1. **Card `#import-preview-summary-card`** (controls), above the table:
   - Summary badges in one row: `Valid N` (`bg-success`),
     `Duplicates N` (`bg-warning text-dark`), `Errors N` (`bg-danger`) and
     `of N records` (`text-muted`).
   - When `ignoredBeforeHeader > 0`, an `alert alert-info` with id
     `#ignored-before-header` reading `1 row above the header is ignored.` or
     `N rows above the header are ignored.` (plural for `N != 1`).
   - Warnings list (when non-empty) as `alert alert-warning` (from `buildRows`,
     including `AMBIGUOUS_DATE_FORMAT` and `AMBIGUOUS_NUMBER_FORMAT`).
   - Duplicates switch `#opt-duplicates` (`Import duplicate rows`).
2. **Card `#import-preview-table-card`**:
   - Preview table (`table.preview-table`, first `PREVIEW_PAGE_SIZE` rows), rows
     in record order (record numbers start at `headerRow + 1` when a header is
     chosen).
   - Truncation note when `rowsTruncated`.
   - Actions: `#commit-button` (`Import N transactions`, disabled when
     `importCount === 0 || busy`, spinner while busy) and `#back-to-map`
     (`Back to mapping`, `btn btn-outline-secondary`, always enabled; disabled
     while `busy`).

### Interactions & events

| Event | Handler |
| ----- | ------- |
| `change` on `#file-input` / drop on `#drop-zone` | read file, detect structure, default options, set `step = 'map'`, render. No preview call. |
| `change` on `#opt-delimiter`, `#opt-date-format`, `#opt-decimal-format`, `#opt-amount-sign` | set `state.options[key]`, clear `scrubbedContent`/`error`, re-render Map (or update mapping labels if delimiter/format changes do not affect labels; no preview, no step change). |
| `change` on `input[name=headerRow]` | set `options.headerRow` (`null` for `""`, integer otherwise), clear `scrubbedContent`, rebuild mapping option labels in place (and card action state), stay on Map. |
| `change` on `select[data-field]` | set `options.mapping[field]` (`null` for `""`), clear `scrubbedContent`/`error`, update `#to-preview` disabled state and mapping hint in place, stay on Map. |
| `click` on `#to-preview` | if mapping complete and not busy: set `busy = true`, render Map busy state, run `buildRows(scrubbedContent, options, context)`; on success store `preview` (incl. `ignoredBeforeHeader`), `busy = false`, `step = 'preview'`, render Preview; on error `applyError` and stay on Map. |
| `click` on `#back-to-map` | set `step = 'map'`, render Map with preserved options/header; no recompute. |
| `change` on `#opt-duplicates` | set `options.duplicates`, re-run `buildRows` for the current options, replace `preview`, re-render Preview in place (stay on Preview). |
| `click` on `#commit-button` | existing local commit using `buildRows`; success → `step = 'result'`; failure stays on Preview with alert. |
| `click` on `#start-over` | `resetState()` + render File. |
| `unmount()` when `state.step === 'result'` | `resetState()`. |
| `mount()` when `state && state.step === 'result'` | `resetState()` before render. |

Busy rules: while `busy`, all Map inputs and `#to-preview` are disabled; on
Preview, `#commit-button` and `#back-to-map` are disabled and `#opt-duplicates`
is disabled. `hasStagedBatch()` remains true only for `map` and `preview` steps
with a loaded file, so leaving after Done never shows the discard modal.

### Bootstrap 5 components

Existing components only: `.card`/`.card-body` with `<h6 class="card-title">` for
the three Map cards, `.row g-3` + `.col-md-3` for selects, `.table-responsive` +
`table table-sm table-hover align-middle` for header candidates/preview,
`.form-check` radios, `.form-check form-switch` for duplicates, `.badge`,
`.alert alert-warning` / `alert-info` / `alert-danger` /
`alert-success`, `.btn btn-primary` / `.btn-outline-secondary`,
`.spinner-border spinner-border-sm`. No new components, icons, CSS framework or
mobile-specific layout.

## Edge cases

- **Header is record 10**: valid; records 1–9 hidden; preview's first row is
  record 11; `sourceRow` stays 11.
- **Suggested header > 10** (e.g. header at record 12): `headerCandidates`
  still holds only records 1–10, so the UI default clamps to record 1; user can
  pick another of the 10 or "No header". No row-number input is offered.
- **File with ≤ 10 records**: candidate list shows all of them; hint reads
  `Rows above the selected header are ignored.`.
- **"No header"**: no records are hidden, `ignoredBeforeHeader` is 0, the note
  is absent, record 1 is data.
- **Header row 1**: `ignoredBeforeHeader` is 0, note absent.
- **Pre-header rows with invalid dates/amounts**: never validated, no errors
  shown, not counted.
- **All rows after header invalid**: Preview shows errors; commit button
  disabled (`importCount === 0`), user can go back to Map or choose another
  header.
- **Back to mapping after changing duplicates switch**: `options.duplicates` is
  preserved; re-entering Preview recomputes with that value.
- **Leaving from Preview/Map**: existing discard-confirmation modal
  (`hasStagedBatch`) is unchanged.
- **Leaving from Done / refresh after Done**: no discard modal; next `#/import`
  mount shows File. A full page refresh always starts from module state (File).
- **Mapping changed after header change**: labels reflect new header
  immediately; mapping indices are preserved even if the new header has fewer
  cells (labels fall back to `Column n`).
- **Large files**: header candidate table renders at most 10 rows; preview still
  renders at most `PREVIEW_PAGE_SIZE` (50) rows; Map does no parsing beyond initial
  detection.
- **Busy double-click on Continue**: ignored while `busy`; only one `buildRows`
  run/step transition.

## Acceptance criteria

### Domain logic ([unit] — `tests/import.test.js`)

- [ ] `[unit]` Given a file whose header is record 3 and `headerRow = 3`, when
      `buildRows` runs, then no row has `record <= 3`, `summary.totalRecords`
      excludes the header and records 1–2, and `ignoredBeforeHeader === 2`.
- [ ] `[unit]` Given records 1–2 contain unparseable dates in the mapped date
      column and the header is record 3, when `buildRows` runs, then no row has
      `status === 'error'` because of records 1–2 and `summary.errors` counts only
      post-header rows.
- [ ] `[unit]` Given `headerRow = 1`, when `buildRows` runs, then
      `ignoredBeforeHeader === 0` and all records after record 1 are rows.
- [ ] `[unit]` Given `headerRow = null`, when `buildRows` runs, then record 1 is a
      data row and `ignoredBeforeHeader === 0`.
- [ ] `[unit]` Given pre-header rows contain a valid transaction fingerprint,
      when a post-header row has the same fingerprint, then the post-header row is
      still `status === 'ok'` (pre-header rows do not participate in duplicate
      detection).
- [ ] `[unit]` Given `headerRow = 4`, when a rule matches a pre-header title,
      when `buildRows` runs, then no tag is applied to any row and `tagsApplied`
      on commit contains no entry from pre-header rows.
- [ ] `[unit]` Given `detectStructure` on a file with 20 non-blank records, then
      `headerCandidates.length === 10` and record numbers are `1..10`.

### Browser ([browser] — `tests/browser/import.ui.test.js`)

- [ ] `[browser]` Given a CSV is uploaded, when the Map step settles (wait >
      300 ms), then the active stepper step is `map`, `#opt-delimiter`,
      `#opt-date-format`, `#opt-decimal-format`, `#opt-amount-sign`,
      `#map-date`, `#map-title`, `#map-amount`, `#to-preview` and the header radio
      table exist, and `#commit-button`, `#import-preview` and `#opt-header-row`
      do not exist.
- [ ] `[browser]` Given the Map step, then the cards appear in DOM order
      `#import-format-card`, `#import-mapping-card`, `#import-header-card`.
- [ ] `[browser]` Given a file with 20 records, when the Map step renders, then
      the header radio table renders at most 10 `input[name=headerRow]` record
      radios plus `#header-none`, and the note contains
      `Showing the first 10 records.`.
- [ ] `[browser]` Given the Map step, `#opt-delimiter` is a `select.form-select`
      with label `Delimiter` and no `.input-group`, `.input-group-text` or `Sep`
      text exists inside `#import-format-card`.
- [ ] `[browser]` Given the Map step, when `#map-amount` is set to the
      placeholder `""`, then `#to-preview` is disabled and the mapping hint is
      visible.
- [ ] `[browser]` Given a valid mapping on Map, when `#to-preview` is clicked,
      then the active stepper step becomes `preview`, the preview table renders
      rows, and `#commit-button` and `#back-to-map` exist.
- [ ] `[browser]` Given the Preview step, when `#back-to-map` is clicked, then the
      active stepper step becomes `map`, the Map cards and `#to-preview` render
      again, and previously selected `#map-date`/`#map-title`/`#map-amount`
      values and the checked header radio are unchanged.
- [ ] `[browser]` Given a file where record 1 is a preamble, record 2 is the
      header and record 3 is data, with `headerRow = 2`, when Preview renders,
      then the preview table contains only the post-header row(s) (first row is
      record 3), `#ignored-before-header` text is
      `1 row above the header is ignored.`, and summary counts exclude record 1.
- [ ] `[browser]` Given the same file with `headerRow = 1`, when Preview renders,
      then `#ignored-before-header` does not exist.
- [ ] `[browser]` Given a file with a pre-header row containing an invalid date,
      when Preview renders with the header below it, then the pre-header row is
      absent and `Errors 0` is shown.
- [ ] `[browser]` Given the Preview step, `#import-preview-summary-card` appears
      before `#import-preview-table-card` in DOM order and contains the summary
      badges, `#opt-duplicates`, warnings (when any) and
      `#ignored-before-header` (when any); `#import-step .progress` does not
      exist; `#import-preview-table-card` contains `table.preview-table`,
      `#commit-button` and `#back-to-map`.
- [ ] `[browser]` Given Preview with duplicates rows, when `#opt-duplicates` is
      toggled on, then the summary and `Import N transactions` count update while
      the stepper stays on `preview`.
- [ ] `[browser]` Given I navigate away from Map or Preview, when the discard
      modal appears and I discard, then `#/import` shows the File step.
- [ ] `[browser]` Given I complete an import and land on Done, then
      `#start-over` exists and no link to `#/transactions` or `#/reports/` exists
      inside `#import-step`.
- [ ] `[browser]` Given I complete an import and land on Done, when I navigate to
      `#/transactions` and back to `#/import`, then the File step renders
      (`#file-input` exists, active stepper step `file`) with no discard modal.
- [ ] `[browser]` Given a committed import, when a fresh environment is created
      at `#/import` (simulating a page refresh), then the File step renders.
- [ ] `[browser]` Given Done, when `#start-over` is clicked, then the File step
      renders and the stepper shows no completed steps.
- [ ] `[browser]` Given Map, when the delimiter select changes, then the step
      stays `map` and no preview is computed until `#to-preview` is clicked.
- [ ] `[browser]` Zero-knowledge invariant stays intact: upload/preview/commit
      issues zero `/api/import` or other API requests, and no plaintext CSV/title
      is written to storage or request bodies beyond the existing encrypted
      `/api/records/batch` payloads.

### Real-browser ([e2e] — scenario `csv-import`)

- [ ] `[e2e]` In scenario `csv-import` (real browser), given the uploaded CSV
      with a preamble row and header on record 2, when the Map step renders,
      then `#opt-header-row` is absent, the checked header radio is record 2,
      clicking `#to-preview` shows Preview with one hidden preamble note
      (`1 row above the header is ignored.`), `#back-to-map` returns to Map, and
      the Done step shows no `Transactions`/`Yearly report` links.

### Screenshot scene

- [ ] `[e2e]` Screenshot scene `import-mapping` (`bun run shot -- --scene=import-mapping`)
      succeeds against the new Map step (no `#import-preview` wait); it captures
      the Map step with its three cards.

## Task breakdown

1. **Domain (`src/client/js/util/import.js`).** In `buildRows`, when
   `headerRow` is non-null, skip records with `record < headerRow` in addition
   to the header; return `ignoredBeforeHeader`; ensure date/number format
   detection samples only post-header data rows; keep file-level parse/ragged
   warnings unchanged. Update `tests/import.test.js` with the `[unit]` cases.
2. **Templates.**
   - Rewrite `templates/import-step-map.hbs` into the three cards listed in
     §Map step layout, add `#to-preview`, remove `#opt-header-row`,
     `#import-preview` and inline preview/warnings placement per spec.
   - Update `templates/import-step-preview.hbs` for standalone rendering as
     `#import-preview-summary-card` + `#import-preview-table-card`, add
     `#ignored-before-header` note, remove the progress bar.
   - Update `templates/import-step-result.hbs` to drop the `Transactions` and
     `Yearly report` links.
3. **Wizard controller (`src/client/js/views/import.js`).**
   - Split `renderMap()` and `renderPreview()` (no shared render for both).
     `renderStep()` dispatches `file → renderFile`, `map → renderMap`,
     `preview → renderPreview`, `result → renderResult`.
   - Remove `schedulePreview`, `previewStale`, `#opt-header-row` wiring,
     `localRecordCells`/`recordCells` arbitrary-record lookup, `computeReportYear`
     and the result `reportYear` link data.
   - Clamp default `options.headerRow` to `1..headerCandidates.length`.
   - `#to-preview` click runs `buildRows` then sets `step = 'preview'`; errors
     stay on Map.
   - `#back-to-map` sets `step = 'map'` and renders Map preserving options.
   - `#opt-duplicates` change recomputes preview in place on Preview.
   - Map option/mapping/header changes update state and UI in place without
     computing preview or changing step.
   - Reset state on `unmount()` when `step === 'result'` and on `mount()` when
     `state.step === 'result'`.
   - Commit uses `buildRows` post-header rows; result view no longer links to
     reports.
4. **Browser tests (`tests/browser/import.ui.test.js`).** Update existing tests
   that assume Map+Preview on one screen / auto-advance / `#opt-header-row` /
   `#import-preview` / result links, and add the `[browser]` criteria above,
   including Done reset on route away/back and the hidden pre-header row cases.
5. **E2E + screenshots.**
   - Update `tests/e2e/scenarios/csv-import.e2e.js` for the new flow
     (`#to-preview`, `#back-to-map`, header radio check, ignored note, no
     `#opt-header-row`, no result links).
   - Update `tests/screens/scenes/import-mapping.shot.js` to stop waiting for
     `#import-preview` and capture the new Map step (optionally click
     `#to-preview` if the README image should show Preview; keep the scene
     stable and green).
6. **Docs.** Add the superseded-by-041 note to `001-csv-import.md` and
   `010-zero-knowledge-encryption.md` import-view clause. No `AGENTS.md` change
   (no stack/API/layout convention change).

## Open questions

None. Decisions confirmed with the user:

- Separate Map and Preview steps with an explicit `Continue to preview` button.
- Header row from the first 10 records via radio rows only; remove
  `#opt-header-row`.
- Rows above the selected header are hidden (excluded from counts and errors)
  with a short note.
- Remove the `Transactions` and `Yearly report` buttons from Done.
- Map card order: File format, Column mapping, Header row; keep auto-detection.
