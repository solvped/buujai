# 006 — Modern UI refresh

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `002-tagging-rules.md`, `003-reporting.md`,
> `004-auth.md`, `005-transaction-editing.md` (all views, templates, and DOM
> hooks already exist)
> Supersedes: the **visual styling, shell layout, and chart colours** in the
> §UI spec of `001`–`005`. Their routes, DOM ids, `data-*` hooks, copy where
> explicitly asserted by tests, events, API calls, and behaviour are unchanged.
> Related: `docs/style-guide.md` — living component/layout rules distilled from
> this spec for future specs and views.
> Revised by: `007-report-overview-refinements.md` and
> `008-list-pagination-and-actions.md` — see `§Revision 006.3` for the report
> layout/filter/tag-table/empty-state and list-pagination/row-action details
> superseded by those specs.
> Also revised by `009-pii-redaction.md` — sidebar grows to 6 items with
> `Privacy` + `#/privacy`, new privacy/redaction view styles (see
> `§Revision 006.4`).
> Also revised by `010-zero-knowledge-encryption.md` — all views render from
> browser-decrypted data; vault locked/corrupt cards and
> `#vault-password-modal` are removed; Privacy gains `#device-card` and
> `#privacy-info-admonition` copy changes; new recovery-kit modal, corrupt
> `#vault-corrupt-card` and unsupported `#vault-unsupported-card` patterns.
> All other view ids/hooks stay stable.
> Also revised by `011-account-sessions-and-auth-refinements.md` — sidebar
> item `Privacy` becomes `Redaction` (`#/redaction`, 6 items), account dropdown
> gains `Settings` (`#/settings`) above Log out; auth zero-knowledge block is
> hero-only on login and absent on setup; Privacy page drops info admonition
> and device card; `#device-card` is replaced by Settings' sessions list and
> recovery-kit card.
> Also revised by `036-mobile-and-small-screens.md` and
> `038-mobile-layout-refinements.md` — responsive shell (phone icon-only bottom
> bar, narrow rail, compact sidebar), footer links in the account dropdown on
> all widths, compact stacked list cards, month rows below 768px, popup row
> menus and row-click transaction selection.
> Also revised by `016-report-live-updates.md` — report updates become in-place
> and animated: persistent filter card/open Tags dropdown, `#reports-content`
> structural swaps only, per-card Chart.js `update()` animations (350 ms, 0
> under reduced motion), `.app-value-pulse`/`.app-region-enter` transitions and
> `--buu-motion-fast`; the destroy-before-create chart clause in §006.5 /
> `docs/style-guide.md` is superseded for an in-place update of a matching
> canvas/type.
> Also revised by `045-login-passkey-and-account-ui-refinements.md` — the topbar
> account trigger shows only `.app-avatar` (no `#nav-user-email`; `.app-user-email`
> CSS removed); the login passkey panel uses a subtle `Try another way` link
> for recovery codes; account setup has no `#setup-currency` field; only the
> active auth button spins.

## Summary & motivation

Buujai currently wears stock Bootstrap: a dark top navbar, default grey-bordered
cards, unstyled tables, and a small centred auth card. The target design is a
modern personal-finance interface with:

- a light neutral canvas with floating white, generously rounded surface cards;
- a single orange accent (`~#f26422`) used for brand, active navigation,
  primary actions, highlights, and charts;
- a persistent **left sidebar** with icon + label navigation (collapsing to an
  icon rail on small screens) and a **topbar** carrying the page title and the
  account menu;
- pill-shaped buttons, filters, and segmented toggles;
- soft tables with no vertical borders, muted uppercase headers, and generous
  row spacing;
- a full-screen **split auth layout** (branded orange hero on the left, white
  form panel on the right).

This spec defines Buujai's design system and applies it to **every existing
view** without adding a framework, a build step, an external font, an icon
dependency, or any new API/behaviour. The result must match this design language
without inventing products or data outside Buujai's domain (no accounts,
statuses, search, notifications, trends, or targets that Buujai does not have).

## Goals

- Centralise colours, radii, shadows, spacing, and typography as CSS custom
  properties in `src/client/css/app.css`; override Bootstrap 5 components there
  (Bootstrap CSS loads first).
- Add the authenticated **app shell**: `#app-nav` sidebar + `#app-topbar`
  topbar + `#app` content, with active-nav highlighting, `aria-current="page"`,
  and a per-route page title. Auth routes hide the shell and use the split auth
  layout instead.
- Add a small inline-SVG icon system (`js/util/icons.js`) with an injected
  hidden sprite; no icon font, no extra network requests.
- Restyle all views: login/setup, yearly report, monthly report, transactions,
  import wizard, tags, rules, modals, dropdowns, toasts, filters, tables,
  chips, empty/loading/error states, and charts.
- Align chart styling with the design tokens: orange expense bars, teal income,
  dark net, neutral untagged/other slices, subtle grid, rounded bars, legend
  polish, doughnut cutout.
- Preserve every existing DOM id, `data-*` hook, route, event, API call, and
  user-visible string that existing tests assert. Existing browser suites must
  pass without behavioural changes.
- Accessible, responsive baseline: keyboard focus rings, landmarks, hidden
  decorative icons, readable contrast, no horizontal page scroll on small
  screens, reduced-motion respect.

## Non-goals

- **No new product features.** A typical personal-finance dashboard shows
  balances, multi-account wallets, cards, recipients, transfers, savings goals,
  subscriptions, budgets, status badges ("Completed"/"Pending"), search boxes,
  notification bells, and trend deltas. Buujai has none of these entities — do
  **not** add them, not even as decorative fake data.
- **No API, domain-model, CSV, tagging, reporting-math, transaction, or auth
  behaviour changes.** No new endpoints and no new network requests.
- **No new routes.** Sidebar links point at the five existing areas
  (`#/reports`, `#/transactions`, `#/import`, `#/tags`, `#/rules`).
- **No new dependencies or build step.** No Tailwind/Bootstrap Icons/icon font,
  no npm package, no CDN, no vendored font file. Keep the system font stack.
- **No dark mode.** Light theme only (`<html data-bs-theme="light">`).
- **No animation library.** Only short CSS hover/focus transitions, disabled
  under `prefers-reduced-motion: reduce`.
- **No pixel-perfect reproduction of a fixed mockup.** Match the language
  (canvas, cards, radius, accent, sidebar/topbar, pill controls, table style,
  auth split) using only Buujai data.
- **No JS-driven responsive menu.** Mobile sidebar collapse is pure CSS.
  (`036` keeps the bottom bar pure CSS; only the footer-link relocation and
  Months table orientation use `matchMedia`.)

## User stories & flows

- As a user, I want a clear sidebar with **Overview, Transactions, Import, Tags,
  Rules** so that I can move between areas in one click and always see where I
  am.
- As a user, I want the current page title in the topbar and my account/logout
  menu in the corner, rather than a dark navbar.
- As a user, I want the reports to read like a dashboard: summary stat cards,
  a clean chart card, and readable tables in rounded cards.
- As a user on a phone, I want the sidebar to shrink to an icon rail so the
  content keeps the width. (For phones `≤ 575.98px` this is replaced by the
  bottom tab bar in `036`; the rail remains for `576–767.98px`.)
- As a first-time user, I want a branded, trustworthy login/setup screen.

### Flow — app boot (authenticated)

