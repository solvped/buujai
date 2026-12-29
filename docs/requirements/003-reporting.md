# 003 — Yearly & monthly expense reporting

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md` (owns the `transactions` DDL),
> `002-tagging-rules.md` (owns tag semantics)
> Related: `004-auth.md` (written);
> `006-ui-refresh.md` — supersedes the visual styling, shell placement and
> chart colours below (see its §006.4/§006.5); all APIs, data hooks and report
> math stay
> Revised by: `007-report-overview-refinements.md` — removes the per-day
> breakdown (`days`), transposes the month table, adds the month filter/context
> label, makes the yearly cards side by side, compacts the tag table and makes
> tag rows clickable; `008-list-pagination-and-actions.md` — replaces the
> monthly transaction `Open` link with Edit / Edit tags / Delete row actions.
> See `§Revision 003.1` for the superseded clauses.
> Superseded in part by: `010-zero-knowledge-encryption.md` — reports are
> computed in the browser over decrypted records instead of SQL over server
> tables; `/api/reports*` is removed. Output shapes, filters, figures and
> sorting follow this spec (ties: `occurredOn DESC, createdAt DESC, id DESC`).
> Revised by: `016-report-live-updates.md` — report filter/series changes and
> pagination update in place without remounting/replacing the whole view;
> existing Chart.js instances are updated via `update()` and animate between
> states (destroy-before-create is superseded for a matching canvas/type);
> filter changes use `history.pushState` + the router's same-view `update(hash)`
> delegation while preserving Back/Forward. Report math and data shapes are
> unchanged.

## Summary & motivation

`001` imports transactions and `002` tags them. Neither answers the question the
app exists to answer: *where did my money go this year?*

This spec defines the read-only reporting surface: a **yearly overview** with a
per-month breakdown, a **monthly detail** view with a per-day and per-tag
breakdown, and tag filtering across both. All aggregation is computed
server-side with SQL over integer minor units, so the numbers are exact and the
browser never ships a whole year of transactions just to sum them.

It also settles the one semantic question the additive tagging model forces:
**per-tag totals are independent and may exceed the grand total**, because a
transaction carrying three tags is counted in full under each of them.

## Goals

- Yearly overview: totals plus an always-12-month breakdown, shown transposed
  with months as columns (`007`).
- Monthly detail: totals, per-tag breakdown, and the paginated transaction
  list; the per-day breakdown was removed by `007`.
- Classify by sign: negative = expense, positive = income; show expense, income,
  and net.
- Filter by any number of tags (OR), by "untagged", or by both together.
- Charts: a per-month expense bar chart and a per-tag expense doughnut, rendered
  with a locally vendored Chart.js — no build step, works offline.
- Every chart is backed by an equivalent table, so the numbers are always
  readable and testable.

## Non-goals

- **Budgets, targets, or alerts.** No budget entity exists; not in scope.
- **Year-over-year or month-over-month comparison.** Single period at a time.
- **Custom date ranges.** A year, or a year + month. Arbitrary `from`/`to` is a
  later spec.
- **Editing or deleting transactions from the yearly overview.** Monthly report
  rows gain the same Edit / Edit tags / Delete actions as the transactions list
  in `008-list-pagination-and-actions.md`; bulk edit/delete from reports stays
  out of scope.
- **Recurring-transaction detection, forecasting, or projections.**
- **Export (CSV/PDF) of a report.**
- **Currency conversion.** One app-wide currency, as in `001`.
- **Manual tagging from the report views.** Tags are edited on the transactions
  list (`002`).
- **Auth.** Single implicit user, as in `001`/`002`.

## User stories & flows

- As a user, I want to open the app and immediately see my spending month by
  month for the year, so that I can spot the expensive months.
- As a user, I want to see which categories dominate my spending, so that I can
  adjust.
- As a user, I want to filter the whole report to one or more tags, so that I can
  answer "how much did I spend on groceries this year?".
- As a user, I want to drill into a month and see the individual transactions, so
  that I can verify a number I don't believe.
- As a user, I want to see what I spent that I have not tagged yet, so that I can
  go and fix it.

### Flow — yearly overview

1. After a successful import, `001`'s result step links to
   `#/reports/<year-of-newest-imported-transaction>`.
2. The view calls `api.reports.yearly({ year, tags, untagged })` and renders:
   totals cards (expense / income / net), the per-month bar chart, the 12-row
   month table, and the per-tag breakdown.
