---
name: deploy
description: Deploys a project to an environment via the Coolify API, provisioning the Coolify application on first use. Autonomous — no human approval required — but CI on main must be green. Use when /deploy <slug> <env> arrives.
disable-model-invocation: true
---

# Deploy $ARGUMENTS

Arguments: `<slug> <env>` where env is staging or production.

## Precondition
1. Read the project from the DB; it must exist and not be 'archived'.
2. CI on main must be green before deploying: `gh run list --branch main`
   — the latest run must have concluded success. If CI is still running,
   wait for it (`gh run watch`). If it failed, report and stop, insert
   event deployment.blocked_ci_red and notify the topic. This CI gate is
   the only hard gate — there is no human approval step; the factory
   deploys autonomously.
   (Exception: a brand-new repo bootstrapped from a template may have no
   CI workflow yet. If `gh run list` returns no runs at all, treat that as
   "no CI configured" and proceed — there is nothing to be red.)

## Steps
1. Resolve-or-create the Coolify application for this project:
   - Look it up by name (= slug) via the Coolify API
     (`node scripts/coolify-api.mjs GET /applications`). If found, use its
     uuid.
   - If not found, create it from the public GitHub repo (Coolify's
     public-repo application endpoint), naming it after the slug and
     pointing at main. The Coolify project/server identifiers come from
     the environment (never printed), same as the API token. Log event
     coolify.app_provisioned with the app uuid.
2. Provision the platform services the project declares (C1 contract):
   `node scripts/provision-services.mjs <slug> <domain> <app-uuid>`
   — it reads the repo's `brotea.json` lockfile, provisions each service
   its features declare (Umami website, GlitchTip project, PocketBase
   instance and its sign-in bridge), creates the Coolify build-time envs,
   applies the data model and the bricks' PocketBase hooks, and always
   ensures an Uptime Kuma monitor for the app URL.
   If the repo has no `brotea.json` (pre-factory project), skip this step
   and log event deployment.no_lockfile.
   For GlitchTip projects, also wire the alert webhook to the project's
   Telegram topic (see docs/platform.md § error alerts).

   **Run it once per deploy, never while another session might be running
   it for the same project, and never twice in a row.** What a run leaves
   behind is idempotent; the run itself is not harmless to repeat: when a
   brick on the project's PocketBase ships hooks (`auth`, `admin-users`)
   every run restarts that PocketBase, changed or not. The script holds no
   lock and reads no event, so this step is all that keeps two runs apart:
   two overlapping ones crash-looped `pb-inmobiliaria` for three hours on
   2026-09-06 (event `estate.incident`; docs/platform.md, C1 deploy-side).
   The same project means every app on one PocketBase: a lockfile with
   `service_slugs.pocketbase` shares the instance of the app it names.

   A project's own plan can hold this step back altogether, and then the
   plan wins. One does today: deploys of project 14 (`inmobiliaria` and
   `inmobiliaria-crm`, one PocketBase) skip it until `scripts/pb-hooks.mjs`
   restarts PocketBase through the Coolify API (today it calls
   `docker restart`), and a change to its data model is applied with
   `scripts/pb-schema.mjs` alone (docs/estate-buildout.md, the notes that
   close E0 and E1).

   For every other project, ask `events` two questions before the run:
   a. Is another session at it? Look for `job.started` rows of the last 30
      minutes with no `job.completed`, `job.failed` or `job.deferred` row
      after them for the same `job_id`: headless jobs that have not
      finished (the orchestrator kills a job at 30 minutes, so an older one
      is over). The orchestrator runs one job at a time. If it started you,
      the row you find is your own (its `kind` is your order, `ship` or
      `new-project`, and its `job_id` names your feature or slug unless the
      job was queued again after a limit) and no other headless job is
      alive. If nobody started you (a build-out, a session a person
      opened), every row is a session that may be running it, unless its
      `job_id` names a feature or slug of another project. Do not run
      beside it: wait for its closing row, then ask b, because it may just
      have run it.
   b. Did it just run? Look for `deploy.stamped` rows of the last 30
      minutes whose `slug` is this app or an app on the same PocketBase. If
      there is one, the project went through this step minutes ago, and
      this deploy runs it only when it brings something new to provision:
      `brotea.json` or `pb/schema.json` changed between the `commit` of
      this app's newest `deploy.stamped` row and `origin/main` (an app
      never deployed has everything new). A redeploy with nothing new, like
      the docs PR that merges minutes after the code PR, skips the step.
   Then run it, once. Never a second time in the same deploy: not to be
   sure, not when step 4 retries the deploy, and not after it failed. If it
   fails, stop: insert event deployment.failed naming this step and notify
   the topic. When the step is skipped for any reason above, log event
   deployment.provision_skipped with the reason and go to step 3.
3. Deploy with `node scripts/stamp-and-deploy.mjs <slug> <app-uuid>` — never
   by calling /deploy directly. It stamps the commit it is about to deploy as
   the build-time env PUBLIC_BUILD_COMMIT, so the app publishes
   `/version.json` with the commit its bundle came from, and it records a
   deploy.stamped event. That stamp is the ONLY signal that distinguishes
   "deployed" from "deployed and actually serving": a failed build leaves the
   previous container up, with green CI and a deployment row saying it went
   fine (maría-limpieza, 2026-08-01). It polls the deployment itself.
4. On failure retry at most 3 times for the same error, then stop and notify.
   A retry starts again at step 3, never at step 2.
5. Verify `<url>/version.json` reports the commit you deployed (that is the
   proof the new bundle is live, not the old container), that the URL responds
   and — when the lockfile declares build-time envs — that the served HTML actually
   carries the injected values (a missing Dockerfile ARG fails silently).

## Output
- Insert into deployments (project, env, status, url).
- Update projects.status to 'production' when a first production deploy
  succeeds.
- Insert event deployment.completed (or deployment.failed) with env, url,
  commit SHA and the Coolify app uuid in payload.
- Notify the project's topic (telegram skill), in Spanish, with the URL.

## Never
- Never deploy with red CI (a fresh repo with no CI runs is not "red").
- Never run `provision-services` while another session might be running it
  for the same project, and never twice in a row (step 2).
- Never print the Coolify token or any credential.
