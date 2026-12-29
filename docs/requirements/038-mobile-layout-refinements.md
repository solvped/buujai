# 038 — Mobile layout refinements (follow-up to 036)

> Status: implemented
> Owner: javascript-architect
> Depends on: `036-mobile-and-small-screens.md` (delivered), `006-ui-refresh.md`,
> `011-account-sessions-and-auth-refinements.md` (shell/account menu),
> `003-reporting.md` / `007-report-overview-refinements.md` (yearly months table),
> `024-license.md` / `035-about-panel-and-footer-links.md` (footer links),
> `017-account-settings-theme-and-session-security.md`,
> `023-passkeys.md`, `031-app-screenshots.md`, `032-versioning-and-whats-new.md`.
> Revises: `036` (see its `## Amendments (038)` section), `003`/`007` (Months
> Count removed), `024`/`035` (footer links live in the account menu at every
> width), `006`, `031` (account-settings screenshot assertion), `AGENTS.md`,
> `docs/style-guide.md`.
> Amended by: `039-mobile-interactions-and-layout-fixes.md` — supersedes:
> phone-only popup menu range (now `≤ 1000px`; `576–1000px` shows the "⋯"
> toggle, phone hides it visually with `:focus-visible` reveal); hold/long-press
> opens the row popup at `≤ 1000px`; stacked wrappers use
> `app-stack-responsive` with `overflow: visible`; hover/selected colors
> (neutral hover on the card only, stacked cells reset `box-shadow`, accent
> selected); rules/redaction compact card labels and the entire Enabled cell
> hidden in stacked cards; breakpoints (`≤ 1499.98px` 64px rail, `≥ 1500px`
> sidebar + text row buttons; `≤ 1000px` stacked cards, `1001–1499.98px` tables
> + icon buttons); phone stacked actions cell absolute (amounts flush right);
> monthly overview transaction rows match the Transactions page spacing; phone
> month rows use short labels.
> Amended by: `039-mobile-interactions-and-layout-fixes.md` — the full raw user
> agent is also available in `#session-details-modal`, opened from the
> session's browser-name button (`data-action="session-details"`); the `title`
> tooltip and confirm-modal raw UA stay.
> Amended by: `042-mobile-bottom-nav-viewport.md` — the phone tier uses an
> inner-scroll shell (`.app-main` scrolls inside a `100dvh` `.app-shell`) so
> the fixed bottom tab bar stays flush to the visible viewport; see `042`.

## Summary & motivation

Feedback after `036` shipped:

- The yearly Months card still shows a **Count** row/column that adds noise in
  both layouts; remove it.
