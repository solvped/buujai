# 016 — Report live updates, persistent filter & self-animating cards

> Status: implemented
> Owner: javascript-architect
> Depends on: `003-reporting.md`, `006-ui-refresh.md`, `007-report-overview-refinements.md`,
> `008-list-pagination-and-actions.md`, `010-zero-knowledge-encryption.md`,
> `014-client-store-performance.md`, `015-agent-testing-workflow.md`
> Supersedes, in part: `003` (chart destroy-before-create lifecycle; filter
> changes re-rendering/remounting; back/forward filter detail), `006-ui-refresh`
> (destroy-before-create chart lifecycle), `007` (filter/tag legend/series/range
> changes triggering full view re-render/remount and chart destroy/recreate;
> `Others` re-rendering charts; pagination remounting charts).
> Revised by: this spec introduces no API change, no data/record change, no new
> dependency and no build step. It changes only how the report views update the
> DOM and charts in the browser.

## Summary & motivation

Report filter changes currently update the URL hash (`window.location.hash`),
which makes the router unmount and remount `views/reports.js`. Each remount
replaces the whole `#app` inner HTML (including a transient loading spinner
markup), destroys and recreates every chart, closes the Tags dropdown and lets
the browser jump the page back to the top. The same full re-render is used by
the tag-series toggle, range toggle and `Others` expand/collapse, so toggling a
property on one card can needlessly rebuild the other card and the whole page.

The result feels like a full page refresh instead of a filter change, and the
two chart cards behave inconsistently: changing the Monthly spending series
animates that bar chart, while changing a tag-card property re-renders the
whole view and the doughnut does not transition smoothly.

Report data is computed synchronously in the browser from the decrypted store
(`010`/`014`) — there is no network round-trip on filter changes. Therefore
the right fix is **DOM stability plus in-place animated updates**, not a
loading state:

- keep the report filter card (and its open Tags dropdown) mounted,
- update only the regions a change actually affects,
- update existing Chart.js instances in place so each card animates its own
  data/property change,
- preserve the scroll position and focus,
- keep the URL shareable/reloadable and preserve Back/Forward behaviour.

`006` style-guide note: no skeleton card or spinner is added for report filter
updates. A skeleton would flash because the recomputation is synchronous and
in-memory; it would make the experience feel slower, not smoother. Smoothness
comes from stable layout, short value pulses and animated chart transitions.

## Goals

- **Persistent report shell:** mounting the reports view once per visit renders
  `#reports-alert`, the filter card, `#reports-content` and `#reports-modals`.
  Filter, year, month, tag/untagged, clear, legend, series, range, pagination
  and transaction-action updates never replace the whole view, never remount
  the router view, and never show a loading spinner.
- **Preserve scroll and focus:** filter changes never scroll the page to the
  top. Stable regions stay in the DOM; structural content swaps preserve the
  current scroll offset where possible. The filtered control keeps focus.
- **Keep the Tags popup open while filtering:** checking/unchecking tags and
  `Untagged only` applies the filter immediately/in place without closing the
  Bootstrap dropdown; only an outside click, the toggle button or Escape
  closes it.
- **Each card updates and animates itself:** Toggling a card's own property
  (series, range, tag series, daily series, expand/collapse) updates only that
  card. Any card whose data changes from a filter/year/month change updates its
  chart in place with a Chart.js transition. A card that is not affected by a
  change is not destroyed, recreated or re-rendered.
- **No full-page refresh feel:** chart updates animate (`update()`), changed
  numeric/legend regions get a short CSS pulse, structural content switches
  get a subtle enter animation, all respecting `prefers-reduced-motion`.
- **Preserve existing contracts:** all routes, URL query semantics, report
  math, DOM ids/data hooks (`#report-*`, `#monthly-spending-card`,
  `#by-tag-card`, `#monthly-daily-card`, `#monthly-by-tag-card`,
  `#monthly-transactions-card`, `#months-card`, `#tag-legend`, `#tag-total`,
  `#reports-alert`, `#reports-modals`, `.app-filter-card`, etc.) and
  offline/zero-knowledge constraints stay intact.
- **Preserve Back/Forward and reload:** filter state stays in the hash URL;
  reload/share restores the view, and browser Back/Forward steps through
  filter states in place without remounting.

## Non-goals

- **No API changes.** There is no server report API (`010`); report math stays
  in `js/util/reports.js` and JSON/record shapes are unchanged.
- **No new data storage, record payload version, migration or index.**
- **No new dependency, framework, chart library or build step.**
- **No skeleton/spinner on filter updates.** (See Summary; the only loading
  indicator remains the existing pre-mount/vault-loading behaviour.)
- **No change to report figures, filter semantics (OR tags + untagged),
  additive tag totals, sorting, pagination size or chart bucketing.**
- **No change to transactions/tags/rules/import/redaction views' update
  strategies.** The router `update` hook is optional and only implemented by
  the reports view in this spec.
- **No change to the benchmark profiles/data/scenarios (`013`).** The bench
  page keeps rendering `reports-yearly.hbs`/`reports-monthly.hbs` with the same
  template inputs; the wrappers it renders are harmless to its timing
  scenarios. No `[bench]` gate is added by this spec.

## User stories & flows

