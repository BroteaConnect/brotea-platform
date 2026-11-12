# Amendment A1 — the delivery plane moves to Cloudflare

Date: 2026-11-12. Input: 00–07, `docs/platform.md`, the deploy path as it is
in the tree (`.claude/skills/deploy/SKILL.md`, `scripts/stamp-and-deploy.mjs`,
`scripts/lib/routing.mjs`, `quality/gate-ci.yml`, `templates/*/Dockerfile`),
a local trial on Cloudflare's runtime (§2) and the vendors' current
documentation (§12). Status: **D-0047 accepted** — the direction, decided by
the owner on 2026-11-12 — and **D-0048…D-0054 proposed**, the shape the
agent recommends for it. Nothing in §3–§9 binds until its row is accepted,
and 00–07 are not edited by this amendment: §7 lists, place by place, what
changes in them when it is.

Every claim about today's code carries a repository path. What the trial ran
is marked **measured**, what comes from a vendor's documentation is marked
**documented**, and what nobody has run yet is marked **unproven**.

## 0. One sentence

Project apps stop being containers that Coolify builds and Traefik routes and
become Workers: CI builds the site once, the factory host uploads that exact
build to Cloudflare and promotes it, and everything that holds state — each
PocketBase, the service databases, the chassis services, the control plane —
stays on the host, where Coolify keeps supervising it and nothing else.

## 1. What was decided, and what was asked

On 2026-11-12 the owner decided that project changes are published by
uploading the projects to Cloudflare, that Coolify is no longer used for
what the owner called continuous integration, and asked whether that is
possible (D-0047).

It is possible for every app the factory builds today, inside three
boundaries:

1. **State does not move.** A Worker runs stateless code and serves files.
   A PocketBase is a process writing SQLite to a local disk
   (`scripts/pocketbase-provision.mjs:1-5`); Cloudflare's container product
   keeps no disk between restarts and its snapshots are a beta with a
   thirty-day life (documented). D-0048.
2. **The zone has to be on Cloudflare.** A Worker serves only hostnames whose
   nameservers Cloudflare manages (documented); `*.brotea.dev` is today a
   wildcard record at the registrar (`docs/platform.md`, "Domains / DNS").
   D-0049.
3. **One kind of app is an exception.** A server app that opens a socket to a
   database on the host cannot do so from a Worker. `rafael-news`, with its
   own Postgres, is the one known candidate. D-0052.

A note on the word. The owner said "continuous integration". In the tree the
integration gate is GitHub Actions (`quality/gate-ci.yml`), and what Coolify
does is build, deliver, route and supervise. This amendment changes delivery:
the gate stays in GitHub Actions and trades its `docker` job for a `runtime`
job (§4.4).

## 2. What the trial measured

One app per stack was composed with `cli/brotea.mjs new` (composer 0.7.0,
templates 1.3.0), built outside Docker with its `PUBLIC_` values in the
environment, checked with `wrangler deploy --dry-run` and served by the local
Workers runtime (`wrangler dev --local`). Versions: astro 5.18.2, wrangler
4.161.0, `@astrojs/cloudflare` 12.6.13, Node 22. No Cloudflare account was
involved.

| Stack | Bricks | Change the app needed | Result (measured) |
|---|---|---|---|
| `astro` | landing, analytics | a `wrangler.jsonc` naming `./dist` as assets | `/` (es) and `/en/` 200; `/version.json` carries the commit; an unknown path 404; the hashed stylesheet 200; the landing's build proof (`grep -q 'data-endpoint=…' dist/index.html`) passes as a plain command |
| `react` | auth, list, ui (and db) | the same file with the single-page fallback | `/`, `/hoy`, `/auth/callback`, `/informes/2026` all 200 with the shell; `/version.json` 200 |
| `astro-ssr` | social-calendar, auth (and db) | `@astrojs/node` replaced by `@astrojs/cloudflare`; a `wrangler.jsonc` with the script, the assets binding and Node compatibility; `public/.assetsignore` naming `_worker.js` and `_routes.json` | `/healthz` 200 with the commit; `/`, `/en/`, `/social/calendar`, `/en/social/calendar`, `/auth/callback` 200; an unknown path 404; a form post without a token 403, with a wrong token 403, with the matching token 200 — the CSRF check uses `node:crypto` (`templates/astro-ssr/src/lib/csrf.ts`); upload 1,478 KiB, 293 KiB compressed |

