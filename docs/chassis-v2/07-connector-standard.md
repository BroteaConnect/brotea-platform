# C4 — the connector standard

Date: 2026-10-14. Input: 00–06, the verified facts of the ten integrations
(Coolify, Uptime Kuma/Umami/GlitchTip, Supabase Auth, PocketBase, Twilio
WhatsApp, Brevo, Telegram, GitHub, the model providers, the social networks),
three competing candidate standards scored by three judges, one synthesis
and one completeness critique. Status: **baseline proposal**, filed under
FR-CON-01..04 and IR-01 of 06. Sits beside C1 (feature ↔ service), C2
(lockfile) and C3 (factory) in `docs/feature-service-contract.md`.

Every claim about today's code carries a repository path; design is marked
as such. Nothing under `core/`, `connectors/`, `credentials.json` or
`plans/` exists in the tree yet.

## 0. One sentence

A connector is `{manifest, auth, ops, inbound, health}`: a closed-key
manifest, credentials it names but never reads, operations that return a
tri-state Outcome and never throw, an inbound that is verified and durably
deduplicated before anything runs (or declared `stream`, `poll` or `none`),
and one health operation. The kernel wrapper owns everything the ten
integrations re-implement today — the secret envelope, the per-op capability
check, the lease, timeout, retry classes and provider back-off, the
idempotency key, provider-code mapping from data, resolution of an
`unknown`, redaction and the single ledger row per write — so an adapter is
about a hundred lines of wire translation, and a new system is one directory,
one `credentials.json` entry and one `chassis.json` entry in a PR under 300
lines. Every legacy script keeps its stdout contract while its connector is
`shim`; a differential proof over recorded fixtures promotes it to `live`;
nothing in production is renamed.

## 1. Why this shape (what the extraction found)

Across the ten integrations the same seven defects repeat, each with a
production incident or a silent hole behind it:

| Defect | Where it bites today |
|---|---|
| Many clients, one token, several stdout parsers | seven Coolify `fetch` clients and four parsers of `HTTP nnn` (`scripts/coolify-api.mjs:18-29`, `stamp-and-deploy.mjs:50-57`, `poll-deployment.mjs:32-35`, `measure-fleet.mjs:111-113`, `delete-project.sh:49`) |
| Credentials read ad hoc, invisible to any capability layer | eleven `^KEY=` readers beside `scripts/lib/project-env.mjs`; `backup-chassis.mjs:59-63` sends `Bearer undefined` when the env is missing |
| Success inferred from exit codes or a 2xx | a deploy with no deployment uuid exits 0 as stamped (`stamp-and-deploy.mjs:131-141`); a 2xx without JSON resolves as a sent WhatsApp (`whatsapp/src/transports/twilio.js:70-72`) |
| `find`/`remove` answer "absent" on auth or transport failure | revoked tokens become orphans (`deprovision-services.mjs:59-73`; `.catch(() => [])` in `pb-hooks.mjs:129-131`) |
| Idempotency and dedupe in process memory | Twilio `MessageSid` in a `Set` (`whatsapp/src/handle.js:71, 533-541`); Kuma duplicates when `monitorList` is late (`kuma-monitor.mjs:42-45`) |
| No ledger row for most writes to the world | provisioning, identity grants, fleet sweeps, deploy outcomes and notifications leave nothing (`provision-services.mjs`, `auth-grant.mjs`, `fleet-sync.mjs`; `notification.sent` exists only in prose) |
| Side channels with no declared owner | `docker exec coolify-db psql` for `is_buildtime` (`provision-services.mjs:114`), `docker restart` on Coolify-managed containers (`pb-hooks.mjs:248-250`) |

Three standards were designed against these facts: a minimal contract, a
capability-first one, and a typed-resource lifecycle. The minimal contract
won on simplicity, migration cost and testability; the other two were
grafted in where the judges required it (per-op capability refusal, the
`errors` block as data, the durable dedupe index, declared resolution of
`unknown`, instance-keyed resources, the state audit). The completeness
critique then found five blocking gaps and a list of contradictions with 04
and 06; §16 records each resolution as a decision.

## 2. Concepts

1. **Connector** — `connectors/<name>/` with exactly `connector.json`,
   `adapter.mjs`, `fake.mjs`, `fixtures/`, `shadow.test.mjs` while `status:
   shim`, and `transport.mjs` only for a transport that is neither HTTP nor a
   child process (socket.io for Kuma). Adding one changes nothing under
   `core/`.
2. **Manifest** — closed key set at every level; an unknown key is a refusal
   (`cli/brotea.mjs:167-180` rule). Every optional part is present as `null`,
   `[]` or `{}`.
3. **Auth** — the manifest names credentials and their key shapes;
   `credentials.json` locates them; the kernel reads them once through the
   `SecretStore` port and hands values to the adapter as `ctx.secrets`. The
   adapter never touches `process.env`, `~/.config`, `/etc` or `argv`.
4. **Ops** — `(input, io) → Promise<Outcome>`, in three classes: `ReadOp`,
   `WriteOp` (declares idempotency key, reversibility, blast radius, lease,
   retry class, resolution of `unknown`, settlement, emitted event) and
   `MeteredOp` (billable, non-mutating: model calls, transcription, a test
   send). Resources are ops with a declared key and outputs.
5. **Inbound** — `webhook | stream | poll | none`. A webhook or a stream
   runs `verify → parse → durable insert → route → ack` before any handler.
6. **Health** — one read op; `scripts/chassis-check.mjs` reports `PASS |
   FAIL | BLOCKED <name>` and runs the state audit beside it.

The **wrapper** (`core/connector/connect.mjs`) is the kernel's: capability
check, lease check, idempotency key, `once`, timeout, retry and provider
back-off, error mapping, redaction and secret-field stripping, the ledger
row with `caused_by`/`run_id`/`actor`, resolution and settlement
bookkeeping.

## 3. Layout

```
core/connector/              # kernel half: node: builtins only; CI asserts "dependencies": {}
  manifest.mjs               # loadManifest, capabilityRefs, resourceOps, mergeConfig
  outcome.mjs                # done/failed/unknown, FAIL_CODES, BLOCKING_CODES, FailureClass map, verdictOf
  connect.mjs                # connect(), wrap()
  inbound.mjs                # receive() for webhook and stream
  poll.mjs                   # pollUntil()
  converge.mjs               # diff → write → read back → probe singly → refused[], with a concurrency token
  redact.mjs                 # redactor(values, patterns) + stripSecretFields(paths)
  replay.mjs                 # replayFetch, replayExec, recordingFetch, recordingExec
  reducers.mjs               # resources, unresolved, unsettled, drift, budget
  events.mjs                 # registry FRAGMENT loaded by core/ledger prepare() (never a parallel list)
  contract.mjs               # contractTests(dir)
connectors/<name>/
  connector.json  adapter.mjs  fake.mjs  fixtures/<op>.<case>.json  [transport.mjs]  [shadow.test.mjs]
credentials.json             # names, locations, auth model, consumers, readable_by, produced_by; never values
config/host.json             # the ONE host-facts file (06 FR-CMP-09); chassis.json services[].config is a view over it
schema/v2-01-connectors.sql  # leases, lease_acquire(), lease_extend(), events_inbound_dedupe, registry columns
scripts/connector.mjs        # the CLI face: <name> <op> [--arg v] [--input @file] [--fake|--plan] [--record <case>] [--resolve <id>] [--reveal]
scripts/chassis-check.mjs    # health + state audit; jobs/connector-audit.mjs schedules it nightly
scripts/lib/secret-store.mjs # SecretStore over project-env.mjs + credentials.json (read, list, write, rotate)
scripts/lib/leases.mjs       # Leases over lease_acquire()/lease_extend()
scripts/lib/instances.mjs    # instanceOf(lock, slug, service), sharedBy(lockfiles, service, instance) — pure
scripts/lib/guard-shapes.mjs # credentials.json + manifests → deny paths + Bash shapes (generated, diffed in CI)
```

A connector that needs a library (`socket.io-client`, `nodemailer`,
`@anthropic-ai/sdk`, `viem`) lists it in `deps` and imports it only inside
its own directory. `core/` stays at zero dependencies.

## 4. The manifest — `connectors/<name>/connector.json`