1. `main.start()` calls `icons.ensureSprite()` once, then starts the router.
2. The router resolves the session; protected route renders the shell:
   - `#app-shell` does **not** have `app-shell--auth`;
   - `#app-nav` contains the sidebar partial (`partials/app-nav.hbs`);
   - `#app-topbar` contains the topbar partial (`partials/app-topbar.hbs`) with
     `#app-topbar-title` and the account menu (`#nav-user-menu`,
     `#nav-user-email`, `#logout-button`);
   - the active sidebar link has class `active` and `aria-current="page"`;
   - `#app` receives the view as before.
3. The view mounts inside `#app`; there is **one `<h1>` on the page** — the
   topbar title (or the auth panel heading on auth routes). In-content page
   headings are removed/made non-`h1`.

### Flow — route change (authenticated)

1. `hashchange` runs the existing guard/router.
2. The router re-renders the sidebar and topbar with the new `active` key and
   title, keeps the shell, and mounts the new view into `#app`.
3. Mapping:

| Hash path starts with | Nav key | Sidebar label / topbar title | Menu icon symbol |
| --------------------- | ------- | ---------------------------- | ---------------- |
| `#/` or `#/reports` | `overview` | `Overview` | `icon-overview` |
| `#/transactions` | `transactions` | `Transactions` | `icon-transactions` |
| `#/import` | `import` | `Import` | `icon-import` |
| `#/tags` | `tags` | `Tags` | `icon-tags` |
| `#/rules` | `rules` | `Rules` | `icon-rules` |
| anything else | none | `Buujai` | — |

   Query strings are ignored when matching (`#/reports/2026?tags=3` →
   `overview`). Longest-specific match wins; `#/` only matches the overview.
4. `#logout-button` bindings live in the topbar; clicking still calls
   `api.session.logout()`, clears the session, and navigates to `#/login`.

### Flow — auth screens

1. Routes `#/login` and `#/setup` (and the session-expired redirect) set
   `#app-shell.classList.add('app-shell--auth')`, leave `#app-nav` and
   `#app-topbar` empty, and mount the auth view into `#app`.
2. `login.hbs` / `setup.hbs` render the full-screen split layout:
   orange branded hero (left) + white form panel (right), with all existing
   form ids (`#login-form`, `#setup-form`, `#auth-error`, `#auth-notice`, …).
3. After successful login/setup, navigation to `#/` renders the authenticated
   shell with sidebar/topbar and `#nav-user-email`.

### Flow — reports

1. `#/reports/<year>` / `#/reports/<year>/<month>` keep their existing flow.
2. Filters sit in a toolbar above the stat cards; the 12-month bar chart and
   doughnut/tag breakdown live in white cards; tables sit in white cards.
3. Monthly detail keeps its breadcrumb, doughnut card, day card, and
   transactions card with pagination footer.

## Domain model

**No changes.** No tables, columns, indexes, or API fields change. The design
system lives entirely in CSS/templates/JS presentation code.

## API contract

**No changes.** Every endpoint in `001`–`005` and every `api.<resource>.<action>`
method is unchanged. This spec adds **zero** network requests: icons come from an
inline SVG sprite, the sprite is injected locally, fonts are system fonts, and
page titles/active nav are derived locally from `window.location.hash`.

## Design system (`src/client/css/app.css`)

`index.html` loads `/vendor/bootstrap.min.css` then `/css/app.css`, so every
override below has the cascade order it needs. Define tokens on `:root`:

| Token | Value |
| ----- | ----- |
| `--buu-bg` | `#f4f5f7` |
| `--buu-surface` | `#ffffff` |
| `--buu-surface-subtle` | `#f8f9fb` |
| `--buu-surface-hover` | `#fff7f2` |
| `--buu-border` | `#eceef2` |
| `--buu-border-strong` | `#dfe3e8` |
| `--buu-ink` | `#16181d` |
| `--buu-ink-soft` | `#4b5260` |
| `--buu-muted` | `#7c8492` |
| `--buu-accent` | `#f26422` (brand/decorative/chart orange) |
| `--buu-accent-strong` | `#c94812` (interactive orange; white text meets AA) |
| `--buu-accent-hover` | `#b03c0c` |
| `--buu-accent-soft` | `#fff1e8` |
| `--buu-accent-soft-2` | `#ffe0cf` |
| `--buu-success` | `#1f9d7a` |
| `--buu-success-soft` | `#e8f7f2` |
| `--buu-danger` | `#d93b41` |
| `--buu-danger-soft` | `#fdecec` |
| `--buu-warning` | `#d9830b` |
| `--buu-warning-soft` | `#fff5e0` |
| `--buu-info` | `#2b7fff` |
| `--buu-radius-card` | `20px` |
| `--buu-radius-control` | `999px` |
| `--buu-radius-field` | `12px` |
| `--buu-sidebar-width` | `248px` |
| `--buu-rail-width` | `64px` |
| `--buu-shadow-card` | `0 1px 2px rgba(16,24,40,.04), 0 10px 30px rgba(16,24,40,.05)` |
| `--buu-shadow-pop` | `0 12px 40px rgba(16,24,40,.14)` |
| `--buu-font-sans` | `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` |

Also map Bootstrap variables on `:root`
(`--bs-body-bg: var(--buu-bg)`, `--bs-body-color: var(--buu-ink)`,
`--bs-primary: var(--buu-accent)`, `--bs-primary-rgb: 242, 100, 34`,
`--bs-border-color: var(--buu-border)`, `--bs-border-radius: var(--buu-radius-field)`,
`--bs-link-color: var(--buu-accent-strong)`,
`--bs-link-hover-color: var(--buu-accent-hover)`) and override the compiled
component rules explicitly because Bootstrap 5 compiles button colours into
per-component CSS variables:
- `.btn-primary` uses `--buu-accent-strong` background/border, white text,
  hover `--buu-accent-hover`, pill radius (`--buu-radius-control`), font-weight
  600, comfortable padding; `.btn-outline-primary`, `.btn-outline-secondary`,
  `.btn-secondary`, `.btn-light`, `.btn-outline-danger`, `.btn-danger` are
  pill-shaped; secondary/outline buttons use `--buu-surface-subtle` /
  `--buu-border-strong` rather than default Bootstrap blue/grey.
- `.btn-link` uses `--buu-accent-strong`; `.btn-group`/`.app-segmented` active
  segment uses dark ink pill with white text (see Reports).
- `.form-control`, `.form-select`, `.form-control:focus`, `.form-select:focus`:
  soft `--buu-surface-subtle` fill, transparent/`--buu-border` border, 12px
  radius, `.65rem .9rem` padding, white background + accent border + soft accent
  ring on focus. Labels: `--buu-ink-soft`, `.78rem`, weight 600. `.form-text`
  muted. `.form-check-input:checked` uses `--buu-accent`.
- `.card`: no border, `--buu-radius-card`, `--buu-surface`,
  `--buu-shadow-card`; `.card-body { padding: 1.25rem 1.5rem; }`.
- `.dropdown-menu`: borderless, 16px radius, `--buu-shadow-pop`, padded;
  `.dropdown-item` radius 10px, hover/active `--buu-accent-soft` with ink text.
- `.modal-content`: borderless, 20px radius, `--buu-shadow-pop`;
  `.modal-header`/`.modal-footer` have no divider lines; header padding
  `1.25rem 1.5rem .5rem`, footer `1rem 1.5rem 1.5rem`; `.modal-title` weight
  700.
