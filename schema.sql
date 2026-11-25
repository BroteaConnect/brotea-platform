-- Brotea platform schema: the record of the platform's tables.
-- Drafted from the bootstrap mission spec (tables, state machines, department
-- keys) and first applied on 2026-07-14 (docs/bootstrap-2026-07-14.md). Fields
-- beyond the spec are the minimum the six skills needed.
-- It is a record, not a draft and not a migration. A change to it lands as
-- every change does, in a pull request with green CI; whatsapp/README.md says
-- when its tables are applied to the live database (before that pull request
-- merges) and why.
-- It is behind the live database: `factories`, `code_metrics` and
-- `projects.factory_id` were never written here (docs/social-factory-buildout.md).

begin;

-- ---------- enums (state machines from the spec) ----------
create type project_status as enum
  ('idea','landing','requirements','development','production','archived');
create type feature_status as enum
  ('proposed','analyzing','awaiting_approval','approved','implementing',
   'in_review','deployed','rejected');
create type department as enum
  ('projects','documentation','tools','deployments','alerts');
create type deployment_env as enum ('staging','production');
create type deployment_status as enum ('pending','running','succeeded','failed');
create type approval_kind as enum ('feature','deployment');
create type approval_decision as enum ('approved','rejected');
create type roadmap_status as enum ('planned','in_progress','shipped');

-- ---------- core ----------
create table projects (
  id          bigint generated always as identity primary key,
  slug        text not null unique,
  name        text not null,
  status      project_status not null default 'idea',
  repo_url    text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table users (                       -- Telegram allowlist
  id           bigint generated always as identity primary key,
  telegram_id  bigint not null unique,
  username     text,
  display_name text,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

create table topics (                      -- project <-> Telegram nexus
  id          bigint generated always as identity primary key,
  topic_id    bigint not null unique,      -- Telegram forum thread id
  project_id  bigint references projects(id) on delete cascade,
  department  department,                  -- department topics have no project
  title       text,
  created_at  timestamptz not null default now(),
  check (project_id is not null or department is not null)
);

create table requirements (                -- from the landing form
  id           bigint generated always as identity primary key,
  project_id   bigint not null references projects(id) on delete cascade,
  content      text not null,
  source       text not null default 'landing_form',
  submitted_by text,
  created_at   timestamptz not null default now()
);

create table features (
  id          bigint generated always as identity primary key,
  project_id  bigint not null references projects(id) on delete cascade,
  title       text not null,
  description text,
  status      feature_status not null default 'proposed',
  source      text not null default 'freeform', -- 'freeform' | 'template'
  template_name text,                      -- feature-templates/<name> when source='template'
  diagram_url text,                        -- set by analyze-feature
  pr_url      text,                        -- set by implement-feature
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table approvals (                   -- human decisions, never the agent
  id          bigint generated always as identity primary key,
  kind        approval_kind not null,
  feature_id  bigint references features(id) on delete cascade,
  project_id  bigint references projects(id) on delete cascade,
  env         deployment_env,              -- for kind='deployment'
  approved_by bigint not null references users(id),
  decision    approval_decision not null,
  note        text,
  created_at  timestamptz not null default now(),
  check (
    (kind = 'feature'    and feature_id is not null) or
    (kind = 'deployment' and project_id is not null and env is not null)
  )
);

create table deployments (
  id          bigint generated always as identity primary key,
  project_id  bigint not null references projects(id) on delete cascade,
  env         deployment_env not null,
  status      deployment_status not null default 'pending',
  url         text,
  commit_sha  text,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);

create table documents (                   -- mirror of each repo's /docs
  id          bigint generated always as identity primary key,
  project_id  bigint not null references projects(id) on delete cascade,
  feature_id  bigint references features(id) on delete set null,
  path        text not null,
  title       text,
  summary     text,
  updated_at  timestamptz not null default now(),
  unique (project_id, path)
);

create table roadmap_items (               -- public roadmap, curated per project
  id          bigint generated always as identity primary key,
  project_id  bigint not null references projects(id) on delete cascade,
  feature_id  bigint references features(id) on delete set null,
  title       text not null,               -- curated public wording
  description text,
  status      roadmap_status not null default 'planned',
  sort_order  int not null default 0,
  is_public   boolean not null default true,
  shipped_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table events (                      -- the black box; append-only
  id         bigint generated always as identity primary key,
  actor      text not null,                -- 'agent' | 'orchestrator' | 'human'
  event_type text not null,                -- 'entity.action'
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index events_event_type_idx on events (event_type);
create index events_created_at_idx on events (created_at);
create index features_project_status_idx on features (project_id, status);
create index topics_project_idx on topics (project_id);
create index roadmap_items_public_idx on roadmap_items (project_id, is_public, sort_order);

commit;

-- WhatsApp front door (2026-09-04). A contact is a phone that may talk to ONE
-- project's agent; whatsapp_messages is that conversation, replayed as the
-- model's context. Unknown phones are dropped and logged, never answered.
create table whatsapp_contacts (
  id           bigint generated always as identity primary key,
  phone        text not null unique,          -- E.164, e.g. +34600000000
  project_id   bigint not null references projects(id) on delete cascade,
  display_name text,
  role         text not null default 'manager' check (role in ('manager', 'agent')), -- the owner, or one of their agents
  user_id      text check (user_id is null or user_id ~ '^[a-z0-9]{15}$'), -- PocketBase users.id of the agent; no FK, other database
  locale       text not null default 'es',    -- language the agent answers in
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

create table whatsapp_messages (
  id                  bigint generated always as identity primary key,
  contact_id          bigint not null references whatsapp_contacts(id) on delete cascade,
  role                text not null check (role in ('user', 'assistant')),
  content             text not null,
  provider_message_id text,                   -- Twilio MessageSid when inbound
  created_at          timestamptz not null default now()
);

create index whatsapp_messages_contact_idx on whatsapp_messages (contact_id, id);