Two things the trial turned up. Without the `.assetsignore` file the dry run
refuses the server app ("Uploading a Pages _worker.js directory as an asset").
And the single-page fallback answers the shell with 200 for a missing asset
path too, exactly as `try_files` in `templates/react/nginx.conf` does today.

**Unproven**, and the job of the pilot (CF-01): a real upload to an account;
a custom domain and the zone cutover; promoting and rolling back a version;
preview URLs; uploading the server stack from a prebuilt artifact without the
project's `node_modules`; the apps against a real PocketBase and Supabase
from Cloudflare's network.

## 3. What moves and what stays

| Piece | Today | After A1 | Row |
|---|---|---|---|
| Static apps (`astro`: landings, public sites) | an nginx container per app under Coolify | a Worker, assets only | D-0047, D-0049 |
| Single-page apps (`react`: the CRM) | an nginx container plus `nginx.conf` | a Worker, assets only, single-page fallback | D-0047, D-0049 |
| Server apps (`astro-ssr`) | a Node container on 4321 | a Worker script plus assets, Cloudflare adapter | D-0052 |
| A server app with a socket to a host database | a Node container | stays on the host as `host-container` | D-0052 |
| PocketBase per project (`pb-<slug>.brotea.dev`) | a Coolify docker-image app with a volume | stays | D-0048 |
| Service Postgres, Umami, GlitchTip, Uptime Kuma | Coolify services | stay | D-0048 |
| requirements-api (`api.brotea.dev`) | a Coolify app | stays; a Worker port would be its own item | D-0048 |
| WhatsApp front door, bot, orchestrator, cron jobs | systemd on the host | stay; they never were Coolify apps | — |
| Proxy and certificates of host services | Traefik (`coolify-proxy`), Let's Encrypt | stay, for host services only | D-0048, D-0049 |
| The build of an app | Coolify, from the Dockerfile, on the host — the third build of the same bytes (`quality/gate-ci.yml:34`) | CI, once | D-0050 |
| The deploy trigger | Coolify's auto-deploy on push plus `stamp-and-deploy.mjs` with `force=true` (`:131`) | the `cloudflare` connector on the host | D-0050 |
| Build-time values | Coolify build envs, with `is_buildtime` set through `docker exec coolify-db psql` (`scripts/provision-services.mjs:114`) | the lockfile | D-0050, D-0051 |
| DNS | a wildcard to the VPS at the registrar | the zone on Cloudflare; host services unproxied to the VPS; one custom domain per app | D-0049 |

What retires with the last cutover: `scripts/lib/routing.mjs` and its
pre-flight, `force=true` and the image-cache trap, the `docker` job of the
generated gate for Workers apps, `nginx.conf`, and Coolify's auto-deploy for
project apps — the three traps of `docs/platform.md:100-112` with them. What
Coolify still does: supervise and proxy each PocketBase, the service
databases, the three chassis services, requirements-api and any
`host-container` app.

## 4. The delivery contract on Workers

### 4.1 The target is data

`stack.json` and the lockfile carry `runtime: { port, health }` today
(`templates/*/stack.json`). Proposed: `runtime: { target, health, fallback }`.
The port leaves — it was routing data for Traefik.

| Stack | `target` | `health` | `fallback` | Shape of the Worker |
|---|---|---|---|---|
| `astro` | `cloudflare-workers` | `/` | `404-page` | assets only |
| `react` | `cloudflare-workers` | `/` | `single-page-application` | assets only |
| `astro-ssr` | `cloudflare-workers` | `/healthz` | — | script `dist/_worker.js/index.js`, assets binding, Node compatibility |
| any, by declared exception | `host-container` | as today | — | today's Dockerfile under Coolify |

### 4.2 `wrangler.jsonc` is generated, never written

The composer generates it from the lockfile: `name` is `project.slug`, the
compatibility date is pinned by the template version, assets and script
follow the target, routes come from the project's registered hostnames. It
is a template-owned file (the `owned` list of `stack.json`, kept by `brotea
template sync`) and the doctor checks its hash (UC-17). The connector
deploys with the generated file; a hand-edited one is a doctor FAIL. The name
and the routes are identity: they are what one Worker would use to take
another app's hostname.