- `.table` (including `.table-sm`): transparent background, ink text,
  `--buu-surface-hover` hover; `thead th` uses `--buu-surface-subtle`, muted
  `.72rem` uppercase letter-spaced labels, no bottom border, first/last `th`
  rounded 12px; body rows separated by `1px solid var(--buu-border)`; last row
  has no bottom border; vertical alignment middle. `.table-responsive` clips
  rounded corners and scrolls horizontally.
- `.badge.bg-danger`/`.bg-success`/`.bg-warning`/`.bg-secondary` keep their
  semantic classes (tests use them) but use the token backgrounds/foregrounds
  and rounded pill shape; `.bg-info-subtle` uses `--buu-accent-soft` and
  `--buu-accent-strong` text.
- `.alert`: borderless, 16px radius, soft semantic backgrounds
  (`--buu-danger-soft` etc.) with strong text colours. `.spinner-border` uses
  `--buu-accent` by default and `currentColor` inside `.btn`.
- `.toast`: dark ink background (`#1b1e24`), rounded 16px, `--buu-shadow-pop`,
  white `.toast-body`; keep `#toast-container` from `util/toast.js`.
- Global `:focus-visible` ring: `2px solid var(--buu-accent)`, offset 2px; form
  controls use the soft accent ring above.
- `html`, `body`: background `--buu-bg`, ink text, system font; headings
  tighter letter-spacing; `code` in soft accent chip (`--buu-accent-soft`,
  `--buu-accent-strong`, 6px radius, small padding).

### 006.1 App shell & topbar

`index.html` body becomes:

```html
<div id="app-shell" class="app-shell">
  <div id="app-nav" class="app-sidebar-host"></div>
  <div class="app-main">
    <header id="app-topbar" class="app-topbar"></header>
    <main id="app" class="app-content"></main>
  </div>
</div>
```

- `tests/browser/env.js` must mirror this body markup (still id `app`).
- `.app-shell`: flex row, `min-height: 100vh`, `padding: 16px`, `gap: 16px`,
  background `--buu-bg`.
- `#app-nav` (`.app-sidebar-host`): `flex: 0 0 var(--buu-sidebar-width)`,
  sticky (`top: 16px; height: calc(100vh - 32px)`), white surface, 24px radius,
  shadow, internal scroll, `padding: 1.25rem .75rem`.
- `.app-main`: `flex: 1 1 auto; min-width: 0; display: flex; flex-direction:
  column; gap: 1rem; max-width: 1440px; margin-inline: auto;`.
- `.app-topbar`: flex row, space-between, `min-height: 44px; padding: 0 .25rem;`;
  contains `<h1 id="app-topbar-title" class="app-page-title">` (1.5rem,
  weight 700, ink) and the account dropdown. `.app-user-button`: white pill
  with soft shadow, avatar circle (`--buu-accent-soft` bg, `--buu-accent-strong`
  initial), email text (max-width 14rem, ellipsis), no caret clutter beyond the
  Bootstrap caret; `#logout-button` stays a `.dropdown-item`.
- `.app-content`: flex column, `gap: 1.25rem; min-width: 0;`.
- `.app-shell--auth`: `display: block; padding: 0;`; hide `#app-nav` and
  `#app-topbar` (they are also empty), `#app` fills the viewport.
- `#app` no longer relies on `.container py-4`; shell spacing provides padding.

`partials/app-nav.hbs` (sidebar):

```hbs
<a class="app-brand" href="#/reports" aria-label="Buujai overview">
  <span class="app-brand-mark" aria-hidden="true">B</span>
  <span class="app-brand-name">Buujai</span>
</a>
<nav aria-label="Primary" class="app-nav">
  <ul class="app-nav-list">
    {{#each items}}
      <li>
        <a class="app-nav-link{{#if active}} active{{/if}}" href="{{href}}"
           data-nav="{{key}}" aria-label="{{label}}"{{#if active}} aria-current="page"{{/if}}>
          <svg class="app-icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <use href="#icon-{{icon}}"></use>
          </svg>
          <span class="app-nav-label">{{label}}</span>
        </a>
      </li>
    {{/each}}
  </ul>
</nav>
```

- `.app-nav-link`: flex row, gap .75rem, padding .7rem .9rem, 14px radius,
  `--buu-ink-soft`, weight 600; hover `--buu-accent-soft` + accent-strong text;
  `.active` uses `--buu-accent-strong` background, white text,
  `box-shadow: 0 8px 18px rgba(242,100,34,.28)`.
- Brand: orange rounded mark (`--buu-accent`, 36px, white bold `B`), "Buujai"
  1.15rem weight 700, margin-bottom 1.25rem, padding-inline .5rem.

`partials/app-topbar.hbs` (new):

```hbs
<h1 id="app-topbar-title" class="app-page-title">{{title}}</h1>
{{#if authenticated}}
  <div class="dropdown app-user">
    <button class="app-user-button dropdown-toggle" type="button" id="nav-user-menu"
            data-bs-toggle="dropdown" aria-expanded="false" aria-label="Account menu">
      <span class="app-avatar" aria-hidden="true">{{avatarInitial}}</span>
      <span id="nav-user-email" class="app-user-email">{{user.email}}</span>
    </button>
    <ul class="dropdown-menu dropdown-menu-end">
      <li><button type="button" class="dropdown-item" id="logout-button">Log out</button></li>
    </ul>
  </div>
{{/if}}
```

- `avatarInitial` = first character of `user.email` uppercased, else `B`.
- `#nav-user-email` and `#logout-button` move here from the old dark navbar;
  every id and click behaviour from `004` is preserved.
- `#nav-user-menu` remains the dropdown toggle.

### 006.2 Auth layout

New partial `partials/auth-hero.hbs` (shared left side):

```hbs
<aside class="auth-hero">
  <div class="auth-hero-brand">
    <span class="app-brand-mark" aria-hidden="true">B</span>
    <span>Buujai</span>
  </div>
  <div class="auth-hero-copy">
    <p class="auth-hero-eyebrow">Personal budgeting</p>
    <p class="auth-hero-title">Take charge of your spending.</p>
    <p class="auth-hero-subtitle">Import your statements, tag them automatically, and see where your money goes.</p>
  </div>
  <div class="auth-hero-art" aria-hidden="true"></div>
</aside>
```

`login.hbs` / `setup.hbs` wrap: `.auth-layout` (CSS grid `1.05fr .95fr`,
`min-height: 100vh`) → `{{> auth-hero}}` + `<section class="auth-panel">` →
`<div class="auth-card">` with existing form ids and copy. `.auth-hero`:
orange gradient (`--buu-accent` → `--buu-accent-strong`) with soft radial
blobs via CSS pseudo-elements, white text, flex column, space-between,
padding 3rem, rounded right corners (26px); no fake finance
cards or numbers. `.auth-panel`: white surface, rounded 28px, margin 12px,
centred `.auth-card` max-width 400px; form title as `<h1>` (1.75rem, weight
700), muted subtitle; inputs styled per tokens; submit button full-width pill
(`--buu-accent-strong`), busy spinner preserved. Existing `#auth-notice`
warning and `#auth-error` danger alerts render inside the card.

On compact/mobile viewports (`max-width: 991.98px`) the hero is **not shown at
all** — no compact banner, no brand strip. The auth layout becomes a single
column and the white `.auth-panel` fills the viewport (see §006.8).

### 006.3 Icons (`js/util/icons.js`)

