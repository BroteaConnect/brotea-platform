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
```

- **Who may talk**: a row in `whatsapp_contacts` (phone in E.164, project,
  language). Any other phone is dropped in silence and logged as
  `whatsapp.unknown_sender`. There is no pairing flow on purpose: a bot that
  answers strangers advertises itself.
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
- **Same rules as the digest**: "unattended" means what
  `projects/inmobiliaria/jobs/lib.mjs` means (48 h, `nutriendo` and `vendido`
  excluded, no date = most urgent), so the agent and the 09:00 agenda never
  disagree.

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
| `confirm_visit` | yes | sends the lead its confirmation from the agency's number in the lead's language (only to an unmistakable E.164 number), logs an outbound `actividades` row (`registrado` before the send, `enviado` or `error` after), marks the visit `confirmada`; refuses in the turn that booked the visit, from the console, the same body twice within an hour, and outside Twilio's 24-hour window (a template is E5) |
| `request_feature` | yes | a `features` row + a note to the project's topic |

## Run

```
npm install
npm test                       # no credentials needed
node src/console.js +34600000000   # talk as that contact from the terminal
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

Persistent: `brotea-whatsapp.service`, env from `/etc/brotea/whatsapp.env`,
logs via `journalctl -u brotea-whatsapp`. Do NOT put tokens or any credentials
in this directory.
