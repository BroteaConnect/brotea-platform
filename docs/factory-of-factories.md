# Factory of factories — design draft (2026-07-28)

Users with zero technical knowledge create apps from Telegram without
installing anything. Apps are produced by **factories**; factories are
themselves produced by a **meta-factory** from **factory templates**
(web factory, AI-agent factory, Flutter factory, …).

## The three levels

| Level | Artifact | Produced by | Exists today? |
|-------|----------|-------------|---------------|
| L0 | apps (`projects/<slug>/`) | a factory | yes |
| L1 | factories (stack family + agent brain + pipeline) | the meta-factory | **one, implicit: this machine** |
| L2 | meta-factory | — (it is the platform) | partially (bot, orchestrator, DB) |

Key insight: Brotea today *is* the first factory — a web factory. The
abstraction in `template-factory.md` ("adding a stack or feature is data,
not engine code") lifts one level unchanged: **adding a factory must be
data (a factory template), not new platform code.**

## What a factory template contains (the axis of variation)

A factory template is to a factory what a stack base is to an app:

- **Toolchain**: runtimes/SDKs + build/test commands (node, python,
  flutter SDK) declared, not hardcoded — provisioned at instantiation.
- **Stack bases** (`templates/`) and **feature catalog**
  (`feature-templates/`) for its domain.
- **Agent brain**: a domain CLAUDE.md + specialized subagents
  (analyst/implementer/reviewer that know Flutter, or agent-eval, …)
  + domain skills (deploy means different things per domain).
- **CI workflow templates** and the domain's **definition of green**
  (`npm run build`, `flutter test`, an eval suite for agent apps).
- **Deploy semantics**: Coolify web app, static site, store/EAS pipeline.

## What stays shared (the chassis — never copied)

Telegram bot, orchestrator, central DB, Coolify, `scripts/`,
`cli/brotea.mjs` composer engine, events log. Principle 5 of the template
factory applies one level up: factories **copy the glue** (CLAUDE.md,
templates, workflows) and **depend on the hardened core** (cli, scripts)
so N factories don't drift into N forks. What `measure-fleet.mjs` and
`fleet-sync.mjs` do for apps extends to factories: report chassis/template
versions, open update PRs.

## Layout

```
factory-templates/
  _chassis/         contract every factory honors (dirs, brotea-factory.json,
                    orchestrator hooks, schema fragment)
  web/              extracted from today's setup (react, astro, web-next…)
  ai-agent/         api-fastapi + Claude Agent SDK + chat-ui features
  flutter/          flutter stacks; first target: flutter web (Coolify-deployable)
factories/
  <slug>/           instantiated factories, each with brotea-factory.json
                    (template + version — the L1 analog of brotea.json)
```

## DB changes

- `factories` table: slug, factory_template, version, toolchain,
  deploy_kind, status `idea→provisioning→validating→active→archived`.
- `projects.factory_id` FK; one Telegram topic per factory (dept-style).
- Events as usual (`factory.created`, `factory.validated`, …).

## Meta-workflow (mirrors the app workflow exactly)

1. Telegram: "quiero una factoría de apps Flutter" → meta-analyst picks  <!-- lang-sweep: allow -->
   the factory template (judgment).
2. `brotea new-factory <slug> --template flutter` — deterministic
   composition: copy, parameterize, provision toolchain (mechanical).
3. **Canary gate** — the "green CI" of factories: the new factory must
   build one canary app end-to-end (scaffold → CI green → deployed URL)
   before status becomes `active`. A factory that can't ship is red.
4. Active factory gets its topic; new app ideas are routed to it by the
   bot/orchestrator (user never chooses a stack — the analyst does).

## Invariants carried up a level

- CLI does the mechanical, the agent does the judgment.
- The engine never grows: new factory = new template dir + DB row.
- No human gates; the only hard gate is the canary/CI.
- Idempotent instantiation; factories are re-composable for upgrades.

## Risks / hard parts

1. **Mobile deploy ≠ web deploy.** Stores, signing, EAS don't fit
   Coolify. Mitigation: Flutter factory v1 targets **Flutter web**
   (closes the loop with existing infra); native release pipeline is a
   later feature of that factory.
2. **Toolchain sprawl on one VPS.** Flutter SDK is heavy; conflicting
   runtimes. Start with per-factory toolchain via version manager;
   move factories into per-factory containers/runners when it hurts.
3. **Drift across factories.** Solved structurally: chassis is a pinned
   dependency, drift reported by `measure-fleet.mjs` + update PRs by
   `fleet-sync.mjs`.
4. **DB tenancy/routing.** factory_id everywhere the orchestrator
   scans; idempotent inserts (orchestrator already races the session).

## MVP sequence

1. **Extract, don't invent**: fold today's setup into
   `factory-templates/web/` and register this machine as factory #1.
   If the extraction can't express the current factory, the abstraction
   is wrong — cheapest possible validation.
2. `factories` table + `projects.factory_id` + orchestrator routing by
   factory dir.
3. `brotea new-factory` verb + canary validation gate.
4. Second template: **ai-agent** (python/fastapi + Agent SDK + chat UI).
   Chosen because it reuses the whole existing deploy path — validates
   the abstraction with zero new infra.
5. Third: **flutter** (web target first) — the real toolchain stress test.
