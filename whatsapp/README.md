# brotea-whatsapp

The WhatsApp front door of a project. The person who runs the business (the
estate agency's manager, today) talks to *their* agent on WhatsApp; the agent
reads and writes the project's PocketBase through a fixed set of tools and can
pass a change request to the factory. The Brotea team keeps Telegram.

It is a plain Node service, like `bot/` and `orchestrator/`: no Claude Code
session, no shell, no repository access. The model is called through the
Anthropic SDK's tool runner with only the tools in `src/tools.js`.

## How a message travels

```
manager ──WhatsApp──▶ Twilio ──POST /whatsapp/twilio──▶ src/server.js
   ▲                                                       │ signature check, 200 at once
   │                                                       ▼
   │                                              src/handle.js  phone → whatsapp_contacts → project
   │                                                       │ one conversation at a time per phone
   │                                                       ▼
   │                                              src/agent.js   history + message → tools → reply
   │                                                       │ src/tools.js over pb-<slug>
   └──Twilio Messages API◀── src/transports/twilio.js ◀────┘
                                                           │
   lead ◀── Twilio ◀── chassis POST /send-whatsapp ◀── src/chassis.js (a visit confirmation, a template)
```

- **Who may talk**: a row in `whatsapp_contacts` (phone in E.164, project,
  language) gets the agent. Any other phone never reaches the model. When the
  inbound project is known (`WHATSAPP_INBOUND_PROJECT`, or the one project
  that has contacts when there is exactly one) a stranger who writes text
  becomes a lead in that project's CRM: `leads` row with `origen = whatsapp`,
  `etapa = nuevo`, the WhatsApp profile name (or a placeholder), the language
  guessed from the first message, `asignado` = the on-duty agent from
  `settings` (`agentes.guardia`) when it names a real user; events
  `lead.created` and `lead.consent_requested` (actor `whatsapp`, `via =
  whatsapp`); the first message is also an inbound `actividades` row
  (`tipo = whatsapp`, `direccion = entrante`), the row the chassis reads to
  know the lead's 24-hour window is open; one fixed consent request back (who, why, what is kept, `SÍ` to
  accept, `BAJA` to leave, `<site>/privacidad` for the rest) and one Spanish
  line to the project's Telegram topic without the phone. A later message
  from the same number finds the lead: `SÍ` sets `consentimiento` with the
  date and the exact text shown (`lead.consent_given`), `BAJA` clears it
  (`lead.consent_revoked`) and confirms in one line, anything else is an
  inbound `actividades` row (`lead.message_received`) and, if consent is still
  missing and was not asked in the last 24 h, the request again. Ceilings: 3
  handled turns per phone per hour and 50 new leads per process per day, over
  them `whatsapp.unknown_rate_limited` and silence. Media-only or empty
  messages, and a service with no inbound project, drop the sender in silence
  and log `whatsapp.unknown_sender`, as before (a slug that names no project
  or two projects with contacts is said once per process as
  `whatsapp.inbound_project_unknown` / `whatsapp.inbound_project_ambiguous`).
  A yes or an opt-out is never rate-limited; a yes only answers a request on
  record, and a stranger whose first word is the opt-out gets no lead. The
  CU-15 request the estate campaign job sends (`lead.consent_requested`, actor
  `agent`, `via = campaign`, `job = campanas`) is a request on record too: a
  yes to it keeps its exact text and it holds the 24 h reminder back. There
  is still no pairing flow: a stranger gets a CRM row and a consent question,
  never the agent.
