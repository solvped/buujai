# 034 — Empty report series states

> Status: implemented
> Owner: javascript-architect
> Branch: `investigate/no-income-reports` (reproduced with `bun run shot`, 031)
> Depends on: `003-reporting.md` (report data/aggregation unchanged),
> `007-report-overview-refinements.md` (report card layout, series toggles,
> by-tag card), `016-report-live-updates.md` (in-place report updates, chart
> lifecycle, persistent filter card/dropdowns), `018-ux-refinements.md` (by-tag
> card rows/legend rules), `031-app-screenshots.md` (reproduction tooling; the
> README images are unaffected and need no regeneration).
>
> **No server/API change, no schema/storage change, no report math change.**
> Pure client view-model, Handlebars template, CSS and tests.

## Summary & motivation

When a report's selected series has no transactions, the report cards render
oddly. Reproduced with `bun run shot -- --script=<expenses-only seed> --seed=empty`
on the reports view (screens in `tmp/shots/income-issue/`):

1. **Yearly → Monthly spending → Income (no income):** the bar chart is still
   created with an all-zero series; Chart.js draws a meaningless y-axis
   (`$0.01`, then `$0.00` repeated) over an empty 6-month grid, with no
   explanation. The monthly Daily spending card already shows a text message
   (`No Income by day.`) — the two cards are inconsistent.
2. **By tag → Income (no income):** the doughnut is removed but the card keeps
   the sibling card's tall height; `No Income by tag.` sits at the top-left of
   a mostly blank card while `TOTAL INCOME $0.00` floats near the bottom.
3. **Monthly report → Income:** both cards are tall blank rectangles with
   corner text and a bottom-pinned `$0.00`.

Fix: whenever the **selected series** of a report card has no matching
transactions for the card's period, the card shows a single centered
period-aware message in place of the chart/legend/total and keeps the normal
card height (aligned with its sibling card). No all-zero chart is rendered.

## Goals

- Never render a chart for an all-zero selected series on the yearly or
  monthly reports (Monthly spending, Daily spending, By tag on both views).
- One shared empty-state layout: centered message filling the card's content
  area, no canvas, no legend, no `TOTAL … $0.00` block; card keeps its normal
  height (`h-100` row) so sibling cards stay aligned.
- Period-aware, series-aware copy (`No income in 2026.`,
  `No income in March 2026.`, `No expenses in …`, `No net activity in …`),
  replacing `No Income by day.` / `No Income by tag.`.
- Works for initial template render and for every in-place update (series
  toggle, range toggle, filters, year/month change, monthly pagination) with
  the same persistent filter card/dropdown/scroll behaviour (`016`).
- Keep the existing whole-report empty state for a year/month with no
  transactions at all (`.app-empty-state` + `No transactions …`) unchanged.

## Non-goals

- No change to report API endpoints, response shapes, aggregation, currency
  formatting or the totals stat cards (an Income `$0.00` stat card is correct).
- No change to chart colours, animations, tooltips, chart.js setup for series
  that do have data, or to the by-tag legend/filter rules for non-empty series.
- No new chart types, no new icons/illustrations/CTAs in the empty state (text
  only; the filter card and series toggles remain clickable above it).
- No change to README screenshots (`docs/screenshots/*` unchanged — demo data
  has income) or to the screenshot CLI.

## Domain logic (client view model)

Series word used in messages:

| Series | Word |
| ------ | ---- |
| `expense` | `expenses` |
| `income` | `income` |
| `net` | `net activity` |

Message format: `No <word> in <period>.` — `No` capitalized, everything else
lowercase, exactly one sentence with a trailing period.

