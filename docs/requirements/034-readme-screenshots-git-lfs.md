# 034 — README screenshots via Git LFS (CI checkout + guard)

> Status: implemented
> Owner: javascript-architect
> Depends on: `031-app-screenshots.md` (six committed README PNGs under
> `docs/screenshots/`, `tests/readme.test.js` screenshot guard, `bun run shot`),
> `026-github-actions-deploy.md` (`.github/workflows/deploy.yml`,
> `tests/deployWorkflow.test.js`), `025-readme.md` (README quick-start),
> `015-agent-testing-workflow.md` (fresh-checkout test loop / agent workflow).
> Amends: `026` (test job `actions/checkout` gains `with: lfs: true`), `031`
> (screenshots are stored in Git LFS; local checkouts need `git lfs pull`),
> `025` (README quick-start mentions `git lfs pull`), `015` (fresh-checkout
> prerequisite and sandbox rule). Updates `AGENTS.md` (app screenshots section,
> deployment section, agent testing workflow).
> Decision (confirmed with the user): **keep Git LFS for the images** and
> enable LFS fetch in CI.
>
> No product behaviour, API, schema, UI, `bun run shot` output or dependency
> change. Tests, workflow config, README and docs only.

## Summary & motivation

The GitHub Actions `test` job fails on the README screenshots guard:

```
error: docs/screenshots/login.png PNG signature byte 0
Expected: 137  Received: 118
```

`Received: 118` is ASCII `v`: the file is a **Git LFS pointer**, not a PNG.
Root cause, in two parts:

1. Commit `f4d664a` ("add .gitattributes", 2026-12-23) added a git-lfs
   `.gitattributes` template. Its line
   `*.png filter=lfs diff=lfs merge=lfs -text` routes every PNG through Git
   LFS. The six README screenshots are the only tracked files matching a
   `filter=lfs` rule, so every screenshot commit after `f4d664a` (starting
   `513e1b2`, including current `HEAD`) stores ~3-line pointer files:
   ```
   version https://git-lfs.github.com/spec/v1
   oid sha256:9d0ca0f33f540af4c661dfebb1e540be0f5baf43c72d4c73f66d0a828bfb82c3
   size 192417
   ```
   `git show HEAD:docs/screenshots/login.png` returns the pointer text, so the
   working tree has pointers too on any checkout that has not smudged LFS
   (`bun test` fails locally as well, not just in CI).
2. `.github/workflows/deploy.yml` uses plain `actions/checkout` (no `lfs:
   true`). GitHub-hosted runners do not fetch LFS objects on checkout, so the
   test job sees the pointer text and `tests/readme.test.js` fails the PNG
   signature/IHDR assertions.

The user chose to **keep Git LFS** for the screenshots (rather than dropping
the LFS rules and committing raw binaries) and make LFS work reliably in CI
and in every checkout. This spec therefore:

- adds `with: lfs: true` to the **test job** `actions/checkout` (the deploy
  job does not need `docs/screenshots/`);
- makes the failure mode legible: `tests/readme.test.js` detects an LFS
  pointer explicitly and fails with the fix (`git lfs pull`) instead of a raw
  signature mismatch;
- guards the LFS storage rules with tests (`.gitattributes` keeps the `*.png`
  LFS rule; test job checkout has `lfs: true`; deploy job does not);
- documents the fresh-checkout and screenshot-commit procedure in `README.md`,
  `AGENTS.md` and the amended specs;
- calls out the **user-side publishing step**: the real PNG LFS objects for the
  committed pointers must exist in the GitHub LFS store before the CI checkout
  with `lfs: true` can succeed.

## Goals

- Keep `.gitattributes` as the single source of LFS tracking (no change to its
  rules); add a guard test that the `*.png` LFS rule is present.
- **CI:** the `test` job in `.github/workflows/deploy.yml` checks out with
  `actions/checkout` + `with: lfs: true` (existing SHA pin and version comment
  unchanged). The `deploy` job keeps a plain checkout (no `lfs: true`): it never
  reads `docs/` (`.dockerignore` excludes `docs`, the `Dockerfile` copies only
  `package.json` and `src`), and an LFS outage must not fail a deploy.
