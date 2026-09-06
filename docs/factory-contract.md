# Factory contract — C3 (2026-07-29)

How a Brotea factory is defined, instantiated and validated. This is the
third contract: C1 wires features to platform services, C2 records
provenance per app, **C3 makes the factory itself a versioned, instantiable
artifact** — the "factory of factories" primitive.

## Anatomy

```
factory-templates/
  _chassis/chassis.json      # services + conventions every host must run
  web/brotea-factory.json    # THE factory manifest (this repo's layout is
                             # factory instance #1, running in place)
```

A **factory manifest** declares:
- `components` — which directories/files compose the factory (composer CLI,
  stack templates, feature bricks, themes, ops scripts, agent skills,
  CLAUDE.md, contract docs). Paths are relative to the factory root: the
  manifest references the live layout instead of duplicating it, so there is
  exactly one source of truth on a running host.
- `chassis` — pointer to the chassis contract the host must satisfy.
- `stacks` / `future_stacks` — what it can build today vs. documented next.
- `canary` — the executable definition of green: stack + theme + features a
  demo app must ship end-to-end (scaffold → CI → deploy → verified URL)
  before the factory version is trusted. Run it after instantiating a
  factory and after any factory-level upgrade.

## Instantiation

`brotea new-factory <type> <target-dir>` copies the manifest's components
into the target and writes `brotea-factory.lock` (type, version, source
host). The instance is self-contained except for the chassis: the new host
must provide the services in `_chassis/chassis.json` (deploy Coolify, the
observability trio, requirements-api, email relay, Telegram) and the
credential files in `~/.config/brotea/`. `projects/` always starts empty —
apps belong to an instance, never to the template.

## Registry

The platform DB tracks instances:
- `factories` (name, type, version, host, layout_path, status)
- `projects.factory_id` — every project belongs to the factory that built it.

This machine is **factory #1** (`brotea-web-1`, type `web`), running the
manifest's layout in place at `/home/ubuntu/brotea`.

## Evolution

Factory changes land in the live layout (this repo) exactly as before —
the manifest points at directories, so nothing is copied twice. Bumping
`brotea-factory.json`'s `version` + re-running the canary is what promotes
a set of changes to a new factory version; instances update by re-running
`new-factory` over their layout (C2 lockfiles keep per-app provenance
intact). Other factory types (flutter, api, agent…) add a sibling
`factory-templates/<type>/` manifest and inherit `_chassis/` as-is.

## Teams

A build-out that spans several repositories gets a team: an orchestrator that
owns a plan with runnable gates, a verifier that only measures, and the
specialists the plan names. The per-feature agents (`analyst`, `implementer`,
`reviewer`, `documenter`) stay the same everywhere.

| Team | Plan | Orchestrator | Verifier | Specialists |
|---|---|---|---|---|
| Platform queue | `docs/build-queue.md` | `coordinator` | (the coordinator runs the gates) | — |
| Social factory | `docs/social-factory-buildout.md` | `social-orchestrator` | `social-verifier` | `social-adapter`, `social-compliance` |
| Estate agency (project 14) | `docs/estate-buildout.md` | `estate-orchestrator` | `estate-verifier` | `crm-ux`, `landing-refactor`, `messaging-adapter` |

Gate scripts live under `scripts/<team>-gates/` and print one `PASS`/`FAIL`
line per assertion; the skill of the same name as the plan holds the loop
protocol and the gate catalog.

