# 041 — Import wizard refinements

> Status: implemented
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
   - **Select header row** (`#import-header-card`): "No header" radio plus one
     radio row per record in `structure.headerCandidates` (first 10 records
     max).
   A consistent action bar `#import-actions` sits **outside** the cards below
   them: `#to-preview` (`Continue to preview`, primary, right side) is disabled
   while the required mapping (`date`, `title`, `amount`) is incomplete or while
   `busy`. Option changes update `state.options` only; they never compute a
   preview and never change the step. Column labels update immediately when the
   header radio changes.
3. **Preview.** Clicking `#to-preview` runs `buildRows` asynchronously (button
   disabled, `busy` spinner), then sets `step = 'preview'` and renders the
   Preview step: `#import-preview-summary-card` (heading `Summary`: summary
   badges, compact ignored-rows line, compact warnings note) above
   `#import-preview-table-card` (heading `Preview` with the duplicates switch
   `#opt-duplicates` on the right of the card head: preview table, truncation
   note), then the same `#import-actions` bar outside the cards (`Back to
   mapping` `#back-to-map` and `Import N transactions` `#commit-button` on the
   right). There is no progress bar. `#back-to-map` sets `step = 'map'` and
   renders Map with `state.options` and the header selection unchanged.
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
- `buildRows`'s `auto` date-format detection (`detectDateFormat`) samples only
  the data records after the header, so preamble text cannot skew it. Decimal
  `auto` parsing stays per row and is not sampled file-wide in `buildRows` (the
  Map default `detectedDecimalFormat` still comes from `detectStructure`).
- File-level parse warnings (e.g. `UNTERMINATED_QUOTE`) continue to be derived
  from the whole tokenized file, as today. The `raggedCount` / `RAGGED_ROWS`
  warning is derived only from the processed data records (after the header,
  never the ignored pre-header records or the header row itself), so a ragged
  preamble or ignored row does not raise a warning. Message copy is pluralised:
  `1 record has a different column count than the header` vs
  `N records have a different column count than the header`.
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
| `templates/import-wizard.hbs` | Stepper unchanged except no `text-success` on done steps (styling in `components/stepper.js` / `app.css`). |
| `templates/import-step-file.hbs` | Unchanged. |
| `templates/import-step-map.hbs` | Rewritten into three cards: `#import-format-card`, `#import-mapping-card`, `#import-header-card` (heading `Select header row`), then `#import-actions` outside the cards containing `#to-preview`. No `#opt-header-row`, no `#import-preview`, no preview list. |
| `templates/import-header-candidate.hbs` | Unchanged radio row partial (`name="headerRow"`, `id="header-{{record}}"`, `Record {{record}}`). |
| `templates/import-step-preview.hbs` | Rendered directly into `#import-step` on the Preview step (not inside Map). Two titled cards — `#import-preview-summary-card` (heading `Summary`: badges, compact `#ignored-before-header` line, compact warnings note) and `#import-preview-table-card` (heading `Preview` with `#opt-duplicates` on the right of the card head: table, truncation note) — then `#import-actions` outside the cards holding `#back-to-map` + `#commit-button` (right). No progress bar, no full-width info/warning alert boxes, no warning code badges. |
| `templates/import-preview-row.hbs` | Tags cell renders the shared `partials/tag-chip.hbs` partial (`{{> tag-chip}}`) with the tag's stored `name`/`color`, like every other page — not `bg-info-subtle text-info-emphasis`. |
| `templates/import-step-result.hbs` | Remove the `Transactions` and `Yearly report` links. Keeps `alert-success`, summary cards; tag list uses the shared `tag-chip` partial per applied tag plus the count; `#start-over` renders in the same outside-cards `#import-actions` bar. |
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
   Structure warnings are NOT shown on Map. Row-dependent warnings
   (`RAGGED_ROWS`, `AMBIGUOUS_DATE_FORMAT`, `AMBIGUOUS_NUMBER_FORMAT`, …)
   depend on the chosen header and options, so they render only in the Preview
   summary card (below). Map shows only file-level errors in `#import-alert`.