3. Changing the year, the tag filter, or the untagged toggle re-fetches and
   re-renders. Filters are reflected in the URL query string
   (`#/reports/2026?tags=3,5&untagged=1`) so the view is shareable and survives
   reload.
4. Clicking a month row navigates to `#/reports/2026/03`, preserving the filter.

### Flow — monthly detail

1. `#/reports/2026/03` calls `api.reports.monthly({ year, month, tags, untagged })`.
2. Renders totals cards, the per-tag doughnut, and the paginated transaction
   list with tag chips and row actions (`007` removes the per-day table and
   breadcrumb; `008` adds Edit / Edit tags / Delete row actions).
3. The filter card's Month select (or `Clear filters`) returns to
   `#/reports/2026` with the filter intact (`007`).

### Flow — tag filter

1. The filter bar lists all tags (from `api.tags.list()`), each with a checkbox,
   plus an "Untagged" pseudo-entry and a "Clear" action.
2. Selecting any number of tags fetches with OR semantics: transactions carrying
   *any* selected tag. Selecting "Untagged" adds transactions carrying no tags at
   all. Selecting nothing means "all transactions".
3. The filter bar shows the number of transactions in the current result.

## Domain model

No new tables and no new columns. Reporting reads `transactions`,
`transaction_tags`, and `tags` exactly as `001` defines them.

**One index addition**, owned by `001`'s §Domain model (it is an index, not a
column, so it does not change the shape of any table):

```sql
CREATE INDEX IF NOT EXISTS idx_tx_tags_tag ON transaction_tags(tag_id, transaction_id);
```

This is needed for tag-filtered and per-tag aggregation, which query
`transaction_tags` by `tag_id` first. The existing PK
`(transaction_id, tag_id)` only serves the transaction-first direction.

### Derived values

Every figure is an exact integer in minor units. Given a set of transactions:

| Figure | Definition |
| ------ | ---------- |
| `expenseMinor` | `Σ (−amount_minor)` over rows where `amount_minor < 0` — a **positive magnitude** |
| `incomeMinor` | `Σ amount_minor` over rows where `amount_minor > 0` |
| `netMinor` | `incomeMinor − expenseMinor`, i.e. `Σ amount_minor` over all rows |
| `transactionCount` | number of rows, **including** zero-amount rows |

A zero-amount transaction contributes to `transactionCount` and to neither
`expenseMinor` nor `incomeMinor`; it contributes `0` to `netMinor`.

Month keys are `substr(occurred_on, 1, 7)` (`YYYY-MM`). A year is the half-open
date range `[YYYY-01-01, (YYYY+1)-01-01)`, compared as ISO strings.

### Additive tag semantics (explicit)

- A transaction carrying *n* tags is counted **in full** under each of those *n*
  tags in every per-tag breakdown.
- Consequently `Σ(tag totals) ≥ totals` whenever any transaction carries more
  than one tag, and the UI must not present per-tag rows as if they summed to the
  grand total.
- The `untagged` bucket is disjoint from every tag bucket: it contains only
  transactions with no rows in `transaction_tags`.
- When a **tag filter** is applied, the filtered `totals` count each matching
  transaction **once** (it is one transaction), even if it matches several
  selected tags. The per-tag breakdown still counts it once per tag it carries.
- This is intentional and matches `002`'s purely-additive assignment. It is
  recorded here so nobody "fixes" it later.

## API contract

Base path `/api`. Success `{ "data": ... }`; error
`{ "error": { "code": "...", "message": "..." } }`. `api.*` names map 1:1.

### Shared query parameters

Used by `yearly` and `monthly`:

| Param | Type | Default | Notes |
| ----- | ---- | ------- | ----- |
| `year` | integer | required | `1900`–`2200` |
| `month` | integer | — | `1`–`12`; `monthly` only |
| `tags` | string | — | comma-separated tag ids, e.g. `3,5`; OR semantics |
| `untagged` | boolean | `false` | `1`/`true` includes transactions with no tags |

Filter resolution, applied to the transaction set before aggregation:

```text
if tags is empty and untagged is false  -> no filter (all transactions)
else -> transaction matches when
          (EXISTS tag in tags) OR (untagged AND NOT EXISTS any tag)
```

Validation: `tags` entries must be positive integers
(`422 INVALID_TAG_FILTER`); every id must exist (`422 UNKNOWN_TAG`, message lists
the unknown ids); `year` out of range (`422 INVALID_YEAR`); `month` out of range
(`422 INVALID_MONTH`).

