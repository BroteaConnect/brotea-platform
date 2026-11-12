# docs

Brotea's own internal documentation: architecture, runbooks, decisions.
This is about the factory itself — per-project docs live in each project
repo's /docs and in the documents table.
Do NOT put generated project documentation or secrets here.

- `decisions/` — one ADR per owner decision (`D-NNNN-<slug>.md`) with an
  index in its README, rendered by `node scripts/decision.mjs render` from
  the record files beside them (one per sitting) until the `decisions` table
  exists. A recommendation that is not a row there is not a decision, and a
  `proposed` row binds nothing until the owner accepts it.
- `chassis-v2/` — the design pipeline of the kernel that replaces the current
  chassis: idea, use cases, roadmap, domain model, sequence diagrams, the
  systems-engineering baseline, the connector standard and amendment A1 (the
  delivery plane moves to Cloudflare).
