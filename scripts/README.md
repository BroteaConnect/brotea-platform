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
