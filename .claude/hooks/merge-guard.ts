/**
 * The merge guard (#183): refuses, before it runs, any shell command that would
 * merge a pull request touching a path `.github/CODEOWNERS` owns.
 *
 * The maintenance agent merges with the owner's own GitHub credential, so
 * GitHub cannot tell it from the owner: a ruleset requiring Code Owner review
 * did not stop it (the author is the only code owner; tested in #199). This
 * guard is a Claude Code `PreToolUse` hook (`.claude/settings.json`), so the
 * harness runs it on every Bash command, and the model cannot argue past it.
 *
 * It fails closed. A command that mentions merging a pull request is refused
 * unless the guard can name the pull request, read its files from GitHub and
 * read `CODEOWNERS`, and none of those files is owned. A renamed file counts
 * under both its old and its new path.
 *
 * It lives under `.claude/`, which `CODEOWNERS` owns, so a pull request that
 * changes the guard is one the guard refuses to merge.
 *
 * Exit codes follow the hook protocol: 0 lets the command run; 2 refuses it,
 * and what is printed to stderr is shown to the model as the reason.
 *
 * @trap #183 — Keep the guard failing closed: when in doubt, refuse. An
 * unparsable merge, an unreachable GitHub or a missing CODEOWNERS must never
 * read as "nothing protected".
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const REPOSITORY = 'kja031199/fueltracker-web';

/** The patterns CODEOWNERS lists, one per owned line, as written. */
export function ownedPatterns(codeowners: string): string[] {
  return codeowners
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split(/\s+/)[0]!)
    .filter((pattern) => pattern.startsWith('/'));
}

/** Whether a CODEOWNERS pattern (`/dir/` or `/file`) owns a repository path. */
export function owns(pattern: string, path: string): boolean {
  const target = `/${path.replace(/^\/+/, '')}`;
  return pattern.endsWith('/') ? target.startsWith(pattern) : target === pattern;
}

/**
 * Whether a command could merge a pull request, by any spelling the guard can
 * see: the REST merge route (gh api, curl, any method), `gh pr merge`, or the
 * GraphQL mutation. Deliberately broad: a false alarm costs a question to the
 * owner; a miss costs the deploy key.
 */
export function isMergeAttempt(command: string): boolean {
  const text = command.toLowerCase();
  return (
    /pulls\/[^\s'"]*\/merge\b/.test(text) ||
    /\bgh\s+pr\s+merge\b/.test(text) ||
    /mergepullrequest/.test(text) ||
    // Anything that talks to GitHub's API and says "merge": a URL assembled
    // from pieces still lands here, and the guard then asks which pull request.
    (/\b(gh\s+api|api\.github\.com|curl|wget)\b/.test(text) && /\bmerge\b/.test(text))
  );
}

/** The pull request numbers a merge command names, or none it can be sure of. */
export function pullNumbersIn(command: string): number[] {
  const numbers = new Set<number>();
  for (const match of command.matchAll(/pulls\/(\d+)\/merge\b/g)) numbers.add(Number(match[1]));
  for (const match of command.matchAll(/\bgh\s+pr\s+merge\s+#?(\d+)\b/g)) numbers.add(Number(match[1]));
  return [...numbers].filter((n) => Number.isSafeInteger(n) && n > 0);
}

export interface Verdict {
  readonly allow: boolean;
  readonly reason: string;
}

const refuse = (reason: string): Verdict => ({
  allow: false,
  reason: `Merge refused by the merge guard (.claude/hooks/merge-guard.ts, #183): ${reason} Ask the owner (docs/agent.md §7); do not look for another way to merge.`,
});

/**
 * The decision for one command. `filesOf` returns a pull request's changed
 * paths (old and new paths of a rename both included), or null when GitHub
 * could not be asked; `codeowners` is the file's text, or null when unreadable.
 */
export function decide(
  command: string,
  filesOf: (pull: number) => readonly string[] | null,
  codeowners: string | null,
): Verdict {
  if (!isMergeAttempt(command)) return { allow: true, reason: 'not a merge' };
  const pulls = pullNumbersIn(command);
  if (pulls.length === 0) return refuse('this looks like a merge, but it names no pull request the guard can check.');
  if (codeowners === null) return refuse('.github/CODEOWNERS could not be read, so nothing is known to be safe.');
  const patterns = ownedPatterns(codeowners);
  if (patterns.length === 0) return refuse('.github/CODEOWNERS lists no protected paths, which is never right.');
  for (const pull of pulls) {
    const files = filesOf(pull);
    if (files === null) return refuse(`the files of pull request #${pull} could not be read from GitHub.`);
    const protectedFiles = files.filter((file) => patterns.some((pattern) => owns(pattern, file)));
    if (protectedFiles.length > 0) {
      return refuse(`pull request #${pull} changes protected paths: ${protectedFiles.join(', ')}.`);
    }
  }
  return { allow: true, reason: `pull request(s) ${pulls.map((n) => `#${n}`).join(', ')} touch no protected path` };
}

/** The jq filter that lists a pull request's paths: a rename under both names. */
export const FILES_JQ = '.[] | .filename, (.previous_filename // empty)';

/** A pull request's changed paths from GitHub, renames under both names, or null. */
function filesFromGitHub(pull: number): string[] | null {
  const result = spawnSync(
    'gh',
    [
      'api',
      '--paginate',
      `repos/${REPOSITORY}/pulls/${pull}/files?per_page=100`,
      '--jq',
      FILES_JQ,
    ],
    { encoding: 'utf8', timeout: 30_000 },
  );
  if (result.status !== 0 || typeof result.stdout !== 'string') return null;
  return result.stdout.split('\n').filter((line) => line !== '');
}

function readCodeowners(): string | null {
  try {
    // Beside this file, whatever directory the hook runs from.
    return readFileSync(new URL('../../.github/CODEOWNERS', import.meta.url), 'utf8');
  } catch {
    return null;
  }
}

/** The hook: the tool call arrives as JSON on stdin. */
export function run(
  input: string,
  filesOf: (pull: number) => readonly string[] | null = filesFromGitHub,
  codeowners: () => string | null = readCodeowners,
): number {
  let command: unknown;
  try {
    const call = JSON.parse(input) as { tool_name?: unknown; tool_input?: { command?: unknown } };
    if (call.tool_name !== 'Bash') return 0;
    command = call.tool_input?.command;
  } catch {
    process.stderr.write('Merge guard: the hook input was not JSON; refusing to be safe.\n');
    return 2;
  }
  if (typeof command !== 'string') return 0;
  const verdict = decide(command, filesOf, codeowners());
  if (verdict.allow) return 0;
  process.stderr.write(`${verdict.reason}\n`);
  return 2;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(readFileSync(0, 'utf8'));
}
