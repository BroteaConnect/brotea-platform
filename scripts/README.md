# scripts

Utilities shared by the platform: notify-telegram.sh <topic_id> "<msg>",
guard-bash.sh (PreToolUse hook that blocks dangerous commands, see below), etc.
Every script must be executable, self-documenting (--help or header comment)
and idempotent where possible. Do NOT hardcode tokens or URLs with secrets.

## The Bash guard

Every Bash tool call of an agent passes through `scripts/guard-bash.sh`, the
PreToolUse hook named in `.claude/settings.json`. Three files, one job each:

- `scripts/lib/guard.mjs` — the rules, as a pure module. It reads the command
  the way bash does (statement by statement, through quotes, heredocs,
  substitutions and `bash -c` strings) and judges each statement in the
  directory it would run in.
- `scripts/guard.mjs` — reads the hook payload, asks the rules, exits 0 or 2,
  and leaves a trace.
- `scripts/guard-bash.sh` — the entry point. It only exists so that a guard
  that cannot run blocks: no `node`, a missing file, a syntax error or a crash
  all end as exit 2 named `guard.unavailable`. The harness blocks on exit 2 and
  nothing else, so without it a broken guard would let everything through.

The hook entry in `.claude/settings.json` decides which copy of that script
runs, and it is held to the same rule. On the host it is the main checkout's,
`/home/ubuntu/brotea/scripts/guard-bash.sh`, whatever worktree the session sits
in, so a branch that edits the guard is still judged by main's. Anywhere else
(a cloud session, a second machine) it is the one of the session's own
checkout, `$CLAUDE_PROJECT_DIR/scripts/guard-bash.sh`. With no script, an empty
one, or one that ends in any code but 0 or 2, the entry itself exits 2 named
`guard.unavailable`, whatever options its shell was started with. The entry
used to be the host's path alone: in a cloud session the file was not there,
the harness reported a hook that could not start, which does not block, and
every command ran unguarded. `scripts/metrics/guard-hook.test.mjs` reads the
entry out of the settings and runs it the way the harness does. It also holds
the entry to the fields it knows, because `async`, `once`, `if` or a short
`timeout` on it would make the guard optional without touching the command.

Three limits, known and not closed. The entry is read from the settings of the
checkout a session starts in, so main's copy protects the rules, not the line
that calls them. A guard file cut short part of the way (not empty: cut) runs
as far as it goes and can end in 0. And a hook that is killed or times out is
a failure the harness lets through unless the entry says `"onFailure":
"block"`, which Claude Code reads from 2.1.295 on: add it once the host is
known to run that version.

| Rule | Blocks |
|---|---|
| `push_main` | a push to main or master, however it is spelled; a bare push from a checkout that is on main; `--all` and `--mirror` |
| `merge_main` | `git merge` in a checkout that is on main |
| `sql_destructive` | `DROP TABLE`, `DROP DATABASE`, `TRUNCATE` in a command that talks to the database |
| `sql_delete` | a `DELETE` with no `WHERE`, statement by statement |
| `sql_file` | `psql -f`, `< file`, `\i` when the guard cannot read the file; a readable file is judged by its statements |
| `secrets_read` | reading or copying `.env*` or `secrets/` |
| `env_dump` | `printenv`, a bare `env`, `export -p`, `set`, `/proc/<pid>/environ` |
| `env_print` | `echo` or `printf` of a variable that is a credential by its name |
| `inline_env` | `node -e`, `python -c` and the like reading the whole environment or a credential |
| `guard.unavailable` | a command it cannot read, a payload it cannot parse, its own failure |

The branch that counts is the one of the directory the command runs in: after
a `cd`, with `git -C`, inside a subshell. A directory only bash can name
(`cd "$DIR"`) is not assumed to be safe, so name the path or the branch.

A block is an `events` row, `guard.blocked {rule, command_sha}` or
`guard.unavailable {reason, command_sha}`, with actor `guard`. The command text
never enters it. With no database the same line goes to
`tmp/guard-events.ndjson`.

`node --test scripts/metrics/guard.test.mjs` is the gate: a new rule arrives
with the command that needs it and with the ordinary commands it must not
touch. The guard is not a sandbox: a step that writes a script and runs it
reads whatever its environment holds, which is closed by not handing it the
credentials (docs/chassis-v2/03, F-03), not here.

## Credentials and vendored skills in the tree

Two checks that CI runs and that had never been seen to fail.

`bash scripts/scan-secrets.sh` looks for the shape of a credential in every
file and prints the shape's name and the files, never the match. The shapes
are `.github/secret-patterns.txt`, one extended regular expression per line
under a `#: name` line: the keys of Anthropic, Supabase (the service key, told
apart from the public anon key by the role in its payload), Twilio, Coolify,
Uptime Kuma, Slack, Groq, GitHub, Brevo, Telegram, a database URL with its
password, and, for the services whose keys have no shape of their own, a name
that says what it is set to a literal (`KUMA_PASS=…`, `"GLITCHTIP_TOKEN": "…"`).
A reference (`$NAME`), a placeholder (`<token>`) and code (`process.env.NAME`)
do not match. `scripts/metrics/secret-scan.test.mjs` provokes every line of
that file with a fake built at run time; a pattern with no provocation fails
the test, so a shape is added in both places or not at all.

