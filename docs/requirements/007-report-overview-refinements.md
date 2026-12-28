# 007 — Report overview refinements

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `002-tagging-rules.md`,
> `003-reporting.md`, `005-transaction-editing.md`, `006-ui-refresh.md`
> Supersedes, in part: `003-reporting.md` (per-day breakdown removed, month
> table transposed, monthly empty state, tag-row filtering, yearly layout) and
> `006-ui-refresh.md` (§006.4 filter card/breadcrumb/tag table/empty state
> details where contradicted below).
> Related: `008-list-pagination-and-actions.md` — owns the monthly
> transactions table row actions (replacing "Open") and list pagination.
> Revision: `§Revision 007.1` at the end refines the chart controls (Last 3/6
> months dropdown), replaces the By tag table with a compact clickable legend
> + series toggle, and adds a Daily spending chart beside By tag on the monthly
> view (re-adding `days` to the monthly API). `§Revision 007.2` further changes
> Daily spending to a smooth line/area chart (smooth curve, point markers,
> subtle gradient fill) and moves the By tag legend to the right of the
> doughnut with a total under the pie.
> `§Revision 007.3` makes tag/untagged legend filters toggle off on second
> click, hides the Months card for empty years, and unifies report control
> heights/styles (including a dark `Last N months` pill).
> Revised by: `016-report-live-updates.md` — filter/year/month/tag/legend/
> series/range/pagination interactions no longer remount or replace the whole
> view; the filter card and an open Tags dropdown persist; only
> `#reports-content` is replaced on structural (view/empty) changes; each card
> updates only itself and animates its chart in place via Chart.js `update()`
> (the destroy-and-recreate behavior in the flows/events/acceptance clauses
> below is superseded). Report math, figures, filters and DOM hooks stay
> unchanged.
> Revised by: `018-ux-refinements.md` — By tag card has Expenses/Income series
> only (no Net), hides 0-value rows except an active filter, shows top 4 tags +
> Others + Untagged (expandable legend; doughnut always grouped 4 + Others +
> Untagged), and makes doughnut slices clickable exactly like the legend.
> Amended by: `038-mobile-layout-refinements.md` — the Months card no longer
> shows a `Count` row (desktop `month-table.hbs`) or `Count` column (phone
> `month-rows.hbs`); metrics are `Expenses`, `Income`, `Net` only.

## Summary & motivation

Reviewing the implemented reports surfaced nine layout/content issues:
the 12-row month table wastes vertical space and is less readable than a
months-as-columns table; the per-day breakdown duplicates what the transaction
list already shows; the monthly view has no month selector in its filter card
and relies on a breadcrumb above the card; an empty month still renders an empty
transactions table; the By tag card has a redundant Filter button and is too
tall; the Monthly spending and By tag cards should share a row; and the
transaction count appears twice on the overview.

This spec defines the new report presentation and the one API cleanup it
requires (removing `days` from the monthly report response). It changes no
data storage, no report math, and no filtering semantics. Transaction mutations
from the monthly report and pagination on list pages are specified in `008`.

## Goals

- **Transposed month table** on the yearly overview: months are columns,
  rows are `Expenses`, `Income`, `Net` (the `Count` row is removed by `038`);
  clicking a month column header opens that month, preserving the active
  tag/untagged filter.
- **Remove the per-day breakdown** from the monthly view and from the monthly
  report API response (`days`), deleting its template/service aggregation.
- **Month filter + clear behaviour:** the filter card always shows a Month
  select (`All months` + Jan–Dec of the selected year). Clear filters resets
  tags, untagged, and month to the yearly overview while keeping the selected
  year.
- **Filter-card context:** remove the monthly breadcrumb above the filter card
  and show the current period inside the filter card (`Overview · 2026` on the
  yearly view; `March 2026` on a monthly view).
- **Empty month:** show the filter card, the three totals cards, and the empty
  state with a primary `Import a CSV` call to action; hide the by-tag card, the
  transactions table/card, and do not create any charts.
- **By tag card:** remove the Filter button column; clicking a tag row filters
  to that tag, clicking the Untagged row filters to untagged. The card shows
  the 5 highest-expense tags, aggregates the rest into an `Others` row, and
  expands/collapses the full tag list when `Others` is clicked.
- **Side-by-side yearly cards:** `Monthly spending` and `By tag` sit side by
  side in a two-column Bootstrap row on `lg+` (stacked below `lg`). The bar
  chart shows the trailing N months of the selected year, where N adapts to the
  card width (3–12, default 6 when width is unavailable).
- **Remove the duplicate transaction count line** between the three totals
  cards and the Monthly spending card; the filter card's count pill is the
  single place showing the count.
- Update the existing report browser/unit/route tests and the style docs so
  specs, DOM hooks, and tests stay consistent.

## Non-goals

- **Transaction editing/deletion/tagging from the monthly report.** Owned by
  `008-list-pagination-and-actions.md`.
- **Pagination on transactions/tags/rules pages.** Owned by `008`.
- **Report math or filter semantics changes.** `expenseMinor`, `incomeMinor`,
  `netMinor`, `transactionCount`, additive per-tag semantics, and OR
  tag/untagged filtering are unchanged (`003`).
- **New API endpoints, new dependencies, new chart library, or a build step.**
- **Day-level reporting in any other view.** The concept is removed.
- **Year-over-year comparison, custom date ranges, budgets, forecasts.**
- **Changes to the yearly `months` API shape.** The client transposes it; the
  API still returns 12 month objects in calendar order.

## User stories & flows

- As a user, I want to scan all months across the page so that comparing
  spending month by month is faster, and click a month column to drill in.
- As a user on a monthly view, I want a Month selector in the filter card so I
  can switch months without navigating back, and Clear filters should take me
  back to the yearly overview.
- As a user, I want to see clearly which period I am looking at inside the
  filter card rather than as separate text above it.
- As a user, I want an empty month to tell me there is no data and point me at
  importing a CSV, not to show an empty transactions table.
- As a user, I want clicking a tag row to filter by it without hunting for a
  Filter button, and I want the tag list compact with an Others row I can
  expand.
- As a user, I want the monthly spending and tag breakdown next to each other
  on wide screens, with a chart focused on the most recent months, and no
  duplicated transaction count.

### Flow — yearly overview

1. `#/reports/<year>` (or `#/` redirect) fetches `api.reports.yearly` as today.
2. Filter card renders: context label, Year select, Month select (`All months`
   selected), Tags dropdown, `Clear filters`, count pill.
3. Totals cards render (three `.stat-card`s, no meta count line).
4. When the year has transactions, one `.row.row-cols-1.row-cols-lg-2` contains
   `#monthly-spending-card` (chart + series toggle) and `#by-tag-card`
   (doughnut when there is tag expense, plus the compact tag table). Below it,
   the full-width `Months` card renders the transposed month table. When the
   year is empty, the empty state replaces the side-by-side cards, the Months
   card still renders all 12 months as zeros.
5. Clicking a month header button in the table navigates to
   `#/reports/<year>/<MM>` preserving `tags` and `untagged`.
6. Clicking a tag row sets `tags=<id>` (clearing untagged) and navigates;
   clicking Untagged sets `untagged=1` (clearing tags).

### Flow — monthly view

1. `#/reports/<year>/<MM>` calls `api.reports.monthly` (no `days` in the
   response). Filter card's context label reads `<Month> <year>` and the Month
   select preselects `<MM>`.
2. Totals cards show the month's figures (three cards, no meta count line).
3. When the month has matching transactions: `#monthly-by-tag-card` (doughnut +
   compact tag table with clickable rows) and `#monthly-transactions-card`
   (paginated transaction table; row actions owned by `008`).
4. When the month has no matching transactions: `#monthly-by-tag-card` and
   `#monthly-transactions-card` are **not rendered**; `#reports-alert`, the
   filter card, the three totals cards, and `.app-empty-state` are rendered.
   The empty state shows `No transactions in <Month> <year>.` and a primary
   `Import a CSV` button linking to `#/import`. `Chart.instances` receives no
   new chart (previous ones destroyed).
5. Changing `#report-month` navigates to the chosen month (or `#/reports/<year>`
   for `all`) preserving `tags`/`untagged`. Changing the year keeps the selected
   month (same month number) and filters.
6. `#clear-filters` resets `tags`, `untagged`, and the month, navigating to
   `#/reports/<year>` (yearly overview of the currently selected year) with no
   query string.

### Flow — expand/collapse Others in By tag

1. The tag table is ordered by the API's `tagTotals` order (expense descending,
   then name ascending).
2. Collapsed (`tagsExpanded === false`): show the first 5 tag rows. If more
   than 5 tags exist, show an `Others` row aggregating the remaining rows
   (expense/income/net/count sums) with `data-action="toggle-tags"`.
3. Clicking/activating `Others` sets `tagsExpanded = true` and re-renders the
   tag table from the cached response (no network request). The table shows
   all tag rows and a trailing `Show fewer` toggle row with
   `data-action="toggle-tags"`.
4. Clicking/activating `Show fewer` collapses back to the 5 + Others view.
5. The Untagged row (when `untagged.transactionCount > 0`) stays visible in
   both states.

## Domain model

No new tables, columns, or indexes. Reporting still reads `transactions`,
`transaction_tags`, and `tags` as defined in `001`/`002`.