Top-level keys, closed, all required:

```json
{
  "name": "<dir name; ^[a-z][a-z0-9-]*$; = chassis.json services[].name = C1 services[].name>",
  "kind": "deploy | observability | identity | project_db | messaging | email | human | code_host | model | publishing | chain",
  "version": "<semver; bytes ⇒ bump; version-gate covers connectors/>",
  "status": "shim | live",
  "arg": "slug | instance | sender | topic | repo | null",
  "credentials": [ { "name": "<credentials.json key; may contain {arg}>", "keys": ["KEY"], "optional": ["KEY"], "shapes": { "KEY": "<ERE> | null" } } ],
  "caps": [ "<side-channel refs: docker.exec(coolify-db), docker.exec(app), cli.exec(gh)>" ],
  "uses": [ "<connector names this adapter composes>" ],
  "deps": [ "<npm packages the adapter imports>" ],
  "config": { "<UPPER_KEY>": "<default string> | null" },
  "limits": { "<name>": { "window_s": 86400, "max": 100, "scope": "account | connector | arg" } },
  "errors": { "<http:NNN | http:4xx | http:5xx | http:2xx+empty | provider:<code>>": { "code": "<FailCode>", "reason": "<declared reason> | null" } },
  "ops": { "<op_name>": "<ReadOp | WriteOp | MeteredOp>" },
  "resources": { "<resource>": { "key": ["<input field>"], "outputs": ["<field>"], "managed": "connector | human", "ensure": "<op>", "find": "<op>", "list": "<op> | null", "remove": "<op> | null", "archive": "<op> | null", "registry": { "table": "<platform table>", "columns": { "<col>": "ids[0] | input.<f> | value.<f>" } } | null } },
  "policies": { "<name>": { "file": "config/<x>.json", "read": "<op>", "diff": "<pure fn name>" } },
  "inbound": { "mode": "webhook", "host": "<file or repo that receives>", "verify": "hmac-sha1 | hmac-sha256 | token | query-secret | trusted", "allowlist": "<named condition> | null", "legacy": { "sunset": "YYYY-MM-DD" } | null, "dedupe": ["<field>"], "kinds": ["message", "status"] }
             | { "mode": "stream", "host": "<file>", "verify": "trusted", "allowlist": "<named condition>", "dedupe": ["update_id"], "kinds": ["message", "callback_query"] }
             | { "mode": "poll", "ops": ["<op>"] }
             | { "mode": "none" },
  "health": { "op": "<read op>" }
}
```

Op shapes, closed:

```json
"ReadOp":    { "mutates": false, "timeout_ms": 20000, "retry": { "on": ["unreachable", "timeout", "rate_limited", "provider_error"], "backoff_ms": [1000, 5000] },
               "poll": null | { "every_ms": 10000, "budget_ms": 900000, "terminal": ["finished", "failed", "cancelled"] },
               "secret_fields": [], "reasons": [] }
"WriteOp":   { "mutates": true, "key": ["<input fields>"], "once": false, "reversible": true, "blast": "project | fleet | external",
               "lease": "<input field> | instance | platform | [\"<field>\", \"platform:<name>\"] | null",
               "emits": { "done": "connector.op_finished | <registered type>", "failed": "<registered type> | null" },
               "payload_from": { "<event key>": "input.<f> | value.<f> | ctx.by_user" },
               "produces": ["<credential name>"], "consumes_secret": ["<credential name>"], "secret_fields": [],
               "timeout_ms": 20000, "retry": { "on": ["rate_limited", "provider_error", "unreachable"], "backoff_ms": [1000, 5000] },
               "resolve": { "by": "poll | inbound | none", "name": "<read op | inbound kind> | null", "within_s": 3600 },
               "settle": { "by": "inbound", "kind": "status", "terminal": ["delivered", "read", "failed", "undelivered"], "within_s": 86400 } | null,
               "reasons": ["<declared reason>"] }
"MeteredOp": { "mutates": false, "metered": true, "key": ["<input fields>"], "emits": "llm.called | <registered type>", "usage_from": "value.usage",
               "secret_fields": [], "timeout_ms": 60000, "retry": { "on": ["rate_limited", "provider_error"], "backoff_ms": [2000] }, "reasons": [] }
```

Rules the loader enforces (`loadManifest` → `Refusal('connector.unknown_key'
| 'connector.invalid' | 'connector.ref' | 'connector.lease_required' |
'connector.config_missing' | 'connector.legacy_required')`):

- `name` = directory; unknown keys anywhere refuse; a `WriteOp` without
  `key` refuses; `retry.backoff_ms.length ≤ 2` (attempts ≤ 3, CLAUDE.md's
  three-retry rule); `retry.on ⊆ FAIL_CODES`.
- op names are `snake_case` (`ensure_project`, `find_sent`); every op named by
  `resources`, `inbound.ops`, `health.op`, `resolve.name` and `policies.read`
  exists; `ensure` and `find` are required; `list`, `remove`, `archive` may
  be `null` (declared holes, reported `NOTE`), except for `managed: human`
  resources where they are not holes (§10).
- `lease` is required (not `null`) when `reversible: false`, or `blast:
  'fleet'`, or `emits.done ∈ {service.provisioned, service.deprovisioned,
  deploy.stamped}`, or the connector's `caps` contain a `docker.exec(…)`
  ref. `lease: null` is legal only for reads, metered ops, human-channel
  sends (`blast: 'external'`, reversible) and keyed fan-outs that run under
  the caller's lease. `lease: "instance"` resolves the project to its
  instance through `instances.mjs` (shared PocketBase, §10). An array lists
  leases acquired in order and released in reverse.
- `credentials[].name` exists in `credentials.json`; `shapes` names every
  key (`null` = "no shape exists"); every non-null shape is present verbatim
  in `.github/secret-patterns.txt`.
- capability refs: `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9_]*)*(\([A-Za-z0-9._/-]+\))?$`.
  The first segment is the connector name; the op is `snake_case`; the arg is
  a project slug, an instance name, a sender id, a topic key or `owner/repo`.
  This widens 04 §2.5's grammar (recorded in §16).
- `inbound.verify: "query-secret"` refuses unless `legacy.sunset` is set;
  `"trusted"` refuses unless `allowlist` names the condition (the bot's
  `authGate`, `bot/src/middleware/auth.js:6-25`). `chassis-check` counts the
  sunsets down and reports a passed one as `FAIL`.
- `config` values are strings or `null`; `null` means **required from
  `config/host.json`** through `chassis.json services[].config`
  (`mergeConfig` → `Refusal('connector.config_missing')`). Host facts are
  `null` in every committed manifest: Coolify base URL and server uuid,
  domain suffix, the public URL of the WhatsApp host, GlitchTip org/team,
  the Kuma notification name, department topic ids. A brick's `env[].default`
  that matches a connector config key must reference it (`{"from_config":
  "umami.SCRIPT_URL"}`), never carry the literal (closes the
  `analytics.brotea.dev` literal in `feature-templates/analytics/feature.json:14`).
- `errors` keys are `http:<status>`, `http:4xx|5xx`, `http:2xx+empty` or
  `provider:<code>`; every `reason` named in `errors` appears in at least one
  op's `reasons`; the contract test demands one fixture per entry.
- `status: "live"` requires non-empty `fixtures/` and a green
  `shadow.test.mjs` when a legacy script is named in the migration table; a
  manifest with empty `ops` is legal only while `shim` (so the C1 binding
  gate can be green from PR 0 with stub manifests for the four provisioners
  that exist).

Capability refs derive from the manifest: `<name>.<op>(<arg>)` for every
op. `credentials.json#capabilities` has two blocks: `kernel` (hand-written:
`db.read`, `db.write`, `fs.write`, `secrets.read`, `judge`) and `connectors`
(generated by `node scripts/connector.mjs caps --emit`; the generator diffs
only its block).

## 5. The adapter interface

