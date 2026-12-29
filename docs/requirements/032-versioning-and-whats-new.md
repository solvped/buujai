# 032 — Semantic versioning, changelog and release notice

> Status: implemented (revised: single `CHANGELOG.md` source + authoring rules;
> release headings carry no title; version and changelog updates only on
> explicit human request)
> Owner: javascript-architect
> Depends on: `028-multi-account.md`, `029-remembered-device-and-operator-cli.md`
> (both implemented). Ships as `0.2.0`, before `033`.
> Revises: `AGENTS.md`, `CONTRIBUTING.md`, `021` (static cache headers).

## Summary & motivation

Users cannot tell what changed or whether an open tab is out of date. Add
semantic versions, a changelog, a "What's new" popup and an update banner.

## Goals

- One version number, one changelog source, both enforced by tests.
- Popup once per account per browser after an upgrade; reopenable.
- Banner in an already-open tab when the server runs a different version.

## Non-goals

- Git tags, GitHub releases or automated version bumps.
- A second changelog file, a generated copy or a JSON changelog — root
  `CHANGELOG.md` is the only changelog and source (a copy would drift); no
  build step, no general Markdown parser and no new dependency.
- General repository-root static serving: root `CHANGELOG.md` is exposed only
  through one explicit allowlisted route (see API contract); root config,
  source and dotfiles stay unreachable.
- Email/push notices; service worker; forced or automatic reload.

## Versioning rules

- `package.json.version` is the only version number.
- **MAJOR:** users or the operator must act, or the upgrade cannot be rolled
  back without restoring data. **MINOR:** new features. **PATCH:** fixes.
- Only change `package.json.version` and `CHANGELOG.md` when the human
  explicitly asks for a release, version bump or changelog update. Normal
  development changes, docs, tests and CI changes leave both untouched until
  release. When preparing a release, bump the version and add the matching
  changelog entry together so the top changelog version equals
  `package.json.version`.
- Plan: `0.2.0` = this spec, and its entry also announces invite-only
  multi-account (`028`/`029`, already merged without a version bump).
  `1.0.0` = `033`.

### Changelog authoring rules

These rules apply to every agent and contributor adding a release entry (also
recorded in `AGENTS.md` and `CONTRIBUTING.md`); the guard test enforces the
structural ones.

- **Audience:** end users. Describe the user-visible effect, never
  implementation details (no file names, function/endpoint names, PRs, issue
  numbers, commit hashes or contributor names).
- **One bullet per distinct user-visible change**, even if the change touched
  several layers. Don't list the same change twice across sections.
- **Style:** plain language, one line per bullet, starting with a capital
  letter and ending with a period (short sentence or sentence-like phrase).
  No nested lists, tables, links or Markdown formatting inside bullets; HTML
  is not allowed (the UI escapes every value anyway).
- **Section meanings:**
  - `Added` — new user-visible capabilities.
  - `Changed` — existing behaviour/UI/flows that behave differently, including
    removed or renamed features.
  - `Fixed` — bug fixes.
  - `Security` — security, privacy, auth or recovery changes users should know
    about; use it instead of `Added`/`Changed` when that is the primary effect.
- **Omit empty sections.** A release has at least one section with at least
  one bullet.
- **Action-required changes:** if users or the operator must do something
  (e.g. sign in again, migrate data), the bullet states that required action
  explicitly, and the version bump is at least MINOR (MAJOR when rollback
  would require restoring data).
- **Ordering & dates:** newest release first, one entry per `version`; `date`
  is the release date as `YYYY-MM-DD`. Releases have no title; the version and
  date heading is enough.
- **What counts:** collect user-visible additions, changes, fixes and security
  changes (including docs, tests and CI work) during development without
  touching the version or changelog. When the human asks for a release or
  changelog update, condense the unreleased work into one release entry with
  the matching version bump.

## Domain model

`CHANGELOG.md` at the **repository root** is the single changelog source
(developers see a standard Markdown file at the root; the client loads it over
HTTP from the allowlisted `/CHANGELOG.md` route and the image copies that one
file). Newest release first:

