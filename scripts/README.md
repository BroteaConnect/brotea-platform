# scripts

Bash utilities shared by the platform: notify-telegram.sh <topic_id> "<msg>",
guard-bash.sh (PreToolUse hook that blocks dangerous commands), etc.
Every script must be executable, self-documenting (--help or header comment)
and idempotent where possible. Do NOT hardcode tokens or URLs with secrets.

## Fleet migrations

The quality gate and the i18n runtime are materialized **inside** each repo,
because they must run in a CI where the factory does not exist. That
independence is paid for at migration time: when a catalog moves, every project
is behind and each needs a branch, a PR, green CI and a merge.

`node scripts/fleet-sync.mjs` is that half of the deal.

```
node scripts/fleet-sync.mjs --dry-run     what would change, nothing written
node scripts/fleet-sync.mjs               one PR per project, merged on green CI
node scripts/fleet-sync.mjs --slug toby   just that one
node scripts/fleet-sync.mjs --i18n        also re-copy the i18n runtime
node scripts/fleet-sync.mjs --no-merge    leave the PRs open for review
```

It refuses to touch a repo with uncommitted work or on a branch, never pushes to
the trunk, never merges on red or missing CI, and refreshes `package-lock.json`
whenever the gate adds a devDependency — `npm ci` fails on a lockfile that
disagrees with `package.json`, and without that step one pass would turn the
whole fleet's CI red at once. A project whose CI comes back red keeps its PR
open and is named in the summary.

### The bricks

The bricks needed the same deal and did not have it, so nothing moved: the
first fleet-wide measurement of `features_behind` found an app on `auth@1.1.0`
with the catalog at 1.3.0, missing a whole round of security fixes.

```
node scripts/brick-sync.mjs --dry-run       what would change, nothing written
node scripts/brick-sync.mjs                 one PR per app, merged on green CI
node scripts/brick-sync.mjs --slug toby     just that one
node scripts/brick-sync.mjs --brick auth    just that brick, everywhere
node scripts/brick-sync.mjs --no-merge      leave the PRs open for review
```

It carries the same refusals, and one more that catalog sync does not need.
Upgrading re-copies the brick's files over the app's, and an app may have
changed one; overwriting it would be silent, with a green build and green
tests. So every owned file is first compared against what the brick shipped **at
the version the lockfile records**, recovered from the factory's git history and
with the identity markers substituted the way the composer substitutes them.

A brick whose files are all byte-identical is upgraded. A brick with a file that
differs is **blocked and its files are named** — that is not a case to review in
a pull request, because by then the difference is gone from the diff's "after"
side. A blocked brick does not block the others in the same app.

"Differs" is deliberately not called "edited": it can be a hand edit, and it can
be an app installed from an earlier tree of the same version, which is what
`f4-canary` turned out to be. Both end at the same decision, but only one of
them is a fact.

Both tools share `scripts/lib/ship-pr.mjs` — the push, the pull request, the CI
wait and the merge. Every wrong report this tooling has made came from reading
checks wrong, so that code lives in one place and has its own tests.
