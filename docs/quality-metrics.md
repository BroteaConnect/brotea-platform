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

### What the type check needs (gate 1.5.1)

The gate brought a type check to every app (`astro check`, or `tsc --noEmit` on
the react stack), and with it the packages the check is made of
(`@astrojs/check`, `typescript`). It did not bring what the
check needs in order to read the app's own files, and on the server stack that
is Node's types: `templates/astro-ssr/src/lib/csrf.ts` imports `node:crypto`
and uses `Buffer`. A fresh `astro-ssr` app failed its gate with three errors and
no brick installed at all (found 2026-11-12). `astro build` passed and the
server ran, so nothing else said so — and the factory's CI composed the server
stack without ever building it.

`dev_dependencies` in `gate.json` was keyed by family, and the family `astro`
is both the static stack and the server one. It now follows the rule a brick's
directories and wiring already follow: a **family** applies to every stack in
it, and a **stack by name** adds its own on top.

```json
"dev_dependencies": {
  "astro":     { "@astrojs/check": "^0.9.0", "typescript": "^5.6.0" },
  "astro-ssr": { "@types/node": "^22.0.0" },
  "react":     { "typescript": "^5.6.0" }
}
```

Three decisions:

- **The gate carries it, not the template's `package.json`.** The types are
  needed by the type check and by nothing else, and the type check arrives with
  the gate. And `package.json` is a seed: `brotea template sync` re-copies owned
  files only, so a dependency added to a template reaches new apps and no
  others. Of the verbs the fleet is migrated with, `brotea quality sync` is the
  one that writes into the `package.json` of an app that already exists
  (`brotea add` does too, for the packages a brick declares and nothing else),
  and `fleet-sync` refreshes the app's `package-lock.json`, where it has one,
  when the sync reports `+devDeps`.
- **The server stack only.** With Node's types installed, `Buffer` and `process`
  type-check everywhere in the app, including in code that ships to a browser,
  and a timer is no longer a `number`. A static bundle has no use for any of
  that and one more way to be wrong.
- **The major is the Node the stack runs on**: `node:22` in the stack's
  Dockerfile and in the generated CI. They move together, and
  `scripts/metrics/gate-deps.test.mjs` refuses a tree where they do not.

A key of `dev_dependencies` that names neither a stack nor a family is refused
by the composer, not ignored: for as long as only the family was read, an
`astro-ssr` entry would have been a dependency declared and installed nowhere.
That holds for this block alone: `test_script` and a `materializes` entry's
`stacks` are still read by family, so a stack's name there is read by nobody.
A range the app already states is never overwritten.

CI builds the server stack now ("A composed server app passes its own gate"):
bare first, because a brick with an npm dependency can bring `@types/node` along
by accident and hide a gate that forgot it, then with the bricks, because they
are type-checked against Node's globals on this stack and on no other.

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