The two shapes the trial used:

```jsonc
{ "name": "<slug>", "compatibility_date": "2026-11-01",
  "assets": { "directory": "./dist", "not_found_handling": "404-page" } }
```

```jsonc
{ "name": "<slug>", "main": "./dist/_worker.js/index.js",
  "compatibility_date": "2026-11-01", "compatibility_flags": ["nodejs_compat"],
  "assets": { "binding": "ASSETS", "directory": "./dist" } }
```

The flag is kept explicit because that is what was measured; Cloudflare
documents Node compatibility as on by default from the compatibility date
2026-08-04, and the pilot settles which of the two the template pins.

### 4.3 Build values and build proofs are data

A brick declares `env: [{ key, default, build: true }]` and wires `ARG`/`ENV`
pairs and `RUN` proofs into the Dockerfile at `# brotea:build-args` and
`# brotea:post-build` (`feature-templates/landing/feature.json`,
`templates/astro/Dockerfile:13,21`). Proposed: the composer writes
`build.env` (keys, defaults and provisioned values; a key that is not
`PUBLIC_` is refused) and `build.proofs` (commands run against the built
output) into the lockfile. Provisioning sets a value with a composer verb
through a pull request, not in a delivery plane. `PUBLIC_BUILD_COMMIT` is
not stored: CI sets it from the commit it builds, and `build-stamp.mjs`
already reads it (`quality/build-stamp.mjs:23`). The Dockerfile anchors
remain for `host-container` apps and read the same data.

### 4.4 The generated gate