Removed derived helper: `daysInMonth` / the per-day `days` array in
`src/server/services/reports.js` (no consumer remains after this spec).

## API contract

Base path `/api`; `{ data }` / `{ error }` envelopes unchanged. `api.*` names
map 1:1. No frontend `api` method additions.

### `GET /api/reports/monthly` (changed response)

- **Frontend call:** `api.reports.monthly({ year, month, tags, untagged, limit, offset })`
- **Query / validation / errors:** unchanged (`422 INVALID_YEAR`,
  `INVALID_MONTH`, `INVALID_TAG_FILTER`, `UNKNOWN_TAG`, `INVALID_PAGINATION`).
- **Response `200`:** identical to `003` **except the `days` key is removed**;
  no day query is executed.
  ```json
  {
    "data": {
      "year": 2026,
      "month": 3,
      "monthKey": "2026-03",
      "currency": "EUR",
      "filter": { "tags": [], "untagged": false },
      "totals": { "expenseMinor": 186400, "incomeMinor": 250000, "netMinor": 63600, "transactionCount": 47 },
      "byTag": [
        { "tagId": 3, "name": "groceries", "color": "#198754", "expenseMinor": 62400, "incomeMinor": 0, "netMinor": -62400, "transactionCount": 18 }
      ],
      "untagged": { "expenseMinor": 31000, "incomeMinor": 0, "netMinor": -31000, "transactionCount": 12 },
      "transactions": [
        { "id": 5, "occurredOn": "2026-03-01", "title": "REWE Einkauf", "amountMinor": -4210,
          "currency": "EUR", "tags": [ { "id": 3, "name": "groceries", "color": "#198754", "source": "rule" } ] }
      ],
      "transactionsTotal": 47,
      "transactionsOffset": 0,
      "transactionsTruncated": false
    }
  }
  ```
- `days` must be **absent** (`'days' in data === false`), not merely empty.

### `GET /api/reports/yearly` (unchanged)

Still returns `months` with exactly 12 entries in calendar order and all
existing fields. The browser transposes `months` for display; `tagTotals` and
`untagged` are unchanged (additive semantics from `003` still apply).

### `GET /api/reports/years` (unchanged)

Unchanged.

## Reporting

Exact figures and aggregation are unchanged from `003`:

- `expenseMinor` = sum of `−amount_minor` for negative rows (positive
  magnitude); `incomeMinor` = sum of positive `amount_minor`;
  `netMinor = incomeMinor − expenseMinor`; `transactionCount` includes
  zero-amount rows.
- Additive per-tag totals are unchanged: a transaction with several tags counts
  in full under each; `Others` in the compact tag table is explicitly the sum
  of the hidden **rows** (so its count is also the sum of row counts and may
  double-count multi-tagged transactions). The table header/labels must not
  claim `Others` is a distinct-transaction figure; it is consistent with the
  existing additive per-tag table. The doughnut retains its top-8 + "Other"
  bucketing from `006`.

Yearly month table values map from `months[]`:
- Row `expense` uses `expenseMinor` formatted as positive currency.
- Row `income` uses `incomeMinor` formatted as positive currency.
- Row `net` uses `netMinor` formatted signed (`+` for positive).
- Row `count` uses the integer `transactionCount`. (`038` removes this row and
  the phone `Count` column from the Months card.)

## UI spec

### Views & templates

| Template | Change |
| -------- | ------ |
| `templates/reports-yearly.hbs` | Remove chart-card vs tag-card stacking; render `#monthly-spending-card` and `#by-tag-card` side by side in one `.row.row-cols-1.row-cols-lg-2.g-3.align-items-stretch` (each in a `.col`, each `section.app-card.h-100`). On `isEmpty`, render `{{> empty-state}}` instead of that row; the `Months` card (with transposed `month-table`) remains. Keep `#reports-alert`, `#series-toggle`, `#monthly-bar`, `#tag-doughnut` hooks. Yearly by-tag card stacks the doughnut above the compact tag table (no inner `col-md-5`/`col-md-7` row required). |
| `templates/reports-monthly.hbs` | Remove the `<nav aria-label="breadcrumb">` block entirely. Remove the Days card/`day-table` usage. Empty state (`isEmpty`) renders only after filter + totals cards and hides both `#monthly-by-tag-card` and `#monthly-transactions-card`. Non-empty renders `#monthly-by-tag-card` (doughnut + tag table, existing inner row allowed) and `#monthly-transactions-card` (transactions table + pagination). |
| `templates/partials/report-filters.hbs` | Add `<div class="app-filter-context" id="report-context">{{contextLabel}}</div>` inside `.app-card.app-filter-card` above `.app-toolbar`. Add `<select class="form-select app-filter-select" id="report-month" aria-label="Month">` with `<option value="all">All months</option>` followed by 12 month options (`value` 1–12, label full month name, `selected` when selected). Keep `#report-year`, tag checkboxes `input[data-tag-id]`, `#filter-untagged`, `#clear-filters`, and `.app-count-pill` in `.app-toolbar`. |
| `templates/partials/totals-cards.hbs` | Remove the `<p class="text-body-secondary app-meta">…transaction(s)</p>` line. Keep the three `.stat-card`s and `.display-6` figures. |
| `templates/partials/month-table.hbs` | Rewrite as the transposed table (below). |
| `templates/partials/tag-breakdown-table.hbs` | Rewrite: no Filter button column; clickable rows; compact top-5 + `Others` + `Show fewer` rows (below). |
| `templates/partials/day-table.hbs` | **Delete** the file. |
| `templates/partials/empty-state.hbs` | Keep `.alert.alert-secondary.app-empty-state`, icon, and message; render the action as `<a href="{{linkHref}}" class="btn btn-primary btn-sm">{{linkLabel}}</a>` (primary CTA). |

### Transposed month table (`partials/month-table.hbs`)

```hbs
<div class="table-responsive">
  <table class="table table-sm align-middle app-month-table">
    <thead>
      <tr>
        <th scope="col">Metric</th>
        {{#each months}}
          <th scope="col" class="text-end {{#if this.empty}}text-body-tertiary{{/if}}" data-month="{{this.month}}">
            <button type="button" class="btn btn-sm btn-link app-month-link" data-month="{{this.month}}" aria-label="{{this.ariaLabel}}">{{this.shortLabel}}</button>
          </th>
        {{/each}}
      </tr>
    </thead>
    <tbody>
      <tr data-metric="expense">
        <th scope="row">Expenses</th>
        {{#each months}}<td class="text-end text-nowrap {{#if this.empty}}text-body-tertiary{{/if}}" data-month="{{this.month}}">{{this.expenseDisplay}}</td>{{/each}}
      </tr>
      <tr data-metric="income"> … Income … </tr>
      <tr data-metric="net"> … Net … </tr>
      <!-- 038 removed the Count row -->
    </tbody>
  </table>
</div>
```

- Column header buttons use short month labels (`Jan`…`Dec`); the `aria-label`
  is `View <Month> <year> transactions`.
- Empty month columns (`transactionCount === 0`) are visually muted with
  `text-body-tertiary` on the header/cells but remain clickable.
- Clicking `.app-month-link[data-month]` (or activating the button via
  keyboard) navigates to `#/reports/<year>/<MM>` preserving the current
  `?tags=…&untagged=1` query.
- The old `tr[data-month]` row hook is **removed**; the new contract is
  `th[data-month] button.app-month-link` for month selection and
  `tr[data-metric="expense|income|net"] td[data-month]` for values (`038`
  removed the `count` row).

### Compact tag table (`partials/tag-breakdown-table.hbs`)

Columns: `Tag`, `Expenses`, `Income`, `Net`, `Count` (no action column).

- Tag row:
  ```hbs
  <tr class="app-tag-row" data-filter-tag="{{this.tagId}}" role="button" tabindex="0" aria-label="Filter by {{this.name}}">
    <td>{{> tag-chip}}</td>
    <td class="text-end">{{this.expenseDisplay}}</td>
    <td class="text-end">{{this.incomeDisplay}}</td>
    <td class="text-end">{{this.netDisplay}}</td>
    <td class="text-end">{{this.transactionCount}}</td>
  </tr>
  ```
- Untagged row (rendered when `untagged.transactionCount > 0`):
  ```hbs
  <tr class="app-tag-row" data-filter-untagged="true" role="button" tabindex="0" aria-label="Filter untagged transactions">
    <td><span class="badge rounded-pill bg-secondary">Untagged</span></td>
    …
  </tr>
  ```
- Collapsed with more than 5 tags: after the 5 tag rows, render
  `tr.app-tag-others[data-action="toggle-tags"][role="button"][tabindex="0"][aria-expanded="false"]`
  whose first cell reads `Others` and whose remaining cells show the sums of
  the hidden tag rows (`expenseDisplay`, `incomeDisplay`, `netDisplay`,
  `transactionCount`).
- Expanded: render all tag rows, then
  `tr.app-tag-collapse[data-action="toggle-tags"][role="button"][tabindex="0"][aria-expanded="true"]`
  with a single `<td colspan="5" class="text-center">Show fewer</td>`.
- Row order: visible tag rows, `Others`/`Show fewer` toggle row (when
  applicable), Untagged row (when count > 0), then the existing
  `No tagged transactions.` row when `tagTotals.length === 0`.
