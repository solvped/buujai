# Buujai style guide

> Owner: javascript-architect
> Status: living document — update it in the same change as any visual decision
> Canonical implementation: `docs/requirements/006-ui-refresh.md` and
> `src/client/css/app.css`. This guide is the quick, opinionated reference for
> writing new specs and views so they stay consistent with what already exists.

## 1. Principles

- **Calm finance workspace.** Light neutral canvas, white floating cards,
  generous spacing, one orange accent. No gradients or decoration except the
  auth hero.
- **Consistency beats novelty.** Reuse an existing pattern before inventing a
  new one. If a view needs a new pattern, define it here and in the spec first.
- **No fake data or dead controls.** Do not add widgets with no backing data
  (search, notifications, trend deltas, statuses, accounts) unless Buujai has
  the data and behaviour behind them.
- **DOM hooks are a contract.** Existing ids (`#report-year`, `#bulk-delete-button`,
  …) and `data-*` attributes are used by browser tests. Restyling must preserve
  them; specs must name new ones explicitly.
- **Offline, zero-build.** Pure JS (AMD + Handlebars + Bootstrap 5), CSS tokens,
  inline SVG icons. No framework, bundler, CDN, icon font, or external font.

## 2. Design tokens

Defined on `:root` in `src/client/css/app.css`. Never hardcode hex values in
templates; use tokens in CSS or `chart.PALETTE` in JS (canvas cannot read CSS
variables reliably).

| Purpose | Token | Value |
| ------- | ----- | ----- |
| Canvas background | `--buu-bg` | `#f4f5f7` |
| Card / surface | `--buu-surface` | `#ffffff` |
| Subtle surface (inputs, table headers, pills) | `--buu-surface-subtle` | `#f8f9fb` |
| Hover / soft accent surface | `--buu-surface-hover` | `#fff7f2` |
| Borders | `--buu-border` / `--buu-border-strong` | `#eceef2` / `#dfe3e8` |
| Ink text | `--buu-ink` | `#16181d` |
| Secondary text | `--buu-ink-soft` | `#4b5260` |
| Muted text | `--buu-muted` | `#7c8492` |
| Brand / chart accent | `--buu-accent` | `#f26422` |
| Interactive accent (white text AA) | `--buu-accent-strong` | `#c94812` |
| Accent hover | `--buu-accent-hover` | `#b03c0c` |
| Accent tints | `--buu-accent-soft` / `--buu-accent-soft-2` | `#fff1e8` / `#ffe0cf` |
| Success / income | `--buu-success` / `--buu-success-soft` | `#1f9d7a` / `#e8f7f2` |
| Danger | `--buu-danger` / `--buu-danger-soft` | `#d93b41` / `#fdecec` |
| Warning | `--buu-warning` / `--buu-warning-soft` | `#d9830b` / `#fff5e0` |
| Info | `--buu-info` / `--buu-info-soft` | `#2b7fff` / `#eaf2ff` |
| Card radius | `--buu-radius-card` | `20px` |
| Pill/control radius | `--buu-radius-control` | `999px` |
| Input radius | `--buu-radius-field` | `12px` |
| Unified pill/control height | `--buu-control-height` | `2.375rem` |
| Fast UI animation | `--buu-motion-fast` | `180ms` |
| Sidebar / rail width | `--buu-sidebar-width` / `--buu-rail-width` | `248px` / `64px` |
| Card / popover shadow | `--buu-shadow-card` / `--buu-shadow-pop` | see `app.css` |
| Font stack | `--buu-font-sans` | system UI stack |

**Colour roles:** decorative/interactive orange uses `--buu-accent-strong` when
text sits on it (use `--buu-on-accent` for primary button/link text); `--buu-accent`
is for charts, dots, and non-text marks. Expenses use red (`text-danger`,
`--buu-danger`/`--buu-danger-soft`) and income uses green (`text-success`,
`--buu-success`/`--buu-success-soft`), including the overview totals-card
arrows `.stat-icon--expense` (red) / `.stat-icon--income` (green); red is also
used for destructive actions and errors (`050`).

**Dark theme (`017`):** light tokens stay on `:root`; dark tokens override the
same `--buu-*` and `--bs-*` mappings under `[data-bs-theme="dark"]` (set on
`<html>` by `util/theme.js`: `system` default, per-device `localStorage` pref
`buujai.theme.v1`, or Settings `#theme-select`). Never hard-code light colours
in component CSS — use tokens for surfaces, ink, borders, shadows and the
`.app-admonition--*` soft backgrounds. Chart.js palette has dark variants
(expense `#ff8a50`, income `#3ecf9f`, net `#f2f4f7`, untagged `#98a2b3`, other
`#4b5260`, grid `#2c313a`, tick `#8f98a8`, surface `#1b1e24`) and updates in
place on theme change; standard markdown `.md` files and auth hero unchanged.
Account currency (encrypted `account_settings`, default CAD) formats
deterministically: CAD/USD/AUD `$1,234.56`, EUR `€1,234.56`, GBP `£1,234.56`,
JPY `¥1,234`; display and new imports always use it, never a record's stored
`currency`.

## 3. App shell & page layout

- **Authenticated views** render inside `#app-shell`:
  left `#app-nav` sidebar (Overview, Transactions, Import, Tags, Rules,
  Privacy) + `#app-topbar` (single `<h1 id="app-topbar-title">` + account
  menu) + `#app`.
- **Exactly one `<h1>` per page** — the topbar title on app routes, or the auth
  card heading on auth routes. Card titles are `<h2 class="app-card-title">`.
- **Pages are a vertical stack of cards** in `.app-content` (gap `1.25rem`).
  Every top-level page view fills the full content width — never wrap a whole
  page in `col-xl-10` or a narrower centered column (see Import).