2. **Card `#import-mapping-card`** — heading `Column mapping`. One responsive row
   with four `.col-md-3` fields in order: `#map-date` (`Date column`),
   `#map-title` (`Title column`), `#map-amount` (`Amount column`),
   `#map-sign` (`Sign column (optional)`). Each option label is
   `"<n>. <cell>"` from the selected header row when non-empty, else
   `"<n>. Column <n>"`. Required unmapped fields render and select the
   placeholder `Choose a column…` (value `""`); sign keeps `None`. When mapping
   is incomplete show the inline `text-danger` hint `Choose a date, title and
   amount column to continue.` and disable `#to-preview`.
3. **Card `#import-header-card`** — heading `Select header row`. The candidate
   table (`table-responsive`, `table table-sm table-hover align-middle`) with:
   - a "No header" radio row (`#header-none`, `value=""`, label `No header`,
     hint `Record 1 is treated as data; map columns by position.`),
   - one `import-header-candidate` row per item in `structure.headerCandidates`
     (first 10 records max, never the whole file).
   Below the table: when `recordTotal > headerCandidates.length`, render the
   small muted note `Showing the first 10 records. Rows above the selected
   header will be ignored.`; otherwise render
   `Rows above the selected header will be ignored.`
4. **Action bar `#import-actions`** (outside the cards, below the last card, on
   every wizard step that has actions): `<div id="import-actions" class="d-flex
   flex-wrap align-items-center gap-2 mt-4">` with an optional left slot and a
   right group `<div class="ms-auto d-flex flex-wrap gap-2">`. Map: optional
   secondary `#change-file` (`Choose another file`) on the left and
   `<button type="button" id="to-preview" class="btn btn-primary">` label
   `Continue to preview` on the right; disabled when `!mappingComplete || busy`;
   shows `spinner-border spinner-border-sm` while `busy`. `#change-file` is
   optional and not required for acceptance.

### Preview step layout

Rendered by `renderPreview()` into `#import-step` as two cards followed by the
outside-cards `#import-actions` bar. The previous `progress` bar (valid/total
percentage) is **removed**: the badges already state the exact counts, and the
bar added no information while suggesting import progress that does not exist
(nothing is imported until commit). Full-width info/warning alert boxes and
warning code badges are **removed** to reduce visual clutter.

1. **Card `#import-preview-summary-card`** — `.app-card-head` with
   `<h2 class="app-card-title">Summary</h2>`:
   - Summary badges in one row: `Valid N` (`bg-success`),
     `Duplicates N` (`bg-warning text-dark`), `Errors N` (`bg-danger`) and
     `of N records` (`text-muted`).
   - When `ignoredBeforeHeader > 0`, a compact muted line with id
     `#ignored-before-header` (`<p class="small text-muted mb-0">`) reading
     `1 row above the header is ignored.` or
     `N rows above the header are ignored.` (plural for `N != 1`). No alert
     box.
   - Warnings list (when non-empty), from `buildRows`, rendered as ONE compact
     `.app-inline-note.app-inline-note--warning` (role `note`) containing one
     line per warning (`<div class="import-warning" data-code="{{this.code}}">`).
     Each line shows only the message text (no `RAGGED_ROWS`/code badge and no
     separate `(count)` suffix; messages carry their own counts). Hidden when
     there are no warnings.
2. **Card `#import-preview-table-card`** — `.app-card-head` with
   `<h2 class="app-card-title">Preview</h2>` on the left and the duplicates
   switch `#opt-duplicates` (`form-check form-switch`, label
   `Import duplicate rows`) on the right:
   - Preview table (`table.preview-table`, first `PREVIEW_PAGE_SIZE` rows), rows
     in record order (record numbers start at `headerRow + 1` when a header is
     chosen).
   - Truncation note when `rowsTruncated`.
3. **Action bar `#import-actions`** outside the cards, right-aligned buttons
   only: `#back-to-map` (`Back to mapping`, `btn btn-outline-secondary`,
   disabled while `busy`) then `#commit-button` (`Import N transactions`,
   `btn btn-primary`, disabled when `importCount === 0 || busy`, spinner while
   busy).

### Result step layout

`import-step-result.hbs` keeps `alert-success`, summary cards and tag list.
`#start-over` (`btn btn-primary`, label `Start over`) renders in the shared
outside-cards `#import-actions` bar (right side), matching Map and Preview.

### Stepper styling

The import stepper uses brand accents, not success green:

- **Active** step (`nav-link.active`): solid `--buu-accent-strong` background
  with `--buu-on-accent` text (unchanged).