```js
// core/connector/outcome.mjs
/** @typedef {'not_configured'|'unauthenticated'|'forbidden'|'not_found'|'conflict'|'invalid'|'rate_limited'|'rejected'|'provider_error'|'unreachable'|'timeout'} FailCode */
/** @typedef {'timeout'|'reset'|'no_body'} UnknownCode */
/** @typedef {'limit_wait'|'auth_expired'|'infra_transient'|'timeout'|'genuine_fault'|'other_unclear'} FailureClass */   // 04 §1.4, shared with the runner and the judge
/** @typedef {'created'|'exists'|'updated'|'noop'|'removed'|'absent'|'stopped'|'paused'|'applied'|'planned'} State */
/**
 * @typedef {{ outcome: 'done',    value: object, state: State|null, ids: string[], evidence: object }
 *         | { outcome: 'failed',  code: FailCode, class: FailureClass, reason: string|null, provider_code: string|null, text: string,
 *                                 retryable: boolean, retry_after_ms: number|null, ids: string[] }        // ids = delivered before the failure (partial_delivery)
 *         | { outcome: 'unknown', code: UnknownCode, text: string, evidence: object }} Outcome
 */
export const FAIL_CODES, UNKNOWN_CODES, STATES;
export const BLOCKING_CODES = ['not_configured', 'unauthenticated', 'unreachable'];   // + rate_limited when retry_after exceeds the budget
export function done(value, { state, ids, evidence } = {}) {}
export function failed(code, text, { reason, provider_code, retryable, retry_after_ms, ids } = {}) {}   // class derived from code (+ reason auth_expired)
export function unknown(code, text) {}
export function mapError(manifest, { status, provider_code, text, retry_after_ms, empty_body }) {}       // data first, default table second
export function fromError(e, { mutates }) {}      // pre-send → failed('unreachable'); read timeout → failed('timeout'); write timeout/reset → unknown
export function verdictOf(outcome) {}
//   done → PASS (state ∈ {noop, exists, absent, planned} → NOTE)
//   failed with code ∈ BLOCKING_CODES → BLOCKED {blocked_by: '<connector>.<credential|host>'}      (04 §4.1: the environment's fault)
//   failed otherwise → FAIL;  unknown → FAIL with the resolve plan as evidence
//   Refusal capability.*|capability.unreadable|lease.denied|lease.unavailable|connector.config_missing → BLOCKED

// connectors/<name>/adapter.mjs
/**
 * @typedef {object} AdapterCtx
 * @property {Record<string, Record<string,string>|null>} secrets   by credential name; optional keys may be absent
 * @property {string|null} arg
 * @property {Record<string,string>} config                         merged with host.json; no null left
 * @property {(raw) => Outcome} fail                                mapError bound to this manifest — the only way to build a `failed`
 * @property {() => Date} now
 * @property {(line: string) => void} log                           English; redacted and secret-stripped by the wrapper
 * @property {(name: string) => Promise<Connector>} connector       only names in manifest.uses
 * @property {object=} transport                                    present only when transport.mjs exists
 */
/** @typedef {{ fetch: typeof fetch,
 *              exec: (cmd: string, argv: string[], opts?: {stdin?: string, timeout_ms?: number, env?: Record<string,string>}) => Promise<{code, stdout, stderr}> }} Io */
//   fetch carries the op's timeout; exec is granted only for commands in caps[] with fixed argv, never a shell;
//   env is built by the wrapper from credentials with location cli_session (HOME or GH_CONFIG_DIR only) so the envelope stays scrubbed
/** @typedef {(input: object, io: Io) => Promise<Outcome>} Op */
/** @typedef {{ url, method, headers, raw, form: object|null, json: object|null }} InboundRequest */
/** @typedef {{ external_id: string, kind: string, subject: {kind: 'contact'|'message'|'resource'|'project'|'feature', id: string}|null, at: string|null, payload: object }} InboundMessage */
//   a contact subject id is sha256(phone|email); the raw identifier never reaches the ledger
/** @typedef {{ ops: Record<string, Op>, inbound: { verify(req, cfg): {ok, reason?}, parse(req): InboundMessage } | null }} Adapter */
export function createAdapter(ctx) {}
export function createFakeAdapter(seed) {}   // fake.mjs: in-memory, deterministic, passes the lifecycle test, records `calls`

// core/connector/connect.mjs
/** @typedef {{ read(credential, keys), list(pattern), write(credential, values), rotate(credential) }} SecretStore */
//   write/rotate are callable only by the wrapper, after a `done` of an op that declares `produces`
/** @typedef {{ insert(row): Promise<number|Refusal>, query(sql, params) }} LedgerSink */   // insert returns Refusal('event.duplicate') on the dedupe index
/** @typedef {{ acquire(slug, holder, ttl_s, reason), extend(slug, holder, ttl_s), release(slug, holder) }} Leases */
export async function connect(name, {
  secrets, ledger, leases, host, caps, fetch, exec, clock, sleep, log,
  arg = null, adapter = 'live', mode = 'live' | 'plan', root,
  holder, lease = null,                  // lease: {slug, holder} when the RUNNER already holds it for the step (04 I-R2)
  caused_by = null, run_id = null, actor, by_user = null,
}) {}
//   → Connector | Refusal('capability.missing', {name}) | Refusal('capability.unreadable', {name})   (BLOCKED, the adapter is not built)
export function wrap(cx, opName, fn) {}

// core/connector/inbound.mjs
export async function receive(connector, req, { ledger, route }) {}
//   → {accepted: true, message, event_id, by_user?} | {accepted: false, reason: 'signature'|'duplicate'|'invalid'|'too_large'|'unrouted', event_id}
// core/connector/poll.mjs       export async function pollUntil(connector, opName, input, { clock, sleep }) {}
// core/connector/converge.mjs   export async function converge({ read, write, wanted, token = 'etag' | 'readback', probe = true }) {}
//   → { applied, refused: [{key, why}], state: 'updated'|'noop' } | failed('conflict', reason: 'concurrent_write')
// core/connector/reducers.mjs
export const reducers = { resources(rows), unresolved(rows, {now}), unsettled(rows, {now}), drift(rows, found), budget(rows, limit, arg) };
```

### The wrapper, as rules (the reference implementation is `connect.mjs`)

1. **Capability.** The op is granted when `cx.caps === '*'` (a service that
   owns its credential file at boot) or the grant list names
   `<name>.<op>(<arg>)` or `<name>.*(<arg>)`; otherwise
   `Refusal('capability.missing')` by name. One credential never grants every
   verb.
2. **Mode.** In `plan` mode every mutating op returns `done({would: request},
   {state: 'planned'})` without IO and emits `connector.op_planned`; this is
   what `run-jobs --dry-run`, `fleet-sync --dry-run` and `--no-merge` map to.
3. **Key and once.** `key_sha = sha256(JSON of the key fields)`; `once: true`
   answers `done({prior_event_id}, {state: 'noop'})` on a repeat key unless
   `input.again`.
4. **Lease.** If the op requires a lease and `cx.lease` names a held lease for
   the same slug (the runner's), the wrapper **checks** it and neither
   acquires nor releases. If none is held, the wrapper acquires with its own
   holder `connector:<name>:<pid>` and a TTL of `(backoff.length + 1) ×
   timeout_ms + Σ backoff_ms + RATE_WAIT_MAX_MS + 30 s`, extends it on every
   attempt, and releases in `finally`. `lease: "instance"` and array leases
   are resolved before acquisition; a denial is `Refusal('lease.denied')` →
   BLOCKED and deferred, never a failure; no port → `lease.unavailable`.
5. **Attempts.** A thrown error becomes an Outcome through `fromError`. A
   `failed('rate_limited')` with a provider `retry_after_ms ≤ 10 s` is waited
   out without spending an attempt; longer waits are returned with `class:
   limit_wait` and the unbounded `retry_after_ms` so the runner sets
   `run_after` (04 I-R4). Only a `failed` whose code is in `retry.on` is
   retried, at most three attempts. **An `unknown` is never retried.**
6. **Budget.** Before a metered or `blast: external` op the wrapper consults
   `reducers.budget(rows, limit, arg)` for every declared `limits` entry and
   returns `failed('rate_limited', reason: 'budget', retry_after_ms)` before
   the call. Text caps in `config` apply `truncate | reject` as declared.
7. **Secrets out.** After the op, `secret_fields` paths are stripped from
   `evidence`, the event, the log and the CLI's JSON line (kept only in the
   in-process return value); `--reveal` on the CLI prints them and emits
   `secret.revealed {op, by_user}`. If the op declares `produces`, the wrapper
   calls `SecretStore.write` after `done` and emits `secret.created |
   secret.rotated {name, consumers[]}`; `consumes_secret` adds the target
   system to that credential's consumers.