- **Guard test (`tests/readme.test.js`):**
  - detect a Git LFS pointer (`version https://git-lfs.github.com/spec/v1`
    prefix) before the PNG signature checks and fail with an actionable
    message naming the file and the fix (`git lfs pull`);
  - keep the existing PNG signature + `IHDR` + 1280×1200 assertions for real
    files;
  - add a pure `[unit]` check of the pointer predicate with synthetic buffers
    (pointer text vs a PNG signature buffer) so the predicate itself is
    verified without depending on the checked-out images;
  - assert `.gitattributes` contains the `*.png filter=lfs diff=lfs merge=lfs
    -text` rule.
- **Workflow guard (`tests/deployWorkflow.test.js`):** assert the `test` job's
  `actions/checkout` step has `with:` / `lfs: true`, and the `deploy` job's
  checkout does not set `lfs: true`.
- **Docs:**
  - `README.md`: quick-start note that the six screenshots are tracked with
    Git LFS — run `git lfs pull` after cloning (and before `bun test`) so
    `docs/screenshots/*.png` are real PNGs;
  - `AGENTS.md`: fresh-checkout prerequisite (`git lfs pull` before `bun test`
    when `docs/screenshots/*.png` are pointers), screenshot-commit rule
    (commit screenshots only from a machine with `git lfs` active; never remove
    the LFS rules from `.gitattributes`; never convert tracked PNGs to raw
    blobs; sandbox agents without LFS objects must report rather than overwrite
    or commit `docs/screenshots/`), and CI checkout note in the deployment
    section;
  - revision notes in `026`, `031`, `025` and `015`.
- **Publishing the objects (user-run, never an agent):** the real PNG bytes
  for the current pointers must be restored/regenerated and uploaded to the
  GitHub LFS store (see §User runbook) so `lfs: true` checkout can smudge them.

## Non-goals

- **No history rewrite:** no `git lfs migrate import/export`, no filter-repo,
  no force-push. Old commits keep their pointer blobs; only the checked-out
  tree (HEAD) matters for tests and deploys.
- No removal or narrowing of the `.gitattributes` LFS rules; no new tracked
  file extensions added to LFS; no `.lfsconfig` custom LFS endpoint.
- No `lfs: true` in the deploy job; no workflow trigger, permission, job,
  concurrency, secret, run-command or pin changes beyond the test-job checkout
  `with: lfs: true`.
- No change to `bun run shot`, the six scenes, the demo dataset, the PNG
  dimensions (`1280x1200`), or `tests/e2e/scenarios/screenshots.e2e.js`.
- No new dependency, no runtime/server/UI/API/schema change, no `Dockerfile`
  or `.dockerignore` change (`docs` and `.gitattributes` are already excluded
  from the Docker build context).
- No LFS bandwidth/object lifecycle policy, no Git LFS locking, no encrypted
  LFS, no branch-protection changes.
- Agents never run `git push`, `git lfs push`, `git lfs pull` against the
  remote, or `git lfs install` that mutates host config — the publishing step
  is the user's.

## User stories & flows

- As the owner, I want the GitHub Actions `test` job to fetch the README
  screenshots from LFS so `bun test` passes there, so a green CI actually
  means the suite is green.
- As a contributor, I want a clear error if my checkout has LFS pointers
  (`run git lfs pull`) instead of a cryptic `Expected 137 Received 118`.
- As a contributor regenerating the screenshots, I want the commit procedure
  to store them via LFS and upload the objects with the push.
- As an agent, I want to know that `docs/screenshots/*.png` may be pointers in
  a sandbox without LFS objects, and that I must not overwrite/commit them
  there or remove the LFS rules.

### Flow — CI test job (PR, branch push, main, manual dispatch)

1. GitHub triggers `.github/workflows/deploy.yml`.
2. `test` job: `actions/checkout` (SHA-pinned, `with: lfs: true`) checks out
   the commit and smudges the six `docs/screenshots/*.png` LFS pointers to
   real PNG bytes.
3. `oven-sh/setup-bun` → `bun install --frozen-lockfile` → `bun test`; the
   README guard reads real PNG bytes and passes.