- **Completed** step (`nav-link.done`): `--buu-accent-soft` background,
  `--buu-accent-soft-2` border and `--buu-accent-strong` text; its number
  badge uses `--buu-accent-soft-2` background / `--buu-accent-strong` text.
- **Upcoming** step: neutral `--buu-surface-subtle` background with
  `--buu-ink-soft` text (unchanged).
- Remove the green done styling (`--buu-success-soft` / `--buu-success`) and
  the `text-success` class from the wizard template; keep the `done` class
  toggle in `components/stepper.js` and `data-step` attributes.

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

Existing components only: `.card`/`.card-body` with `.app-card-head` +
`<h2 class="app-card-title">` for every titled import card (same bold title
style as the rest of the app), `.row g-3` + `.col-md-3` for selects,
`.table-responsive` + `table table-sm table-hover align-middle` for header
candidates/preview, `.form-check` radios, `.form-check form-switch` for
duplicates, `.badge`, `.app-inline-note.app-inline-note--warning` for the
compact warning note, `.alert alert-danger` / `alert-success`,
`.btn btn-primary` / `.btn-outline-secondary`,
`.spinner-border spinner-border-sm`. No new components, icons, CSS framework or
mobile-specific layout.

## Edge cases

- **Header is record 10**: valid; records 1–9 hidden; preview's first row is
  record 11; `sourceRow` stays 11.
- **Suggested header > 10** (e.g. header at record 12): `headerCandidates`
  still holds only records 1–10, so the UI default clamps to record 1; user can
  pick another of the 10 or "No header". No row-number input is offered.
- **File with ≤ 10 records**: candidate list shows all of them; hint reads
  `Rows above the selected header will be ignored.`.
- **"No header"**: no records are hidden, `ignoredBeforeHeader` is 0, the note
  is absent, record 1 is data.
- **Header row 1**: `ignoredBeforeHeader` is 0, note absent.
- **Pre-header rows with invalid dates/amounts**: never validated, no errors
  shown, not counted.
- **Ragged pre-header/header rows**: a ragged record above the selected header
  (or the header row itself) is not counted in `RAGGED_ROWS` and raises no
  warning; only ragged processed data rows warn. Changing the header in Preview
  terms (via Back to mapping + Continue) recomputes it.
- **Warnings on Map**: none are rendered from structure detection except file
  load errors in `#import-alert`; row-dependent warnings only appear in
  Preview.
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
- [ ] `[unit]` Given a ragged pre-header record and uniform post-header records,
      when `buildRows` runs with that header, then no warning has
      `code === 'RAGGED_ROWS'`.
- [ ] `[unit]` Given one ragged post-header record, when `buildRows` runs, then
      the `RAGGED_ROWS` warning message is
      `1 record has a different column count than the header` (singular) and
      for two rows `2 records have a different column count than the header`.

### Browser ([browser] — `tests/browser/import.ui.test.js`)

- [ ] `[browser]` Given a CSV is uploaded, when the Map step settles (wait >
      300 ms), then the active stepper step is `map`, `#opt-delimiter`,
      `#opt-date-format`, `#opt-decimal-format`, `#opt-amount-sign`,
      `#map-date`, `#map-title`, `#map-amount`, `#to-preview` and the header radio
      table exist, and `#commit-button`, `#import-preview` and `#opt-header-row`
      do not exist.
- [ ] `[browser]` Given the Map step, then the cards appear in DOM order
      `#import-format-card`, `#import-mapping-card`, `#import-header-card`,
      then `#import-actions`; `#import-header-card .app-card-title` text is
      `Select header row`; every titled card in `#import-step` uses
      `h2.app-card-title` inside `.app-card-head` (no `h6.card-title`); the
      header hint text ends with
      `Rows above the selected header will be ignored.`; `#to-preview` is inside
      `#import-actions` and is not inside any `.card`.
- [ ] `[browser]` Given the Map step, then no `.alert-warning` and no
      `RAGGED_ROWS` warning text is rendered on Map.
- [ ] `[browser]` Given a file with 20 records, when the Map step renders, then
      the header radio table renders at most 10 `input[name=headerRow]` record
      radios plus `#header-none`, and the note contains
      `Showing the first 10 records.`.
