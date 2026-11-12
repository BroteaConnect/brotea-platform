# docs

Brotea's own internal documentation: architecture, runbooks, decisions.
This is about the factory itself — per-project docs live in each project
repo's /docs and in the documents table.
Do NOT put generated project documentation or secrets here.

- `decisions/` — one ADR per owner decision (`D-NNNN-<slug>.md`) with an
  index in its README, rendered by `node scripts/decision.mjs render` from
  the backfill file beside them until the `decisions` table exists. A
  recommendation that is not a row there is not a decision.
- `chassis-v2/` — the design pipeline of the kernel that replaces the current
  chassis: idea, use cases, roadmap, domain model, sequence diagrams, the
  systems-engineering baseline and the connector standard.