- As a user, I want changing a report filter to feel instant and smooth, so
  that the page does not flash, remount or jump back to the top while I refine
  the numbers.
- As a user, I want the Tags dropdown to stay open while I check several tags,
  so that I can add/remove filters without reopening the menu each time.
- As a user, I want each chart card to animate only when its own data or
  property changes, so that charts feel alive and consistent and unrelated
  cards do not flicker or jump.

### Flow — filter from the Tags popup (yearly or monthly)

1. User opens the filter card's Tags dropdown (`#filter-tags-toggle`); Bootstrap
   shows `#filter-tags-menu` (`.show`, `aria-expanded="true"`).
2. User checks/unchecks one or more tag checkboxes (`input[data-tag-id]`) or
   `#filter-untagged`.
3. The view updates `state.filter`, pushes the new hash via
   `history.pushState` (no `hashchange`), and recomputes the report
   synchronously from the decrypted store.
4. Only dependent regions update in place: filter count/label/checkbox state,
   totals values, chart data (via animated Chart.js `update()`), tag
   legend/total, month table, transactions list/pagination or empty state.
5. `#filter-tags-menu` stays the same DOM node, still connected, still `.show`;
   the checkbox keeps focus. `#filter-tags-toggle` text becomes
   `Tags (n)` / `Tags`, `.app-count-pill` updates, and the URL reflects the
   filter.
6. No router remount, no full `#app` inner HTML replacement, no spinner, no
   scroll-to-top and no network request occur.

### Flow — changing a card property (independent card animation)

1. User clicks a series/range/toggle button inside `#monthly-spending-card`,
   `#by-tag-card` / `#monthly-by-tag-card`, or `#monthly-daily-card`.
2. Only that card's state and chart update:
   - Monthly spending: the existing bar chart instance updates its labels,
     values, colour, label and active toggle state in place.
   - By tag: the existing doughnut instance updates its slices/colours/labels
     in place; `#tag-legend`, `#tag-total` label/value and toggle `active`
     states update.
   - Daily spending: the existing line chart instance updates its values,
     colour, tooltip/label and aria-label in place.
3. Unrelated cards keep the same DOM nodes and chart instances with no
   `update()`, no `destroy()` and no re-render.
4. No fetch/network call occurs.

### Flow — year / month / clear filter / legend filter / month header

1. Any of these interactions updates report state and pushes the new hash
   using `history.pushState` (fallback: set `location.hash`, which the router
   delegates back to `reports.update`).
2. The view immediately applies the change in place — same filter card node,
   same `#reports-modals` node, same `#reports-alert` node.
3. If the update stays in the **same structure**
   (`viewType` yearly/monthly + non-empty/empty + card presence unchanged):
   update regions in place; charts update in place (animated).
4. If the update changes the **structure** (yearly ↔ monthly, empty ↔
   non-empty, cards appear/disappear): render the new content into a detached
   container, destroy outgoing charts, replace only `#reports-content`, wire
   the new content and create the new charts. Capture and restore scroll
   position if the swap changed it; never force scroll to 0.
5. The URL matches the new state; reload restores the same view; Back/Forward
   invokes the router's same-view `update(hash)` and applies the previous state
   in place.

### Flow — pagination and row actions on a month

1. Pagination (`#page-prev`/`#page-next`) or a transaction edit/tag/delete
   refresh updates only `#monthly-transactions-body` (rows, footer, wiring)
   and the totals/charts that depend on the data. The filter card, daily card
   and by-tag card nodes stay mounted; their chart instances are updated only
   if their data changed (pagination does not change chart data).
2. Scroll position is not reset.

## Domain model

**No persisted data model change.** No tables, columns, indexes, record kinds
or payload versions change (`010`/`014`).

Only browser view state in `src/client/js/views/reports.js` gains explicit
render/shape tracking:

```js
{
  // existing fields stay: year, month, filter, yearly, monthly,
  // series, range, tagSeries, dailySeries, tagsExpanded, page, busy, error
  appliedHash: '#/reports/2026', // last route/state applied, for no-op detection
  viewType: 'yearly' | 'monthly' | null, // current rendered template
  structureKey: '', // e.g. 'yearly|full' | 'yearly|empty' | 'monthly|full' | 'monthly|empty'
}
```

`series`, `range`, `tagSeries` and `dailySeries` are **card-local view
properties** and persist across in-place filter/year/month changes while the
view remains mounted. On a fresh route mount (returning from another page or
reload) they reset to their current defaults (`'expense'`, `6`, `'expense'`,
`'expense'`). `tagsExpanded` resets to `false` on filter/year/month change and
on tag-series change. `page.offset` resets to `0` on filter/year/month change;
pagination keeps it otherwise.

## API contract

No endpoint, request, response or `api.*` method changes. Reports continue to
be computed client-side from decrypted store records via `js/util/reports.js`;
there is no network call on filter, series, range, pagination or expand/collapse
changes.

## CSV import

N/A — no changes.

## Tagging rule engine

N/A — no changes.

## Reporting

Exact figures, sorting, additive per-tag semantics, filtering and empty-state
behaviour are unchanged from `003`/`007`. The only change is that
`fetchReport()` recomputes from the current `cache` and the result is applied
to the existing DOM in place rather than rendering a fresh full-page template.
`refreshStoreCache()` still runs before recomputation after transaction
mutations.

