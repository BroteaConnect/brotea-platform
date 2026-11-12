# The project chat: the contract (2026-11-12)

A project made by the factory can have a chat behind sign-in. Every feature
installed in the project that declares a `chat` block is a **leaf** of that
chat, and the first leaf every project has is the one that lets its admin ask
for more: **plant a feature**.

This is the contract between a brick and the chat. It comes from two documents
by the owner, both in Claude Design: the screen ("Integración Chat Brotea") and
the technical proposal for the manifest (draft of 2026-10-23). What is written
here is what the code does today. What the proposal asks for and the code does
not do yet is listed at the end, by name, so that nobody reads a field as a
guarantee it is not.

The brick is `feature-templates/chat/`. Decisions: D-0055 (a new project is
born with sign-in and the chat), accepted, and D-0056 to D-0063, proposed
(`docs/decisions/`).

## Principles

They are the owner's, in the proposal's order.

1. **Standards underneath, Brotea on top.** The proposal names a standard for
   each layer: tools (MCP), a declarative card (A2UI), a page of somebody
   else's in a frame (MCP Apps), the stream of events (AG-UI). The `chat` block
   only adds what none of them covers: maturity, planting, confidence and the
   receipt.
2. **The chassis writes the ledger.** A feature asks for a receipt and never
   writes one. It never receives credentials.
3. **Maturity is a state, not a label.** The factory sets `stage`. A bud has no
   button. A flower shows a test band and its receipts are marked simulated.
4. **Confidence decides the interface.** The router answers `{ leaf, p }`. At
   `p >= act` the chat acts, between `ask` and `act` it asks, and an action is
   never done unseen.

## Names

