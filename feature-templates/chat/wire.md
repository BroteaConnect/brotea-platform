# chat

The project's chat, behind sign-in. The contract it implements, and what it
does not implement yet, is `docs/chat-contract.md`. The design it follows is
the owner's ("Integración Chat Brotea").

## What lands

| path | what it is |
|------|------------|
| `src/pages/[...lang]/chat.astro` | the page: `AuthGate` and the shell |
| `src/components/ChatShell.astro` | the shell: header, thread, cards, the line to type in |
| `src/lib/chat-core.mjs` (+ `.d.mts`) | everything the chat decides, with no browser: leaves, router, card catalog, island messages, receipts |
| `src/lib/chat.ts` | what a leaf's module is (`LeafModule`) |
| `src/chat/chat.ts` | the chat's own leaf: plant a feature |
| `jobs/chat-intake.mjs` | hourly: what was planted becomes a proposed feature of the project, and the project's Telegram topic is told |
| `pb/schema.json` | `chat_receipts` and `feature_requests`, both append-only from the browser |

It requires `auth` (and `db`, which `auth` requires). The nav link is wired
into `src/components/Nav.astro`.

## Giving a feature a leaf

Two things, both in the brick that owns the feature:

1. A `chat` block and a `stage` in its `feature.json`. The composer validates
   them (`scripts/lib/chat-block.mjs`) and writes them into the app's
   `brotea.json`, which is the only place the chat reads leaves from.
2. For `render: "a2ui"`, a module at `src/chat/<feature>.ts` whose default
   export is a `LeafModule`: `open` answers with a card (or one question),
   `act` does the card's one action and says what was done.

The chat paints the card, writes the receipt and marks it simulated while the
leaf is a flower. A leaf cannot do any of the three itself.

Its copy goes in the brick's `i18n/` under `chat.<feature>.*`: every `chat.*`
key of the app reaches the module as `ctx.t`.

## Things to know

- **The gate is courtesy.** Who may plant is the create rule of
  `feature_requests` (an admin of this app, as themselves, in the first
  state). `allowed()` in a leaf's module only decides what is offered.
- **A planted request is built.** `jobs/chat-intake.mjs` proposes it to the
  factory through the scheduler (`ctx.proposeFeature`), exactly once, and
  tells the project's topic which feature it became, so the team can correct
  or discard it before it starts. While the leaf is a flower it only
  rehearses: nothing is created. The job reads the stage from the project's
  `brotea.json`, not from the row, which a browser wrote.
- **The job needs the platform to know the project.** It runs under the slug
  of the directory it is in (`projects/<slug>/jobs`), and the scheduler
  refuses to propose for a slug with no `projects` row.
- **One island at a time.** Mounting an `element` or an `mcp-app` leaf closes
  the one before it, which collapses to its receipt.
- **`?protocol`** on the address shows which render painted each card and the
  events as they happen.
- **Promoting the leaf.** The brick ships with `"stage": "flower"`: a test
  band on its card, receipts marked simulated, and requests told to Telegram
  as tests that build nothing. Moving it to `fruit` is a change to
  `feature.json` with a version bump. It is what makes a planted request
  real, and also what makes `brotea defaults` answer `auth,chat`, so new
  projects are born with the chat (decision D-0055).