- Clicking/keydown (`Enter` or `Space`) on a tag row sets
  `filter = { tags: [tagId], untagged: false }`, resets `page.offset = 0`, and
  navigates (month/year preserved). Clicking/keydown on the Untagged row sets
  `filter = { tags: [], untagged: true }`, resets page offset, and navigates.
- Clicking/keydown on the `Others`/`Show fewer` row toggles
  `state.tagsExpanded` and re-renders from cached data with **no network
  request** (charts are destroyed and recreated by the existing lifecycle).
  No row click should fire when the toggle row is activated.
- `state.tagsExpanded` resets to `false` on mount and whenever year, month, or
  filter changes.

### Chart month window (`js/util/report-window.js`, `js/components/chart.js`)

- New pure AMD module `js/util/report-window.js`:
  ```js
  define(function () {
    'use strict';
    var MIN_MONTHS = 3, MAX_MONTHS = 12, DEFAULT_MONTHS = 6, PX_PER_MONTH = 56;
    function monthCount(width) { /* width > 0 ? clamp(floor(width / 56), 3, 12) : 6 */ }
    function trailingMonths(months, count) { /* returns the last count entries */ }
    return { MIN_MONTHS, MAX_MONTHS, DEFAULT_MONTHS, PX_PER_MONTH, monthCount, trailingMonths };
  });
  ```
  - `monthCount(width)`: non-positive/non-finite width → `6`; otherwise
    `Math.min(12, Math.max(3, Math.floor(width / 56)))`.
  - `trailingMonths(months, count)` returns `months.slice(-count)` (clamped to
    `1..months.length`); for 12 months and count 6 → months 7–12.
- `views/reports.js` computes width from `#monthly-spending-card`'s
  `clientWidth` (`0` in happy-dom → default 6), slices `data.months` with
  `trailingMonths`, and renders labels/values for those months only.
- `#series-toggle` re-renders the same trailing window with the chosen series
  without a network request.
- On window `resize`, re-render the bar chart from cached `yearly` data using
  the current card width; remove the listener in `unmount()`. No network call.
- Chart labels remain full month names (`formatMonthLabel`), so the default
  6-month window is `July`…`December`.
- The full 12-month table is unaffected by the chart window.

### RequireJS modules & client state

| Module | Responsibility |
| ------ | -------------- |
| `js/views/reports.js` | Add month change handling, context label, transposed month wiring, tag table expansion/click filtering, chart month window, resize listener; remove day view model/require; keep existing pagination state for monthly transactions. |
| `js/components/tag-filter.js` | Bind `#report-month` `change` → `onChange({ type: 'month', month: null \| number })`; keep year/tag/untagged/clear bindings. |
| `js/util/money.js` | Add `formatMonthShortLabel(month)` → `Jan`…`Dec`. |
| `js/util/report-window.js` | New pure helper for adaptive month count / trailing slice. |
| `js/util/query.js` | No change (month stays in the hash path; tags/untagged in the query). |

Client state additions in `views/reports.js`:

```js
{
  year: 2026,
  month: null,              // null => yearly overview
  filter: { tags: [], untagged: false },
  yearly: null,
  monthly: null,
  series: 'expense',
  tagsExpanded: false,      // compact By tag table state
  page: { limit: 50, offset: 0 },
  busy: false,
  error: null
}
```

View-model details:
- `filterView` adds `months: [{ month, label, selected }]`, `selectedMonth`
  (`state.month` or `null`), and `contextLabel` at template root:
  - yearly: `'Overview · ' + data.year`
  - monthly: `formatMonthLabel(data.month) + ' ' + data.year`
- `month-table` view objects add `shortLabel` and `ariaLabel`.
- Yearly template view adds `monthlySpending`/`byTag` cards structure and
  `isEmpty` still hides both cards on an empty year. Monthly template view adds
  `isEmpty`, `hasTagExpense`, compact tag view model; no `days`.

### Bootstrap 5 components

- `.row.row-cols-1.row-cols-lg-2.g-3.align-items-stretch` + `.col` +
  `section.app-card.h-100` for the yearly side-by-side cards.
- Existing pills/filter card styling; new `#report-month` uses
  `form-select app-filter-select`; `#report-context` uses muted small text
  (`.app-filter-context`).
- Transposed table stays `table table-sm align-middle` inside
  `.table-responsive`; month buttons use `btn btn-sm btn-link`.
- Tag rows use `role="button" tabindex="0"`; `Others` uses a muted row style;
  no `btn` Filter controls.
- Empty state keeps `.alert.alert-secondary.app-empty-state` with a
  `btn btn-primary btn-sm` CTA link.

### Events

| Event | Handler |
| ----- | ------- |
| `change` `#report-month` | `{ type: 'month' }` → set `state.month` (null for `all`), reset page offset, navigate |
| `change` `#report-year` | update year, keep month and filter, reset page offset, navigate |
| `change` tag checkbox / `#filter-untagged` | update filter, reset page offset, navigate |
| `click` `#clear-filters` | reset `filter = { tags: [], untagged: false }`, set `state.month = null`, reset page offset, navigate to `#/reports/<year>` |
| `click` `.app-month-link[data-month]` | navigate to `#/reports/<year>/<MM>` preserving filter query |
| `click` / keydown `[data-filter-tag]` | set single-tag filter, reset page offset, navigate |
| `click` / keydown `[data-filter-untagged]` | set untagged-only filter, reset page offset, navigate |
| `click` / keydown `[data-action="toggle-tags"]` | toggle `state.tagsExpanded`, re-render from cached data, no fetch |
| `click` `#series-toggle [data-series]` | re-render chart from cached yearly data for the current trailing month window |
| `resize` | re-render bar chart for the current card width (debounced acceptable), no fetch |
| `click` `#page-prev` / `#page-next` | existing monthly transaction pagination (unchanged) |

## Edge cases

- **Year with no transactions** — 12 month columns and 4 metric rows of zeros
  remain; month headers are clickable; `.app-empty-state` replaces the
  side-by-side cards; no charts are created.
- **Month with no transactions** — filter card (with Month select), three
  totals cards, and empty state with primary `Import a CSV` CTA only; no
  by-tag card, no transactions card, no chart.
- **Month with zero rows after a filter** — same empty-state branch as an
  empty month (`003` existing behavior).
- **Filter matches nothing** — totals zero, empty state, no chart crash; Month
  select still reflects the selected month.
- **Changing month while tags/untagged selected** — query string preserved in
  the new path.
- **Clear filters** — keeps the selected year; resets month to `all`, tags to
  `[]`, untagged to `false`; final hash is `#/reports/<year>` (no `?`).
- **Year change from a monthly view** — stays on the same month number and
  preserves tags/untagged, e.g. `#/reports/2026/03?tags=3` → year 2025 gives
  `#/reports/2025/03?tags=3`.
- **Tag row clicked** — replaces any multi-tag/untagged filter with
  `tags=<id>`; in a monthly view the month path is preserved.
- **Untagged row clicked** — replaces any multi-tag filter with `untagged=1`
  (not a union with previously selected tags).
- **Exactly 5 tags** — no `Others` row, no `Show fewer` row.
- **0 tags with untagged data** — no tag rows, Untagged row visible, and the
  existing `No tagged transactions.` row remains (or is suppressed if untagged
  row present; either way `No tagged transactions.` must only appear when
  `tagTotals.length === 0`).
- **Others aggregate** — sums hidden tag rows; may exceed distinct totals due
  to additive tag semantics (documented, not a bug).
- **Chart month window** — width 0 → 6 months (Jul–Dec of selected year);
  width small → 3 months (Oct–Dec); wide → 12 months; leading empty months in
  the window render zero-height bars, not gaps.
- **Resize** — previous bar chart destroyed before recreate; no network
  request; series selection preserved.
- **Empty month chart** — no canvas/chart; resize listener still no-ops when
  `yearly`/canvas absent.
- **Accessibility** — month buttons have accessible names; tag rows are
  keyboard-activatable (`role="button"`, `tabindex="0"`, Enter/Space); context
  label is readable text; decorative icons remain `aria-hidden="true"`.
- **Odd `#report-month` value** — unknown/empty value is ignored or treated as
  `all`; never creates an invalid `#/reports/<year>/NaN` route.
- **Unknown tag in URL** — existing `UNKNOWN_TAG` handling clears the filter
  and keeps the current year/month path.

## Acceptance criteria

Tag every criterion with its verification tier (`[unit]`, `[api]`, `[browser]`,
`[browser-manual]`). Existing suites are updated where this spec supersedes
their assertions; new/extended coverage is in `tests/reports.test.js`,
`tests/reports.route.test.js`, `tests/reportWindow.test.js`,
`tests/browser/reports.ui.test.js`, `tests/browser/ui-refresh.ui.test.js`, and
`tests/browser/network.ui.test.js`.

### Service & utilities (`[unit]`)

- [ ] `[unit]` Given `money.formatMonthShortLabel(1..12)`, then it returns
      `Jan`…`Dec` (`formatMonthShortLabel(3) === 'Mar'`).
- [ ] `[unit]` Given `report-window.monthCount(0)` (and negative/NaN), then it
      returns `6`.
- [ ] `[unit]` Given `monthCount(120)`, `monthCount(300)`, `monthCount(672)`,
      then it returns `3`, `5`, `12` respectively (clamped 3–12).
