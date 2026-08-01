# OSS landscape for the factory of factories (researched 2026-07-28)

Web survey of comparable open-source software, run across four areas
(scaffolding engines, AI coding platforms, low-code/meta-platforms,
PaaS/ChatOps). Informs `factory-of-factories.md`.

## Headline

**Nobody in open source owns the full loop** "idea in chat → deployed
production app, zero install for the end user". Coding agents (OpenHands,
Aider, Plandex) stop at the PR; AI app builders (bolt.diy, Dyad, Onlook)
deploy but need a human at a GUI; no significant project has Telegram
intake; template-driven generation is the minority position (most generate
from scratch). The closest analogs are closed SaaS (Lovable, MGX, Replit
Agent). The slot Brotea targets is genuinely unoccupied.

## Closest analogs per layer

| Layer | Best OSS analogs | What to take |
|---|---|---|
| Factory-template concept | **Kratix** Promises (Apache-2.0) — "Promise of Promises" is idiomatic factory-of-factories; **Projen** typed `ProjectType` packages; Nx `@nx/plugin:generator`; Yeoman `generator-generator` | A factory template = declared contract + fulfillment pipeline + validation. Kratix's Promise Testing Framework ≈ our canary gate |
| Template lifecycle engine | **Copier** (MIT) — `.copier-answers.yml` provenance + `copier update` 3-way merge + versioned migrations; **Nx** `nx migrate` codemods; **Amplication** "live templates" | Provenance file in every generated artifact (extend `brotea.json` with template+version lock); ship template updates as versioned migrations applied via auto-opened PRs gated on CI. This is the most-requested unsolved problem in Backstage (#31361) — fleet-wide propagation is the market gap |
| Feature composition | **mason** bricks + BrickHub registry (Flutter); Nx generators-calling-generators; moon `extends`/partials | Many small composable bricks per app manifest — never mega-templates (Backstage declined template composition, #15241) |
| Agent orchestration | **OpenHands** (MIT) headless discipline (sandbox per task, resolver → PR → green CI); **Claude Agent SDK** (first-party, the right substrate); MetaGPT/ChatDev validated the *roles* (analyst→implementer→reviewer→documenter) but never production pipelines | Mirror OpenHands' retry/timeout semantics; keep durable state in Postgres (already done); note: since Jun 2026 headless Agent SDK use draws a separate weekly token pool on subscription plans |
| Deploy chassis | **Coolify** (Apache-2.0) — only self-hosted PaaS with a full multi-tenant REST API (teams/projects/servers); **Dokploy** as lighter hedge; **Dagger `container-use`** for isolated parallel agent environments | Keep Coolify; per-factory Coolify teams/projects for tenancy. API-driven preview envs are an industry-wide gap — our PR-based flow sidesteps it |
| Flutter factory | **Very Good CLI + mason** (template ecosystem already exists); **fastlane** + **Codemagic CLI tools** for build/sign/store; **fdroidserver** (AGPL, external service) for store-less Android distribution | Flutter factory v1 = flutter web on Coolify; native pipeline later on fastlane + F-Droid nightly repo |
| Telegram front-end | **grammY** (already ours; `conversations` plugin for requirement dialogs); 2025-26 wave of Telegram→Claude Code bridges (telegram-ai-agent, claude-code-telegram — fork-worthy prior art, not dependencies) | Conversational PRD-from-chat has **no mature OSS incumbent** — open ground |
| App-generator engines | **Amplication** (Apache-2.0 core) plugin-pipeline → ownable repos; **Refine** as the thin framework generated apps can sit on; **NocoBase** microkernel (Apache-2.0 since Feb 2026) as meta-platform shell blueprint | Code-ownership (real repos, no runtime lock-in) is where 2025-26 momentum is — matches Brotea's premise; classic low-code runtimes (Appsmith/Budibase/ToolJet) are the opposite pattern |

## Strategic conclusions

1. **Build, don't adopt a framework.** Every OSS "AI software factory"
   either stopped at code, went dormant, or went commercial
   (GPT-Engineer archived 4/2026, Sweep pivoted closed, Plandex Cloud
   shut down, MetaGPT → MGX). Depend on first-party + boring infra
   (Claude Agent SDK, gh, GitHub Actions, Coolify) and *steal patterns*
   from the rest.
2. **The defensible differentiator is lifecycle, not generation.**
   Prompt-to-app is commoditized; nobody combines template provenance +
   fleet-wide migration PRs + an org control plane (DB) + autonomous
   CI-gated merge. That combination closes the most-requested open
   problem in the scaffolding space.
3. **Templates are an advantage, not a limitation** — constrain the
   stack, not the idea (what Lovable does internally with its fixed
   React/Tailwind/Supabase stack).
4. **CI as the single hard gate matches best practice everywhere**
   (OpenHands resolver, claude-code-action). The residual risk of a
   no-human-gate factory is runaway loops — our max-3-retries rule is
   the same circuit breaker OpenHands ships.
5. **Licenses**: everything recommended is MIT/Apache-2.0. Avoid
   embedding AGPL/GPL cores (ToolJet, Budibase, Lowcoder); fdroidserver
   (AGPL) is fine as an external service.

## Key sources

Scaffolding: backstage.io/docs/features/software-templates · github.com/backstage/backstage/issues/15241 & /31361 · copier.readthedocs.io · github.com/projen/projen · nx.dev/recipes/advanced-plugins/migration-generators · docs.brickhub.dev · verygood.ventures/blog/code-generation-with-mason · moonrepo.dev/docs/guides/codegen

AI platforms: github.com/All-Hands-AI/OpenHands · github.com/FoundationAgents/MetaGPT · github.com/OpenBMB/ChatDev · github.com/stackblitz-labs/bolt.diy · github.com/dyad-sh/dyad · github.com/onlook-dev/onlook · github.com/anthropics/claude-agent-sdk-python · github.com/ruvnet/claude-flow · github.com/plandex-ai/plandex · sweep.dev

Low-code/meta-platforms: github.com/amplication/amplication · github.com/refinedev/refine · nocobase.com/en/blog/v2.0.3 · kratix.io & docs.kratix.io/workshop/writing-a-promise · cncf.io/announcements/2025/11/06 (Crossplane graduated) · docs.score.dev · cncf.io/projects/radius · github.com/dagger/container-use

PaaS/ChatOps: github.com/coollabsio/coolify · github.com/Dokploy/dokploy (+issue #1365) · github.com/fastlane/fastlane · github.com/codemagic-ci-cd/cli-tools · github.com/f-droid/fdroidserver · github.com/anthropics/claude-code-action · github.com/peter-evans/slash-command-dispatch · grammy.dev · github.com/RichardAtCT/claude-code-telegram