- [ ] `[browser]` Given the Map step, `#opt-delimiter` is a `select.form-select`
      with label `Delimiter` and no `.input-group`, `.input-group-text` or `Sep`
      text exists inside `#import-format-card`.
- [ ] `[browser]` Given the Map step with File completed, the completed stepper
      item has `.done` and no `.text-success` class, and its computed
      background/text classes use the accent classes/attributes specified in
      §Stepper styling (the markup/CSS does not reference
      `--buu-success-soft`/`--buu-success` for the import stepper).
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
- [ ] `[browser]` Given the Preview step, `#import-preview-summary-card`
      (heading `Summary`) appears before `#import-preview-table-card` (heading
      `Preview`), then `#import-actions`; the summary card contains the badges,
      `#ignored-before-header` (when any) as a `<p class="small text-muted">`
      without `.alert`, warnings (when any) inside a single
      `.app-inline-note.app-inline-note--warning` with one
      `.import-warning[data-code]` line per warning and no `.badge`/code text
      visible, and not `#opt-duplicates`; `#import-preview-table-card` contains
      `table.preview-table` and `#opt-duplicates` in its card head, and not
      `#commit-button`/`#back-to-map`; `#import-actions` contains
      `#back-to-map` and `#commit-button` only and is outside all cards;
      `#import-step .progress` does not exist.
- [ ] `[browser]` Given a file whose ragged record is above the selected header
      and whose post-header rows all have the modal width, when Preview renders,
      then no `RAGGED_ROWS` warning or `.import-warning[data-code="RAGGED_ROWS"]`
      exists.
- [ ] `[browser]` Given Preview with a ragged post-header row, when Preview
      renders, then exactly one
      `.import-warning[data-code="RAGGED_ROWS"]` line exists whose text starts
      with `1 record has a different column count than the header` and the line
      contains no `RAGGED_ROWS` badge text and no duplicated `(1)` count.
- [ ] `[browser]` Given Preview with duplicates rows, when `#opt-duplicates` is
      toggled on, then the summary and `Import N transactions` count update while
      the stepper stays on `preview`.
- [ ] `[browser]` Given I navigate away from Map or Preview, when the discard
      modal appears and I discard, then `#/import` shows the File step.
- [ ] `[browser]` Given I complete an import and land on Done, then
      `#start-over` exists inside `#import-actions` (outside the cards) and no
      link to `#/transactions` or `#/reports/` exists inside `#import-step`.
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
      the Map step with its three cards (`Select header row`) and the
      outside-cards `#import-actions` row.
- [ ] `[e2e]` In scenario `csv-import`, Preview's `#import-preview-summary-card`
      and `#import-preview-table-card` render with titles and `#import-actions`
      sits below the cards outside them.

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

## Revision 041.1 — layout & clarity polish

Supersedes the inline clauses above where they differ. Follow-up tasks:

1. **`util/import.js`.** Compute `RAGGED_ROWS` over processed post-header data
   records only (not pre-header or header rows); pluralise the message
   (`1 record has…` / `N records have…`) and stop rendering duplicate `(count)`
   suffixes if the message already carries the number.
2. **`app.css` + `import-wizard.hbs`.** Replace the green `.done` stepper style
   with the accent-soft style from §Stepper styling; drop `text-success` from
   the done step and remove `--buu-success-soft`/`--buu-success` usage for it.
3. **Templates.**
   - Map: rename `#import-header-card` heading to `Select header row`; move
     `#to-preview` into an outside-cards `#import-actions` bar; remove all
     structure warnings from Map.
   - Preview: give `#import-preview-summary-card` heading `Summary` and
     `#import-preview-table-card` heading `Preview`; replace alert boxes with a
     compact muted `#ignored-before-header` line and one
     `.app-inline-note.app-inline-note--warning` with `.import-warning` lines
     (no code badges/count suffix); place `#opt-duplicates` on the right of
     `#import-preview-table-card`'s card head, and keep `#back-to-map` /
     `#commit-button` right-aligned in `#import-actions` outside the cards.
   - Result: render `#start-over` inside the outside-cards `#import-actions` bar.
4. **Tests.** Update `tests/import.test.js`, `tests/browser/import.ui.test.js`,
   `tests/e2e/scenarios/csv-import.e2e.js` and any mobile/browser test that
   asserts the old card/alert markup; add the new `[unit]`/`[browser]`/`[e2e]`
   criteria above. Re-capture `import-mapping` scene if it changes.