- The footer group (What's new, About, GitHub source) moves into the account
  menu only on phones. The user wants it there on **every** screen size.
- The phone bottom bar shows text labels; at 320–360px `Transactions` is
  truncated. Make the phone bar **icons only** on all phones.
- Stacked cards use one uppercase label/value line per cell — tall and airy.
  Replace them with a **compact content-driven card** per table.
- Selecting transactions for bulk actions on small layouts depends on a tiny
  checkbox. **Tapping/clicking a transaction row toggles selection at every
  width** (the checkbox stays visible on larger layouts and is hidden on
  stacked cards).
- The phone "⋯" row menu currently expands inline inside the card. Open it as
  a **popup menu** anchored to the toggle instead.
- Devices & sessions rows show the full user-agent string wrapped over many
  lines with a clipped "This browser" badge. Show a **friendly browser label**
  (`Chrome on Android`) in compact cards.

## Goals

- Months card: remove the Count metric from both `month-table.hbs` (desktop)
  and `month-rows.hbs` (phone/narrow). One row/column per remaining metric
  (`Expenses`, `Income`, `Net`).
- Footer links: `#nav-footer-links` (What's new, About, GitHub source) renders
  inside the authenticated account dropdown menu on **all** widths, as the
  last item after a divider. The sidebar/rail contains no footer links.
  `#auth-footer-links` on login/join is unchanged.
- Phone bottom bar (`≤ 575.98px`): icon-only tabs; `.app-nav-label` is in the
  DOM but hidden; `aria-label`/`title` on each link remain.
- Compact stacked cards (`≤ 767.98px`) for all `app-stack-table` lists
  (transactions list + monthly transactions, tags, tagging rules, redaction
  rules, sessions, passkeys): no rendered label/value rows; two-line
  content-driven card layouts with the "⋯" toggle at the top-right.
- Transaction rows: clicking/tapping the row toggles selection at **all**
  widths (subscription: checkbox visible at `≥ 768px`, hidden at
  `≤ 767.98px`); selected rows are highlighted.
- Row action menu: on phones the "⋯" toggle opens a floating popup menu
  (absolute position, right-aligned, Popper flips) instead of expanding inline
  inside the card. `data-bs-display="static"` is removed.
- Sessions: new pure `util/browser-label.js#browserLabel(userAgent)` shows a
  short friendly name (`Chrome on Android`, `Firefox on Linux`, ...); full
  user-agent remains in `title` and in the revoke/forget modals. The
  "This browser" badge sits on its own line without clipping.
- Keep every existing DOM id, `data-*` hook, route, API call and record
  payload unchanged. No new dependency, no build step.
- Bump to `0.5.0` and add a `CHANGELOG.md` entry (`032`).

## Non-goals

- No API, server schema, migration, record payload version, storage key,
  import, report calculation or tagging-rule logic change.
- No long-press gesture, swipe action, drag-and-drop or custom touch context
  menu.
- No change to the desktop (`≥ 768px`) table layout beyond: Count removed
  from the Months table, footer links moved to the account menu, friendly
  browser label in sessions, row-menu wrapper (CSS-transparent), selected-row
  highlight and row click-to-select.
- No change to auth pages (`#auth-footer-links` stays at the bottom-right of
  `.auth-panel`; `#app-nav` does not exist while signed out).
- Import header-candidate and preview tables stay `.table-responsive`
  horizontally scrollable (never `app-stack-table`).
- No re-apply/simulate/rule-lock changes (`037` owns those when implemented;
  its bulk-tags button/modal must follow the same mobile conventions when it
  lands).

## User stories & flows

- As a phone user, I see six clean icons in the bottom bar and no truncated
  text; assistive tech and long-press still get the tab names.
- As a phone user, each transaction/tag/rule/redaction rule/session/passkey is
  a compact card: the important value first (transaction title + amount; tag
  name + usage; rule tag + match; browser name), supporting details muted
  below, and "⋯" at the top-right.
- As a phone user, tapping "⋯" opens a small popup menu over the list (not
  pushing the card taller); picking an action runs it and closes the popup.
- As any user on transactions, clicking anywhere on a transaction row toggles
  its selection for the bulk toolbar; the checkbox still works (and stays
  visible on wider screens; on stacked cards it is hidden).
- As a user, selecting several transactions is easy on desktop and phone.
- As a user on any screen, What's new, About and the GitHub source link are
  under my account menu; on login/join they stay bottom-right of the auth
  panel.
- As a user reviewing sessions, I read `Chrome on Android` instead of a raw
  user agent string; hovering shows the full string; "This browser" wraps on
  its own line.

## Domain model

No entity/field change. Client view-model and pure-util additions:

| Where | Field / export | Type | Notes |
| ----- | -------------- | ---- | ----- |
| `js/util/browser-label.js` | `browserLabel(userAgent)` | `(string) => string` | Pure, no dependencies; see §Friendly browser label |
| `views/settings.js` sessions model | `browserLabel` | string | Friendly name from the raw `userAgent`; raw `userAgent` stays for `title` and modal copy |
| `views/tags.js` tags model | `statsLabel` | string | `"1 transaction · 0 rules"` / `"3 transactions · 2 rules"` (singular/plural) used by the tags compact card subline |
| `views/reports.js` months model | `transactionCount` | number | Kept (used for `empty`); no longer rendered as a Count cell/row |

## API contract

No changes. No new endpoint, `api.*` method, request/response shape, error
code or storage key.

## CSV import

No parsing/import change. The import preview and header-candidate tables keep
`.table-responsive` horizontal scrolling and **do not** carry
`app-stack-table`.

## Tagging rule engine

No logic change. Rules rows use the compact card + popup row menu; `Move up`
and `Move down` keep their `disabled` state at global first/last inside the
menu. When `037` lands its bulk-tags button/modal keeps the `036`/`038` mobile
conventions (44px targets, full-screen scrollable modal).

## Reporting

- **Months card, both layouts:** remove the Count row from
  `partials/month-table.hbs` (`tr[data-metric]` are now exactly `expense`,
  `income`, `net`) and the Count column from `partials/month-rows.hbs`
  (columns `Month`, `Expenses`, `Income`, `Net`; four cells per
  `tr[data-month-row]`). Figures are byte-identical to today's
  `expenseDisplay`, `incomeDisplay`, `netDisplay`; click-through via
  `button.app-month-link[data-month]`, in-place swap at 768px and empty-year
  hiding stay unchanged (`036`).
- Monthly report unchanged.

## UI spec

### Breakpoints

| Name | Query | Shell | Tables | Row actions | Modals | Charts |
| ---- | ----- | ----- | ------ | ----------- | ------ | ------ |
| phone | `(max-width: 575.98px)` | fixed bottom tab bar, **icons only** | compact cards | "⋯" toggle → floating **popup** menu | full-screen scrollable | tall 220px / doughnut 180px |
| narrow | `576px–767.98px` | 64px left rail | compact cards | icon buttons inline | default | unchanged |
| compact | `768px–991.98px` | 248px sidebar | table | icon buttons inline | default | unchanged |
| desktop | `≥ 992px` | 248px sidebar | table | text buttons inline | default | unchanged |

Footer links are in the account dropdown at **every** width. The selectable
transactions row click works at every width.

### New / changed files

| File | Change |
| ---- | ------ |
| `src/client/css/app.css` | Phone icon-only bar; compact `.app-stack-table` card rules replacing the `data-label` `::before` system; per-table grids; `.app-row-selected`; `.app-col-select` hidden narrow; phone popup `.app-row-menu-list`; base `.app-account-footer-item` rules; remove sidebar footer-link blocks; remove obsolete 036 rules |
| `src/client/js/util/browser-label.js` | **New.** Pure friendly browser/OS label |
| `src/client/js/util/viewport.js` | Unchanged |
| `src/client/js/components/shell-layout.js` | **Deleted** (footer links render directly in the topbar template) |
| `src/client/js/router.js` | Remove `shell-layout` import/start/stop/sync; close the account dropdown after clicking a footer-link item; keep `footerLinksTpl` import for the partial |
| `src/client/js/views/transactions.js` | Row click/tap toggles selection at every width; `app-row-selected` class; ignores interactive targets |
| `src/client/js/views/tags.js` | Add `statsLabel`; rowActions wiring unchanged |
| `src/client/js/views/settings.js` | Add `browserLabel` to sessions view model |
| `src/client/js/views/rules.js`, `privacy.js`, `components/transaction-actions.js` | Row menu unchanged except templates/CSS; keep `rowActions.wire` |
| `src/client/templates/partials/app-nav.hbs` | Remove the `{{> footer-links ...}}` line |
| `src/client/templates/partials/app-topbar.hbs` | Add `<li class="app-account-footer-item">{{> footer-links prefix="nav" sourceId="nav-source-link"}}</li>` as the last child of `.dropdown-menu` |
| `src/client/templates/partials/month-table.hbs` | Remove `data-metric="count"` row |
| `src/client/templates/partials/month-rows.hbs` | Remove Count `<th>` and `<td>` |
| `src/client/templates/transactions-list.hbs` | Table class `app-selectable-table`; add `app-cell-date/title/amount/tags` classes; remove `data-bs-display="static"` |
| `src/client/templates/partials/transactions-table.hbs` | Add `app-cell-date/title/amount/tags` classes; remove `data-bs-display="static"` |
| `src/client/templates/tags-list.hbs` | `app-cell-name`, `app-cell-count` classes, hidden desktop subline `<td class="app-cell-sub">{{this.statsLabel}}</td>`, remove `data-bs-display="static"` |
| `src/client/templates/rules-list.hbs`, `privacy.hbs` | Add `app-cell-*` classes; remove `data-bs-display="static"` |
| `src/client/templates/settings.hbs` | Session browser shows `{{this.browserLabel}}` (title raw UA); add `app-cell-*` classes; remove `data-bs-display="static"` |
| `docs/style-guide.md`, `AGENTS.md`, `docs/requirements/003`, `006`, `007`, `024`, `031`, `035`, `036` | Amendment notes + updated mobile/footer/license/months conventions |
| `package.json`, `CHANGELOG.md` | `0.5.0` + user-facing entry (`032`) |
| Tests | See §Acceptance criteria and §Browser acceptance tests |

### 1. Months Count removal

- `partials/month-table.hbs`: remove `<tr data-metric="count">…</tr>`. Body
  rows are `expense`, `income`, `net` in that order; `th[scope="row"]` labels
  `Expenses`, `Income`, `Net`.
- `partials/month-rows.hbs`: remove Count from `thead` and each row; four
  header ths (`Month`, `Expenses`, `Income`, `Net` text-end for the last
  three) and four cells per month row (month `th` + three `td`).
- `views/reports.js` view model keeps `transactionCount` (only used for
  `empty`); no other logic change.
- Update report tests: `reports.ui.test.js` metric list/headers/removed count
  assertion; `mobile.ui.test.js` month-rows cells; `tests/mobileLayout.test.js`
  static checks.

### 2. Footer links in the account menu at every width

**Templates**

`partials/app-nav.hbs` ends after `</nav>` (no footer-links include).
`partials/app-topbar.hbs` account dropdown:

```hbs
<ul class="dropdown-menu dropdown-menu-end">
  <li><button type="button" class="dropdown-item" id="nav-settings-link">Settings</button></li>
  <li><button type="button" class="dropdown-item" id="logout-button">Log out</button></li>
  <li class="app-account-footer-item">{{> footer-links prefix="nav" sourceId="nav-source-link"}}</li>
</ul>
```

The ids stay `#nav-footer-links`, `#nav-whats-new`, `#nav-about`,
`#nav-source-link`; order What's new, About, GitHub source. There is exactly
one `#nav-footer-links` in the document.

**Router** (`js/router.js`)

- Remove the `./components/shell-layout` dependency, `shellLayout.sync()` call
  in `renderChrome()`, and the `shellLayout.start()`/unsubscribe logic in
  `startWatcher()`/`stopWatcher()`.
- Keep the `hbs!templates/partials/footer-links` dependency (the topbar and
  auth templates use the partial).
- In `renderChrome()` (authenticated topbar) add a click listener on
  `#app-topbar .dropdown-menu` that calls `closeAccountMenu()` when the click
  target is inside `.app-account-footer-item` (`#nav-whats-new`, `#nav-about`,
  `#nav-source-link`). The modal/link handlers still run (delegated handlers
  in `components/about.js` / `components/whats-new.js` read ids at click
  time; moving the buttons into the template keeps those ids).
- `shell-layout.js` is deleted; no other file imports it.

**CSS**

Delete the two existing sidebar footer-link blocks
(`.app-sidebar-host > .app-footer-links, #nav-footer-links` in base CSS and in
the `≤ 767.98px` rail block) and the phone-only `.app-account-footer-item`
rules; add base rules (all widths):

```css
.app-account-footer-item {
  margin-top: 0.25rem;
  padding-top: 0.25rem;
  border-top: 1px solid var(--buu-border);
}

.app-account-footer-item #nav-footer-links {
  margin: 0;
  align-self: auto;
  justify-content: flex-start;
  padding: 0.15rem 0.35rem;
}

.app-account-footer-item .app-footer-icon,
.app-account-footer-item .app-source-link {
  width: 44px;
  height: 44px;
}
```

Keep `.app-footer-links`, `.app-footer-icon`, `.app-source-link` global rules
(36px) and the `.auth-panel > .app-footer-links, #auth-footer-links` rules
unchanged. The `.dropdown-menu` must be wide enough for the three 44px icons
(they are an icon-only row inside the menu item).

### 3. Phone bottom bar is icon-only

In the `@media (max-width: 575.98px)` block replace the 036
`.app-nav-label` rule with `display: none;`. Keep `.app-nav-link` centered
column layout (`min-height: 48px`, `padding: 0.35rem 0.25rem`, `gap: 0`),
active accent background, and the template's `aria-label`, `title`,
`aria-current="page"`. `.app-nav-label` remains in the DOM for tests and
screen-reader fallback; no text is visible on the phone bar. Existing
`.app-shell` bottom padding (`calc(72px + env(safe-area-inset-bottom))`) and
`#toast-container` offset stay.

### 4. Compact stacked cards (`≤ 767.98px`)

All list tables keep the same `<table>` DOM with class `app-stack-table`,
`thead`, `body` rows, `data-label` attributes on data cells, and all existing
ids/`data-*` hooks. At `≤ 767.98px` the `::before` label/value system from
`036` is **removed** (`content: none`; no uppercase labels). Rows become CSS
grid cards with per-table grids below.

**Generic CSS (inside `@media (max-width: 767.98px)`; replaces the 036 card
block):**

```css
.app-stack-table,
.app-stack-table tbody,
.app-stack-table tr,
.app-stack-table td { display: block; width: auto; }

.app-stack-table thead { display: none; }

.app-stack-table tbody tr {
  display: grid;
  align-items: start;
  column-gap: 0.5rem;
  row-gap: 0.12rem;
  border: 1px solid var(--buu-border);
  border-radius: var(--buu-radius-field);
  background-color: var(--buu-surface);
  padding: 0.65rem 0.75rem;
  margin-bottom: 0.55rem;
}

.app-stack-table tbody tr:last-child { margin-bottom: 0; }
.app-stack-table.table-hover > tbody > tr:hover > * { background-color: transparent !important; }

.app-stack-table tbody td {
  border: none;
  padding: 0;
  min-width: 0;
  text-align: left;
  overflow-wrap: anywhere;
}

.app-stack-table tbody td::before { content: none; }

.app-stack-table tbody td.app-col-actions {
  justify-self: end;
  align-self: start;
}

.app-stack-table tbody td.app-col-actions .app-row-menu { width: auto; }

.app-stack-table tbody tr:has(> td[colspan]) {
  display: block;
  border: none;
  background-color: transparent;
  padding: 0.75rem 0;
  text-align: center;
}

.app-stack-table tbody td[colspan] { text-align: center; }
```

**Transactions** (`transactions-list.hbs` and
`partials/transactions-table.hbs`): add classes `app-cell-date`,
`app-cell-title`, `app-cell-amount`, `app-cell-tags` to the existing cells.

```css
.app-stack-table tbody td.app-col-select { display: none; }

.app-stack-table tbody tr[data-transaction-id] {
  grid-template-columns: minmax(0, 1fr) auto 44px;
  grid-template-areas:
    "title amount actions"
    "date date actions"
    "tags tags actions";
}

.app-stack-table tbody tr[data-transaction-id] .app-cell-title {
  grid-area: title; font-weight: 600; line-height: 1.3;
}
.app-stack-table tbody tr[data-transaction-id] .app-cell-amount {
  grid-area: amount; text-align: right; font-weight: 600; white-space: nowrap;
}
.app-stack-table tbody tr[data-transaction-id] .app-cell-date {
  grid-area: date; color: var(--buu-muted); font-size: 0.8rem;
}
.app-stack-table tbody tr[data-transaction-id] .app-cell-tags {
  grid-area: tags; display: flex; flex-wrap: wrap; gap: 0.25rem;
}
.app-stack-table tbody tr[data-transaction-id] .app-col-actions { grid-area: actions; }
```

**Tags** (`tags-list.hbs`): add `app-cell-name` to the Name cell,
`app-cell-count` to both count cells, and a new cell after them:
`<td class="app-cell-sub">{{this.statsLabel}}</td>` (no `data-label`). Base CSS
`.app-cell-sub { display: none; }` keeps desktop unchanged (the hidden cell
collapses; empty-row `colspan` stays 5). `views/tags.js` adds `statsLabel`:
`"<n> transaction(s) · <m> rule(s)"` with proper singular/plural.

```css
.app-stack-table tbody tr[data-tag-id] {
  grid-template-columns: auto minmax(0, 1fr) 44px;
  grid-template-areas:
    "color name actions"
    "color sub actions";
  column-gap: 0.6rem;
}
.app-stack-table tbody tr[data-tag-id] .app-col-color { grid-area: color; align-self: start; padding-top: 0.2rem; }
.app-stack-table tbody tr[data-tag-id] .app-cell-name { grid-area: name; font-weight: 600; }
.app-stack-table tbody tr[data-tag-id] .app-cell-sub {
  grid-area: sub; display: block; color: var(--buu-muted); font-size: 0.8rem;
}
.app-stack-table tbody tr[data-tag-id] .app-cell-count { display: none; }
.app-stack-table tbody tr[data-tag-id] .app-col-actions { grid-area: actions; }
```

**Tagging rules** (`rules-list.hbs`): add `app-cell-tag`, `app-cell-match`,
`app-cell-pattern`, `app-cell-enabled`.

```css
.app-stack-table tbody tr[data-rule-id] {
  grid-template-columns: auto minmax(0, 1fr) auto 44px;
  grid-template-areas:
    "tag match enabled actions"
    "pattern pattern pattern actions";
  align-items: center;
  row-gap: 0.25rem;
}
.app-stack-table tbody tr[data-rule-id] .app-cell-tag { grid-area: tag; }
.app-stack-table tbody tr[data-rule-id] .app-cell-match { grid-area: match; font-size: 0.78rem; }
.app-stack-table tbody tr[data-rule-id] .app-cell-pattern { grid-area: pattern; color: var(--buu-muted); font-size: 0.78rem; }
.app-stack-table tbody tr[data-rule-id] .app-cell-enabled { grid-area: enabled; }
.app-stack-table tbody tr[data-rule-id] .app-cell-enabled .form-check {
  display: flex; align-items: center; justify-content: flex-end;
  min-width: 44px; min-height: 44px; margin: 0;
}
.app-stack-table tbody tr[data-rule-id] .app-col-actions { grid-area: actions; }
```

**Redaction rules** (`privacy.hbs`): add `app-cell-match`, `app-cell-pattern`,
`app-cell-replacement`.

```css
.app-stack-table tbody tr[data-redaction-rule-id] {
  grid-template-columns: auto minmax(0, 1fr) 44px;
  grid-template-areas:
    "match pattern actions"
    "replacement replacement actions";
  align-items: center;
  row-gap: 0.25rem;
}
.app-stack-table tbody tr[data-redaction-rule-id] .app-cell-match { grid-area: match; font-size: 0.78rem; }
.app-stack-table tbody tr[data-redaction-rule-id] .app-cell-pattern { grid-area: pattern; }
.app-stack-table tbody tr[data-redaction-rule-id] .app-cell-replacement { grid-area: replacement; color: var(--buu-muted); font-size: 0.8rem; }
.app-stack-table tbody tr[data-redaction-rule-id] .app-cell-replacement::before { content: "→ "; }
.app-stack-table tbody tr[data-redaction-rule-id] .app-col-actions { grid-area: actions; }
```

**Sessions** (`settings.hbs` `#sessions-table`): add
`app-cell-session-browser`, `app-cell-signed-in`, `app-cell-last-active`.
Browser cell text becomes `{{this.browserLabel}}` (title stays
`{{this.userAgent}}`); the badge stays `#current-session-badge`.

```css
.app-stack-table tbody tr[data-session-id] {
  grid-template-columns: minmax(0, 1fr) 44px;
  grid-template-areas:
    "browser actions"
    "signed actions"
    "active actions";
}
.app-stack-table tbody tr[data-session-id] .app-cell-session-browser { grid-area: browser; font-weight: 600; }
.app-stack-table tbody tr[data-session-id] .app-cell-session-browser .app-session-badge {
  display: inline-block; margin: 0.25rem 0 0; white-space: nowrap;
}
.app-stack-table tbody tr[data-session-id] .app-cell-signed-in {
  grid-area: signed; color: var(--buu-muted); font-size: 0.78rem; white-space: normal;
}
.app-stack-table tbody tr[data-session-id] .app-cell-last-active {
  grid-area: active; color: var(--buu-muted); font-size: 0.78rem; white-space: normal;
}
.app-stack-table tbody tr[data-session-id] .app-cell-signed-in::before,
.app-stack-table tbody tr[data-session-id] .app-cell-last-active::before {
  content: attr(data-label) ": "; font-weight: 600;
}
.app-stack-table tbody tr[data-session-id] .app-col-actions { grid-area: actions; }
```

**Passkeys** (`settings.hbs` `#passkeys-table`): add
`app-cell-passkey-name`, `app-cell-passkey-added`, `app-cell-passkey-used`.

```css
.app-stack-table tbody tr[data-passkey-id] {
  grid-template-columns: minmax(0, 1fr) 44px;
  grid-template-areas:
    "name actions"
    "added actions"
    "used actions";
}
.app-stack-table tbody tr[data-passkey-id] .app-cell-passkey-name { grid-area: name; font-weight: 600; }
.app-stack-table tbody tr[data-passkey-id] .app-cell-passkey-added {
  grid-area: added; color: var(--buu-muted); font-size: 0.78rem; white-space: normal;
}
.app-stack-table tbody tr[data-passkey-id] .app-cell-passkey-used {
  grid-area: used; color: var(--buu-muted); font-size: 0.78rem; white-space: normal;
}
.app-stack-table tbody tr[data-passkey-id] .app-cell-passkey-added::before,
.app-stack-table tbody tr[data-passkey-id] .app-cell-passkey-used::before {
  content: attr(data-label) ": "; font-weight: 600;
}
.app-stack-table tbody tr[data-passkey-id] .app-col-actions { grid-area: actions; }
```

### 5. Transaction row click/tap selection (all widths)

- `transactions-list.hbs` table gets an extra class `app-selectable-table`
  (monthly `partials/transactions-table.hbs` does not).
- CSS:
  - all widths: `.app-selectable-table tbody tr[data-transaction-id] { cursor: pointer; }`
    and `.app-stack-table tbody tr.app-row-selected > td { background-color: var(--buu-accent-soft) !important; }`
    (declare after the `.table-hover` rule so selected wins over hover).
  - `≤ 767.98px`: `.app-stack-table tbody td.app-col-select { display: none; }`
    and `.app-stack-table tbody tr.app-row-selected { border-color: var(--buu-accent); background-color: var(--buu-accent-soft); }`.
- JS `views/transactions.js`:
  - Add `../util/viewport` dependency only if still needed; row clicks work
    at **all** widths (no width gate). In `bindListEvents()`, after the
    checkbox listeners, attach a click listener to
    `el.querySelector('table.app-selectable-table tbody')` (fresh DOM per
    render, so no duplicate handlers).
  - On click: find `tr[data-transaction-id]` from `event.target`; ignore when
    the target is inside `button, a, input, label, select, textarea,
    .app-row-menu, [data-bs-toggle]` (so the checkbox, row menu toggle, menu
    items and any link/button keep their own behavior). Otherwise toggle the
    id in `state.selected`, set `checkbox.checked = state.selected.has(id)`
    and call `updateSelectionUi()`.
  - `updateSelectionUi()` also toggles `app-row-selected` on every
    `tr[data-transaction-id]` in the list based on `state.selected`
    (in addition to existing checkbox/bulk-button/select-all updates).
  - Clicking the visible checkbox at `≥ 768px` keeps the existing `change`
    handler; the row listener ignores `input` targets so it never
    double-toggles.
  - Monthly report transaction rows (`partials/transactions-table.hbs`) have
    no selection: clicking them does nothing.

### 6. Phone row menu is a popup

- Remove `data-bs-display="static"` from every `.app-row-menu-toggle`
  (`transactions-list.hbs`, `partials/transactions-table.hbs`,
  `tags-list.hbs`, `rules-list.hbs`, `privacy.hbs`, `settings.hbs` sessions
  and passkeys). Keep `data-bs-toggle="dropdown"`, `aria-expanded="false"`,
  `aria-label` and `title`.
- Keep the transparent inline scaffold for `≥ 576px` (unchanged icon-only
  576–991.98 and text `≥ 992px`).
- At `≤ 575.98px` replace the inline-expansion rules with a floating popup:

```css
@media (max-width: 575.98px) {
  .app-row-menu-toggle {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 44px; min-height: 44px; padding: 0;
  }
  .app-row-menu .app-row-menu-list {
    display: none;
    position: absolute;
    width: max-content;
    min-width: 11rem;
    max-width: min(16rem, calc(100vw - 16px));
    padding: 0.35rem;
    margin: 0;
    border: 1px solid var(--buu-border);
    border-radius: var(--buu-radius-field);
    background-color: var(--buu-surface);
    box-shadow: var(--buu-shadow-pop);
    z-index: 1040;
  }
  .app-row-menu .app-row-menu-list.show { display: block; }
  .app-row-menu-list .btn-group { flex-direction: column; align-items: stretch; gap: 0.15rem; width: 100%; }
  .app-row-menu-list .btn {
    display: flex; align-items: center; justify-content: flex-start; gap: 0.5rem;
    width: 100%; min-height: 44px; padding: 0.45rem 0.6rem; text-align: left;
    border: 0; background: transparent; color: var(--buu-ink);
  }
  .app-row-menu-list .btn:hover,
  .app-row-menu-list .btn:focus-visible { background-color: var(--buu-surface-hover); }
  .app-row-menu-list .btn-outline-danger { color: var(--buu-danger); }
  .app-row-menu-list .btn-outline-danger:hover,
  .app-row-menu-list .btn-outline-danger:focus-visible { background-color: var(--buu-danger-soft); }
  .app-row-menu-list .btn:disabled { opacity: 0.5; }
  .app-row-menu-list .app-action-icon { display: inline-block; }
  .app-row-menu-list .app-action-label {
    position: static; width: auto; height: auto; margin: 0;
    overflow: visible; clip: auto; white-space: normal;
  }
}
```

Notes: `data-bs-display="static"` removal lets Bootstrap/Popper position the
popup (`position: absolute`, flipping above/left near edges); `z-index: 1040`
keeps it above the sticky topbar (1020) and bottom bar (1030). Existing
`.btn-group > .btn` app.css overrides (`!important` radius/margins) must be
neutralised inside `.app-row-menu-list` so popup items are borderless rows
(override with matching specificity + `!important` where needed).
`components/row-actions.js` stays as is (closes via `Dropdown.getInstance` +
removing `.show`/`aria-expanded`). Disabled buttons stay `disabled` and are
muted.

### 7. Friendly browser label & devices/sessions

New AMD module `src/client/js/util/browser-label.js`:

```js
define(function () {
  'use strict';
  function browserLabel(userAgent) { /* pure mapping below */ }
  return { browserLabel: browserLabel };
});
```

Rules (case-insensitive unless noted):

- **Browser** (first match): `Edg/` or `Edge/` → `Edge`; `OPR/` or `Opera` →
  `Opera`; `FxiOS/` or `Firefox/` → `Firefox`; `SamsungBrowser/` →
  `Samsung Internet`; `CriOS/` or `Chrome/` or `Chromium/` → `Chrome`;
  `Safari/` → `Safari`; else `null`. (`SamsungBrowser/` must be checked
  before `Chrome/` because Samsung Internet UAs also contain `Chrome/`.)
- **OS** (first match): `Android` → `Android`; `iPhone|iPad|iPod` → `iOS`;
  `Windows` → `Windows`; `CrOS` → `ChromeOS`; `Mac OS X|Macintosh` → `macOS`;
  `Linux` → `Linux`; else `null`.
- Output: both → `"<browser> on <os>"` (e.g. `Chrome on Android`,
  `Firefox on Linux`, `Safari on iOS`, `Edge on Windows`); browser only →
  browser; no browser → trimmed `userAgent`; empty → `'Unknown browser'`;
  fallback longer than 48 chars → first 47 chars + `'…'`.
- Used only in `views/settings.js` (`browserLabel` view field); raw
  `userAgent` stays in the `title` attribute and in
  `session-revoke-modal.hbs` / `session-forget-modal.hbs` (unchanged).
- `settings.hbs` browser cell:
  `<span class="app-session-agent" data-session-user-agent title="{{this.userAgent}}">{{this.browserLabel}}</span>`
  plus the existing `#current-session-badge` inside the cell; compact-card CSS
  puts the badge on its own line (`display: inline-block; margin-top: 0.25rem`).
- Update `tests/browser/settings.ui.test.js` (`[data-session-user-agent]`
  text now friendly; title raw; fixture `Mozilla/5.0 Other Browser` fallback
  unchanged), `tests/screens/scenes/account-settings.shot.js` +
  `tests/screens/shot.test.js` + spec `031` assertion
  (`Firefox on Linux` for the demo Firefox UA), and note README screenshots
  need regeneration by the user (Git LFS, `bun run shot --scene=all`).

### 8. Kept from 036 (unchanged)

- Sticky topbar, full-screen scrollable modals on every `.modal-dialog`,
  filter toolbar stacking, touch targets, pagination, toast offset, auth
  panel padding, chart height classes (`report-chart--tall` 300/220px,
  `report-chart--doughnut` 220/180px), month rows swap at 768px, reduced
  motion, safe-area insets, dark tokens.
- `.app-brand` hidden and six nav items on the phone bottom bar.

### Accessibility

- Phone nav links keep `aria-label`/`title` and `aria-current="page"`; labels
  hidden only visually (in DOM).
- Row menu toggles keep `aria-label` (`Transaction actions`, …), `title`,
  and Bootstrap-managed `aria-expanded`; popup items keep icon + label text
  and 44px height.
- Compact cards keep table semantics and `thead` in the DOM (visually hidden
  at `≤ 767.98px`); `data-label` stays on cells (used by the CSS-generated
  inline date prefixes and available to assistive tech).
- Selectable transaction rows: the visible checkbox remains the keyboard
  control at `≥ 768px`; no new keyboard shortcut is invented. Selected rows
  get `app-row-selected` (accent background + border), never color alone.
- Decorative icons stay `aria-hidden="true" focusable="false"`.

## Edge cases

- **320px phone:** six icon-only bottom tabs fit; compact cards never
  overflow (min-width 0, `overflow-wrap: anywhere`); row popup max-width
  `calc(100vw - 16px)`.
- **Widths crossing 575.98 / 767.98 / 991.98 while mounted:** footer links
  stay in the account menu (no DOM move); compact ↔ table layout switches via
  CSS only (no remount); months card swaps table ↔ rows in place; selected
  row class persists.
- **Row click on a selected row:** toggles off; clicking the checkbox (which
  is a child input) toggles once via its own handler and does not bubble into
  the row handler.
- **Disabled menu items:** muted, remain disabled, do not close the popup
  (no action fires).
- **Popup near the bottom/right edge:** Popper flips above/left; popup stays
  in the viewport; row card height does not change when it opens.
- **Long titles/patterns/user agents:** wrap (`overflow-wrap: anywhere`);
  friendly browser label falls back to a 48-char truncated UA; full UA in
  `title`.
- **Empty lists:** `td[colspan]` rows render centred, borderless, with no
  label; the hidden tags subline cell is not added to empty rows.
- **Auth pages:** no `#app-nav`/account menu; `#auth-footer-links` stays
  bottom-right of `.auth-panel`; footer buttons still open What's new/About.
- **Route change signed in:** topbar re-renders with `#nav-footer-links`
  inside its dropdown; one instance; old listeners are on the document
  (about/whats-new) so the new buttons work.
- **Dark theme / reduced motion:** all new colors use `--buu-*` tokens; no new
  animation.
- **Import preview:** still the only horizontally scrolling table.

## Acceptance criteria

### Static / unit

- [ ] `[unit]` Given `app.css`, then the `@media (max-width: 575.98px)` block
      hides `.app-nav-label` (`display: none`), styles
      `.app-row-menu .app-row-menu-list` as a popup (`display: none`,
      `position: absolute`, `.show { display: block }`, `box-shadow`), keeps
      `.app-row-menu-toggle` 44×44, defines `.app-col-select { display: none }`,
      and keeps chart heights, modal fullscreen and toast offset rules.
- [ ] `[unit]` Given `app.css`, then the `@media (max-width: 767.98px)` block
      defines the `.app-stack-table` compact grid card rules (tr grid/border,
      thead hidden, `td::before { content: none }`), `.app-row-selected`
      rules, and per-table grid rules for transactions, tags, rules,
      redaction rules, sessions and passkeys; it contains **no**
      `td::before { content: attr(data-label)` rule.
- [ ] `[unit]` Given `app.css`, then `.app-account-footer-item` and its
      `#nav-footer-links` / 44px icon rules are base (all-widths) rules, the
      sidebar `.app-sidebar-host > .app-footer-links, #nav-footer-links`
      blocks are gone, and `--buu-rail-width: 64px` is unchanged.
- [ ] `[unit]` Given `partials/month-table.hbs` and
      `partials/month-rows.hbs`, then the desktop table has `tr[data-metric]`
      only for `expense`, `income`, `net` (headers Expenses/Income/Net), and
      the month-rows table has four columns (Month, Expenses, Income, Net) and
      no `Count` / `transactionCount` text.
- [ ] `[unit]` Given every template with `.modal-dialog`, then each still has
      `modal-fullscreen-sm-down` and `modal-dialog-scrollable` (no regression).
- [ ] `[unit]` Given `partials/app-nav.hbs` and `partials/app-topbar.hbs`,
      then `app-nav` does not contain `footer-links` and `app-topbar` ends its
      `.dropdown-menu` with
      `<li class="app-account-footer-item">{{> footer-links prefix="nav" sourceId="nav-source-link"}}</li>`
      after `#nav-settings-link` and `#logout-button`; `components/shell-layout.js`
      does not exist and is not referenced by `router.js`.
- [ ] `[unit]` Given every `.app-row-menu-toggle` across list templates, then
      it has `data-bs-toggle="dropdown"`, no `data-bs-display="static"`, and
      keeps `aria-label`, `title`, and the single `.btn-group.btn-group-sm`
      with the pre-038 labels/icons/disabled conditions.
- [ ] `[unit]` Given the list templates, then transactions cells carry
      `app-cell-date/title/amount/tags` and `transactions-list.hbs` has
      `app-selectable-table`; tags cells carry `app-cell-name/app-cell-count`
      plus `<td class="app-cell-sub">{{this.statsLabel}}</td>`; rules carry
      `app-cell-tag/match/pattern/enabled`; redaction carries
      `app-cell-match/pattern/replacement`; sessions carry
      `app-cell-session-browser/signed-in/last-active` and render
      `{{this.browserLabel}}`; passkeys carry
      `app-cell-passkey-name/added/used`; empty-state rows have no
      `data-label`; import preview has no `app-stack-table`.
- [ ] `[unit]` Given `views/tags.js`, then `statsLabel` is
      `"1 transaction · 1 rule"`, `"2 transactions · 0 rules"` (singular/plural).
- [ ] `[unit]` Given `util/browser-label.js`, then:
      Android Chrome UA → `Chrome on Android`; Linux Firefox UA →
      `Firefox on Linux`; Windows Edge UA → `Edge on Windows`;
      macOS Safari UA → `Safari on macOS`; iPhone Safari UA → `Safari on iOS`;
      iPhone Chrome (`CriOS/`) UA → `Chrome on iOS`; Samsung Internet UA
      (`SamsungBrowser/... Chrome/...`) → `Samsung Internet on Android`;
      `''`/missing → `Unknown browser`; `Mozilla/5.0 Other Browser` unchanged;
      a 70-char unknown UA becomes 47 chars + `…`.
- [ ] `[unit]` Given `tests/license.test.js` (updated for 038), then it
      asserts the account-menu footer placement, the `#auth-footer-links`
      auth-panel rules and the `AGENTS.md` License section wording; no
      sidebar footer-link assertion remains.
- [ ] `[unit]` Given `app.css`, then `.app-row-menu-list` popup items override
      the `.btn-group > .btn` border/background (`border: 0; background:
      transparent` or equivalent) and `.app-selectable-table ... cursor:
      pointer` and `.app-row-selected` highlight rules exist.

### Browser (`tests/browser/`)

- [ ] `[browser]` Given `createEnv({ width: 1024, hash: '#/reports/2026' })`
      and width `390`, then there is exactly one `#nav-footer-links`, it is
      inside `#app-topbar .dropdown-menu > li.app-account-footer-item` (last
      child of the dropdown), never inside `#app-nav`, and contains
      `#nav-whats-new`, `#nav-about`, `#nav-source-link` in that order; the
      account menu still has `#nav-settings-link` and `#logout-button`.
- [ ] `[browser]` Given a width-1024 env, when `env.setViewportWidth(390)` and
      back to `1024`, then `#nav-footer-links` stays in the account menu
      (same node, one instance, no route change); route changes keep one
      `#nav-footer-links` in the new topbar dropdown.
- [ ] `[browser]` Given the signed-in shell at any width, when clicking
      `#nav-about` inside the account dropdown, then the dropdown loses
      `.show`/`aria-expanded="false"` and `#about-modal` opens; clicking
      `#nav-whats-new` opens the What's new modal; `#/login` at width 390
      keeps `#auth-footer-links` as the last child of `.auth-panel`.
- [ ] `[browser]` Given `#/reports/2026` with months data, then at width 1024
      `table.app-month-table tr[data-metric]` is exactly
      `['expense', 'income', 'net']` with row headers
      `['Expenses', 'Income', 'Net']` and no `Count`; at width 390
      `table.app-month-rows-table` has 4 header cells and every
      `tr[data-month-row]` has a month `th` + 3 `td` cells with the same
      figures (`$42.10`, `$0.00`, `−$42.10` for the fixture month); clicking
      a month still navigates to its monthly report; `#months-card` absent on
      an empty year at both widths.
- [ ] `[browser]` Given phone env at `#/transactions` and `#/rules`, then
      each row renders one `.app-row-menu` whose toggle has no
      `data-bs-display` attribute, plus the single `.btn-group.btn-group-sm`
      with unchanged `.app-action-label` texts and icons; `#/tags`,
      `#/redaction`, `#/settings` sessions/passkeys follow the same markup
      and disabled states.
- [ ] `[browser]` Given an open row menu (list has `.show`) with the harness
      `Dropdown` stub returning `{ hide }`, when an action inside the menu is
      clicked, then `hide()` is called, `.show` is removed and the toggle's
      `aria-expanded` is `"false"`.
- [ ] `[browser]` Given a width-1024 env at `#/transactions` with rows, when
      clicking a row's title/date cell, then its checkbox becomes checked,
      the row has class `app-row-selected`, `#bulk-delete-button` shows
      `Delete selected (1)`; clicking the row again deselects it; clicking
      the checkbox itself toggles exactly once (not twice); clicking
      `.app-row-menu-toggle` or an action button does not toggle selection.
- [ ] `[browser]` Given a width-390 env at `#/transactions`, then row click
      toggles selection the same way (`app-row-selected`, bulk button count);
      the checkbox input still exists in `td.app-col-select`; at width 1024
      `td.app-col-select` exists and is not hidden.
- [ ] `[browser]` Given the monthly report transactions table, then clicking
      a row does not change any selection state (no checkboxes or bulk
      button there).
- [ ] `[browser]` Given a width-390 env on `#/settings` with sessions,
      then `[data-session-user-agent]` text equals `browserLabel` for the
      fixture UA (not the raw UA), its `title` attribute is the raw UA, and
      `#current-session-badge` exists only on the current row; the revoke
      modal still shows the raw UA.
- [ ] `[browser]` Given the list views at width 390, then each table has
      `app-stack-table` plus the per-table cell classes from §4 (transactions:
      `app-cell-title/amount/date/tags`; tags: `app-cell-name`,
      `app-cell-sub` with `statsLabel`, `app-cell-count`; rules:
      `app-cell-tag/match/pattern/enabled`; redaction:
      `app-cell-match/pattern/replacement`; sessions:
      `app-cell-session-browser/signed-in/last-active`; passkeys:
      `app-cell-passkey-name/added/used`); empty-state rows have no cell
      classes or `data-label`; the import preview table has no
      `app-stack-table`.
- [ ] `[browser]` Given the phone env at `#/reports/2026` and
      `#/reports/2026/3`, then chart wrappers still have
      `report-chart--tall`/`--doughnut`, no inline height, and stable
      wrapper identity on live updates (existing tests).
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: the bottom bar
      (`#app-nav`) is fixed at the bottom and visible; `.app-nav-label`
      elements are not visible (`display: none` or zero-size) while all six
      `.app-nav-link` elements remain and expose `aria-label`/`title`
      (`Overview`, `Transactions`, `Import`, `Tags`, `Rules`, `Redaction`);
      `.app-shell` bottom padding clears the bar; no page-level horizontal
      overflow on `#/reports/2026`, `#/reports/2026/3`, `#/transactions`,
      `#/tags`, `#/rules`, `#/redaction`, `#/settings` and `#/import`.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: transactions, tags
      and rules rows render as grid cards (`tbody tr` computed `display: grid`,
      `thead` hidden, `td::before` content `none`), the month card shows
      `table.app-month-rows-table` with 4 columns and 12 rows, the "⋯" toggle
      is visible with a ≥ 44×44 box, opening it shows a popup
      (`.app-row-menu-list.show` with computed `position: absolute`) that is
      inside the viewport and does not increase the row card height, and each
      menu item is ≥ 44px tall.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/transactions`:
      the checkbox cell is not visible, tapping a row card selects it
      (`app-row-selected`, `#bulk-delete-button` enabled and showing `(1)`);
      at 1280×800 the checkbox is visible and clicking a row also selects it.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/reports/2026`:
      filter controls span the card width (within 2px), chart wrapper heights
      are 220px/180px and canvas pixel height matches; at 1280×800 the
      account dropdown contains `#nav-footer-links` with three 44px footer
      icons and `#app-nav` contains no footer links; opening the New tag modal
      fills the viewport and scrolls; a toast sits above the bottom bar.
- [ ] `[e2e]` Given scenario `mobile-layout` at 576×800, 768×900 and
      1280×800: the tier switches stay as in 036 (rail / table with visible
      header / desktop table); at 768 and 1280 row buttons are icon-only at
      768 and text at 1280; the phone menu toggle is hidden at both; the
      sidebar/rail has no footer links at any width.
- [ ] `[e2e]` Given `bun run e2e` (Firefox, full suite), then every
      non-Chromium scenario passes (passkey scenarios report `SKIP`); no
      scenario times out with `#whats-new-modal` open; `mobile-layout` and
      `layout-shell` pass.
- [ ] `[browser-manual]` Given a real phone browser: bottom bar keyboard /
      safe-area behaviour and compact card readability.

### Browser acceptance tests

- Update `tests/browser/mobile.ui.test.js` for all changed `[browser]`
  criteria above (footer links all widths, month rows 4 columns / no count,
  compact cell classes, popup menu without `data-bs-display`, row selection at
  both widths, sessions friendly label, nav label markup).
- Update `tests/mobileLayout.test.js` static checks to §Acceptance criteria.
- Update existing tests affected by the intentional changes:
  `tests/browser/reports.ui.test.js` (months metrics/headers/count),
  `tests/browser/settings.ui.test.js` & `tests/browser/account-settings.ui.test.js`
  (friendly browser label; raw UA in `title`/modals),
  `tests/browser/license.ui.test.js`, `tests/browser/about.ui.test.js`,
  `tests/browser/release-notes.ui.test.js` (footer links in account menu;
  dropdown closes on footer click), `tests/browser/ui-refresh.ui.test.js`
  (months rows if asserted), `tests/license.test.js` (account-menu footer
  convention), `tests/release.test.js`, `tests/browser/release-notes.ui.test.js`,
  `tests/browser/about.ui.test.js` (version `0.5.0` / changelog releases),
  `tests/e2eHarness.test.js` (no new scenario id needed), `tests/screens/shot.test.js`
  + `tests/screens/scenes/account-settings.shot.js` (friendly Firefox label),
  `tests/browser/env.js` `Dropdown` stub stays.
- Update `tests/e2e/scenarios/mobile-layout.e2e.js` for the `[e2e]`
  criteria above (keep one scenario; screenshots at 390 yearly report and
  390 transactions).
- **E2E seed seen-release (`015`/`032`):** seeded e2e sessions have no
  `localStorage` `buujai.seenRelease.v1.<userId>` entry, so the automatic
  What's new modal opens on first render and its backdrop blocks `page.click`
  actions in unrelated scenarios (they time out after 30 s). Update
  `tests/e2e/lib/seed.js#seedSession` to register a context init script
  (after `seedAuth` gives `auth.userId`, read `package.json.version` or the
  latest `CHANGELOG.md` version) that sets
  `localStorage['buujai.seenRelease.v1.<userId>'] = <current version>` when
  absent. Scenarios that exercise the modal can override it in their own
  context; `mobile-layout`'s tolerant `dismissWhatsNew` helper still works
  when no modal opens. Amend `015` with this seed note. Full
  `bun run e2e` (Firefox) must pass all non-Chromium scenarios (passkey
  scenarios skip).
- Version-coupled updates for `0.5.0` (`032`).

## Task breakdown

1. **Docs & release**
   - Add `docs/requirements/038-mobile-layout-refinements.md`; add
     `## Amendments (038)` to `036`; amend `003`/`007` (Count removed),
     `024`/`035` (account-menu footer placement), `006`, `031`; update
     `AGENTS.md` (mobile conventions, License footer placement, harness notes)
     and `docs/style-guide.md` (§3 shell mobile, §4 row actions/tables,
     §7 responsive).
   - Bump `package.json` to `0.5.0` and add the `CHANGELOG.md` entry (`032`).
2. **Pure utils & view models**
   - Add `util/browser-label.js` (+ unit tests, including Samsung Internet
     before Chrome).
   - `views/settings.js`: `browserLabel` on sessions; `settings.hbs` browser
     cell text/title and compact classes.
   - `views/tags.js`: `statsLabel`; `tags-list.hbs` subline cell + classes.
3. **Shell & footer links**
   - `partials/app-nav.hbs` remove footer include; `partials/app-topbar.hbs`
     account menu item; delete `components/shell-layout.js`; update
     `router.js` (remove shell-layout, close account menu on footer click).
   - Move `.app-account-footer-item` CSS to base; remove sidebar footer CSS
     blocks; phone nav rules.
4. **Months & report templates**
   - Remove Count from `month-table.hbs` / `month-rows.hbs`; keep
     `transactionCount` for `empty`; update tests.
5. **Compact cards + popup menu**
   - Add cell classes across the six list templates; remove
     `data-bs-display="static"`; add compact grid CSS; selected-row CSS;
     replace phone inline-menu CSS with popup CSS.
6. **Transaction row selection**
   - `transactions-list.hbs` `app-selectable-table`; delegated row click
     toggling at all widths; `app-row-selected`; ignore interactive targets.
7. **Tests**
   - Update `tests/mobileLayout.test.js`, `tests/browser/mobile.ui.test.js`,
     affected existing suites, `tests/e2e/scenarios/mobile-layout.e2e.js`,
     screenshot/scene assertions.
   - Seed the seen-release key in `tests/e2e/lib/seed.js#seedSession` so the
     What's new modal does not block unrelated e2e scenarios.
   - Run `bun test`, full `bun run e2e`, and optionally
     `bun run shot -- --route='#/reports/2026' --viewport=390x844`
     plus `--route='#/transactions'` and a 1280 route for a visual check.

## Open questions

- None. User decisions: icon-only bottom bar on all phones; compact cards for
  all lists; tap/click row selection at all widths (checkbox kept on larger
  layouts, hidden on stacked cards); popup row menu from the "⋯" button (no
  long-press); friendly browser label in sessions; footer links in the
  account menu at all widths; Count removed from Months everywhere.
