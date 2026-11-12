# Decisions

One file per decision, rendered by `node scripts/decision.mjs render` from the
record files beside it — the curated rows that `decision.mjs backfill` loads
into the `decisions` table once it exists (docs/chassis-v2/04 §1.6, UC-26). The
row is canonical and the file is its mirror: edit the row, re-render, and let
`render --check` (CI) prove the two agree. Prose sections may later be edited
in a docs PR and ingested back into the row; the header never is.

64 rows (34 accepted, 15 rejected, 15 proposed) in 4 records, one per sitting:

- `backfill-2026-10.json` — decided by human:owner on 2026-10-14; 47 rows (32 accepted, 15 rejected).
- `record-2026-11-12.json` — decided by human:owner on 2026-11-12; 8 rows (1 accepted, 7 proposed).
- `record-2026-11-12b.json` — decided by human:owner on 2026-11-12; 1 row (1 accepted).
- `record-2026-11-12c.json` — nothing decided yet; 8 rows (8 proposed).

A `rejection` row is a deliberate non-goal with the condition that reopens it,
so no analyst re-proposes it (D-0015). A `proposed` row is a recommendation
waiting for the owner and binds nothing until it is accepted. `review_by` is
the date by which an accepted decision is re-examined; a gate is the command
whose PASS flips the row to `verified` once it is implemented (run by the
decision-audit job).