```markdown
# Changelog

All notable user-visible changes to Buujai are recorded here, newest first.

## [0.2.0] - 2026-12-26

### Added

- Invite-only accounts, with invites managed by the operator and each account keeping its own encrypted data.
- Remembered browsers for faster sign-in and recovery-code sign-in.
- What's new release notes and an update banner when a newer version is available.
```

The format is a **constrained Markdown dialect** (not general Markdown); the
developer must not add a Markdown library:

- Lines before the first release heading (title, blank lines, intro text) are
  free-form and ignored by the parser.
- Release heading line (exact): `## [<version>] - <YYYY-MM-DD>` with no
  trailing title or dash. `<version>` is `MAJOR.MINOR.PATCH`; date is a real
  calendar date.
- Inside a release: blank lines are ignored; section headings are exactly
  `### Added`, `### Changed`, `### Fixed`, `### Security`; each bullet is a
  single line matching `- <text>` (dash + space, trimmed text non-empty).
  A section heading may appear at most once per release; a bullet before any
  section heading is invalid; any other non-blank line (including wrapped
  bullet continuations and unknown headings) makes the whole document invalid.
- A release must have at least one bullet in at least one section. Omitted
  sections normalize to `[]`.
- Versions must be unique; the parser normalizes to `{ releases: [...] }`
  sorted newest-first, each release shaped
  `{ version, date, added, changed, fixed, security }` — exactly the
  object shape the UI and modal template already consume. The guard test
  additionally requires the file itself to be strictly descending newest-first
  and to omit empty sections.

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `version` | `MAJOR.MINOR.PATCH` | yes | unique, strictly descending in file |
| `date` | `YYYY-MM-DD` | yes | |
| `added`, `changed`, `fixed`, `security` | string[] | yes | plain text; at least one non-empty overall; empty sections omitted in file |

`parseChangelog` is a pure function in `util/release.js` taking the Markdown
text and returning the normalized object or `null` (invalid format → release
UI silently disabled, see Edge cases).

Client state: `localStorage['buujai.seenRelease.v1.<userId>']` = version string. One per account, because accounts can share a browser.

## API contract

`GET /api/session` adds `"version": "0.2.0"`, read once from `package.json` at
startup, signed in or not. No new endpoint. The changelog is the same-origin
static file `/CHANGELOG.md` (root `CHANGELOG.md`), loaded with the RequireJS
`text` plugin and parsed by `util/release.js`.

- `GET`/`HEAD /CHANGELOG.md` is an **explicit allowlisted route** in the
  static dispatch path, serving only the constant repository-root file
  `CHANGELOG.md` with `200`, `Content-Type: text/markdown; charset=utf-8`,
  `Cache-Control: no-cache` and the normal security headers; `404` when the
  file is missing. No request input touches the filesystem path. Every other
  non-`/api` path continues to resolve strictly inside `src/client/`; root
  files such as `/package.json`, `/README.md`, `/LICENSE`, `/Dockerfile`,
  `/AGENTS.md` and `/src/...` remain `404`, and existing traversal/encoded
  rejection tests must keep passing (never serve the repository root
  generally). Non-`GET`/`HEAD` methods still return `405`.
- `Dockerfile` copies the root `CHANGELOG.md` into `/app` (`COPY CHANGELOG.md
  ./`) so the route works in production; `.dockerignore` keeps it in the build
  context. `src/client/CHANGELOG.md` no longer exists.

Other static responses add `Cache-Control: no-cache`, so a reload cannot run
old modules.

## UI spec

`util/release.js` (pure compare/unread logic), `components/whats-new.js`,
templates `whats-new-modal.hbs`, `update-banner.hbs`. All text is escaped
(`{{ }}` only).

**What's new** (`#whats-new-modal`)

- Opens after sign-in or reload once the vault is ready, if the loaded changelog
  has releases newer than the stored value. Shows up to 5, newest first.
- No stored value: show the latest release only.
- An account created through `#/join` stores the current version and sees
  nothing.
- Closing it any way stores the current version.
- Never stacks: waits until the recovery-kit and any other modal is closed. Not
  shown over `#/import` while a batch is staged.
- `#nav-whats-new` (revised by `035`: bottom-right footer icon on the sidebar,
  plus `#auth-whats-new` on login/join) opens it at any time (all releases),
  signed in or out; the separate About modal shows `v<version>`.

