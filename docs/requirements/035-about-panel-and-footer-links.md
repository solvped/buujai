# 035 — About panel, bundled licenses and footer links

> Status: implemented
> Owner: javascript-architect
> Depends on: `024-license.md` (source link + AGPL), `032-versioning-and-whats-new.md`
> (version in session, What's new modal, changelog `.md`). Ships as `0.3.0`.
> Revises: `AGENTS.md` (License + 035 convention), `024` (footer link group),
> `032` (What's new trigger moves from account menu to the public footer and
> opens signed out too; changelog moves to repository root with an explicit
> safe route), `033` (About legal links, once 033 lands).
> Revised (user feedback): the What's new icon is a megaphone, the What's new
> and About modals are responsive-wide (other modals unchanged), and
> `CHANGELOG.md` lives at the repository root.
> Revised by: `038-mobile-layout-refinements.md` — the signed-in footer-links
> group (`partials/footer-links.hbs`) now renders inside the account dropdown
> (`partials/app-topbar.hbs`, `li.app-account-footer-item`) on **all** widths;
> `app-nav.hbs` and the sidebar/rail no longer include it. Ids
> (`#nav-footer-links`, `#nav-whats-new`, `#nav-about`, `#nav-source-link`)
> and order stay; `#auth-footer-links` on login/join is unchanged.

## Summary & motivation

Users can see the version only in the account menu's What's new item, have no
way to find out what software Buujai uses or read the bundled license texts,
and the single GitHub icon is the only footer affordance. Add a public About
modal, public What's new access and an orderly bottom-right footer icon group.

## Goals

- Bottom-right footer icon group — **What's new**, **About**, **Source code
  (GitHub)** — on the auth panel (login/join) and the sidebar, usable signed
  in or out.
- `#about-modal`: app name, version, short description, zero-knowledge/offline
  note, and a **Software used** list where every entry links to a bundled full
  license text served offline.
- Keep What's new and About as separate modals (not nested); release history
  becomes readable signed out too.
- One repository URL location (`partials/source-link.hbs`) unchanged; no new
  endpoint, no new dependency, no build step.

## Non-goals

- No privacy policy / terms text or acceptance flow (that is `033`); About
  only reserves/gets `#about-legal-links` when 033 adds the legal routes.
- No new server endpoint or API field (version already comes from
  `GET /api/session`, `032`).
- No external CDN / remote license lookups; license links are same-origin
  static files under `/licenses/`.
- No context/overflow menu; no "What's new" list inside the About modal; no
  version badge on the What's new trigger (version is in About).
- No Settings card or dedicated route; About is a modal only.
- No change to the automatic What's new popup rules (still authenticated +
  vault ready only, `032`).

## Domain model

### License manifest

`src/client/licenses/manifest.json` (machine data, loaded by the About
component; not a human changelog):

```json
{
  "software": [
    { "name": "Buujai", "role": "Application", "appVersion": true,
      "license": "AGPL-3.0-or-later", "licenseFile": "agpl-3.0-or-later.txt" },
    { "name": "Bootstrap", "role": "Frontend", "package": "bootstrap",
      "license": "MIT", "licenseFile": "bootstrap.txt" },
    { "name": "Chart.js", "role": "Frontend", "package": "chart.js",
      "license": "MIT", "licenseFile": "chart.js.txt" },
    { "name": "Handlebars", "role": "Frontend", "package": "handlebars",
      "license": "MIT", "licenseFile": "handlebars.txt" },
    { "name": "RequireJS", "role": "Frontend", "package": "requirejs",
      "license": "MIT", "licenseFile": "requirejs.txt" },
    { "name": "RequireJS text plugin", "role": "Frontend", "package": "requirejs-text",
      "license": "MIT", "licenseFile": "requirejs-text.txt" },
    { "name": "Bun", "role": "Runtime",
      "license": "MIT", "licenseFile": "bun.txt" },
    { "name": "SQLite", "role": "Storage",
      "license": "Public domain", "licenseFile": "sqlite.txt" }
  ]
}
```

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `name` | string | yes | display name |
| `role` | string | yes | `Application` / `Frontend` / `Runtime` / `Storage` |
| `package` | string | one of `package`/`appVersion` | `package.json` dependency name; the version comes from the generated `/vendor/versions.json` (`027`), never from the manifest |
| `appVersion` | `true` | one of `package`/`appVersion` | app entry only; UI resolves it from the current session version (fallback: loaded changelog latest version), guard test requires entry count = 1 and `package.json.version` non-empty |
| `license` | string | yes | SPDX id or `Public domain`, displayed as link text |
| `licenseFile` | string | yes | basename under `src/client/licenses/`; must exist, be non-empty and contain the upstream license text |