| Key | Title | Kind | Scope | Status | Gate | Review by |
|---|---|---|---|---|---|---|
| [D-0000](D-0000-adopt-the-chassis-v2-baseline-as-the-contract.md) | Adopt the chassis v2 baseline as the contract for rebuilding the chassis | recommendation | platform | accepted | — | 2026-11-14 |
| [D-0001](D-0001-drop-the-approvals-table.md) | Drop the approvals table | recommendation | platform | accepted | yes | 2026-11-14 |
| [D-0002](D-0002-one-event-writer-the-registry-core-ledger-emit.md) | One event writer: the registry, core/ledger emit(), and a CLI for shell writers | design | platform | accepted | yes | 2026-11-14 |
| [D-0003](D-0003-one-gate-protocol-and-one-evidence-store.md) | One gate protocol and one evidence store | design | platform | accepted | yes | 2026-11-14 |
| [D-0004](D-0004-a-decision-lives-canonically-in-postgres-docs.md) | A decision lives canonically in Postgres; docs/decisions/ is a rendered mirror | design | platform | accepted | yes | 2026-11-14 |
| [D-0005](D-0005-a-judgment-never-gates-a-merge-or-a-deploy.md) | A judgment never gates a merge or a deploy | policy | platform | accepted | yes | 2026-11-14 |
| [D-0006](D-0006-done-claim-validation-facts-first-judge.md) | Done-claim validation: facts first, judge in shadow second, Stop hook last | design | platform | accepted | yes | 2026-11-14 |
| [D-0007](D-0007-generated-apps-ship-under-mit-with-brotea.md) | Generated apps ship under MIT with Brotea as the holder; visibility and licence are chosen at intake | recommendation | platform | accepted | yes | 2026-11-14 |
| [D-0008](D-0008-pp-neue-machina-verify-the-foundry-licence.md) | PP Neue Machina: verify the foundry licence; meanwhile subset WOFF2 and stop serving the OTF | recommendation | platform | accepted | yes | 2026-11-14 |
| [D-0009](D-0009-whatsapp-text-may-be-sent-to-a-third-party-judge.md) | WhatsApp text may be sent to a third-party judge only with masked state and after the data inventory | policy | inmobiliaria | accepted | yes | 2026-11-14 |
| [D-0010](D-0010-a-judged-consent-is-not-legal-evidence-only-opt.md) | A judged consent is not legal evidence; only opt-out widens by judgment | policy | inmobiliaria | accepted | yes | 2027-01-14 |
| [D-0011](D-0011-platform-changes-reach-main-only-by-pr.md) | Platform changes reach main only by PR with green CI | policy | platform | accepted | yes | 2026-11-14 |
| [D-0012](D-0012-rotate-the-credentials-pending-since-2026-07-14.md) | Rotate the credentials pending since 2026-07-14 and create the scoped database role | recommendation | platform | accepted | yes | 2026-10-21 |
| [D-0013](D-0013-backups-go-off-site-to-an-s3-compatible-bucket.md) | Backups go off-site to an S3-compatible bucket with restic, credentials encrypted apart, monthly restore drill | recommendation | platform | accepted | yes | 2026-11-14 |
| [D-0014](D-0014-the-github-organisation-is-broteaconnect.md) | The GitHub organisation is BroteaConnect everywhere | recommendation | platform | accepted | yes | 2026-11-14 |
| [D-0015](D-0015-deliberate-non-goals-are-recorded-as-rejection.md) | Deliberate non-goals are recorded as rejection rows so no analyst re-proposes them | policy | platform | accepted | yes | 2027-01-14 |
| [D-0016](D-0016-tenancy-brotea-is-one-operator-with-clients.md) | Tenancy: Brotea is one operator with clients, not a multi-tenant platform | recommendation | platform | accepted | — | 2027-04-14 |
| [D-0017](D-0017-platform-postgres-on-the-host-the-job-queue.md) | Platform Postgres on the host, the job queue in Postgres, the Agent SDK for the runner | recommendation | platform | accepted | yes | 2026-12-14 |
| [D-0018](D-0018-the-ledger-is-hash-chained-and-its-daily-merkle.md) | The ledger is hash-chained and its daily Merkle root is anchored outside the host as a signed commit; a public chain only on demand | recommendation | platform | accepted | yes | 2027-01-14 |
| [D-0019](D-0019-custody-for-any-chain-component-the-factory-own.md) | Custody for any chain component: the factory's own signing key, attestations only | policy | platform | accepted | — | 2027-01-14 |
| [D-0020](D-0020-the-runner-holds-the-project-lease-for-the-whole.md) | The runner holds the project lease for the whole step; the connector wrapper checks it and acquires only on the CLI path | design | platform | accepted | yes | 2026-12-14 |
| [D-0021](D-0021-capability-grammar-widened-to-snake-case-ops.md) | Capability grammar widened to snake_case ops and owner/repo args; capabilities.json split into kernel and generated connector blocks | design | platform | accepted | yes | 2026-12-14 |
| [D-0022](D-0022-the-secretstore-port-gains-write-and-rotate.md) | The SecretStore port gains write and rotate, usable only by the wrapper for ops that declare produces; ops may declare secret_fields | design | platform | accepted | yes | 2026-12-14 |
| [D-0023](D-0023-the-outcome-is-done-failed-unknown-failed.md) | The Outcome is done \| failed \| unknown; failed carries class and ids | design | platform | accepted | yes | 2026-12-14 |
| [D-0024](D-0024-environmental-failures-are-blocked-the-step-own.md) | Environmental failures are BLOCKED, the step's own are FAIL | design | platform | accepted | yes | 2026-12-14 |
| [D-0025](D-0025-one-declared-exception-to-emit-has-no.md) | One declared exception to 'emit has no idempotency': the partial unique index for inbound dedupe | design | platform | accepted | yes | 2026-12-14 |
| [D-0026](D-0026-subject-kinds-connector-resource-and-contact.md) | Subject kinds connector, resource and contact (hashed) are added; inbound rows' actor is the host service | design | platform | accepted | yes | 2026-12-14 |
| [D-0027](D-0027-five-kernel-ports-plus-the-connector-interface.md) | Five kernel ports plus the connector interface; JudgeAdapter, GitHub, Deploy, Notify and ProjectDb are connectors | design | platform | accepted | yes | 2026-12-14 |
| [D-0028](D-0028-spawner-stays-the-only-owner-of-agent-steps.md) | Spawner stays the only owner of agent steps; claude and gh are cli_session credentials whose home reaches exec through env | design | platform | accepted | yes | 2026-12-14 |
| [D-0029](D-0029-config-host-json-is-the-one-host-facts-file.md) | config/host.json is the one host-facts file; chassis.json services[].config is a view over it | design | platform | accepted | yes | 2026-12-14 |
| [D-0030](D-0030-the-leases-table-has-no-foreign-key-to-projects.md) | The leases table has no foreign key to projects(slug) and gains lease_extend() | design | platform | accepted | yes | 2026-12-14 |
| [D-0031](D-0031-scoped-pocketbase-tokens-are-declared-absent.md) | Scoped PocketBase tokens are declared absent until verified; ctx.pb stays superuser | design | platform | accepted | — | 2026-12-14 |
| [D-0032](D-0032-not-building-a-payments-brick-now.md) | Not building a payments brick now | rejection | platform | rejected | — | — |
| [D-0033](D-0033-not-building-a-generic-blog-cms-brick-now.md) | Not building a generic blog/CMS brick now | rejection | platform | rejected | — | — |
| [D-0034](D-0034-not-building-a-pwa-brick-now.md) | Not building a PWA brick now | rejection | platform | rejected | — | — |
| [D-0035](D-0035-mcp-servers-are-not-an-internal-mechanism.md) | MCP servers are not an internal mechanism of the factory | rejection | platform | rejected | — | — |
| [D-0036](D-0036-not-building-per-pr-preview-environments-now.md) | Not building per-PR preview environments now | rejection | platform | rejected | — | — |
| [D-0037](D-0037-not-building-visual-regression-in-ci-now.md) | Not building visual regression in CI now | rejection | platform | rejected | — | — |
| [D-0038](D-0038-not-generating-admin-tables-or-crud-screens.md) | Not generating admin tables or CRUD screens | rejection | platform | rejected | — | — |
| [D-0039](D-0039-no-fourth-stack-family-before-social-f5.md) | No fourth stack family before social F5 | rejection | platform | rejected | — | — |
| [D-0040](D-0040-no-per-client-branding-of-the-shared-identity.md) | No per-client branding of the shared identity plane | rejection | platform | rejected | — | — |
| [D-0041](D-0041-no-search-service.md) | No search service | rejection | platform | rejected | — | — |
| [D-0042](D-0042-production-identifiers-are-never-renamed.md) | Production identifiers are never renamed by a platform change | rejection | platform | rejected | — | — |
| [D-0043](D-0043-no-gin-index-on-events-payloads-before.md) | No GIN index on events payloads before the registry unifies keys | rejection | platform | rejected | — | — |
| [D-0044](D-0044-no-factories-registry-row-before-a-second-host.md) | No factories registry row before a second host exists | rejection | platform | rejected | — | — |
| [D-0045](D-0045-no-theme-generator-from-a-brief-dtcg-export.md) | No theme generator from a brief, DTCG export or LLM translation pipeline this quarter | rejection | platform | rejected | — | — |
| [D-0046](D-0046-no-move-to-kubernetes-or-nomad.md) | No move to Kubernetes or Nomad | rejection | platform | rejected | — | — |
| [D-0047](D-0047-project-apps-are-published-to-cloudflare-coolify.md) | Project apps are published to Cloudflare; Coolify stops building and serving them | policy | platform | accepted | yes | 2026-12-12 |
| [D-0048](D-0048-state-stays-on-the-host-pocketbase-service.md) | State stays on the host: PocketBase, service databases and the chassis services do not move | recommendation | platform | proposed | yes | — |
| [D-0049](D-0049-one-worker-with-static-assets-per-app-not-pages.md) | One Worker with static assets per app, not Pages; brotea.dev becomes a Cloudflare zone | design | platform | proposed | yes | — |
| [D-0050](D-0050-ci-builds-once-and-holds-no-cloudflare.md) | CI builds once and holds no Cloudflare credential; the host's deploy connector uploads the artifact | policy | platform | proposed | yes | — |
| [D-0051](D-0051-templates-2-0-0-the-composer-owns-the-workers.md) | Templates 2.0.0: the composer owns the Workers configuration and the Dockerfile leaves the Cloudflare stacks | design | platform | proposed | yes | — |
| [D-0052](D-0052-the-server-stack-runs-on-the-cloudflare-adapter.md) | The server stack runs on the Cloudflare adapter over HTTPS; an app that needs a database socket stays on the host | design | platform | proposed | yes | — |
| [D-0053](D-0053-the-single-host-envelope-is-amended-cloudflare.md) | The single-host envelope is amended: Cloudflare is an external runtime for stateless app code, not a second host | policy | platform | proposed | — | — |
| [D-0054](D-0054-every-pull-request-gets-a-preview-deployment.md) | Every pull request gets a preview deployment that the ship step verifies before the merge | design | platform | proposed | yes | — |
| [D-0055](D-0055-a-new-project-is-born-with-sign.md) | A new project is born with sign-in and the project chat, not with the public requirements form | policy | platform | accepted | yes | 2026-12-12 |
| [D-0056](D-0056-a-feature-is-a-leaf-of-the-project-chat.md) | A feature is a leaf of the project chat only through a chat block in its manifest, at schema 2 | design | platform | proposed | yes | — |
| [D-0057](D-0057-the-identifiers-of-the-chat-contract-are-english.md) | The identifiers of the chat contract are English, and the proposal's Spanish terms are the copy | design | platform | proposed | yes | — |
| [D-0058](D-0058-a-new-project-is-born-with-the-chat-when.md) | A new project is born with the chat when the chat's leaf is promoted to fruit, not when the brick merges | policy | platform | proposed | yes | — |
| [D-0059](D-0059-until-the-chassis-ledger-exists-a-receipt.md) | Until the chassis ledger exists, a receipt is a row in the project's own PocketBase, written by the chat | design | platform | proposed | yes | — |
| [D-0060](D-0060-until-jev-exists-the-router-compares-what-was.md) | Until Jev exists, the router compares what was typed with the sentences each leaf declared, in the page | design | platform | proposed | yes | — |
| [D-0061](D-0061-a-leaf-that-requires-consent-is-not-offered.md) | A leaf that requires consent is not offered until something can check consent | policy | platform | proposed | yes | — |
| [D-0062](D-0062-a-request-planted-in-the-chat-becomes-a-proposed.md) | A request planted in the chat becomes a proposed feature of the project, as one asked for by WhatsApp does | policy | platform | proposed | yes | — |
| [D-0063](D-0063-the-project-admin-is-named-in-the-order-that.md) | The project's admin is named in the order that creates the project, and staff administer it until somebody is | policy | platform | proposed | yes | — |
