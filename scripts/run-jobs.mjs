#!/usr/bin/env node
// run-jobs.mjs — the chassis scheduler: runs each project's own scheduled jobs.
//
// One hourly cron entry drives this. A job is a plain ES module that a project
// keeps IN ITS OWN REPO at projects/<slug>/jobs/*.mjs — only the main checkout
// is scanned (never a worktree), so what runs in production is exactly what was
// merged through a PR.
//
//   // projects/inmobiliaria/jobs/agenda.mjs
//   export const when = { daily: '09:00' };  // or { hourly: true }, or { daily: '09:00', dow: [1..5] }
//   export async function run(ctx) { ... }   // return a string to log, or nothing
//
// (a single `export const job = { name, when, run }` object is also accepted;
// the module-level form above is the canonical one the project skills teach)
//
// What the chassis guarantees, so job code stays dumb:
//   · a job runs at most once per due window — the guard is a
//     'scheduled_job.ran' row in the platform events table, not a state file;
//     --force bypasses it explicitly. (The namespace is deliberate: the
//     orchestrator already writes its own 'job.ran'/'job.failed' events.)
//   · one job crashing never stops the others: each failure is isolated, logged
//     ('scheduled_job.failed'), alerted to Alertas, and makes the exit non-zero
//   · after 3 failures in the same day a job is skipped without further alerts
//     (the factory's max-3-retries rule, applied to scheduled work)
//   · a daily job missed while the host was down is only run within its grace
//     window (default 6 h) — a 09:00 agenda arriving at 23:00 is noise
//   · ctx.pb is an authenticated superuser client for the project's PocketBase
//     (~/.config/brotea/pb-<slug>.env); null when the project has none
//   · ctx.env is the project's job secrets, frozen, read once per run from
//     ~/.config/brotea/jobs-<slug>.env and {} when there is no such file — a
//     job that must call an external service reads its key from there, because
//     a project repo may never hold one. Nothing in it is ever printed, by the
//     chassis or by a job; it is populated under --dry-run too, so a rehearsal
//     can decide "no credentials, I would refuse" without writing or sending.
//   · ctx.notify(text) sends to the project's OWN Telegram topic (topics table);
//     it takes one string and REFUSES anything else, because a two-argument
//     call used to publish its first argument and drop the message
//   · ctx.alert(text) sends to Alertas — for a platform job whose finding is
//     not news for one project but a problem for the fleet
//   · --dry-run neutralises ctx.event, ctx.notify and ctx.alert — AND NOTHING
//     ELSE. It is NOT a sandbox. ctx.pb is still a live superuser client
//     against the project's production PocketBase, and ctx.env still holds
//     the real chassis secrets (deliberately: a rehearsal has to be able to
//     decide "I have credentials"). A job that sends or writes must therefore
//     check ctx.dryRun ITSELF, at every write and every outbound call. The
//     runner cannot do it for you.
//
// Usage:
//   node scripts/run-jobs.mjs [--slug <slug>] [--force[=<name>]] [--dry-run] [--list]
//                             [--jobs-dir <path>]   # test a worktree before merging
// Env: DATABASE_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (never printed).
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { alertFor } from './lib/job-alerts.mjs';
import { isJobFile } from './lib/job-files.mjs';
import { configPath, readEnvFile } from './lib/project-env.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const PROJECTS = join(ROOT, 'projects');
const ALERTS_TOPIC = '19';
const TOOLS_TOPIC = '17';   // "Herramientas" topic: where platform jobs report
const PLATFORM = '_platform';
const TZ = 'Europe/Madrid';
const MAX_FAILURES_PER_DAY = 3;
const DEFAULT_GRACE_HOURS = 6;