### Bundled license files

Committed, tracked, static files under `src/client/licenses/` (not generated,
not git-ignored; served at `/licenses/<file>` by the existing static server):

| File | Content | Guard |
| ---- | ------- | ----- |
| `agpl-3.0-or-later.txt` | GNU AGPL v3 full text | byte-identical to root `LICENSE` (and `docs/licenses/AGPL-3.0-or-later.txt`) |
| `bootstrap.txt`, `chart.js.txt`, `handlebars.txt`, `requirejs.txt`, `requirejs-text.txt` | full upstream license text from the matching `node_modules/<package>/` license file | byte-identical to the installed package's license file (bytes copied verbatim); generated version equals `package.json` `dependencies` |
| `bun.txt` | Bun MIT license text | non-empty, contains MIT permission text / copyright |
| `sqlite.txt` | SQLite public-domain notice ("The author disclaims copyright…") | non-empty, contains the public-domain dedication |

No `node_modules` in the Docker image: these files must be in the repo so
`/licenses/*` works in production. Updating a pinned browser library version
needs no manifest edit; its license file is refreshed, only if the upstream text changed, in
the same change (the guard test fails otherwise).

## API contract

No new endpoint or `api.*` method.

- `GET /licenses/<file>` (static, same-origin, `Cache-Control: no-cache` per
  `032`) → `200`, `text/plain` body; missing/traversal → `404` as for any
  static file. (`text/plain` may include a charset the server infers;
  the body must be the full text.)
- `GET /api/session` unchanged (`version` already present, `032`).

## UI spec

### Footer icon group

New partial `src/client/templates/partials/footer-links.hbs`, invoked with a
prefix and the source-link id (e.g.
`{{> footer-links prefix="nav" sourceId="nav-source-link"}}`):

```handlebars
<div id="{{prefix}}-footer-links" class="app-footer-links">
  <button type="button" class="app-footer-icon" id="{{prefix}}-whats-new"
          data-footer-action="whats-new" aria-label="What's new" title="What's new">
    <svg class="app-icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-whats-new"></use></svg>
  </button>
  <button type="button" class="app-footer-icon" id="{{prefix}}-about"
          data-footer-action="about" aria-label="About Buujai" title="About Buujai">
    <svg class="app-icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-info"></use></svg>
  </button>
  {{> source-link id=sourceId}}
</div>
```

- Order is **What's new, About, GitHub source** (source last). Icon-only
  buttons (no visible label), accessible name via `aria-label` + `title`;
  `#icon-github` source link keeps its existing attributes (`target="_blank"`,
  `rel="noopener noreferrer"`, `aria-label`/`title="Source code on GitHub"`).
- Rendered as the last child of:
  - `templates/partials/app-nav.hbs` (sidebar, after `</nav>`) with prefix
    `nav` → `#nav-whats-new`, `#nav-about`, `#nav-source-link`;
  - `templates/login.hbs` and `templates/setup.hbs` inside `.auth-panel`
    (after `.auth-card`, visible on `#/login` and `#/join`) with prefix
    `auth` → `#auth-whats-new`, `#auth-about`, `#auth-source-link`.
- Remove `#nav-whats-new` / `#nav-whats-new-version` from
  `templates/partials/app-topbar.hbs` (and its render model in `router.js`).
- CSS (`src/client/css/app.css`): `.app-footer-links` is a horizontal flex
  row, `gap: 0.15rem`, pinned bottom-right exactly where `.app-source-link`
  was: sidebar `.app-sidebar-host > .app-footer-links, #nav-footer-links`
  (`margin-top: auto`, `align-self: flex-end`, `margin-right: 0.9rem`; rail
  variant `margin-right: 0.35rem`), auth panel
  `.auth-panel > .app-footer-links, #auth-footer-links` (`position: absolute`,
  `bottom: 1rem`, `right: 1rem`). Factor the shared icon-button look from
  `.app-source-link` into `.app-footer-icon, .app-source-link` (36×36,
  inline-flex centered, 10px radius, muted color, accent hover) so all three
  icons match; `.app-footer-icon` resets button border/background/padding.
