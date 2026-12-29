# 024 — License (AGPL-3.0-or-later)

> Status: implemented
> Owner: javascript-architect
> Revised: `024.1` (user feedback, 2026-12-26) — the Source link is **icon-only**
> (GitHub mark from the icon sprite, no visible "Source code" text) and moved:
> `#auth-source-link` is a footer at the bottom of `.auth-panel` on `#/login` /
> `#/setup` (not in the auth hero), and `#nav-source-link` is pinned to the
> bottom of the sidebar. The user's `src/client/img/github_{white,black}.svg`
> files are folded into `js/util/icons.js` as `#icon-github` and removed.
> Revised: `024.2` (user feedback, 2026-12-26) — the Source link is
> **right-aligned** in both places: bottom-right of the sidebar (`align-self:
> flex-end`) and bottom-right of `.auth-panel` (`right: 1rem`, no horizontal
> centering). The mobile-rail centering override is removed (right-aligned at
> all widths).
> Revised by: `035-about-panel-and-footer-links.md` — the icon-only Source link
> remains the single URL location and keeps its ids, but now sits last in the
> bottom-right `partials/footer-links.hbs` icon group (What's new, About,
> GitHub) on login/join and the sidebar, and full license texts are bundled
> under `src/client/licenses/` for the About modal.
> Revised by: `038-mobile-layout-refinements.md` — when signed in, the
> footer-links group (What's new, About, GitHub source) now lives inside the
> account dropdown menu on **all** widths (`partials/app-topbar.hbs`,
> `li.app-account-footer-item`), not in the sidebar; `#nav-source-link` id
> stays; `#auth-footer-links` stays at the bottom-right of `.auth-panel` on
> login/join.
> Revised by: `027-vendor-and-base-image-updates.md` — the vendored files under
> `src/client/vendor/` are now **generated** (git-ignored) by
> `scripts/sync-vendor.js` from the MIT-licensed npm packages declared as exact
> `dependencies` in `package.json` (`bootstrap`, `chart.js`, `handlebars`,
> `requirejs`, `requirejs-text`); the sync copies upstream bytes verbatim so
> their license banners/notices stay intact, and `tests/vendor.test.js` guards
> the generated files against `node_modules` and the banner versions. No
> hand-editing or minifying of vendor files.
> Implemented: partial hash arguments verified against the vendored Handlebars
> 4.7.8 (no fallback needed); the partial is registered as an `hbs!` dependency
> in `js/views/auth.js` and `js/router.js`; the external-URL guard in
> `tests/uiTokens.test.js` now allows a plain navigation `<a href>` in
> `source-link.hbs` while still forbidding resource-loading tags/attributes.
> Depends on: `AGENTS.md` (updated by this spec: new **License** section and
> repository layout entries), `019-fly-io-deployment.md` (public deployment at
> `https://buujai` — AGPL §13 network clause applies), `015` (test tiers and
> repo-guard test pattern from `tests/deployConfig.test.js`).
> Related: `docs/licenses/AGPL-3.0-or-later.txt` (canonical license text that
> the root `LICENSE` is copied from), `docs/requirements/_TEMPLATE.md`.
>
> This spec adds **no runtime dependency**, **no API/route change**, **no
> storage schema or payload-version change**, and **no change to the zero-
> knowledge encryption or testing model**. Only the two small Source links
> (§UI spec) touch the frontend.

## Summary & motivation

**User decision (2026-12-26):** Buujai is released under the **GNU Affero
General Public License, version 3 or later** (`AGPL-3.0-or-later`). The user's
stated intent:

- others **may copy, modify, host and sell products** based on Buujai;
- but **if they do, the code must stay open source and publicly available** —
  including when a modified version is only *hosted over a network*.

The AGPL is the license that matches that intent: it is a strong copyleft
license whose §13 ("Remote Network Interaction") closes the SaaS loophole that
plain GPL-3.0 leaves open — an operator of a modified version offered over a
network must let its users get the Corresponding Source at no charge. The user
declined the weaker alternatives (GPL-3.0 has no network clause; MPL-2.0
allows closed-source products around the code).

The repository currently carries **no license information at all**: there is
no `LICENSE` file, no `"license"` field in `package.json`, and no
`CONTRIBUTING.md`. Under default copyright law that means "all rights
reserved" and nobody may legally copy the code. This spec adds the licensing
files, the two license statements (`LICENSE` + `package.json`), a short
`CONTRIBUTING.md`, a repo-guard test, the AGPL §13 Source link (GitHub mark)
at the bottom of the auth page and of the sidebar, and the convention text in
`AGENTS.md`.

All vendored libraries (`src/client/vendor/`: RequireJS, Handlebars, Bootstrap,
Chart.js, text plugin — generated from the MIT npm packages per `027`) and the
dev dependencies (happy-dom, Playwright) are MIT / Apache-2.0, which are
one-way compatible with AGPL-3.0 — no conflict, and their own license
files/headers must be left intact.

## Goals

- Add `LICENSE` at the repository root with the **verbatim GNU AGPL v3 text**
  (byte-identical to `docs/licenses/AGPL-3.0-or-later.txt`).
- Record the SPDX identifier `AGPL-3.0-or-later` in `package.json`
  (keep `"private": true` — it only prevents accidental `npm publish`; it
  does not restrict the license).
- Add a short `CONTRIBUTING.md` stating inbound = outbound licensing (no CLA,
  no copyright assignment) and the existing contribution rules.
- Satisfy the AGPL §13 practical obligation with an **icon-only GitHub Source
  link** to `https://github.com/solvped/buujai` (the `origin` repository):
  - `#auth-source-link` is a **bottom-right footer** of `.auth-panel` on
    `#/login` and `#/setup` (visible at every viewport width);
  - `#nav-source-link` is **pinned to the bottom-right of the sidebar**
    (`#app-nav`).
  The URL lives in exactly one place — a shared Handlebars partial — so a
  repository move is a one-file edit. The visible mark is `#icon-github` from
  `js/util/icons.js`; the accessible name is `Source code on GitHub`
  (`aria-label` + `title`). No visible "Source code" text.
- Add `tests/license.test.js` guarding the repository-level invariants, and
  `tests/browser/license.ui.test.js` covering the two Source links.
- Update `AGENTS.md`: new **License** section and repository-layout entries
  for `LICENSE`, `CONTRIBUTING.md`, `docs/licenses/`.

## Non-goals

- **No CLA, no copyright assignment, no per-file SPDX headers** required.
  Adding an `SPDX-License-Identifier: AGPL-3.0-or-later` header to source files
  is optional and not tested; the root `LICENSE` + `package.json` field are
  authoritative.
- **No relicensing of vendored or third-party code**: files under
  `src/client/vendor/` keep their own MIT/Apache-2.0 notices; do not edit or
  strip them. Since `027` they are generated byte-for-byte from the npm
  packages by `scripts/sync-vendor.js`, so the notices come straight from
  upstream.
- **No license linting tooling, CI licensing workflow, REUSE compliance or new
  runtime/dev dependency.**
- **No change to `opencode.jsonc`, agent definitions, Fly.io deployment
  config, CSP (`default-src 'self'`) or the no-external-request rule.** The
  Source link is a plain `<a href>`; nothing is fetched from GitHub.
- **No `repository` / `homepage` / `license` metadata reformatting beyond the
  one `license` field**, and no change to `private` or version.
- **No Source link inside modals, Settings or the report/empty states** — the
  auth-panel footer (every unauthenticated visitor) and the sidebar (every
  authenticated visitor) are enough for §13 and keep the rest of the UI
  unchanged.
- **No visible text label** ("Source code") on the link — icon-only with an
  `aria-label`/`title` accessible name; no extra `img/` asset and no
  white/black color-swapped SVG pair.
- **No legal advice**; this spec records the user's license choice, it does
  not evaluate legal risk.
- **No tests for license files in `docs/requirements/`** other than the
  invariants listed below.

## User stories & flows

- As a developer who wants to reuse Buujai, I find `LICENSE` and
  `package.json#license` at the root, so I know I can copy, modify, host and
  sell it provided I share the source of my version under the same license.
- As a user of a deployed Buujai instance, I see a GitHub-mark Source link at
  the bottom of the login/setup page and at the bottom of the sidebar after
  login, so I can get the Corresponding Source as AGPL §13 requires.
- As a contributor, I read `CONTRIBUTING.md` and know that by opening a pull
  request I license my contribution under AGPL-3.0-or-later without signing a
  CLA.
- **Flow (unauthenticated Source link):** `#/login` (or `#/setup`) renders the
  auth panel → the panel has `.auth-card` centered and `#auth-source-link` as
  its last child, a small GitHub-mark icon button at the **bottom-right of the
  page** (`aria-label`/`title="Source code on GitHub"`) → activating the
  link opens `https://github.com/solvped/buujai` in a new tab
  (`target="_blank"`, `rel="noopener noreferrer"`). No network request is made
  until the link is clicked.
- **Flow (authenticated Source link):** after login the sidebar `#app-nav`
  renders the brand, the nav list, and `#nav-source-link` as its last child,
  **pinned to the bottom-right** of the sidebar with the same GitHub mark,
  accessible name, href/target/rel; route changes keep it in place (it lives in
  the shell, not in a view).

## Domain model

No data model changes. Repository-level metadata:

| File | Field | Value | Required | Notes |
| ---- | ----- | ----- | -------- | ----- |
| `LICENSE` | text | GNU Affero General Public License v3, 19 November 2007 | yes | byte-identical to `docs/licenses/AGPL-3.0-or-later.txt`; includes the "How to Apply These Terms" appendix |
| `package.json` | `license` | `"AGPL-3.0-or-later"` | yes | SPDX expression; keep `"private": true` |
| `package.json` | `private` | `true` | yes (unchanged) | blocks accidental `npm publish`, not licensing |
| `CONTRIBUTING.md` | text | see §Files | yes | inbound = outbound, no CLA |
| `src/client/templates/partials/source-link.hbs` | anchor href | `https://github.com/solvped/buujai` | yes | single place the URL is written; icon-only `<a>` (no visible text) |
| `src/client/templates/partials/source-link.hbs` | `aria-label`/`title` | `Source code on GitHub` | yes | accessible name / tooltip replacing the old visible label |
| `src/client/js/util/icons.js` | `icon-github` sprite symbol | GitHub mark path, `viewBox="0 0 98 96"`, `fill="currentColor"` | yes | replaces the user's `src/client/img/github_{white,black}.svg` |
| `AGENTS.md` | `## License` section | see §AGENTS.md | yes | binding convention text |

The SPDX identifier is `AGPL-3.0-or-later` because `LICENSE` is AGPL v3 and
the project statement is "version 3 or later". The license *text* itself is
plain AGPL-3.0; the "or later" grant comes from the project's statement
(the `CONTRIBUTING.md` and `AGENTS.md` License section say "GNU Affero
General Public License v3.0 or later"). Do **not** edit the license text to
insert "or later" — the verbatim text is what makes it the official license.

## API contract

None. No endpoint, `api.*` method or server file changes.

## CSV import

N/A — no change to import behaviour. (A CSV file itself is not a derivative
work of the app under AGPL; no per-export notice is added.)

## Tagging rule engine

N/A.

## Reporting

N/A.

## UI spec

### GitHub mark icon (`src/client/js/util/icons.js`)

The user placed two monochrome GitHub mark SVGs in `src/client/img/`
(`github_white.svg` and `github_black.svg`; identical path geometry, only
`fill` differs). Fold that path into the existing inline icon sprite instead
of shipping an image file:

- Add `'github'` to `ICON_NAMES` and a `github` symbol to `SYMBOLS`:

  ```js
  github:
    '<symbol id="icon-github" viewBox="0 0 98 96">' +
    '<path d="M41.4395 69.3848C28.8066 …" fill="currentColor"/>' +
    '</symbol>',
  ```

  Use the path `d` verbatim from `src/client/img/github_white.svg` (drop the
  `<g clip-path>` wrapper and the `<clipPath>` defs — the clip rect equals the
  viewBox, so it is redundant). Set `fill="currentColor"` so the mark follows
  the link colour in light/dark themes and on the auth surface; no
  black/white file pair is needed.
- Delete `src/client/img/github_white.svg`, `src/client/img/github_black.svg`
  and the now-empty `src/client/img/` directory (the vector now lives in the
  sprite, which `main.js` injects via `icons.ensureSprite()` — no JS module
  and no network request added).
- Templates reference it as
  `<svg class="app-icon" width="20" height="20" viewBox="0 0 98 96" aria-hidden="true" focusable="false"><use href="#icon-github"></use></svg>`.

### Source link partial

`src/client/templates/partials/source-link.hbs` (single source of truth for
the URL, accessible name and attributes) — **icon-only, no visible text**:

```hbs
<a id="{{id}}" class="app-source-link"
   href="https://github.com/solvped/buujai"
   target="_blank" rel="noopener noreferrer"
   aria-label="Source code on GitHub" title="Source code on GitHub">
  <svg class="app-icon" width="20" height="20" viewBox="0 0 98 96" aria-hidden="true" focusable="false">
    <use href="#icon-github"></use>
  </svg>
</a>
```

The anchor's only content is the `<svg>` (whitespace is fine):
`textContent.trim()` must be `''`.

### Placement

- **Login / setup — bottom of the page.** Remove the include from
  `partials/auth-hero.hbs`. In both `templates/login.hbs` and
  `templates/setup.hbs`, add `{{> source-link id="auth-source-link"}}` as the
  **last child of `<section class="auth-panel">`**, after `.auth-card`. It is
  a small **right-aligned footer at the bottom-right** of the auth page,
  visible at every viewport width (the auth hero — where the link used to live
  — is `display: none` below 992px, so the panel footer is what keeps the link
  reachable on mobile; the passkey vault-unlock/vault-create steps also render
  inside `login.hbs` and inherit it).
- **Sidebar — bottom of the nav.** Keep `{{> source-link id="nav-source-link"}}`
  as the **last child of `partials/app-nav.hbs`**, after `</nav>`; it is
  rendered into `#app-nav` (`.app-sidebar-host`) and pinned to the bottom of
  the sidebar by CSS (below).

Handlebars partials take hash arguments in the standard runtime already
vendored (`vendor/handlebars.min.js`); no helper or JS module is needed. If
the harness's `util/hbs.js` compiler does not pass partial parameters through
for any reason, fall back to two literal anchors with the same fixed href and
classes and keep the guard test asserting the URL appears in both — flag the
fallback.

### Styling (`src/client/css/app.css`)

- **Sidebar bottom pinning:** `.app-sidebar-host` gains
  `display: flex; flex-direction: column;` (keep the existing width, sticky,
  height, overflow and padding rules). The nav list stays at the top;
  `#nav-source-link` / `.app-sidebar-host > .app-source-link` gets
  `margin-top: auto;` plus a small gap so it sits at the **bottom-right** of
  the sidebar: `align-self: flex-end;` with a right inset matching the nav
  rows' inner padding (`.app-nav-link` has `padding-inline: 0.9rem`, so
  `margin-right: 0.9rem`) and a small bottom margin. It stays right-aligned on
  the mobile rail (`max-width: 767.98px`, narrow `.app-sidebar-host`): drop the
  previous centering override and keep a small right inset matching the rail
  padding instead (e.g. `margin-right: 0.35rem`). Never left- or center-align
  the link.
- **`.app-source-link`** (icon button): `display: inline-flex; align-items:
  center; justify-content: center; width: 36px; height: 36px; border-radius:
  10px; color: var(--buu-muted); text-decoration: none;` with hover colour
  `var(--buu-accent-strong)` and a subtle `background-color:
  var(--buu-accent-soft)`; the `.app-icon` inside is 20px and inherits
  `currentColor`. Must be readable in light and dark themes
  (`[data-bs-theme="dark"]`).
- **Auth panel footer:** `.auth-panel` becomes `position: relative;` with
  `padding-bottom: 3.5rem;` (room for the footer at short viewport heights),
  and `.auth-panel > .app-source-link` is `position: absolute; right: 1rem;
  bottom: 1rem;` — **right-aligned** with the same muted/icon-button styling.
  Remove the previous `left: 50%; transform: translateX(-50%);` centering. It
  must stay inside the panel at every breakpoint, including the ≤991.98px
  layout where `.auth-panel` fills the viewport (keep `right: 1rem` there).
- Remove the old `.auth-hero .app-source-link` / `:hover` rules (the hero no
  longer contains the link).

### Behaviour

- Pure navigation link; no click handler, no fetch, no router interaction.
- `target="_blank"` + `rel="noopener noreferrer"`.
- Accessible name: `aria-label="Source code on GitHub"` plus the same `title`
  tooltip; the inner SVG is `aria-hidden="true" focusable="false"`. No visible
  "Source code" text remains.
- No new DOM ids elsewhere; existing ids/hooks untouched.
- The 021 CSP stays unchanged: an `<a href>` and the inline `<symbol>`/`<use>`
  in the existing sprite are not governed by `script-src`, `connect-src` or
  `form-action`.

## Edge cases

- **Auth hero hidden at compact widths:** below 992px `.auth-hero` is
  `display: none`; the link lives in `.auth-panel`, so it stays visible on
  mobile and desktop. Do not put it back in the hero.
- **Short viewport:** `.auth-panel`'s reserved `padding-bottom` keeps the
  centered card from overlapping the bottom-right footer; the footer stays
  1rem from the right and bottom edges.
- **Sidebar scroll / short height:** with `margin-top: auto`, the link is
  still the last item; if the sidebar content is taller than the viewport it
  scrolls with the rest of the sidebar at its right-aligned position.
- **Mobile rail (`max-width: 767.98px`):** `.app-sidebar-host` is a narrow
  rail; the 36×36 icon link stays right-aligned with a small right inset and
  keeps a usable tap target.
- **Auth views without the hero:** the passkey vault-unlock/vault-create steps
  and reset flows render inside the login view (`login.hbs`) and therefore
  inherit `#auth-source-link`; `setup.hbs` has its own footer include.
- **Icon sprite timing:** `main.js` calls `icons.ensureSprite()` before the
  router mounts views, so `#icon-github` exists when the auth footer and nav
  render; the harness does the same. No `img/` request is made.
- **Repo rename/move:** edit only `partials/source-link.hbs`; the guard test
  reads the partial, not a duplicated constant.
- **License text edits:** editing `LICENSE` so it no longer matches
  `docs/licenses/AGPL-3.0-or-later.txt` fails the guard test — the license text
  must stay verbatim.
- **`package.json` formatting:** keep valid JSON and the repo's 2-space
  indentation; add a trailing comma correctly.
- **No effect on zero-knowledge invariants:** the source-link partial contains
  only a public URL; no secrets, no data, no fetch.

## Acceptance criteria

- [ ] `[unit]` Given the repository, `LICENSE` exists at the root and is
      byte-identical to `docs/licenses/AGPL-3.0-or-later.txt`; its first two
      lines are `GNU AFFERO GENERAL PUBLIC LICENSE` and
      `Version 3, 19 November 2007`, and it contains the strings
      `TERMS AND CONDITIONS` and `Remote Network Interaction`.
      (covered by `tests/license.test.js`)
- [ ] `[unit]` Given `package.json`, `license` is exactly
      `"AGPL-3.0-or-later"`, `private` is still `true`, and the file parses as
      JSON. (covered by `tests/license.test.js`)
- [ ] `[unit]` Given `CONTRIBUTING.md`, it exists, mentions
      `AGPL-3.0-or-later`, says contributions are licensed under the same
      terms, and links to `LICENSE`. (covered by `tests/license.test.js`)
- [ ] `[unit]` Given the source-link partial, it contains
      `href="https://github.com/solvped/buujai"`, `target="_blank"`,
      `rel="noopener noreferrer"`, `aria-label="Source code on GitHub"` and
      `title="Source code on GitHub"`; it contains a `<use href="#icon-github">`
      (or `href="#icon-github"`) and no visible `Source code` text node; and
      the repo contains no other hard-coded copy of that URL in `src/` outside
      the partial. (covered by `tests/license.test.js`)
- [ ] `[unit]` Given `js/util/icons.js`, `github` is listed in `ICON_NAMES`
      and `SYMBOLS.github` defines `<symbol id="icon-github"
      viewBox="0 0 98 96">` with the GitHub path and `fill="currentColor"`; the
      old `src/client/img/github_white.svg` / `github_black.svg` files no
      longer exist under `src/`. (covered by `tests/license.test.js`)
- [ ] `[unit]` Given `src/client/css/app.css`:
      - `.app-sidebar-host` sets `display: flex` + `flex-direction: column` and
        the sidebar source-link rule sets `margin-top: auto` and
        `align-self: flex-end` (right-aligned, no `align-self: center` or
        `margin-left` override at any breakpoint);
      - `.auth-panel` sets `position: relative` and the auth panel source-link
        rule positions it at the bottom-right (`position: absolute`, `bottom:`,
        `right:` — no `left: 50%` / `translateX` centering);
      - the old `.auth-hero .app-source-link` rules are gone;
      - `.app-source-link` is a 36×36 inline-flex icon button in `--buu-*`
        tokens.
      (covered by `tests/license.test.js`)
- [ ] `[unit]` Given `AGENTS.md`, it contains a `## License` section stating
      `AGPL-3.0-or-later`, references `LICENSE` and the AGPL §13 source-link
      convention, and describes the bottom-of-auth-panel / bottom-of-sidebar
      icon-only placement (`#auth-source-link` in the auth panel,
      `#nav-source-link` at the bottom of the sidebar, `#icon-github`).
      (covered by `tests/license.test.js`)
- [ ] `[browser]` Given `createEnv({ hash: '#/login' })`, `#auth-source-link`
      is the **last child of `.auth-panel`** (not inside `.auth-hero`), is an
      `<a>` with `href="https://github.com/solvped/buujai"`, `target="_blank"`,
      `rel="noopener noreferrer"`, `aria-label`/`title` `Source code on
      GitHub`, has **no visible text** (`textContent.trim() === ''`), contains
      `<svg class="app-icon">` with a `<use>` whose `href` is `#icon-github`,
      and the sprite contains `#icon-github` with a `path[fill="currentColor"]`;
      the same anchor is the last child of `.auth-panel` on `#/setup`.
      (covered by `tests/browser/license.ui.test.js`)
- [ ] `[browser]` Given an authenticated env (fixture with vault + session),
      the rendered `#app-nav` contains `#nav-source-link` as its **last
      element child** (after `nav.app-nav`), icon-only (`Source code` only in
      `aria-label`/`title`, no visible text), with the same href/target/rel
      and `#icon-github` use; it stays present after navigating from
      `#/reports` to `#/transactions`. (covered by
      `tests/browser/license.ui.test.js`)
- [ ] `[browser]` Given the Source links are rendered, no fetch/network
      request is triggered to `github.com` and no `img` element loads a GitHub
      logo (the mark comes from the inline sprite). (covered by
      `tests/browser/license.ui.test.js`)
- [ ] `[unit]` `bun test` (full suite) still passes — no existing UI/DOM
      contract broken by the partial additions.

## Browser acceptance tests

- Update `tests/browser/license.ui.test.js` using `createEnv` from
  `tests/browser/env.js` and the existing authenticated fixture helpers:
  - login + setup: `#auth-source-link` is the last child of `.auth-panel`
    (not inside `.auth-hero`), icon-only (`textContent.trim() === ''`),
    `aria-label`/`title`, href/target/rel, `<use href="#icon-github">`, and the
    sprite symbol `#icon-github` exists;
  - authenticated shell: `#nav-source-link` is the last element child of
    `#app-nav` (after `nav.app-nav`), icon-only, same attributes, persists
    across a route change;
  - no external fetch and no GitHub `<img>` during render.
- Update `tests/license.test.js` (repo guard, same style as
  `tests/deployConfig.test.js`) covering the `[unit]` criteria above,
  including the `icons.js` symbol, removed `src/client/img/*.svg`, and the CSS
  pinning rules.
- No `[e2e]`, `[browser-manual]` or `[bench]` criteria: the link is plain DOM
  and CSS pinned by static rules; no canvas/CSS-layout pixel assertion is
  needed.

## Task breakdown (revision 024.1)

1. `src/client/js/util/icons.js`: add `github` to `ICON_NAMES` and the
   `icon-github` symbol (`viewBox="0 0 98 96"`, path from
   `src/client/img/github_white.svg`, `fill="currentColor"`); delete
   `src/client/img/github_white.svg`, `src/client/img/github_black.svg` and the
   empty `src/client/img/` directory.
2. `src/client/templates/partials/source-link.hbs`: replace the text with the
   20px `<svg class="app-icon"><use href="#icon-github"></use></svg>` and add
   `aria-label`/`title="Source code on GitHub"`; keep the URL as the only copy.
3. `src/client/templates/partials/auth-hero.hbs`: remove the
   `{{> source-link id="auth-source-link"}}` include.
4. `src/client/templates/login.hbs` and `src/client/templates/setup.hbs`:
   add `{{> source-link id="auth-source-link"}}` as the last child of
   `.auth-panel` (after `.auth-card`).
5. `src/client/templates/partials/app-nav.hbs`: keep
   `{{> source-link id="nav-source-link"}}` as the last child after `</nav>`.
6. `src/client/css/app.css`: flex-column `.app-sidebar-host` +
   `margin-top: auto` bottom pinning for `#nav-source-link`; `.app-source-link`
   36×36 icon-button styling; `.auth-panel` relative + `padding-bottom` and
   absolute bottom-center `#auth-source-link`; mobile-rail centering; remove
   the `.auth-hero .app-source-link` rules.
7. Update `tests/license.test.js` and `tests/browser/license.ui.test.js` for
   the new placement, icon-only markup, sprite symbol and CSS rules.
8. Verify: `bun test tests/license.test.js tests/browser/license.ui.test.js`,
   then full `bun test`.
9. (`AGENTS.md` already updated by the architect — verify the License section
   matches the final placement and icon.)

## Task breakdown (revision 024.2)

1. `src/client/css/app.css`: sidebar source link `align-self: flex-end` +
   right inset (`margin-right: 0.9rem`; mobile rail `margin-right: 0.35rem`,
   remove the `align-self: center` / `margin-left: 0` override); auth-panel
   source link `right: 1rem; bottom: 1rem;` (remove `left: 50%` and
   `transform: translateX(-50%)`).
2. Update the CSS assertions in `tests/license.test.js` for right alignment
   (`align-self: flex-end`, `right:` present, no centering override, no
   `left: 50%` / `translateX`).
3. Verify: `bun test tests/license.test.js tests/browser/license.ui.test.js`,
   then full `bun test`.

## Open questions

- None. License choice, SPDX identifier (`AGPL-3.0-or-later`), repo URL
  (`https://github.com/solvped/buujai`, from `origin`) and source-link
  placement were decided by the user on 2026-12-26. Revision `024.1` implements
  the icon-only GitHub mark and bottom placement; revision `024.2` right-aligns
  the link at the bottom-right of both the `.auth-panel` (login/setup) and the
  sidebar. If the repository moves, update `partials/source-link.hbs` only.
