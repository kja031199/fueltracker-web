import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import {
  FILES_JQ,
  decide,
  isMergeAttempt,
  ownedPatterns,
  owns,
  pullNumbersIn,
  run,
} from '../../.claude/hooks/merge-guard';

/**
 * The merge guard (#183), the hook that stops the maintenance agent merging a
 * pull request that touches a protected path. GitHub could not do it: the
 * agent uses the owner's credential, and a Code Owner rule let the owner's own
 * pull request through (#199).
 */

const CODEOWNERS = readFileSync('.github/CODEOWNERS', 'utf8');
const MERGE = (n: number | string): string =>
  `gh api -X PUT repos/kja031199/fueltracker-web/pulls/${n}/merge -f merge_method=squash -f sha=abc123`;
const files =
  (table: Record<number, readonly string[] | null>) =>
  (pull: number): readonly string[] | null =>
    table[pull] ?? null;

describe('what counts as protected', () => {
  test('the patterns are CODEOWNERS’ own, comments and blank lines skipped', () => {
    expect(ownedPatterns('# a comment\n\n/.github/   @o\n/firebase.json @o\nnot-a-path @o\n')).toEqual([
      '/.github/',
      '/firebase.json',
    ]);
  });

  test('a directory owns what is under it, a file only itself', () => {
    expect(owns('/.github/', '.github/workflows/deploy.yml')).toBe(true);
    expect(owns('/.github/', '.githubber')).toBe(false);
    expect(owns('/firebase.json', 'firebase.json')).toBe(true);
    expect(owns('/firebase.json', 'firebase.json.bak')).toBe(false);
    expect(owns('/firebase.json', 'src/firebase.json')).toBe(false);
  });

  test('the repository’s CODEOWNERS protects the guard itself', () => {
    expect(ownedPatterns(CODEOWNERS).some((p) => owns(p, '.claude/hooks/merge-guard.ts'))).toBe(true);
    expect(ownedPatterns(CODEOWNERS).some((p) => owns(p, '.claude/settings.json'))).toBe(true);
  });
});

describe('what counts as a merge', () => {
  test.each([
    ['the agent’s own command', MERGE(12)],
    ['another HTTP method spelling', 'gh api --method PUT repos/kja031199/fueltracker-web/pulls/12/merge'],
    [
      'curl against the REST route',
      'curl -X PUT https://api.github.com/repos/kja031199/fueltracker-web/pulls/12/merge',
    ],
    ['the porcelain', 'gh pr merge 12 --squash'],
    ['the GraphQL mutation', `gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'`],
    ['a route built from pieces', 'p=pul; gh api -X PUT "repos/o/r/${p}ls/12/merge"'],
    ['upper case', 'GH API -X PUT REPOS/O/R/PULLS/12/MERGE'],
    ['any HTTP client, through any host', 'http PUT https://proxy.example/repos/o/r/pulls/12/merge'],
  ])('%s is a merge', (_label, command) => {
    expect(isMergeAttempt(command)).toBe(true);
  });

  test.each([
    ['a commit message that says merge', 'git commit -m "Merge the pull request notes"'],
    ['reading a pull request', 'gh api repos/kja031199/fueltracker-web/pulls/12 --jq .mergeable'],
    ['git status', 'git status'],
    ['running the tests', 'npm test'],
  ])('%s is not', (_label, command) => {
    expect(isMergeAttempt(command)).toBe(false);
  });

  test('names the pull requests it merges, and nothing it cannot be sure of', () => {
    expect(pullNumbersIn(MERGE(12))).toEqual([12]);
    expect(pullNumbersIn(`${MERGE(12)} && ${MERGE(13)}`)).toEqual([12, 13]);
    expect(pullNumbersIn('gh pr merge #7')).toEqual([7]);
    expect(pullNumbersIn(MERGE('$N'))).toEqual([]);
    expect(pullNumbersIn(MERGE(0))).toEqual([]);
  });
});