## UI spec

### Views & templates

#### Persistent shell + content wrapper

Both `templates/reports-yearly.hbs` and `templates/reports-monthly.hbs` keep
their existing full-page structure and template inputs (so `bench/page.js`
continues to render them unchanged), with one wrapper added around the
data-dependent content:

```hbs
<div id="reports-alert"></div>
{{> report-filters}}
<div id="reports-content" class="app-report-content">
  <!-- totals cards + cards/month-table or transactions (and empty-state) -->
</div>
<div id="reports-modals"></div>
```

- `#reports-alert` remains the first child; the filter card remains a direct
  child of `#app` (`#app > .app-filter-card` contract in `ui-refresh.ui.test.js`
  stays green); `#reports-modals` remains the last child.
- `#reports-content` is the only region replaced on a structural change; its
  inner markup is exactly what the current templates put between the filter card
  and `#reports-modals` (totals partial, then cards/month table or empty state).
- On mount, the view renders the full template once into `#app`. It does **not**
  re-render the full template on any subsequent in-place update. For a
  structural change, render the appropriate full template into a detached
  container and take its `#reports-content` node/HTML; never replace the alert,
  filter card or modals nodes.
- Add CSS:
  ```css
  .app-report-content {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    min-width: 0;
  }
  ```
  with the mobile gap `0.9rem` inside `@media (max-width: 767.98px)` matching
  `.app-content`.
- Both report templates' `#tag` chart area is wrapped consistently for stable
  in-place swapping:
  - By tag left column keeps the `.report-chart` wrapper (with `role="img"` and
    `aria-label`) mounted; when the selected series has total 0 the wrapper
    contains `<p id="tag-series-empty" class="text-body-secondary">No
    {{tagSeriesLabel}} by tag.</p>` instead of `<canvas id="tag-doughnut">`; when
    it has data it contains `<canvas id="tag-doughnut">`. `#tag-total` remains
    below in the same column. (Existing tests only require `#tag-doughnut` to be
    null and `#tag-series-empty` to exist in the empty case.)
  - Daily card's `.report-chart` wrapper is always present with `role="img"` /
    `aria-label`; when empty it contains `#daily-series-empty`, otherwise
    `#daily-line` (already the case in `007.2`).
- `templates/partials/report-filters.hbs` changes only for the dropdown hook:
  - Tags toggle button gets `id="filter-tags-toggle"` and
    `data-bs-auto-close="outside"`.
  - Tags menu gets `id="filter-tags-menu"` (existing classes/style/checkboxes
    stay).
- Add wrappers `id="monthly-transactions-body"` around
  `{{> transactions-table}}` and the pagination footer inside
  `#monthly-transactions-card` so pagination/transaction refreshes can replace
  only that body. The card head/title stays mounted.

### Router contract — optional `update(hash)` on a view

`views/reports.js` exports:

```js
return { mount: mount, unmount: unmount, update: update };
```

- `update(hash)` parses `hash` exactly like `parseRoute()`, updates
  `state.year/month/filter`, resets `tagsExpanded`/`page.offset` when
  year/month/filter changed, and applies the report update in place (preserving
  the filter card, scroll and open dropdown). If the parsed state equals
  `appliedHash`, it is a no-op. It never calls `history.pushState`/`replaceState`
  (the URL is already the hash passed in) and never remounts the view.
- `router.js` changes in `resolveAndRender` **before** the
  `if (hash === lastRendered) return;` early return, after the existing
  normalize/privacy-redirect, guard, `syncWatcher` and staged-import-discard
  checks, and only when the current session is authenticated and the vault is
  ready (the same preconditions as rendering a view; if the vault is not ready,
  fall through to the existing `ensureReady` flow):
  - Resolve `route = matchRoute(hash)`.
  - If `route && current === route.view && typeof current.update === 'function'`:
    call `current.update(hash)`, set `lastRendered = hash`, call
    `renderChrome(hash)`, and return (do not unmount/mount).
  - This delegation runs even when `hash === lastRendered`, because a view may
    have updated its hash via `history.pushState` without changing
    `lastRendered`; then backing up to the original hash must still apply.
  - All existing routing/guard/session/import/vault behaviour for other views is
    unchanged. Routes resolving to a different view still unmount and mount
    normally. (Keep the staged-import discard check ahead of the delegation so
    the existing import-staging guard is not bypassed.)
- In-view report interactions apply state immediately and update the URL with
  `window.history.pushState(null, '', targetHash())` when `location.hash !==
  targetHash` (fallback `window.location.hash = targetHash` if `pushState` is
  unavailable). `pushState` does not fire `hashchange`, so there is no router
  remount; browser Back/Forward fires `hashchange` and is handled by the router
  `update` delegation above.
- Direct hash edits / reloads / `env.goto` to a report hash while reports is
  already mounted go through the router and end in `reports.update(hash)`
  (in-place) rather than a remount.

### In-place rendering & update scopes

`views/reports.js` no longer calls a full `render()` (full template swap) for
report interactions. Split rendering into:

1. **Mount / shell** — parse route, reset state, refresh cache, resolve default
   year, render full template once, bind persistent filter controls once
   (`tagFilter.bind(el, onFilterChange)`), wire content.
