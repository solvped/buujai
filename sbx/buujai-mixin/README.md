# Buujai project mixin for Docker Sandboxes (sbx)

A v3 sbx mixin that prepares a Buujai workspace once when the sandbox is
created. It composes with `bun-mixin`, which supplies Bun itself.

## Usage

From this repository root, pass both mixins:

```console
sbx run opencode --kit ./sbx/bun-mixin --kit ./sbx/buujai-mixin .
```

At sandbox creation, before the agent starts, an install hook runs:

```console
cd "$WORKSPACE_DIR"
bun install --frozen-lockfile
```

That installs `node_modules/` and runs the root `postinstall`
(`scripts/sync-vendor.js`), which generates `src/client/vendor/`. The hook runs
as uid `1000` so it does not create root-owned files in the workspace.

## What it does

- Requires the `bun` command provided by `bun-mixin`.
- Allows install-phase egress to `registry.npmjs.org` only; the network grant
  closes before the agent launches.
- Runs `bun install --frozen-lockfile` once per sandbox creation via the
  `com.docker.sandbox/lifecycle@1` install hook.

If you change `package.json` or `bun.lock` inside a running sandbox, run
`bun install` (without `--frozen-lockfile` if the lockfile needs updating)
yourself. Changing this mixin takes effect only in a newly created sandbox.