**Update banner** (`#update-banner`, `role="status"`, not a modal)

- Shown when `session.version` differs from the version of the changelog loaded
  at boot. Checked on the existing 60 s / focus refresh.
- Text: `A new version of Buujai is available. Reload when you're ready — you may
  need to sign in again.`
- `#update-reload` calls `location.reload()`; `#update-dismiss` hides it until a
  further version appears. Never reloads by itself.

## Edge cases

- Rollback (server older): banner shows; popup does not; stored value unchanged.
- Another account signs in on the same browser: its own stored value is used.
- Add `buujai.seenRelease.v1.<userId>` to the allowed storage keys in
  `tests/browser/network.ui.test.js`. It holds a version string only.
- Changelog fails to load or parse (including any format violation above): no
  popup, no banner, app works.
- `localStorage` blocked: popup at most once per page load.
- Multiple tabs: whichever closes first stores the value.

## Acceptance criteria

- [ ] `[unit]` Root `CHANGELOG.md` parses; its top version equals
  `package.json.version`; entries are valid, unique, strictly descending in
  file order, omit empty sections and satisfy the authoring constraints
  (single-line bullets, valid headings/date, no release title;
  `src/client/changelog.json` and `src/client/CHANGELOG.md` no longer exist).
  Covered by **one** consolidated guard in `tests/changelog.test.js`;
  `tests/release.test.js` keeps only synthetic parser/compare/storage tests
  (no committed-CHANGELOG counts or hardcoded release versions).
- [ ] `[unit]` The Markdown parser rejects malformed input: bad release
  heading/date, a release title after the date, unknown or duplicate section
  heading, bullet before a section, wrapped/continuation line, empty release,
  duplicate version — each returns `null`/no releases.
- [ ] `[unit]` Comparison is numeric (`0.10.0` > `0.9.0`).
- [ ] `[api]` `GET /api/session` returns `version`; static files carry
  `Cache-Control: no-cache`.
- [ ] `[api]` `GET /CHANGELOG.md` serves the repository-root file (200,
  `text/markdown; charset=utf-8`, `no-cache`, body equals the file); `/package.json`,
  `/README.md`, `/AGENTS.md`, `/Dockerfile`, `/LICENSE`, `/src/server/index.js`
  and traversal paths stay `404`; `Dockerfile` has `COPY CHANGELOG.md ./`.
- [ ] `[browser]` Older stored value → `#whats-new-modal` lists only newer
  releases; after close and reload it does not open.
- [ ] `[browser]` New account → no modal.
- [ ] `[browser]` Modal does not open while the recovery-kit modal is open.
- [ ] `[browser]` Different `session.version` → `#update-banner`; dismiss hides
  it; no reload without a click.
- [ ] `[browser]` `#nav-whats-new` (and `#auth-whats-new` signed out, `035`)
  opens the full list.

## Browser acceptance tests

`tests/browser/release-notes.ui.test.js`. No `[e2e]`, `[browser-manual]` or
`[bench]` criteria.

**Test-strategy refinement (release-bump brittleness):** browser/unit tests
must not hardcode the current/previous release version, release counts or
dates. Derive them from `package.json.version` and the parsed root
`CHANGELOG.md` (via `util/release`) so preparing a release never requires test
edits. Synthetic update-banner/rollback versions in fixtures must be
obviously newer/older than any real release (e.g. `99.0.0`/`0.0.1`) rather
than the next plausible version. The release-notes UI behavior coverage stays
as-is; only the expectations become derived.

## Task breakdown

1. Move/replace the changelog with root `CHANGELOG.md` in the constrained
   format above (carrying the `0.2.0` entry); version `0.2.0` in
   `package.json`; guard test (file schema/order/authoring constraints +
   top version match + no `changelog.json`/`src/client/CHANGELOG.md`).
2. `version` in session response; cache header; explicit `/CHANGELOG.md` root
   route + Dockerfile COPY; API tests + root-exposure checks.
3. `util/release.js` Markdown parser + release selection, modal, banner, menu
   item; unit parser tests and browser tests.
4. Add the release/authoring rules to `CONTRIBUTING.md` and `AGENTS.md`.

## Open questions

- None.