// -- args ---------------------------------------------------------------------
const argv = process.argv.slice(2);
const flag = (name) => argv.some((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const value = (name) => {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : '';
};
const onlySlug = value('slug');
const forcing = flag('force');
const forceName = forcing ? value('force') : '';
const dryRun = flag('dry-run');
const listOnly = flag('list');
const jobsDir = value('jobs-dir');

const log = (m) => console.log(`[jobs] ${m}`);

// -- platform DB (DATABASE_URL never printed) ---------------------------------
const sql = (q) => execFileSync(join(ROOT, 'scripts', 'db.sh'), ['-Aqt', '-F', '\t', '-c', q], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
});
const rows = (q) => sql(q).split('\n').filter(Boolean).map((l) => l.split('\t'));
// payloads are built here, never from user input; $j$ is stripped defensively
const jsonLit = (o) => `$j$${JSON.stringify(o).replaceAll('$j$', '')}$j$::jsonb`;
// Returns the new row's id: an alert carries it so its "📜 Ver error" button
// can read the whole reason back instead of the summary line.
const record = (type, payload) => {
  if (dryRun) return null;
  const out = sql(`INSERT INTO events (actor, event_type, payload)`
    + ` VALUES ('agent', '${type}', ${jsonLit(payload)}) RETURNING id`).trim();
  return out ? Number(out.split('\n')[0]) : null;
};

// -- clock: Madrid local time via Intl, so DST is never our problem -----------
const parts = (d) => {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
  }).formatToParts(d).reduce((a, x) => ({ ...a, [x.type]: x.value }), {});
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { ymd: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour * 60 + +p.minute, dow };
};

const hhmmToMinutes = (s) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) throw new Error(`invalid time '${s}' (expected HH:MM)`);
  return +m[1] * 60 + +m[2];
};

// -- due decision -------------------------------------------------------------
// Returns { due: boolean, why: string }. 'why' is what --list shows.
const isDue = (job, now, history) => {
  const { ymd, minutes, dow } = parts(now);
  // A mute is a human saying "I know, stop telling me" from the alert itself.
  // It suppresses the run, not only the message: a job whose failure is
  // already understood should not keep burning its three attempts a day.
  if (history.mutedUntil && history.mutedUntil > now) {
    return { due: false, why: `silenciado hasta ${history.mutedUntil.toISOString().slice(0, 16).replace('T', ' ')}` };
  }
  if (history.failuresToday >= MAX_FAILURES_PER_DAY) {
    return { due: false, why: `circuito abierto (${history.failuresToday} fallos hoy)` };
  }
  const when = job.when ?? {};
  if (when.hourly) {
    const mins = history.lastRun ? (now - history.lastRun) / 60000 : Infinity;
    return mins >= 55
      ? { due: true, why: 'horario' }
      : { due: false, why: `ejecutado hace ${Math.round(mins)} min` };
  }
  if (when.daily) {
    const target = hhmmToMinutes(when.daily);
    const grace = (when.grace ?? DEFAULT_GRACE_HOURS) * 60;
    if (when.dow && !when.dow.includes(dow)) return { due: false, why: 'otro dia de la semana' };
    if (minutes < target) return { due: false, why: `aun no (a las ${when.daily})` };
    if (minutes > target + grace) return { due: false, why: `fuera de ventana (${when.daily} +${when.grace ?? DEFAULT_GRACE_HOURS}h)` };
    if (history.lastRunYmd === ymd) return { due: false, why: 'ya ejecutado hoy' };
    return { due: true, why: `diario ${when.daily}` };
  }
  return { due: false, why: 'sin schedule (when)' };
};

