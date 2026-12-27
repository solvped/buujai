# 025 — README

> Status: implemented
> Owner: javascript-architect
> Implemented: `README.md` + `tests/readme.test.js` (4 tests). Criterion 1
> wording refined: the README links the `LICENSE` file as
> `[AGPL-3.0-or-later](LICENSE)` (link text is the licence id), which the guard
> test asserts as a markdown link to `LICENSE` plus the `AGPL-3.0-or-later`
> mention.
> Depends on: none (docs-only). Related: `024-license.md` (license + Source
> link), `015` (test commands), `AGENTS.md` §Commands (command list).
> Revised by: `027-vendor-and-base-image-updates.md` — the `bun install`
> comment in the quick-start no longer says "dev/test dependencies only":
> install also fetches the browser libraries and generates the git-ignored
> `src/client/vendor/` files (root `postinstall` + `scripts/sync-vendor.js`).
> Revised by: `031-app-screenshots.md` — the README now embeds six local
> screenshots under `docs/screenshots/` with a `## Screenshots` section and a
> `bun run shot -- --scene=all` regeneration note. Badges, external images and
> tracking pixels stay out. The "no markdown images" guard in
> `tests/readme.test.js` is replaced by the screenshots guard described in
> `031`.
> Revised by: `034-readme-screenshots-git-lfs.md` — the README quick-start /
> test instructions mention Git LFS: the six `docs/screenshots/*.png` images
> are tracked with Git LFS, so run `git lfs pull` after cloning (and before
> `bun test`) to get real PNGs; the `tests/readme.test.js` guard fails with an
> actionable pointer message if not, and asserts the `git lfs pull` note is
> documented.
> Revised by: status-badges README update (no new spec) — the README now shows
> two leading status badges right below `# Buujai`: the GitHub Actions
> `deploy.yml` CI badge and the SonarCloud quality gate badge for
> `solvped_buujai`, each linking to its status page. The badge/remote-image ban
> in `tests/readme.test.js` is narrowed to "only these two badges; no other
> markdown images, remote image URLs, `shields.io` or `badgen.net`".

## Summary & motivation

The repository root has no `README.md`. Someone landing on the repo sees
`AGENTS.md`, `docs/` and `src/` but no short answer to: what is Buujai, how do
I run it, how do I test it, and what license is it under? This spec adds a
brief, plain-language `README.md` at the repository root.

No code, runtime, dependency, API, schema or UI changes. `AGENTS.md` is not
changed.

## Goals

- Add a root `README.md` of roughly 40 lines: what the app is, a short feature
  list, the stack in one or two lines, quick-start commands, test commands, and
  the license.
- Plain, straightforward language a newcomer can read once without jargon.
- Point to `AGENTS.md`, `docs/requirements/` and `CONTRIBUTING.md` for depth
  instead of duplicating them.

## Non-goals

- No screenshots, badges, CI status, external images or tracking pixels.
  *(Superseded in part by `031-app-screenshots.md`: six local screenshots
  under `docs/screenshots/` are now embedded; badges, external images, remote
  image URLs and tracking pixels remain excluded.)*
- No architecture deep dive, API reference, data-model explanation or
  contribution guide duplication (link `CONTRIBUTING.md` / `AGENTS.md`).
- No emojis, no marketing copy.
- No change to `AGENTS.md`, `CONTRIBUTING.md`, `LICENSE` or any source file.

## Required content

Write `README.md` at the repository root with this content (minor whitespace
adjustments are fine; keep it this short):

```markdown
# Buujai

Buujai is a personal budgeting web app: import transactions from a CSV
statement, tag them automatically with rules, and see your spending month by
month across the year.

## Features

- Import transactions from CSV files: any delimiter, column order or header
  row — you map the date, title and cost columns yourself.
- Automatic tagging rules (contains, starts-with, equals, regex).
- Yearly and monthly spending reports with charts, grouped or filtered by tag.
- Zero-knowledge encryption: everything is encrypted in your browser before
  it reaches the server.
- Works offline — no external fonts, CDNs or trackers.

## Tech stack

- Backend: Bun + `bun:sqlite`, REST API.
- Frontend: vanilla JavaScript (RequireJS), Handlebars templates, Bootstrap 5
  and Chart.js.
- No build step, no bundler, no framework.

## Run it

Requires [Bun](https://bun.sh).

```sh
bun install      # installs deps and generates src/client/vendor/ (browser libraries)
bun run dev      # start http://localhost:3000 with a throwaway database (tmp/dev.sqlite)
```

For your real database:

```sh
bun run start    # uses buujai.sqlite
```

On first visit you create an account and are shown a Secret Key once. Save
it — it is never sent to the server, and without it your encrypted data
cannot be recovered.

## Tests

```sh
bun test            # unit, API and browser (happy-dom) tests
bun run e2e         # real-browser tests (run `bun run e2e:install` once first)
bun run bench       # optional performance benchmarks
```

## License

[AGPL-3.0-or-later](LICENSE). If you run a modified version as a public
service, you must offer its source to users.

More details: [CONTRIBUTING.md](CONTRIBUTING.md), `AGENTS.md` and
`docs/requirements/`.
```

## Acceptance criteria

- [ ] `[unit]` Given the repository root, `README.md` exists, is non-empty,
      links the `LICENSE` file (markdown link `[…](LICENSE)`) and mentions
      `AGPL-3.0-or-later`. (covered by `tests/readme.test.js`)
- [ ] `[unit]` Given `README.md`, it documents `bun install`, `bun run dev`,
      `bun run start`, `bun test` and `bun run e2e`.
      (covered by `tests/readme.test.js`)
- [ ] `[unit]` Given `README.md`, it contains no markdown images (`![`) and no
      remote/badge image URLs. (covered by `tests/readme.test.js`)
      *(Revised by `031-app-screenshots.md`: replaced by the guard that allows
      exactly the six `docs/screenshots/<id>.png` local images, validates
      their PNG signature/width, and still forbids any other image or remote/
      badge image URL.)*
- [ ] `[unit]` Full `bun test` passes.

## Browser acceptance tests

- None — documentation only. No `[browser]`, `[e2e]`, `[browser-manual]` or
  `[bench]` criteria.

## Task breakdown

1. Create `README.md` at the repository root using the §Required content text.
2. Add `tests/readme.test.js` (small repo-guard test, same style as
   `tests/license.test.js`) for the `[unit]` criteria above.
3. Verify: `bun test tests/readme.test.js`, then full `bun test`.

## Open questions

- None.