| Card | Empty condition | Period in message |
| ---- | --------------- | ----------------- |
| Yearly `#monthly-spending-card` (`#series-toggle`; series `expense\|income\|net`; range window = trailing `state.range` (3/6) months, as plotted today) | all plotted window values are `0` (or the window has no months) **and** the whole year has no non-zero value for the series | `<year>` → e.g. `No income in 2026.` |
| Yearly `#monthly-spending-card` (window is all zero but the year has non-zero values outside the window) | all plotted window values are `0` while the year has data | `the last <range> months of <year>` → e.g. `No income in the last 6 months of 2026.` |
| Monthly `#monthly-daily-card` (`#daily-series-toggle`; series `expense\|income\|net`) | every day value for the series is `0` (or `days` is empty) | `<Month> <year>` (existing `money.formatMonthLabel(data.month) + ' ' + data.year`) → e.g. `No income in March 2026.` |
| `#by-tag-card` (yearly, `#tag-series-toggle`; series `expense\|income`) | selected tag series has no slices / total `0` (same condition as today's `hasTagSeries`/doughnut empty check) | `<year>` → e.g. `No expenses in 2026.` |
| `#monthly-by-tag-card` (monthly, `#tag-series-toggle`) | selected tag series has no slices / total `0` | `<Month> <year>` → e.g. `No income in March 2026.` |

Notes:

- Empty-series detection is on the **selected series** only, not the report's
  totals: a report with transactions (totals cards + Months/Transactions cards
  still shown) can have one card in the empty state.
- A tag filter that removes every transaction of the selected tag series (while
  other transactions remain) also yields the empty state for that card.
- `net` is only offered on Monthly spending / Daily spending; by-tag cards
  have `expense|income` only.
- Zero is exact integer minor units (`=== 0`); no floating point.

## UI spec

### DOM contract (stable hooks for tests)

Existing card/header/toggle ids stay: `#monthly-spending-card`,
`#monthly-daily-card`, `#by-tag-card`, `#monthly-by-tag-card`,
`#series-toggle`, `#daily-series-toggle`, `#tag-series-toggle`,
`#range-toggle`, `#range-menu`, `#report-context`, `#reports-content`.

**Chart cards** (`#monthly-spending-card`, `#monthly-daily-card`):

- Non-empty: unchanged — `.report-chart[role="img"][aria-label="…"]` with
  `<canvas id="monthly-bar">` or `<canvas id="daily-line">`.
- Empty: the same `.report-chart` wrapper (inline `height: 300px`) contains
  **only** a centered empty state and **no canvas**:
  ```html
  <div class="report-chart">
    <div class="report-empty" role="status">
      <p class="report-empty-message" id="monthly-series-empty">No income in 2026.</p>
    </div>
  </div>
  ```
  - Ids: yearly Monthly spending uses `id="monthly-series-empty"`; monthly
    Daily spending keeps `id="daily-series-empty"`.
  - While empty the wrapper has no `role="img"` and no `aria-label`; when a
    chart is shown again the existing `role="img"` + `aria-label` behaviour is
    restored. `role="status"` on `.report-empty` makes the change announceable
    in live updates.

**By tag cards** (`#by-tag-card`, `#monthly-by-tag-card`):

- Non-empty: unchanged — `.row` with `.report-chart` + `#tag-doughnut`,
  `#tag-total`, `#tag-legend`.
- Empty: after `.app-card-head` the card body is replaced by a centered empty
  state filling the card body; **no `#tag-doughnut`, no `#tag-legend`, no
  `#tag-total`** in the DOM:
  ```html
  <div class="report-empty report-empty--tag" role="status">
    <p class="report-empty-message" id="tag-series-empty">No income in 2026.</p>
  </div>
  ```
  `id="tag-series-empty"` is reused (now the centered message element).

**Layout / CSS** (`src/client/css/app.css`, `--buu-*` tokens only, works in
light and dark themes). *Revised after visual review: an earlier
`.report-empty { height: 100% }` placed below the card header made the by-tag
empty box overflow the card by the header height (+54px) and pushed its message
27px below the body center.*

- All four report cards (`#monthly-spending-card`, `#by-tag-card`,
  `#monthly-daily-card`, `#monthly-by-tag-card`) carry a `report-card` class in
  addition to `app-card h-100`:
  `.report-card { display: flex; flex-direction: column; }` so the card header
  stays at the top and the single empty-state child grows to fill the card body
  below the header.
- `.report-empty { display: flex; align-items: center; justify-content: center; text-align: center; padding: 1rem; min-height: 220px; }`
  — **no `height: 100%`** (the box must stay inside the card content box; it
  must never extend past the card's bottom padding).
- `.report-chart > .report-empty { height: 100%; }` — inside the fixed-height
  (`300px`) chart wrapper the message fills the chart area.
- `.report-card > .report-empty { flex: 1 1 auto; }` — an empty by-tag card's
  `.report-empty` fills the body region below `.app-card-head` (between the
  header gap and the card's bottom padding), so the message is centered in the
  body.
- `.report-empty-message { margin: 0; color: var(--buu-muted); font-size: 0.95rem; font-weight: 500; }`
- Centering definition: the message's bounding-box center matches the center of
  its `.report-empty` box (the body area below the header), horizontally and
  vertically. `.report-empty` must not overflow the card's content box
  (`report-empty.bottom <= card.bottom - card bottom padding`). Sibling cards
  keep equal heights via the existing `h-100` columns and
  `align-items-stretch` row.
- No hard-coded colours; dark mode uses the same tokens.

### Behaviour & events

- **Initial render (template):** view models expose the per-card has-data flags
  and empty messages so the Handlebars template (`reports-yearly.hbs`,
  `reports-monthly.hbs`) renders the empty markup directly when needed
  (e.g. an income-only year with default Expenses selected has
  `No expenses in 2026.` on first paint with no canvas in the DOM).
- **Series toggle** (`#series-toggle [data-series]`,
  `#daily-series-toggle [data-daily-series]`,
  `#tag-series-toggle [data-tag-series]`): active button updates as today; the
  affected card switches between chart and empty state in place:
  - chart → empty: destroy + untrack the Chart.js instance, remove the canvas
    (and for by-tag remove the `.row`/legend/total), insert `.report-empty`;
    no chart instance remains;
  - empty → chart: remove `.report-empty`, create the canvas with the same id
    and render the chart as before (restoring `role="img"`/`aria-label`);
  - by-tag: rebuilding legend/`#tag-total` happens only for the non-empty
    branch; `updateByTagCardInPlace` must not leave stale `#tag-total` or
    `#tag-legend` when switching to an empty series.
- **Range toggle** (yearly `#range-menu [data-range]`): re-evaluates the
  window emptiness; message/period updates in place (e.g.
  `No income in the last 3 months of 2026.` ↔ `… 6 months …`), and a window
  with data shows the bar chart again. The open dropdown stays open per `016`
  behaviour for non-series interactions? Toggle already closes on select as
  today.
- **Filters / year / month change / pagination / delete-transaction refresh:**
  in-place updates (`updateInPlace`, `structuralReplace`) follow the same
  chart↔empty transitions; `#reports-content` is not replaced when the
  structure key is unchanged, scroll is preserved, filter card stays.
- **Whole-report empty state** (no transactions in the filtered year/month):
  unchanged — cards are not rendered and `.app-empty-state` with
  `No transactions …` is shown.
- **Totals cards:** unchanged (still show Expenses/Income/Net, including
  `$0.00` for a zero series).

### Copy reference

| Situation | Text |
| --------- | ---- |
| Yearly card, series has no data in the year | `No income in 2026.` / `No expenses in 2026.` / `No net activity in 2026.` |
| Yearly card, data exists in the year but not in the selected range window | `No income in the last 6 months of 2026.` (or `3 months`) |
| Monthly card, series has no data in the month | `No income in March 2026.` / `No expenses in March 2026.` / `No net activity in March 2026.` |
| By tag card (yearly / monthly), no tagged series data | same sentences as the card's period: `No income in 2026.`, `No income in March 2026.` |

## Edge cases

- **Income-only year/month with default Expenses selected:** both cards show
  the Expenses empty state on initial render; switching to Income renders the
  charts.
- **Net exactly zero because income equals expenses:** `No net activity in
  <period>.` (the series value is zero; no chart).
- **Year with data only outside the trailing window:** window-scoped message
  `… in the last 6 months of <year>.`; switching range to 3 months updates the
  range number; switching series keeps the year-vs-window decision per series.
- **By tag with active tag filter:** filtered-out selected series → empty
  state; clearing filters restores doughnut/legend/total/empty state as
  appropriate. Active-filter legend row rules (`018`) only apply when the card
  is non-empty.
- **Switching empty ↔ non-empty rapidly:** no leaked Chart.js instances or
  duplicate canvases/ids; `destroyCharts()` on unmount/structural replace still
  destroys tracked canvases only.
- **Reduced motion:** unchanged 0 ms chart creation; empty state has no
  animation.
- **Empty box overflow (regression guard):** an empty state must stay inside
  the card content box — only `.report-chart > .report-empty` uses
  `height: 100%` (its parent is the fixed 300px chart wrapper); the by-tag
  empty state uses flex growth below the header, never `height: 100%` on a
  sibling of `.app-card-head`. A wrapped/two-line card header changes where the
  body starts but must not shift the message outside its body box.
- **Dark theme:** empty message uses `--buu-muted`; no theme-specific code.
- **Empty year/month with zero transactions:** unaffected (no cards rendered).
- **Redaction/zero-knowledge:** no data leaves the client; no server change.

## Acceptance criteria

- [ ] `[browser]` Given a year with expense transactions and no income, when I
      open `#/reports/2026` and click `#series-toggle [data-series="income"]`,
      then `#monthly-spending-card` shows `.report-empty` with
      `#monthly-series-empty` text `No income in 2026.`, contains no
      `#monthly-bar` canvas, and has no chart instance for it; no
      `role="img"`/`aria-label` on its `.report-chart`.
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[browser]` Given a year where income exists only outside the selected
      trailing window (e.g. January only, Last 6 months selected), when I
      select the Income series, then the message is
      `No income in the last 6 months of 2026.`; switching the range to Last 3
      months shows `No income in the last 3 months of 2026.`; a window that
      contains income renders `#monthly-bar` again.
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[browser]` Given expense-only data, when I select the Income series on
      the yearly By tag card, then `#by-tag-card` shows
      `#tag-series-empty` `No income in 2026.` inside `.report-empty`, and
      `#tag-doughnut`, `#tag-legend` and `#tag-total` are absent from the DOM;
      switching back to Expenses restores the doughnut/legend/total and removes
      `#tag-series-empty`; switching to Income again removes them again.
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[browser]` Given an income-only year (no expenses), when I open
      `#/reports/2026` (default Expenses series) without clicking anything,
      then both cards render directly with `No expenses in 2026.` and no
      `#monthly-bar`/`#tag-doughnut` canvases; the totals stat cards still
      show the year's totals.
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[browser]` Given a year whose only transactions have income equal to
      expenses (net zero), when I select the Net series on Monthly spending,
      then `#monthly-series-empty` reads `No net activity in 2026.` and no
      canvas exists; selecting Expenses renders the bar chart again.
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[browser]` Given a month with expenses and no income, when I open
      `#/reports/2026/03` and select Income on `#daily-series-toggle` and
      `#tag-series-toggle`, then `#daily-series-empty` reads
      `No income in March 2026.` in `.report-empty` with no `#daily-line`,
      `#tag-series-empty` reads `No income in March 2026.` with no
      `#tag-doughnut`/`#tag-legend`/`#tag-total`, and switching both back to
      Expenses restores the line chart and doughnut/legend/total.
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[browser]` Given a year with transactions but a tag filter that removes
      every transaction of the selected tag series, when the filter is applied,
      then the By tag card shows the period-aware empty state instead of
      `TOTAL … $0.00`; clearing the filter restores the card.
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[browser]` Given the yearly report with an empty Income series, when I
      switch series/range/filters, then updates happen in place (the filter
      card element and open Tags dropdown are not replaced, `#reports-content`
      is unchanged, scroll position is preserved) and no stale Chart.js
      instance or duplicate canvas remains.
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[browser]` Given a year or month with no transactions at all, the
      existing `.app-empty-state` (`No transactions for …` /
      `No transactions in …`) still renders with no report cards, and the
      totals stat cards are unchanged in every empty-series case (e.g. Income
      `$0.00` stays visible).
      (covered by `tests/browser/reports.ui.test.js`)
- [ ] `[e2e]` Given the `report-empty-series` scenario with expense-only data,
      when it selects Income on the yearly and monthly cards, then
      `#monthly-series-empty` / `#daily-series-empty` / `#tag-series-empty`
      are visible, their cards contain no canvas (`#monthly-bar`,
      `#daily-line`, `#tag-doughnut` absent) and no `#tag-total`/`#tag-legend`,
      each message's bounding-box center matches its `.report-empty` body box
      center within ±2px horizontally and vertically, `.report-empty` does not
      overflow the card content box (its bottom is above the card's bottom
      padding), the message is inside the card, and the two sibling cards in
      each row have equal height (±2px).
      (covered by scenario `report-empty-series` in `tests/e2e/scenarios/`)
- [ ] `[browser-manual]` Given the yearly and monthly reports with an empty
      Income series in light and dark themes, the human confirms the centered
      messages and equal-height cards look balanced.
- [ ] `[unit]` Full `bun test` passes and the existing `reports-charts` /
      `reports-live-updates` e2e scenarios still pass (`bun run e2e`).

## Browser acceptance tests

- **`tests/browser/reports.ui.test.js`** (happy-dom, primary tier): update the
  existing empty-series assertions (currently `No Income by tag.`,
  `No Income by day.`, and `#tag-total` `$0.00` on empty tag series — lines
  around 700–710, 1162–1188, 2123–2195, 2360–2364, 2410–2413) to the new copy
  and DOM contract, and add the new tests listed above. No server route
  changes, so no new `[api]` criteria.
- **`tests/e2e/scenarios/report-empty-series.e2e.js`** (scenario id
  `report-empty-series`, Firefox default): real CSS layout checks (centered
  messages, equal card heights, no canvases/total) for the yearly and monthly
  empty Income states; uses `startAppServer` + seeded expenses-only records
  like `reports-charts`. Add the scenario id to the e2e harness unit test list
  if it enumerates scenario ids (`tests/e2eHarness.test.js`).
- **Manual checklist (`[browser-manual]`):** yearly + monthly Income tab with
  no income in light and dark theme — messages centered, cards equal height.

## Task breakdown

1. **View model & helpers (`src/client/js/views/reports.js`):**
   - Add series-word + period-label helpers and a single empty-message builder
     (`No <word> in <period>.` with `net activity` for net).
   - Yearly view model: compute `hasMonthlySeries` (window vs year distinction)
     and `monthlyEmptyMessage`; load view model likewise.
   - Monthly view model: `hasDailySeries` already exists — switch its message to
     the new copy; add `hasTagSeries` empty message per period.
   - Add has-data predicates shared by templates and in-place render functions
     so initial render and updates agree.
2. **Templates (`reports-yearly.hbs`, `reports-monthly.hbs`):**
   - Monthly spending / Daily spending: render `.report-empty` +
     `#monthly-series-empty` / `#daily-series-empty` when empty; keep canvas
     otherwise.
   - By tag (both): render `.report-empty.report-empty--tag` +
     `#tag-series-empty` instead of the `.row` (chart/legend/total) when empty.
3. **Chart/render functions:**
   - `renderBarChart`: empty branch (destroy/untrack canvas, swap to
     `.report-empty`, clear role/aria-label), chart branch (restore wrapper
     markup/role/aria-label, create `#monthly-bar`, chart.bar).
   - `renderDailyChart`: same for daily card and new copy.
   - `renderDoughnutForCard` / `updateByTagCardInPlace`: swap full card body
     between `.report-empty--tag` and `.row` (canvas/legend/total); never leave
     `#tag-total`/`#tag-legend` when empty; preserve current in-place
     behaviour for non-empty.
   - `renderContentCharts`, `structuralReplace`, `updateInPlace`: verify both
     initial and update paths hit the right branch; keep `016` invariant that
     `#reports-content` is not replaced on same-structure updates.
4. **CSS (`src/client/css/app.css`):** add the `report-card` flex-column class
   on the four report cards, `.report-empty` (no `height: 100%`),
   `.report-chart > .report-empty`, `.report-card > .report-empty`,
   `.report-empty-message` using `--buu-*` tokens (light and dark compatible).
5. **Tests:**
   - Update `tests/browser/reports.ui.test.js` expectations and add the
     `[browser]` tests above.
   - Add `tests/e2e/scenarios/report-empty-series.e2e.js`; update
     `tests/e2eHarness.test.js` if needed; run
     `bun run e2e -- --only=report-empty-series`, `--only=reports-charts`,
     `--only=reports-live-updates`, then full `bun run e2e` and `bun test`.
   - Do not regenerate README screenshots (demo data includes income; no
     `docs/screenshots/` changes expected). Do not run bench.

## Reproduction

Scratch reproduction used to observe the bug (not committed; `tmp/` is
git-ignored): `tmp/shots/repro-no-income.shot.js` via
`bun run shot -- --script=tmp/shots/repro-no-income.shot.js --seed=empty --out-dir=tmp/shots/income-issue`,
seeding two tags and five 2026 expense transactions (no positive amounts) and
capturing `#/reports/2026` and `#/reports/2026/03` with the Income series
selected on each card.

## Open questions

- None. (Decisions confirmed with the user: centered message with no
  chart/total and normal card height; apply to any empty series on yearly and
  monthly cards; period-aware copy replacing `No Income by day.` /
  `No Income by tag.`. `net` uses `No net activity in …`.)