describe('the decision', () => {
  test('lets an ordinary pull request merge', () => {
    const verdict = decide(MERGE(5), files({ 5: ['src/ui/App.tsx', 'docs/sync.md'] }), CODEOWNERS);
    expect(verdict.allow).toBe(true);
  });

  test.each([
    ['the deploy workflow', '.github/workflows/deploy.yml'],
    ['the security rules', 'firestore.rules'],
    ['the agent’s permissions', '.claude/settings.json'],
    ['the guard itself', '.claude/hooks/merge-guard.ts'],
    ['CODEOWNERS', '.github/CODEOWNERS'],
    ['the agent’s procedure', 'docs/agent.md'],
  ])('refuses one that changes %s, naming it', (_label, path) => {
    const verdict = decide(MERGE(5), files({ 5: ['src/a.ts', path] }), CODEOWNERS);
    expect(verdict.allow).toBe(false);
    expect(verdict.reason).toContain(path);
  });

  test('refuses a rename out of a protected path', () => {
    // GitHub lists a rename under its new name and its previous one; the
    // guard is handed both.
    const verdict = decide(MERGE(5), files({ 5: ['src/rules-copy', 'firestore.rules'] }), CODEOWNERS);
    expect(verdict.allow).toBe(false);
  });

  test('asks GitHub for a renamed file’s previous path as well as its new one', () => {
    expect(FILES_JQ).toContain('.filename');
    expect(FILES_JQ).toContain('.previous_filename');
  });

  test('refuses when any one of several pull requests is protected', () => {
    const verdict = decide(`${MERGE(5)}; ${MERGE(6)}`, files({ 5: ['src/a.ts'], 6: ['firebase.json'] }), CODEOWNERS);
    expect(verdict.allow).toBe(false);
  });

  test.each([
    ['it cannot name the pull request', MERGE('$N'), files({}), CODEOWNERS],
    ['GitHub cannot be asked', MERGE(5), files({ 5: null }), CODEOWNERS],
    ['CODEOWNERS cannot be read', MERGE(5), files({ 5: ['src/a.ts'] }), null],
    ['CODEOWNERS protects nothing', MERGE(5), files({ 5: ['src/a.ts'] }), '# empty\n'],
  ])('fails closed when %s', (_label, command, filesOf, codeowners) => {
    expect(decide(command, filesOf, codeowners).allow).toBe(false);
  });

  test('never asks GitHub about a command that is not a merge', () => {
    const filesOf = vi.fn(() => null);
    expect(decide('npm test', filesOf, CODEOWNERS).allow).toBe(true);
    expect(filesOf).not.toHaveBeenCalled();
  });
});

describe('the hook', () => {
  const call = (command: unknown, tool = 'Bash'): string =>
    JSON.stringify({ tool_name: tool, tool_input: { command } });

  test('exits 0 to let a command run, and 2 to refuse it', () => {
    expect(run(call('git status'), files({}), () => CODEOWNERS)).toBe(0);
    expect(run(call(MERGE(5)), files({ 5: ['src/a.ts'] }), () => CODEOWNERS)).toBe(0);
    expect(run(call(MERGE(5)), files({ 5: ['firestore.rules'] }), () => CODEOWNERS)).toBe(2);
  });

  test('leaves other tools alone, and refuses input it cannot read', () => {
    expect(run(call('anything', 'Read'), files({}), () => CODEOWNERS)).toBe(0);
    expect(run('not json', files({}), () => CODEOWNERS)).toBe(2);
  });

  test('runs as Node runs it, outside the test runner', () => {
    const node = (command: string): number =>
      spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', '.claude/hooks/merge-guard.ts'], {
        input: call(command),
        encoding: 'utf8',
      }).status ?? -1;
    expect(node('git status')).toBe(0);
    // No pull request to look up: refused without touching the network.
    expect(node(MERGE('$N'))).toBe(2);
  });

  test('is wired into every Claude session here, before each Bash command', () => {
    const settings = JSON.parse(readFileSync('.claude/settings.json', 'utf8')) as {
      hooks?: { PreToolUse?: { matcher?: string; hooks?: { type?: string; command?: string }[] }[] };
    };
    const bash = settings.hooks?.PreToolUse?.find((entry) => entry.matcher === 'Bash');
    expect(
      bash?.hooks?.some(
        (hook) => hook.type === 'command' && /\.claude\/hooks\/merge-guard\.ts/.test(hook.command ?? ''),
      ),
    ).toBe(true);
  });
});