- New AMD module exporting `ensureSprite()`, `ICON_NAMES`, `spriteId`.
- `ensureSprite()` inserts **once** into `document.body`:
  `<svg id="app-icon-sprite" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">`
  containing `<symbol id="icon-<name>" viewBox="0 0 24 24">` definitions for:
  `brand`, `overview`, `transactions`, `import`, `tags`, `rules`, `upload`,
  `expense`, `income`, `net`, `logout`, `inbox`.
- Style: 24×24, stroke `currentColor`, `stroke-width="1.8"`,
  `stroke-linecap="round"`, `stroke-linejoin="round"`, `fill="none"` (brand
  symbol may use fill). Called from `main.start()` **before** `router.start()`.
  Re-calling is a no-op (never duplicates the sprite).
- Templates use `<svg class="app-icon" aria-hidden="true" focusable="false"><use href="#icon-…"></use></svg>`
  (plus `width`/`height`). Icons never carry accessible names; the adjacent
  text/`aria-label` does.

### 006.4 Reports views

- `partials/report-filters.hbs`: the filter controls live in their **own
  card**: root `<section class="app-card app-filter-card">` containing a
  `.app-toolbar` (flex/wrap, gap .5rem, align center). `.app-filter-card` is a
  lighter card (`padding: .85rem 1rem`) so it reads as a toolbar surface
  without dwarfing the stat cards; it sits as a separate sibling above
  `.stat-card`s and never contains totals. `#report-year` keeps its
  `form-select` class plus a pill-ish compact width (`app-filter-select`); tag
  dropdown button and `#clear-filters` are pill buttons (`.app-pill`); the
  transaction count uses a muted pill (`app-count-pill`). All existing
  ids/attributes (`#report-year`, `input[data-tag-id]`, `#filter-untagged`,
  `#clear-filters`) unchanged. Because yearly and monthly share this partial,
  both get the filter card.
- `partials/totals-cards.hbs`: three cards in
  `row row-cols-1 row-cols-md-3 g-3`; each `.card.stat-card.h-100` has
  `data-stat="expense|income|net"`, a `.stat-card-head` with uppercase muted
  `.stat-label` and a 40px tinted `.stat-icon` circle containing the matching
  icon (`expense`, `income`, `net`), then the existing
  `<div class="display-6 ...">` figure — exactly **three** `.display-6`
  elements on the page. Expenses figure uses default ink (not red); income uses
  `text-success`; net uses ink. Keep the transaction-count line below
  (`.app-meta`).
- `reports-yearly.hbs`: `#reports-alert`, filters, totals; chart inside
  `<section class="app-card">` with `.app-card-head` title "Monthly spending"
  and the existing `#series-toggle` `btn-group` styled as `.app-segmented`
  (active segment dark ink pill; keep buttons' `data-series` and `active`
  toggling); `.report-chart` wrapper keeps `role="img"`, `aria-label`, 300px
  height and `#monthly-bar`. Month table inside a `.app-card` with title
  "Months". Tag section inside a `.app-card` with title "By tag" containing the
  doughnut (`#tag-doughnut`, `role="img"`, aria-label) and tag breakdown table.
  Empty state replaces the chart card as before; month table stays.
- `reports-monthly.hbs`: keep `.breadcrumb` markup (`.breadcrumb-item.active`
  must remain); filters, totals; doughnut + tag table in `.app-card`; Days
  section `.app-card`; Transactions section `.app-card` containing existing
  transactions table and pagination footer (`#page-prev`, `#page-next`).
- `partials/day-table.hbs`, `partials/transactions-table.hbs`,
  `partials/month-table.hbs`, `partials/tag-breakdown-table.hbs`: keep all
  classes the tests query (`table table-sm table-hover align-middle`,
  `text-body-tertiary`, `text-success`, `data-month`, `[data-filter-tag]`,
  `.btn-link` "Open" link); tables inherit the global card/table styling.
  `data-filter-tag` buttons become small soft pills.
- `partials/empty-state.hbs`: keep the message and link, add class
  `app-empty-state` (still `.alert.alert-secondary` so existing assumptions
  hold) styled as a centred white card with an `inbox` icon.
- `partials/tag-chip.hbs` and `js/components/tag-chips.js#chipHtml` render the
  same new markup:

  ```html
  <span class="badge rounded-pill app-tag">
    <span class="app-tag-dot" style="background-color: {{color}}"></span>{{name}}
  </span>
  ```

  `.app-tag`: neutral `--buu-surface-subtle` background, ink-soft text,
  `1px solid var(--buu-border)`, weight 600; `.app-tag-dot`: 8px circle,
  `flex: 0 0 auto`. This keeps arbitrary user colours from breaking contrast.
  Escape colour/name as today.

### 006.5 Charts (`js/components/chart.js`, `js/views/reports.js`)

- `chart.js` exports `PALETTE`:
  `{ expense: '#f26422', income: '#1f9d7a', net: '#16181d', untagged: '#9aa1ac', other: '#d1d5db', grid: '#eceef2', tick: '#7c8492', surface: '#ffffff' }`.
- `reports.js` uses `chart.PALETTE[series]` (remove hardcoded `#dc3545`,
  `#198754`, `#0d6efd`). `chart.js` uses `PALETTE.untagged` and
  `PALETTE.other`; still buckets >8 slices into "Other" and keeps the full
  table.
- Bar chart options: `borderRadius: 8`, `borderSkipped: false`,
  `maxBarThickness: 28`, grid colour `PALETTE.grid` (x grid hidden), tick
  colour `PALETTE.tick`, tooltip dark ink background, `cornerRadius: 10`,
  white text, no legend.
- Doughnut options: `cutout: '70%'`, `borderColor: PALETTE.surface`,
  `borderWidth: 2`, bottom legend with `usePointStyle: true`, `boxWidth: 8`,
  label colour `--buu-ink-soft` (`#4b5260`), padding 16, same dark tooltip.
- Accessibility wrapper/aria labels and destroy-before-create lifecycle are
  unchanged, **superseded for in-place updates by `016-report-live-updates.md`**
  (matching canvas/type instances are updated with Chart.js `update()` and
  animate; destroy only when the chart is hidden/replaced or the view
  unmounts).

### 006.6 Transactions, Tags, Rules views

**No floating action toolbars above list cards.** Page-level actions live in
the **table card's header** (`.app-card-head`), the same header pattern used
by report cards — there is no orphan toolbar row between the topbar and the
card. Card-header actions use `btn btn-sm` consistently: primary for the main
create action, `btn-outline-secondary` for secondary actions,
`btn-danger` for bulk delete. Each card header has an `<h2 class="app-card-title">`
label on the left and its actions on the right (wrapped in `.app-toolbar`).

**Row action buttons are identical across all three tables.** Every row action
group is `<div class="btn-group btn-group-sm">`; non-destructive actions are
`<button type="button" class="btn btn-sm btn-outline-secondary" …>`, and the
destructive action is
`<button type="button" class="btn btn-sm btn-outline-danger" …>`. No table may
omit `btn-sm` or use a different outline/size combination.