- [ ] `[unit]` Given 12 month entries and `trailingMonths(months, 6)`, then it
      returns entries 7–12; `trailingMonths(months, 3)` returns 10–12;
      `trailingMonths(months, 12)` returns all 12.
- [ ] `[unit]` Given `monthlyReport(...)` for a month with transactions, then
      the result has no `days` property (`'days' in result === false`).
- [ ] `[unit]` Given existing aggregation cases from `003` (expense/income/net,
      zero amounts, filters, additive tags), they remain unchanged.
- [ ] `[unit]` Given the removed `day-table` template, then
      `src/client/templates/partials/day-table.hbs` no longer exists and no
      view/template references it.

### API (`[api]` — `tests/reports.route.test.js`)

- [ ] `[api]` Given a month with transactions, when
      `GET /api/reports/monthly?year=2026&month=3`, then `200` and the response
      has `totals`, `byTag`, `untagged`, `transactions`, `transactionsTotal`,
      `transactionsOffset`, `transactionsTruncated`, and **no `days` key**.
- [ ] `[api]` Given `GET /api/reports/monthly?year=2028&month=2`, then `days` is
      absent (leap-day handling removed with the breakdown).
- [ ] `[api]` Given `GET /api/reports/yearly?year=2026`, then the response
      still has 12 `months` entries and unchanged totals/`tagTotals`/`untagged`.
- [ ] `[api]` Given the validation/pagination errors from `003`
      (`INVALID_YEAR`, `INVALID_MONTH`, `INVALID_TAG_FILTER`, `UNKNOWN_TAG`,
      `INVALID_PAGINATION`), they are unchanged.

### Browser — yearly overview (`[browser]` — `tests/browser/reports.ui.test.js`)

- [ ] `[browser]` Given `#/reports/2026` with data, then the month table is
      transposed: `th[data-month]` count is 12 in calendar order, there are
      exactly three body rows `tr[data-metric="expense"]`, `income`, `net`
      in that order (`038` removed `count`), each has a first `th[scope="row"]`
      with labels `Expenses`, `Income`, `Net`, and 12 `td[data-month]` cells.
- [ ] `[browser]` Given the same view with a March transaction of `-4210`,
      then `tr[data-metric="expense"] td[data-month="3"]` text is `42,10 €`,
      `tr[data-metric="net"] td[data-month="3"]` is signed; there is no
      `tr[data-metric="count"]` row (`038`).
- [ ] `[browser]` Given the same view, when I click
      `th[data-month="3"] button.app-month-link`, then the hash becomes
      `#/reports/2026/03` and any active `?tags=`/`&untagged=` query is
      preserved; the monthly view renders.
- [ ] `[browser]` Given `#/reports/2026` with data, then
      `#monthly-spending-card` and `#by-tag-card` are both `.app-card.h-100`
      inside `.col` children of the same `.row.row-cols-lg-2`; each card
      contains its expected children (`#monthly-bar`/`#series-toggle` and
      `#tag-doughnut`/tag table respectively).
- [ ] `[browser]` Given `#/reports/2026` and data in July–December, then the
      bar chart (default width 0 in happy-dom → 6 months) has labels
      `['July','August','September','October','November','December']` and
      values equal to those six months of the yearly response; toggling
      `#series-toggle [data-series="income"]` rebuilds the chart with those
      six income values and no extra fetch.
- [ ] `[browser]` Given the monthly spending card is resized (e.g.
      `clientWidth` overridden to `168` and a `resize` event dispatched), then
      the bar chart is rebuilt with the trailing 3 months (October–December)
      and no new network request.
- [ ] `[browser]` Given 7 tags with different expenses, when `#/reports/2026`
      renders the By tag table, then only the 5 highest-expense tag rows plus
      an `Others` row (`tr[data-action="toggle-tags"]` containing `Others` with
      summed hidden figures) and the Untagged row are shown.
- [ ] `[browser]` Given the collapsed By tag table, when I click the
      `Others` row, then all 7 tag rows render and a `Show fewer` toggle row
      appears, with no additional `/api/...` request; clicking `Show fewer`
      collapses back to 5 + `Others` (still no request).
- [ ] `[browser]` Given the By tag table, when I click a tag row
      (`tr[data-filter-tag="<id>"]`), then the URL gains `?tags=<id>` (or
      replaces the filter), no Filter button exists in the table
      (`#app [data-filter-tag] button` is null / each row has no button), and
      the report refetches; clicking the Untagged row sets `?untagged=1` with
      no tag in the URL.
- [ ] `[browser]` Given `#/reports/2026` with data, then `.app-meta` is absent
      and `#app` text contains the transaction count string only once (in
      `.app-count-pill` inside `.app-filter-card`; e.g. one occurrence of
      `3 transaction(s)`).
- [ ] `[browser]` Given an empty year `#/reports/2030`, then the transposed
      month table still has 4 metric rows and 12 month columns, the empty state
      shows `No transactions for 2030.` with an `a[href="#/import"]` CTA having
      class `btn-primary`, `#monthly-spending-card`/`#by-tag-card` are absent,
      and no chart is created.

### Browser — filter card, month filter & context (`[browser]` — `reports.ui.test.js`)

- [ ] `[browser]` Given `#/reports/2026`, then the filter card contains
      `#report-month` with 13 options (`all` + 1–12), `All months` selected
      (`selectedOptionValue === 'all'`), and `#report-context` inside the same
      `.app-card.app-filter-card` reads `Overview · 2026`.
- [ ] `[browser]` Given `#/reports/2026/03`, then `#report-month` preselects
      `3`, `#report-context` inside the filter card reads `March 2026`, and
      there is no `.breadcrumb` / `.breadcrumb-item` anywhere on the page.
- [ ] `[browser]` Given `#/reports/2026?tags=3`, when I change
      `#report-month` to `3`, then the hash becomes
      `#/reports/2026/03?tags=3` and the monthly view filters by tag 3.
- [ ] `[browser]` Given `#/reports/2026/03?tags=3&untagged=1`, when I change
      `#report-month` to `all`, then the hash becomes `#/reports/2026?tags=3&untagged=1`
      and the yearly overview renders with the filter preserved.
- [ ] `[browser]` Given `#/reports/2026/03?tags=3&untagged=1`, when I click
      `#clear-filters`, then the hash becomes `#/reports/2026` (no query) and
      the yearly overview renders (year kept).
- [ ] `[browser]` Given `#/reports/2026?tags=3`, when I click
      `#clear-filters`, then the hash becomes `#/reports/2026`, `#report-month`
      is `all`, and the tag checkboxes are unchecked.

### Browser — monthly view & empty month (`[browser]` — `reports.ui.test.js`)

- [ ] `[browser]` Given a non-empty month `#/reports/2026/03`, then there is no
      Days card/table (no `h2.app-card-title` with text `Days`, no day table),
      `#monthly-by-tag-card` and `#monthly-transactions-card` are rendered, and
      the transactions table still paginates (`#page-prev`/`#page-next`,
      `1–50 of 60` behavior) using `#monthly-transactions-card table tbody tr`.
- [ ] `[browser]` Given a month with no transactions (data exists only in
      another month), when I open `#/reports/2026/04`, then the filter card
      (`#report-year`, `#report-month` selected `4`, `#clear-filters`) and three
      `.stat-card`s/`.display-6` figures (all zero) are rendered,
      `.app-empty-state` contains `No transactions in April 2026.` and an
      `a[href="#/import"]` with class `btn-primary` (and text `Import a CSV`),
      `#monthly-by-tag-card` is absent, `#monthly-transactions-card` is absent,
      no `#page-next` exists, and no chart instance is created.
- [ ] `[browser]` Given the empty month above, when I click `#clear-filters`,
      then the hash becomes `#/reports/2026` and the yearly overview renders.
- [ ] `[browser]` Given an empty month, when I change `#report-month` to a
      month with data, then the monthly transactions/tag cards render for that
      month.

### Visual / real-browser checklist (`[browser-manual]`)

- [ ] At 1440px on `#/reports/2026`, Monthly spending and By tag are equal-height
      side-by-side cards, with the compact tag table readable (doughnut above
      the table, not overflowing).
- [ ] At widths below 992px the two yearly cards stack to a single column and
      the 13-column month table scrolls horizontally inside its card without
      page-level horizontal overflow.
- [ ] With a real browser width, the bar chart's visible month count changes
      with the Monthly spending card width (fewer months on narrower cards) and
      remains readable with full month labels.
- [ ] Clicking a month column header looks and behaves like a link; disabled/
      muted empty-month columns are still visibly clickable; the filter-card
      context label feels integrated with the toolbar; empty-state import CTA is
      the clear primary action.
- [ ] Expanding `Others` in By tag shows the additional rows without layout
      jump that hides the Untagged row; no Filter buttons remain.

## Task breakdown

1. **Backend — remove days.** Delete `daysInMonth` and the `days` aggregation
   from `src/server/services/reports.js`; remove `days` from the monthly
   response; update `tests/reports.test.js` and `tests/reports.route.test.js`
   (remove day assertions, add absence assertions).
2. **Frontend — utilities.** Add `formatMonthShortLabel` to
   `src/client/js/util/money.js`; add `src/client/js/util/report-window.js`;
   add unit tests in `tests/reports.test.js` / `tests/reportWindow.test.js`.