In `quality/gate-ci.yml` the `test` job stays. For a `cloudflare-workers`
app the `docker` job (`:25-74`: "Build the real image", "The image really
serves") becomes a `runtime` job:

1. `npm ci`, never `npm ci || npm install` (F-04).
2. Build with `build.env` and the commit.
3. Run `build.proofs`.
4. `wrangler deploy --dry-run`.
5. Serve the build with the local Workers runtime and require 200 on
   `runtime.health`, on one route per shipped language and on
   `/version.json` carrying the commit.
6. Publish the built directory and `wrangler.jsonc` as the run's artifact.

Steps 2–5 are what §2 ran by hand. A `host-container` app keeps the `docker`
job. Wrangler is a pinned development dependency of the template, so the gate
and the connector run the same version.

## 5. The deploy path

```mermaid
sequenceDiagram
  autonumber
  participant CI as App CI
  participant R as Runner, step ship
  participant CF as cloudflare connector
  participant W as Cloudflare Workers
  participant URL as App hostname
  CI->>CI: npm ci, build, proofs, serve with the Workers runtime
  CI-->>R: check green on the SHA, artifact published
  R->>CF: upload_version(slug, sha)
  CF->>CI: download the artifact of the run for that SHA
  CF->>CF: version.json commit is the SHA, wrangler.jsonc hash is the lockfile's
  CF->>W: upload the version, not promoted
  W-->>CF: version id and its own URL
  R->>W: verify that URL (health, languages, version.json)
  R->>CF: promote_version(slug, version id)
  CF->>W: serve the version on the app's hostname
  R->>URL: verify production
  R-->>R: deploy.stamped, deployment.succeeded
```

**The connector** follows 07: `connectors/cloudflare/`, `kind: deploy`,
`arg: slug`, `uses: ["github"]`, born `shim`.

| Op | Shape | Key | Lease | Emits | Note |
|---|---|---|---|---|---|
| `find_worker` | ReadOp | — | — | — | the promoted version and the commit it is annotated with; also the health op |
| `ensure_worker` | WriteOp | `[slug]` | slug | `service.provisioned` | find-or-create the Worker and its custom domain, with read-back (FR-CON-04) |
| `upload_version` | WriteOp | `[slug, sha]` | slug | `connector.op_finished` | a version already annotated with the SHA is found, not uploaded twice |
| `promote_version` | WriteOp | `[slug, version_id]` | slug | `deploy.stamped` | reversible: promote the previous id |
| `list_versions` | ReadOp | — | — | — | resolves an `unknown` upload and a rollback target |
| `remove_worker` | WriteOp | `[slug]` | slug | `service.deprovisioned` | archive (UC-22) |
| `list_records` | ReadOp | — | — | — | read side of the `dns` policy (§6) |

Resources: `cloudflare/worker:<slug>` and `cloudflare/domain:<hostname>`,
both `managed: connector`. Policy: `dns`, file `config/dns.json`.

**The credential.** One token, `cloudflare-api`, in
`~/.config/brotea/cloudflare.env` (0600) and in `credentials.json` with the
connector as its only consumer and a rotation period. It is in no
repository, no workflow and no step's environment (SR-01, SR-03, D-0050). Its
exact permission list — Workers scripts, custom domains, DNS for the one
zone — is fixed in the pilot: unproven.

**Verification** is unchanged in kind: `/version.json` carries the SHA, the
health path answers, one route per language answers. **Rollback** is
`brotea deploy <slug> --sha <x>`: the connector resolves the version
annotated with `x` and promotes it, and the ledger gets
`deployment.rolled_back { from, to }` (UC-10 A1 keeps its wording). A failed
upload or a failed verification leaves the promoted version serving.

**The shim boundary.** `scripts/stamp-and-deploy.mjs` keeps its stdout
contract (the rule of 07 §15). For an app whose lockfile says
`cloudflare-workers` it calls the connector; for `host-container`, Coolify,
as today.

**Previews** (D-0054) are the same `upload_version` on a pull request's
green build, without the promotion. The runner verifies the version's own
URL before the merge. That URL is a public link, so a project whose manifest
marks it confidential gets no preview.

## 6. Domains and DNS

- The nameservers of `brotea.dev` move to Cloudflare. This is the owner's
  step, at the registrar.
- Before the switch, `config/dns.json` declares every record the zone must
  hold: the wildcard and the named records to the VPS for the host services
  (`pb-*`, `api`, `analytics`, `errors`, `uptime`, `wa`) and the mail records
  of the Brevo sender `no-reply@brotea.dev`. The connector's policy diff
  against the imported zone must be empty. That record set is not in the
  repository today; exporting it from the registrar is the first step.
- Host records stay unproxied. Traefik keeps issuing its certificates and
  the Twilio webhook keeps its path (`whatsapp/proxy/wa.brotea.dev.yaml`).
- At cutover an app's hostname becomes a custom domain of its Worker. A named
  record wins over the wildcard, so the fleet moves one hostname at a time,
  and moving one back is deleting its custom domain.
- A client-owned domain follows when the client's zone is on Cloudflare;
  until then the app answers on its `brotea.dev` name. Cloudflare's product
  for hostnames of external zones exists and is not proposed here.
- The apex `brotea.dev`, the destination `docs/platform.md` names for
  `arbol-madre`, becomes an ordinary custom domain.

## 7. Deltas to the baseline, applied when the rows are accepted

| Where | Today | Becomes | Row |
|---|---|---|---|
| 01 context diagram | Coolify "builds and runs every app from Dockerfiles" | Cloudflare Workers serves the apps; Coolify runs the host services | D-0047 |
| 02 UC-10, actors and steps 2–4 | resolve-or-create the Coolify app; deploy with `force=true`; poll; routing pre-flight | resolve-or-create the Worker (`ensure_worker`); `upload_version` from the CI artifact; verify the unpromoted version; `promote_version`; verify production | D-0050 |
| 02 UC-10, E1 | "old container keeps serving" | "the promoted version keeps serving" | D-0050 |
| 02 component `deploy` | Coolify API client, routing pre-flight | the `cloudflare` connector for Workers apps, the Coolify client for `host-container` apps | D-0050 |
| 02 component `provisioning` | service env in Coolify | build values to the lockfile by pull request | D-0051 |
| 04 manifest v3 | `services[].provider: "coolify"` | unchanged for PocketBase; `runtime.target` added | D-0051 |
| 04 capability catalog | `coolify.deploy` | plus `cloudflare.upload_version`, `cloudflare.promote_version` on credential `cloudflare-api` | D-0050 |
| 04 port `Deploy` | Coolify REST | by target: Cloudflare, or Coolify REST | D-0050 |
| 06 §0 Margins | one operator, one VPS (D-0016) | plus: Cloudflare serves stateless app code behind one connector and holds no state, credential, job or ledger writer | D-0053 |
| 06 FR-DEL-01 | "…app resolve-or-create, provision, stamp, poll, verify…" | "…artifact of that SHA, Worker resolve-or-create, provision, upload, verify, promote, verify…" | D-0050 |
| 06 FR-DEL-02 | deploy by SHA, roll back to the last verified SHA | same words; the mechanism is promoting the version annotated with that SHA | D-0050 |
| 06 FR-DEL-05 | pin base images by digest, fail Docker builds closed | fail every build closed on lockfile mismatch (`npm ci`); pin by digest the images that stay on the host | D-0051 |
| 06 new FR-DEL-06 | — | keep every delivery credential on the host: no repository, workflow or step environment holds a Cloudflare credential. V: T. Gate: the grep of D-0050 plus the envelope test | D-0050 |
| 06 new FR-DEL-07 | — | declare target, health and fallback in the lockfile, generate the Workers configuration from it and refuse a hand-edited one. V: T. Gate: composer test plus doctor hash | D-0051 |
| 06 new FR-DEL-08 | — | serve each pull request's build as an unpromoted version and verify it before the merge, unless the project is confidential. V: D. Gate: preview drill | D-0054 |
| 06 new FR-OPS-07 | — | hold the zone's record set as a declared policy and report drift in the state audit. V: D. Gate: empty policy diff | D-0049 |
| 07 §15 | ten integrations | an eleventh, `cloudflare`, with `stamp-and-deploy.mjs` as its shim boundary | D-0050 |

Failure modes added to 06 §7; the row "image cache serves an old build"
retires for Workers apps.

| Element | Failure mode | Effect | Detection | Mitigation (req) | S/L |
|---|---|---|---|---|---|
| Delivery | the zone cutover drops a record | mail bounces, a host service or the Twilio webhook goes dark | policy diff before and after the switch; Kuma monitors | FR-OPS-07 | H/M |
| Delivery | a server app relies on Node behaviour the Workers runtime lacks | errors on Cloudflare only | the gate's `runtime` job; the preview | FR-DEL-07/08 | M/M |
| Delivery | the deploy token reaches a repository or a step | any project pull request can redeploy the fleet | the grep gate; the envelope test | FR-DEL-06, SR-03 | H/L |
| Delivery | a Worker claims another app's hostname | one app answers on another's domain | doctor hash on `wrangler.jsonc`; routes checked against the registry | FR-DEL-07 | H/L |
| Delivery | the promoted version is not the merged commit | `/version.json` lies | `deploy.verify` on the hostname; the deployed ≠ merged reducer | FR-DEL-01/04 | M/L |
| Product | a preview exposes unreleased client work | disclosure | no preview for a confidential project | FR-DEL-08 | M/M |

## 8. Roadmap deltas (03)

**F-04 is re-scoped, not dropped.** "A `package-lock.json` in every template
and `npm ci` only" stands. "Base image by digest" now aims at the images
that stay: `ghcr.io/muchobien/pocketbase` at tag `latest`
(`scripts/pocketbase-provision.mjs:19,54`) and the Dockerfiles of
`host-container` apps. The three template Dockerfiles are not hardened and
then deleted. F-04's "Done when" line about digests in `templates/*/Dockerfile`
becomes "no `latest` tag and no unpinned base image among the host's images".

**UC-10 is implemented once**, against the connector, not first against
Coolify and then again. Nothing in Phase 0 lane A or in Phases 1, 3, 4 and 6
changes.

| ID | Item | Depends on | Phase | Who |
|---|---|---|---|---|
| CF-01 | Pilot: `f4-canary`, the standing canary, served by a Worker on its `workers.dev` name; upload from a CI artifact, `version.json`, promotion, rollback and the token's minimal permissions proven with event ids | an account and a token | 0, a third lane | implementer, owner |
| CF-02 | The zone: record set exported and declared, policy diff empty, nameservers switched, host services verified again | CF-01 | 0–1 | owner, implementer |
| CF-03 | Templates 2.0.0 and the composer target: `runtime.target`, the generated `wrangler.jsonc`, `build.env`, `build.proofs`, the gate's `runtime` job, one canary per stack in platform CI | D-0051 | 1; independent of the ledger | implementer |
| CF-04 | The `cloudflare` connector, shim then live: fixtures, contract test, `stamp-and-deploy.mjs` routed by target | CF-01; 07's wrapper, or before it a script with the same stdout contract | 2, with UC-10 | implementer |
| CF-05 | Fleet cutover by pull request, in UC-19's pattern: static apps, then single-page apps, then server apps. Each: migrate the template, attach the hostname, verify, stop the Coolify app, delete it seven days later | CF-02, CF-03, CF-04 | 2–5 | coordinator |
| CF-06 | Previews verified before the merge | CF-04, UC-05 | 2 | implementer |
| CF-07 | Retire `routing.mjs` and its test, the `docker` job for Workers apps, Coolify's auto-deploy and `nginx.conf`; rewrite `docs/platform.md` and the deploy skill | CF-05 complete | 5 | documenter |

CF-01 and CF-02 need the owner (§10). Everything else is the factory's.

## 9. Risks (continuing 01 §5)

| Risk | Likelihood | Impact | Trigger to watch | Mitigation |
|---|---|---|---|---|
| R16 the zone cutover drops mail or a host service | Medium | High | policy diff not empty; a Kuma alert | declared record set; a short TTL the day before; the switch outside working hours; rollback is the nameservers back |
| R17 a server app depends on Node behaviour the Workers runtime lacks | Medium | Medium | the `runtime` job red | the gate serves the build with that runtime; `host-container` as the declared exception |
| R18 apps, DNS and delivery at one provider | Low | Medium | — | the build is plain static output plus a standard adapter; the `host-container` path stays alive; leaving is pointing the hostnames back at the host |
| R19 the free plan's ceiling of 100,000 dynamic requests a day per account (documented) | Medium | Low | Cloudflare's error 1027 | requests for static assets do not count; the paid plan is 5 USD a month (documented) and is the answer at the first server app in production |
| R20 a preview leaks unreleased work | Medium | Medium | — | the confidential flag of FR-DEL-08 |

## 10. What only the owner can provide

1. A Cloudflare account for Brotea, and the plan. The free plan is enough
   for the pilot.
2. The deploy token, created in that account and written on the host in
   `~/.config/brotea/cloudflare.env`. Never in chat, never in a repository.
3. The registrar's export of the `brotea.dev` records, and later the
   nameserver switch.
4. A yes, a no or an edit on each of D-0048…D-0054.

## 11. Gates

- D-0047: `node scripts/decision-gates/d0047.mjs` — no project whose lockfile
  targets `cloudflare-workers` has a running Coolify application.
- D-0050: `! grep -rqE 'CLOUDFLARE_[A-Z_]*TOKEN' quality/ templates/` — PASS
  today because nothing names one; it has to stay PASS.
- D-0051: `node --test scripts/metrics/deploy-target.test.mjs` — the composer
  writes the target and the generated configuration, and a hand edit is
  refused.
- D-0052: `! grep -q '@astrojs/node' templates/astro-ssr/package.json`.
- The `runtime` job of the generated gate, per app.
- `connector.contract` for `cloudflare` (07 §13).
- CF-01's drill: upload, verify, promote, roll back, with the event ids as
  evidence.

## 12. Sources

Read on 2026-11-12.

- Cloudflare, Workers best practices — Workers with static assets for new
  projects, Pages still served:
  https://developers.cloudflare.com/workers/best-practices/workers-best-practices/
- Cloudflare, Migrate from Pages to Workers — the nameserver requirement and
  the explicit single-page and 404 settings:
  https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/
- Cloudflare, Workers pricing and limits — static asset requests free, the
  free plan's daily requests, the paid plan:
  https://developers.cloudflare.com/workers/platform/pricing/ and
  https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare, Containers FAQ and the snapshots changelog — ephemeral disk:
  https://developers.cloudflare.com/containers/faq/ and
  https://developers.cloudflare.com/changelog/post/2026-09-30-snapshots/
- Cloudflare, Worker previews changelog — one stable URL per pull request:
  https://developers.cloudflare.com/changelog/post/2026-09-22-worker-previews/
- Cloudflare, Astro on Workers — the adapter and Node compatibility by date:
  https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/
- Astro, the `@astrojs/cloudflare` adapter and the deploy guide:
  https://docs.astro.build/en/guides/integrations-guide/cloudflare/ and
  https://docs.astro.build/en/guides/deploy/cloudflare/