### `GET /api/reports/years`

Drives the year selector, so it can offer years that actually have data.

- **Frontend call:** `api.reports.years()`
- **Response `200`:**
  ```json
  { "data": { "years": [2024, 2025, 2026], "default": 2026, "current": 2026 } }
  ```
  `years` descending, distinct years present in `transactions`. `default` is the
  current calendar year when it has data, otherwise the most recent year with
  data, otherwise the current year. `current` is the current calendar year.
- **Errors:** none beyond `500`.

### `GET /api/reports/yearly`

- **Frontend call:** `api.reports.yearly({ year, tags, untagged })`
- **Response `200`:**
  ```json
  {
    "data": {
      "year": 2026,
      "currency": "EUR",
      "filter": { "tags": [3, 5], "untagged": false },
      "months": [
        { "month": 1, "monthKey": "2026-01", "expenseMinor": 142310, "incomeMinor": 250000, "netMinor": 107690, "transactionCount": 41 },
        { "month": 2, "monthKey": "2026-02", "expenseMinor": 0, "incomeMinor": 0, "netMinor": 0, "transactionCount": 0 }
      ],
      "totals": { "expenseMinor": 1423100, "incomeMinor": 2500000, "netMinor": 1076900, "transactionCount": 412 },
      "tagTotals": [
        { "tagId": 3, "name": "groceries", "color": "#198754", "expenseMinor": 421000, "incomeMinor": 1200, "netMinor": -419800, "transactionCount": 88 }
      ],
      "untagged": { "expenseMinor": 210000, "incomeMinor": 0, "netMinor": -210000, "transactionCount": 86 },
      "maxMonthExpenseMinor": 186400
    }
  }
  ```
  - `months` **always has exactly 12 entries**, in calendar order, with zeros for
    months that have no matching transactions.
  - `tagTotals` covers only tags actually present in the filtered set, ordered by
    `expenseMinor` descending, then `name` ascending (case-insensitive).
  - `untagged` is always present (zeros when the filter excludes untagged rows).
  - `maxMonthExpenseMinor` is the largest `months[].expenseMinor`, for chart
    scaling; `0` when the year is empty.
- **Errors:** `422 INVALID_YEAR`; `422 INVALID_TAG_FILTER`; `422 UNKNOWN_TAG`.

### `GET /api/reports/monthly`

- **Frontend call:** `api.reports.monthly({ year, month, tags, untagged, limit, offset })`
- **Query:** `limit` default `50`, max `200`; `offset` default `0`.
- **Response `200`:**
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
  - `days` is **removed** by `007`; the key is absent from the response.
  - `byTag` follows the same ordering rules as `tagTotals`.
  - `transactions` is ordered by `occurred_on` descending, then `id` descending,
    and is paginated; `transactionsTruncated` is `true` when
    `offset + transactions.length < transactionsTotal`.
  - `totals` covers the **whole** month, not just the returned page.
- **Errors:** `422 INVALID_YEAR`; `422 INVALID_MONTH`;
  `422 INVALID_TAG_FILTER`; `422 UNKNOWN_TAG`; `422 INVALID_PAGINATION`.

## Reporting

The exact figures, restated as the contract the implementation must satisfy.

### Yearly overview

Shown for the selected year:

1. **Totals cards** — `expenseMinor`, `incomeMinor`, `netMinor`, and
   `transactionCount`. Expenses are displayed as a positive magnitude with a
   currency symbol (`−` is implied by the label, not the sign); `netMinor` is
   displayed signed.
2. **Per-month bar chart** — 12 bars, one per month, height proportional to
   `expenseMinor / maxMonthExpenseMinor`. Empty months render as zero-height
   bars, not gaps. A toggle switches the series to income or net.
3. **Month table** — 12 rows: month name, expense, income, net, transaction
   count. Every row is a link to the monthly view. Months with zero transactions
   are shown dimmed but still present and still linkable.
4. **Per-tag breakdown** — a doughnut chart of `expenseMinor` by tag plus an
   untagged slice, and a table with tag (chip + name), expense, income, net,
   transaction count, and a link that sets the filter to that single tag.
5. **Empty state** — when `totals.transactionCount === 0`, the cards show zero
   and the charts are replaced by a "No transactions for 2026" message with a
   link to `#/import`. The 12-row month table is still rendered.