8. **Ledger row.** For a mutating or metered op the wrapper writes exactly one
   row through `LedgerSink` with the registry type from `emits`
   (`emits.failed` on failure, `connector.op_finished` when null), the
   required keys filled from `payload_from`, and the kernel columns `actor`,
   `subject`, `caused_by`, `run_id`. A type that requires `by_user` and a
   context without one is `Refusal('connector.attribution_required')`. The
   payload passes the same `prepare()` screen as every other event.
9. **Resolution and settlement.** An `unknown` is recorded with its `resolve`
   plan; the resolver (nightly job, CLI `--resolve`, or an inbound whose
   `route()` returns `{resolves: event_id}`) emits `connector.resolved`. A
   `done` with a `settle` declaration is matched later by an inbound of that
   `kind` on the same subject and `connector.settled {event_id, state}` is
   emitted; `reducers.unsettled` lists sends past `within_s` with no terminal
   status (Twilio 63016 and Brevo bounces arrive after a 2xx).
10. **Verdict.** `verdictOf` maps as in §5's typedef; exit codes of the CLI are
    evidence, the JSON line is the verdict.

## 6. Auth and secrets

**One root.** `credentials.json`, names only, closed keys per entry:

```json
"<name>": { "location": "env_file | service_env | process_env | keyring | cli_session",
            "path": "<file or home dir> | null", "auth": "bearer | basic | login_token | pat | bot_token | api_key | cli_session | smtp | socket_login | query_secret | signing_key | none",
            "keys": ["…"], "scopes": ["…"] | null, "readable_by": ["root", "ubuntu", "<service>"],
            "consumers": ["…"], "produced_by": "<connector>.<op> | null", "status": "active | dead | unused",
            "rotate_days": 90 | null, "last_rotated": "YYYY-MM-DD | null" }
```

- `process_env` is a migration target that exists because `COOLIFY_API_TOKEN`
  and the bot token live in the shell today (`docs/platform.md:3-5`).
- `cli_session` covers `gh` and `claude`: `path` is the home directory; the
  wrapper passes only `HOME` or `GH_CONFIG_DIR` to `exec` for those commands.
  `chassis-check` reports a failed `github.health` (`gh auth status`) as
  `BLOCKED: github_factory`, never silence; `scopes` lets `github.retire_repo`
  be BLOCKED by name before it runs (today the missing `delete_repo` scope is
  found at delete time, `scripts/delete-project.sh:10-13`).
- `readable_by`: a credential the process user cannot read is
  `Refusal('capability.unreadable')` → BLOCKED. The only sudo path is a
  fixed-argv `sudo -n node scripts/connector.mjs …` allow-listed in sudoers for
  the health and record ops of root-owned `service_env` files (replaces
  `sudo -n node --env-file … -e` in `scripts/estate-gates/lib.mjs:153-159`);
  recorded as a decision.
- `consumers` must be complete: every `env_file` entry has the nightly
  tarball as a consumer; every value copied into a Coolify env or a Supabase
  project lists that app or project; `consumes_secret` on ops derives the
  rest. `brotea secret rotate` is a later PR that reads this list.
- A credential can have one `location` per **process class**: a second home
  is a second entry with the same keys and `produced_by: "copy of <name>"`,
  so Telegram's four homes and Twilio's two are visible instead of implied.

**The SecretStore adapter** (`scripts/lib/secret-store.mjs`): `env_file` and
`service_env` → `readEnvFile(path)` in LITERAL mode
(`scripts/lib/project-env.mjs:16-31, 88-91`); `process_env` → `process.env`;
`cli_session` → `{}` plus the home path; `write` creates or replaces a file
with mode 0600 and never logs a value; `list('pb-{slug}')` returns the slugs
with a file.

**Envelope.** `connect()` resolves each `credentials[]` entry (substituting
`{arg}`), reads its keys once and hands values as `ctx.secrets[name]`. A key
not in `optional` and absent → `Refusal('capability.missing', {name})`. A key
in `optional` and absent → ops that need it return `failed('not_configured')`
(→ BLOCKED). In a spawned step the kernel has already read the values into
the envelope (04 I-C1); `connect()` then takes them from `BROTEA_SECRETS_*`
and reads no file — the SecretStore inside a child is the envelope itself.

**Side channels** are capabilities with fixed argv and parameters off the
command text: the psql channel is `['exec','-i','coolify-db','psql','-U',
'coolify','-d','coolify','-v','ON_ERROR_STOP=1','-v','uuid=<uuid>']` with
the statement on stdin using `:'uuid'`; the input is validated
(`^[a-z0-9]{24}$`) first; a fixture carries a uuid with a quote. Each channel
carries a version pin in `config` so a host upgrade is reported, not
discovered.

**Redaction.** Exact-value replacement for every secret in the envelope, the
patterns of `.github/secret-patterns.txt` (which the manifests' `shapes`
complete: Twilio, Supabase, Coolify, Anthropic, Groq), phone and e-mail
shapes, and `secret_fields` stripping. A library that reads
`process.env.ANTHROPIC_API_KEY` by itself (`@anthropic-ai/sdk`) is
constructed with the explicit key from `ctx.secrets` and the contract test
runs it under a throwing `process.env` proxy.

**Generated guard.** `scripts/lib/guard-shapes.mjs` derives from
`credentials.json` paths and `caps[]`: `Read` denies for `~/.config/brotea/**`
and `/etc/brotea/**`, Bash shapes for `docker exec coolify-db`, `docker cp`,
raw `curl` against a connector base URL, `gh repo delete` outside
`github.retire_repo`. The generated text is committed and diffed in CI.

## 7. Operations, idempotency and outcomes

- Every op returns an `Outcome` and never throws across the port; provider
  errors are mapped from `manifest.errors` through `ctx.fail()`, never in
  adapter code (retires the five-digit-code regexes of `whatsapp/src/handle.js:61`,
  `tools.js:63`, `progress.js:53`). `http:2xx+empty` is declarable so Coolify's
  deterministic empty 422 is a `failed`, while an undeclared empty 2xx on a
  write is `unknown('no_body')`.
- Mutating ops declare `key`: `coolify.deploy` → `[slug, sha]`;
  `twilio-whatsapp.send` → `[to, purpose, body_sha256]`; `telegram.send` →
  `[topic, kind, body_sha256]`; `github.ensure_pr` → `[repo, head]`;
  `umami.ensure_website` → `[domain]`; `uptime-kuma.ensure_monitor` → `[url]`.
- `failed` carries `class` (derived: `rate_limited`/`retry_after` →
  `limit_wait`; `unauthenticated` with reason `auth_expired` →
  `auth_expired`; `unreachable`/`provider_error`/write `timeout` →
  `infra_transient`; `invalid`/`rejected`/`conflict`/`forbidden`/`not_found`
  → `genuine_fault`), and `ids` for what was delivered before the failure
  (chunked WhatsApp sends).
- `find` and `remove` never answer `absent` on a transport or auth failure.
- Writes that answer 2xx and store nothing use `converge()` with a
  concurrency token (ETag or read-back equality of untouched keys) and ship a
  `readback_mismatch` fixture → `failed('rejected', reason: 'not_persisted')`;
  a lost update is `failed('conflict', reason: 'concurrent_write')`. Fleet-wide
  shared objects (`uri_allow_list`, `app_metadata.brotea`) are converged under
  an ordered lease pair `["slug", "platform:supabase-auth"]`.
- Fan-out ops return per-member outcomes and one event with the list; a
  member not `done` is `identity.partial`-style, never "logged and continued"
  (`scripts/auth-grant.mjs:88-92` is the case the contract test forbids). A
  fan-out holds the caller's lease; member instance leases are acquired one at
  a time inside the loop.
- `MeteredOp`: no lease, no reversibility; one event per call with `usage`
  from `usage_from` and the subject; `verdictOf` treats it as a read.

## 8. Inbound

**`webhook`** — the host (`whatsapp/src/server.js` today; the external
requirements-api for GlitchTip, Brevo and Twilio status) calls
`receive(connector, req, {ledger, route})`, which does, in order:

