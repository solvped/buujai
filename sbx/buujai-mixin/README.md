# Buujai project mixin for Docker Sandboxes (sbx)

A v3 sbx mixin that prepares a Buujai workspace once when the sandbox is
created. It composes with `bun-mixin`, which supplies Bun itself.

## Usage

From this repository root, pass both mixins and `--display` for OpenCode
clipboard support:

```console
sbx run --display opencode --kit ./sbx/bun-mixin --kit ./sbx/buujai-mixin .
```

At sandbox creation, before the agent starts, install hooks:

- install `libwayland-client0` so OpenCode's native clipboard library can talk
  to the display socket, and `git-lfs` with `git lfs install` for the sandbox
  user;
- install `/usr/local/bin/opencode` as a wrapper that restarts
  `clipboard-bridge` with the interactive session's `SBX_HOST_SESSION_ID`
  (the bridge needs it to read host clipboard images);
- write sandbox-only OpenCode permissions to `/etc/opencode/opencode.json` and
  guidance to `/etc/opencode/sandbox-shell.md` (outside the workspace, not git
  tracked), pre-approving non-destructive local git commands (including
  `git fetch`, `git pull`, `git rebase`) and read-only shell inspection
  commands (`cat`, `tail`, `wc`, `ls`, `grep`, `rg`, `find`, `head`, `true`,
  `echo`, and similar) while keeping destructive operations guarded;
- run `cd "$WORKSPACE_DIR" && bun install --frozen-lockfile` as uid `1000`.
  That installs `node_modules/` and runs the root `postinstall`
  (`scripts/sync-vendor.js`), which generates `src/client/vendor/` without
  creating root-owned files in the workspace;
- install Playwright's Firefox/Chromium system libraries, fonts and Xvfb, then
  run `bun run e2e:install` as uid `1000` to pre-install Firefox and Chromium
  into `$WORKSPACE_DIR/tmp/pw-browsers`.

## What it does

- Requires the `bun` command provided by `bun-mixin`.
- Allows install-phase egress to `registry.npmjs.org`, `dhi.io`,
  `deb.debian.org`, `cdn.playwright.dev` and
  `playwright.download.prss.microsoft.com`; the network grant closes before the
  agent launches.
- Installs `libwayland-client0`, `git-lfs` (with `git lfs install`), Playwright
  browser dependencies, the OpenCode clipboard wrapper, pre-installed
  Playwright Firefox/Chromium browsers, and runs
  `bun install --frozen-lockfile` once per sandbox creation via the
  `com.docker.sandbox/lifecycle@1` install hooks.
- Clipboard image paste requires the sandbox to be created with `--display`.

If you change `package.json` or `bun.lock` inside a running sandbox, run
`bun install` (without `--frozen-lockfile` if the lockfile needs updating)
yourself. Changing this mixin takes effect only in a newly created sandbox.