## Revision 041.2 — consistency polish

1. **Card titles.** Every titled card in the import wizard (Map: `File format`,
   `Column mapping`, `Select header row`; Preview: `Summary`, `Preview`) uses the
   app-wide card heading markup `.app-card-head` +
   `<h2 class="app-card-title">` (bold 700, `--buu-ink`), replacing
   `<h6 class="card-title">`.
2. **Tags.** Preview-row tags and Done "Tags applied" entries use the shared
   `partials/tag-chip.hbs` partial (`.badge.rounded-pill.app-tag` with the tag's
   color dot) and the tag's stored `color`, matching Transactions, Tagging rules
   and Report filters. Preview tags must carry `{ name, color }` (map
   `row.tagIds`/`row.tags` against the store's tags); the result list carries
   `{ name, color, count }`. Load `hbs!templates/partials/tag-chip` in
   `views/import.js` so the partial is registered. No new tag colors/classes.
3. **Copy.** Header hint text is `Showing the first 10 records. Rows above the
   selected header will be ignored.` (long) and `Rows above the selected header
   will be ignored.` (short). The Preview note `1 row above the header is
   ignored.` / `N rows above the header are ignored.` is unchanged.

Acceptance criteria:

- [ ] `[browser]` Every titled card in `#import-step` renders an
      `h2.app-card-title` inside `.app-card-head` (titles `File format`,
      `Column mapping`, `Select header row`, `Summary`, `Preview`); no
      `h6.card-title` exists in `#import-step`.
- [ ] `[browser]` Preview row tags render as `.badge.rounded-pill.app-tag`
      with an `.app-tag-dot` whose inline `background-color` is the stored tag
      color, not `bg-info-subtle`/`text-info-emphasis`; Done "Tags applied"
      renders the same `.app-tag` chip for each applied tag plus its count.
- [ ] `[browser]` On Map, the header hint text contains
      `Rows above the selected header will be ignored.` (both long and short
      variants).

Tasks:

1. **Templates/CSS.** Update `import-step-map.hbs`, `import-step-preview.hbs`,
   `import-preview-row.hbs` and `import-step-result.hbs` per items 1–3; keep
   existing `.app-card-head` spacing/toolbars; no new CSS unless a needed rule is
   missing (reuse `.app-card-head`/`.app-card-title`/`.app-tag`).
2. **View.** In `views/import.js`, register the `tag-chip` partial, map preview
   tags to `{ name, color }` from `store.getAll('tag')`, build result tag list
   with colors, and update the header hint strings.
3. **Tests/scenes.** Update `tests/browser/import.ui.test.js` (and any
   ui-refresh/mobile browser tests) for the new heading markup, tag chip markup
   and copy; update `tests/e2e/scenarios/csv-import.e2e.js` if it asserts the
   old hint text; recapture `import-mapping` scene if needed.

## Open questions

None. Decisions confirmed with the user:

- Separate Map and Preview steps with an explicit `Continue to preview` button.
- Header row from the first 10 records via radio rows only; remove
  `#opt-header-row`.
- Rows above the selected header are hidden (excluded from counts and errors)
  with a short note.
- Remove the `Transactions` and `Yearly report` buttons from Done.
- Map card order: File format, Column mapping, Header row; keep auto-detection.
- Delimiter select has no `Sep` addon: the field label `Delimiter` is enough.
- Preview summary badges, ignored note, warnings and duplicates switch live in
  their own card above the preview table card; the progress bar is removed.
- 041.1 decisions: completed stepper step uses brand accent-soft (not green);
  header card heading is `Select header row`; `RAGGED_ROWS` only counts
  post-header data rows and is shown only in Preview with compact copy;
  step action buttons live in one outside-cards `#import-actions` bar on Map,
  Preview and Done; Preview cards have titles `Summary` and `Preview`; warnings
  and the ignored note are compact (no full-width alert boxes, no code badges);
  duplicates switch lives in the `Preview` table card head on the right (it
  changes which rows are imported, so it belongs with the rows it affects; the
  summary card stays read-only stats and notes; the action bar stays commit and
  navigation only).
- 041.2 decisions: card titles use `.app-card-title` bold style for consistency;
  preview and result tags use the shared `tag-chip` partial/colors; header hint
  copy uses future tense `will be ignored`.
