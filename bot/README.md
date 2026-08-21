# brotea-bot

Telegram front door of the Brotea factory (grammY, long-polling for now;
webhook mode when it moves behind Traefik). Gate: only the Brotea supergroup
and users in the `users` allowlist table. Humans talk to the factory here;
the orchestrator does the actual work by scanning the DB.

## How people interact

- **Natural language**: mention the bot in a project topic → it offers to
  register the message as a feature; mention it in a department/General topic
  → it offers to create a project. Free-text proposals are always confirmed
  with inline buttons before touching the DB.
- **Replies**: replying to any bot message that names "feature #N" edits that
  feature's description and sends it back for re-analysis.
- **Buttons**: feature announcements carry ✏️/🗑 buttons; /status carries
  per-project drill-down buttons; alerts sent via
  `scripts/notify-telegram.sh -b` can carry e.g. a 🔁 retry button.
- **Scheduled-job alerts** (`ops` namespace) carry 🔁 Reintentar, 📜 Ver error
  and 🔕 Silenciar 24h. They are runbooks, not a shell: each maps to one fixed
  argv whose arguments are validated against a pattern first, so a malformed
  callback is refused rather than executed. They exist because alerting alone
  was not enough — a broken job announced itself daily for a week and nobody
  triaged it, since acting on it meant an SSH session.
- **Commands**: /status, /feature, /idea, /editfeature, /reject, /retry, /help
  remain as shortcuts. There is no /approve: the factory is autonomous and
  features auto-approve; the only human gates left are correcting (✏️) and
  discarding (🗑) before implementation starts.

## Architecture

```
src/
  bot.js             composition root: wires middleware, registries, polling
  config.js          env validation (fail fast)
  db.js              data access + domain rules (status guards, event log)
  middleware/auth.js group + allowlist gate (messages AND button presses)
  commands/          one module per command; index.js is the registry that
                     also generates the Telegram menu and /help
  callbacks/         one module per callback_data namespace ("<ns>:<payload>");
                     index.js routes. Namespaces: feat, intent, ops, proj, retry
  intents/           natural-language handler (mention / reply-to-bot)
  views/             message builders shared by commands and callbacks
  lib/               small helpers (reply options, keyboards, slugify, refs)
```

Extension points:

- New command → add `src/commands/<name>.js` exporting
  `{ command, description, handler }` and list it in `commands/index.js`.
  The Telegram menu and /help update themselves.
- New buttons → add `src/callbacks/<ns>.js` exporting `{ ns, handler }` and
  list it in `callbacks/index.js`. Any process using the bot token (e.g.
  `notify-telegram.sh -b`) can attach buttons in a known namespace.
- Stateless by design: flows recover context from the message being replied
  to (the "feature #N" marker, `reply_to_message`), so a bot restart loses
  nothing.

## Conventions

- User-facing strings in Spanish; code and comments in English.
- Every state change inserts an `events` row (actor `bot`).
- The bot never writes `approvals` and never advances the pipeline itself —
  it records intent (features, order events) and the orchestrator reacts.

Run: `npm install && npm start` (needs TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID,
DATABASE_URL); checks with `npm run check`. Persistent: brotea-bot.service,
env from /etc/brotea/bot.env, logs via `journalctl -u brotea-bot`.
Do NOT put tokens or any credentials in this directory.