3. **Frontend — filter card.** Update `partials/report-filters.hbs` (`#report-context`,
   `#report-month`), `components/tag-filter.js` (month change), `views/reports.js`
   (context label, month state, year change keeps month, clear resets month +
   keeps year), and remove the breadcrumb from `reports-monthly.hbs`.
4. **Frontend — transposed month table.** Rewrite `partials/month-table.hbs`
   and the yearly view model (`shortLabel`, `ariaLabel`, metric rows); rewire
   month header clicks to navigate preserving filters.
5. **Frontend — yearly layout & chart window.** Restructure
   `reports-yearly.hbs` into the side-by-side `.row.row-cols-lg-2`; stack the
   yearly by-tag doughnut above the table; add width-driven trailing month
   window and resize handling in `views/reports.js`.
6. **Frontend — compact By tag table.** Rewrite
   `partials/tag-breakdown-table.hbs` (clickable rows, no Filter button,
   top-5 + `Others`/`Show fewer` + Untagged); add `tagsExpanded` state and
   toggle/click wiring; apply on both yearly and monthly views.
7. **Frontend — monthly/empty-state and totals.** Remove the Days card and
   `partials/day-table.hbs`; hide `#monthly-by-tag-card`/
   `#monthly-transactions-card` when empty; update
   `partials/empty-state.hbs` CTA to `btn btn-primary btn-sm`; remove the
   `.app-meta` count line from `partials/totals-cards.hbs`.
8. **Tests — browser.** Update `tests/browser/reports.ui.test.js`,
   `ui-refresh.ui.test.js`, and `network.ui.test.js` for the new DOM contracts
   (transposed table, breadcrumb removal/context, clickable tag rows, no days,
   side-by-side cards, compact tag table, empty month), and add the new
   acceptance cases above.
9. **Docs sync.** Update `003-reporting.md` (revision), `006-ui-refresh.md`
   (revision), `docs/style-guide.md`, and `AGENTS.md` as described in the
   revision sections.

## Open questions

- None blocking. Follow-up ideas deliberately out of scope: per-series max
  scaling for the trailing chart window, server-side pagination for tags/rules,
  configurable compact tag/month counts.

## Revision 007.1 — chart controls, compact By tag & Daily spending

Status: ready for implementation on top of the implemented 007.

### 1. Monthly spending: explicit Last 3 / Last 6 months dropdown

Supersedes `§Chart month window` and the adaptive-width/resize parts of 007.

- The card head of `#monthly-spending-card` has the title left and a
  `.app-toolbar` on the right containing:
  - the existing `#series-toggle` segmented control (Expenses / Income / Net;
    `data-series`/`active` unchanged), and
  - a new pill dropdown:
    ```html
    <div class="dropdown">
      <button type="button" class="btn btn-outline-secondary app-pill dropdown-toggle"
              id="range-toggle" data-bs-toggle="dropdown" aria-expanded="false">Last 6 months</button>
      <ul class="dropdown-menu dropdown-menu-end" id="range-menu" aria-labelledby="range-toggle">
        <li><button type="button" class="dropdown-item" data-range="3">Last 3 months</button></li>
        <li><button type="button" class="dropdown-item active" data-range="6">Last 6 months</button></li>
      </ul>
    </div>
    ```
- `state.range` is `6` by default; allowed values `[3, 6]`; it resets to `6`
  on mount. The `#range-toggle` text is `Last 3 months` / `Last 6 months`; the
  matching `[data-range]` item carries `active`.
- Clicking `[data-range="3"]` or `[data-range="6"]` updates `state.range`,
  updates the button text/active state, and re-renders the bar chart from
  cached `yearly` data with the trailing `state.range` months of the selected
  year — **no network request**. `#series-toggle` preserves the selected range.
- Remove the adaptive width calculation, `monthCount()`, `PX_PER_MONTH`, the
  `resize` listener, and the card-width measurement. `js/util/report-window.js`
  now exports `{ RANGES: [3, 6], DEFAULT_RANGE: 6, trailingMonths }` only;
  `trailingMonths(months, count)` returns the last `count` entries (for 12
  months: 3 → Oct–Dec, 6 → Jul–Dec).
- Full month labels remain on the chart; the 12-month table remains unaffected.
- Empty year still renders no chart card, so `#range-toggle` is absent.

### 2. By tag card: series toggle + compact clickable legend (no table)

Supersedes 007's `tr[data-filter-tag]` table/legend contract for tags.

- Remove the table below the pie chart and delete
  `templates/partials/tag-breakdown-table.hbs`; add
  `templates/partials/tag-legend.hbs`.
- Card head (`#by-tag-card` on yearly, `#monthly-by-tag-card` on monthly):
  title `By tag` left, and a `.app-toolbar` on the right with a segmented
  series toggle:
  ```html
  <div class="btn-group app-segmented" id="tag-series-toggle" role="group" aria-label="By tag series">
    <button type="button" class="btn active" data-tag-series="expense">Expenses</button>
    <button type="button" class="btn" data-tag-series="income">Income</button>
    <button type="button" class="btn" data-tag-series="net">Net</button>
  </div>
  ```
- `state.tagSeries` is `'expense'` by default; clicking a button updates it,
  toggles `active`, and re-renders the doughnut and legend from cached data —
  no network request. Reset to `'expense'` on mount; reset `tagsExpanded` on
  series change.
- Doughnut values use the selected series: `expenseMinor` (positive magnitude),
  `incomeMinor` (positive), or `netMinor` (signed). Because Chart.js doughnut
  arcs cannot be negative, the chart wrapper computes arcs from `Math.abs(value)`
  for `net` and tooltips/legend display the signed value
  (`formatSignedMinor`); expenses/income use `formatMinor`. The doughnut still
  uses the existing top-8 + "Other" bucketing, cutout `70%`, white borders and
  `chart.PALETTE`; call it with `showLegend: false` so there is only **one**
  legend (the DOM one below). `js/components/chart.js#doughnut` accepts
  `showLegend` (default `true`; when `false`, set `plugins.legend.display =
  false`) and `signed` (when `true`, tooltip labels use `formatSignedMinor`).
- Compact DOM legend (`partials/tag-legend.hbs`, `#tag-legend`):
  ```html
  <div class="app-tag-legend" id="tag-legend">
    <!-- per visible tag: -->
    <button type="button" class="app-tag-legend-item" data-filter-tag="{{tagId}}" aria-label="Filter by {{name}}">
      {{> tag-chip}} <span class="app-tag-legend-value">{{valueDisplay}}</span>
    </button>
    <!-- collapsed with >5 tags: -->
    <button type="button" class="app-tag-legend-item app-tag-legend-others"
            data-action="toggle-tags" aria-expanded="false">
      <span class="badge rounded-pill bg-secondary">Others</span>
      <span class="app-tag-legend-value">{{others.valueDisplay}}</span>
    </button>
    <!-- expanded with >5 tags: -->
    <button type="button" class="app-tag-legend-item" data-action="toggle-tags" aria-expanded="true">Show fewer</button>
    <!-- when untagged.transactionCount > 0: -->
    <button type="button" class="app-tag-legend-item" data-filter-untagged="true" aria-label="Filter untagged transactions">
      <span class="badge rounded-pill bg-secondary">Untagged</span>
      <span class="app-tag-legend-value">{{untagged.valueDisplay}}</span>
    </button>
  </div>
  ```