- `transactions-list.hbs`: remove the in-content `<h1>` and the standalone
  toolbar above the card. The table's `.app-card` starts with `.app-card-head`
  containing `<h2 class="app-card-title">All transactions</h2>` and
  `#bulk-delete-button` (`btn btn-sm btn-outline-danger`, matching the row
  Delete button's outline style) with **exact** text `Delete selected` /
  `Delete selected (N)` and disabled state. Keep checkbox column
  (`#select-all-transactions`, `input[data-action="select-transaction"]`),
  `tr[data-transaction-id]`, `[data-tags-for]`, and the empty-state text
  `No transactions yet. Import a CSV first.`.
  The **Tags** cell contains only the tag chips (`[data-tags-for]`); all row
  actions live in the **Actions** cell's single `btn-group btn-group-sm` in
  order: Edit (`data-action="edit-transaction"`, outline-secondary), Edit tags
  (`data-action="edit-tags"`, outline-secondary), Delete
  (`data-action="delete-transaction"`, outline-danger). `views/transactions.js`
  maps `income: tx.amountMinor > 0` and the template adds `text-success` to
  income amounts.
- `tags-list.hbs`: remove the in-content `<h1>` and standalone toolbar. The
  table's `.app-card` starts with `.app-card-head` containing
  `<h2 class="app-card-title">All tags</h2>` and `#new-tag`
  (`btn btn-sm btn-primary`). Row actions: Edit and Merge into… are
  `btn btn-sm btn-outline-secondary`, Delete is `btn btn-sm btn-outline-danger`.
  Keep `tr[data-tag-id]` and `data-action="edit|merge|delete"`.
- `rules-list.hbs`: remove the in-content `<h1>` and standalone toolbar. The
  table's `.app-card` starts with `.app-card-head` containing
  `<h2 class="app-card-title">Tagging rules</h2>` and a `.app-toolbar` with
  `#reapply-button` (`btn btn-sm btn-outline-secondary`) and `#new-rule`
  (`btn btn-sm btn-primary`). Row actions: Edit
  `btn btn-sm btn-outline-secondary`, Delete `btn btn-sm btn-outline-danger`.
  Keep `#rules-table`, `tr[data-rule-id]`, drag handle,
  `data-action="toggle"` switch, edit/delete buttons, and `<code>` cells.
- All modals (`tag-form`, `tag-delete-modal`, `tag-merge-modal`,
  `transaction-edit-modal`, `transaction-delete-modal`,
  `transaction-tags-editor`, `rule-form`, `reapply-dialog`) get
  `modal-dialog-centered` on the dialog and rely on the global modal/input/button
  styling. All ids (`#rule-save`, `#edit-submit`, `#delete-confirm-button`,
  `#transaction-edit-modal`, …) and data hooks stay unchanged.

### 006.7 Import wizard

- `import-wizard.hbs`: remove in-content `<h1>` and the
  `<div class="row justify-content-center"><div class="col-12 col-xl-10">`
  width wrapper. The import view must fill the **same full content width** as
  reports/transactions/tags/rules (direct child of `#app` / `.app-content`, no
  `col-xl-10` constraint). Use a plain full-width root
  `<div class="app-import">` (`display: flex; flex-direction: column;
  gap: 1.25rem; min-width: 0; width: 100%`). Keep `#import-stepper` as
  `<ul class="nav nav-pills app-stepper">` with the same `.nav-link` items and
  `data-step` attributes (`active`/`text-success` classes preserved);
  `#import-alert` and `#import-step` stay. Stepper pills get numbered circles
  and orange active state; done steps get a success tint.
- `import-step-file.hbs`: `.app-dropzone` on `#drop-zone` (dashed 2px
  `--buu-accent-soft-2` border, `--buu-accent-soft` tint, 20px radius, upload
  icon `<use href="#icon-upload">`), keep `#drop-zone`, `#file-input`,
  `#file-status`, and the "Choose file" button label.
- `import-step-map.hbs`: cards keep `.card`/`.card-body`; option grid and
  header-row selector use the global field/table styling; keep every id
  (`#opt-*`, `#header-*`, `#map-*`) and warning markup.
- `import-step-preview.hbs`: keep `.card`/`.card-body` (tests read
  `#import-preview .card-body`), summary badges keep `.badge.bg-success`,
  `.bg-warning`, `.bg-danger`; preview table keeps `.preview-table`; keep
  `#commit-button`, `#back-to-map`, `#opt-duplicates`.
- `import-step-result.hbs`: four stat cards keep `.card`/`.card-body`; result
  links/buttons styled as pills; keep `#start-over` and hrefs.

### 006.8 Responsive & accessibility

- `@media (max-width: 991.98px)`: `.auth-layout` becomes one column;
  `.auth-hero { display: none; }` — **hide the hero entirely** (no compact
  banner or brand strip). `.auth-panel` becomes the full viewport: margin 0,
  radius 0, `min-height: 100vh`, padding 1.5rem, content centred; the auth card
  remains max-width 400px.
- `@media (max-width: 767.98px)`: `.app-shell` padding 8px, gap 8px; sidebar
  becomes a 64px icon rail (`--buu-rail-width`): `.app-brand-name`,
  `.app-nav-label` hidden (`display: none`), brand mark centered, nav links
  centered 44×44px with `aria-label`/`title` carrying the label; sidebar
  remains sticky/full height with hidden scrollbar. Topbar title 1.2rem;
  `.app-user-email` hidden, avatar remains; content stacks single-column;
  tables scroll inside `.table-responsive`; no horizontal page overflow.
  **Superseded in part by `036` and `038`:** at `≤ 575.98px` the rail becomes
  a fixed bottom icon-only tab bar, list tables render as compact stacked cards
  (`app-stack-table`) instead of scrolling, row actions collapse into the "⋯"
  popup menu, the Months table renders month rows without a Count column, and
  modals are full-screen; footer links live in the account menu on all widths;
  transaction rows are clickable to select at all widths. At `576–767.98px` the
  rail stays but list tables still stack and row actions are icon-only. See
  `036-mobile-and-small-screens.md` and `038-mobile-layout-refinements.md` for
  the authoritative tiers.
- Never rely on colour alone: active nav has `aria-current="page"` + class;
  tag chips show a colour dot plus the tag name; error/success text remains.
- Exactly one `h1` per rendered page (topbar title on app routes; auth card
  heading on auth routes). Landmarks: `<nav aria-label="Primary">`,
  `<main id="app">`, `<header id="app-topbar">`.
- Keyboard: all links/buttons reachable; visible `:focus-visible` ring; modal
  focus handling remains Bootstrap's.
- `@media (prefers-reduced-motion: reduce)`: hover/focus transitions on app
  components are disabled; spinners are left functional.
- Decorative SVGs are `aria-hidden="true" focusable="false"`.

## Edge cases

- **Bootstrap CSS ordering** — `app.css` must be linked after
  `bootstrap.min.css`; overrides target Bootstrap classes directly
  (`.btn-primary`, `.card`, `.table`, `.form-control`, …), not only `:root`
  variables.
- **Existing tests and selectors** — all ids, `data-*` hooks, `.display-6`
  count (3 on reports), `.badge.bg-danger/.bg-success` on import preview,
  `.breadcrumb-item.active`, `#import-preview .card-body`,
  `#import-stepper .nav-link.active`, `#bulk-delete-button` text, and empty-state
  copy stay intact. `env.js` must use the new shell body markup.
- **Auth routes render in `#app`** — the shell class `app-shell--auth` hides
  sidebar/topbar; no `#nav-user-email` exists while logged out, and it appears
  again after login (existing auth tests depend on both).
- **Unknown/empty hash** — render shell (authenticated) with title `Buujai` and
  no active nav; redirects still resolve `#/` → `#/reports/<year>` as before.
- **Long email / long titles** — email truncates with ellipsis in the topbar
  (full value remains in DOM/text); long transaction titles wrap inside table
  cells instead of widening the page; tables scroll horizontally when needed.
- **Arbitrary tag colours** (including white or very light) — chips render a
  colour dot against a neutral pill, dot gets a subtle inset ring/border so
  light colours remain visible; no contrast failure in chip text.
- **Modals/dropdowns in happy-dom** — Bootstrap JS is a stub; functional tests
  continue to query the controls directly. Visual popover/backdrop/transition
  appearance is `[browser-manual]`.
- **Charts** — canvas text/grid colours are passed in Chart.js options (canvas
  cannot use CSS variables reliably); palette constants are shared from
  `chart.PALETTE` so views and wrapper agree. Empty/filtered-to-nothing states
  still show no chart and no canvas errors.
- **Spinners** — inside `.btn-primary` a spinner inherits white
  (`currentColor`); standalone page spinners use the accent colour.
- **Print / zoom** — not a target; layout is fluid down to 320px width without
  horizontal scroll.
- **Offline/no build** — no external URLs, no `@import` of fonts, no new fetch
  beyond `/api/*`; icons are injected inline SVG.

## Acceptance criteria

Tag every criterion with its verification tier (`[unit]`, `[api]`, `[browser]`,
`[browser-manual]`). Existing suites must remain green; the new suites are
`tests/uiTokens.test.js` (`[unit]`) and
`tests/browser/ui-refresh.ui.test.js` (`[browser]`).

### Design tokens & offline assets ([unit] — `tests/uiTokens.test.js`)

- [ ] `[unit]` Given `src/client/css/app.css`, then it defines the tokens
      `--buu-bg: #f4f5f7`, `--buu-surface: #ffffff`, `--buu-accent: #f26422`,
      `--buu-accent-strong: #c94812`, `--buu-radius-card: 20px`,
      `--buu-sidebar-width: 248px`, and `--buu-rail-width: 64px`.
- [ ] `[unit]` Given `src/client/css/app.css`, `src/client/index.html`, and all
      templates, then there is no external `http://`/`https://` stylesheet,
      script, font, or `@import` URL.
- [ ] `[unit]` Given `src/client/index.html`, then `app.css` is linked **after**
      `vendor/bootstrap.min.css`, and
      `<html lang="en" data-bs-theme="light">` is present.

### Shell, navigation & icons ([browser] —
`tests/browser/ui-refresh.ui.test.js`)