- **Settings sections (`046`):** the Settings page is split into sections
  (Account, Security) via `.app-settings-layout` — a sticky 200px left
  `.app-settings-subnav` of pill links (`.app-settings-nav-list`,
  `.app-settings-nav-link` with `.app-icon` + `.app-settings-nav-label`; active
  = `--buu-accent-soft` background, `--buu-accent-strong` text,
  `aria-current="page"`) beside `.app-settings-sections`. Only the active
  `.app-settings-section` is visible (inactive carries `hidden`); each section
  starts with an `.app-settings-section-title` `<h2>` and stacks its cards with
  the same gap as `.app-content`. At `≤ 1000px` the layout becomes one column
  and the sub-nav becomes horizontal scrollable pill tabs (44px min height)
  above the section. Read-only values use `.app-readonly-field`
  (`--buu-surface-subtle` background, `--buu-ink-soft` text).
- **Storage card (`047`):** `#storage-card` in Settings Account between
  Appearance and Backup. Two `.app-storage-metric` rows (`Encrypted storage`,
  `Records`) show a label + value line and a `.progress.app-storage-progress`
  with `.progress-bar.app-storage-bar`. Normal bar uses `--buu-accent`;
  `--warning` uses `--buu-warning` at `>= 80%`; `--danger` uses `--buu-danger`
  at `>= 95%`. Each progress has `role="progressbar"`, `aria-valuemin/max/now`
  (clamped 0–100) and `aria-valuetext`; metrics wrap on phone without
  horizontal scroll. Loading/error use the standard spinner/`.alert-danger` +
  `#storage-retry` pattern inside the card.
- **List-page actions** belong in the table card's `.app-card-head` on the
  right (title left, actions right), never in an orphan toolbar above the card.
  The Transactions All transactions header toolbar order is
  `[Tag selected] [Delete selected] [Export CSV] [New transaction]`:
  `#export-csv-button` (`btn btn-sm btn-outline-secondary`) sits left of the
  rightmost primary `#add-transaction-button` (`New transaction`,
  `btn btn-sm btn-primary`) (`050`).
- **Filters** get their own compact card `.app-card.app-filter-card` above the
  content they filter (e.g. report filters), with the controls inside
  `.app-toolbar`. The Transactions filter card (`#transactions-tools-card`)
  has the `Filters` context line and holds only `#transactions-search`,
  Year/Month selects (Year defaults to current year; `All years` available),
  labelled From/To `.app-date-field` date pickers, tags/untagged dropdown,
  `#transactions-clear-filters` and `.app-count-pill` (`050`); no export button.
  Search/date inputs use `--buu-control-height`, stack full-width at
  `≤ 1000px`, and picker panels fit inside the viewport.
- **Cards:** `.app-card` (padding `1.25rem 1.5rem`) or Bootstrap `.card` +
  `.card-body`. Card header: `.app-card-head` with `.app-card-title` left and
  optional `.app-toolbar` right.
- **Mobile (`036`/`038`, refined by `039` and `042`):** tiers — `≤ 575.98px` **phone**:
  fixed bottom tab bar (six **icon-only** tabs, `.app-nav-label` hidden,
  brand hidden), viewport-height inner-scroll shell (`html`/`body` locked;
  `.app-shell` `100dvh` with `padding: 0`; `.app-main` spans the viewport,
  scrolls vertically (`overflow-x: hidden`) with `0 8px 72px` padding;
  auth shell scrolls itself; phone rules omit `env(safe-area-inset-bottom)`),
  full-width content, compact stacked row cards, hold/long-press
  a row opens its action **popup** (the "⋯" toggle is visually hidden but
  keyboard-focusable), actions cell absolutely positioned top-right (no
  reserved column; amounts flush right), full-screen scrollable modals,
  stacked full-width filter controls, reduced chart heights, toasts above the
  tab bar; `576–1000px` **narrow**: 64px left icon rail, compact stacked row
  cards, visible "⋯" popup toggle + hold, sticky topbar;
  `1001–1499.98px` **compact**: 64px icon rail, normal tables, icon-only row
  buttons; `≥ 1500px` **desktop**: 248px sidebar, text row buttons. Footer
  links `#nav-footer-links` live in the account dropdown
  (`.app-account-footer-item`) on **all** widths (sidebar/rail has none).
  topbar account trigger is avatar-only (no `.app-user-email`; `045`), content single column, no page-level
  horizontal scroll at any width (only the import preview table scrolls inside
  `.table-responsive`).

## 4. Components

### Buttons

- Pill radius (`--buu-radius-control`), weight 600.
- **Primary action:** `.btn btn-primary` (one per area — e.g. "New rule").
- **Secondary / neutral:** `.btn btn-outline-secondary` or `.btn-secondary`.
- **Dark pill control:** `.app-pill.app-pill--dark` (ink background, white text
  and caret) for compact header selectors such as `#range-toggle`; all sibling
  pill/segmented controls in a report toolbar share `--buu-control-height`
  (`2.375rem`) and pill radius.
- **Destructive:** `.btn btn-outline-danger` for buttons in lists/cards;
  `.btn btn-danger` only for final confirmation inside a destructive modal.
- **Sizes:** card-header actions and row actions use `btn-sm`. A page's primary
  CTA uses normal size only when it is the main standalone action.
- **Grouped actions:** `.btn-group.btn-group-sm`, `gap: .35rem`, each button
  fully rounded. Never mix sizes/styles inside one group.
- **Disabled:** native `disabled`; show `spinner-border spinner-border-sm`
  inside the button while busy.
