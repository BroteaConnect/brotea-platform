---
name: estate-buildout
description: The verification loop and gate catalog for the estate agency build-out (docs/estate-buildout.md). Use to advance a phase (E0…E6) of project 14, or when /estate-buildout arrives.
---

# Estate agency build-out $ARGUMENTS

Arguments: `[phase]` — e.g. `E2`. With no argument, work the earliest phase
whose gates do not all pass. Launch `estate-orchestrator` to run the loop; this
skill is its protocol.

Plan of record: `docs/estate-buildout.md`. Its four decisions (site in
parallel, UX before new screens, no real campaign without CU-15 and the
owner's yes, a second sender for campaigns) are **inputs, not opinions** — if a
gate can only pass by breaking one, stop and ask in topic 331, in Spanish.

## The loop

```
baseline gates ─ all pass? ─ yes ─→ record phase done ─→ next phase
       │
       no
       ↓
   features row (inserted as implementing) ─→ analyst ─→ implementer / specialist
       ↓
   reviewer ─→ PR ─→ CI green on head SHA ─→ squash merge ─→ deploy ─→ /version.json
       ↓
   verify (estate-verifier, on merged main + deployed URLs)
       ↑                        │
       └──── FAIL + evidence ───┤  (same gate: attempt 1, 2, 3 — then blocked)
                                ↓
                       regression sweep of earlier phases
                                ↓
                       close: documenter, progress note, event, Telegram
```

The `features` row of a unit of work is inserted as `implementing` and closed
as `deployed`. It is never `proposed` or `approved`: those are the platform
orchestrator's triggers, and a headless job would work the same feature beside
the build-out, which is what crash-looped `pb-inmobiliaria` on 2026-09-06
(`estate-orchestrator`, step 3, has the whole rule).

## Agents

| Agent | Use it for |
|---|---|
| `analyst` | use cases + model changes before any code (read-only) |
| `implementer` | app, schema, jobs and chassis code in a worktree, green tests |
| `crm-ux` | anything a person sees in the CRM |
| `landing-refactor` | anything on the public site |
| `messaging-adapter` | anything that speaks to Twilio or Brevo |
| `reviewer` | branch diff before the PR |
| `estate-verifier` | the gates, every iteration and every regression sweep |
| `documenter` | repo `/docs` + `documents` table after merge |

## Gate catalog

Each gate is an assertion plus the command that settles it. Scripts print one
`PASS`/`FAIL` line per assertion and exit 0 only when all pass.

### E0 — baseline and the first real write
`node scripts/estate-gates/e0.mjs`
- G1 both apps 200 and `/version.json` = `origin/main`
- G2 PocketBase answers with `leads`, `propiedades`, `propietarios`, `actividades`, `settings`
- G3 `brotea-whatsapp` active; G4 sender `ONLINE` with webhook on `wa.brotea.dev`
- G5 ≥ 1 `whatsapp.replied` event; G6 `/healthz` 200 through the proxy
- G7 `lead.note_added` with `via = whatsapp` and its `actividades` row
- G8 `lead.contact_logged` with its row and `ultimo_contacto` moved
- G9 `lead.stage_changed` with `leads.etapa` equal to `to`

### E1 — data model
`node scripts/estate-gates/e1.mjs` (`--no-apply` skips G2 on an instance that must not be written to)
- G1 `pb/schema.json` on origin/main declares `visitas`, `plantillas`, `campanas`, `envios` and the new fields on `leads`, `propietarios`, `actividades` with exact select values and relation targets; every relation targets an earlier collection; every new `access` block names all five actions; `envios.delete` compiles to null; `users` untouched
- G2 `pb-schema.mjs` applied twice from origin/main: `SCHEMA OK` both times, no deferred relation, run 2 = run 1, nothing that existed before was dropped or nulled
- G3 the live instance carries every field of the model, exact select values, relations resolved
- G4 every collection's five live API rules equal the file's (compiled through `access.mjs`); `users.createRule` null live
- G5 CRM `src/crm/api.ts` on origin/main declares every new type and field on its owner; `canal_preferido` is `CanalMensaje`, not `Canal`
- G6 CRM unit tests green on origin/main
- G7 landing `locales.test` green on origin/main

### E2 — CRM UX
`node scripts/estate-gates/e2.mjs`
- `measure-fleet --slug inmobiliaria-crm`: the four motion/copy metrics at 0; no hex/curve/ms in CSS; locales test; review report with zero HIGH in the merged PR body; deployed = merged

### E3 — public site
`node scripts/estate-gates/e3.mjs`
- `docs/design-read.md` present; property routes 200 for every published property with `og:` + JSON-LD; filters in URL; form gate green; `astro check`; Lighthouse ≥ 90/90 or "not runnable" by name; deployed = merged

### E4 — wave 1
`node scripts/estate-gates/e4.mjs`
- a `visitas` row created from the bot; a matcher run returns ≥ 1 candidate for a published property; an inbound from the test number created a lead with `origen = whatsapp`; an audio inbound produced a text turn; `asignado` set on a lead created by the web form

### E5 — repository, deliveries 1 and 2
`node scripts/estate-gates/e5.mjs`
- 30 `plantillas` rows; `/send-whatsapp` + `/twilio-status` answer and sign; one send per channel to the test lead reaches `entregado` in `envios` and at the provider; BAJA flips consent; one one-recipient campaign completes with its report event; CU-15 has an `events` trail

### E6 — waves 2 and 3
`node scripts/estate-gates/e6.mjs`
- each automation has ≥ 1 real row or message event

## Closing a phase

Append to `docs/estate-buildout.md`, house style:

```
> **Progress YYYY-MM-DD:** E1 ✔ — <what shipped, what it proved, PR links>.
> Gate evidence: <the decisive measurement>. Gap noted: <anything deferred>.
```

Then: `documenter`, `events` row `estate.phase_completed` (payload = phase,
gates, PR urls), a two-line Spanish note to the project topic (331) with what
the manager can now do from the phone, and the phase close to the team topic
(17). Event first, notify last — a duplicate event row is harmless, a duplicate
Telegram blast is not.