4. If an LFS object referenced by the commit is missing from the GitHub LFS
   store, the checkout step fails loudly (no silent pointer checkout) — the
   user follows §User runbook to publish the objects.

### Flow — contributor fresh clone / existing checkout with pointers

1. `git lfs install` once per machine (sets the LFS filters + pre-push hook).
2. Clone the repo, or in an existing checkout run `git lfs pull`.
3. `bun install`, then `bun test`. `docs/screenshots/*.png` are real PNGs and
   `tests/readme.test.js` passes. (If step 1–2 are skipped, the guard fails
   with the pointer message.)

### Flow — regenerating the README screenshots

1. On a machine with `git lfs install` done and `bun install` +
   `bun run e2e:install` completed:
   `bun run shot -- --scene=all` writes the six real PNGs to
   `docs/screenshots/`.
2. `git add docs/screenshots/*.png` — the LFS clean filter stores the PNG
   objects under `.git/lfs/objects/` and stages pointer files.
3. `git commit`, then `git push` — Git LFS's pre-push hook uploads the
   objects; if the hook is not installed, run `git lfs push --all origin`
   before/with the push.
4. Confirm `git lfs ls-files` lists the six `docs/screenshots/*.png` files and
   the GitHub Actions run is green.

### Flow — agent in a sandbox without LFS objects

1. The agent sees `docs/screenshots/*.png` are pointer text
   (`tests/readme.test.js` fails with the pointer message; `git lfs pull`
   cannot run or has no network/objects).
2. The agent does **not** overwrite `docs/screenshots/*.png` with regenerated
   bytes, does **not** stage/commit PNG changes, and does **not** edit
   `.gitattributes`.
3. It runs the rest of the suite (`bun test tests/deployWorkflow.test.js`, all
   non-PNG tests) and reports the readme guard as blocked on the user's
   `git lfs pull` / object publishing.

### Flow — user runbook (publish the real PNG objects)

Run on the user's machine (needs `git lfs` and network access to GitHub):

1. `git lfs install`.
2. Restore the real PNGs for the current pointers: `git lfs pull`; if the
   objects are not on the LFS server (`git lfs pull` reports missing objects),
   regenerate them: `bun install && bun run e2e:install && bun run shot --
   --scene=all`.
3. If regeneration happened, stage and commit through LFS:
   `git add docs/screenshots/*.png && git commit -m "restore README screenshot
   PNGs"` (this creates new pointers if the bytes changed).
4. Upload every referenced object: `git lfs push --all origin` (normal
   `git push` with the pre-push hook does this too).
5. Verify: `git lfs ls-files -s` lists the six screenshots, `git lfs fsck`
   passes, the six images render in the GitHub README, and the Actions `test`
   job passes.

## Domain model

No application data, schema or storage change. Repository artifacts:

| Artifact | Change | Key contents |
| -------- | ------ | ------------ |
| `.gitattributes` | **unchanged** (guarded) | keeps `*.png filter=lfs diff=lfs merge=lfs -text` (and the other LFS rules); tested |
| `.github/workflows/deploy.yml` | test job checkout gains `with:` / `lfs: true`; deploy job unchanged | see §Workflow contract |
| `tests/deployWorkflow.test.js` | new `[unit]` assertions | test job checkout has `lfs: true`; deploy job checkout does not |
| `tests/readme.test.js` | explicit LFS-pointer detection with actionable message; pointer-predicate unit check; `.gitattributes` `*.png` LFS-rule guard | see §Guard test contract |
| `README.md` | quick-start Git LFS note | `git lfs pull` after cloning, before `bun test` |
| `AGENTS.md` | app screenshots / deployment / agent testing workflow notes | fresh-checkout `git lfs pull`; commit-through-LFS rule; CI checkout note |
| `docs/requirements/026`, `031`, `025`, `015` | revision notes (+ `026` workflow sketch updated) | this spec |

## API contract

No REST endpoint, `api.*` method, request/response shape or `api` behavior
change.

### Workflow contract (`.github/workflows/deploy.yml`)

Only the `test` job's `actions/checkout` step changes; everything else in the
`026` sketch stays identical (triggers, permissions, job names, pins, deploy
gate, concurrency, secrets, run commands). Exact structure of the `test` job:

