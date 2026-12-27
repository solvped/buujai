import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

function jobNames(workflow) {
  const lines = workflow.split(/\r?\n/);
  const jobsIdx = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsIdx === -1) return [];
  const names = [];
  for (let i = jobsIdx + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && lines[i].trim() !== '') break;
    const match = lines[i].match(/^  ([A-Za-z0-9_-]+):\s*$/);
    if (match) names.push(match[1]);
  }
  return names;
}

function jobBlock(workflow, name) {
  const lines = workflow.split(/\r?\n/);
  const jobsIdx = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsIdx === -1) return '';
  let start = -1;
  for (let i = jobsIdx + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && lines[i].trim() !== '') return '';
    if (new RegExp(`^  ${name}:\\s*$`).test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) return '';
  const out = [lines[start]];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line) && line.trim() !== '') break;
    if (/^  \S/.test(line)) break;
    out.push(line);
  }
  return out.join('\n');
}

function usesLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*(?:-\s*)?uses:\s*(.+?)\s*$/))
    .filter(Boolean)
    .map((match) => match[1]);
}

function topLevelBlock(text, key) {
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((line) => new RegExp(`^${key}:\\s*$`).test(line));
  if (idx === -1) return '';
  const out = [lines[idx]];
  for (let i = idx + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && lines[i].trim() !== '') break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

function runLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*(?:-\s*)?run:\s*(.*)$/))
    .filter(Boolean)
    .map((match) => match[1]);
}

function dependabotEntries(text) {
  const parts = text.split(/(?=^[ \t]*-[ \t]*package-ecosystem:)/m);
  return parts.slice(1).map((part) => {
    const match = part.match(/package-ecosystem:\s*"?([A-Za-z0-9_-]+)"?/);
    return { ecosystem: match ? match[1] : '', text: part };
  });
}

describe('workflow file & triggers', () => {
  const workflowPath = join(ROOT, '.github/workflows/deploy.yml');
  const workflow = read('.github/workflows/deploy.yml');

  test('exists, is non-empty and declares the top-level name Deploy', () => {
    expect(existsSync(workflowPath)).toBe(true);
    expect(workflow.trim().length).toBeGreaterThan(0);
    expect(workflow).toMatch(/^name:\s*Deploy\s*$/m);
    expect(workflow).not.toMatch(/^name:.*Fly\.io.*$/m);
    expect(jobBlock(workflow, 'deploy')).toMatch(/^    name:\s*Deploy to Fly\.io\s*$/m);
  });

  test('triggers on push (all branches), pull_request and workflow_dispatch', () => {
    const onBlock = topLevelBlock(workflow, 'on');
    expect(onBlock).toMatch(/^on:\s*$/m);
    expect(onBlock).toMatch(/^  push:\s*$/m);
    expect(onBlock).toMatch(/^  pull_request:\s*$/m);
    expect(onBlock).toMatch(/^  workflow_dispatch:\s*$/m);
    expect(onBlock).not.toMatch(/branches:/);
    expect(onBlock).not.toMatch(/branches-ignore:/);
    expect(workflow).not.toMatch(/pull_request_target/);
    expect(onBlock).not.toMatch(/schedule:/);
  });

  test('defines exactly two jobs, test and deploy, on ubuntu-latest with read-only permissions', () => {
    expect(jobNames(workflow)).toEqual(['test', 'deploy']);
    const testJob = jobBlock(workflow, 'test');
    const deployJob = jobBlock(workflow, 'deploy');
    expect(testJob).toMatch(/^    runs-on: ubuntu-latest\s*$/m);
    expect(deployJob).toMatch(/^    runs-on: ubuntu-latest\s*$/m);
    expect(workflow).not.toMatch(/runs-on:.*self-hosted/);
    const permissions = topLevelBlock(workflow, 'permissions');
    expect(permissions).toMatch(/^permissions:\s*$/m);
    const permissionEntries = permissions
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean);
    expect(permissionEntries).toEqual(['contents: read']);
  });

  test('has no pull_request_target and no write scopes or id-token', () => {
    expect(workflow).not.toMatch(/pull_request_target/);
    expect(workflow).not.toMatch(/permissions:[^\n]*write/);
    expect(workflow).not.toMatch(/contents:\s*write/);
    expect(workflow).not.toMatch(/packages:\s*write/);
    expect(workflow).not.toMatch(/actions:\s*write/);
    expect(workflow).not.toMatch(/\bid-token\b/);
    expect(workflow).not.toMatch(/\bwrite\b/);
  });

  test('pins every uses: to a 40-char lowercase hex SHA with a same-line version comment', () => {
    const uses = usesLines(workflow);
    expect(uses.length).toBeGreaterThanOrEqual(3);
    for (const ref of uses) {
      expect(ref).toMatch(/^[^@\s]+@[0-9a-f]{40}\s+#\s+v?\d[\w.-]*$/);
      const [refPart] = ref.split(/\s+/);
      expect(refPart).not.toMatch(/@v\d/);
      expect(refPart).not.toMatch(/@master$/);
      expect(refPart).not.toMatch(/@main$/);
    }
  });
});