`node scripts/skills-lock.mjs --check` recomputes the hash of every skill
vendored under `.agents/skills/` and compares it with `skills-lock.json`. A
skill is a prompt the agents load and obey, written by somebody else, and the
lock was a record nobody read. It also refuses a vendored skill the lock does
not name and a link in `.claude/skills/` that points anywhere else. A vendored
skill changes by reinstalling it with the `skills` CLI, which rewrites the
lock, never by hand. `scripts/metrics/skills-lock.test.mjs` runs it on the
committed tree.

## Instructions that contradict a decision

`node scripts/docs-check.mjs` reads the instructions people and agents act on
(the READMEs, CLAUDE.md, the factory's own skills and agents, `docs/`, and two
files that open with a paragraph read as one, `schema.sql` and
`orchestrator/src/index.js`) and refuses a sentence that a recorded decision
retired, naming the file, the line and the decision: a change that skips the
pull request (D-0011), a repository outside the BroteaConnect organisation
(D-0014), a second name for the event of a blocked command (D-0002), a step of
the factory that waits for a person to approve it, as the retired `/approve`
command did (D-0001). It does not read `docs/chassis-v2/` and
`docs/decisions/`, which quote those sentences to explain why they went, nor
the queue and the bootstrap notes, which are history. A refusal is a row in
its `REFUSED` table with the decision behind it. It is the gate of D-0011 and
the first check of the docs gate of chassis v2; `docs-check.test.mjs` runs it
on the committed tree.

## Decisions

`node scripts/decision.mjs render` writes `docs/decisions/` (one ADR per row
plus the index) from the record files in that directory — the backfill of
2026-10 and one `record-<date>.json` per later sitting — deterministically;
`render --check` exits 1 naming any file that no longer matches its row. A new
sitting is a new record file: the files of the earlier ones do not change. It is
the first half of the CLI designed in docs/chassis-v2/02 UC-26; the rest
(`propose`, `accept`, `implement`, `ingest`, `backfill`) lands with the
`decisions` table.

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
node scripts/fleet-sync.mjs --theme       also re-generate the theme
node scripts/fleet-sync.mjs --no-merge    leave the PRs open for review
```

`--theme` re-generates `src/styles/theme.css` from the theme the app **already
has**, at the catalog's current version. A version migration, never a rebrand:
an app on `brotea-news` gets `brotea-news` back. It was the last catalog with a
metric (`theme_behind`) and nothing to act on it — nine apps sat on
`brotea@2.0.0` against a catalog at 2.1.0, and moving them one at a time by hand
is exactly how the quality gate once ended up on five versions at once.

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

### The promise a version makes

```
node scripts/version-gate.mjs                        against origin/main
node scripts/version-gate.mjs --base <a> --head <b>  any past range, no checkout
```

A version is a promise that two copies carrying the same number are the same
bytes, and `brick-sync` is built entirely on it: it decides whether overwriting
an app's file is safe by comparing against what the brick shipped **at the
version the lockfile records**.

That promise was broken by accident. #47 changed an installed file in **six**
bricks and bumped none of them, so every app that had already installed those
versions kept different bytes under the same number. What makes it worth a gate
rather than a note is the delay: while a brick sits at the head version there is
nothing to migrate and nothing ever compares, so the damage is invisible. It
surfaces the day the brick is bumped for an unrelated reason — both of
`f4-canary`'s blocks appeared minutes apart, from a bump that touched neither
file.

The gate runs on every pull request and needs `fetch-depth: 0`; with a shallow
clone it exits 2 rather than passing, because a gate that reports green when it
could not look is worse than no gate at all. Files projects never install —
`README.md`, `wire.md`, `tests/` — do not owe a bump: forcing one for a README
is how people learn to bump meaninglessly, and then the number means nothing.

### The server half

Neither of those sees the code that decides who gets in. A brick's client half
is materialized in the app's repo, where CI reads it and `features_behind`
counts it; its `pb/hooks/*.js` are copied into a running container, where
nothing reads them at all.

```
node scripts/pb-hooks.mjs <slug>                install what the instance should run
node scripts/pb-hooks.mjs <slug> --check        is the running code the catalog's?
node scripts/pb-hooks.mjs --all --check [--json]  the whole fleet, read-only
```

`<slug>` may name a **project** or an **instance**. They are the same string
until an app uses `service_slugs` to sit on another app's PocketBase, and
conflating them broke this tool in both directions at once: provisioning
installed nothing, because it addressed a `pb-inmobiliaria-crm` that has never
existed, and checking answered `no brick ships hooks` with exit 0, because it
read the storefront's lockfile. That green all-clear covered a live drift for
twelve days.

An instance is therefore measured against the **union of every lockfile that
targets it**, which is also what lets "nothing accounts for this file" fail the
check instead of being softened to a log line. An instance with credentials and
no lockfile is reported as a hole on every run and does not fail: a hole you can
see beats a green tick you cannot trust.

`--all` refuses to install — that would restart every PocketBase in the fleet,
which is a deploy, not a flag. `jobs/hook-audit.mjs` runs the sweep nightly at
05:45 and alerts with the command that fixes it.
