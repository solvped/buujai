# 032 — Semantic versioning, changelog and release notice

> Status: ready
> Owner: javascript-architect
> Depends on: `028-multi-account.md`, `029-remembered-device-and-operator-cli.md`
> (both implemented). Ships as `0.2.0`, before `033`.
> Revises: `AGENTS.md`, `021` (static cache headers).

## Summary & motivation

Users cannot tell what changed or whether an open tab is out of date. Add
semantic versions, a changelog, a "What's new" popup and an update banner.

## Goals

- One version number, one changelog source, both enforced by tests.
- Popup once per account per browser after an upgrade; reopenable.
- Banner in an already-open tab when the server runs a different version.

## Non-goals

- Git tags, GitHub releases or automated version bumps.
- A second `CHANGELOG.md` (it would drift).
- Email/push notices; service worker; forced or automatic reload.

## Versioning rules

- `package.json.version` is the only version number.
- **MAJOR:** users or the operator must act, or the upgrade cannot be rolled
  back without restoring data. **MINOR:** new features. **PATCH:** fixes.
- Every user-visible change bumps the version and adds an entry in the same
  change. Docs, tests and CI changes do not.
- Plan: `0.2.0` = this spec, and its entry also announces invite-only
  multi-account (`028`/`029`, already merged without a version bump).
  `1.0.0` = `033`.

## Domain model

`src/client/changelog.json`, newest first (under `src/` so the image has it):

```json
{ "releases": [ {
  "version": "0.2.0",
  "date": "2027-01-10",
  "title": "Accounts and release notes",
  "added": ["Invite-only accounts.", "See what changed after each update."],
  "changed": [], "fixed": [], "security": []
} ] }
```

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `version` | `MAJOR.MINOR.PATCH` | yes | unique, strictly descending |
| `date` | `YYYY-MM-DD` | yes | |
| `title` | string ≤ 80 | yes | |
| `added`, `changed`, `fixed`, `security` | string[] | yes | plain text; at least one non-empty |

Client state: `localStorage['buujai.seenRelease.v1.<userId>']` = version string. One per account, because accounts can share a browser.

## API contract

`GET /api/session` adds `"version": "0.2.0"`, read once from `package.json` at
startup, signed in or not. No new endpoint. The changelog is a same-origin
static file loaded with the RequireJS `text` plugin.

Static responses add `Cache-Control: no-cache`, so a reload cannot run old
modules.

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
- `#nav-whats-new` in the account menu opens it at any time (all releases) and
  shows `v<version>`.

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
- Changelog fails to load or parse: no popup, no banner, app works.
- `localStorage` blocked: popup at most once per page load.
- Multiple tabs: whichever closes first stores the value.

## Acceptance criteria

- [ ] `[unit]` Top changelog version equals `package.json.version`; entries are
  valid, unique and descending.
- [ ] `[unit]` Comparison is numeric (`0.10.0` > `0.9.0`).
- [ ] `[api]` `GET /api/session` returns `version`; static files carry
  `Cache-Control: no-cache`.
- [ ] `[browser]` Older stored value → `#whats-new-modal` lists only newer
  releases; after close and reload it does not open.
- [ ] `[browser]` New account → no modal.
- [ ] `[browser]` Modal does not open while the recovery-kit modal is open.
- [ ] `[browser]` Different `session.version` → `#update-banner`; dismiss hides
  it; no reload without a click.
- [ ] `[browser]` `#nav-whats-new` opens the full list.

## Browser acceptance tests

`tests/browser/release-notes.ui.test.js`. No `[e2e]`, `[browser-manual]` or
`[bench]` criteria.

## Task breakdown

1. `changelog.json`, version `0.2.0` in `package.json`, guard test.
2. `version` in session response; cache header; API tests.
3. `util/release.js`, modal, banner, menu item; browser tests.
4. Add the release rule to `CONTRIBUTING.md`.

## Open questions

- None.