- Icons added to `js/util/icons.js` sprite (24×24, same stroke style as the
  other UI icons; no clip paths):
  - `#icon-info` — circle + `i` (About).
  - `#icon-whats-new` — a **megaphone** (not a speaker/volume icon), stroked
    outlines only: horn body `m3 11 18-5v12L3 14v-3z` plus handle arc
    `M11.6 16.8a3 3 0 1 1-5.8-1.6` (same `fill="none" stroke="currentColor"`
    stroke attributes as `#icon-info`). The sprite symbol id stays
    `icon-whats-new`, so templates/tests keep referencing it.

### Wide modals (What's new and About only)

- `#whats-new-modal .modal-dialog` and `#about-modal .modal-dialog` get the
  shared class `app-modal-wide` (`class="modal-dialog modal-dialog-centered
  modal-dialog-scrollable app-modal-wide"`). **No other modal gets this class
  or changes width.**
- CSS: `.app-modal-wide { max-width: min(920px, calc(100vw - 2rem)); }` and
  `@media (min-width: 1400px) { .app-modal-wide { max-width: min(1120px,
  calc(100vw - 8rem)); } }` — so on ordinary screens it is wider than the
  Bootstrap default 500px, on wide displays it grows up to 1120px, and on
  phones it keeps at least 1rem of side margin. Existing centered/scrollable
  behaviour and the modal body's internal scrolling are unchanged.

### What's new trigger (revises `032`)

- `components/whats-new.js` installs one delegated `document` click listener
  (on `init()`) for `[data-footer-action="whats-new"]`; `#nav-whats-new` and
  `#auth-whats-new` call `openAll()`.
- `openAll()` works **signed out**: it shows all releases in
  `#whats-new-modal` whenever the changelog loaded, with or without an
  authenticated user. The automatic popup still requires authenticated +
  vault ready (`032` unchanged). Closing manual open while signed out writes
  nothing (no account key); closing while signed in stores the current
  version as before.
- Opening does not stack: if any other modal is open (`.modal.show`,
  recovery-kit, About), `openAll()` does nothing.

### About modal (`#about-modal`)

`js/components/about.js` + `templates/about-modal.hbs`, Bootstrap modal,
dismissible (`.btn-close` and footer close button `#about-close`), not
static-backdrop, removed from the DOM on hide. `about.init()` loads
`licenses/manifest.json` once via the RequireJS `text` plugin and installs one
delegated `document` click listener for `[data-footer-action="about"]` that
calls `open()`. `open()`:

- is a no-op if any modal is already open (`.modal.show`, recovery-kit,
  `#whats-new-modal`, `#about-modal`); never stacks;
- works signed in or signed out (public);
- builds the view model from the loaded manifest and the current version
  (`session.getState().version`, fallback to the loaded changelog latest
  version from `whats-new.getLatestVersion()`); if neither is available the
  version text is omitted;
- uses `modal-focus.show(modal, modalEl)` (no editable field → no-op).

Content (all text escaped with `{{ }}`; no raw HTML from manifest):

- Modal title `About Buujai` (`#about-title`), close controls.
- `#about-app`: brand mark/name, `#about-version` with `v<version>` when
  known, one-line description: `Buujai is a personal budgeting web app.
  Import transactions from a CSV statement, tag them automatically with
  rules, and see your spending month by month across the year.`
- Zero-knowledge/offline note: `Your data is encrypted in your browser before
  it is sent to the server. Buujai works offline with no external fonts, CDNs
  or trackers.`
- `#about-software` section, heading `Software used`, one row per manifest
  entry in manifest order (`.app-about-software-row`):
  - `.app-about-software-name` — `name`; role shown as muted secondary text
    (`.app-about-software-role`);
  - `.app-about-software-version` — the generated package version (for the app entry the resolved
    current version prefixed `v`); omitted for entries without a version;
  - `.app-about-software-license` — an anchor whose text is `license` and
    `href="/licenses/<licenseFile>"`, `target="_blank"`,
    `rel="noopener noreferrer"` (opens the bundled full text; no network
    request until clicked).
- No repository URL anywhere in About (single URL lives in
  `partials/source-link.hbs`); the adjacent GitHub footer icon is the source
  access.
- `#about-legal-links` container is present but empty in `035`; `033` adds
  Privacy policy (`#about-privacy-link` → `#/legal/privacy`) and Terms of use
  (`#about-terms-link` → `#/legal/terms`) inside it when it implements those
  routes. Do not add dead links before then.

### Changelog at the repository root (revises `032`)

- `CHANGELOG.md` moves from `src/client/CHANGELOG.md` to the repository root
  (`CHANGELOG.md`); the old `src/client/CHANGELOG.md` is deleted. The browser
  still requests the same URL `/CHANGELOG.md` (RequireJS dependency
  `text!../../CHANGELOG.md` from `js/components/whats-new.js`).