- **Row action buttons (`036`, refined by `038`):** each row's actions are one
  `.btn-group` wrapped in the row-menu scaffold (`.dropdown.app-row-menu` →
  hidden `.app-row-menu-toggle` "⋯" button + `.dropdown-menu.app-row-menu-list`
  holding the `.btn-group`). Commands carry `data-action`, `title`,
  `aria-label`, an icon `.app-action-icon` and a single
  `<span class="app-action-label">` holding the exact label text.
  `≥ 1500px` shows text only; `1001–1499.98px` shows icons only (pencil Edit,
  tag Edit tags, trash Delete/Remove, chevrons Move up/down, merge, unlink
  Forget device, logout Sign out) with 44×44 targets; `≤ 1000px` uses the
  **popup** mode (no `data-bs-display="static"`): the "⋯" toggle opens a
  floating popup anchored to the toggle with full-width icon+label menu rows
  (44px tall) and a clear accent hover/focus background; the toggle is visible
  at `576–1000px` and visually hidden (keyboard `:focus-visible` reveal) on
  phones; holding a stacked row for 500ms (touch or left mouse) also opens
  that row's popup and suppresses the native context menu. Destructive actions
  stay last and destructive styling is red text on a transparent menu item.
  Never duplicate the action buttons or split them across two DOM groups.
- **Touch targets:** every icon-only control, row-menu item, nav tab, footer
  icon in the account menu, pagination button and modal footer button is at
  least 44px in one dimension at the tiers above.

### Tables

- Wrap in `.app-card` + `.table-responsive`; table classes
  `table table-sm table-hover align-middle` (or `table table-hover align-middle`).
- Header via Bootstrap `thead`, styled globally as muted uppercase labels on
  `--buu-surface-subtle`, rounded ends.
- **Amount signs (`050`):** transaction amount cells and report totals/month
  table cells use positive green (`text-success`), negative red
  (`text-danger`), zero neutral; Expenses totals/month cells are red, Income
  green, Net sign-coloured, and empty month cells stay `text-body-tertiary`
  only. Never colour tag legend values, chart palettes or inputs this way.
- **Row actions live in one Actions cell**, in a single
  `.btn-group.btn-group-sm`; non-destructive actions
  `btn btn-sm btn-outline-secondary`, destructive
  `btn btn-sm btn-outline-danger` last. Never split related actions across
  columns (e.g. Edit tags belongs with Edit/Delete, not in the Tags cell).
  The monthly report transactions table uses the same Actions group
  (`js/components/transaction-actions.js`); it has no `Open` link and no
  checkbox/bulk column.
- **Bulk actions (`005`, `037`):** the transactions list has per-row checkboxes
  + `#select-all-transactions` and its `.app-toolbar` holds
  `#bulk-tag-button` (`Tag selected`, secondary) left of `#bulk-delete-button`
  (`Delete selected`, danger), both disabled with no selection and showing the
  count when rows are selected. Bulk actions stay per page (no cross-page
  select-all). A successful bulk tag save keeps the row selection (rows stay
  checked and the toolbar counts stay) so several bulk tag operations can be
  chained; Cancel also keeps it. Since `038`, clicking/tapping a transaction row
  (`table.app-selectable-table`) also toggles its selection at every width
  (`tr.app-row-selected`); the checkbox stays visible at `≥ 1001px` and is
  hidden on compact stacked cards.
- Empty state text is an in-table row or `.app-empty-state` card, with a clear
  next action (e.g. `btn btn-primary btn-sm` link to Import).
- **Responsive tables (`036`/`038`, refined by `039`):** list tables
  (transactions, monthly transactions, tags, tagging rules, redaction rules,
  sessions, passkeys) carry class `app-stack-table` plus per-table
  `app-cell-*` classes and `data-label` on body data cells; their
  `.table-responsive` wrapper carries `app-stack-responsive` (`overflow:
  visible` at `≤ 1000px` so dropdown popups are not clipped). At `≤ 1000px`
  CSS hides `thead` and renders each `tbody tr` as a compact content-driven CSS
  grid card: transactions show title + amount on line 1 with date and tag
  chips below; tags show the colour dot + name with a `statsLabel` subline;
  rules show `Tag:`/`Match:`/`Pattern:` labels with the Enabled cell hidden
  entirely; redaction rules show `Match:`/`Pattern:`/`Replacement:` labels;
  sessions/passkeys show the name (`browserLabel` for sessions) with muted
  date sublines; the "⋯" row toggle sits top-right (hold also opens the popup;
  on phones the actions cell is absolutely positioned so amounts align flush
  right). Hover highlights only the card `tr` with neutral
  `--buu-surface-hover`; cells reset `box-shadow` (no dark label/amount/date
  highlight); selected cards use `--buu-accent-soft` + accent border.
  **Transaction comment excerpt (`040`):** `.app-transaction-comment` sits
  inside `.app-cell-title` under the title, uses `--buu-muted`,
  `font-weight: 400`, smaller text, `white-space: pre-line`, a two-line
  `-webkit-line-clamp` with hidden overflow and `overflow-wrap: anywhere`;
  render it only for a non-empty comment with `data-comment-for="<id>"` and
  the full text in `title`, with no extra label. Monthly
  overview transaction rows match the Transactions page card spacing
  (`.app-stack-table.table-sm` cell padding reset). Empty `td[colspan]` rows
  render centred as borderless cards and never highlight. Do not duplicate row
  markup for mobile. Data-dense tables (import header candidates, import
  preview) are **not** stacked — they keep `.table-responsive` horizontal
  scrolling. Any new list table follows the `app-stack-table` contract and the
  grids in `038`/`039`.
