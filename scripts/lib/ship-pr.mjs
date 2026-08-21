// ship-pr.mjs — push a branch, open its pull request, wait for CI, merge on
// green. Extracted from fleet-sync.mjs so a second fleet-wide pass does not
// have to re-learn what that one paid for.
//
// Everything here exists because of a specific wrong report:
//
// - `gh pr view <branch>` happily returns the branch's last MERGED pull
//   request. The second sweep of the same fleet found the first sweep's #14,
//   watched its long-finished checks, "merged" it again and reported ten
//   successes while nothing had been proposed at all. Only OPEN pull requests
//   are looked up.
// - GitHub registers a PR's checks a moment AFTER the push, so `gh pr checks
//   --watch` right away answers "no checks reported" and exits non-zero —
//   which reads exactly like a failure. The first pass called ten green PRs
//   red. So the checks are waited FOR before being waited ON.
// - `gh pr checks` exits non-zero while anything is pending or failing, so its
//   OUTPUT is what gets read, never the exit code of a chained `&&`. That is
//   how a red PR got merged on 2026-08-13.

/** How the checks read right now: 'green', 'red', or 'none' if none appeared. */
export function readChecks({ checksOf, sleep, tries = 30, waitMs = 10_000, watch }) {
  const registered = (s) => /\b(pass|fail|pending)\b/.test(s);
  let checks = '';
  for (let i = 0; i < tries && !registered(checks); i += 1) {
    checks = checksOf();
    if (!registered(checks)) sleep(waitMs);
  }
  if (!registered(checks)) return { state: 'none', checks };
  // Only now is it safe to block on them.
  const final = watch ? (watch() || checks) : checks;
  if (!final || /\bfail\b/.test(final)) return { state: 'red', checks: final };
  return { state: 'green', checks: final };
}

/** The GitHub repo a clone pushes to, as owner/name. */
export function ghRepo(git, repo) {
  let url = '';
  try { url = git(repo, 'remote', 'get-url', 'origin'); } catch { return null; }
  const m = String(url).match(/[:/]([^/:]+\/[^/]+?)(\.git)?$/);
  return m ? m[1] : null;
}

/**
 * Commit what is staged on `branch`, push it, open (or reuse) its PR and, unless
 * `noMerge`, merge it on green.
 *
 * @returns {{state: string, num?: string, detail: string}} state is one of
 *   push-failed | pr-open | no-ci | red | merged
 */
export function shipPr({
  repo, repoName, branch, title, body, message, noMerge, run, git, sleep, quiet,
}) {
  quiet(() => git(repo, 'branch', '-D', branch));
  git(repo, 'checkout', '-q', '-b', branch);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);

  try {
    // `--prune` on the fetch and `--force-with-lease` here: the previous pass's
    // branch was deleted on merge, and a stale remote-tracking ref makes the
    // next push refuse with "stale info".
    git(repo, 'push', '-q', '-u', 'origin', branch, '--force-with-lease');
  } catch (e) {
    // One repo that cannot be pushed is one repo behind, not a fleet migration
    // abandoned half-way.
    git(repo, 'checkout', '-q', 'main');
    return { state: 'push-failed', detail: String(e.stderr ?? e.message).split('\n').filter(Boolean).pop() ?? '' };
  }

  const existing = quiet(() => run('gh', ['pr', 'list', '--repo', repoName, '--head', branch,
    '--state', 'open', '--json', 'number', '-q', '.[0].number']));
  const pr = existing || run('gh', ['pr', 'create', '--repo', repoName, '--base', 'main',
    '--head', branch, '--title', title, '--body', body]).split('\n').pop();
  const num = String(pr).match(/(\d+)\s*$/)?.[1] ?? String(pr);

  git(repo, 'checkout', '-q', 'main');
  if (noMerge) return { state: 'pr-open', num, detail: `#${num}` };

  const { state, checks } = readChecks({
    checksOf: () => { try { return run('gh', ['pr', 'checks', num, '--repo', repoName]); } catch (e) { return String(e.stdout ?? ''); } },
    watch: () => { try { return run('gh', ['pr', 'checks', num, '--repo', repoName, '--watch', '--interval', '20']); } catch (e) { return String(e.stdout ?? ''); } },
    sleep,
  });
  if (state === 'none') return { state: 'no-ci', num, detail: `#${num} — no checks appeared, left open` };
  if (state === 'red') {
    return { state: 'red', num, detail: `#${num} — left open: ${checks.split('\n').filter(Boolean).pop() ?? 'no checks reported'}` };
  }

  run('gh', ['pr', 'merge', num, '--repo', repoName, '--squash', '--delete-branch']);
  git(repo, 'pull', '-q', '--ff-only');
  return { state: 'merged', num, detail: `#${num}` };
}