2. **`applyReportUpdate({ animate: true, preserveScroll: true })`** —
   `refreshStoreCache()` (when needed), `fetchReport()`, then:
   - If `structureKey` is unchanged: update regions in place.
   - If `structureKey` changed: capture scroll offset, destroy charts inside the
     outgoing `#reports-content`, replace `#reports-content` from a freshly
     rendered template, wire content, create charts, restore scroll offset if
     it changed, and add `.app-region-enter` to the new `#reports-content`.
   - Always run `syncFilterCard()`; update `#reports-alert` only for pending
     warning/errors; never replace filter card or `#reports-modals`.
3. **Region updaters** (each updates only its own DOM/chart; all use cached
   state/response, never fetch):

| Region | Update strategy |
| ------ | --------------- |
| Filter card | `syncFilterCard()` mutates existing nodes/text/checked/selected state. |
| `#reports-alert` | Replace inner HTML only when `state.pendingAlert`/error changes. |
| Totals cards | Find the three `.stat-card .display-6` nodes; update text only when changed; add `.app-value-pulse` to changed nodes. |
| Monthly spending card | Update `#series-toggle` / `#range-menu` active classes + `#range-toggle` text; update `#monthly-bar` via `chart.bar` (in place) and update its aria-label. Never re-render the card or touch the doughnut when only this card's properties change. |
| By tag card | Update `#tag-series-toggle` active classes; update/create/destroy `#tag-doughnut` via `chart.doughnut` in place or show/hide `#tag-series-empty` inside the persistent `.report-chart` wrapper; update its aria-label; re-render `#tag-legend` from `partials/tag-legend` and rewire its buttons; update `#tag-total` label/value (pulse value when changed). |
| Daily card | Update `#daily-series-toggle` active classes; update `#daily-line` via `chart.line` in place or show/hide `#daily-series-empty`; update aria-label. |
| Months card | Keep `#months-card`; replace its `.table-responsive` content with the freshly rendered `partials/month-table` output (or update cells in place) and rewire `.app-month-link`. |
| Monthly transactions | Replace only `#monthly-transactions-body` (table + pagination) and rewire pagination + row actions; keep card head/card node. |
| Empty state | Structural changes swap `#reports-content`; when structure stays empty, update the empty-state message text in place if needed. |
| Modals | `#reports-modals` is never replaced; row actions bind to current rows and use the persistent container. |

`syncFilterCard()` contract (no node replacement):
- Update `#report-context` text (`Overview · YYYY` / `<Month> YYYY`).
- Set `#report-year` and `#report-month` selected values (update the select's
  `value` and each option's `selected` property/attribute; do not rebuild the
  select). If the current year is missing from the year options, append an
  `<option>` for it.
- For each `input[data-tag-id]`, set `.checked` from `state.filter.tags`; set
  `#filter-untagged.checked` from `state.filter.untagged`.
- Update the `#filter-tags-toggle` label to `Tags` or `Tags (n)`, where `n =
  state.filter.tags.length`. Do **not** modify its `aria-expanded` or the
  menu's `.show`/classes.
- Update `.app-count-pill` text to `<count> transaction(s)`.
- Clear filters resets tags/untagged/month (year preserved) and calls the same
  sync/update path.

Binding rules:
- Filter card controls bind once on mount; the filter card is never replaced
  while the reports view is mounted, so listeners survive.
- Dynamic nodes inside `#reports-content` (legend buttons, month links,
  series/range toggles, pagination, row actions) are wired after their region
  is rendered/replaced; avoid duplicate listeners on persistent nodes.
- `transactionActions.bindRowActions` continues to bind the current row
  buttons on each transactions render and uses `#reports-modals`.
- Pending pulse/animation removal timers are cleared in `unmount()`.

### Scroll & focus preservation

- In-place same-structure updates never replace `#reports-content`, never call
  `renderLoading()`, and never call `window.scrollTo`.
- Structural content swaps capture
  `window.scrollY || window.pageYOffset || document.documentElement.scrollTop ||
  0` before replacing `#reports-content` and restore that offset with
  `window.scrollTo(0, offset)` only if the offset changed during the swap; never
  force scroll to top. Empty/short content clamps naturally.
- Persistent filter controls keep focus through changes; if a rebuilt
  `#tag-legend` contained the focused button, restore focus to the equivalent
  `[data-filter-tag]`/`[data-filter-untagged]` button after the rebuild.
- The open Tags dropdown stays open because the filter card/menu nodes are
  never replaced and `data-bs-auto-close="outside"` prevents inside clicks from
  dismissing it. Outside click/toggle/Escape still close it normally.

### Self-animating cards & Chart.js lifecycle

`js/components/chart.js` keeps its public surface (`bar`, `line`, `doughnut`,
`destroy`, `bucket`, `PALETTE`, `UNTAGGED_COLOR`) but changes the lifecycle to
**update-or-create**:

- On `bar(canvas, opts)` / `line(canvas, opts)` / `doughnut(canvas, opts)`:
  - If `instances.get(canvas)` exists with the same chart type: mutate the
    existing instance's data (labels, datasets, values, colours, fill/line
    options), tooltip/scale/legend/animation option objects **in place** with the
    new opts, then call `instance.update()`. Do not destroy or recreate.
  - If an instance exists with a different type: destroy it and create a new
    one.
  - If none exists: create a new Chart as today, tracking it in `instances`.
  - `destroy(canvas)` still explicitly destroys and removes the instance (used
    when a chart becomes empty/hidden, when its DOM is structurally replaced,
    or on `unmount()`).