- **Months table (`036`, refined by `038`/`039`):** `≥ 1001px` keeps the
  transposed `partials/month-table.hbs` (`table.app-month-table`, rows
  `Expenses`, `Income`, `Net`); `≤ 1000px` renders `partials/month-rows.hbs`
  (`table.app-month-rows-table`): one row per month `tr[data-month-row]` with
  `th[scope="row"][data-month] > button.app-month-link` (short month label
  `Jan`…`Dec`, full `aria-label`) and Expenses / Income / Net cells. There is
  no Count row or column (`038`).
  Render only one orientation at a time via `util/viewport.js#isNarrow()` and
  swap it in place inside `#months-table-host` on breakpoint change; never
  duplicate `data-month` hooks in the DOM.

### Pagination

- Lists paginate at **50 rows** with `templates/partials/pagination.hbs`
  inside the table card, after `.table-responsive`: `pageStart–pageEnd of total`
  on the left and a `btn-group` of `btn btn-outline-secondary btn-sm`
  `#page-prev` / `#page-next` on the right. Omit the footer when `total === 0`.
- Transactions use server-side `limit`/`offset` (existing API); Tags and Rules
  slice their full in-memory lists client-side (needed by merge target picker
  and full-order rule reorder). Clamp the offset after mutations if the current
  page empties. Use `js/util/pagination.js` for the shared math.

### Reports

- **Filter card** (`partials/report-filters.hbs`): inside `.app-card.app-filter-card`
  show `#report-context` (`Overview · YYYY` on yearly, `Month YYYY` on monthly)
  above `.app-toolbar`, plus `#report-year`, `#report-month` (All months +
  Jan–Dec), tags dropdown, `#clear-filters`, and `.app-count-pill`. No
  breadcrumb above the filter card. Clear resets tags/untagged/month while
  keeping the year.
- **Yearly overview:** `#monthly-spending-card` and `#by-tag-card` sit side by
  side in `.row.row-cols-1.row-cols-lg-2` (stacked below `lg`), each
  `.app-card.h-100`. Monthly spending has the Expenses/Income/Net `#series-toggle`
  plus a pill dropdown `#range-toggle` / `#range-menu` (`Last 3 months` /
  `Last 6 months`, default 6; trailing months of the selected year; no adaptive
  width/resize logic). By tag is a doughnut (`showLegend: false`) on the left
  and a vertical clickable **DOM legend** on the right (`#tag-legend`, `.row`
  with `.col-sm-5` chart + `#tag-total`, `.col-sm-7` legend), with
  `#tag-series-toggle` (**Expenses / Income only** — no Net): icon + name +
  value rows. Rows with a 0 selected-series value are hidden (except an active
  filter row); collapsed shows **top 4 tags + expandable `Others` + Untagged**
  (6 rows/slices max; expanded legend capped at the top 6 tags); the doughnut
  always stays grouped as 4 + Others + Untagged, no table element. Clicking a
  doughnut slice performs the same
  tag/untagged filter toggle (or `Others` expand/collapse) as the legend
  heading (`018`).
- **Month table** is transposed: months are columns with clickable
  `th[data-month] button.app-month-link` headers; body rows are
  `tr[data-metric="expense|income|net|count"]` with a first-column label.
  Every cell in a month's column (transposed) or stacked month row is
  clickable with `cursor: pointer` and a `--buu-surface-hover` highlight
  (`.app-month-hover`) for the whole column/row on hover or label focus
  (`044`).
- **Monthly detail:** no Days table, but a `Daily spending` **line/area** chart
  card (`#monthly-daily-card`, `#daily-line`, `#daily-series-toggle`) sits beside
  the compact By tag card (`#monthly-by-tag-card`) in a two-column row; `days`
  is present in the monthly API response for this chart. Empty month shows only
  the filter card, three totals cards, and `.app-empty-state` with a
  `btn btn-primary btn-sm` Import CTA; the daily, by-tag and transactions cards
  are hidden. Non-empty month shows daily + by-tag + transactions cards;
  transaction rows use the shared Actions group and pagination footer. Empty
  years hide the Months card (only filter, totals, empty state); tag/untagged
  legend buttons toggle the filter off on a second click and show an active
  state.
- **Live report updates (`016`):** the filter card is persistent while the
  report view is mounted; filter/year/month/tag/legend/series/range/pagination
  changes update regions in place without remounting, replacing the full view,
  showing a spinner/skeleton or scrolling to top. The Tags dropdown uses
  `data-bs-auto-close="outside"` and stays open while checking filters. Content
  lives inside `#reports-content.app-report-content` (gap `1.25rem`, mobile
  `.9rem`); only that wrapper is replaced on structural changes
  (yearly↔monthly, empty↔non-empty). Each chart card updates only its own
  chart instance via `chart.js` update-or-create (350 ms animation, 0 under
  `prefers-reduced-motion`); changed values/regions get `.app-value-pulse`
  (`--buu-motion-fast`, 180 ms) and structural content gets `.app-region-enter`
  (150 ms fade), both disabled under reduced motion. Existing DOM hooks stay
  stable.

### Redaction page (formerly Privacy)

- Sidebar item label/topbar title **Redaction** (`#/redaction`; `#/privacy`
  redirects to `#/redaction`). `#/redaction` uses ONE `Redaction rules` card
  (`#redaction-rules-card`) inside `#privacy-view.app-content` with the
  card-head `.app-toolbar` holding `#scrub-existing-button`
  (`btn btn-sm btn-outline-secondary`) **left of** `#new-redaction-rule`
  (`btn btn-sm btn-primary`), matching the Rules page's `#new-rule` toolbar
  (`037` removes `#reapply-button`). There is no Existing transactions card, no info admonition and no
  device card on this page. The card contains the `.table-responsive` table and
  the shared pagination footer (50 rows/page, hidden when empty). Use the
  standard row-action `btn-group`s and centered modals. Reorder controls are
  **`Move up`** / **`Move down`** buttons (`data-action="up|down"`, disabled at
  global first/last); the same pattern replaces rule drag-and-drop (`018`).
  Every delete (redaction rules, tagging rules, tags, transactions) confirms in
  a centered modal with a `btn-danger` confirm before mutating.