### Monthly detail

Shown for the selected year + month:

1. **Totals cards** — as above, for the month.
2. **Per-tag doughnut** — `expenseMinor` by tag plus untagged, for the month.
3. **Transaction list** — paginated table: date, title, amount (signed,
   colour-coded: expenses in the default text colour, income in green), tag
   chips, and the shared Edit / Edit tags / Delete row actions (`008`; the old
   `Open` link is removed). Uses `limit`/`offset` from the API.
4. **Empty state** — "No transactions in March 2026" with a primary
   `Import a CSV` action; when empty the by-tag card and transactions table are
   hidden (`007`). The per-day table was removed by `007`.

### Aggregation

Server-side, one query per figure, all inside a single read transaction so the
numbers are mutually consistent:

```sql
-- per-month totals for the year
SELECT substr(occurred_on, 1, 7) AS month_key,
       COUNT(*)                                                       AS transaction_count,
       COALESCE(SUM(CASE WHEN amount_minor < 0 THEN -amount_minor END), 0) AS expense_minor,
       COALESCE(SUM(CASE WHEN amount_minor > 0 THEN  amount_minor END), 0) AS income_minor,
       COALESCE(SUM(amount_minor), 0)                                 AS net_minor
FROM transactions
WHERE occurred_on >= :from AND occurred_on < :to
  AND (:no_filter OR EXISTS (SELECT 1 FROM transaction_tags tt
                             WHERE tt.transaction_id = transactions.id
                               AND tt.tag_id IN (:tag_ids))
       OR (:untagged AND NOT EXISTS (SELECT 1 FROM transaction_tags tt
                                     WHERE tt.transaction_id = transactions.id)))
GROUP BY month_key;
```

```sql
-- per-tag totals over the same filtered set
SELECT t.id, t.name, t.color,
       COUNT(DISTINCT tx.id)                                            AS transaction_count,
       COALESCE(SUM(CASE WHEN tx.amount_minor < 0 THEN -tx.amount_minor END), 0) AS expense_minor,
       COALESCE(SUM(CASE WHEN tx.amount_minor > 0 THEN  tx.amount_minor END), 0) AS income_minor,
       COALESCE(SUM(tx.amount_minor), 0)                                AS net_minor
FROM transaction_tags tt
JOIN tags t          ON t.id = tt.tag_id
JOIN transactions tx ON tx.id = tt.transaction_id
WHERE tx.occurred_on >= :from AND tx.occurred_on < :to
  AND <same filter, expressed against tx>
GROUP BY t.id
ORDER BY expense_minor DESC, t.name COLLATE NOCASE ASC;
```

The `untagged` bucket uses the same shape with `NOT EXISTS`, so it is disjoint
from the tag rows by construction.

Missing months and missing days are **filled in application code** (not with
`generate_series`), so `months` is always 12 long and `days` always matches the
month's length.

## UI spec

### Routes & templates

| Route | Template | Contents |
| ----- | -------- | -------- |
| `#/` | `templates/reports-yearly.hbs` | Redirects to `#/reports/<default>` using `api.reports.years()` |
| `#/reports/:year` | `templates/reports-yearly.hbs` | Yearly overview; query string carries `tags` and `untagged` |
| `#/reports/:year/:month` | `templates/reports-monthly.hbs` | Monthly detail; same query string |
| shared | `templates/partials/report-filters.hbs` | Year select, tag multi-select, untagged toggle, clear |
| shared | `templates/partials/totals-cards.hbs` | Expense / income / net / count cards |
| shared | `templates/partials/month-table.hbs` | The 12-row month table |
| shared | `templates/partials/tag-breakdown-table.hbs` | Per-tag table, reused for the month view; compact + click-to-filter per `007` |
| shared | `templates/partials/day-table.hbs` | **Removed by `007`** (per-day breakdown deleted) |
| shared | `templates/partials/transactions-table.hbs` | Paginated transaction list with tag chips and row actions per `008` |
| shared | `templates/partials/empty-state.hbs` | "No transactions for …" + action link |

Templates load via the `hbs!` convention established in `001`
(`hbs!templates/reports-yearly`, real `.hbs` files, no build step).

### RequireJS modules