- Add animation config to every chart's options:
  ```js
  animation: {
    duration: prefersReducedMotion() ? 0 : 350,
    easing: 'easeOutQuart'
  }
  ```
  where `prefersReducedMotion()` safely checks
  `window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches`.
  Chart.js `update()` then animates bars/heights, line points/curve and
  doughnut arcs from their previous state to the new state.
- Tooltip/axis/legend callbacks that close over `opts` (currency, signed,
  tooltipTitle, label) must be refreshed on update so toggling series changes
  formatting without recreating the chart. Update `aria-label`s on the chart
  wrapper as today.
- When a chart's data becomes empty for the selected series:
  - Tag card: call `chart.destroy(canvas)`, replace the canvas with
    `#tag-series-empty` inside the persistent `.report-chart` wrapper; keep
    `#tag-total`/legend updated. When data returns, recreate canvas + doughnut.
  - Daily card: call `chart.destroy(canvas)`, show `#daily-series-empty` inside
    the persistent wrapper; when data returns, recreate canvas + line.
- `tests/browser/env.js` Chart stub gains `this.updateCount = 0` and
  `Chart.prototype.update = function () { this.updateCount++; /* read current instance.data/options */ }`.
  Existing tests that asserted `destroyed === true` on series/year/filter
  changes are updated to assert the **same instance** is updated
  (`updateCount` increments, `destroyed === false`, same canvas/instance) and
  sibling chart instances have unchanged `updateCount`/`destroyed === false`.

Card ownership matrix (which card updates on which change):

| Change | Cards updated | Charts touched |
| ------ | ------------- | -------------- |
| Filter / untagged / clear / legend filter | Both data-driven cards (and daily on monthly); structural if empty↔non-empty | Existing bar/line/doughnut updated in place; only removed on empty/hidden |
| Year change | Same structure: bar + doughnut updated; charts untouched if year switch is structural | Update in place; no destroy when structure unchanged |
| Month change / month header | Yearly↔monthly structural swap | Outgoing destroyed, new created |
| Monthly spending `#series-toggle` | Monthly spending only | `bar` update only |
| Monthly spending `#range-menu` | Monthly spending only | `bar` update only |
| By tag `#tag-series-toggle` | By tag only | `doughnut` update only |
| Daily `#daily-series-toggle` | Daily only | `line` update only |
| `Others` / `Show fewer` | By tag legend only | None (doughnut untouched) |
| Monthly pagination | Transactions only | None (daily/doughnut untouched) |
| Monthly row edit/tag/delete | Totals + charts + table as affected | Update in place (or structural if empty) |
| Card-local state (`series`, `range`, `tagSeries`, `dailySeries`) | Persists across filter/year/month in place; resets on fresh mount | — |

### Non-chart animations & tokens

Add a motion token in `app.css` `:root`:

```css
--buu-motion-fast: 180ms;
```

- `.app-value-pulse` uses `animation: app-value-pulse var(--buu-motion-fast)
  ease-out;` where `@keyframes app-value-pulse` fades/raises a value subtly
  (e.g. `from { opacity: .45; transform: translateY(1px); } to { opacity: 1;
  transform: none; }`). Applied by the view to changed `.display-6` totals,
  `#tag-total .app-tag-total-value`, and the rebuilt `#tag-legend`/changed
  table/legend containers; removed after 200 ms (and on re-trigger restarted).
  Only apply when the rendered text actually changed (or region was rebuilt).
- `.app-region-enter` uses `animation: app-region-enter 150ms ease-out;` with
  opacity `0.6 → 1`; applied to `#reports-content` on structural replacement.
- `@media (prefers-reduced-motion: reduce)` disables `.app-value-pulse` and
  `.app-region-enter` animations (`animation: none`), and chart duration is 0
  as above.
- No skeleton markup or spinner is introduced for report updates.

### Docs & conventions to sync

- `AGENTS.md` — add the live-report-update convention (in-place filter/legend/
  series/pagination updates, persistent filter card/dropdown, Chart.js
  update-in-place animation) and the optional router view `update(hash)`
  contract; reference `016`.
- `docs/style-guide.md` — Reports section gains the persistent `#reports-content`,
  live-update, open-dropdown and `.app-value-pulse`/`.app-region-enter`
  behaviour; §5 Charts changes "destroy the previous chart before creating a new
  one" to "update existing instance in place when canvas+type match; destroy
  only when the chart is removed/hidden, its canvas is replaced or on unmount;
  animation 350 ms, 0 under reduced motion"; add `--buu-motion-fast` to tokens.
- `003-reporting.md`, `006-ui-refresh.md`, `007-report-overview-refinements.md`
  — add a short "Revised by 016" note marking chart destroy-and-recreate and
  filter/remount clauses as superseded.

## Edge cases

- **Open Tags dropdown + filter yields no results:** the filter card and open
  dropdown stay in place; `#reports-content` becomes the empty state; charts
  present are destroyed; the dropdown remains `.show` and the count updates to
  `0 transaction(s)`.