- **Patterns are shown in plaintext while the app is unlocked.** Pattern cells
  render the pattern text directly in `[data-redaction-pattern]` — no `••••••`
  mask and no `Show`/`Hide` toggle. Replacement placeholders (`***`, `###`,
  custom) are shown in `<code>`. Redaction rules and all other data are
  encrypted browser-side records (`010`).
- **Zero-knowledge / no vault lock screen.** All user data is encrypted in the
  browser (password + Secret Key 2SKD → KEK → DEK → per-record AES-256-GCM).
  There is **no** locked/corrupt Privacy/Import gate, `#vault-locked-card`,
  `#import-vault-locked-card`, unlock button or `#vault-password-modal`; login
  / setup (or the trusted-device record on reload) decrypts. The Secret Key is
  shown once in the mandatory static `#recovery-kit-modal` (secret display,
  `#recovery-kit-download` required before `#recovery-kit-confirm` is enabled,
  `#recovery-kit-remember` label **Remember this device**, default checked);
  never allow dismissal without confirmation. Downloads are built locally from
  the in-memory Secret Key (never fetched from server/localStorage).
- **Error cards (global).** Corrupt vault/records render only
  `#vault-corrupt-card` (`.app-admonition.app-admonition--danger`, no white
  wrapper) with `#reset-vault-button` (`btn btn-sm btn-outline-danger`) and
  `#vault-reset-modal`; newer encrypted formats render only
  `#vault-unsupported-card` (danger admonition, update-app copy, **no** reset/
  delete action). Empty rules show `No redaction rules yet.` and disable
  scrubbing.
- **Delete confirmation (`018`):** every destructive Delete opens a centered
  modal first (rules `#rule-delete-modal`, tags `#tag-delete-modal`, redaction
  rules `#redaction-delete-modal`, transactions `#transaction-delete-modal`) and
  only the `btn-danger` confirm mutates; Cancel/Escape/X make no write. Tags
  row actions are Edit, Merge, Delete; the tag form saves on Enter in
  `#tag-name` when valid.
- **One modal at a time; forms in modals.** Recovery kit, rule form, delete,
  scrub preview and reset modals never stack. No vault unlock modal exists;
  login is on `#/login` (with `#login-secret-key-group` when needed).
- Scrub flow uses a centered destructive confirm modal (`#scrub-preview-modal`)
  showing a count, before/after sample rows (capped 10-row sample, not
  paginated), and a `btn btn-danger` confirm.
- Raw CSV is browser-memory only; import, preview, duplicate/tag checks and
  commit are local and send only encrypted records—never CSV content.

### Auth pages

- **Login promotion is hero-only.** `#/login` shows zero-knowledge encryption
  in the left `.auth-hero` as `#auth-hero-zk` (`auth-hero-zk`): shield icon
  (`#icon-privacy`, constrained to **2rem × 2rem** / 1.75rem compact,
  top-aligned — `012`) + `.auth-hero-zk-body` with single-line
  `strong.auth-hero-zk-title` `Zero-knowledge encryption` and
  `span.auth-hero-zk-text` on the next line:
  `Buujai can't decrypt your Vault without your key, which is derived from your account password and Secret Key.`
  (`018`). No banner/note in the right `.auth-card`
  (`#login-zk-note`/`.auth-zk-note` are removed). `#/setup` shows no
  zero-knowledge block at all (`#auth-hero-zk` omitted, no `#setup-zk-note`).
  Auth checkboxes read **Remember this device**.