1. `inbound.verify` — HMAC-SHA1 over `config.PUBLIC_URL + path + sorted form`
   for Twilio (the URL from config, never the `Host` header); HMAC-SHA256 for
   GitHub/Meta-style signatures; `token` for a header secret; `query-secret`
   only with a sunset. A failure → `connector.inbound_rejected {reason:
   'signature'}` (today a 403 emits nothing, `whatsapp/src/server.js:29-31`).
2. `inbound.parse` → `InboundMessage` with `external_id` composed from the
   `dedupe` fields in order (`MessageSid[:MessageStatus]`).
3. **Durable, atomic dedupe**: `ledger.insert` of `connector.inbound_received`
   **before the ack**; the partial unique index `events_inbound_dedupe on
   events ((payload->>'connector'), (payload->>'external_id')) where
   event_type = 'connector.inbound_received'` turns a redelivery into
   `Refusal('event.duplicate')` → `connector.inbound_duplicate`. No new
   table, no window, no in-memory `Set`.
4. `route(message)` — the host's function over the platform DB (phone → contact
   → project; thread id → `topics`; `?project=`); an unroutable message is
   `connector.inbound_rejected {reason: 'unrouted'}`, never silence. A route
   result may carry `{resolves: event_id}` (resolution) or `{settles:
   event_id, state}` (settlement) or `{by_user}` (a human press).
5. acknowledge the provider.

**`stream`** — a long-polling or socket SDK inbound (the bot's grammY
`getUpdates`, `bot/src/bot.js:32`): `receive()` accepts an already-parsed
update, `verify: trusted` with the named `allowlist`, dedupe on `update_id`,
and `route()` returns `{by_user}` so the resulting `control.*` or
`decision.*` row carries `actor='human'` and `by_user`.

**`poll`** — the connector names ops with a `poll` budget; `pollUntil()`
loops until `value.status ∈ terminal` or `budget_ms` → `unknown('timeout')`.
Coolify deployments, GitHub checks by head SHA (`scripts/lib/ship-pr.mjs:21-33`,
kept pure) and PR state are polls; a poll error is `failed`, never "not
merged" or `?`.

**`none`** — Kuma, Umami, Brevo (factory side), Anthropic, Groq. A provider
that acts on an event the factory does not receive (Coolify's auto-deploy on
push to main) is declared `inbound: {mode: none}` plus the nightly
`deployment.unordered` audit (§11).

What C4 does not host: the HTTP servers. `/brevo-webhook`, `/twilio-status`
and `/glitchtip-webhook` live in the external repo; C4 specifies them
(header verification after the sunset, dedupe on the composed `external_id`,
redacted record) and the migration opens the PR there.

## 9. Provisioning lifecycle (the C1 binding)

- A brick declares `services[]` exactly as today
  (`docs/feature-service-contract.md:33-45`). `cli/brotea.mjs list features`
  gains: `name` is a connector directory, `resource ∈ manifest.resources`,
  `from ∈ outputs`, `build: true ⇒ /^PUBLIC_/.test(key)`, and `env[].default`
  never carries a host literal.
- `scripts/provision-services.mjs` keeps its loop and `slugFor`;
  `PROVISIONERS` is built from manifests: a `live` connector runs
  `ops[resources[r].ensure]` in process; a `shim` one runs the legacy
  `sh()` line. Both shapes coexist during migration.
- `ensure` is find-or-create with read-back: `find` → create only when absent
  → `find` again → `value` with every `outputs` field and `state:
  created|exists`; `remove` → `removed|absent`; `archive` → `stopped|paused`.
- Provisioning runs in topological order over `manifest.uses`, then lockfile
  order, under the project lease held by the runner; deprovisioning runs the
  reverse order **before** the `projects` row and the clone go, stops on
  `failed|unknown`, and is idempotent so a re-run finishes the job.
- The wrapper emits `service.provisioned {service, resource, app, instance,
  for[], outcome, state, ids, key_sha}` for every `ensure` — the C1
  obligation no script honours today — and `service.deprovisioned` for every
  `remove`/`archive`.
- A resource with a `registry` block has its row (`topics`, `projects.repo_url`,
  `features.pr_url`, `deployments`) written by the pg adapter **in the same
  transaction** as the `service.provisioned` event (the 04 §4.2 deploy-stamp
  pattern); until that adapter exists the caller writes the row and the event
  carries `registry_row_id`.
- The universal Kuma monitor becomes `chassis.json
  services[uptime-kuma].default_resources: ["monitor"]` — C1's file-less
  feature as data.
- **Deploy verdict.** `coolify.deploy` emits `deploy.stamped`; `finished` from
  `poll_deployment` is evidence only; the composition reads `/version.json`
  and one route per locale and emits `deployment.succeeded {project_id,
  deployment_id, sha, url}` or `deployment.failed {…, reason, log_ref}` (04's
  keys). The nightly audit compares the served commit of every app with the
  last `deploy.stamped` and emits `deployment.unordered {project_id, sha}`.

## 10. Project, instance, shared and human-owned resources

- The resource key is built from the **instance** (`instanceOf`,
  `scripts/lib/hook-drift.mjs:29-32`); the event carries `instance` and
  `for: [<slugs whose lockfile declares it>]`. `remove` of an instance another
  lockfile still declares is `done({state: 'noop'}, reason: 'still_declared')`.
- Ops on a shared instance declare `lease: "instance"`: two projects aliased to
  `pb-inmobiliaria` can each hold their project lease, and only one holds the
  instance lease. The M9 provocation runs this case: two provision runs on
  two projects sharing one instance, one must be denied. (This is the
  structural guard for the 2026-09-06 crash loop, `docs/platform.md:153-156`.)
- `managed: human` resources (the Twilio sender created in the console, the
  Telegram supergroup and department topics, the Kuma notification, the
  GlitchTip org/team, the Brevo IP allowlist): `ensure` is defined as verify
  and answers `exists` or `failed('not_found', reason:
  'human_action_required')` with the console URL in evidence; `remove`/`list`
  may be null without a NOTE; `chassis-check` lists them under "human-owned".
- `policies` (desired-state documents: `config/supabase-auth.json`, the mail
  templates) are not resources; the nightly audit runs `diff(read(), file)`
  per policy and emits `policy.drifted {connector, policy, keys[]}`, which is
  what CI never runs today (`supabase-config.mjs --check`,
  `apply-mail-templates.mjs --check`).

## 11. Events

Every write to the world is one `events` row written by the wrapper through
`LedgerSink`, never by the adapter, with 04's kernel columns (`actor`,
`subject_kind`, `subject_id`, `caused_by`, `run_id`) and the same `prepare()`
screen. `core/connector/events.mjs` is a registry **fragment** that
`core/ledger` loads from PR 0 (warn mode until P1), never a parallel list.
Subject kinds added to 04 §1.2: `connector`, `resource`, `contact`
(hashed). Actor for inbound rows is the host service (`whatsapp`, `bot`,
`chassis`), never a provider name.

| Type | Required | Emitted by |
|---|---|---|
| `connector.op_finished` | `connector, op, outcome, ms` (+ `arg, key_sha, state, code, class, reason, provider_code, ids, lease, attempt, waited_ms, resolve`) | wrapper |
| `connector.op_planned` | `connector, op, key_sha` | wrapper in `plan` mode |
| `service.provisioned` / `service.deprovisioned` | `service, resource, app, instance, outcome` (+ `for[], state, ids, key_sha, mode, registry_row_id`) | wrapper (ensure / remove / archive) |
| `connector.inbound_received` | `connector, external_id, kind` (unique on connector+external_id) | `receive()` |
| `connector.inbound_rejected` / `connector.inbound_duplicate` | `connector, reason` / `connector, external_id` | `receive()` |
| `connector.resolved` / `connector.settled` | `connector, op, event_id, state` | resolver, `receive()` |
| `connector.unresolved` / `connector.unsettled` | `connector, op, event_id, age_s` | nightly reducers |
| `connector.health_checked` | `connector, outcome, ms` | `chassis-check` |
| `resource.drifted` / `resource.orphaned` / `resource.audited` | `connector, resource, instance, diff_keys[]` / `connector, resource, ids[]` / `checked, drifted, orphaned, unreachable[]` | state audit |
| `policy.drifted` | `connector, policy, keys[]` | state audit |
| `deployment.unordered` | `project_id, sha` | state audit |
| `secret.created` / `secret.rotated` / `secret.revealed` | `name, consumers[]` / `name, consumers[]` / `op, by_user` | wrapper, CLI |
| `lease.acquired` / `lease.released` / `lease.denied` | as registered in 04 | `scripts/lib/leases.mjs` |
| `llm.called` | `provider, model, subject, usage{input, output, cache_read, cache_write}, latency_ms` | `MeteredOp` wrapper |