- Tag rows for the legend are ordered by the selected series descending, then
  name ascending (expense default matches the API's `tagTotals` order). Top 5
  are shown; collapsed `Others` aggregates the remaining tags' selected-series
  value; `Untagged` uses the untagged bucket's selected-series value. Values
  are formatted with `formatMinor` (expense/income) or `formatSignedMinor`
  (net). Include the tag name via `tag-chip` plus the formatted value in the
  button text.
- Clicking a `[data-filter-tag]` legend button sets
  `filter = { tags: [tagId], untagged: false }` and navigates (month/year
  preserved); clicking `[data-filter-untagged]` sets
  `filter = { tags: [], untagged: true }`. `Others`/`Show fewer`
  (`[data-action="toggle-tags"]`) toggles `state.tagsExpanded` and re-renders
  from cached data with no network request. Native `<button>` elements provide
  keyboard activation; keep the same reset-on-mount/year/month/filter rules.
- If the selected series has a total of 0 across all tags and untagged
  (`sum(tag values) + untagged value === 0`), do not create a doughnut for that
  series; render `<p id="tag-series-empty" class="text-body-secondary">No
  {{seriesLabel}} by tag.</p>` in place of the canvas (legend still renders).
- The yearly `#by-tag-card` keeps doughnut stacked above `#tag-legend`; the
  monthly card uses the same stacked layout inside its side-by-side column.
  CSS: `.app-tag-legend` is a wrapped flex row (`display:flex; flex-wrap:wrap;
  gap:.35rem .5rem`) of compact pill-like buttons with muted value text; no
  table markup remains.

### 3. Monthly view: Daily spending beside By tag

Supersedes 007's monthly `isEmpty`-only card list and restores `days` in the
monthly API response.

- **API `GET /api/reports/monthly`** again returns `days` with the exact `003`
  shape: one entry per calendar day of the month (28/29/30/31, leap years
  handled) in order:
  ```json
  "days": [
    { "day": 1, "date": "2026-03-01", "expenseMinor": 4210, "incomeMinor": 0, "netMinor": -4210, "transactionCount": 2 }
  ]
  ```
  `days` is computed by the same `dayTotals` aggregation and zero-fill helper as
  `003`; `daysInMonth` returns. 007's “days is absent” API criteria are
  superseded; the day *table* stays deleted.
- **Monthly template** (`reports-monthly.hbs`): when non-empty, render a
  two-column row (`row row-cols-1 row-cols-lg-2 g-3 align-items-stretch`) with:
  - `<section class="app-card h-100" id="monthly-daily-card">` — card head title
    `Daily spending` + `#daily-series-toggle` (segmented `Expenses` /
    `Income` / `Net`, buttons `data-daily-series="expense|income|net"`), chart
    wrapper `role="img"` with `aria-label="Expenses by day for March 2026"` and
    `<canvas id="daily-bar">` (same fixed-height style as `#monthly-bar`).
  - `<section class="app-card h-100" id="monthly-by-tag-card">` — the compact
    By tag card (doughnut + `#tag-series-toggle` + `#tag-legend`).
  Below the row, the full-width `#monthly-transactions-card` renders the
  paginated transactions table/footer as before.
- Daily chart: bar chart of the selected series over `days` (labels are day
  numbers `1`…`days.length`; values from `expenseMinor` / `incomeMinor` /
  `netMinor`; net may be negative and renders as negative bars; `beginAtZero`
  as in the yearly bar chart; EXPENSE palette color `#f26422`, income
  `#1f9d7a`, net `#16181d`). `state.dailySeries` defaults to `'expense'`;
  toggling re-renders `#daily-bar` from cached `monthly` data with no network
  request; `resize`/destroy lifecycle is handled like the yearly chart. Update
  the wrapper `aria-label` to `{{Series}} by day for {{Month}} {{year}}`.
- **Empty month** (filtered/totals `transactionCount === 0`): still render only
  `#reports-alert`, the filter card, the three totals cards and
  `.app-empty-state`; hide both `#monthly-daily-card` and
  `#monthly-by-tag-card` (along with `#monthly-transactions-card`) and create no
  charts.
- Yearly overview layout is otherwise unchanged: `#monthly-spending-card` +
  `#by-tag-card` side by side, then the transposed Months table; empty year
  still renders empty state + month table only.

### State & RequireJS updates

`views/reports.js` state additions/changes:

```js
{
  series: 'expense',        // yearly Monthly spending
  range: 6,                 // yearly Monthly spending: 3 | 6
  tagSeries: 'expense',     // By tag doughnut (yearly & monthly)
  dailySeries: 'expense',   // monthly Daily spending
  tagsExpanded: false,
  // existing year/month/filter/yearly/monthly/page/busy/error stay
}
```

- Add `'hbs!templates/partials/tag-legend'` dependency; remove
  `'hbs!templates/partials/tag-breakdown-table'` (delete that template).
- Remove `report-window.monthCount`/resize wiring; use
  `reportWindow.trailingMonths(data.months, state.range)`.
- Add `renderDailyBarChart()` and wire `#daily-series-toggle`;
  `renderDoughnut()` takes the selected series/labels/values/colors and passes
  `showLegend:false`, `signed: tagSeries === 'net'`; wire
  `#tag-series-toggle` for both yearly and monthly views (same ids/hooks; only
  one view mounted at a time).
- Empty month hides all chart cards; do not attempt to render `#daily-bar` or
  `#tag-doughnut` when absent.
- `#tag-legend` clicks use the existing tag-filter handlers; `data-filter-tag`
  moves from table rows to legend buttons; `data-filter-untagged` moves to the
  Untagged legend button.

### Acceptance criteria deltas (007.1)

The updated suites are `tests/reports.test.js` /
`tests/reports.route.test.js` (days restored, no adaptive window),
`tests/reportWindow.test.js` (new exports), and
`tests/browser/reports.ui.test.js` / `ui-refresh.ui.test.js` (controls, legend,
daily chart, updated selectors). The superseded 007 criteria about
`monthCount`, resize-driven month counts, `tr[data-filter-tag]` table rows, and
“no `days` key” are replaced by the following.

`[unit]`

- [ ] `[unit]` Given `report-window`, then `RANGES === [3, 6]`,
      `DEFAULT_RANGE === 6`, `trailingMonths(months, 3)` returns months 10–12,
      `trailingMonths(months, 6)` returns 7–12, and no `monthCount` export
      exists.
- [ ] `[unit]` Given `monthlyReport(...)`, then `days` is present with the
      month's length and per-day totals; February 2028 has 29 entries and
      February 2026 has 28; days are zero-filled in order.
- [ ] `[unit]` Given tag legend view-model helpers, then tags are ordered by the
      selected series descending then name ascending, top 5 are visible,
      `Others` sums the hidden selected-series values, and net values are
      formatted signed.

`[api]`

- [ ] `[api]` Given `GET /api/reports/monthly?year=2026&month=3`, then `days`
      has 31 entries with the `003` shape and totals still cover the whole
      month.
- [ ] `[api]` Given February 2028/2026, then `days.length` is 29/28
      respectively.
- [ ] `[api]` All other 007/008 report route behavior remains unchanged.

`[browser]`

- [ ] `[browser]` Given `#/reports/2026` with data, then
      `#monthly-spending-card` contains `#range-toggle` reading `Last 6 months`,
      `#range-menu [data-range="3"]` and `[data-range="6"]`, and the bar chart
      shows the last 6 months (`July`…`December`); clicking
      `[data-range="3"]` rebuilds the chart with only `October`…`December` and
      changes the button text to `Last 3 months`, with no new fetch; toggling
      `#series-toggle [data-series="income"]` keeps the 3-month window.
- [ ] `[browser]` Given 7 tags with different expenses, then the By tag card
      renders `#tag-doughnut` (chart options include
      `plugins.legend.display === false`), a `#tag-series-toggle` with 3
      buttons, and `#tag-legend` with 5 `button[data-filter-tag]` items, a
      `button[data-action="toggle-tags"]` reading `Others` with the summed value
      of the hidden tags, and a `button[data-filter-untagged="true"]`; there is
      no `table`/`tr[data-filter-tag]` in the card.
- [ ] `[browser]` Given the By tag legend, when I click a tag pill, then the URL
      filters to that tag and the report refetches; clicking Untagged filters
      `untagged=1`; clicking `Others` expands to all tag pills plus
      `Show fewer` (no fetch) and clicking `Show fewer` collapses back.
- [ ] `[browser]` Given the By tag series toggle, when I click
      `[data-tag-series="income"]`, then the doughnut and legend re-render from
      the income values with no fetch and the button is `active`; switching to
      `net` renders signed values in the legend and does not destroy/leak chart
      instances; when the selected series total is 0, `#tag-series-empty` shows
      and no doughnut instance is active.
- [ ] `[browser]` Given a non-empty month `#/reports/2026/03`, then
      `#monthly-daily-card` and `#monthly-by-tag-card` are `.app-card.h-100`
      siblings in one `.row.row-cols-lg-2`; `#daily-bar` is a bar chart with
      `days.length` labels/values matching the API `days` expenses;
      `#daily-series-toggle` switches to income/net and rebuilds the chart from
      cached data with no fetch; the By tag card has the compact legend and
      toggle; `#monthly-transactions-card` remains below with pagination.
- [ ] `[browser]` Given an empty month, then `#monthly-daily-card` and
      `#monthly-by-tag-card` (and transcripts card) are absent; only filter,
      totals cards, and `.app-empty-state` render; no charts are created.
- [ ] `[browser]` Existing empty-year, transposed month table, filter card,
      context label, month select, clear filters, pagination, and
      `ui-refresh.ui.test.js` cases remain green with updated selectors
      (`button[data-filter-tag]`, `#tag-legend`, chart legend display false).

`[browser-manual]`

- [ ] Given a real browser, the Monthly spending card head fits the title,
      Expenses/Income/Net segmented toggle, and dark `Last 6 months` pill
      dropdown at desktop and mobile widths without wrapping awkwardly; the
      dropdown menu opens/closes with the app's dropdown styling.
- [ ] Given a real canvas, the By tag doughnut has no built-in chart legend
      duplication; the DOM legend wraps compactly, shows tag chips + values, and
      is clearly clickable; `Others` expansion does not jump the layout.
- [ ] Given the monthly view, Daily spending and By tag are equal-height
      side-by-side cards on desktop and stack on mobile; the 31 daily bars are
      legible with readable tick labels; empty months show only filter/totals/
      empty state.
- [ ] Given the daily chart, negative net bars render below the zero line
      correctly and the chart tooltips show signed/rounded currency values.

## Revision 007.2 — line-chart Daily spending & right-side tag legend

Status: ready for implementation on top of 007.1.

### 1. Daily spending becomes a smooth line/area chart

Supersedes 007.1's bar chart for Daily spending (`#daily-bar`).

- **Why:** the 31-bar daily chart reads as empty/spiky in real data and the
  user wants a Savings-Growth-style smooth line/area chart.
- New `chart.line(canvas, opts)` in `js/components/chart.js` (Chart.js `type:
  'line'`) used only by Daily spending. Options:
  - one dataset: `data: opts.values`, `borderColor: opts.color`,
    `backgroundColor`: translucent fill derived from `opts.color` (alpha ~0.12;
    create a top-to-bottom canvas gradient when `ctx.createLinearGradient`
    exists, otherwise fall back to the translucent colour), `fill: true`,
    `tension: 0.35`, `cubicInterpolationMode: 'monotone'`,
    `borderWidth: 2.5`, `pointRadius: 3`, `pointHoverRadius: 5`,
    `pointBackgroundColor: opts.color`, `pointBorderColor: PALETTE.surface`,
    `pointBorderWidth: 2`, `pointHitRadius: 12`.
  - `plugins.legend.display: false`; dark ink tooltip (`tooltipStyle()`), label
    formatted with `money.formatMinor` (and signed when `opts.signed`), title
    from `opts.tooltipTitle(context)` when supplied, else `context.label`.
  - scales: x grid hidden, border hidden, ticks `PALETTE.tick`, `autoSkip: true`,
    `maxTicksLimit: 8`, `maxRotation: 0`; y grid `PALETTE.grid`, border hidden,
    ticks formatted with `money.formatMinor`/signed, `beginAtZero:
    opts.beginAtZero !== false`.
  - destroy-before-create lifecycle identical to `bar`/`doughnut`; tracked in
    `activeCanvases` so toggling series/month/filters never leaks instances.
- **Canvas/hook:** replace `<canvas id="daily-bar">` with
  `<canvas id="daily-line">` inside `#monthly-daily-card`. Keep
  `#monthly-daily-card`, `#daily-series-toggle [data-daily-series]`, and the
  wrapper `role="img"`/`aria-label`.
- **Data:** labels are day numbers `1..days.length`; values are `expenseMinor` /
  `incomeMinor` / `netMinor` from `data.days` for `state.dailySeries`. Tooltip
  title is `<Month> <day>` (e.g. `March 5`). `beginAtZero` is `true` for
  expense/income and `false` for net (line may cross zero). No new API fields:
  the restored `days` array is the source.
- **Empty/zero series:** if `days` is missing/empty or every value for the
  selected `dailySeries` is `0`, do not create a chart; render
  `<p id="daily-series-empty" class="text-body-secondary">No {{dailySeriesLabel}}
  by day.</p>` in the chart area instead (e.g. an income toggle in a month with
  only expenses). The card, toggle, and aria/title stay in place; switching to a
  series with data renders the line chart.
- `#daily-series-toggle` still re-renders from cached `monthly` data with no
  network request; month/filter/pagination refetches recreate the chart. Empty
  month still hides the daily card entirely.
- Remove the daily bar chart usage; `chart.bar` remains for Monthly spending.

### 2. By tag card: doughnut left, vertical legend right, total under pie

Supersedes 007.1's stacked doughnut-over-wrapped-legend layout and legend
markup/styles.

- **Both** `#by-tag-card` (yearly) and `#monthly-by-tag-card` (monthly) body:
  ```html
  <div class="row g-3 align-items-center">
    <div class="col-12 col-sm-5">
      <div class="report-chart" role="img" aria-label="{{doughnutAriaLabel}}" style="height: 220px">
        <canvas id="tag-doughnut"></canvas>
      </div>
      <!-- or #tag-series-empty when hasTagSeries is false -->
      <div class="app-tag-total" id="tag-total">
        <span class="app-tag-total-label">Total {{tagSeriesLabel}}</span>
        <span class="app-tag-total-value">{{tagTotalDisplay}}</span>
      </div>
    </div>
    <div class="col-12 col-sm-7">
      {{> tag-legend}}
    </div>
  </div>
  ```
  - Side-by-side at `≥576px` (including the half-width desktop cards); stacks
    on small screens. Card head keeps the title `By tag` and
    `#tag-series-toggle` (Expenses/Income/Net).
  - `#tag-total` uses the selected series' **period total** from
    `data.totals` (`expenseMinor`, `incomeMinor`, `netMinor`), formatted with
    `formatMinor` (expense/income) or `formatSignedMinor` (net), so it matches
    the totals card above. Label is `Total Expenses` / `Total Income` /
    `Total Net`. Do **not** use `.display-6` for this value (006 asserts
    exactly three `.display-6` on reports); use
    `.app-tag-total-value` (e.g. 1.35rem, weight 700).
- **Legend markup** (`partials/tag-legend.hbs`): vertical list of full-width,
  borderless list buttons (not pill chips), each with a coloured circular icon
  + stacked name and value:
  ```hbs
  <div class="app-tag-legend" id="tag-legend">
    {{#each legend.tags}}
      <button type="button" class="app-tag-legend-item" data-filter-tag="{{this.tagId}}" aria-label="Filter by {{this.name}}">
        <span class="app-tag-legend-icon" style="background-color: {{this.color}}" aria-hidden="true"></span>
        <span class="app-tag-legend-text">
          <span class="app-tag-legend-name">{{this.name}}</span>
          <span class="app-tag-legend-value">{{this.valueDisplay}}</span>
        </span>
      </button>
    {{/each}}
    {{#if legend.showOthers}}
      <button type="button" class="app-tag-legend-item app-tag-legend-others" data-action="toggle-tags" aria-expanded="false">
        <span class="app-tag-legend-icon app-tag-legend-icon--other" aria-hidden="true"></span>
        <span class="app-tag-legend-text">
          <span class="app-tag-legend-name">Others</span>
          <span class="app-tag-legend-value">{{legend.others.valueDisplay}}</span>
        </span>
      </button>
    {{/if}}
    {{#if legend.showCollapse}}
      <button type="button" class="app-tag-legend-item app-tag-legend-collapse" data-action="toggle-tags" aria-expanded="true">
        <span class="app-tag-legend-text"><span class="app-tag-legend-name">Show fewer</span></span>
      </button>
    {{/if}}
    {{#if legend.untagged.transactionCount}}
      <button type="button" class="app-tag-legend-item" data-filter-untagged="true" aria-label="Filter untagged transactions">
        <span class="app-tag-legend-icon app-tag-legend-icon--untagged" aria-hidden="true"></span>
        <span class="app-tag-legend-text">
          <span class="app-tag-legend-name">Untagged</span>
          <span class="app-tag-legend-value">{{legend.untagged.valueDisplay}}</span>
        </span>
      </button>
    {{/if}}
  </div>
  ```
  - Tag rows keep the existing sort (selected series desc, name asc), top 5,
    expandable `Others` aggregate, and Untagged bucket semantics.
  - `Others`/`Untagged` icons use CSS classes (`.app-tag-legend-icon--other`,
    `.app-tag-legend-icon--untagged`) with muted token colours rather than
    inline hex; tag icons use the tag's `color` (validated `#RRGGBB`).
  - Buttons remain native `<button>`s (keyboard accessible) and keep
    `data-filter-tag`, `data-filter-untagged`, and
    `data-action="toggle-tags"` hooks.
  - The doughnut still passes `showLegend: false` (DOM legend is the only
    legend); tooltips/legend show signed net values with abs arcs.
- **Styles (`app.css`)**: `.app-tag-legend` becomes a vertical flex column
  (`gap: .45rem`); `.app-tag-legend-item` is a full-width transparent/soft
  button with `text-align: left`, `border: none`, padding `.35rem .5rem`,
  border-radius 12px, hover/focus `--buu-surface-hover`; `.app-tag-legend-icon`
  is a 28px circle (`flex: 0 0 auto`); `.app-tag-legend-text` is a vertical
  flex column; `.app-tag-legend-name` uses ink weight 600 (wraps long names),
  `.app-tag-legend-value` uses `--buu-muted` smaller text. Remove the old pill
  border/inline-chip look; `.app-tag-legend-collapse` is a compact text-only
  button. `.app-tag-total` is centered below the doughnut with a small muted
  uppercase label and a larger ink value.
- Both cards should align their left chart column and right legend column; the
  legend must not overflow the card at half-width desktop.

### Acceptance criteria deltas (007.2)

Update `tests/browser/reports.ui.test.js` and `ui-refresh.ui.test.js`; no API
changes are introduced (the `days` array from 007.1 remains).

`[browser]`

- [ ] `[browser]` Given a non-empty month `#/reports/2026/03`, then
      `#monthly-daily-card` contains `canvas#daily-line` (no `#daily-bar`) and
      the Chart instance for it has `type === 'line'`, labels `1..days.length`,
      values equal to the monthly response's day `expenseMinor` values, and
      dataset options `fill === true`, `tension === 0.35`,
      `cubicInterpolationMode === 'monotone'`, `pointRadius === 3`,
      `borderColor === '#f26422'`; the wrapper `aria-label` is
      `Expenses by day for March 2026`.
- [ ] `[browser]` Given the daily line chart, when I click
      `#daily-series-toggle [data-daily-series="income"]`, then a new line
      chart is created from the income values, the previous chart is destroyed,
      no network request is made, and the aria-label becomes
      `Income by day for March 2026`; switching to `net` uses `#16181d` and
      signed values (and no empty message when data exists).
- [ ] `[browser]` Given a month with only expenses and the daily toggle set to
      income, then `#daily-series-empty` reads `No Income by day.`, no line chart
      is active for that toggle, and switching back to expenses recreates the
      line chart.
- [ ] `[browser]` Given 7 tags, then `#by-tag-card` (and
      `#monthly-by-tag-card`) body has a `.row` with the doughnut column
      (`.col-sm-5`) on the left and `#tag-legend` column (`.col-sm-7`) on the
      right; `#tag-total` is below the doughnut in the left column showing
      `Total Expenses` and the formatted period expense total matching the
      totals card; the value uses `.app-tag-total-value` and there are still
      exactly three `.display-6` elements on the page.
- [ ] `[browser]` Given a tag legend item, then it renders
      `.app-tag-legend-icon` + `.app-tag-legend-name` + `.app-tag-legend-value`
      (no `.app-tag` chip pill inside), still has `data-filter-tag`, and keeps
      the compact legend behavior (top 5, `Others` expand/collapse, Untagged,
      filter navigation, series toggle) from 007.1; `Others` and `Untagged`
      icons use the modifier classes.
- [ ] `[browser]` Given the series toggle on By tag, switching series updates
      the doughnut, legend values, and `#tag-total` label/value (e.g.
      `Total Income`) from cached data with no fetch.
- [ ] `[browser]` Given an empty month, then `#monthly-daily-card` and
      `#monthly-by-tag-card` remain absent and no charts are created (unchanged
      from 007.1).
- [ ] `[browser]` All prior report tests (range dropdown, transposed month
      table, filter card/context, compact tag filtering, pagination, empty year)
      remain green after updating selectors from `#daily-bar`/bar assertions to
      `#daily-line`/line assertions and legend markup assertions.

`[browser-manual]`

- [ ] In a real browser, Daily spending renders a smooth orange (or teal/dark
      for income/net) area-line with point markers and a subtle gradient fill,
      dark tooltip, readable x-axis day ticks, and no jagged/blank frame.
- [ ] The By tag doughnut sits left of a vertical legend of icon + name +
      value rows; long tag names wrap without breaking alignment; the total
      label/value is centered under the pie; 5 legend rows fit in the half-width
      card at 1440px and stack cleanly on mobile.
- [ ] `Others`/`Untagged` icons and tag-colour circles are visually distinct;
      no duplicate Chart.js legend appears below the doughnut.

## Revision 007.3 — toggleable tag filter, hide empty Months card, consistent controls

Status: ready for implementation on top of 007.2.

### 1. Tag/Untagged legend filter buttons toggle on second click

Supersedes 007.1/007.2 where clicking a legend tag always replaced the filter.

- Clicking a tag legend button (`button[data-filter-tag="<id>"]`):
  - If the current filter is **exactly** that tag (`filter.tags.length === 1 &&
    filter.tags[0] === id && !filter.untagged`), clear the filter:
    `filter = { tags: [], untagged: false }`.
  - Otherwise set the filter to that single tag:
    `filter = { tags: [id], untagged: false }`.
  - Both cases reset `tagsExpanded = false`, `page.offset = 0`, and navigate
    (quarter month path preserved; the URL query is added/removed accordingly).
- Clicking the Untagged button (`button[data-filter-untagged]`):
  - If the current filter is untagged-only (`filter.untagged &&
    filter.tags.length === 0`), clear the filter
    (`filter = { tags: [], untagged: false }`).
  - Otherwise set `filter = { tags: [], untagged: true }`.
- Active filter indication: the matching legend button gets class `active` and
  `aria-pressed="true"`; all other legend filter buttons get
  `aria-pressed="false"` (no `active`). `tagLegend.buildLegend` view model (or the
  report view) sets these booleans from the current `state.filter` for the
  selected tags/untagged. Existing `data-filter-tag` / `data-filter-untagged`
  hooks stay.
- The existing filter-card Tags dropdown/Untagged checkbox keep their existing
  OR/union semantics; only the legend's single-tag click is a toggle.

### 2. Hide the Months card when the year has no data

Supersedes 007's “empty year still renders the 12-row month table”.

- In `reports-yearly.hbs`, wrap the `Months` card in `{{#unless isEmpty}}` and
  give it `id="months-card"`. When `isEmpty` is true (year has no matching
  transactions, including filtered-to-nothing), render only:
  `#reports-alert`, the filter card, the three totals cards, and
  `.app-empty-state` (with `Import a CSV` CTA). Do **not** render
  `#months-card`, the transposed table, or any chart cards.
- Empty month behavior is unchanged (no months card exists there).
- Non-empty year still renders the Months card below the side-by-side chart
  cards as before.

### 3. Consistent report control styling & dark range pill

Unifies the sizes/styles of report filter and card-header controls.

- Add design token `--buu-control-height: 2.375rem` (38px) in `app.css` `:root`
  (and document it in `docs/style-guide.md`).
- All pill controls in the report filter card and report card headers share the
  same height, pill radius, horizontal padding, font size/weight, and vertical
  alignment:
  - `#report-year` and `#report-month` (`.form-select.app-filter-select`),
  - the Tags dropdown button and `#clear-filters` (`.btn.app-pill`),
  - `.app-count-pill`,
  - `#range-toggle` (`.btn.app-pill.app-pill--dark.dropdown-toggle`),
  - `.app-segmented` toggles (`#series-toggle`, `#tag-series-toggle`,
    `#daily-series-toggle`).
- CSS contract:
  - `.app-filter-select`, `.app-filter-card .app-pill`, `.app-count-pill`,
    `.app-card-head .app-pill`, and `.app-segmented` use
    `height: var(--buu-control-height); box-sizing: border-box;` with
    `display: inline-flex; align-items: center;` where applicable; selects use
    `padding: 0 2.25rem 0 .95rem; line-height: 1.2;`; pill buttons/count use
    `padding: 0 .95rem; font-size: .82rem; font-weight: 600; line-height: 1.2;`.
  - `.app-segmented` keeps padding `.2rem` and its inner `.btn` fills the
    height (`height: 100%; display: inline-flex; align-items: center;
    padding: 0 .9rem; font-size: .8rem; line-height: 1;`).
  - The `#range-toggle` (and class `.app-pill--dark`) uses a dark
    pill: `background-color: var(--buu-ink); border-color: var(--buu-ink);
    color: #fff;` (Bootstrap overrides with `!important` where needed),
    hover/focus background `var(--buu-ink-soft)` with white text, and a white
    caret via `currentColor`. Keep `.app-pill` radius `999px`.
  - Sibling controls are the same size: the series toggle, tag/daily series
    toggles, and range dropdown all equal `--buu-control-height`; no card-header
    control is visually taller/shorter than its siblings.
- Update `reports-yearly.hbs` `#range-toggle` classes to
  `btn app-pill app-pill--dark dropdown-toggle` (remove `btn-outline-secondary`).

### Acceptance criteria deltas (007.3)

Update `tests/browser/reports.ui.test.js` and `ui-refresh.ui.test.js` (and add
CSS/token checks to `tests/uiTokens.test.js` if appropriate).

`[unit]`

- [ ] `[unit]` Given `src/client/css/app.css`, then `:root` defines
      `--buu-control-height: 2.375rem` and `.app-pill--dark` uses
      `--buu-ink` with white text.

`[browser]`

- [ ] `[browser]` Given `#/reports/2026` with a tag legend, when I click
      `button[data-filter-tag="<id>"]`, then the URL gains `?tags=<id>` and the
      button has `active` + `aria-pressed="true"`; clicking the same button
      again removes the query string (`#/reports/2026`), the filter clears, and
      the button no longer has `active`/has `aria-pressed="false"`.
- [ ] `[browser]` Given a different filter tag is selected, clicking another
      legend tag replaces the filter with that tag (query has only the new id);
      clicking the active tag clears both tags and untagged.
- [ ] `[browser]` Given the Untagged legend button, clicking it sets
      `?untagged=1` with `active`/`aria-pressed="true"`; clicking it again
      clears the query and filter (same on monthly view preserving the month
      path).
- [ ] `[browser]` Given an empty year `#/reports/2030`, then `#months-card` and
      any `tr[data-metric]` rows are absent; only filter card, three totals
      cards, and `.app-empty-state` (message + Import CTA) render; no chart
      instances are created. A non-empty year still renders `#months-card` with
      its transposed table.
- [ ] `[browser]` Given `#/reports/2026` with data, then `#range-toggle` has
      classes `app-pill` and `app-pill--dark` (not `btn-outline-secondary`) and
      the same computed/CSS control-height contract as the sibling
      `#series-toggle`; `#report-year`, `#report-month`, Tags button,
      `#clear-filters`, and `.app-count-pill` all share the
      `.app-filter-card` pill control styling (all carry the expected classes
      and the CSS token is defined).
- [ ] `[browser]` All existing report tests (range dropdown, series toggles,
      daily line chart, compact legend/total, transposed month table, filter
      card/context, pagination, tag filtering) remain green after updating
      toggle/empty-year expectations.

`[browser-manual]`

- [ ] In a real browser, the `Last 6 months` pill is dark ink with white text
      and a white caret, matches the height of the
      Expenses/Income/Net segmented toggle beside it, and all report filter-card
      controls (Year/Month selects, Tags, Clear, count pill) have the same
      pill height and visual weight.
- [ ] Active legend filter items (tag or Untagged) are visually distinguishable
      from inactive items beyond colour alone (e.g. highlight/background/pressed
      state).