- **A reply to a campaign is linked and the agent is told**: a message from
  a lead is a campaign reply when an `envios` row for that lead with a
  `campana`, `canal = whatsapp`, created in the last 168 h
  (`CAMPAIGN_REPLY_WINDOW_HOURS`) and `estado` in `enviado`, `entregado`,
  `abierto`, `click` or `simulado` exists. The newest live send wins; the
  newest `simulado` one links only when there is no live one; `error` and
  `registrado` never link (they reached no one). A plain message then gets
  `campana` on its inbound `actividades` row, `campana_id` on
  `lead.message_received`, and `campana.reply_linked` `{project_id, via,
  lead_id, campana_id, envio_id, envio_estado, actividad_id,
  hours_since_send, agent_user_id, notice_due}`, all before anyone is told
  (the consent reminder, when due, goes out first). An `envios` read that
  fails leaves `campana.link_failed` `{project_id, lead_id, error}` and the
  turn goes on unlinked: an opt-out, the activity and the reminder never
  depend on it.
  `SÍ` and `BAJA` only gain `campana_id` on `lead.consent_given` /
  `lead.consent_revoked` (no activity, no notice). The agent is the lead's
  `asignado`, else the on-duty agent; their active `whatsapp_contacts` row
  with `role = agent` and that `user_id` gets the `campaign_reply_notice`
  line on WhatsApp only inside their own 24-hour window (their last inbound
  turn with a Twilio `provider_message_id`, so a console turn never opens
  it; the agent's history gets `campaign_reply_history`, the lead's name
  and the campaign, never the lead's words). Whenever the WhatsApp
  notice did not really go out, the project's Telegram topic gets one
  Spanish line (lead, campaign, agent or "nadie", a 200-char preview, the
  CRM link, never a phone). One notice that reached someone
  (`notified: true`) per lead and campaign per 24 h; every message is still
  linked, and a notice that reached nobody is tried again on the next one. The outcome is always
  `campana.reply_notice` `{project_id, via, lead_id, campana_id,
  actividad_id, agent_user_id, agent_contact_id, whatsapp, whatsapp_code?,
  telegram, telegram_error?, notified}` with `whatsapp` one of `sent`,
  `printed` (the console transport), `outside_window` (Twilio is not
  called), `no_contact`, `no_agent`, `failed` (with the Twilio code when
  there is one); `telegram` one of `sent`, `failed` (with `telegram_error` one of
  `not_configured`, e.g. no `TELEGRAM_BOT_TOKEN` in the service env,
  `timeout`, `exit_<n>` or `spawn_error`; never the script's message, which
  quotes its command line), `no_topic`,
  `not_needed` (WhatsApp went out); `notified` is true only when one of the
  two really reached someone. A notice failure never throws and never
  undoes the link.
- **Voice notes are heard as text**: an inbound from a known contact whose
  first media item is `audio/*` is downloaded from Twilio with the account
  credentials (the 307 to storage is followed without them, 16 MB cap) and
  transcribed through Groq's OpenAI-compatible audio endpoint
  (`whisper-large-v3-turbo`, `language` = the contact's locale) in
  `src/transcribe.js`; the words then walk the normal text path, so the
  agent answers them and `whatsapp.replied` follows (the transcript is cut
  at 4000 chars before the model and the history; `truncated: true` on the
  event when that applied). Events (actor
  `whatsapp`, ids only, never the words): `whatsapp.transcribed`
  `{contact_id, project_id, via, chars, seconds, content_type}`;
  `whatsapp.audio_unavailable` when `GROQ_API_KEY` is unset (the contact
  gets `audio_unavailable`, "not yet, write it to me", no model call);
  `whatsapp.audio_failed` `{…, error, status}` when the download or the
  transcription fails (the contact gets `audio_failed`). The stored user
  turn is prefixed `🎤 ` so the history reads as what it was. Images and
  documents still get `media_only`; a stranger's audio is dropped like any
  media-only message. The console transport carries no media, so a voice
  note cannot be rehearsed from `src/console.js`: only a real WhatsApp
  turn exercises this path.
- **Memory**: every turn is a row in `whatsapp_messages`; the last
  `WHATSAPP_HISTORY_TURNS` (30) are replayed as context. A restart loses
  nothing.
- **Writes ask first**: the system prompt makes the agent state a note, a
  contact, a stage change or a feature request and wait for the caller's
  next message before calling the tool. Every write leaves an `events` row
  (actor `whatsapp`): `lead.note_added`, `lead.contact_logged`,
  `lead.stage_changed`, `feature.proposed`.
- **Feature requests** insert a `features` row with status `proposed`, the
  same as a Telegram proposal, so the orchestrator analyses and ships it, and
  the project's Telegram topic is told who asked.
- **Feature progress returns to the chat that asked**: a feature a contact
  requested here (`feature.proposed`, actor and `via` whatsapp, created on or
  after `FEATURE_PROGRESS_SINCE`) is followed until it ships. Its status maps
  to a stage: `analyzing`, `approved`, `implementing`, `in_review` →
  `started`; `deployed` → `live`; `rejected` → `rejected`; `proposed` and
  `awaiting_approval` are not news. Each stage is told once per contact and
  channel; statuses that change between two checks collapse, because a check
  only sees the current one. `src/progress.js` runs every
  `FEATURE_PROGRESS_POLL_MS` (60 s) inside the service, and again right
  after each reply. The WhatsApp send runs in the contact's phone queue, so
  it never lands in the middle of a turn; the Telegram line goes out after
  the queue is released. Inside the contact's 24-hour window (their last
  Twilio inbound, less than 23.5 h ago) they get `feature_progress_<stage>`
  in their language, saved to their history. The `live` notice links the CRM
  (or the site) and falls back to `feature_progress_live_nourl`. It never
  links the PR, because the repositories are private. Outside the window
  Twilio is not called. Instead the project's Telegram topic gets one
  Spanish line for that stage (feature, title, status, PR and app links, who
  asked by name and never by phone, "se le avisará por WhatsApp en su próximo <!-- lang-sweep: allow -->
  mensaje"), and the WhatsApp notice waits for the contact's next message.
  The 23.5 h check is the real guard. Twilio normally reports 63016 (outside
  the window) later, in the message's status, after the send was accepted,
  and nothing here reads that status. So a notice sent near the edge can be
  dropped by WhatsApp while its ledger row says `whatsapp`. Only when the send
  itself fails with 63016 does the notice switch to the Telegram path.
  The ledger is `feature.progress_notified` `{feature_id, contact_id,
  project_id, status, stage, channel, via: 'whatsapp', uncertain?}`, ids as
  numbers, `channel` one of `whatsapp`, `telegram` or `printed` (the console
  transport; the E6 gate G4 does not count it). Nothing else is a channel.
  A send that timed out (Twilio's 20 s abort, the Telegram script killed at
  35 s) may have gone out: it gets its ledger row with `uncertain: true` and
  is never repeated. A failure is `feature.progress_notice_failed`
  `{feature_id, contact_id, project_id, status, stage, channel, code}`.
  `code` is Twilio's number or `send_failed` for WhatsApp, and
  `not_configured`, `no_topic`, `exit_<n>` or `spawn_error` for Telegram.
  The event is written once per feature, contact, stage and channel per
  process, and it leaves no ledger row. The notice is tried again after 1, 5
  and 30 minutes, three attempts in all, and then left alone until the service
  restarts. Known limits: a feature that stalls stays `started` (there is no
  "still working on it"); delivery is at least once, because a send whose
  ledger row fails to write goes out again; and a failure on a non-zero exit
  after Telegram did post can repeat the line, up to three times. The console
  prints what is owed after each reply but never runs the poller.
- **Same rules as the digest**: "unattended" means what
  `projects/inmobiliaria/jobs/lib.mjs` means (48 h, `nutriendo` and `vendido`
  excluded, no date = most urgent), so the agent and the 09:00 agenda never
  disagree.
- **Messages the agency starts go through the chassis** when `CHASSIS_URL`
  and `OUTBOUND_SECRET` are set: `src/chassis.js` posts `{lead_id,
  plantilla, variables, actividad_id?}` to `POST
  ${CHASSIS_URL}/send-whatsapp?secret=…` and the chassis picks free text
  inside Twilio's 24-hour window or the approved Content template outside
  it, writes the `envios` row, moves the activity to `enviado` / `error` and
  takes Twilio's status callbacks. The bot keeps the visit's state and the
  audit: `visita.confirmacion {visit_id, lead_id, activity_id, envio_id,
  route}` (`route` is how the chassis sent it, `free_text` or `content`;
  `via` stays `whatsapp`, the bot's channel marker),
  `visita.confirmation_failed {…, code, error}` where `code` is the chassis's
  (`no_phone`, `no_consent`, `outside_window`, `template_not_approved`,
  `template_unknown`, `variables_missing`, a Twilio numeric code, …) or
  `chassis_<status>`; `plantilla.sent {lead_id, clave, envio_id, route}` / <!-- lang-sweep: allow -->
  `plantilla.send_failed {lead_id, clave, code}` for `send_template`. No <!-- lang-sweep: allow -->
  answer at all (`chassis_timeout`, `chassis_unreachable`) or a 2xx without
  a usable body (`chassis_200`) is an **unknown outcome**, never "not sent":
  the registered activity is left as it is (the chassis may still move it to
  `enviado`, and it keeps the hour guard closed), the event is
  `visita.confirmation_unknown` / `plantilla.send_unknown {…, code}` and the <!-- lang-sweep: allow -->
  tool refuses `send_unknown`, telling the model to check the lead's last
  activity before sending again. The
  secret never reaches an error, an event or a log line. Without the
  chassis, `confirm_visit` sends through Twilio directly as before (free
  text only, so outside the window it fails with 63016) and `send_template`
  refuses with `no_chassis`.

## Tools the agent has

| Tool | Writes | What |
| --- | --- | --- |
| `list_stale_leads` | no | leads waiting > 48 h, most abandoned first; `mine` narrows to the caller's assigned leads |
| `list_recent_leads` | no | the latest leads that arrived, newest first, optional origin, stage and `mine` |
| `search_leads` | no | by name, phone or email fragment, optional stage and `mine` |
| `get_lead` | no | one lead with its last 15 activities |
| `list_properties` | no | portfolio, optional status and text filter |
| `add_lead_note` | yes | an `actividades` row of type `nota` |
| `log_contact` | yes | call, email, WhatsApp or visit; resets `ultimo_contacto` |
| `set_lead_stage` | yes | moves `etapa` |
| `create_visit` | yes | a `visitas` row (`pendiente`) at a Madrid wall time, with the linked CRM user (else the lead's owner) as `agente`; the same lead at the same time returns the existing row; sends nothing |
| `confirm_visit` | yes | sends the lead its confirmation from the agency's number in the lead's language (only to an unmistakable E.164 number), logs an outbound `actividades` row (`registrado` before the send, `enviado` or `error` after), marks the visit `confirmada`; refuses in the turn that booked the visit, from the console, and the same body twice within an hour. With the chassis, the send is `POST /send-whatsapp` with the `visita.confirmacion` template and `{nombre, propiedad, fecha, hora}` on that activity, so outside the 24-hour window the approved template goes out (not yet approved: `send_failed`, the visit stays `pendiente`); without it, free text through Twilio, which 63016s outside the window |
| `send_template` | yes | sends a lead one of the agency's templates by key (`plantillas.clave`, `^[a-z0-9_.]+$`) with named variables through the chassis, which writes the activity and the `envios` row; refuses without the chassis (`no_chassis`), from the console (`no_transport`) and the same key to the same lead inside the hour (`recently_sent`, read from `envios`); returns the chassis's body (`envio_id`, `mensaje_id`, `via`); a chassis that does not answer is `send_unknown`, not a failure | <!-- lang-sweep: allow -->
| `request_feature` | yes | a `features` row + a note to the project's topic; the contact then hears when it starts, goes live or is rejected |

## Run

```
npm install
npm test                       # no credentials needed
node src/console.js +34600000000   # talk as that contact from the terminal
node src/console.js +34600000009 "Nombre"   # a phone with no contact row walks the unknown-sender path
npm start                      # the Twilio webhook on 127.0.0.1:8790
```

Environment (`/etc/brotea/whatsapp.env` for the service; the shell for the
console):

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | the platform database |
| `ANTHROPIC_API_KEY` | its own key: the factory's Claude Code session and its limits stay out of the customer's path |
| `WHATSAPP_PROVIDER` | `twilio` (default) or `console` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | from the Twilio console |
| `TWILIO_WHATSAPP_FROM` | `whatsapp:+14155238886` for the sandbox, the agency's sender in production |
| `PUBLIC_URL` | the origin Twilio calls, e.g. `https://wa.brotea.dev`; signatures are computed over it |
| `PORT` | default 8790 |
| `LISTEN_HOST` | default `127.0.0.1`; `10.0.0.1` (docker0) in production so the Coolify proxy reaches it |
| `WHATSAPP_MODEL` | default `claude-opus-5` |
| `WHATSAPP_INBOUND_PROJECT` | slug of the project an unknown sender becomes a lead of; unset, the one project with contacts when there is exactly one, else strangers are dropped |
| `GROQ_API_KEY` | optional; turns voice notes into text through Groq. Unset, an audio inbound gets the fixed "I can't listen to voice notes yet" line and a `whatsapp.audio_unavailable` event, never a crash |
| `CHASSIS_URL` | optional, with `OUTBOUND_SECRET`: the project's chassis (requirements-api), e.g. `https://api.brotea.dev`; `confirm_visit` and `send_template` post to its `/send-whatsapp`. Either one unset: no chassis, and the boot line says `chassis off` |
| `FEATURE_PROGRESS_SINCE` | ISO date; only WhatsApp feature requests from then on are followed (default `2026-09-23T00:00:00Z`, the day it was built: no request before it exists, so a first boot sends no burst of old news, and a rehearsal requested that day is followed) |
| `FEATURE_PROGRESS_POLL_MS` | how often feature progress is checked, default `60000`, at least `1000` |
| `OUTBOUND_SECRET` | the chassis's outbound secret (the same value its `OUTBOUND_SECRET` holds); it travels only in the query string of that request |

PocketBase credentials come from `~/.config/brotea/pb-<slug>.env`, the same
file the scheduled jobs use. A project without that file has no agent.

Add a contact. `role` is `manager` (the owner, the default) or `agent`; an
agent also carries `user_id`, the PocketBase `users.id` of the person behind
the phone, so the bot can act as them (visits with `agente` = the caller,
"my leads" by `leads.asignado`):

```sql
insert into whatsapp_contacts (phone, project_id, display_name, locale)
values ('+34600000000', 14, 'Ana', 'es');

insert into whatsapp_contacts (phone, project_id, display_name, role, user_id, locale)
values ('+34600000001', 14, 'Luis', 'agent', 'abcdefghijklmno', 'es');
```

A user's id is the 15-character `id` of their row in PocketBase admin →
Collections → `users`, or `pb.collection('users').getFullList()` as a
superuser.

`schema.sql` is the record of these tables, not the migration: a change to
them (a column, a constraint) is applied to the live database **before** the
PR merges, so the running service never selects a column it does not have.

## Twilio

1. Sandbox first: in the Twilio console, Messaging → Try it out → WhatsApp.
   The manager sends the join code to the sandbox number once; the sandbox
   expires after 72 h of silence and needs re-joining.
2. Set the sandbox's "when a message comes in" URL to
   `${PUBLIC_URL}/whatsapp/twilio` (POST).
3. Production: a WhatsApp sender on the agency's or Brotea's number, Meta
   business verification, and approved templates for anything the agent
   starts (the 09:00 agenda, the 20:00 digest). Replies inside 24 h of the
   manager's last message need no template.

The public URL comes from the Coolify proxy (Traefik): `proxy/wa.brotea.dev.yaml`
is the dynamic file, copied by root to `/data/coolify/proxy/dynamic/`, which
Traefik watches. It routes `wa.brotea.dev` to `host.docker.internal:8790`;
inside the proxy that name is the host's docker0 address (10.0.0.1), so the
service runs with `LISTEN_HOST=10.0.0.1`. `*.brotea.dev` already points at
the box, and the certificate is issued by the proxy's `letsencrypt` resolver.

The boot line reports what is on: `voice notes on|off`, `chassis on|off`,
`feature progress on (every 60s since 2026-09-23)`.

Persistent: `brotea-whatsapp.service`, env from `/etc/brotea/whatsapp.env`,
logs via `journalctl -u brotea-whatsapp`. Do NOT put tokens or any credentials
in this directory.