- **Open Tags dropdown + clear filters:** filter card persists (dropdown closes
  only because the Clear button is outside the menu / Bootstrap's outside-click
  rule); results/cards return in place.
- **Rapid checkbox toggles:** each change is applied synchronously with the
  latest `state.filter`; no stale response/race (no network). Pulse timers
  restart cleanly and are cleared on unmount.
- **Unknown/deleted tag in URL or filter:** existing `UNKNOWN_TAG` handling
  clears the filter, updates hash via in-place/replace path, shows the existing
  warning in `#reports-alert`; filter card stays mounted.
- **Year switch between two non-empty years:** same structure → bar/doughnut
  update in place; month table/transactions/legend/totals update; no chart
  destroy/recreate. Non-empty → empty year: structural swap destroys charts and
  shows empty state; back to non-empty recreates charts.
- **Month switch yearly ↔ monthly:** structural swap replaces only
  `#reports-content`; filter card/menu/scroll preserved; month select value and
  context label updated without replacing the select.
- **Filter yields empty then cleared:** empty↔non-empty structural swap; filter
  card/menu node stays; charts created/destroyed cleanly with no canvas reuse
  errors.
- **Series with total 0:** doughnut/line destroyed and empty message shown in
  the persistent wrapper; sibling chart untouched; switching to a series with
  data recreates the chart; `#tag-series-empty`/`#daily-series-empty` removed.
- **`Others` expand/collapse:** only `#tag-legend` rebuilds; no chart
  update/destroy; active legend filter state preserved; focus restored if it
  was inside the legend.
- **Pagination:** only transactions body updates; charts and filter card stay
  untouched; page 2 clamp after delete still works (`008`).
- **Browser Back/Forward:** hashchange invokes `reports.update(hash)`; state
  (year/month/filter/page reset/expanded reset) matches the URL, filter card
  stays mounted, charts update in place or structural swap as needed; Back to
  another route unmounts reports normally.
- **Reload/share:** URL with filters/month restores the exact view via mount;
  defaults for series/range reset on mount.
- **Direct hash edit while mounted:** router delegates to `reports.update`
  (in-place), including when the target hash equals the stale `lastRendered`
  value.
- **Reduced motion:** chart animation duration 0; CSS pulse/enter animations
  disabled; updates still occur immediately.
- **Chart removed before update (empty card):** `renderBarChart`/
  `renderDailyChart`/`renderDoughnut` no-op safely when the canvas/card is
  absent (empty state/monthly no daily card).
- **Transaction mutation while monthly view:** refresh cache/fetch report and
  apply in place; modal container persists; existing toasts/errors unchanged.
- **Benchmark page:** `bench/page.js` still compiles/renders the full report
  templates with the same view models; no unlinked page changes are required
  and no secrets/plaintext are introduced.
- **Accessibility:** active filter buttons keep `aria-pressed`, dropdown toggle
  keeps `aria-expanded`, charts keep `role="img"` + updated `aria-label`;
  focus is not lost when a control's card updates.

## Acceptance criteria

Existing suites are updated where `016` supersedes their destroy/recreate and
remount expectations: `tests/browser/reports.ui.test.js`,
`tests/browser/ui-refresh.ui.test.js`, `tests/uiTokens.test.js`, and a new
scenario `tests/e2e/scenarios/reports-live-updates.e2e.js`. No `[api]` criteria
exist because no API changes.

### Static / token checks (`[unit]`)

- [ ] `[unit]` Given `src/client/css/app.css`, then `:root` defines
      `--buu-motion-fast: 180ms`, `.app-report-content` is a flex column with
      gap `1.25rem` (and `.9rem` in the `max-width: 767.98px` media block), and
      `.app-value-pulse`/`.app-region-enter` keyframes use the token/duration
      and are disabled inside `@media (prefers-reduced-motion: reduce)`.
- [ ] `[unit]` Given `templates/reports-yearly.hbs` and
      `templates/reports-monthly.hbs`, then both render `#reports-alert`, then
      `{{> report-filters}}`, then `<div id="reports-content"
      class="app-report-content">` around totals/content, then
      `#reports-modals`; no full-view wrapper is introduced around the filter
      card.
- [ ] `[unit]` Given `templates/partials/report-filters.hbs`, then the Tags
      dropdown toggle has `id="filter-tags-toggle"` and
      `data-bs-auto-close="outside"`, and the menu has
      `id="filter-tags-menu"`; existing checkbox/untagged/clear hooks remain.
- [ ] `[unit]` Given `templates/reports-monthly.hbs` and
      `partials/transactions-table.hbs`/`partials/pagination.hbs`, then
      `#monthly-transactions-body` wraps the transactions table/pagination and
      `#monthly-transactions-card` contains it once.
- [ ] `[unit]` Given `docs/style-guide.md`/`AGENTS.md`, then they document the
      live report update convention, `update(hash)` router hook and in-place
      chart lifecycle (`016`).

### Browser — in-place filter updates & persistent shell (`[browser]` — `tests/browser/reports.ui.test.js`)

