# Feature ↔ service contract (C1) and lockfile (C2)

Defined 2026-07-28 as part of the web-factory build-out
(`web-factory-buildout.md`). These two contracts are factory-agnostic:
every future factory (ai-agent, flutter, …) inherits them unchanged.

> **Shared resources (since 2026-07-29):** an app's lockfile may alias a
> service to another app's slug so sibling apps share one instance —
> `"service_slugs": { "pocketbase": "inmobiliaria" }` makes the deploy
> provision (idempotently) and consume `pb-inmobiliaria` instead of
> creating its own. First user: the inmobiliaria CRM sharing its
> storefront's PocketBase.

## C1 — how a feature reaches a platform service

Three parties, strict separation:

| Party | Does | Never does |
|---|---|---|
| `feature.json` (data) | declares needs | knows credentials or app names |
| composer CLI (mechanical) | wires build args + env placeholders | talks to any API |
| deploy skill (agent) | provisions per-app resources via the service API, supplies real values as Coolify build args | edits app source |

### Manifest additions

```jsonc
{
  "env": [
    // build:true → the key is inlined into the client bundle at build
    // time; the composer wires it through the Dockerfile (see below).
    { "key": "PUBLIC_NEWSLETTER_ENDPOINT", "default": "/api/newsletter", "build": true }
  ],
  "services": [
    {
      "name": "umami",            // platform service id (docs/platform.md)
      "resource": "website",      // what the deploy skill provisions PER APP
      "env": [
        // `from` names the field of the provisioned resource whose value
        // fills `key` at deploy time.
        { "key": "PUBLIC_UMAMI_WEBSITE_ID", "from": "website_id", "build": true },
        { "key": "PUBLIC_UMAMI_SRC", "from": "script_url", "build": true }
      ]
    }
  ]
}
```

### The env-injection standard

Client-visible config uses the **`PUBLIC_` prefix in both stacks** (astro
natively; the react template sets `envPrefix: 'PUBLIC_'` in
`vite.config.ts`). Static bundles inline these at **build time**, so the
value must exist before `npm run build` inside Docker. Both stack
Dockerfiles carry the anchor:

```dockerfile
# brotea:build-args
RUN npm run build
```

For every env entry with `build: true`, the composer inserts (idempotent):

```dockerfile
# brotea:build-args
ARG PUBLIC_X
ENV PUBLIC_X=$PUBLIC_X
```

The deploy skill sets the value as a Coolify **build arg** on the
application. This kills the dead-form bug class (a `PUBLIC_*` key that
no build ever received — see `landing-form-endpoint` incident).

### Deploy-skill obligations per `services` entry

1. Resolve the service's API base + token from the platform env
   (`docs/platform.md` lists them; tokens are never printed).
2. Provision `resource` for the app if it doesn't exist (idempotent —
   look up by app slug first).
3. Map each `env[].from` field of the resource to its `env[].key` and
   set them as Coolify build args before triggering the deploy.
4. INSERT an event (`service.provisioned`, payload: service, resource,
   app) — never the credential values.

Services with no per-app code (e.g. an `uptime` monitor) may ship a
feature.json with `services` and **no files at all**: the composer
records it in the lockfile and the deploy skill does the rest.

## C2 — the lockfile (`brotea.json` schema 2)

Written by the composer, read by `scripts/measure-fleet.mjs` (which reports
what each app is behind on) and `scripts/fleet-sync.mjs` (which opens the
migration PRs):

```jsonc
{
  "schema": 2,
  "composer": "0.2.0",          // CLI version that produced this state
  "stack": "react",
  "features": {
    "newsletter": { "version": "1.1.0" },
    "analytics":  { "version": "1.0.0", "services": ["umami"] }
  }
}
```

- Schema-1 files (feature values as bare version strings) are
  normalized transparently on the next `brotea add`.
- The lockfile is the **provenance record**: template + version per
  feature is what makes fleet-wide migration PRs mechanically possible
  (the Copier / nx-migrate pattern — see
  `oss-landscape-factory-of-factories.md`).
- Never hand-edit; the composer owns it.

## Factory-template contract (C3) — pointer

C3 (factory instantiation: `_chassis/`, `brotea-factory.json`,
`factories` table, canary gate) is specified in
`factory-of-factories.md` and lands with phase F4 of the build-out.
