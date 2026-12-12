import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/**
 * The scheduled maintenance agent merges on the checks `docs/agent.md` names
 * (#156), so those names must be the workflows' own.
 *
 * The agent waits for every listed check to pass before it merges. A check
 * renamed in a workflow and not in the doc would never report under its old
 * name, so the agent would wait for ever; a check *added* to a workflow and
 * not to the doc would be one the agent merges without. Either way the doc
 * and the workflows disagree, and this fails until somebody decides.
 *
 * @trap #156 — Adding a job to `ci.yml`, `checks.yml` or `release-notes.yml`
 * makes it a check the agent must wait for: list it in `docs/agent.md` too,
 * or move it to a workflow that is not merged on.
 */

const MERGED_ON = ['ci.yml', 'checks.yml', 'release-notes.yml'];

/** The `name:` of every job in a workflow: the name its check reports under. */
export function jobNames(workflow: string): string[] {
  const jobs = workflow.slice(workflow.search(/^jobs:\s*$/m));
  return [...jobs.matchAll(/^ {2}[\w-]+:\s*\n(?: {4}.*\n)*? {4}name:\s*(.+?)\s*$/gm)].map((match) =>
    match[1]!.replace(/^(['"])(.*)\1$/, '$2'),
  );
}

/** The checks `docs/agent.md` lists between its required-checks markers. */
export function listedChecks(doc: string): string[] {
  const block = /<!-- required-checks -->([\s\S]*?)<!-- \/required-checks -->/.exec(doc)?.[1] ?? '';
  return [...block.matchAll(/^\s*- `([^`]+)`/gm)].map((match) => match[1]!);
}

describe('jobNames', () => {
  test('reads each job name, quoted or not, and nothing outside jobs', () => {
    const workflow = [
      'name: Checks',
      'on:',
      '  push:',
      'jobs:',
      '  secrets:',
      '    name: Secret scan (gitleaks)',
      '    runs-on: ubuntu-latest',
      '  links:',
      '    runs-on: ubuntu-latest',
      "    name: 'Docs links (lychee)'",
      '    steps:',
      '      - name: Not a job',
      '',
    ].join('\n');
    expect(jobNames(workflow)).toEqual(['Secret scan (gitleaks)', 'Docs links (lychee)']);
  });
});

describe('listedChecks', () => {
  test('reads only the marked list', () => {
    const doc = '- `Outside`\n  <!-- required-checks -->\n  - `One`\n- `Two` — why\n  <!-- /required-checks -->\n';
    expect(listedChecks(doc)).toEqual(['One', 'Two']);
  });
});

describe('the agent merges on exactly the checks the workflows report (#156)', () => {
  const listed = listedChecks(readFileSync('docs/agent.md', 'utf8'));
  const reported = MERGED_ON.flatMap((name) => jobNames(readFileSync(`.github/workflows/${name}`, 'utf8')));

  test('there are checks on both sides', () => {
    expect(reported.length).toBeGreaterThanOrEqual(5);
    expect(listed.length).toBeGreaterThanOrEqual(5);
  });

  test('docs/agent.md lists every job, and nothing else', () => {
    expect([...listed].sort()).toEqual([...reported].sort());
  });
});

/** A permission rule's command pattern as a regular expression: `*` is any run of characters. */
export function commandPattern(rule: string): RegExp | null {
  const command = /^Bash\((.*)\)$/.exec(rule)?.[1];
  if (command === undefined) return null;
  return new RegExp(
    `^${command
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  );
}

/** The merge command `docs/agent.md` gives, with its placeholders filled in. */
export function mergeCommand(doc: string, pull: number, sha: string): string | null {
  const block = /<!-- merge-command -->\s*```bash\n\s*(.+?)\n\s*```\s*<!-- \/merge-command -->/.exec(doc)?.[1];
  return block === undefined ? null : block.replace('<number>', String(pull)).replace('<head sha>', sha);
}

describe('commandPattern', () => {
  test('matches the command it names and nothing wider', () => {
    const pattern = commandPattern('Bash(gh api -X PUT repos/o/r/pulls/*/merge)')!;
    expect(pattern.test('gh api -X PUT repos/o/r/pulls/7/merge')).toBe(true);
    expect(pattern.test('gh api -X PUT repos/o/other/pulls/7/merge')).toBe(false);
    expect(pattern.test('gh api -X DELETE repos/o/r/pulls/7/merge')).toBe(false);
    expect(commandPattern('Read(*)')).toBeNull();
  });
});

describe('the agent may merge, and only merge (#156)', () => {
  // A scheduled session runs in auto mode, which refused the agent's first
  // merge (#160): merging deploys. The owner allows exactly that one call, in
  // the one shape `docs/agent.md` prescribes, through the repository settings
  // every session here reads.
  const MERGE_RULE =
    'Bash(gh api -X PUT repos/kja031199/fueltracker-web/pulls/*/merge -f merge_method=squash -f sha=*)';
  const settings = JSON.parse(readFileSync('.claude/settings.json', 'utf8')) as {
    permissions?: { allow?: string[]; defaultMode?: string };
  };
  const doc = readFileSync('docs/agent.md', 'utf8');

  test('the settings allow the squash merge and nothing else', () => {
    expect(settings.permissions?.allow).toEqual([MERGE_RULE]);
    expect(settings.permissions?.defaultMode).toBeUndefined();
  });

  test('the command docs/agent.md gives is the one the rule allows', () => {
    const command = mergeCommand(doc, 160, '59db3b2bc31fd6fbed9f2f06416ab5e25ae75a28');
    expect(command).not.toBeNull();
    expect(commandPattern(MERGE_RULE)!.test(command!)).toBe(true);
  });

  test('the agent may never change its own permissions', () => {
    const never = doc.slice(doc.indexOf('## 6. Never'), doc.indexOf('## 7.'));
    expect(never).toContain('`.claude/`');
  });

  test('the rule does not reach another repository, method or merge style', () => {
    const pattern = commandPattern(MERGE_RULE)!;
    expect(pattern.test('gh api -X PUT repos/kja031199/other/pulls/1/merge -f merge_method=squash -f sha=a')).toBe(
      false,
    );
    expect(pattern.test('gh api -X DELETE repos/kja031199/fueltracker-web/git/refs/heads/main')).toBe(false);
    expect(
      pattern.test('gh api -X PUT repos/kja031199/fueltracker-web/pulls/1/merge -f merge_method=merge -f sha=a'),
    ).toBe(false);
  });
});

describe("the agent can tell the owner's words from its own (#156)", () => {
  // The agent posts with the owner's credential, so both appear as kja031199.
  // Without a mark of its own, a later run could take its own question for
  // the owner's answer.
  const doc = readFileSync('docs/agent.md', 'utf8');
  const trust = doc.slice(doc.indexOf('## Trust'), doc.indexOf('## 0.'));

  test('every comment it writes carries its mark', () => {
    expect(trust).toContain('`<!-- maintenance-agent -->`');
  });

  test('the inbox reads only unmarked comments as the owner', () => {
    expect(doc).toMatch(/The owner's answers \|[^\n]*except your own/);
  });
});

describe('the agent reads security alerts, and never dismisses one (#163)', () => {
  // Dependabot's security alerts are a different feed from its update pull
  // requests, and 29 sat unseen until a run happened to mention them. Reading
  // them is the agent's job; deciding one is acceptable is the owner's.
  const doc = readFileSync('docs/agent.md', 'utf8');
  const inbox = doc.slice(doc.indexOf('## 1. Read the inbox'), doc.indexOf('## 2.'));
  const never = doc.slice(doc.indexOf('## 6. Never'), doc.indexOf('## 7.'));

  test('the inbox lists open security alerts, keyed by number', () => {
    expect(inbox).toMatch(/^\| Security alerts \| `dependabot\/alerts\?state=open` \| `alert:<number>` \|$/m);
  });

  test('there is a procedure for them', () => {
    expect(doc).toContain('### Security alerts');
  });

  test('dismissing one is on the never-list', () => {
    expect(never).toMatch(/Dismiss a security alert/);
  });
});

/** The paths a CODEOWNERS file owns: each pattern as written, one per line. */
export function ownedPaths(codeowners: string): string[] {
  return codeowners
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split(/\s+/)[0]!);
}

/** Whether a CODEOWNERS pattern (`/dir/` or `/file`) owns a repository path. */
export function owns(pattern: string, path: string): boolean {
  const target = `/${path.replace(/^\//, '')}`;
  return pattern.endsWith('/') ? target.startsWith(pattern) : target === pattern;
}

describe('owns', () => {
  test('a directory owns what is under it, a file only itself', () => {
    expect(owns('/.github/', '.github/workflows/deploy.yml')).toBe(true);
    expect(owns('/.github/', '.githubber')).toBe(false);
    expect(owns('/firebase.json', 'firebase.json')).toBe(true);
    expect(owns('/firebase.json', 'firebase.json.bak')).toBe(false);
  });
});

describe('GitHub enforces what the agent may never merge (#183)', () => {
  // The agent merges with the owner's credential, so its never-list is only
  // as strong as what GitHub refuses. A Code Owner review cannot come from a
  // pull request's own author, so every path the never-list names must be
  // owned here; the ruleset then refuses the merge.
  const doc = readFileSync('docs/agent.md', 'utf8');
  const never = doc.slice(doc.indexOf('## 6. Never'), doc.indexOf('## 7.'));
  const firstBullet = never.slice(
    never.indexOf('- Merge a change to'),
    never.indexOf('\n- ', never.indexOf('- Merge')),
  );
  const named = [...firstBullet.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1]!)
    .filter((path) => path !== '.claude/settings.json');
  const owned = ownedPaths(readFileSync('.github/CODEOWNERS', 'utf8'));

  test('the never-list names paths to protect', () => {
    expect(named.length).toBeGreaterThanOrEqual(8);
  });

  test.each(named)('CODEOWNERS owns %s', (path) => {
    expect(owned.some((pattern) => owns(pattern, path))).toBe(true);
  });

  test('CODEOWNERS owns itself and the agent’s own procedure', () => {
    expect(owned.some((pattern) => owns(pattern, '.github/CODEOWNERS'))).toBe(true);
    expect(owned.some((pattern) => owns(pattern, 'docs/agent.md'))).toBe(true);
  });
});

describe('nothing reaches the app the day it is published (#184)', () => {
  // Most npm compromises ship as a fresh patch or minor release, pulled within
  // hours. A cooldown keeps Dependabot from proposing one, and the agent's own
  // rule refuses one that arrives anyway.
  const config = readFileSync('.github/dependabot.yml', 'utf8');
  const ecosystems = config.split(/^ {2}- package-ecosystem:/m).slice(1);

  test('every ecosystem waits at least 7 days', () => {
    expect(ecosystems.length).toBeGreaterThanOrEqual(3);
    for (const block of ecosystems) {
      const days = /^ {4}cooldown:\s*\n(?: {6}.*\n)*? {6}default-days:\s*(\d+)/m.exec(block)?.[1];
      expect(Number(days), block.split('\n')[0]).toBeGreaterThanOrEqual(7);
    }
  });

  test('the agent refuses a version younger than 7 days', () => {
    const review = readFileSync('docs/agent.md', 'utf8');
    const section = review.slice(review.indexOf('## 3. Review Dependabot'), review.indexOf('### Security alerts'));
    expect(section).toMatch(/published at least 7 days ago/);
  });
});