- [ ] `[browser]` Given an authenticated boot on `#/reports/2026`, then
      `#app-shell` does not have `app-shell--auth`, `#app-nav` contains 5
      `a.app-nav-link` links with hrefs `#/reports`, `#/transactions`,
      `#/import`, `#/tags`, `#/rules`, and `#app-topbar-title` reads `Overview`.
- [ ] `[browser]` Given the same view, then the `overview` nav link has classes
      `app-nav-link active`, `aria-current="page"`, and
      `svg.app-icon use[href="#icon-overview"]`; every sidebar icon has
      `aria-hidden="true"`.
- [ ] `[browser]` Given I navigate to `#/transactions`, then
      `#app-topbar-title` reads `Transactions`, the active nav link is
      `transactions` (and only it), `#nav-user-email` still shows the account
      email, and `#logout-button` is present in `#app-topbar`.
- [ ] `[browser]` Given each of `#/import`, `#/tags`, `#/rules`, then the
      topbar title and active nav key match their mapping (Import, Tags,
      Rules), and `#app-nav` remains rendered.
- [ ] `[browser]` Given any authenticated app route, then the document contains
      exactly one `h1` element, it is `#app-topbar-title`, and its text equals
      the route title.
- [ ] `[browser]` Given the app boots, then `document.getElementById('app-icon-sprite')`
      exists exactly once and contains `<symbol>` elements for all names in
      `ICON_NAMES`; calling `ensureSprite()` again does not add a second sprite.
- [ ] `[browser]` Given an unauthenticated (or freshly logged-out) boot at
      `#/login`, then `#app-shell` has class `app-shell--auth`, `#app-nav` and
      `#app-topbar` are empty, and `#nav-user-email` / `#logout-button` are
      absent.
- [ ] `[browser]` Given logout is triggered from `#logout-button`, then the app
      still calls `POST /api/session/logout`, navigates to `#/login`, and the
      shell switches to auth mode (`app-shell--auth`).

### Auth layout ([browser])

- [ ] `[browser]` Given an unauthenticated boot at `#/login`, then
      `#login-form` renders inside `.auth-layout` with one `.auth-hero`
      containing the `Buujai` brand and one `.auth-panel`; `#login-email`,
      `#login-password`, `#login-submit` are present; the panel contains the
      only `h1`.
- [ ] `[browser]` Given `#/setup`, then `.auth-layout` renders with the same
      hero/panel structure and `#setup-form`, `#setup-email`,
      `#setup-password`, `#setup-password-confirm`, `#setup-submit` are present.
- [ ] `[browser]` Given a failed login, then `#auth-error` is rendered inside
      `.auth-card` with the existing message; given a successful login, then
      the shell renders with `#app-nav` and `#nav-user-email`.

### Reports styling & charts ([browser])

- [ ] `[browser]` Given `#/reports/2026` with data, then the view contains
      three `.display-6` elements inside `.stat-card[data-stat]` cards
      (`expense`, `income`, `net`), the expense figure has no `text-danger`
      class, and the income figure has `text-success`.
- [ ] `[browser]` Given the yearly view, then `#monthly-bar` is inside a
      `.app-card`, `tr[data-month]` rows are inside a `.app-card`, the tag
      doughnut and tag table are inside a `.app-card`, and the filter controls
      (`#report-year`, tag checkboxes, `#clear-filters`, count pill) sit in a
      `.app-toolbar` inside a **separate** `.app-card.app-filter-card` that
      contains no `.stat-card` or `.display-6`; the same holds on the monthly
      view.
- [ ] `[browser]` Given the yearly view renders its bar chart, then the Chart
      instance has `data.datasets[0].backgroundColor === '#f26422'`; toggling
      `#series-toggle [data-series="income"]` rebuilds it with `'#1f9d7a'` and
      toggling `net` uses `'#16181d'` (no network request, existing toggle
      `active` behaviour intact).
- [ ] `[browser]` Given the tag doughnut is created, then its options include
      `cutout === '70%'`, dataset border colour `'#ffffff'`, and legend
      `position === 'bottom'` with `usePointStyle === true`.
- [ ] `[browser]` Given a monthly view `#/reports/2026/03`, then
      `.breadcrumb-item.active` still reads `March`, the doughnut/day/
      transactions sections each sit in `.app-card`, and `#page-prev` /
      `#page-next` remain in the footer.
- [ ] `[browser]` Given a year with no transactions, then the empty state
      carries class `app-empty-state`, shows the existing "No transactions…"
      message and import link, no chart is created, and the 12 month rows
      remain in their card.

### Transactions, tags, rules ([browser])

- [ ] `[browser]` Given `#/transactions`, then the table is inside `.app-card`,
      there is no in-content `h1` and no `.app-toolbar` that is a direct child
      of `#app`, `#bulk-delete-button` is inside that card's `.app-card-head`,
      is disabled with text `Delete selected`, and selecting two rows keeps the
      exact text `Delete selected (2)`.
- [ ] `[browser]` Given a transaction row, then tag chips render as
      `span.badge.rounded-pill.app-tag` containing
      `span.app-tag-dot[style*="background-color"]`; editing tags and the row
      edit/delete controls still work via their existing hooks.