The proposal is written in Spanish. Identifiers in the tree are English
(`CLAUDE.md`), so each of its terms has one English name, and the Spanish word
is the copy an app shows (`chat.*` keys in the brick's `i18n/`).

| proposal | identifier |
|----------|------------|
| hoja | leaf |
| yema, flor, fruto, maduro | `bud`, `flower`, `fruit`, `ripe` |
| plantar | plant |
| chasis | chassis (`"receipt": "chassis"`) |
| recibo | receipt |

## The block

A brick declares its leaf in `feature.json`, beside a `stage`. Both are
validated by the composer before any app carries them
(`scripts/lib/chat-block.mjs`), and written into the app's `brotea.json`,
which is the only place the chat reads leaves from. No block, no leaf.

```jsonc
{
  "name": "messaging",
  "version": "1.0.0",
  "stage": "fruit",                         // bud | flower | fruit | ripe
  "chat": {
    "schema": 2,
    "label": { "es": "…", "en": "Messaging" },
    "kind": "action",                       // query | action | screen
    "render": "a2ui",                       // a2ui | element | mcp-app | external
    "tag": "brotea-messaging",              // element only
    "src": "https://…/embed/messaging",     // mcp-app, optional for external
    "sizes": ["compact", "sheet"],
    "requires": ["consent", "stage>=fruit"],
    "dryRun": true,                         // mandatory when kind is action
    "thresholds": { "act": 0.90, "ask": 0.60 },
    "receipt": "chassis",
    "budgetKb": 150,
    "examples": { "es": ["…"], "en": ["tell Marta about the visit"] }
  }
}
```

| key | meaning | read today by |
|-----|---------|---------------|
| `stage` | maturity of the leaf, set by the factory | the chat (button, test band, simulated receipts), `brotea defaults` |
| `schema` | version of this block, `2` | the validator |
| `label` | the leaf's name, in both languages every app ships | the chat |
| `kind` | what the chat guarantees about it (below) | the chat |
| `render` | who paints it (below) | the chat |
| `tag` | the custom element, for `element` | the chat |
| `src` | the address, for `mcp-app` and `external`, https only. Optional for `external`: without it the leaf's module answers with the link | the chat |
| `requires` | `consent`, or `stage>=<stage>` | the chat: a leaf whose requirement is not met is not offered |
| `dryRun` | an action previews before it acts | the validator |
| `thresholds` | when the chat acts and when it asks | the chat |
| `receipt` | who writes the ledger, always `chassis` | the validator |
| `examples` | sentences somebody would type | the router, and its evaluation |
| `sizes` | `compact`, `sheet` | **nothing yet**: every leaf is painted inline |
| `budgetKb` | the weight an island may have | **nothing yet**: validated, not measured |

`stage` and `chat` come together or not at all, and the block is a closed set:
the composer refuses a key it does not know, for the same reason it refuses an
unknown field in the manifest.

## Kinds

| kind | what the chat guarantees | today |
|------|--------------------------|-------|
| `query` | a summary, at most one action, and a receipt for it. It never copies a screen: it links to it. | as written |
| `action` | preview, confirmation, receipt | the preview is the dry run: `open` may not change anything, and only the card's button calls `act`. No progress, no Undo. |
| `screen` | it only opens, and leaves a record that it did. No promise of anything done remotely. | as written |

## Renders

| render | who paints | what the leaf ships |
|--------|-----------|---------------------|
| `a2ui` | the chat, from a closed catalog, with the app's tokens | `src/chat/<feature>.ts`, a `LeafModule` (`src/lib/chat.ts`): `open` answers with a card or one question, `act` does the card's one action |
| `element` | the leaf, as a custom element in the page | the same module, which defines the element `tag` names |
| `mcp-app` | somebody else's page, in a frame | nothing in the app: `src` is loaded with `sandbox="allow-scripts"` |
| `external` | nobody: it lives elsewhere | nothing when the address is in the manifest. When it is only known at the time (this offer, that document), a module whose card carries the link. Either way the chat says it cannot do it, opens the address and records it |

The card catalog is `validateCard` in `chat-core.mjs`: a title, a source line,
rows (a lead, a text, a pill in one of three tones), a note, one action and one
link. A leaf cannot send markup, a colour or a second button, because none of
them is a key. An answer that is not in the catalog is not painted.

A framed island gets its `stage` and the reader's `locale` in the address. It
has no access to the session: without `allow-same-origin` it cannot read the
app's storage or its page. The same flag makes its origin read `"null"`, so the
chat does not trust the origin of a message: it checks that the message came
from the window it mounted.

The chat mounts one island at a time. Mounting another closes the one before
it, which collapses to its receipt.

## Events

An island may say six things. Anything else is dropped before the chat looks
at it.

| event | meaning |
|-------|---------|
| `brotea:ready` | the island is mounted |
| `brotea:state` | something changed inside, with no consequence |
| `brotea:result` | a result for the thread, shown as text |
| `brotea:receipt` | a request for a receipt: the chat writes it, once per card |
| `brotea:error` | the provider's code, shown as it came |
| `brotea:resize` | a frame asks for a height (80 to 640 px) |

The chat announces what it does on its own root element, with the same prefix:
`brotea:route`, `brotea:card`, `brotea:action`, `brotea:receipt`,
`brotea:open`, `brotea:error`. Each carries `via`: `chassis` for what the chat
did, the render for what a leaf did or said. An island cannot set it, nor the
`leaf` it is announced under. Adding `?protocol` to the address shows the
events live, and which render painted each card.

## Gates

| gate | what it holds | where |
|------|---------------|-------|
| G-chat-1 | the block validates against schema 2; an action with no dry run fails | the composer, on every `list`, `new` and `add`; `scripts/metrics/chat-block.test.mjs` |
| G-chat-2 | no loose colour, curve or duration in what the chat paints | `scripts/metrics/chat-block.test.mjs`, over the chat brick's styles |
| G-chat-3 | an island weighs no more than `budgetKb` | **not yet**: no brick ships an island |
| G-chat-4 | ten sentences in Spanish before a leaf bears fruit; router precision of 0.85 over them | the validator (the count); `feature-templates/chat/tests/chat-core.test.mjs` (the precision, for the chat's own leaf) |

## The ledger

A receipt is a row in `chat_receipts`, in the project's own PocketBase: the
leaf, its kind, the action, what was done, the stage the leaf had, whether it
was simulated, and who did it. The chat writes it after the leaf says what it
did, with the leaf's stage and not with anything the leaf says about itself.

The collection is append-only from the browser: a signed-in person may create
a receipt as themselves and read their own (an admin reads all), and nobody
may change or delete one.

What this guarantees today, said plainly: a framed island cannot write a
receipt at all, because it never holds the session. A leaf that runs in the
page (`a2ui`, `element`) is code of the same app with the same session, so
"only the chat writes" is a rule of the code there, not something the database
enforces, and the same goes for the `simulated` mark on a receipt. Closing
that is the short-lived token of the proposal, below.

## Planting

The chat's own leaf. The project's admin says what is missing, the chat shows
exactly what would be sent, and on confirmation one row is created in
`feature_requests` and a receipt is written.

- When nothing else matches what was typed, the chat falls back on this leaf:
  "that does not exist yet" always has a next step.
- Only an admin of the app may plant, only as themselves, and only in the
  first state: that is the create rule of the collection, and the button is
  hidden from anybody else as a courtesy.
- `jobs/chat-intake.mjs` (hourly, in the project's repo) takes each new
  request to the factory.

**A planted request becomes a feature of the project**, proposed like one
asked for in Telegram or through the WhatsApp front door, whose
`request_feature` tool already does the same for a project's manager. The
job asks the scheduler for it (`ctx.proposeFeature`,
`scripts/lib/job-features.mjs`): a `features` row with status `proposed` for
the job's own project and the `feature.proposed` event beside it, in one
statement. The orchestrator picks it up from there. The project's Telegram
topic is told who asked and which feature it is, so the team can correct it
by replying or discard it with `/reject` before it starts, and the row in
`feature_requests` moves to `planted` with the feature's number as its
answer. This is decision D-0062, proposed, with the alternatives beside it.

It happens once. The request's id travels in the event, and the feature is
only written when no event carries it, so a run that dies before marking the
row is repeated without a second build. Two runs at the same moment (the
hourly cron and somebody pressing retry) are serialised by a lock on the
request, taken in the same transaction.

What reaches the factory is what was typed and the id of the request. The
person who asked is named in the Telegram message and nowhere else: a
project's repository is public, and what is written about a feature ends up
in it.

**A request planted while the leaf is a flower is a test.** It creates
nothing. The job checks that the factory has a project for the repository,
which is the one thing a test can find out before a real request depends on
it, tells the topic that a test arrived, records `chat.request_simulated`,
and marks the row `received`.

Whether a request is a test is not something the row decides. The row is
written by a browser, and the collection's rule cannot know the leaf's stage,
so a row saying it is real can be posted while the leaf is a flower. The job
reads the stage from the project's own lockfile, which only changes through a
pull request, and builds a request only when the lockfile says the leaf bears
fruit and the row does not call itself a test.

## What a new project is made of

`node cli/brotea.mjs defaults` answers it, and the `new-project` skill asks.
The answer follows the chat brick's `stage`:

| stage of the chat's leaf | a new project is created with |
|--------------------------|-------------------------------|
| `bud`, `flower` | `landing`: the public page with the requirements form |
| `fruit`, `ripe` | `auth,chat`: sign-in and the chat, and `db` with them |

The brick ships as a **flower**. Its card carries the test band, its receipts
are simulated, and a planted request reaches Telegram marked as a test and
builds nothing (`chat.request_simulated`, never `feature.proposed`). So
D-0055 takes effect when the leaf is promoted, and promoting it is one pull
request:

1. Create one project with `--features auth,chat` on the host and deploy it.
2. Sign in as its admin, plant a request, and see the receipt in the chat and
   the test message in the project's topic within the hour. If the job fails
   instead, its alert says why: the usual reason is a repository the platform
   has no `projects` row for.
3. Change `"stage": "flower"` to `"fruit"` in `feature-templates/chat/feature.json`
   and bump its version. From the merge on, `defaults` answers `auth,chat`,
   and in every project that installs that version a planted request is
   built.

## Not done yet

Each of these is in the proposal and absent from the code.

- **The router is not Jev.** It is a deterministic comparison of words against
  the sentences each leaf declared, in the page. It is honest about what it
  does not know, which is most things: anything it cannot place falls back to
  planting.
- **No short-lived token.** The proposal gives a leaf a 60 second token scoped
  to one lead and one leaf. Today a leaf in the page uses the session of the
  person signed in, under the collection rules.
- **No consent ledger.** A leaf that requires `consent` is not offered at all,
  because nothing can check it.
- **No review tray and no Undo.** Every action is confirmed by the person at
  the screen.
- **`sizes` and `budgetKb`** are validated and carried, and read by nothing.
- **No announcement** when a leaf bears fruit.
- **No history.** The thread is not stored. Receipts and requests are.
- **The chat does not say what became of a request.** The job writes
  `planted` and the feature's number into `feature_requests`, and nothing
  shows it in the thread or follows the feature after that. The WhatsApp
  front door tells the person who asked when their feature starts and when
  it is live; the chat does not yet.
- **No quota.** Nothing limits how many features a project's admin may
  plant. One run of the job takes ten.
- **Only the `astro` family.** There is no React shell.
- **No claim of conformance** with MCP, A2UI, MCP Apps or AG-UI. The four are
  the direction the proposal sets; what is built is the Brotea side of the
  contract, and the two day spike the proposal asks for has not been run.

Open in the proposal, and still open: a question that spans several branches,
what happens when the router does not reach its precision, and how a leaf's
block is versioned when its shape changes.