- [ ] `[browser]` Given `#/reports/2026` with data and a tag, when I check
      `input[data-tag-id="<tag>"]` in the filter card, then the hash becomes
      `#/reports/2026?tags=<tag>`; the filter card node, `#reports-content`
      node, `#monthly-spending-card` node, `#by-tag-card` node and
      `#reports-modals` node are the same objects as before; no
      `.spinner-border` is rendered; and no `/api/...` request is made.
- [ ] `[browser]` Given the same filter change, then the bar and doughnut
      Chart instances are the same objects (`destroyed === false`) with
      `updateCount` incremented and updated data; totals, count pill, active
      legend/checkboxes and URL reflect the filter.
- [ ] `[browser]` Given `window.scrollTo` is stubbed/spied and `scrollY` is
      non-zero, when a filter changes in place, then `window.scrollTo` is never
      called with `(0, 0)` (and is not called for same-structure updates).
- [ ] `[browser]` Given the Tags dropdown is open (`#filter-tags-menu` has
      class `show`, `#filter-tags-toggle` has `aria-expanded="true"`), when I
      check a tag and then `#filter-untagged`, then `#filter-tags-menu` is the
      same node, is still connected, still has `show`; `#filter-tags-toggle`
      keeps `aria-expanded="true"` and shows `Tags (n)`/`Tags`; the focused
      checkbox node is still the same DOM node; and no router remount occurs.
      `#filter-tags-toggle` has `data-bs-auto-close="outside"`.
- [ ] `[browser]` Given a filter yields zero matches on the yearly overview,
      then `.app-empty-state` renders inside `#reports-content`, the filter
      card/menu nodes and `#reports-modals` stay mounted, active chart
      instances are destroyed, and the open dropdown remains `.show`; clearing
      filters in place brings back the non-empty cards and charts, still with
      the same filter card node.
- [ ] `[browser]` Given `#/reports/2026` with data, when I change
      `#report-year`, `#report-month` to `3`, then back to `all`, or click
      `#clear-filters`, then the hash updates to the expected route, the
      filter card node identity stays the same, the month select/context
      update in place, and structure changes only replace `#reports-content`
      (filter card and `#reports-modals` never replaced).
- [ ] `[browser]` Given a monthly view with 60 transactions, when I click
      `#page-next`, then rows and pagination update inside
      `#monthly-transactions-body`, `#monthly-transactions-card`,
      `#monthly-daily-card`, `#monthly-by-tag-card` and filter card nodes stay
      the same, and the daily line/doughnut instances are not destroyed or
      updated (`updateCount` unchanged).
- [ ] `[browser]` Given two filter states applied via `history.pushState`, when
      the hash returns to the previous state (hashchange / Back simulation),
      then `reports.update(hash)` applies that state in place with the same
      filter card node and updated checkbox/charts; navigating to
      `#/transactions` still unmounts reports and renders the transactions
      view normally.
- [ ] `[browser]` Given a filter change where displayed values change, then
      changed `.display-6` / `#tag-total .app-tag-total-value` / rebuilt
      `#tag-legend` elements have class `app-value-pulse` immediately, and the
      class is removed after ~250 ms (`env.settle`).
- [ ] `[browser]` Given a structural content change (e.g. month select
      yearly→monthly), then the new `#reports-content` has class
      `app-region-enter`; a same-structure filter change does not add
      `app-region-enter` to `#reports-content`.

### Browser — self-animating cards (`[browser]` — `reports.ui.test.js`)

- [ ] `[browser]` Given `#/reports/2026` with charts, when I click
      `#series-toggle [data-series="income"]`, then the bar Chart instance is
      the same object (`destroyed === false`, `updateCount` incremented,
      dataset label `Income`, color `#1f9d7a`, updated values) and the
      doughnut instance is untouched (`updateCount` unchanged,
      `destroyed === false`); `#monthly-spending-card` and `#by-tag-card`
      nodes stay identical; no fetch occurs.
- [ ] `[browser]` Given the same view, when I click
      `#range-menu [data-range="3"]`, then the same bar instance is updated in
      place with the trailing 3 labels/values, `#range-toggle` reads
      `Last 3 months`, the doughnut instance is untouched and no fetch occurs.
- [ ] `[browser]` Given `#/reports/2026` with tag data, when I click
      `#by-tag-card [data-tag-series="income"]` (and `net`), then the same
      doughnut instance is updated in place (`updateCount` incremented,
      `destroyed === false`, data/colors/labels match the series) while the bar
      instance is untouched; `#tag-legend`, `#tag-total` label/value and
      active toggle update; no fetch and `#monthly-spending-card` node stays
      the same. The same behavior holds on `#monthly-by-tag-card` with
      `#monthly-daily-card` untouched.
- [ ] `[browser]` Given a tag series with total 0, when I switch to it, then
      the doughnut is destroyed, `#tag-series-empty` shows inside the card's
      persistent `.report-chart` wrapper, and the sibling chart is untouched;
      switching back recreates the canvas/doughnut. Given the daily series is 0,
      the line is destroyed, `#daily-series-empty` shows in its wrapper, and
      switching back recreates `#daily-line` (no fetch in either case).
- [ ] `[browser]` Given a monthly view with data, when I click
      `#daily-series-toggle [data-daily-series="income"]`, then the line Chart
      instance is updated in place (`updateCount` incremented,
      `destroyed === false`, values/colors/aria-label updated) and the doughnut
      instance is untouched; no fetch occurs.