- [ ] `[browser]` Given `#/tags` and `#/rules`, then each list's actions sit in
      its table card's `.app-card-head` (`#new-tag`; `#reapply-button` +
      `#new-rule`), its table is inside `.app-card`, there is no standalone
      `.app-toolbar` above the card, and no in-content `h1` is rendered.
- [ ] `[browser]` Given rows in `#/transactions`, `#/tags`, and `#/rules`, then
      every row action group is `btn-group.btn-group-sm`, every non-destructive
      row button has classes `btn btn-sm btn-outline-secondary`, and every
      Delete row button has classes `btn btn-sm btn-outline-danger` (no table
      omits `btn-sm` or mixes button styles).
- [ ] `[browser]` Given a transactions row, then the Tags cell contains only
      the tag chips (no button), and the Actions cell's `btn-group` contains
      Edit, Edit tags, and Delete in that order with the `data-action` hooks
      `edit-transaction`, `edit-tags`, `delete-transaction`.
- [ ] `[browser]` Given `#/transactions`, then `#bulk-delete-button` has
      classes `btn btn-sm btn-outline-danger`, matching the row Delete button
      style, while keeping its disabled state and exact label behaviour.
- [ ] `[browser]` Given the tag edit modal or rule form opens, then the modal
      dialog has `modal-dialog-centered` and `#rule-save` / `#tag-save`
      remain functional.

### Import wizard ([browser])

- [ ] `[browser]` Given `#/import`, then `#import-stepper` is inside
      `.app-stepper` with 4 `[data-step]` items and `.nav-link.active` on
      `file`; there is no in-content `h1`; the wizard root is a full-width
      `.app-import` with no `.col-xl-10` / centered `row` wrapper, matching the
      content width of the other views.
- [ ] `[browser]` Given the File step, then `#drop-zone` has class
      `app-dropzone` and contains an `svg.app-icon use[href="#icon-upload"]`.
- [ ] `[browser]` Given a preview step, then `#import-preview .card-body`
      still contains the summary `.badge.bg-success` / `.bg-danger` badges and
      `#commit-button` remains present.

### Existing behaviour regression ([browser] / [api])

- [ ] `[browser]` All existing browser suites (`import`, `tagging`, `reports`,
      `transactions`, `auth`, `network`) pass unchanged in behaviour, using the
      updated `env.js` shell body markup.
- [ ] `[browser]` Given any UI interaction, then `env.fetchLog` contains only
      `/api/...` requests (no font/icon/asset fetches from app code).
- [ ] `[api]` No API changes: all existing route tests pass unchanged.

### Visual / real-browser checklist (`[browser-manual]`)

- [ ] Given a 1440px-wide browser on `#/reports/2026`, the layout matches the
      design language: light grey canvas, floating white rounded sidebar and
      cards, orange active nav, soft shadows, no stock Bootstrap navy/grey.
- [ ] Given a 390px-wide viewport, the sidebar is a 64px icon rail with labels
      hidden and `aria-label`/tooltips intact, content is single column, tables
      scroll horizontally, and there is no page-level horizontal scroll.
      **Superseded by `036`/`038`:** the 390px viewport now shows an icon-only
      bottom tab bar, compact stacked row cards, and the month-rows table
      instead; the 64px rail applies at `576–767.98px`.
- [ ] Given `#/login` and `#/setup`, the split orange hero + white form panel
      renders with the brand, gradient, spacing, and rounded corners on desktop;
      at compact/mobile widths (`≤ 991px`) the hero is completely hidden and the
      form panel fills the viewport.
- [ ] The transactions, tags, and rules action buttons sit inside their table
      card headers (no floating buttons above the card) and all three tables
      have visually identical Edit/Delete row buttons; the reports filter bar
      is its own card above the stat cards.
- [ ] The import wizard fills the same content width as the reports and list
      pages (no narrower centred column).
- [ ] Given a real browser, the Bootstrap dropdown (`#nav-user-menu`), modals
      (backdrop, focus, centering), and toasts (fade + auto-dismiss) open and
      look correct with the new radii/shadows.
- [ ] Given a real canvas, the bar chart shows orange rounded bars with subtle
      grid lines and readable tick labels; the doughnut shows a 70% cutout,
      white slice borders, and a point-style legend; nothing clips at any
      breakpoint.
- [ ] Tab through the sidebar, filters, forms, and buttons: the orange
      `:focus-visible` ring is clearly visible on every control, text contrast
      is comfortable, and icons are not announced by screen readers.
- [ ] With `prefers-reduced-motion: reduce` enabled, hover/focus transitions are
      suppressed while loading spinners still spin.

## Task breakdown

1. **Design tokens & global CSS.** Rewrite `src/client/css/app.css`: token
   definitions, Bootstrap variable + component overrides (buttons, forms,
   cards, tables, dropdowns, modals, alerts, badges, toasts, spinners), app
   shell/sidebar/topbar, auth layout, report cards/stat cards/segmented
   toggle/toolbar, chips, import dropzone/stepper, responsive breakpoints,
   `:focus-visible`, and reduced-motion rules.
2. **Icons.** Add `src/client/js/util/icons.js` (`ensureSprite`, `ICON_NAMES`,
   `spriteId`, required symbols); call `icons.ensureSprite()` from
   `src/client/js/main.js` before `router.start()`.
3. **Shell markup & partials.** Update `src/client/index.html` body (shell
   wrapper, `data-bs-theme="light"`, meta theme-color) and mirror it in
   `tests/browser/env.js`. Rewrite `templates/partials/app-nav.hbs` as the
   sidebar; add `templates/partials/app-topbar.hbs`.
4. **Router integration.** Update `src/client/js/router.js`: route title/active
   nav mapping, sidebar/topbar rendering on protected routes, auth-mode class
   and empty hosts on `#/login`/`#/setup`, `#logout-button` binding in the
   topbar, avatar initial. Preserve guard/redirect/download behavior.
5. **Auth views.** Add `templates/partials/auth-hero.hbs`; restructure
   `templates/login.hbs` and `templates/setup.hbs` into the split layout while
   preserving every form id, notice/error id, busy spinner, and copy asserted
   by tests.
6. **Reports.** Update `reports-yearly.hbs`, `reports-monthly.hbs`, and partials
   `totals-cards`, `report-filters`, `month-table`, `tag-breakdown-table`,
   `day-table`, `transactions-table`, `empty-state`, `tag-chip` to the card/
   toolbar/segmented design; update `js/components/chart.js` (`PALETTE`,
   options) and `js/views/reports.js` to use `chart.PALETTE`. Update
   `js/components/tag-chips.js#chipHtml` to the new chip markup.
7. **Transactions, tags, rules.** Update `transactions-list.hbs`,
   `tags-list.hbs`, `rules-list.hbs` (remove in-content `h1`, card wrappers,
   toolbars, chip/row styling), add the `income` flag in
   `views/transactions.js`, and add `modal-dialog-centered` / consistent
   classes to all modal templates.
8. **Import wizard.** Restyle `import-wizard.hbs`, `import-step-file.hbs`,
   `import-step-map.hbs`, `import-step-preview.hbs`, `import-step-result.hbs`
   and related row partials; keep all ids/data hooks and `.badge.bg-*` classes.
