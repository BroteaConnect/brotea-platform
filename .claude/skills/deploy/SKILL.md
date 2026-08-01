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
   its features declare (Umami website, GlitchTip project), creates the
   Coolify build-time envs, and always ensures an Uptime Kuma monitor for
   the app URL. Idempotent — run it on every deploy, not only the first.
   If the repo has no `brotea.json` (pre-factory project), skip this step
   and log event deployment.no_lockfile.
   For GlitchTip projects, also wire the alert webhook to the project's
   Telegram topic (see docs/platform.md § error alerts).
3. Deploy with `node scripts/stamp-and-deploy.mjs <slug> <app-uuid>` — never
   by calling /deploy directly. It stamps the commit it is about to deploy as
   the build-time env PUBLIC_BUILD_COMMIT, so the app publishes
   `/version.json` with the commit its bundle came from, and it records a
   deploy.stamped event. That stamp is the ONLY signal that distinguishes
   "deployed" from "deployed and actually serving": a failed build leaves the
   previous container up, with green CI and a deployment row saying it went
   fine (maría-limpieza, 2026-08-01). It polls the deployment itself.
4. On failure retry at most 3 times for the same error, then stop and notify.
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
- Never print the Coolify token or any credential.
