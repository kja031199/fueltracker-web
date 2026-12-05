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