```yaml
  test:
    name: Test
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          lfs: true
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
        with:
          bun-version: "1.x"
      - run: bun install --frozen-lockfile
      - run: bun test
```

Rules:

- The test-job checkout is `- uses: actions/checkout@<40-hex SHA> # <version
  comment>` followed by `with:` and `lfs: true` (boolean literal `true`,
  indented as a child of the step; keep the two-space YAML nesting:
  `with:` aligned with `uses:`, `lfs: true` nested under `with:`).
- No other checkout option (`fetch-depth`, `submodules`, `ref`, `path`, …) is
  added; `runLines` stays `['bun install --frozen-lockfile', 'bun test']`;
  `usesLines` still sees only the two action pins.
- The `deploy` job's `actions/checkout` stays exactly as specified in `026`
  (no `with:` block, no `lfs: true`).
- `actions/checkout`'s SHA pin and version comment stay as `026` requires
  (format checked, not hard-coded, so Dependabot bumps pass).

### Guard test contract (`tests/readme.test.js`)

In the screenshots test, before the PNG signature loop, for each screenshot
file:

```js
const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';
function isLfsPointer(buffer) {
  const prefix = Buffer.from(LFS_POINTER_PREFIX, 'utf8');
  return buffer.length >= prefix.length && buffer.subarray(0, prefix.length).equals(prefix);
}
```

- If `isLfsPointer(buffer)` is true, fail with a message naming the file and
  the fix, e.g.
  `docs/screenshots/login.png is a Git LFS pointer, not a PNG — run \`git lfs pull\` before \`bun test\``
  (use `expect(isLfsPointer(buffer), msg).toBe(false)` or
  `throw new Error(msg)`). Do not run the signature/IHDR assertions on pointer
  content.
- For real PNG bytes, the existing assertions stay: PNG signature bytes
  `89 50 4e 47 0d 0a 1a 0a`, `IHDR` at offset 12–16, width `1280`, height
  `1200`.
- Add a `[unit]` test in the same file that exercises `isLfsPointer` with a
  synthetic pointer buffer (must be `true`) and a synthetic PNG-signature
  buffer (must be `false`), independent of the checked-out images.
- Add a `[unit]` assertion that `.gitattributes` contains the line
  `*.png filter=lfs diff=lfs merge=lfs -text`.

### Deploy workflow guard contract (`tests/deployWorkflow.test.js`)

In the `test job` describe block, add a test that reads the workflow and:

- asserts the `test` job contains an `actions/checkout@` step followed by
  `with:` / `lfs: true` (regex over the job block, e.g.
  `/^\s*-\s+uses:\s*actions\/checkout@[0-9a-f]{40}(?:\s+#.*)?\s*\n\s+with:\s*\n\s+lfs: true\s*$/m`);
- asserts the `deploy` job block does **not** contain `lfs:` / `lfs: true`;
- keeps all existing assertions unchanged (pins, run lines, no e2e/bench).

## Edge cases

- **Pointer in a checkout:** `tests/readme.test.js` fails with the actionable
  `git lfs pull` message (not a signature mismatch); other tests are
  unaffected.
- **Missing LFS object on the LFS server:** the CI checkout step fails with a
  git-lfs smudge error rather than silently producing pointer files; the fix
  is the user runbook (`git lfs push --all origin` after restoring or
  regenerating the PNGs).
- **Regenerated PNGs differ byte-wise:** `bun run shot` output is not
  guaranteed byte-identical across browsers/machines; new bytes mean new LFS
  oids. The guard does not compare bytes — only PNG signature + IHDR + size,
  so regenerated 1280×1200 PNGs pass.
- **Contributor without `git lfs` installed:** filters are inactive, so a
  fresh `git add docs/screenshots/*.png` would store raw PNG blobs instead of
  pointers. Docs require committing screenshots only from a machine with
  `git lfs install` done; `git lfs ls-files` listing the six files confirms
  it. Raw bytes still satisfy `lfs: true` checkout and the guard, so this is a
  consistency warning rather than a CI failure.
- **Agent sandbox without LFS objects/network:** must not overwrite, stage or
  commit `docs/screenshots/*.png`, and must not edit `.gitattributes`; runs
  the remaining tests and reports the readme guard as pending the user's LFS
  pull/publish.
