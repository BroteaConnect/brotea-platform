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
//   · ctx.notify(text) sends to the project's OWN Telegram topic (topics table)
//   · --dry-run prints what would be sent and writes nothing anywhere
//
// Usage:
//   node scripts/run-jobs.mjs [--slug <slug>] [--force[=<name>]] [--dry-run] [--list]
//                             [--jobs-dir <path>]   # test a worktree before merging
// Env: DATABASE_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (never printed).
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const PROJECTS = join(ROOT, 'projects');
const ALERTS_TOPIC = '19';
const TOOLS_TOPIC = '17';   // Herramientas: donde informan los jobs de plataforma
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
const record = (type, payload) => {
  if (dryRun) return;
  sql(`INSERT INTO events (actor, event_type, payload) VALUES ('agent', '${type}', ${jsonLit(payload)})`);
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

// -- PocketBase client (superuser, lazily authenticated) ----------------------
const pbClient = (slug) => {
  const f = join(homedir(), '.config', 'brotea', `pb-${slug}.env`);
  if (!existsSync(f)) return null;
  const creds = readFileSync(f, 'utf8');
  const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  const url = pick('PB_URL');
  let token = null;
  const auth = async () => {
    if (token) return token;
    const r = await fetch(`${url}/api/collections/_superusers/auth-with-password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: pick('PB_ADMIN_EMAIL'), password: pick('PB_ADMIN_PASS') }),
    }).then((x) => x.json());
    if (!r.token) throw new Error(`PocketBase ${slug}: superuser auth failed`);
    token = r.token;
    return token;
  };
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
const send = (topic, text, html = true) =>
  execFileSync(join(ROOT, 'scripts', 'notify-telegram.sh'), [String(topic), text, ...(html ? ['-H'] : [])], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });

// -- discovery ----------------------------------------------------------------
const discover = () => {
  // --jobs-dir lets us dry-run a job from its worktree BEFORE the PR is merged;
  // production always reads the main checkout.
  if (jobsDir) {
    if (!onlySlug) throw new Error('--jobs-dir requires --slug');
    const dir = resolve(jobsDir); // import() needs an absolute path for file://
    return readdirSync(dir).sort()
      .filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && f !== 'lib.mjs')
      .map((file) => ({ slug: onlySlug, file, path: join(dir, file) }));
  }
  const found = [];
  // Jobs de PLATAFORMA: jobs/*.mjs en la raíz de la fábrica. Son trabajo del
  // chasis (medir la flota, revisar caducidades) y no de un proyecto, así que
  // avisan al topic de Herramientas en vez de al de un cliente.
  const rootJobs = join(ROOT, 'jobs');
  if (existsSync(rootJobs) && (!onlySlug || onlySlug === PLATFORM)) {
    for (const file of readdirSync(rootJobs).sort()) {
      if (!file.endsWith('.mjs') || file.endsWith('.test.mjs') || file === 'lib.mjs') continue;
      found.push({ slug: PLATFORM, file, path: join(rootJobs, file) });
    }
  }
  for (const slug of readdirSync(PROJECTS).sort()) {
    const dir = join(PROJECTS, slug, 'jobs');
    if (!existsSync(dir)) continue;
    if (onlySlug && slug !== onlySlug) continue;
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith('.mjs') || file.endsWith('.test.mjs') || file === 'lib.mjs') continue;
      found.push({ slug, file, path: join(dir, file) });
    }
  }
  return found;
};

const historyFor = (slug, name) => {
  const [r] = rows(`
    SELECT
      max(created_at) FILTER (WHERE event_type = 'scheduled_job.ran'),
      count(*) FILTER (WHERE event_type = 'scheduled_job.failed'
                       AND (created_at AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date)
    FROM events
    WHERE payload->>'slug' = '${slug}' AND payload->>'job' = '${name}'`);
  const lastRun = r && r[0] ? new Date(r[0].replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')) : null;
  return {
    lastRun,
    lastRunYmd: lastRun ? parts(lastRun).ymd : null,
    failuresToday: r ? +r[1] : 0,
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
    log: (m) => log(`  ${slug}/${name}: ${m}`),
    event: (type, payload) => record(type, { slug, job: name, ...payload }),
    notify: (text) => {
      if (dryRun) { console.log(`--- ${slug}/${name} → topic ${topic} (dry-run) ---\n${text}\n---`); return; }
      if (!topic) throw new Error(`no Telegram topic for project '${slug}'`);
      send(topic, text);
    },
  };
  try {
    const summary = await job.run(ctx);
    ran++;
    log(`✓ ${slug}/${name}${forced ? ' (forzado)' : ''}${summary ? `: ${summary}` : ''}`);
    record('scheduled_job.ran', { slug, job: name, forced, summary: summary ?? null });
  } catch (e) {
    console.error(`✖ ${slug}/${name}: ${e.message}`);
    failures.push({ slug, name, message: e.message.slice(0, 300) });
    record('scheduled_job.failed', { slug, job: name, error: e.message.slice(0, 300) });
  }
}

// -- report -------------------------------------------------------------------
if (failures.length) {
  const text = failures.map((f) => `${f.slug}/${f.name}: ${f.message}`).join(' | ').replaceAll('"', "'");
  // plain text: an error message can contain anything, including '<'
  if (!dryRun) { try { send(ALERTS_TOPIC, `🔴 Jobs con fallos: ${text}`, false); } catch {} }
  console.error(`JOBS INCOMPLETE (${failures.length} fallos, ${ran} ok)`);
  process.exit(1);
}
if (!listOnly) log(`JOBS OK (${ran} ejecutados)`);