A mutating op may name a registered domain type in `emits` with
`payload_from` supplying its required keys: `coolify.deploy` →
`deploy.stamped`; `telegram.send` → `{done: notification.sent, failed:
notification.failed}`; `supabase-auth.grant|revoke|disable` →
`identity.granted|revoked|disabled {slug, subject_hash, role, by_user}`;
`pocketbase.breakglass_open|close` → `identity.breakglass_opened|closed
{slug, ttl_s, by_user}`.

## 12. Health and the state audit

Per connector, `scripts/chassis-check.mjs`: `connect()` with real secrets →
`BLOCKED <name>: capability.missing|unreadable <credential>`, never a skip;
`ops.health()` → `PASS | FAIL | BLOCKED <name> <code>`; one
`connector.health_checked` row; alert to the alerts topic on FAIL through the
Telegram connector (printed when that one is down).

The **state audit** runs beside it nightly (`jobs/connector-audit.mjs`, a
`_platform` job): for every `services[]` entry of every lockfile and every
`default_resources` entry, `find(key)` with the persisted id →
`resource.drifted`; for every resource with `list`, provider ids no row
declares → `resource.orphaned`; unreachable → BLOCKED by name, never `?`
(`scripts/audit-rules.mjs:101, 104` today); policies → `policy.drifted`;
`read_version` per app → `deployment.unordered`; `reducers.unresolved` and
`unsettled`; `limits` budgets near their ceiling; one `resource.audited` row
per run; NOTE lines for `remove: null`, `list: null`, `resolve.by: none`,
`password_on_argv`, each `query-secret` with its sunset, each platform lease.
It absorbs `jobs/hook-audit.mjs` and `jobs/rule-audit.mjs` as
`pocketbase.check_hooks` and `pocketbase.check_rules` once that connector is
`live`.

## 13. Testing contract