- **Fork pull request:** `lfs: true` checkout reads objects from the base
  repository's LFS store; PR runs stay tests-only (no secrets, no deploy per
  `026`).
- **Deploy job and LFS outage:** the deploy job does not fetch LFS, so an LFS
  outage cannot block a production deploy; the Docker build context excludes
  `docs/` and `.gitattributes` (unchanged from `019`).
- **Workflow parser edge:** the guard regexes match on the test/deploy job
  blocks; adding `with:` to the deploy checkout or omitting it on the test
  checkout fails `bun test`.
- **`.gitattributes` drift:** deleting or rewriting the `*.png` LFS rule
  (e.g. replacing it with `*.png` raw) fails the `.gitattributes` guard test;
  that is a spec change (would need a new spec superseding this one).
- **Quote variant:** `lfs: true` (boolean) is the contract; `lfs: "true"` or
  `lfs: yes` is not accepted by the guard test.

## Acceptance criteria

All automated criteria are `[unit]` (plain text/regex parsing and pure buffer
checks, no network, no YAML dependency). The object publishing and green CI
confirmation are `[browser-manual]` (user-run; agents never push or touch
production).

### Workflow ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the `test` job in `.github/workflows/deploy.yml`, when the
      test reads its `actions/checkout` step, then the step is followed by
      `with:` with `lfs: true` (boolean literal), and its `uses:` reference
      stays a 40-char lowercase hex SHA with a same-line version comment.
- [ ] `[unit]` Given the `deploy` job, when the test reads its
      `actions/checkout` step, then it has no `with:` / `lfs: true` block and
      the deploy job block contains no `lfs:` key.
- [ ] `[unit]` Given the workflow, when `bun test
      tests/deployWorkflow.test.js` runs, then all pre-existing workflow,
      Dependabot and documentation assertions still pass unchanged (run lines
      stay `bun install --frozen-lockfile` then `bun test`; no e2e/bench).

### README screenshots guard ([unit] — `tests/readme.test.js`)

- [ ] `[unit]` Given `tests/readme.test.js`, when it reads a screenshot file
      whose first bytes are `version https://git-lfs.github.com/spec/v1`, then
      it fails with a message naming the file (`docs/screenshots/<id>.png`)
      and `git lfs pull`, instead of a raw PNG-signature mismatch.
- [ ] `[unit]` Given the predicate `isLfsPointer`, when fed a synthetic LFS
      pointer buffer it returns `true` and when fed a PNG-signature buffer it
      returns `false` (a `[unit]` test in `tests/readme.test.js`, independent
      of the checked-out images).
- [ ] `[unit]` Given real PNG files under `docs/screenshots/`, when
      `tests/readme.test.js` runs, then the existing PNG signature, `IHDR` and
      1280×1200 width/height assertions still pass (unchanged behavior for
      real bytes).
- [ ] `[unit]` Given the repository root `.gitattributes`, when the test
      reads it, then it contains the exact line
      `*.png filter=lfs diff=lfs merge=lfs -text`.

### README and docs ([unit] — `tests/readme.test.js`)

- [ ] `[unit]` Given `README.md`, then it documents `git lfs pull` in the
      quick-start/test instructions (fresh-checkout prerequisite for the
      screenshots) and still contains every command the README guard requires
      (`bun install`, `bun run dev`, `bun run start`, `bun test`,
      `bun run e2e`, `bun run shot -- --scene=all`).
- [ ] `[unit]` Given `AGENTS.md`, then the app screenshots section documents
      that `docs/screenshots/*.png` are tracked with Git LFS, that a fresh
      checkout needs `git lfs pull` before `bun test`, that screenshots are
      committed only with git-lfs active (never raw blobs, never removing the
      `.gitattributes` LFS rules), and the deployment section documents the
      test job's `lfs: true` checkout while the deploy job stays LFS-free.

### Suite

- [ ] `[unit]` Given the repository with real PNGs pulled
      (`git lfs pull`), when `bun test tests/readme.test.js` and
      `bun test tests/deployWorkflow.test.js` run, then both pass.