- Server: add the explicit allowlisted `/CHANGELOG.md` route described in
  `032` §API contract (`GET`/`HEAD` only, constant root path, `text/markdown;
  charset=utf-8`, `Cache-Control: no-cache`, security headers, `404` if
  missing). Do **not** generalise static serving to the repository root or
  expose any other root file/dotfile/path traversal; existing `serveStatic`
  stays confined to `src/client/`.
- `Dockerfile`: add `COPY CHANGELOG.md ./` (root file is in the build context;
  `.dockerignore` must not exclude it). Update `tests/deployConfig.test.js`
  guards and `AGENTS.md`/`CONTRIBUTING.md` path references.
- Update `tests/changelog.test.js`, `tests/release.test.js`, `tests/amd.js`
  text resolution and `tests/staticFiles.test.js` for the root location; add
  `[api]` tests that `/CHANGELOG.md` is served and root files (`/package.json`,
  `/README.md`, `/AGENTS.md`, `/Dockerfile`, `/LICENSE`, `/src/server/index.js`)
  and traversal paths remain `404`.
- No version bump change needed beyond the unreleased `0.3.0`: keep
  `package.json.version` at `0.3.0` and update the `0.3.0` changelog entry if
  its wording needs to mention the wider modals/megaphone icon (the entry
  stays newest-first in root `CHANGELOG.md`).

### Edge cases

- Manifest or a license fetch fails at load: About still opens with app
  info/version/description and an empty/hidden software list; no error toast,
  app works.
- Version unknown (no session version and changelog failed): About omits the
  version row; app entries omit version text.
- Clicking footer triggers while a modal is open: ignored (no stacking).
- Signed-out What's new: full list renders; closing does not touch
  `localStorage`; auto popup never appears signed out.
- New account via `#/join`: unchanged from `032` (stores current version,
  no auto modal).
- Static license files are `no-cache` like all static assets; no new storage
  keys (`localStorage` allowlist in `tests/browser/network.ui.test.js`
  unchanged).

## Acceptance criteria

- [ ] `[unit]` `src/client/licenses/manifest.json` parses; every entry has
  name/role/license/licenseFile and either `package` or `appVersion: true`;
  exactly one entry has `appVersion: true`; every dependency in
  `package.json.dependencies` has exactly one entry naming it in `package`, no
  entry hard-codes `version`, and `vendor/versions.json` equals the pinned
  dependencies.
- [ ] `[unit]` Every manifest `licenseFile` exists under
  `src/client/licenses/` and is non-empty; `agpl-3.0-or-later.txt` is
  byte-identical to root `LICENSE`; each browser library's license file is
  byte-identical to its installed `node_modules/<pkg>/` license file; `bun.txt`
  and `sqlite.txt` contain their expected license/public-domain text.
- [ ] `[unit]` `footer-links.hbs` renders the three triggers in order
  What's new → About → source link and includes `{{> source-link ...}}`;
  `login.hbs`, `setup.hbs` and `app-nav.hbs` end with the footer-links group
  and no longer have a bare `source-link` include; `app-topbar.hbs` has no
  `#nav-whats-new` / `#nav-whats-new-version`; repository URL still appears
  only in `source-link.hbs`.
- [ ] `[unit]` `icons.js` defines `#icon-info` and `#icon-whats-new` symbols
  and the sprite includes them; the `#icon-whats-new` glyph is the megaphone
  paths (not a speaker/volume shape); CSS pins `.app-footer-links` bottom-right
  for sidebar and auth panel and styles `.app-footer-icon` like
  `.app-source-link`.
- [ ] `[unit]` Both `#whats-new-modal` and `#about-modal` use
  `modal-dialog ... app-modal-wide`; no other modal template has
  `app-modal-wide`; CSS sets `.app-modal-wide` `max-width` to
  `min(920px, calc(100vw - 2rem))` and `min(1120px, calc(100vw - 8rem))` at
  `min-width: 1400px`.
- [ ] `[unit]` Root `CHANGELOG.md` exists and `src/client/CHANGELOG.md` no
  longer exists; Dockerfile has `COPY CHANGELOG.md ./`; `.dockerignore` keeps
  `CHANGELOG.md` in context; changelog guard tests read root `CHANGELOG.md`.
- [ ] `[unit]` `util/release.js` / What's new selection still passes all 032
  tests after the trigger move.
- [ ] `[api]` Every `licenseFile` in the manifest is served at
  `/licenses/<file>` with `200`, non-empty `text/plain` body (matching the
  file on disk) and `Cache-Control: no-cache`; unknown `/licenses/nope.txt`
  → `404`.