describe('test job', () => {
  const workflow = read('.github/workflows/deploy.yml');
  const testJob = jobBlock(workflow, 'test');

  test('uses SHA-pinned actions/checkout and oven-sh/setup-bun', () => {
    const uses = usesLines(testJob);
    expect(uses.some((ref) => ref.startsWith('actions/checkout@'))).toBe(true);
    expect(uses.some((ref) => ref.startsWith('oven-sh/setup-bun@'))).toBe(true);
    for (const ref of uses) {
      expect(ref).toMatch(/@[0-9a-f]{40}(\s+#.*)?$/);
      expect(ref).not.toMatch(/@v\d|@master|@main/);
    }
  });

  test('sets bun-version 1.x and runs bun install --frozen-lockfile then bun test only', () => {
    expect(testJob).toMatch(/^\s+bun-version:\s*"1\.x"\s*$/m);
    const runs = runLines(testJob);
    expect(runs).toEqual(['bun install --frozen-lockfile', 'bun test']);
    expect(testJob).not.toMatch(/vendor:sync|sync-vendor\.js|postinstall/);
  });

  test('checks out the test job with lfs: true and leaves the deploy job LFS-free', () => {
    expect(testJob).toMatch(
      /^\s*-\s+uses:\s*actions\/checkout@[0-9a-f]{40}(?:\s+#.*)?\s*\n\s+with:\s*\n\s+lfs:\s*true\s*$/m,
    );
    expect(testJob).not.toMatch(/lfs:\s*"(?:true|yes)"/);
    const deployJob = jobBlock(workflow, 'deploy');
    expect(deployJob).not.toMatch(/\blfs\s*:/);
    expect(deployJob).not.toMatch(/actions\/checkout@[^\n]*\n\s+with:/);
  });

  test('does not run e2e, playwright install or bench in CI', () => {
    expect(workflow).not.toMatch(/bun run e2e\b/);
    expect(workflow).not.toMatch(/bun run e2e:install/);
    expect(workflow).not.toMatch(/playwright install/);
    expect(workflow).not.toMatch(/bunx playwright/);
    expect(workflow).not.toMatch(/bun run bench\b/);
  });
});

describe('deploy job', () => {
  const workflow = read('.github/workflows/deploy.yml');
  const deployJob = jobBlock(workflow, 'deploy');

  test('needs test and deploys only on main for push or workflow_dispatch', () => {
    expect(deployJob).toMatch(/^    needs:\s*test\s*$/m);
    const ifLine = (deployJob.match(/^\s+if:\s*(.+)$/m) || [])[1] || '';
    expect(ifLine).toContain("github.ref == 'refs/heads/main'");
    expect(ifLine).toContain("github.event_name == 'push'");
    expect(ifLine).toContain("github.event_name == 'workflow_dispatch'");
    expect(ifLine).toMatch(/&&|\|\|/);
  });

  test('has job-level concurrency fly-deploy-buujai with cancel-in-progress false only on deploy', () => {
    expect(deployJob).toMatch(/^    concurrency:\s*$/m);
    expect(deployJob).toMatch(/^\s+group:\s*fly-deploy-buujai\s*$/m);
    expect(deployJob).toMatch(/^\s+cancel-in-progress:\s*false\s*$/m);
    expect(workflow).not.toMatch(/cancel-in-progress:\s*true/);
    expect(jobBlock(workflow, 'test')).not.toMatch(/concurrency:/);
    expect((workflow.match(/^\s*concurrency:\s*$/gm) || []).length).toBe(1);
    expect(workflow.slice(0, workflow.indexOf('\njobs:'))).not.toMatch(/concurrency:/);
  });

  test('uses SHA-pinned superfly/flyctl-actions/setup-flyctl and runs flyctl deploy --remote-only --ha=false once', () => {
    const uses = usesLines(deployJob);
    const flyctlSetup = uses.find((ref) => ref.startsWith('superfly/flyctl-actions/setup-flyctl@'));
    expect(flyctlSetup).toBeDefined();
    expect(flyctlSetup).toMatch(/@[0-9a-f]{40}(\s+#.*)?$/);
    expect(flyctlSetup).not.toMatch(/@v\d|@master|@main/);
    expect(uses.some((ref) => ref.startsWith('actions/checkout@'))).toBe(true);

    const deployCommand = 'flyctl deploy --remote-only --ha=false';
    expect((workflow.match(/fly(?:ctl)? deploy --remote-only --ha=false/g) || []).length).toBe(1);
    expect(runLines(deployJob)).toContain(deployCommand);
    expect(workflow).not.toMatch(/--ha=true/);
    expect(workflow).not.toMatch(/--ha\s+true/);
    expect(workflow).not.toMatch(/fly(?:ctl)? deploy[^\n]*--(?:app|primary-region|now|detach)\b/);
  });

  test('generates vendor files on the runner: checkout, setup-bun, production install, setup-flyctl, deploy', () => {
    const testUses = usesLines(jobBlock(workflow, 'test'));
    const setupBunTest = testUses.find((ref) => ref.startsWith('oven-sh/setup-bun@'));
    const deployUses = usesLines(deployJob);
    expect(deployUses).toContain(setupBunTest);
    expect(deployUses.some((ref) => ref.startsWith('oven-sh/setup-bun@'))).toBe(true);
    expect(deployJob).toMatch(/^\s+bun-version:\s*"1\.x"\s*$/m);

    const runs = runLines(deployJob);
    expect(runs).toEqual(['bun install --frozen-lockfile --production', 'flyctl deploy --remote-only --ha=false']);
    expect(deployJob).not.toMatch(/vendor:sync|sync-vendor\.js|postinstall|bun run\b/);

    const order = [
      'actions/checkout@',
      'oven-sh/setup-bun@',
      'bun install --frozen-lockfile --production',
      'superfly/flyctl-actions/setup-flyctl@',
      'flyctl deploy --remote-only --ha=false',
    ].map((needle) => {
      const index = deployJob.indexOf(needle);
      expect(index, `deploy job missing ${needle}`).toBeGreaterThanOrEqual(0);
      return index;
    });
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i]).toBeGreaterThan(order[i - 1]);
    }
  });

  test('passes FLY_API_TOKEN only via step env and references no other secret', () => {
    expect(deployJob).toMatch(
      /^\s+FLY_API_TOKEN:\s*\$\{\{\s*secrets\.FLY_API_TOKEN\s*\}\}\s*$/m,
    );
    const secretRefs = [...workflow.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    expect(secretRefs.length).toBeGreaterThan(0);
    expect(new Set(secretRefs)).toEqual(new Set(['FLY_API_TOKEN']));
    expect(workflow).toMatch(/^\s+env:\s*$/m);
    for (const run of runLines(workflow)) {
      expect(run).not.toMatch(/FLY_API_TOKEN|secrets\./);
    }
    // Every secrets.* reference sits on an env: line, never in a run: or with: line.
    for (const line of workflow.split(/\r?\n/)) {
      if (line.includes('secrets.')) {
        expect(line).toMatch(/^\s+[A-Z0-9_]+:\s*\$\{\{\s*secrets\.FLY_API_TOKEN\s*\}\}\s*$/);
      }
    }
  });

  test('contains no token leakage patterns or hard-coded secrets', () => {
    expect(workflow).not.toMatch(/fly auth token/);
    expect(workflow).not.toMatch(/^\s*-?\s*run:.*\b(?:echo|printf)\b.*(?:token|secret|FLY_API_TOKEN)/im);
    expect(workflow).not.toMatch(/set -x/);
    expect(workflow).not.toMatch(/--access-token\b/);
    expect(workflow).not.toMatch(/\s-t\s/);
    expect(workflow).not.toMatch(/FlyV1\s/);
    expect(workflow).not.toMatch(/\b(?:fo1_|ghp_|ghs_|github_pat_)[A-Za-z0-9_]{8,}/);
  });
});

describe('dependabot config', () => {
  const dependabotPath = join(ROOT, '.github/dependabot.yml');
  const dependabot = read('.github/dependabot.yml');
  const entries = dependabotEntries(dependabot);
  const byEco = new Map(entries.map((entry) => [entry.ecosystem, entry]));

  test('exists, is non-empty, starts with version 2 and has an updates list', () => {
    expect(existsSync(dependabotPath)).toBe(true);
    expect(dependabot.trim().length).toBeGreaterThan(0);
    expect(dependabot.trimStart()).toMatch(/^version:\s*2\s*$/m);
    expect(dependabot).toMatch(/^updates:\s*$/m);
    expect(entries.length).toBeGreaterThan(0);
  });

  test('has exactly bun, github-actions and docker entries, each on / targeting main weekly', () => {
    expect(entries.map((entry) => entry.ecosystem).sort()).toEqual([
      'bun',
      'docker',
      'github-actions',
    ]);
    expect((dependabot.match(/package-ecosystem:/g) || []).length).toBe(3);
    for (const entry of entries) {
      expect(entry.text).toMatch(/^\s+directory:\s*"\/"\s*$/m);
      expect(entry.text).toMatch(/^\s+target-branch:\s*"main"\s*$/m);
      expect(entry.text).toMatch(/^\s+schedule:\s*$/m);
      expect(entry.text).toMatch(/^\s+interval:\s*"weekly"\s*$/m);
    }
    expect(dependabot).not.toMatch(/target-branch:\s*"(?!main")/);
  });

  test('sets open-pull-requests-limit 3/3/2 and every limit is between 1 and 5', () => {
    const limits = Object.fromEntries(
      entries.map((entry) => [
        entry.ecosystem,
        Number((entry.text.match(/open-pull-requests-limit:\s*(\d+)/) || [])[1]),
      ]),
    );
    expect(limits).toEqual({ bun: 3, 'github-actions': 3, docker: 2 });
    for (const value of (dependabot.match(/open-pull-requests-limit:\s*(\d+)/g) || []).map((m) =>
      Number(m.split(':')[1].trim()),
    )) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(1);
      expect(value).toBeLessThanOrEqual(5);
    }
    expect(dependabot).not.toMatch(/open-pull-requests-limit:\s*0\b/);
    expect(dependabot).not.toMatch(/open-pull-requests-limit:\s*[6-9]\d*\b/);
  });

  test('groups minor/patch for bun and github-actions and has no docker group', () => {
    const bun = byEco.get('bun');
    expect(bun.text).toMatch(/^\s+groups:\s*$/m);
    expect(bun.text).toMatch(/^\s+dev-minor-patch:\s*$/m);
    expect(bun.text).toMatch(/^\s+patterns:\s*$/m);
    expect(bun.text).toMatch(/^\s+-\s+"\*"\s*$/m);
    expect(bun.text).toMatch(/^\s+update-types:\s*$/m);
    expect(bun.text).toMatch(/^\s+-\s+"minor"\s*$/m);
    expect(bun.text).toMatch(/^\s+-\s+"patch"\s*$/m);

    const actions = byEco.get('github-actions');
    expect(actions.text).toMatch(/^\s+groups:\s*$/m);
    expect(actions.text).toMatch(/^\s+actions-minor-patch:\s*$/m);
    expect(actions.text).toMatch(/^\s+patterns:\s*$/m);
    expect(actions.text).toMatch(/^\s+-\s+"\*"\s*$/m);
    expect(actions.text).toMatch(/^\s+update-types:\s*$/m);
    expect(actions.text).toMatch(/^\s+-\s+"minor"\s*$/m);
    expect(actions.text).toMatch(/^\s+-\s+"patch"\s*$/m);

    const docker = byEco.get('docker');
    expect(docker.text).not.toMatch(/groups:/);
  });

  test('contains no secrets, registries or credentials', () => {
    expect(dependabot).not.toMatch(/\$\{\{\s*secrets\./);
    expect(dependabot).not.toMatch(/^\s*registries:\s*$/m);
    expect(dependabot).not.toMatch(/^\s*(?:password|token)\s*:/im);
    expect(dependabot).not.toMatch(/FlyV1\s/);
    expect(dependabot).not.toMatch(/\b(?:fo1_|ghp_|ghs_|github_pat_)[A-Za-z0-9_]{8,}/);
    expect(dependabot).not.toMatch(/multi-ecosystem-groups|auto-merge/i);
  });

  test('bun.lock exists as text (not binary bun.lockb)', () => {
    expect(existsSync(join(ROOT, 'bun.lockb'))).toBe(false);
    expect(existsSync(join(ROOT, 'bun.lock'))).toBe(true);
    const lock = read('bun.lock');
    expect(lock.trim().length).toBeGreaterThan(0);
    expect(lock.includes('\u0000')).toBe(false);
    expect(lock.trimStart().startsWith('{')).toBe(true);
    expect(lock).toMatch(/"lockfileVersion"\s*:/);
  });
});

describe('documentation', () => {
  test('AGENTS.md documents workflow, dependabot and 026 while forbidding agents from deploying', () => {
    const agents = read('AGENTS.md');
    expect(agents).toContain('.github/workflows/deploy.yml');
    expect(agents).toContain('.github/dependabot.yml');
    expect(agents).toContain('026');
    expect(agents).toMatch(/Agents never deploy|never run `flyctl`|never run `flyctl`/);
    expect(agents).toMatch(/never run `flyctl`/);
  });

  test('019 non-goals no longer exclude GitHub Actions/CI-CD unconditionally and reference 026', () => {
    const spec019 = read('docs/requirements/019-fly-io-deployment.md');
    expect(spec019).toContain('026-github-actions-deploy.md');
    expect(spec019).toMatch(/Revised by: `026-github-actions-deploy\.md`/);

    const nonGoals = spec019.match(/## Non-goals([\s\S]*?)\n## /);
    expect(nonGoals).not.toBeNull();
    const section = nonGoals[1];
    expect(section).toContain('026-github-actions-deploy.md');
    expect(section).not.toMatch(/^-\s*CI\/CD\b.*$/mis);
    // Any CI/CD bullet must be scoped to the 026 spec, not an unconditional exclusion.
    const bullets = section.split(/\n-\s+/).slice(1);
    const ciBullets = bullets.filter((bullet) => /CI\/CD|GitHub Actions/i.test(bullet));
    expect(ciBullets.length).toBeGreaterThan(0);
    for (const bullet of ciBullets) {
      expect(bullet).toContain('026-github-actions-deploy.md');
    }
  });
});
