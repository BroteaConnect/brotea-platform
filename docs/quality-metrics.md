# Code metrics (since 2026-08-01)

How the factory measures itself. The question it answers is not "is this code
good?" but **"will the next thing the agent generates come out right?"**, and
that one is answered with a trend, not a snapshot.

## The underlying decision: buy the commodity, build the specific

There is no equivalent of [DCM](https://dcm.dev/) for JS/TS: DCM packages
rules, metrics, dead code and architecture for a single language. In JS/TS
each pillar has its own tool, all of them with JSON output, and that suits us
better because what consumes the data is an agent, not a person watching a
panel.

| Pillar | Tool | Note |
|---|---|---|
| unused code and files | **knip** | Astro plugin; understands that pages are entry points |
| duplication | **jscpd** | tokenizes `.astro` by blocks |
| architecture and dependencies | **dependency-cruiser** | cycles, orphans, undeclared deps, prod→dev |
| type coverage | **type-coverage** | only where there is a `tsconfig.json` |
| contract conformance | **ours** (`normalize.mjs`) | no off-the-shelf tool knows the theme contract or the i18n one |

**SonarQube** was discarded: it recommends 8 GB of RAM (more than the whole
platform put together) to analyze twelve thousand lines, and it does not parse
`.astro`, which is 45% of the fleet's code.

The tools live in the platform repo and audit the projects **from the
outside**: twelve `node_modules` with a linter inside means twelve PRs to bump
one version and twelve places to drift.

## How it is built

```
quality/          shared configuration: knip.json, depcruise.cjs, jscpd*.json, budgets.json
scripts/metrics/
  normalize.mjs   PURE: tool output → metrics. Tested with REAL samples.
  budgets.mjs     PURE: metrics + budgets → findings. Tested.
  fixtures/       real output captured from the fleet (not made up)
scripts/measure-fleet.mjs   plumbing: spawns processes, persists, evaluates
jobs/metricas-flota.mjs     platform job, Mondays 08:30 → digest to Herramientas
```

The separation is the point: **what can be wrong is the interpretation of the
output**, not the `spawn`. So the interpretation is pure and comes with tests
(19 cases, with fixtures captured from the real tools), and the plumbing stays
thin and with no logic to test.

## Rules that make this get used

**A hole is not a zero.** What cannot be measured is stored as `NULL` with its
reason (`no tsconfig.json`, `no node_modules: types do not resolve`). A
false 0 passes budgets and lies in the trends.

**A metric without a budget is decoration.** Each one has its ceiling in
`quality/budgets.json`, and `--fail-on high` allows blocking the way.

**The bar only tightens.** `--baseline` calibrates the budgets against the
current state —if everything comes out red on day one, on day two somebody
turns the gate off— and on regeneration, a metric that has got worse does
**not** loosen its limit.

**Contract metrics are not calibrated.** A lockfile with no theme, an import
cycle or an undeclared import are violations, not gradual quality: their
budget is always 0 (`absolute: true`). Calibrating them would be blessing the
violation.

**`origin/main` is what gets measured, not the working tree.** Each repo is
measured in an ephemeral worktree of `origin/main`. Auditing the disk is
auditing the desk of whoever was programming: the first run of this reported
three false findings because the local checkout was three merges behind.

## Usage

```
node scripts/measure-fleet.mjs                  # measure, store and evaluate
node scripts/measure-fleet.mjs --repo landing   # one repo
node scripts/measure-fleet.mjs --dry-run --json # without writing, full output
node scripts/measure-fleet.mjs --baseline       # (re)calibrates the budgets
node scripts/measure-fleet.mjs --fail-on high   # exits != 0 if there is anything serious
```

The data goes to `code_metrics` (one row per repo/commit/metric, idempotent by
that key), so drift is a time series and not an anecdote.

## What it measures today, and the indicator that matters most

The metric with the most predictive value is not complexity: it is
**`cross_repo_clones`**, the clones whose two sides are in different
repositories. The first measurement gave **48**, nearly all of them the contact
form copied across eight landings. That is not a feeling of debt, it is the
bill for the next change: touching that form is eight PRs. The fix is a
`contact-form` brick, and now there is a number that will say whether it worked.

## Interface polish (2026-09-03)

Four more metrics, from the design-engineering skills the factory vendors
(docs/design-engineering.md), chosen because a regex can hold them and because
every one of them ships with a green build: `transition_all`,
`motion_hardcoded` (a curve or a duration written outside `src/styles/`, which
the theme cannot change, exactly like a hex), `motion_unreduced` (the app
animates and nothing in it mentions `prefers-reduced-motion` — the one
absolute of the four, an accessibility breach) and `copy_dashes` (em and en
dashes in locale values, the single most common tell that a page was
generated). First measurement over thirteen apps: no `transition: all`
anywhere, 14 hardcoded curves in each of the estate agency's two apps, one app
with motion and no reduced-motion path, and 18 dashes in one app's copy. The
caps in `quality/budgets.json` start there and only tighten.

## The build stamp: "is the site serving what is merged?"

It was the hole that no metric covered. Coolify stores `git_commit_sha: "HEAD"`
—not a SHA— and **does not pass the commit as a build-arg** (only `COOLIFY_URL`,
`COOLIFY_FQDN`, `COOLIFY_BRANCH`, `COOLIFY_RESOURCE_UUID`, verified in the build
logs). So the stamp is put on by the factory, which does know which commit it
deploys:

- `scripts/stamp-and-deploy.mjs <slug> <app-uuid>` is **the only deployment
  path**: it sets `PUBLIC_BUILD_COMMIT` as a build variable, launches the
  deployment and leaves the `deploy.stamped` event.
- The app generates `public/version.json` on every build
  (`quality/build-stamp.mjs`, a generated file) and publishes it at
  `/version.json`.
- The `deployed_behind` metric compares that stamp against `origin/main`.

Why the app has to serve it and the DB is not enough: **a deployment that fails
leaves the previous container serving**, with green CI and the deployment row
saying it went fine. It happened on 2026-08-01 with maría-limpieza (`/` answered
200 with the old version, `/en/` gave 404) and it looked like an i18n failure.
The only signal that distinguishes "deployed" from "deployed and taking effect"
is a stamp answered by the site itself. If it is missing, the metric is a
**hole** ("no build stamp"), never a 0.

## The gate as a versioned capability

`quality/gate.json` declares what the gate materializes in each app and with
which version; `brotea quality sync` writes it inside the repo (because it has
to run in the project's CI, where the factory does not exist) and records
`quality: { version }` in the lockfile. That way the fleet is migrated with the
same machinery as the theme and the languages.

On top of what was already there, it adds two things that were missing:

- **`astro check` / `tsc --noEmit` in `npm test`** — no repo was checking types
  in CI. The `gate_missing_typecheck` metric said so in 16 measurements, and
  this very day `tsc` caught a local variable that was shadowing the translation
  function (only because I ran it by hand).
- **A job that builds the real Dockerfile** and checks that the image contains
  the site. Production does not build with `npm ci`: a committed `node_modules`
  symlink took down a deployment with green CI.

`brotea quality check` compares the generated files against the catalog **by
hash**: hand-editing a repo's CI gets detected instead of discovered.

### The tests the gate stopped running (gate 1.7.0)

The gate does not add to an app's `test` script, it **replaces** it: the line is
the gate's and no longer the app's, and `brotea quality check` compares it
against the catalog. So whatever the template's own script ran and the gate's
line does not is a test nobody runs again, and nothing says so.

That is what the server stack lost. `templates/astro-ssr` runs
`src/lib/*.test.mjs`: the six tests of the double-submit CSRF check in
`src/lib/csrf.ts`, which is the only protection a form post has on that stack,
because Astro's own origin check is turned off behind the node adapter (the
reason is in the template's `astro.config.mjs`). `test_script` was read by the
stack's **family**, so a server app was given the static stack's line, which
names `src/locales` and `scripts` and nothing else. From its first sync on, the
app carried the tests, passed them when somebody ran them by hand, and ran them
nowhere: not in its own CI, and not in the factory's, whose canaries run the
same gated line.

What that is worth, measured on gate 1.6.0 rather than argued: with the
comparison in `csrfMatches` changed to compare the cookie with itself, so that
a forged token only has to be the right length, `npm test` was green. Seven
tests, no type error, a complete build.

`test_script` is now read like `dev_dependencies`, for the family **and then for
the stack by name**:

```json
"test_script": {
  "astro":     "… && node --test src/locales/*.test.mjs scripts/*.test.mjs && astro check && astro build",
  "astro-ssr": "… && node --test src/locales/*.test.mjs src/lib/*.test.mjs scripts/*.test.mjs && astro check && astro build",
  "react":     "… && node --test src/locales/*.test.mjs scripts/*.test.mjs && tsc --noEmit && vite build"
}
```

Four decisions:

- **A line of its own for the stack, not a wider line for the family.** The
  server template is the only one that ever ran `src/lib`, so for a server app
  this gives back what its first sync took away. For any other app it would be
  new: tests its template never ran, written for whatever runner the app chose.
  The estate agency's CRM, a react app, keeps tests in `src/lib` that the
  factory runs through the app's own register script
  (`scripts/estate-gates/e1.mjs`, G6); nothing says a bare `node --test` can
  load them. Whether the gate should run an app's own tests is a decision of
  its own, and it is not taken here.
- **The stack's line stands instead of the family's.** Packages add up, so a
  stack's dev dependencies are merged on top of its family's. A script is one
  command line: the stack's entry replaces the family's and has to repeat it.
  The risk is the day a check is added to one line and not to the other, so a
  test refuses a stack's line that differs from its family's in anything but
  the files it hands the runner, or that hands it fewer.
- **One function for the two places that need the answer.** `quality sync`
  writes the line and `quality check` compares against it (`gateTestScript` in
  `cli/brotea.mjs`). If they disagreed, every server app would read as drifted
  the moment it was synced.
- **A plain pattern, because one that matches nothing is harmless on the Node
  the fleet runs.** `csrf.test.mjs` is a seed: an app may have deleted it, and
  its gate must not fail over a file it is not required to have. What
  `node --test` does with `src/lib/*.test.mjs` when no file matches:

  | Node | result |
  |---|---|
  | 20.20.2 | `Could not find '…/src/lib/*.test.mjs'`, exit 1 |
  | 22.0.0 and 22.23.5 | skipped, exit 0 |
  | 24.22.3 | skipped, exit 0 |

  The generated CI, which is where an app's `npm test` runs, pins 22, and a
  test holds the platform's CI to the same number. The same leniency is why the
  proof below is not "the line names the directory": a pattern can match
  nothing in silence, which is how this stayed unseen.

  The same runner has a second silence, for whoever writes the next pattern.
  It globs every argument it is handed, including the paths the shell has
  already expanded, so a real path with a `[` in it is read as a character
  class and skipped: a test under `src/pages/[...lang]/`, which every astro
  app has, is never run through a pattern the shell expands (measured on Node
  22.23.5: no tests, exit 0).

Two things hold it:

- `scripts/metrics/quality-sync.test.mjs`, with nothing installed: which line
  each stack is given; that no test file of a freshly composed app is left out
  of its own `npm test`, on any stack; that `sync` and `check` agree; that an
  app still carrying the previous line reads as drifted and is repaired by the
  next sync; that a server app with no test in `src/lib` still passes the
  runner; and that the platform's CI runs on the Node the generated CI pins.
- Platform CI, "A composed server app passes its own gate", with everything
  installed: once the app has passed, the step breaks the check, the comparison
  made to compare the cookie with itself, and runs `npm test` again. It has to
  fail, and a test has to be what fails it: a type error or a broken build is a
  non-zero exit too, and says nothing about the tests having run. Against gate
  1.6.0 that step is red.

What it does to the fleet. `brotea quality sync` carries it and nothing else
can, because `package.json` is a seed. An app whose lockfile says `astro-ssr`
gets the line in its next catalog-sync pull request from
`scripts/fleet-sync.mjs`, and that pull request is the first run of every
`src/lib/*.test.mjs` the app has since its first sync: the CSRF tests, and
anything else the app keeps there. If one fails the pull request is red,
`fleet-sync` leaves it open and reports it, and the app stays on its previous
gate until the test or the code is fixed. Apps on `astro` and `react` get the
new gate number and nothing else.

What it does not reach. The line is chosen from the lockfile's `stack` and from
nothing else, and a lockfile can be wrong: `rafael-news`, the app this stack
was distilled from, ran a node server for weeks with `astro` in its lockfile
(`scripts/lib/routing.mjs`). An app in that state keeps the family's line, and
its tests in `src/lib` stay unrun until its lockfile says what it runs. Nor
does the gate require the tests to exist: an app that deletes
`src/lib/csrf.test.mjs` is as green as one that passes it. Both are the same
missing measurement, a count of the test files in a repository that its
`npm test` never runs, and `measure-fleet` does not have it.

### What one stack needs on top of its family (gate 1.6.0)

The gate puts `astro check` in an app's `npm test` and installs what the check
runs on, `@astrojs/check` and `typescript`, read from `dev_dependencies` by the
stack's **family**. That was one fact short. `templates/astro-ssr` ships
`src/lib/csrf.ts`, which imports `node:crypto` and uses `Buffer`, and nothing
declared `@types/node`: a freshly composed server app failed its own gate,
three errors in a file it had never edited, with no brick installed. The build
and the server were fine; only the check failed.

Two reasons nobody saw it. Platform CI composed a server app and checked which
files landed, but never installed or built one. And TypeScript reads every
`@types/*` it finds in `node_modules`, so an app whose dependency tree happens
to bring Node's types in passes by accident (`@types/ws` alone is enough,
measured) and fails again the day that dependency leaves.

`dev_dependencies` is now read for the family **and then for the stack by
name**, the order a brick's directories and its wiring already follow. A key
that is a family reaches every stack in it; a key that is one stack's name
reaches that stack alone:

```json
"dev_dependencies": {
  "astro":     { "@astrojs/check": "^0.9.0", "typescript": "^5.6.0" },
  "astro-ssr": { "@types/node": "^22.0.0" },
  "react":     { "typescript": "^5.6.0" }
}
```

Three decisions:

- **The gate carries it, not the template's `package.json`.** That file is a
  seed: `brotea template sync` re-copies owned files only, so a line added
  there reaches apps born afterwards and no other. `quality sync` is the one
  verb that edits the `package.json` of an app already out there, `fleet-sync`
  already refreshes `package-lock.json` when it adds a dev dependency, and the
  gate is what brings the check in the first place. An app that already
  declares the package, in either section, keeps its own range.
- **`^22`, not the newest published.** The types follow the Node the stack
  runs on (its Dockerfile, the generated CI). Types ahead of the runtime let a
  call compile that the container does not have, so a test holds the two
  numbers together (`scripts/metrics/quality-sync.test.mjs`).
- **Only `dev_dependencies` learned this in 1.6.0.** `test_script` followed in
  1.7.0 (above); `materializes[].stacks` is still read by family alone.

Platform CI now builds the server stack ("A composed server app passes its own
gate"): no bricks, `quality sync`, `npm install`, `npm test`, and an assertion
that the package is declared rather than inherited.

### The declared data model (gate 1.5.0)

The gate had no security check at all until 2026-08-26, and the reason is worth
more than the fix. The obvious one — "does this app's PocketBase serve open
rules?" — cannot run in a project's CI: it has no credentials and no instance.
That question belongs to the nightly `rule-audit`, which compares what an
instance SERVES against what its app DECLARES.

What a repository owns is the other half: the declaration. So the gate checks
that, in `scripts/schema-gate.{mjs,test.mjs}`, with no dependencies and no
network. Four rules, one incident each:

1. **An app with `db@>=1.3.0` must declare its `users` collection.** Undeclared
   means PocketBase's defaults stand and nothing re-applies anything — the state
   three instances were in for weeks. Keying on the version that introduced the
   declaration is what lets this be synced before `brick-sync` has run without
   turning a single repo red.
2. **`users.create` must be `null`.** Anything else lets accounts be created
   without a superuser; `""` is how every instance in the fleet shipped.
3. **`users.update` and `users.delete` must be `null`.** PocketBase rules are
   per RECORD, not per FIELD, so its default `id = @request.auth.id` grants the
   role column of your own row. A member promoted himself to admin with one
   request on a canary.
4. **No raw `""` in a `rules` block.** If open access is a decision it has a
   name — `"access": { "create": "public" }` — and the nightly audit reads a
   named decision as a decision instead of reporting drift.

The check is folded into `npm test` rather than given its own CI job: it needs
no services, costs milliseconds, and a separate job would only make it possible
to have a green build with a red model.

### The service contract (gate 1.2.0)

That job checked `test -f /usr/share/nginx/html/index.html`. Two problems: that
a file exists **inside** the image does not prove the image **serves**, and that
path presumes a specific runtime —nginx serving statics— so any app with its own
server (SSR, API) failed a *generated* gate that the repo is forbidden to edit.

Now the gate **starts the image and talks to it**: `docker run` + `curl` until a
200, with the container logs always dumped (a container that dies at startup
with no logs leaves the failure with no diagnosis). The runtime is a **datum**
of the project, not a branch of the workflow, so the generated file is still a
single one and identical across the whole fleet:

```json
// brotea.json — absent = the usual static one (80 and root)
"runtime": { "port": 4321, "health": "/healthz" }
```

Since gate 1.4.0 nobody writes that by hand: it comes from the stack
(`templates/<stack>/stack.json`), the composer puts it in the lockfile at birth,
and `brotea quality sync` backfills it for an app that predates the contract. A
project that already states a runtime is left alone — it may answer somewhere
its stack knows nothing about.

Two rules that cost dearly if ignored:

- **The health path cannot depend on external services** (database, providers).
  It has to answer 200 with the image alone, or the gate ends up measuring the
  runner's network instead of the image.
- **Ephemeral port** (`-p 127.0.0.1::$port` + `docker port`), never a fixed one:
  an occupied 8080 on the runner would make the gate fail over a collision that
  has nothing to do with the app. It happened while testing it on the factory
  machine.

### One image per feature, not three (gate 1.4.0)

The `docker` job runs **on pull requests only**. Every merged feature was
building the same image three times: once on the PR, once on the push to main
with the identical tree, and once by Coolify at deploy time. Nothing reaches
main except a squash of a PR whose exact tree was built minutes earlier.

The case that build caught is the rare one where main moved in between — and
being wrong there costs a **failed deploy**, not a broken site: Coolify keeps
the running container when a build fails, and `stamp-and-deploy` reports it.

## Traps found while building it (for whoever touches it)

- **knip** resolves the paths in its config **relative to the config file**, so
  the shared one is copied inside the repo while measuring. And it **exits with
  code != 0 when it finds findings**, like a linter: you have to read its stdout
  anyway.
- **knip** validates its schema and **rejects a `"//"` comment key**.
- **jscpd** only works reliably with a configuration file, and for the fleet
  sweep it needs `gitignore: false` (the factory's `.gitignore` ignores
  `projects/`, so with `true` it does not find a single file).
- Without `node_modules`, knip cannot judge dependencies and type-coverage does
  not resolve types: those are declared holes, not zeros.
- **`coolify-api.mjs` only sends a body if the argument starts with `@`**
  (curl style): an inline JSON is taken as a field filter and the request goes
  out WITHOUT a body → `HTTP 422 {}`, an empty error that says nothing.