- [ ] `[api]` `/CHANGELOG.md` serves the repository-root file with `200`,
  `text/markdown; charset=utf-8`, `no-cache` and body equal to root
  `CHANGELOG.md`; `/package.json`, `/README.md`, `/AGENTS.md`, `/Dockerfile`,
  `/LICENSE`, `/src/server/index.js` and encoded/percent-encoded traversal
  probes stay `404`; non-GET/HEAD is `405`. (A plain `/../CHANGELOG.md` is
  normalized by URL parsing to `/CHANGELOG.md` and serving the public
  changelog is acceptable; no other target is reachable.)
- [ ] `[browser]` `#whats-new-modal .modal-dialog` and
  `#about-modal .modal-dialog` have class `app-modal-wide` when opened; a
  representative other modal (e.g. tag edit) does not.
- [ ] `[browser]` Signed-out `#/login` and `#/join` render
  `#auth-footer-links` as the last child of `.auth-panel` containing
  `#auth-whats-new`, `#auth-about` and `#auth-source-link` in that order,
  each with accessible `aria-label`/`title` and no visible text label;
  `#auth-source-link` keeps its href/target/rel.
- [ ] `[browser]` Signed-in shell renders `#nav-footer-links` at the end of
  `#app-nav` with `#nav-whats-new`, `#nav-about`, `#nav-source-link` across
  route changes; the account menu no longer contains `#nav-whats-new`.
- [ ] `[browser]` Clicking `#auth-about` while signed out (and `#nav-about`
  while signed in) opens `#about-modal` showing `#about-version` with
  `v<session version>`, the description, and one software row per manifest
  entry with name/version (app row uses the session version) and a license
  link `href="/licenses/<file>"`, `target="_blank"`,
  `rel="noopener noreferrer"`; closing removes the modal.
- [ ] `[browser]` About does not open while another modal (e.g. What's new or
  recovery kit) is open; What's new does not open while About is open.
- [ ] `[browser]` Clicking `#auth-whats-new` signed out opens
  `#whats-new-modal` with all releases and closing it writes no
  `localStorage` key; clicking `#nav-whats-new` signed in opens the full list
  (same as before); automatic popup still only opens authenticated + vault
  ready.
- [ ] `[browser]` No external network request on About/What's new/license
  clicks before following the license link, and no new storage keys.
- [ ] `[browser-manual]` Quick visual check that the three footer icons align
  as one bottom-right group on login/join and sidebar, in light and dark
  themes.

## Browser acceptance tests

- New `tests/browser/about.ui.test.js` covering the `[browser]` criteria.
- Update `tests/browser/license.ui.test.js`, `tests/browser/release-notes.ui.test.js`
  and `tests/browser/settings.ui.test.js` (menu layout) for the moved
  triggers/footer group; update `tests/license.test.js` for the footer-links
  group (still guarding single URL location and icon-only source link).
- Unit guards: extend `tests/license.test.js` or add `tests/about.test.js`.
- No `[e2e]` or `[bench]` criteria. README screenshots (`031`) show the new
  footer group; regenerate with `bun run shot -- --scene=all` on a machine
  with Git LFS when refreshing `docs/screenshots/` (not an agent test gate).

## Task breakdown

1. `src/client/licenses/`: manifest + 8 license text files (copy verbatim);
   manifest/license guard test; static serving test for `/licenses/*`.
2. `footer-links.hbs`; update `app-nav.hbs`, `login.hbs`, `setup.hbs`; remove
   account-menu What's new; update topbar model; icons `#icon-info` /
   `#icon-whats-new`; CSS footer group/icon styling; update `tests/license.test.js`
   and layout/unit tests.
3. Update `whats-new.js` trigger binding + signed-out `openAll`; update 032
   browser tests.
4. `about.js` + `about-modal.hbs` + trigger wiring; browser tests
   (`tests/browser/about.ui.test.js`).
5. Move `CHANGELOG.md` to the repository root; add the explicit safe
   `/CHANGELOG.md` server route + Dockerfile `COPY CHANGELOG.md ./`; update
   changelog/static/deploy tests and `CONTRIBUTING.md`/AGENTS references;
   `package.json.version` stays `0.3.0` with its root changelog entry.
6. Change `#icon-whats-new` to the megaphone glyph; add `app-modal-wide` to
   the What's new and About modal dialogs and the responsive CSS; update
   icon/modal/browser tests.
7. Run `bun test` (targeted then full).

## Open questions

- None.