**Three doubles, no network.** (1) `fake.mjs`: in-memory, deterministic,
`calls[]`; used by callers' tests; fake `Leases`, `LedgerSink` and
`SecretStore` ship in `core/connector/`. (2) Replay doubles (`replayFetch`,
`replayExec`, a connector's `createReplayTransport`): the live adapter runs
against recorded fixtures; an unrecorded call throws
`connector.fixture_mismatch`. (3) Fixtures `fixtures/<op>.<case>.json`
(closed keys: `op, case, arg, input, calls[], outcome`), recorded on the
host with `--record <case>`, scrubbed by exact value, by pattern and by
`secret_fields` before writing; a fixture that still carries a secret or PII
shape fails the record step. Captured, never typed.

**The contract test** (`core/connector/contract.test.mjs` →
`contractTests(dir)` over every `connectors/*`, one `node --test` run in CI
beside the pure-logic tests):

- manifest loads; refs resolve; credential names exist; shapes are in
  `.github/secret-patterns.txt`; `deps` importable and absent from `core/`;
  `adapter.mjs` imports only `node:`, `core/connector/*`, its own files and
  its `deps`; no `process.env`, `homedir(`, `readFileSync(…env`, `argv` or a
  literal host domain in `adapter.mjs`.
- **import purity**: `globalThis.fetch`, `net.connect`, `tls.connect`,
  `http(s).request` replaced by throwing functions during `import()` and
  `createAdapter()`; `process.env` is a throwing proxy during construction.
- the fake implements every op and `inbound` (or `null`); lifecycle for
  `managed: connector` resources: `ensure → created`, `ensure → exists` with
  the same `ids`, `find → same value`, `remove → removed`, `remove → absent`,
  `find → failed('not_found')`; `archive → stopped|paused` when declared;
  for `managed: human`: `ensure → exists | not_found/human_action_required`.
- for every fixture: the live adapter under replay doubles produces an
  outcome deep-equal to the recorded one; every mutating op has `done`,
  `failed`, `unknown.timeout`; every `errors` entry and declared `reason`
  has a case; every `updated`-capable op has `readback_mismatch` and
  `concurrent_write`; `find`/`remove` have `transport_failure` (→ `failed`,
  never `absent`); side-channel ops have `quoted_input`; webhook connectors
  have `verify.documented_vector`, `verify.tampered`, `parse.recorded`,
  `receive.duplicate` (two inserts, one `event.duplicate`); stream connectors
  have `receive.by_user`.
- the wrapper over the fake: `once → noop`; `unknown` never retried;
  `rate_limited` retried per `backoff_ms`; `retry_after_ms` waits without an
  attempt; ungranted op → `capability.missing`; op inside a held lease
  neither acquires nor releases; op without a held lease acquires and
  releases; two concurrent calls on one slug → one acquires; two projects on
  one shared instance → one `lease.denied`; a required credential absent →
  `capability.missing`; `secret_fields` absent from the event and the log;
  `produces` → one `SecretStore.write` and one `secret.created`; a `settle`
  declaration followed by a terminal inbound → `connector.settled`; a
  `limits` budget exceeded → `failed('rate_limited', reason: 'budget')`
  before any call.
- redaction: with placeholders replaced by random values, no `Outcome.text`,
  event payload or log line contains them; no spawned child's argv contains
  a catalogued value.

**Differential proof** (`shadow.test.mjs`, gate `connector.shim_parity`):
while a connector is `shim`, the recorded fixtures replay through both the
legacy script (its `fetch`/`sh()` stubbed) and the adapter, asserting equal
outcomes and equal stdout lines (`WEBSITE_ID=`, `DSN=`, `PB_URL=`,
`MONITOR_ID=`, `HTTP nnn`, `status=`). Promotion to `live` requires the
contract test, the shadow test and, for a connector with `managed: connector`
resources, one clean week of the state audit (weeks run in parallel; a
sender or a model connector promotes on tests alone).

## 14. How a need is declared, and how a system is added

- **A brick** (`feature.json`): `services[]` as in C1, validated against the
  manifest.
- **A plan step** (`plans/*.json` `needs`): refs `'<connector>.<op>(<arg>)'`
  or `'<connector>.*(<arg>)'`; the runner resolves refs → manifests →
  credentials → envelope; the child receives values and `BROTEA_CAPS`.
- **A scheduled job**: `ctx.notify`, `ctx.alert`, `ctx.pb` keep their
  signatures and become `telegram.send` and `pocketbase.client()`; a job
  needing another connector declares `needs.connectors` in manifest v3
  `jobs[]` and receives `ctx.connectors.<name>`.
- **An agent skill**: `node scripts/connector.mjs <name> <op> --input @file`
  with `BROTEA_CAPS` from its envelope, reading the last JSON line; the prose
  `gh` sequences of the skills become `github.ensure_pr`, `github.read_checks`,
  `github.merge_pr`. `.claude/settings.json` allows `Bash(node
  scripts/connector.mjs:*)`, the first step of narrowing `Bash(node:*)`.
- **A service** (bot, whatsapp, orchestrator): `connect()` at boot with its
  `pg` sink, leases and the file secret store, `caps: '*'`; a required
  credential missing is a boot refusal (fail-fast; the Anthropic key escapes
  this today, `whatsapp/src/server.js:96`).
- **Agent steps** are spawned by the kernel `Spawner` port (Agent SDK, `claude
  -p` fallback), never by a connector; `claude` is a `cli_session` credential
  only (§16).

Adding a system in one PR (< 300 lines): `connector.json` (50–90),
`adapter.mjs` (80–150), `fake.mjs` (25–40), recorded fixtures,
`credentials.json` (+6), `config/host.json` and `chassis.json` (+6),
`.github/secret-patterns.txt` (+1 per shape), `core/connector/events.mjs`
(0 or +8 for a domain type). Steps: read the provider's reference and record
URL and date in the adapter header; write the manifest and run `node
scripts/connector.mjs <name> validate`; write the adapter and the fake; on
the host record `health` and one case per §13 requirement; `node --test
core/connector/contract.test.mjs` green; `chassis-check` shows `PASS
<name>`; PR. No change to `core/`, `provision-services.mjs`, `chassis-check`
or CI.

## 15. Migration of the ten (order, what each becomes, cost)

| # | Integration | Today | Under C4 | Cost |
|---|---|---|---|---|
| 0 | PR 0 | — | `core/connector`, contract test, CLI face, `credentials.json` with every existing credential, `config/host.json`, `schema/v2-01-connectors.sql`, `scripts/lib/{secret-store,ledger-sink,leases,instances,guard-shapes}.mjs`, the missing secret shapes, stub `shim` manifests for the four provisioners so the C1 gate is green on day one | M |
| 1 | umami, glitchtip | login-for-token + name match; deprovisioner on a narrower key; query-string webhook secret | `umami.ensure_website` (create → transfer → read-back), `glitchtip.ensure_project`/`ensure_alert` with `legacy.sunset`; `service.provisioned` for the first time | S |
| 2 | telegram | one bash sender, five wrappers, three `createForumTopic`, topic ids as literals | `telegram.send` (buttons under the 64-byte cap, `retry_after` without an attempt), `ensure_topic` with `registry: topics`, `stream` inbound with `by_user`; `notify-telegram.sh` stays the agents' face | M |
| 3 | uptime-kuma | socket.io with 2.5/5 s sleeps; duplicates; delete by substring | `transport.mjs` awaiting `monitorList`; `ensure_monitor` keyed by exact url; `pause_monitor` for archive; `default_resources` | M |
| 4 | twilio-whatsapp + chassis hop | port-shaped transport that throws strings; regex-mined codes; in-memory dedupe; 403 emits nothing | the adapter of this standard: `send` with `settle` by status inbound, `find_sent`, `fetch_media`, `managed: human` sender; `receive()` with the unique index; chassis `send_whatsapp`/`send_email` with resolve by inbound | M |
| 5 | github | `gh` typed in six prose sites and five code sites; checks read four ways; merge polling swallows errors | ops over `io.exec('gh', fixed argv, --json)` with `cli_session` env; `read_checks` by head SHA kept pure; `pr_state` errors are `failed`; `ensure_repo` with `registry: projects.repo_url` and ruleset application; `retire_repo` BLOCKED by scope before it runs | M |
| 6 | pocketbase, coolify | eleven readers, nine logins, docker side channels, password on argv; seven clients, four parsers, deploy that exits 0 without a uuid | `pb-{slug}` credential with `produced_by: pocketbase.ensure_instance`, `breakglass_open|close` with TTL, `check_hooks`/`check_rules` as ops; coolify ops with `docker.exec` caps, `set_env` via `converge()`, `deploy` once-keyed, `read_version` verdict, `stop_app` for archive, `deployment.unordered` audit | L |
| 7 | supabase-auth | a 500-line provisioner over four systems; three Management clients; no deprovision; grants leave no events | three credential entries in one file; `apply_config`/`apply_templates` over `converge()` with `policies`; `ensure_redirect` under `["slug", "platform:supabase-auth"]`; `grant`/`revoke`/`disable` as leased fan-outs emitting `identity.*` with `by_user`; `remove_app_client` | L |
| 8 | brevo-email, anthropic/groq (MeteredOp), typesafe (when the judge lands) | nodemailer one-shot; SDK reads the key itself; usage discarded | `brevo.health` (SMTP verify), `send_test`; `anthropic.complete` and `groq.transcribe` as `MeteredOp` emitting `llm.called`; `typesafe.ask` with a connector-local breaker | S |
| 9 | social-gateway (when F4 lands) | prose only | `social-gateway` connector on the factory side (`workspace` resource); inside the gateway one connector per network with `limits` (Instagram 100/24 h, YouTube inserts, TikTok users), HMAC inbound, OAuth as inbound kind `oauth` | L |

Nothing in this order breaks a running service: every service keeps its code
until its PR; every script keeps its stdout contract until its shadow proof
passes; production identifiers are never renamed.

## 16. Deviations from 04 and 06, recorded as decisions

All eleven were accepted by the owner on 2026-10-14; their rows are in
`docs/decisions/` (D-0020…D-0031), each with the gate that will verify it.

| Key | Deviation | Resolution in this standard |
|---|---|---|
| D-0020 | 04 I-R2 makes the runner the lease holder for the whole step; the synthesis acquired a lease per op | the wrapper **checks** a held lease passed in `connect({lease})` and acquires only on the CLI/shim path, with a TTL covering retries and `extend` per attempt |
| D-0021 | 04 §2.5 capability grammar `[a-z_]+` segments and `[a-z0-9-]+` args | widened to snake_case ops and `owner/repo` args; `credentials.json#capabilities` split into hand-written `kernel` and generated `connectors` |
| D-0022 | 04 `SecretStore.read/list` only | `write` and `rotate`, callable only by the wrapper for ops declaring `produces`; `secret_fields` on ops; `readable_by`, `scopes`, `status`, `last_rotated` on credentials |
| D-0023 | 06 FR-CON-02 names the outcome `ok \| failed \| unknown` | `done \| failed \| unknown` (06 amended); `failed` carries `class` (04 FailureClass) and `ids` |
| D-0024 | 04 §4.1 maps environmental refusals to BLOCKED | `BLOCKING_CODES` makes `not_configured`, `unauthenticated`, `unreachable` and an over-budget `rate_limited` BLOCKED with `blocked_by`; `capability.unreadable` and `connector.attribution_required` join 04's closed refusal list |
| D-0025 | 04 §4.3 "Emit: none by design" | one declared exception: the partial unique index `events_inbound_dedupe`; `event.duplicate` joins the refusal list |
| D-0026 | 04 subject kinds | `connector`, `resource`, `contact` (hashed) added; inbound rows' actor is the host service |
| D-0027 | 06 IR-01 "nine kernel ports plus the connector interface" | four kernel ports (`LedgerSink`, `Queue`, `Spawner`, `SecretStore`) plus `Leases`, plus the connector interface; `JudgeAdapter`, `GitHub`, `Deploy`, `Notify`, `ProjectDb` are connectors; 06 amended |
| D-0028 | 04 `Spawner` vs a `claude-cli` connector | `Spawner` stays the only owner of agent steps; `claude` and `gh` are `cli_session` credentials whose home reaches `exec` through the wrapper's `env` |
| D-0029 | 06 FR-CMP-09 `config/host.json` vs `chassis.json services[].config` | `config/host.json` is the one file; `chassis.json` carries a view; brick `env[].default` uses `from_config` |
| D-0030 | 04 `leases.slug` FK to `projects(slug)` | dropped: `f4-canary`, `requirements-api` and `_platform` hold no `projects` row; `lease_extend()` added |
| D-0031 | 04 I-M4 scoped PocketBase tokens | `pocketbase.scoped_client` declared absent until verified; `ctx.pb` stays superuser, recorded as a deviation to close |

## 17. Expressiveness check: a chain connector (`kind: chain`)

The baseline asked whether the standard can carry a decentralized component
without special cases. It can: credential `attest_signer` with `auth:
signing_key`, `readable_by: [<service>]`, custody recorded as the owner's
decision D-0019; `anchor_root` as a `WriteOp` with `reversible: false`,
`blast: external`, `lease: platform`, `key: [date, merkle_root]`, `once:
true`, `resolve: {by: poll, name: read_receipt}`, `settle: {by: inbound, kind:
'confirmation', terminal: ['confirmed', 'reverted', 'dropped']}` fed by an
indexer webhook deduped on `(txHash, logIndex)`; `limits.gas` as a budget
reducer; `errors` mapping `provider:insufficient_funds` to `failed('rejected')`
and RPC 429 to `rate_limited`; a `managed: human` resource for the funded
account; a fake backed by a local chain in the contract test; and the guard
treats every write as risk class 10, so no judgment ever triggers one. Nothing
in `core/` changes.

## 18. Invariants

- I-K1 A connector is exactly `connectors/<name>/{connector.json, adapter.mjs, fake.mjs, fixtures/}` plus an optional `transport.mjs` and, while `shim`, `shadow.test.mjs`; adding one changes nothing under `core/`, in `provision-services.mjs`, in `chassis-check` or in CI.
- I-K2 `connector.json` is a closed key set at every level; an unknown key is a refusal; every optional part is present as `null`, `[]` or `{}`; a `config` value of `null` is required from `config/host.json`; a committed manifest never carries a host fact.
- I-K3 An adapter never reads `process.env`, `~/.config`, `/etc` or `argv`; secrets arrive as `ctx.secrets`, resolved once through the SecretStore port or the step envelope; a required key absent is `capability.missing`; an unreadable file is `capability.unreadable`; both are BLOCKED before the adapter is built.
- I-K4 A caller may invoke an op only when its grant list names `<connector>.<op>(<arg>)` or `<connector>.*(<arg>)`; one credential never grants every verb.
- I-K5 Every op returns an `Outcome` and never throws across the port; provider codes become `failed(code, class, reason)` through `manifest.errors`, never through adapter code.
- I-K6 Every mutating or metered op declares its idempotency key; the wrapper writes exactly one registered events row per call with `key_sha`, `outcome`, `state`, `ids`, `class`, lease and attempt, and the kernel columns `actor`, `subject`, `caused_by`, `run_id`; a write without a row cannot happen.
- I-K7 `unknown` is terminal for the wrapper: never retried, always recorded with its declared resolve plan; only a `failed` with a code in `retry.on` is retried, at most three attempts; a provider `retry_after` never spends an attempt.
- I-K8 An op that is irreversible, fleet-wide, provisioning or a docker side channel declares a lease; a lease held by the runner is checked, never re-acquired or released by the wrapper; a self-acquired lease outlives every attempt and is extended per attempt; `lease.denied` is BLOCKED and deferred.
- I-K9 A `managed: connector` resource has `ensure`, `find` and a `remove` (or a declared null hole) on the same instance-scoped key; `ensure` reads back; `find` and `remove` never answer `absent` on a transport or auth failure; a 2xx that does not read back is `not_persisted`; a lost update is `concurrent_write`.
- I-K10 A resource is keyed by its instance and carries `for[]`; a shared instance is written only under its instance lease; a `remove` of an instance another lockfile declares is a `noop` with `still_declared`.
- I-K11 Inbound runs verify → parse → durable insert → route → ack; the dedupe identity `(connector, external_id)` is a unique index on `events`; a rejection and an unrouted message are rows; nothing executes before verify; `query-secret` and `trusted` exist only with a sunset or a named allowlist; a human press reaches the ledger with `actor='human'` and `by_user`.
- I-K12 Every `unknown` has a declared resolution and every `settle`-declared `done` a terminal window; the nightly reducers report what is past its window and `chassis-check` alerts on it.
- I-K13 Every connector names a read op as health; `chassis-check` reports `PASS|FAIL|BLOCKED` by name, never skips a connector whose credential is missing, and runs the state and policy audit beside it.
- I-K14 Platform CI opens no socket: fetch, exec, transports and `process.env` are injected or stubbed; importing or constructing an adapter opens no connection.
- I-K15 No secret value, phone or e-mail reaches an `Outcome.text`, an event payload, a log line, a fixture or argv; `secret_fields` are stripped at every sink and revealed only with `--reveal`, which is itself an event.
- I-K16 Side channels (docker, psql, gh, claude) are declared capabilities and reach the adapter only as `io.exec` with fixed argv; `cli_session` homes travel in `env`, never the whole environment; each channel carries a version pin.
- I-K17 A legacy script keeps its stdout contract while its connector is `shim`; a shadow test proves equivalence before `live`; production identifiers are never renamed by a connector PR.
- I-K18 Identifiers, logs, manifests and fixtures are English; Spanish appears only inside the text input of a human-channel op.
- I-K19 A metered op emits one usage event per call and is never leased; a budget declared in `limits` refuses before the call, never after.

## 19. Gates

- `connector.contract` — `node --test core/connector/contract.test.mjs` over every `connectors/*` in CI beside the pure-logic tests (§13 in full).
- `connector.no_network` — the suite runs with `fetch`, `net.connect`, `tls.connect`, `http(s).request` and `process.env` replaced during import, construction and every test.
- `connector.no_env_read` — source gate over `connectors/*/adapter.mjs`.
- `connector.zero_deps` — `core/connector` has `"dependencies": {}` and no `connectors/*` package appears in `core/` imports.
- `connector.credentials` — every credential name in a manifest exists in `credentials.json` with `location`, `auth`, `keys`, `readable_by`, `consumers`, `rotate_days`; every non-null shape is in `.github/secret-patterns.txt`; a provocation commit with a fake Twilio SID, Supabase service key, Coolify token and `sk-ant-` key is caught by the existing scan.
- `connector.caps` — the wrapper refuses an ungranted op; the envelope probe prints `BROTEA_CAPS` and the key names, equal to the declared set; `scripts/connector.mjs` without `BROTEA_CAPS` or `--caps` exits 4.
- `connector.leases` — `schema/v2-01-connectors.sql` applied and asserted by `chassis-check`; the two-concurrent-calls case and the shared-instance case yield one acquire and one `lease.denied`; on the host the M9 provocation does the same.
- `connector.redaction` — with fixture secrets randomised, no sink carries them; no spawned argv contains a catalogued value; `secret_fields` absent from events.
- `connector.c1_bindings` — `brotea list features` refuses a `services[]` entry whose name is not a connector, whose resource is undeclared, whose `from` is not an output, whose `build: true` key is not `PUBLIC_`, or whose `env[].default` carries a host literal.
- `connector.events` — every `emits` value is a registry entry loaded through `prepare()`; the wrapper's payload carries its required keys and the kernel columns; `connector.inbound_received` rows are unique on `(connector, external_id)`.
- `connector.cli_json` — the CLI prints one JSON Outcome as its last line and exits 0 done, 1 failed, 3 unknown, 4 blocked, 64 usage.
- `connector.shim_parity` — the differential proof of §13; `live` only when green (plus one clean audit week for connectors with managed resources).
- `chassis.check` — nightly: health, state audit, policy audit, unresolved/unsettled, budgets, sunsets; FAIL alerts the alerts topic.
- `guard.generated` — `.claude/settings.json` deny ⊇ generated; the committed `.claude/guard-shapes.txt` equals the generated text.
- `connector.lang` — `lang-sweep --check` covers `connectors/` and `core/connector/` with no allow markers inside adapters, fakes or manifests.

## 20. Rejected

- A generic HTTP client or per-provider SDK in `core/`; SDKs stay inside the connector that declares them.
- A connector registry table or a resources table in Postgres: the directory is the registry, `host.json`/`chassis.json` the per-host view, reducers over `service.*` events the state view; `registry` blocks write production tables only where production code already reads them.
- A new `inbound_deliveries` table: the partial unique index on `events` is the same guard with no second store.
- One event type per op per connector: `connector.op_finished` with `op` in the payload plus opt-in domain types.
- A circuit breaker in the wrapper or a connector-driven factory Degraded mode: only the judge has one; a connector may keep breaker state in its closure; one flaky Umami login must not degrade the factory.
- A numeric risk scale per capability inside the manifest: `reversible` and `blast` on the op are what the lease rule and the guard need; the risk class lives in `capabilities.json` (06 FR-CAP-01).
- A six-function resource lifecycle every resource must implement: resources are ops with a key and outputs; `converge()` is a shared helper for the ops that need read-back.
- Input and output JSON schemas per op: the fixture is the input contract.
- Resolving `unknown` inside the wrapper by polling: resolution is declared data executed by the resolver or the caller.
- A webhook receiver or HTTP server in `core/`: hosts stay where they run; `core/` gives verify, dedupe, parse and route only.
- Renaming anything in production.
- A week-long promotion floor for every connector: only connectors with managed resources wait a clean audit week.
- Secret rotation tooling, the OAuth token vault of the social gateway, multi-host configuration beyond `host.json`, TypeScript in `connectors/`, MCP as an internal mechanism, an agent framework: later PRs or recorded non-goals.