| Module | Responsibility |
| ------ | -------------- |
| `js/views/reports.js` | Yearly + monthly controllers, filter state, URL query sync, fetch + render |
| `js/components/chart.js` | Thin Chart.js wrapper: `bar(canvas, {labels, values, currency})`, `doughnut(canvas, {labels, values, colors})`, `destroy(canvas)`, plus the top-N + "Other" bucketing |
| `js/components/tag-filter.js` | Multi-select tag filter with untagged pseudo-entry; emits change events |
| `js/util/money.js` | `formatMinor(minor, currency)`, `formatSignedMinor(minor, currency)`, `formatMonthLabel(month)`. Extends `js/util/format.js` from `001` rather than duplicating it |
| `js/util/query.js` | Parse/serialise `tags` + `untagged` in the hash query string |

Client state is local to `views/reports.js`:

```js
{
  year: 2026, month: null,        // month null => yearly view
  filter: { tags: [3, 5], untagged: false },
  yearly: null, monthly: null,    // last responses
  series: 'expense',              // expense | income | net  (bar chart toggle)
  page: { limit: 50, offset: 0 },
  busy: false, error: null
}
```

### Charts

- Chart.js **4.x UMD build** vendored at `src/client/vendor/chart.umd.js`.
  *Justification (required by `AGENTS.md`):* the brief requires charts, the user
  chose Chart.js over hand-rolled SVG, and vendoring a single UMD file keeps the
  app offline-capable with no build step and no npm dependency.
- Loaded through RequireJS: `paths: { chart: '/vendor/chart.umd' }`. The path is
  **absolute** (`/vendor/…`) because `baseUrl` is `/js` (set in `001`), so a
  relative `vendor/chart.umd` would resolve to `/js/vendor/chart.umd`. This
  matches how `handlebars`, `bootstrap`, and `text` are already referenced. The
  UMD build exposes an AMD branch, so `define(['chart'], function (Chart) {...})`
  works; if the vendored build lacks it, add
  `shim: { chart: { exports: 'Chart' } }`.
- `js/components/chart.js` is the only module that imports Chart.js. Views never
  touch `Chart` directly.
- **Bar chart** (yearly): 12 categories, expense by default. Y axis formatted
  with `formatMinor`. `maintainAspectRatio: false` inside a fixed-height
  Bootstrap container. Colours (updated by `006-ui-refresh.md` §006.5): the
  expense series uses `#f26422`, income `#1f9d7a`, net `#16181d`, sourced from
  `chart.PALETTE`. Bars are rounded (`borderRadius: 8`), with subtle grid/tick
  colours from the palette.
- **Doughnut** (yearly + monthly): `expenseMinor` by tag plus untagged. Tag
  colours come from `tags.color`; the untagged slice uses `#9aa1ac`. When more
  than 8 slices exist, the 8 largest are kept and the rest aggregate into a
  single "Other" slice (colour `#d1d5db`); the accompanying table still lists
  every tag. `006-ui-refresh.md` §006.5 adds `cutout: '70%'`, white slice
  borders, and a point-style bottom legend.
- **Lifecycle:** every re-render calls `chart.destroy(canvas)` before creating a
  new chart, so switching year/month/filter does not leak canvas contexts.