- **Settings page (`#/settings`, account menu `#nav-settings-link`).** Account
  menu has Settings above Log out. `#settings-view.app-content` →
  `#settings-alert` (empty), `#sessions-card`, `#recovery-kit-card`,
  `#settings-modals`. `#sessions-card` has `#sessions-table`
  (`tr[data-session-id]`, `data-current="true"` on the current row;
  `button[data-action="session-details"][data-session-user-agent]` friendly
  browser label with raw UA `title`, opening `#session-details-modal` (`039`:
  friendly label, full user agent in wrapping `.app-details-code`, signed in,
  last active, current badge, extensible `extraRows`), `#current-session-badge`
  `This browser`, aligned row `.btn-group.btn-group-sm`: **every row** has
  `Sign out`
  (`btn-outline-secondary`) first, then `Forget device` (`btn-outline-danger`)
  last (`018`). Non-current `Forget device` (`data-action="forget-device-remote"`)
  opens `#session-forget-modal` (revokes + tombstone clears that browser's
  trusted device on next contact via `POST /api/sessions/:id/forget`); the
  current row keeps `#forget-device-button` / `data-action="forget-device"`
  (disabled without a trusted-device record) and `#session-revoke-modal` /
  current logout for `Sign out`, plus `#device-status` below the table. Current
  `Forget device` opens the warning modal `#forget-device-modal`
  (`#forget-device-confirm` danger) before removing
  `localStorage['buujai.trustedDevice.v1']` (local-only; does not end the
  server session). `#recovery-kit-card` has
  `#download-recovery-kit-button` (local in-memory download). Settings also
  has, in order, `#account-settings-card` (`#currency-select`,
  `#idle-timeout-select`), `#appearance-card` (`#theme-select`
  System/Light/Dark), `#password-card` (current/new/confirm password), and
  the bottom `#danger-zone-card` (`#delete-data-button` → `#delete-data-modal`
  category checkboxes + password; `#delete-account-button` →
  `#delete-account-modal` password; confirm buttons in modals are
  `btn-danger`). `#settings-modals` stays last. The idle warning modal
  `#idle-warning-modal` is a static, non-dismissable centered modal with
  `#idle-warning-countdown` and `#idle-stay-button`. Account setup has no
  currency field; new accounts start in CAD (`045`). The topbar account
  trigger `#nav-user-menu` shows only `.app-avatar` (no `#nav-user-email`),
  and the login passkey panel uses a single passkey CTA with a subtle
  `btn-link` `Try another way` recovery link below it (`045`).

### Forms & filters

- `.form-label`, `.form-control` / `.form-select` (soft filled, 12px radius,
  accent focus ring). Keep inputs inside `.mb-3` spacing.
- **Date picker (`018`):** transaction edit uses `.app-date-field` /
  `.app-date-panel` (`#edit-occurred-on` text input `YYYY-MM-DD`, toggle button
  with `#icon-calendar`, app-styled month/year `.form-select`s, Monday-first
  day grid, `Today`/`Clear` `btn btn-sm btn-outline-secondary`). Selected day
  uses `var(--buu-accent)` background with `var(--buu-on-accent, #ffffff)` text;
  today uses neutral `var(--buu-surface-subtle)` + `var(--buu-border-strong)`
  inset outline; never native `<input type="date">` / browser blue.
- Filters sit in `.app-filter-card > .app-toolbar`; pill controls
  (`.app-pill`, `.app-filter-select`), result count in `.app-count-pill` pushed
  right with `ms-auto`. Report filter cards add `#report-context` above the
  toolbar and `#report-month` among the controls. Transactions filters add
  `#transactions-search` (`input[type=search]`, aria-label/placeholder
  `Search transactions`), year/month selects, From/To text inputs and an inline
  `#transactions-filter-error`; typing anywhere on the Transactions page (no
  modal open, focus not editable) focuses the search input (`050`).
- Validation errors appear next to the form/field; never use browser alerts.

### Admonition cards (info / warning / danger)

Use for page-level guidance, locked states, and blocking errors that deserve
more weight than an inline field error (full-width card at the top of the
view/content, one per state). Applied on Privacy + Import now; other views keep
their existing `.alert`s until migrated.

- **Standalone full-colour card** — the card itself is coloured; never a white
  `.app-card` wrapping a coloured `.alert`, and no `.alert` class inside:
  - `.app-admonition` — base: `border-radius: var(--buu-radius-card)`,
    padding `1.25rem 1.5rem`, `box-shadow: var(--buu-shadow-card)`, body ink.
  - `.app-admonition--info` — background `var(--buu-info-soft)`, accent
    (title/label) `var(--buu-info)`.
  - `.app-admonition--warning` — background `var(--buu-warning-soft)` (all
    yellow), accent `var(--buu-warning)`.
  - `.app-admonition--danger` — background `var(--buu-danger-soft)`, accent
    `var(--buu-danger)`.
- **Card-local inline notes** (e.g. `#password-purpose-note` in both password
  and passkey modes, `023`) use `.app-inline-note.app-inline-note--info` inside
  a card instead of a standalone `.app-admonition`: soft info background, left
  accent border, accent bold title where one is needed (passkey mode), compact
  padding, bottom spacing (`margin-bottom: 1rem`) before the following form,
  `role="note"`, with bold key phrases where used; they are not page-level
  cards and must not wrap a white card in a coloured alert.
- **Admonitions are for persistent, important page states/guidance only**
  (corrupt/unsupported vault, info note explaining a feature). **Transactional
  feedback is a notification, never an admonition or static alert:** operation
  results and no-op notices (e.g. “No transaction titles match the redaction
  rules.”, “N transaction title(s) redacted”), action/save/delete outcomes, and
  retriable action errors use `util/toast.js` (`#toast-container` /
  `.toast-body`). Field/validation errors stay inline inside the owning
  modal/form. Only page-level load failures keep a `#*-alert`
  `.alert.alert-danger` region.
- **Spacing (page-stack rule):** every view — whether it renders multiple
  top-level roots into `#app.app-content` or wraps them in a single view root —
  must produce the same vertical rhythm: page title → first content equals the
  standard gap, and every card/admonition/step is separated by the shared gap
  (`1.25rem`; `0.9rem` at `≤ 1000px`). A wrapper root therefore carries
  `class="app-content"` (Import additionally keeps `class="app-import"` for its
  `006` contract) and keeps the empty alert slot as its **first child** before
  any card/admonition/content:
  - Redaction: `<div id="privacy-view" class="app-content">` → `#privacy-alert`
    (empty), `#redaction-rules-card`, `#privacy-modals`.
  - Settings: `<div id="settings-view" class="app-content">` → `#settings-alert`
    (empty), `#sessions-card`, `#recovery-kit-card`, `#settings-modals`.
  - Import: `<div id="import-view" class="app-import app-content">` →
    `#import-alert` (empty), stepper + `#import-step`, `#import-modals` (no
    vault lock/corrupt states).
  - Multi-root views (Tags/Rules/Transactions/Reports) already get this from
    `#app.app-content` because `#tags-alert` / `#rules-alert` etc. is the empty
    first child.
  Never wrap a multi-card view in a plain div with no gap or add per-view
  vertical margins. The same wrapper/order applies in every state (loading,
  locked, corrupt, empty, ready).
- **Content:** short copy with `<strong>` around the key lead/phrase only
  (e.g. `<strong>Encrypted data damaged.</strong>`,
  `<strong>Newer encrypted data format.</strong>`,
  `<strong>encrypted end-to-end</strong>`); never bold a whole sentence or
  paragraph. Actions/buttons sit inside the card below the copy.
- **Forms live in modals:** an admonition may have a button that opens a modal
  (e.g. reset → `#vault-reset-modal`), never an inline password/form field.
- Danger examples: `#vault-corrupt-card` (reset via modal);
  `#vault-unsupported-card` (no destructive action).
- Forgotten-device warning uses the standard centered modal
  `#forget-device-modal` with `btn-danger` confirm; session revoke uses
  `#session-revoke-modal`; recovery-kit download is mandatory before the
  modal's Continue button can proceed.

### Modals, dropdowns, toasts, alerts

- All modals use
  `.modal-dialog.modal-dialog-centered.modal-dialog-scrollable.modal-fullscreen-sm-down`
  (`whats-new`/`about` also keep `app-modal-wide` last); global modal styling
  supplies radius/shadow, no divider lines. At `≤ 575.98px` the dialog is
  full-screen (`width: 100vw; max-width: none !important; border-radius: 0`) and
  its body scrolls; footer buttons keep 44px targets and safe-area bottom
  padding. Every new modal must include `modal-fullscreen-sm-down` and
  `modal-dialog-scrollable` (the bulk tags modal, `037`, relies on this so a
  long tag list scrolls inside the dialog). The bulk tags modal lists each tag
  as a `form-check` row with its tag chip; tri-state `mixed` uses the checkbox
  `indeterminate` property plus `data-state="mixed"` and `aria-checked="mixed"`.
  The indeterminate checkbox uses the tinted-orange partial state — fill
  `--buu-accent-soft-2`, border `--buu-accent-strong`, dash stroke
  `--buu-accent-strong` (`#c94812` light / `#f06a2e` dark) — while `:checked`
  stays solid `--buu-accent` with a white check; `app.css` overrides Bootstrap's
  blue `[type="checkbox"]:indeterminate` rule. Never leave a Bootstrap-blue
  checkbox in the UI, and do not use the same solid fill for mixed and checked.
- **Modal autofocus (`020`):** every modal with editable fields opens with
  focus on its primary field. Views/components call
  `modalFocus.show(modal, modalEl)` (from `js/components/modal-focus.js`)
  instead of `modal.show()`: `[data-autofocus]` wins, otherwise the first
  usable text/select/textarea field in DOM order; hidden/disabled fields are
  skipped, and checkbox/radio-only modals (transaction tags editor, recovery
  kit, bulk tags modal `037`) and field-less modals are a no-op (`components/idle.js` keeps its
  `#idle-stay-button` focus). No CSS change is needed; the standard
  `:focus-visible` ring applies.
- Account menu and filter menus use Bootstrap dropdowns with `data-bs-toggle="dropdown"`.
- Success and other transactional feedback uses `util/toast.js` (`.toast-body`)
  — see §Admonition cards. Page-level load errors use `.alert.alert-danger` in
  the nearest `#*-alert` region; warnings use `.alert-warning`. Never mix toast
  and alert for the same failure.
- **Toast undo (`048`):** undoable actions use `util/undo.js#offer` with the
  existing success toast message plus a single `.app-toast-action.app-toast-undo`
  button (`data-action="undo"`, label `Undo`) before the close button. Only
  one undo exists; a new action replaces it; it expires after 10 seconds and is
  cleared by `hashchange`/`store.clear()`. Never stack toasts or add undo to
  irreversible/security/account/import actions.

### Icons

- Inline SVG sprite only (`js/util/icons.js`, `#icon-<name>`); never an icon
  font, `<img>` logo or external asset. Existing names include `edit`, `tags`,
  `trash`, `arrow-up`, `arrow-down`, `more`, `merge`, `link-off`, `logout`,
  `calendar`, `privacy` (shield), `whats-new`, `info`, `github`.
- Decorative icons are `aria-hidden="true" focusable="false"`; an icon-only
  control needs an accessible name (`aria-label` + `title`, or a visually
  hidden text span — the row action pattern uses both). No control is
  icon-only without a name.

### Tag chips

- Always render through `partials/tag-chip.hbs` (or `tag-chips.js#chipHtml`):
  `.badge.rounded-pill.app-tag` containing an `.app-tag-dot` with the tag's
  colour and the tag name in neutral ink. Never put arbitrary colour behind the
  label text.

### Empty, loading, error states

- Loading: centered `.spinner-border` (accent colour); inside a button use
  `spinner-border-sm` inheriting button text colour.
- Empty: `.app-empty-state` (white card, centered, icon optional) with a
  concrete primary action (`a.btn.btn-primary.btn-sm`, e.g. `Import a CSV`).
- Error: `.alert.alert-danger` + a Retry button (`#*-retry`).

## 5. Charts

- Only `js/components/chart.js` imports Chart.js. Views pass data through it and
  use `chart.PALETTE`: expense `#f26422`, income `#1f9d7a`, net `#16181d`,
  untagged `#9aa1ac`, other `#d1d5db`, grid `#eceef2`, tick `#7c8492`.
- Every chart sits in an `.app-card` with a title and the equivalent table on
  the page; the canvas wrapper has `role="img"` and an `aria-label`.
- **Chart wrappers (`036`):** never put inline `height` on a `.report-chart`;
  use `.report-chart--tall` (300px, 220px at `≤ 575.98px`) for bar/line charts
  and `.report-chart--doughnut` (220px, 180px at `≤ 575.98px`). Chart.js is
  responsive and re-renders at the CSS height; keep the wrapper element
  identity across live updates.
- **Update-or-create lifecycle (`016`):** when `bar`/`line`/`doughnut` is called
  for a canvas that already has an instance of the same type, mutate the
  instance's data/options in place and call `update()` so the chart animates
  from its previous state (350 ms `easeOutQuart`; duration 0 under reduced
  motion). Destroy only when the chart is hidden/empty, its canvas is replaced
  or the view unmounts. `maintainAspectRatio: false` inside a fixed-height
  wrapper. Never leak or reuse a destroyed canvas context.

## 6. Auth screens

- Full-screen `.auth-layout`: orange hero + white `.auth-panel` / `.auth-card`
  on desktop only.
- **At `≤ 991.98px` the hero is hidden entirely**; the form panel fills the
  viewport. No compact banner.
- Form ids/behaviour follow `004-auth.md`; keep `#auth-error` / `#auth-notice`
  inside the card.

## 7. Responsive & accessibility

- Breakpoints (`036`/`038`, refined by `039`): `≤ 991.98px` auth stacks/hides
  hero; `≤ 1499.98px` compact/narrow: 64px left icon rail and icon-only inline
  row buttons (`1001–1499.98px` tables; `576–1000px` stacked cards with visible
  "⋯" popup toggle); `≥ 1500px` full 248px sidebar and text row buttons;
  `≤ 1000px` sticky topbar, compact stacked table cards with
  `app-stack-responsive` wrappers, month rows with short month labels, popup
  row menu opened by "⋯" or 500ms hold/long-press, filter toolbar stacked full
  width at phone; `≤ 575.98px` phone tier: fixed bottom tab bar (**icons
  only**, `.app-nav-label` hidden, brand hidden), row popup toggle visually
  hidden (keyboard `:focus-visible` reveal), actions cell absolutely
  positioned (amounts flush right), full-screen modals, reduced chart heights,
  `#toast-container` above the tab bar (phone rules omit
  `env(safe-area-inset-bottom)`; see `042` Refinement 2). Footer links `#nav-footer-links` are rendered
  in the account dropdown (`partials/app-topbar.hbs`,
  `.app-account-footer-item`) on all widths — no `shell-layout.js`, no sidebar
  footer links; `#auth-footer-links` stays bottom-right of `.auth-panel`.
  Hover uses neutral `--buu-surface-hover` on the card/row only (stacked cells
  reset `box-shadow`); selected rows use `--buu-accent-soft` + accent border.
  Breakpoint JS uses `window.matchMedia` only (`js/util/viewport.js`:
  `PHONE_QUERY = '(max-width: 575.98px)'`, `NARROW_QUERY =
  '(max-width: 1000px)'`, `isPhone`, `isNarrow`, `onPhoneChange`,
  `onNarrowChange`) — never `innerWidth` — so CSS and JS agree.
- Active nav uses both `.active` and `aria-current="page"`; decorative icons
  are `aria-hidden="true" focusable="false"`; interactive icons need an
  accessible name.
- Visible `:focus-visible` ring (`2px solid var(--buu-accent)`); never remove
  outlines.
- Do not rely on colour alone (chips have text + dot; status badges have text).
- Respect `prefers-reduced-motion: reduce` for transitions.

## 8. Writing a UI spec (checklist)[app.css](../src/client/css/app.css)
[day-table.hbs](../src/client/templates/partials/day-table.hbs)
[empty-state.hbs](../src/client/templates/partials/empty-state.hbs)
[money.js](../src/client/js/util/money.js)
[month-table.hbs](../src/client/templates/partials/month-table.hbs)
[network.ui.test.js](../tests/browser/network.ui.test.js)
[report-filters.hbs](../src/client/templates/partials/report-filters.hbs)
[reports.js](../src/client/js/views/reports.js)
[reports.js](../src/server/services/reports.js)
[reports.route.test.js](../tests/reports.route.test.js)
[reports.test.js](../tests/reports.test.js)
[reports.ui.test.js](../tests/browser/reports.ui.test.js)
[reports-monthly.hbs](../src/client/templates/reports-monthly.hbs)
[reports-yearly.hbs](../src/client/templates/reports-yearly.hbs)
[rules.js](../src/client/js/views/rules.js)
[rules-list.hbs](../src/client/templates/rules-list.hbs)
[tag-breakdown-table.hbs](../src/client/templates/partials/tag-breakdown-table.hbs)
[tag-filter.js](../src/client/js/components/tag-filter.js)
[tags.js](../src/client/js/views/tags.js)
[tags-list.hbs](../src/client/templates/tags-list.hbs)
[totals-cards.hbs](../src/client/templates/partials/totals-cards.hbs)
[transactions.js](../src/client/js/views/transactions.js)
[transactions-list.hbs](../src/client/templates/transactions-list.hbs)
[transactions-table.hbs](../src/client/templates/partials/transactions-table.hbs)
[ui-refresh.ui.test.js](../tests/browser/ui-refresh.ui.test.js)

Every new/changed UI spec in `docs/requirements/` should state:

1. Which existing layout pattern it uses (shell + cards, filter card, card-header
   actions, auth layout) or why a new pattern is needed.
2. The exact template(s) and partial(s) touched, and the DOM contract: new ids,
   `data-*` hooks, classes tests will assert.
3. The button hierarchy/sizes used (primary/secondary/destructive, `btn-sm`).
4. Table/empty/loading/error behaviour if it adds a list or form.
5. Responsive behaviour (desktop vs mobile) and accessibility notes.
6. Acceptance criteria with tiers per `AGENTS.md` §Browser acceptance testing
   (`[unit]` / `[api]` / `[browser]` / `[browser-manual]`), naming concrete
   selectors/classes for `[browser]` items.
7. Any new dependency (should be none unless justified) and confirmation that
   all existing DOM hooks/routes/API calls are preserved.