- [ ] `[unit]` Given the repository with pointer PNGs (no `git lfs pull`),
      when `bun test tests/readme.test.js` runs, then the only failure is the
      actionable LFS-pointer message for the screenshot files; all other unit
      tests still pass.
- [ ] `[unit]` Given the full suite, when `bun test` runs on a checkout with
      real PNGs, then it passes.

### User-run publishing & live verification ([browser-manual] — never an agent)

- [ ] `[browser-manual]` On the user's machine (`git lfs` installed), the six
      PNGs are restored (`git lfs pull`) or regenerated (`bun run shot --
      --scene=all`), committed through LFS if regenerated, and uploaded
      (`git lfs push --all origin`); `git lfs ls-files -s` lists all six
      `docs/screenshots/*.png`.
- [ ] `[browser-manual]` After pushing, the GitHub Actions `test` job's
      checkout step logs LFS smudge/fetch and the README screenshots guard
      passes (`bun test` green).
- [ ] `[browser-manual]` The six screenshots render in the GitHub README and
      `https://github.com/<owner>/buujai/blob/main/docs/screenshots/login.png`
      shows the image, not pointer text.
- [ ] `[browser-manual]` A fresh clone on a machine with Git LFS installed,
      after `git lfs pull && bun install`, passes `bun test` locally.

## Browser acceptance tests

- None. No UI, CSS, chart or browser behavior changes; no `tests/browser/*.ui.test.js`
  or `tests/e2e/scenarios/*.e2e.js` work. All automated coverage is the two
  `[unit]` test files above (`tests/readme.test.js`,
  `tests/deployWorkflow.test.js`). The `[browser-manual]` checklist is the
  user-run LFS publishing/live verification above.

## Task breakdown

1. **Workflow** — edit `.github/workflows/deploy.yml`: add
   `with:` / `lfs: true` under the **test** job's `actions/checkout` step only
   (keep the existing SHA pin + version comment; leave deploy job, triggers,
   permissions, concurrency, secrets and `run:` lines untouched).
2. **Workflow test** — extend `tests/deployWorkflow.test.js` (`test job`
   describe): assert the test-job checkout has `with:` / `lfs: true` and the
   deploy job has no `lfs:`; keep all existing assertions passing.
3. **README guard test** — edit `tests/readme.test.js`: add
   `isLfsPointer` + actionable failure message before the signature checks;
   add the synthetic predicate test; add the `.gitattributes` `*.png` LFS-rule
   guard; add the `README.md` `git lfs pull` documentation assertion.
4. **README** — add the Git LFS note to the quick-start / test instructions
   (`git lfs pull` after cloning, before `bun test`), preserving every command
   the guard test requires.
5. **Docs/AGENTS** (architect already applies these in this spec change; the
   developer only verifies they match the implemented behavior):
   `AGENTS.md` (§App screenshots (031), deployment/CI, agent testing
   workflow), `docs/requirements/026-github-actions-deploy.md` (revision note +
   workflow sketch `with: lfs: true`), `031` (revision note: Git LFS storage,
   `git lfs pull` prerequisite, pointer guard), `025` (revision note:
   `git lfs pull` in README), `015` (revision note: fresh-checkout LFS
   prerequisite, sandbox rule).
6. **Verify** — run `bun test tests/deployWorkflow.test.js` and
   `bun test tests/readme.test.js`. In a sandbox without LFS objects, expect
   only the pointer-message failures for the six screenshots and report them
   (do **not** overwrite, stage or commit `docs/screenshots/*.png`, and do not
   edit `.gitattributes`). No bench run, no e2e run (no benchmarked path and no
   browser-observable behavior changed).
7. **Handoff to user** — the user runs the §User runbook: `git lfs pull` (or
   regenerate the PNGs and commit through LFS), `git lfs push --all origin`,
   push the fix commit, confirm the Actions `test` job is green and the README
   images render; works through the `[browser-manual]` checklist.

## Open questions

- None. Decision confirmed with the user: keep Git LFS for `*.png` and enable
  `lfs: true` in the CI test-job checkout (rather than dropping the LFS rules
  and committing raw PNG binaries). The deploy job stays without LFS fetch.