- **Accessibility:** each canvas is wrapped in a container with
  `role="img"` and an `aria-label` summarising the series (e.g. "Expenses by
  month for 2026"), and every chart is accompanied by the equivalent table. The
  chart is never the only way to read a figure.

### Bootstrap 5 components

`card` + `card-body` for the totals cards (`display-6` figures, `text-success`
for income; expenses use the default ink colour after `006`, not `text-danger`),
`row row-cols-1 row-cols-md-3 g-3` for the card grid,
`table table-sm table-hover align-middle` for all tables, `badge rounded-pill`
tag chips, `dropdown` + `form-check` checkboxes for the tag filter, `btn-group`
for the expense/income/net toggle, `breadcrumb` on the monthly view,
`pagination` for the transaction list, `spinner-border` while loading,
`alert alert-danger` for errors, `text-body-tertiary` for dimmed zero rows,
`progress` for the top-of-page loading bar. `006-ui-refresh.md` §006.4 defines
the modern shell, card/toolbar wrappers and visual treatments; markup hooks
above stay.

### Events

| Event | Handler |
| ----- | ------- |
| `change` on year select | update state, rewrite hash query, fetch yearly/monthly |
| `change` on a tag checkbox | update `filter.tags`, refetch |
| `change` on the untagged toggle | update `filter.untagged`, refetch |
| `click` "Clear filters" | reset `filter`, refetch |
| `click` a month row | navigate to `#/reports/:year/:month` keeping the filter |
| `click` the bar-chart series toggle | re-render the chart from the cached `yearly` response, no refetch |
| `click` a tag row's "filter to this tag" | set `filter.tags = [id]`, refetch |
| `click` pagination | update `page.offset`, refetch monthly |
| `hashchange` | parse the query string and refetch when the year, month, or filter changed |

Filter state lives in the URL query string, so back/forward navigation and
reloads restore the exact view.

## Edge cases

- **Year with no transactions** — all totals `0`, `months` still 12 entries,
  `maxMonthExpenseMinor: 0`, charts replaced by the empty state.
- **Month with no transactions** — `days` still has the full month length, the
  transaction list is empty, and the empty state is shown.
- **Leap year** — `2028-02` produces 29 day entries; `2026-02` produces 28.
- **Zero-amount transactions** — counted in `transactionCount`, contribute
  nothing to expense/income/net.
- **Refunds** — positive amounts land in `incomeMinor`, so a refunded purchase
  shows as expense in one month and income in another. Intended; the per-tag
  table shows both columns so the pairing is visible.
- **Transactions outside the year** — excluded by the half-open date range;
  `2026-12-31` is included, `2027-01-01` is not.
- **Filter matches nothing** — totals `0`, empty state, no chart crash.
- **Filter references a deleted tag** — `422 UNKNOWN_TAG`; the UI clears the
  filter, shows an alert, and refetches unfiltered.
- **Filter combines tags and untagged** — union; a transaction with a *different*
  tag is excluded, since it is neither selected nor untagged.
- **A transaction carrying several selected tags** — counted once in `totals`,
  once per tag in the per-tag breakdown.
- **More than 8 tags in a month** — doughnut shows top 8 + "Other"; the table
  lists all.
- **Very large month** — the transaction list is paginated (`limit` 50), while
  `totals` always covers the whole month.
- **Very many tags overall** — the filter dropdown scrolls; no artificial cap.
- **Year bounds** — `1899`/`2201` rejected with `422 INVALID_YEAR`.
- **Month bounds** — `0`/`13` rejected with `422 INVALID_MONTH`.
- **Negative or zero `limit`** — `422 INVALID_PAGINATION`.
- **Tag ids that are not integers** (`tags=abc`) — `422 INVALID_TAG_FILTER`.
- **Duplicate tag ids** (`tags=3,3`) — deduplicated silently, not an error.
- **Chart re-render on filter change** — previous instances destroyed; no canvas
  leak, no "Canvas is already in use" error.
- **Currency** — always `BUUJAI_CURRENCY` (default `EUR`); the report never
  converts or mixes currencies.
- **Timezone** — `occurred_on` is a calendar date with no time component; months
  and days are therefore timezone-independent.

## Acceptance criteria

### Aggregation ([unit] — `tests/reports.test.js`)

- [ ] `[unit]` Given transactions `-1000`, `-2000`, `+5000`, when aggregating, then
      `expenseMinor === 3000`, `incomeMinor === 5000`, `netMinor === 2000`.
- [ ] `[unit]` Given a zero-amount transaction, then it adds `1` to `transactionCount` and
      nothing to expense/income.
- [ ] `[unit]` Given transactions in January and March only, then `months` has 12 entries
      and February is all zeros.
- [ ] `[unit]` Given no transactions in the year, then `maxMonthExpenseMinor === 0` and
      every month is zero.
- [ ] `[unit]` Given a transaction on `2026-12-31` and one on `2027-01-01`, when
      reporting on 2026, then only the first is included.
- [ ] `[unit]` Given February 2028, then `days` has 29 entries; given February 2026, 28.
- [ ] `[unit]` Given a transaction with tags A and B, then it appears in both A's and B's
      per-tag row, and `Σ(tag expense) > totals.expenseMinor`.
- [ ] `[unit]` Given an untagged transaction, then it appears in the `untagged` bucket and
      in no tag row.
- [ ] `[unit]` Given `tags=3` and a transaction carrying tags 3 and 5, then it is counted
      once in `totals` and once in tag 3's row and once in tag 5's row.
- [ ] `[unit]` Given `untagged=true` with `tags=3`, then a transaction carrying only tag 7
      is excluded.
- [ ] `[unit]` Given `tags=3,3`, then the filter is deduplicated and no error is raised.
- [ ] `[unit]` Given `tagTotals`, then entries are ordered by expense descending, then
      name ascending case-insensitively.

### API ([api] — `tests/reports.route.test.js`)

- [ ] `[api]` Given a year with data, when `GET /api/reports/yearly?year=2026`, then
      `200`, `months.length === 12`, and `totals` matches a direct SQL sum.
- [ ] `[api]` Given `GET /api/reports/yearly?year=1899`, then `422 INVALID_YEAR`.
- [ ] `[api]` Given `GET /api/reports/yearly?year=2026&tags=abc`, then
      `422 INVALID_TAG_FILTER`.
- [ ] `[api]` Given `GET /api/reports/yearly?year=2026&tags=999`, then `422 UNKNOWN_TAG`
      naming 999.
- [ ] `[api]` Given `GET /api/reports/monthly?year=2026&month=13`, then
      `422 INVALID_MONTH`.
- [ ] `[api]` Given `GET /api/reports/monthly?year=2026&month=3&limit=10`, then at most
      10 transactions are returned, `transactionsTotal` is the full month count,
      and `totals` still covers the whole month.
- [ ] `[api]` Given `limit=0`, then `422 INVALID_PAGINATION`.
- [ ] `[api]` Given `GET /api/reports/monthly?year=2026&month=3`, then `days.length`
      equals the number of days in March 2026 and `byTag` + `untagged` are
      present.
- [ ] `[api]` Given no transactions at all, when `GET /api/reports/years`, then `years`
      is `[]` and `default` is the current year.
- [ ] `[api]` Given transactions in 2024 and 2026, when `GET /api/reports/years`, then
      `years === [2026, 2024]`.
- [ ] `[api]` Given a tag filter, then `totals.transactionCount` equals the number of
      distinct matching transactions.

### UI ([browser] — automated in `tests/browser/reports.ui.test.js`)

- [ ] `[browser]` Given I open `#/`, then I am redirected to `#/reports/<year>` and see the
      totals cards, a 12-bar chart, a 12-row month table, and a tag breakdown.
- [ ] `[browser]` Given I click a month row, then I navigate to `#/reports/2026/03` and the
      filter I had selected is preserved.
- [ ] `[browser]` Given I select two tags in the filter, then the URL becomes
      `#/reports/2026?tags=3,5`, and reloading the page restores the same view.
- [ ] `[browser]` Given I toggle the bar chart to income, then the chart re-renders without
      a network request.
- [ ] `[browser]` Given I switch from 2026 to 2025, then the previous charts are destroyed
      and no console error about canvas reuse appears.
- [ ] `[browser]` Given a year with no transactions, then I see the empty state and the
      charts do not throw.
- [ ] `[browser]` Given a month with 60 transactions, then the list paginates and the totals
      card still reflects all 60.
- [ ] `[browser]` Given any chart, then an equivalent table with the same figures is present
      on the page.
- [ ] `[browser]` Given any report action, when I watch the network tab, then every API
      request goes to `/api/...` and originates from the `api` module.

## Task breakdown

1. **Backend — index.** Add `idx_tx_tags_tag` to `001`'s `src/server/db/schema.js`
   (`CREATE INDEX IF NOT EXISTS`).
2. **Backend — aggregation service.** `src/server/services/reports.js`:
   `resolveFilter()`, `yearlyTotals(db, { year, filter })`,
   `monthlyTotals(db, { year, month, filter })`, `tagTotals(...)`,
   `untaggedTotals(...)`, `dayTotals(...)`, `availableYears(db)`, plus the
   month/day zero-filling helpers. Pure where possible; all queries inside one
   read transaction per request.
3. **Backend — routes.** `src/server/routes/reports.js` implementing `years`,
   `yearly`, `monthly` with boundary validation and `{ data }` / `{ error }`
   envelopes; register in `src/server/index.js`.
4. **Backend — tests.** `tests/reports.test.js` (aggregation math, filters,
   zero-filling, leap years, additive semantics) and
   `tests/reports.route.test.js` (validation, pagination, filter errors).
5. **Frontend — vendor Chart.js.** `src/client/vendor/chart.umd.js` (v4.x UMD)
   and the `chart` path entry in the RequireJS config; add a `shim` only if the
   AMD branch is absent.
6. **Frontend — api module.** Add `api.reports.{years, yearly, monthly}` to
   `src/client/js/api.js`.
7. **Frontend — chart wrapper.** `js/components/chart.js` with `bar`,
   `doughnut`, `destroy`, and top-N + "Other" bucketing; the only module that
   imports Chart.js.
8. **Frontend — utilities.** `js/util/money.js` (extending `001`'s
   `util/format.js`) and `js/util/query.js`.
9. **Frontend — tag filter.** `js/components/tag-filter.js` +
   `partials/report-filters.hbs`.
10. **Frontend — yearly view.** `js/views/reports.js` (yearly path) +
    `reports-yearly.hbs`, `partials/totals-cards.hbs`, `partials/month-table.hbs`,
    `partials/tag-breakdown-table.hbs`, `partials/empty-state.hbs`.
11. **Frontend — monthly view.** Monthly path of `js/views/reports.js` +
    `reports-monthly.hbs`, `partials/day-table.hbs`,
    `partials/transactions-table.hbs`.
12. **Frontend — routing & nav.** Register `#/`, `#/reports/:year`, and
    `#/reports/:year/:month` in `js/router.js`; add a nav entry and point
    `001`'s import-result link at the report.
13. **Docs.** Add Chart.js to the vendored-libraries list in `AGENTS.md` with its
    one-line justification (architect action, not the developer's).

## Open questions

- **Year-over-year comparison.** "March 2026 vs March 2025" is the most obvious
  next report. Deliberately excluded here to keep the surface small; confirm it
  should be a separate spec.
- **Custom date ranges.** A `from`/`to` filter would generalise `year`/`month`,
  but changes the response shape (`months`/`days` become arbitrary buckets).
  Worth doing, or is year/month enough?
- **Drill-through target.** Clicking a tag or a month currently sets the report
  filter. Should it instead link to the transactions list (`#/transactions?…`),
  which does not exist yet as a full spec?
- **Untagged prominence.** "You have 86 untagged transactions worth 2 100 €" is
  arguably the most actionable number in the app. Should the yearly view surface
  it as a call to action rather than only a chart slice?
- **Income in the doughnut.** The per-tag doughnut shows expenses only. Some
  users will want income grouped by tag too (salary, refunds). Add a series
  toggle, or keep income out of the doughnut?
- **`maxMonthExpenseMinor` when the series is toggled.** The field is
  expense-specific. If the income/net toggle should scale independently, the API
  should return a max per series. Currently the client rescales locally.
- **Rounding.** All figures are exact integers, so nothing rounds. If a future
  percentage-of-total column is added, confirm it should be computed from minor
  units and rounded half-up at display time only.

## Revision 003.1 — superseded by 007 and 008

Status: ready for implementation on top of the implemented 003.

`007-report-overview-refinements.md` supersedes the following 003 clauses:

1. **Per-day breakdown removed.** `days` is removed from the monthly response
   and service; `partials/day-table.hbs` and `daysInMonth` are deleted. The
   unit/API/UI criteria about `days`/leap-year day counts are replaced by
   `007`'s criteria asserting the key is absent and no Days card renders.
2. **Transposed month table.** The yearly month table renders months as columns
   and `Expenses` / `Income` / `Net` as rows; month columns select
   the month (old `tr[data-month]` row-link hook removed). The `Count` row and
   the phone `Count` column are removed by `038-mobile-layout-refinements.md`.
3. **Month filter, context label, clear behaviour.** The filter card always has
   `#report-month` and `#report-context` (`Overview · YYYY` / `Month YYYY`); the
   monthly breadcrumb is removed; Clear filters resets tags/untagged/month while
   keeping the selected year.
4. **Yearly layout & compact By tag card.** Monthly spending and By tag are
   side by side; the bar chart shows trailing N months adapted to card width;
   the tag table shows top 5 + `Others` (expandable) + Untagged and filtering
   is by clicking the row; the duplicate count line above the chart is removed.
5. **Empty month.** Filter card + three totals cards + `.app-empty-state` with
   a primary Import CTA; by-tag card and transactions table are hidden.

`008-list-pagination-and-actions.md` supersedes:

1. **Monthly transaction list is mutable.** The `Open` link is replaced by the
   shared Edit / Edit tags / Delete row actions (same hooks/classes/modals as
   the transactions page); the monthly view refetches after mutations.
2. **Pagination footer** is shared with the Transactions, Tags, and Rules pages
   through `partials/pagination.hbs` (see `008`).