9. **Tests.** Add `tests/uiTokens.test.js` and
   `tests/browser/ui-refresh.ui.test.js` covering the criteria above; run
   `bun test` and keep every existing suite green (adjust only assertions that
   would contradict this spec's explicitly updated visual contract, e.g.
   expense colour, and never remove a behavioural assertion).
10. **Docs sync.** Confirm `AGENTS.md` §UI conventions and the revision notes
    in `001`–`005` match this spec.

## Revision 006.1 — layout follow-ups (from review)

Status: ready for implementation on top of 006. Fixes four visual inconsistencies
observed after the first pass:

1. **Auth hero hidden on compact/mobile.** Remove the compact brand banner
   media-query rules; at `max-width: 991.98px` set `.auth-hero { display: none; }`
   and let `.auth-panel` fill the viewport (§006.2, §006.8).
2. **Consistent table row actions.** Add the missing `btn-sm` class to
   tags/rules row buttons and standardise every row action group across
   transactions, tags, and rules on `btn-group btn-group-sm` +
   `btn btn-sm btn-outline-secondary` / `btn btn-sm btn-outline-danger`
   (§006.6).
3. **Import width.** Remove the
   `<div class="row justify-content-center"><div class="col-12 col-xl-10">`
   wrapper from `import-wizard.hbs`; render a full-width `.app-import` root so
   `#/import` matches the content width of all other views (§006.7).
4. **Action/filter placement.** Delete the floating `.app-toolbar` rows above
   the transactions/tags/rules cards and move their actions into each table
   card's `.app-card-head` (`#bulk-delete-button`; `#new-tag`;
   `#reapply-button` + `#new-rule`). Card-header actions use `btn btn-sm`
   consistently. Give the report filters their own
   `.app-card.app-filter-card` above the stat cards (§006.4, §006.6).

Also update `tests/browser/ui-refresh.ui.test.js` with the new assertions in
the acceptance criteria above (filter card, card-header actions, identical row
button classes, full-width import root) and adjust any existing test that
assumed the old top toolbar location. No behaviour, id, or data hook changes.

## Revision 006.2 — transaction actions consistency (from review)

Status: ready for implementation on top of 006.1.

1. **Move Edit tags into the Actions column.** The Tags cell in
   `transactions-list.hbs` displays only `[data-tags-for]` chips. Put the
   `Edit tags` button inside the Actions cell's `btn-group btn-group-sm`, in
   order `Edit`, `Edit tags`, `Delete` (all secondary buttons
   `btn btn-sm btn-outline-secondary`, Delete `btn btn-sm btn-outline-danger`).
   Keep all `data-action` / `data-transaction-id` hooks unchanged.
2. **Bulk delete style matches row delete.** Change `#bulk-delete-button` from
   `btn btn-sm btn-danger` to `btn btn-sm btn-outline-danger`; keep exact text
   and disabled behaviour.

Update `tests/browser/ui-refresh.ui.test.js` with the two added criteria
(Tags cell has no button and Actions order/hooks; bulk button class). Keep all
existing suites green.

## Revision 006.3 — superseded by 007 and 008

Status: ready for implementation on top of 006.1/006.2.

`007-report-overview-refinements.md` supersedes these visual/DOM details:

- **§006.4 report filters:** the filter card now also carries `#report-context`
  (`Overview · YYYY` / `Month YYYY`) and always-visible `#report-month` (All
  months + Jan–Dec). The monthly breadcrumb above the filter card is removed.
- **§006.4 totals cards:** the `.app-meta` transaction-count line below the
  three cards is removed; the count appears only in `.app-count-pill`.
- **§006.4 reports views:** Monthly spending and By tag are side-by-side cards
  on `lg+` (`#monthly-spending-card`, `#by-tag-card`); the yearly month table is
  transposed (`tr[data-metric]` rows, clickable `th[data-month] button`); the
  monthly Days card/`partials/day-table.hbs` is deleted; the tag table has no
  Filter button (`[data-filter-tag]` is the row), shows top 5 + `Others`/
  `Show fewer` + Untagged; an empty month hides the tag and transaction cards
  and shows a primary Import CTA in `.app-empty-state`.
- **§006.4 `partials/empty-state.hbs`:** the action link becomes
  `btn btn-primary btn-sm`; `.alert.alert-secondary.app-empty-state` and the
  message/link href remain.

`008-list-pagination-and-actions.md` supersedes:

- **§006.4 monthly transactions table:** `Open` is removed; the Actions cell
  uses the same Edit / Edit tags / Delete `btn-group.btn-group-sm` controls as
  the transactions list.
- **§006.6 transactions/tags/rules:** each list is paginated at 50 rows with
  `partials/pagination.hbs` (`#page-prev`/`#page-next`, `pageStart–pageEnd of
  total`); the existing card-head action placement and row action styles stay.

## Revision 006.4 — Privacy view & 6-item nav (009)

Status: ready for implementation on top of 006.1–006.3.

- **Sidebar/nav:** add a 6th item `{ key: 'privacy', label: 'Privacy',
  href: '#/privacy', icon: 'privacy' }`; add `icon-privacy` to the sprite.
  `#/privacy` renders `views/privacy.js` with topbar title `Privacy`.
  006's “5 nav links”/“five existing areas” contract is superseded; update
  `ui-refresh.ui.test.js` nav assertions accordingly.
- **Privacy view styling:** use the standard shell/cards style — ONE `.app-card`
  (`#redaction-rules-card`) with `.app-card-head`/`.app-card-title` and
  card-header actions (`#scrub-existing-button` left of `#new-redaction-rule`),
  a `.table-responsive` rules table paginated 50 rows/page with the shared
  `partials/pagination.hbs` footer, `btn-group.btn-group-sm` row actions
  (Up/Down/Edit `btn-sm btn-outline-secondary`, Delete `btn-sm btn-outline-danger`),
  masked pattern text (`••••••`) with a `btn btn-sm btn-link` Show/Hide toggle,
  centered Bootstrap modals (`redaction-rule-form`, `vault-password-modal`,
  delete/reset/scrub-preview), `.alert.alert-warning` for the locked-vault
  notice, `.alert.alert-danger` for errors, and `spinner-border spinner-border-sm`
  on busy confirm buttons. (Revision 009.1 also removes the separate
  Existing transactions card and the browser-storage key.)
- **Import warning:** `#import-redaction-warning` is an `.alert.alert-warning`
  inside the Map/Preview content; no new layout pattern.
- **No new dependencies/tokens/charts.** See `009-pii-redaction.md` §UI spec for
  all DOM hooks and acceptance criteria.

## Open questions

- **Accent colour.** The spec adopts orange
  (`--buu-accent: #f26422` / interactive `--buu-accent-strong: #c94812`) as
  Buujai's brand accent. Confirm that is desired (vs keeping a neutral/blue
  brand and using orange only as a highlight).
- **Typography.** A geometric sans would match the target aesthetic. This spec
  uses the system font stack to keep the app offline with zero assets. If a
  specific font is wanted, vendoring a single `.woff2` file is a small
  follow-up; confirm whether the system stack is acceptable.
- **Sidebar labels.** The spec labels the first item **Overview** (with
  `icon-overview`). A typical finance dashboard says "Dashboard"; confirm
  Overview is the preferred wording for a budgeting app.
- **Dark mode.** Explicitly out of scope here; confirm light-only is fine for
  now.
- **Out-of-scope widgets.** Search, notifications, status badges, trend
  deltas, accounts, and budgets typical of finance dashboards are intentionally
  not built (no backing data). Confirm nothing there is expected as part of
  this refresh.