// -- per-project job secrets (ctx.env) ----------------------------------------
// ~/.config/brotea/jobs-<slug>.env holds whatever a project's jobs need to
// reach an external service, because the project repo may never hold a secret
// and the cron line exports only the platform's own four variables. Read ONCE
// per run per slug, not once per job.
//
// NOTHING in it is ever printed: not in a log line, not in an event payload,
// not in an error message, not in --list. A diagnostic may name the KEYS a
// project declares — better, only how many — and never a value.
//
// It is populated under --dry-run as well, so a rehearsal can decide "I have
// no chassis credentials, I would refuse" instead of pretending it could send.
// That is safe precisely because a dry run writes nothing and sends nothing.
// Read FORGIVINGLY: this file is typed by hand, so quotes, a stray comment and
// a trailing space are the author's punctuation, not part of the key.
const jobEnvs = new Map();
const jobEnv = (slug) => {
  if (!jobEnvs.has(slug)) jobEnvs.set(slug, Object.freeze(readEnvFile(configPath(`jobs-${slug}.env`), { tolerant: true })));
  return jobEnvs.get(slug);
};

// -- PocketBase client (superuser, lazily authenticated) ----------------------
const pbClient = (slug) => {
  const f = configPath(`pb-${slug}.env`);
  if (!existsSync(f)) return null;
  // Read LITERALLY, the `^KEY=(.*)$` every other tool that opens pb-*.env uses
  // (the gates, pb-schema, the WhatsApp front door, provisioning). This file is
  // machine-written and must have exactly ONE reading: a cleverer one here
  // would truncate a hand-rotated password at a ` #` or eat its quotes, and
  // then only the cron would fail superuser auth while every other tool
  // reported the credentials fine — the worst kind of bug to diagnose.
  const creds = readEnvFile(f);
  const url = creds.PB_URL;
  // Memoise the PROMISE, not the resolved token. Caching the token only helps
  // once the first login has finished, so a job doing `Promise.all([a, b, c])`
  // fired three concurrent logins and PocketBase rate-limited two of them:
  // `resumen` failed every evening for a week while `agenda`, which asks for
  // one collection, never did. One in-flight login is shared by everyone.
  let pending = null;
  const auth = () => (pending ??= fetch(`${url}/api/collections/_superusers/auth-with-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: creds.PB_ADMIN_EMAIL, password: creds.PB_ADMIN_PASS }),
  })
    .then((x) => x.json())
    .then((r) => {
      if (!r.token) throw new Error(`PocketBase ${slug}: superuser auth failed`
        + `${r.message ? ` (${r.message})` : ''}`);
      return r.token;
    })
    // A failed login must not be cached, or every later call in the same run
    // replays the same rejection without ever retrying.
    .catch((e) => { pending = null; throw e; }));
  const call = async (method, path, body) => {
    const res = await fetch(`${url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: await auth() },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (res.status >= 300) throw new Error(`PocketBase ${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  // Pages through the collection so a job never silently sees only page 1.
  const list = async (collection, { filter = '', sort = '', expand = '', perPage = 200, max = 5000 } = {}) => {
    const out = [];
    for (let page = 1; out.length < max; page++) {
      const qs = new URLSearchParams({ page: String(page), perPage: String(perPage) });
      // sort is opt-in on purpose: PocketBase >= 0.23 rejects sort=-created
      // unless the collection actually declares the autodate field.
      if (sort) qs.set('sort', sort);
      if (filter) qs.set('filter', filter);
      if (expand) qs.set('expand', expand);
      const data = await call('GET', `/api/collections/${collection}/records?${qs}`);
      out.push(...data.items);
      if (page >= data.totalPages || data.items.length === 0) break;
    }
    return out;
  };
  // Shaped like the official PocketBase JS SDK — pb.collection(x).getFullList() —
  // so job code reads like the SDK docs, without the per-project dependency.
  return {
    url,
    list,
    collection: (name) => ({
      getFullList: (opts) => list(name, opts),
      getOne: (id, { expand = '' } = {}) =>
        call('GET', `/api/collections/${name}/records/${id}${expand ? `?expand=${expand}` : ''}`),
      create: (body) => call('POST', `/api/collections/${name}/records`, body),
      update: (id, body) => call('PATCH', `/api/collections/${name}/records/${id}`, body),
      delete: (id) => call('DELETE', `/api/collections/${name}/records/${id}`),
    }),
  };
};

// -- Telegram -----------------------------------------------------------------
const topicFor = (slug) => {
  if (slug === PLATFORM) return TOOLS_TOPIC;
  const r = rows(`SELECT t.topic_id FROM topics t JOIN projects p ON p.id = t.project_id WHERE p.slug = '${slug.replaceAll("'", "''")}' LIMIT 1`);
  return r.length ? r[0][0] : null;
};
// Jobs write Telegram HTML (<b>…</b>) and are responsible for escaping their
// data — that is the documented ctx.notify contract in the project skills.
const send = (topic, text, html = true, buttons = '') => {
  try {
    return execFileSync(join(ROOT, 'scripts', 'notify-telegram.sh'), [
      String(topic), text, ...(html ? ['-H'] : []), ...(buttons ? ['-b', buttons] : []),
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`notify topic ${topic}: ${reason(e)}`);
  }
};

// An execFileSync failure puts `Command failed: <the whole command>` at the
// FRONT of e.message — arguments included, and one of those arguments is a
// multi-line Telegram message. Slicing from the start therefore kept the
// command and dropped the reason: every stored failure read as 300 characters
// of digest, and the actual `telegram send failed: <description>` our tools
// write to stderr never survived. Prefer stderr; fall back to the message.
const reason = (e) => (String(e?.stderr ?? '').trim() || String(e?.message ?? e)).slice(0, 300);

// -- discovery ----------------------------------------------------------------
const discover = () => {
  // --jobs-dir lets us dry-run a job from its worktree BEFORE the PR is merged;
  // production always reads the main checkout.
  if (jobsDir) {
    if (!onlySlug) throw new Error('--jobs-dir requires --slug');
    const dir = resolve(jobsDir); // import() needs an absolute path for file://
    return readdirSync(dir).sort()
      .filter(isJobFile)
      .map((file) => ({ slug: onlySlug, file, path: join(dir, file) }));
  }
  const found = [];
  // PLATFORM jobs: jobs/*.mjs at the factory root. They are chassis work
  // (measuring the fleet, checking expirations) and not a project's, so they
  // report to the Herramientas topic instead of a client's.
  const rootJobs = join(ROOT, 'jobs');
  if (existsSync(rootJobs) && (!onlySlug || onlySlug === PLATFORM)) {
    for (const file of readdirSync(rootJobs).sort()) {
      if (!isJobFile(file)) continue;
      found.push({ slug: PLATFORM, file, path: join(rootJobs, file) });
    }
  }
  for (const slug of readdirSync(PROJECTS).sort()) {
    const dir = join(PROJECTS, slug, 'jobs');
    if (!existsSync(dir)) continue;
    if (onlySlug && slug !== onlySlug) continue;
    for (const file of readdirSync(dir).sort()) {
      if (!isJobFile(file)) continue;
      found.push({ slug, file, path: join(dir, file) });
    }
  }
  return found;
};

const stamp = (s) => (s ? new Date(s.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')) : null);

const historyFor = (slug, name) => {
  const [r] = rows(`
    SELECT
      max(created_at) FILTER (WHERE event_type = 'scheduled_job.ran'),
      count(*) FILTER (WHERE event_type = 'scheduled_job.failed'
                       AND (created_at AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date),
      -- The LATEST mute decision wins, not the longest one: with max(until) a
      -- 24 h silence could never be lifted early, because a shorter mute
      -- written afterwards would lose to the one already stored.
      (array_agg(payload->>'until' ORDER BY id DESC)
         FILTER (WHERE event_type = 'scheduled_job.muted'))[1]
    FROM events
    WHERE payload->>'slug' = '${slug}' AND payload->>'job' = '${name}'`);
  const lastRun = stamp(r && r[0]);
  return {
    lastRun,
    lastRunYmd: lastRun ? parts(lastRun).ymd : null,
    failuresToday: r ? +r[1] : 0,
    mutedUntil: r && r[2] ? new Date(r[2]) : null,
  };
};

// -- run ----------------------------------------------------------------------
const now = new Date();
const failures = [];
let ran = 0;

for (const { slug, file, path } of discover()) {
  let job;
  try {
    const mod = await import(`file://${path}`);
    job = mod.job ?? mod;
    if (typeof job.run !== 'function') throw new Error('module exports no run() function');
  } catch (e) {
    console.error(`✖ ${slug}/${file}: carga: ${e.message}`);
    failures.push({ slug, name: file, message: `carga: ${e.message}` });
    continue;
  }
  const name = job.name ?? file.replace(/\.mjs$/, '');
  const history = historyFor(slug, name);
  const forced = forcing && (!forceName || forceName === name);
  const { due, why } = isDue(job, now, history);

  if (listOnly) {
    log(`${slug}/${name} — ${due ? 'TOCA' : 'no'}: ${why}`);
    continue;
  }
  if (!due && !forced) { log(`· ${slug}/${name}: ${why}`); continue; }

  const topic = topicFor(slug);
  const ctx = {
    slug, now, dryRun,
    pb: pbClient(slug),
    env: jobEnv(slug),
    log: (m) => log(`  ${slug}/${name}: ${m}`),
    event: (type, payload) => record(type, { slug, job: name, ...payload }),
    // notify() takes ONE string and goes to the project's own topic. It used
    // to accept a second argument silently, so `notify(19, message)` in
    // rule-audit.mjs would have published the string "19" to the wrong topic
    // and dropped the finding — on the one alert that says a fleet database is
    // open. Anything but a string is now a refusal, and alert() is the
    // supported way to reach Alertas.
    notify: (text) => {
      if (typeof text !== 'string') {
        throw new Error(`notify(text) takes one string; got ${typeof text}.`
          + ' Use alert(text) to reach the Alertas topic.');
      }
      if (dryRun) { console.log(`--- ${slug}/${name} → topic ${topic} (dry-run) ---\n${text}\n---`); return; }
      if (!topic) throw new Error(`no Telegram topic for project '${slug}'`);
      send(topic, text);
    },
    alert: (text) => {
      if (dryRun) { console.log(`--- ${slug}/${name} → topic ${ALERTS_TOPIC} (dry-run) ---\n${text}\n---`); return; }
      send(ALERTS_TOPIC, text);
    },
  };
  try {
    const summary = await job.run(ctx);
    ran++;
    log(`✓ ${slug}/${name}${forced ? ' (forzado)' : ''}${summary ? `: ${summary}` : ''}`);
    record('scheduled_job.ran', { slug, job: name, forced, summary: summary ?? null });
  } catch (e) {
    console.error(`✖ ${slug}/${name}: ${reason(e)}`);
    const why = reason(e);
    const eventId = record('scheduled_job.failed', { slug, job: name, error: why });
    failures.push({ slug, name, message: why, eventId });
  }
}

// -- report -------------------------------------------------------------------
// One alert per failing job, not one blob for all of them: an alert you cannot
// act on from the phone is an alert that gets scrolled past. This ran daily for
// a week against a broken `resumen` and nobody triaged it, which is the whole
// reason the buttons exist. Callback data is "<ns>:<payload>" and is routed by
// brotea-bot (bot/src/callbacks/ops.js).
if (failures.length) {
  if (!dryRun) {
    for (const f of failures) {
      const { text, buttons, dropped } = alertFor(f);
      if (dropped.length) log(`aviso: ${f.slug}/${f.name} no cabe en callback_data, sin botones: ${dropped.join(', ')}`);
      try { send(ALERTS_TOPIC, text, false, buttons); } catch (e) { console.error(`[jobs] alert failed: ${reason(e)}`); }
    }
  }
  console.error(`JOBS INCOMPLETE (${failures.length} fallos, ${ran} ok)`);
  process.exit(1);
}
if (!listOnly) log(`JOBS OK (${ran} ejecutados)`);