- [ ] `[browser]` Given the By tag legend with >5 tags, when I click `Others`
      or `Show fewer`, then the legend expands/collapses with the same
      doughnut instance (`destroyed === false`, `updateCount` unchanged), no
      chart is created/destroyed, and no fetch occurs.
- [ ] `[browser]` Given charts are created/updated, then their options include
      `animation.duration === 350` and `animation.easing === 'easeOutQuart'`
      (and `animation.duration === 0` when `window.matchMedia` reports
      `prefers-reduced-motion: reduce`).
- [ ] `[browser]` Given a year switch between two non-empty years, then the
      bar and doughnut instances are updated in place (not destroyed), the
      month table/totals/legend update, and no canvas reuse console errors
      occur. Given a switch to an empty year, charts are destroyed and the
      empty state shows; returning to a non-empty year creates new charts.

### Real browser (`[e2e]` — scenario `reports-live-updates`)

- [ ] `[e2e]` Given `#/reports/2026` with tagged transactions and enough
      content to scroll (scenario `reports-live-updates`), when I open
      `#filter-tags-toggle`, scroll to a non-zero `scrollY`, and check a tag
      checkbox, then `#filter-tags-menu` remains visible/open (`.show`),
      `#filter-tags-toggle` reads `Tags (1)`, the hash contains `tags=`, a
      `window.__buujaiMarker` survives (no page reload), `window.scrollY` is
      unchanged (exact within 1 px), and no `/api/` request or console/page
      error occurs.
- [ ] `[e2e]` Given the same scenario, when I toggle
      `#tag-series-toggle [data-tag-series="income"]` and then
      `#series-toggle [data-series="income"]`, then the `#tag-doughnut` canvas
      element identity does not change across the tag toggle, the
      `#monthly-bar` canvas element identity does not change across the monthly
      spending toggle, both canvases still have painted pixels after animation
      completes, `#tag-total` reflects `Total Income`, scroll position is
      unchanged, and no console/page error occurs (covered by scenario
      `reports-live-updates` in `tests/e2e/scenarios/reports-live-updates.e2e.js`).

### Human checklist (`[browser-manual]`)

- [ ] In a real browser, toggling several tag checkboxes while the Tags menu
      is open feels instantaneous and smooth: the menu stays open, the count
      and cards update without a flash/jump, and the page does not scroll.
- [ ] Chart transitions on both Monthly spending and By tag animate from the
      old values to the new values (bars/arcs move smoothly) instead of
      snapping or flashing from zero; value pulses are subtle and brief.
- [ ] With OS/browser reduced motion enabled, chart/value animations are
      disabled and updates still apply immediately.

## Task breakdown

1. **Docs sync (architect/developer):** update `AGENTS.md`, `docs/style-guide.md`
   and add the "Revised by 016" notes to `003`, `006`, `007` as described in
   §Docs & conventions to sync.
2. **Chart wrapper & test stub:** update `src/client/js/components/chart.js` to
   update-or-create in place with animation/reduced-motion support and
   refreshed callbacks; update `tests/browser/env.js` Chart stub with
   `updateCount`/`update()`.
3. **Router:** add optional same-view `update(hash)` delegation in
   `src/client/js/router.js` before the `lastRendered` early return; verify
   session/vault/import guards still run first.
4. **Templates & CSS:** add `#reports-content`/`.app-report-content`,
   `#monthly-transactions-body`, stable By tag chart wrapper, dropdown ids +
   `data-bs-auto-close="outside"`, `--buu-motion-fast`, `.app-value-pulse`/
   `.app-region-enter` keyframes and reduced-motion rules; keep `bench/page.js`
   template inputs compatible.
5. **Reports view refactor:** in `src/client/js/views/reports.js` implement the
   persistent mount, `syncFilterCard()`, `applyReportUpdate()` with
   structural-vs-in-place detection and region updaters, `update(hash)`,
   `history.pushState` navigation, scroll/focus preservation, pulse timers,
   card-scoped chart updates, legend-only expansion and transactions-body
   pagination updates; remove full `render()`/`renderLoading()` from report
   interactions while keeping error/retry paths.
6. **Browser tests:** update `tests/browser/reports.ui.test.js` and
   `tests/browser/ui-refresh.ui.test.js` for in-place updates, persistent
   nodes/dropdown, card-scoped chart updates and superseded destroy/recreate
   assertions; add `tests/uiTokens.test.js` CSS/template checks; add all
   `[browser]` criteria above.
7. **E2E scenario:** add `tests/e2e/scenarios/reports-live-updates.e2e.js` and
   implement the `reports-live-updates` checks (real dropdown, scroll, no
   reload, canvas identity/paint, no errors).
8. **Verification:** run `bun test` (full suite) and
   `bun run e2e -- --only=reports-live-updates`; report the manual checklist
   only after automated checks pass. No `bun run bench` is required unless a
   benchmarked path outside the report templates was changed.

## Open questions

- None blocking. Starting animation values are chart `350 ms` (`easeOutQuart`)
  and pulse/enter `180 / 150 ms`; the user can tune these after seeing them in
  a real browser. No skeleton/spinner is added for filter updates because the
  report computation is synchronous and local; if a future async data source is
  introduced, add per-card updating states then.
