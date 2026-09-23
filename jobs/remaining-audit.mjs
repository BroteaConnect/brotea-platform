// remaining-audit.mjs — every morning, say what is left, and whether it moved.
//
// The owner reads the state of the work when a session is closed, not while
// one is open: a summary that only exists in a terminal scrollback dies with
// the session. This job asks the same three questions a person would and
// answers them from the real system, never from a document that says "done":
//
//   1. Which phase of the estate build-out is the work in? Run the gate
//      scripts in order; the first one that fails is where the work is, and
//      an earlier phase failing again is a regression, said by name.
//   2. Which features rows are still open, for how long, and does their PR
//      agree with the row (a merged PR under `in_review` is a stale row).
//   3. Which scheduled jobs failed in the last day.
//
// Then it compares with its own previous answer (the `platform.remaining_audited`
// event) so the report opens with what changed since yesterday. It computes
// nothing the gates do not: `scripts/estate-gates/e*.mjs` are the truth, this
// is the messenger. The report goes to the Herramientas topic — and to Slack
// as well when a webhook is configured — so the answer is never lost in silence.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const when = { daily: '07:30' }; // after the agenda; before anyone opens a laptop

const ROOT = new URL('../', import.meta.url).pathname.replace(/\/$/, '');
const GATES = join(ROOT, 'scripts', 'estate-gates');
const PLAN = join(ROOT, 'docs', 'estate-buildout.md');
// e1's G2 applies the schema to the live instance. A report never writes.
const GATE_ARGS = { E1: ['--no-apply'] };
const GATE_TIMEOUT_MS = 15 * 60_000;
const STALE_DAYS = 7;
const EVENT = 'platform.remaining_audited';

const sql = (q) => execFileSync(join(ROOT, 'scripts/db.sh'), ['-Aqt', '-F', '\t', '-c', q],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  .split('\n').filter(Boolean).map((l) => l.split('\t'));

// -- pure parts, tested in remaining-audit.test.mjs ---------------------------

/** One gate script's stdout → { ok, total, passed, failing: [{ id, msg }] }. */
export function parseGate(out) {
  const failing = [];
  const skipped = [];
  let ok = 0;
  let total = 0;
  for (const line of String(out).split('\n')) {
    const m = line.match(/^(PASS|FAIL)\s+\[(G\d+)\]\s+(.*)$/);
    if (!m) continue;
    // e1 --no-apply prints its write as `FAIL [G2] not run: …`. Not written
    // is not broken: a report never writes, so the assertion is skipped and
    // said so, not counted against the phase.
    if (m[1] === 'FAIL' && m[3].startsWith('not run:')) { skipped.push({ id: m[2], msg: m[3].trim() }); continue; }
    total++;
    if (m[1] === 'PASS') ok++;
    else failing.push({ id: m[2], msg: m[3].trim() });
  }
  // A gate that crashed before its summary line prints no verdict: never
  // read "0 failures" as a pass.
  const summarised = /^(PASS|FAIL)\s+E\d+: \d+\/\d+ assertions/m.test(String(out));
  return { ok, total, failing, skipped, passed: summarised && total > 0 && failing.length === 0 };
}

/** The phases the plan of record declares (`### E<n> — …` headings), in order. */
export function plannedPhases(markdown) {
  return [...String(markdown).matchAll(/^### (E\d+) — /gm)].map((m) => m[1]);
}

/** What changed since the previous report: short lines, empty when nothing did. */
export function diff(previous, current) {
  const lines = [];
  if (!previous) return lines;
  const before = new Map((previous.phases ?? []).map((p) => [p.phase, p]));
  for (const p of current.phases) {
    const b = before.get(p.phase);
    if (!b) { lines.push(`${p.phase}: gate nuevo, ${p.ok}/${p.total}`); continue; } // lang-sweep: allow
    if (b.passed && !p.passed) lines.push(`${p.phase}: REGRESIÓN, pasaba y ahora ${p.ok}/${p.total}`); // lang-sweep: allow
    else if (!b.passed && p.passed) lines.push(`${p.phase}: cerrada ✔`); // lang-sweep: allow
    else if (b.ok !== p.ok || b.total !== p.total) lines.push(`${p.phase}: ${b.ok}/${b.total} → ${p.ok}/${p.total}`);
  }
  const was = new Set((previous.pending ?? []).map((f) => f.id));
  const is = new Set(current.pending.map((f) => f.id));
  const closed = [...was].filter((id) => !is.has(id));
  const opened = [...is].filter((id) => !was.has(id));
  if (closed.length) lines.push(`features cerradas: #${closed.join(', #')}`); // lang-sweep: allow
  if (opened.length) lines.push(`features nuevas: #${opened.join(', #')}`); // lang-sweep: allow
  return lines;
}

// -- rendering: one message, two dialects -------------------------------------
// Segments are strings or { b: text }. Slack wants mrkdwn and escapes only
// &, <, >; Telegram wants its HTML subset and rejects an unescaped '<'.
const escHtml = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const render = (lines, dialect) => lines.map((segs) => (Array.isArray(segs) ? segs : [segs]).map((s) => {
  if (typeof s === 'string') return escHtml(s);
  return dialect === 'slack' ? `*${escHtml(s.b)}*` : `<b>${escHtml(s.b)}</b>`;
}).join('')).join('\n');

const trim = (s, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// -- the three questions ------------------------------------------------------
const runGates = (log) => {
  const phases = [];
  if (!existsSync(GATES)) return phases;
  for (const file of readdirSync(GATES).filter((f) => /^e\d+\.mjs$/.test(f)).sort()) {
    const phase = file.replace('.mjs', '').toUpperCase();
    log(`gate ${phase}…`);
    const r = spawnSync('node', [join(GATES, file), ...(GATE_ARGS[phase] ?? [])],
      { cwd: ROOT, encoding: 'utf8', timeout: GATE_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    const parsed = parseGate(`${r.stdout ?? ''}\n${r.stderr ?? ''}`);
    if (r.error) parsed.failing.push({ id: 'G?', msg: `the gate did not finish: ${r.error.message}` });
    phases.push({ phase, ...parsed });
    if (!parsed.passed) break; // the first failing phase is where the work is
  }
  return phases;
};

const prState = (url) => {
  if (!url) return '';
  try {
    return execFileSync('gh', ['pr', 'view', url, '--json', 'state', '-q', '.state'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return '?'; }
};

const pendingFeatures = () => sql(`
  SELECT f.id, p.slug, f.title, f.status, coalesce(f.pr_url, ''),
         extract(day from now() - f.updated_at)::int
  FROM features f JOIN projects p ON p.id = f.project_id
  WHERE f.status NOT IN ('deployed', 'rejected')
  ORDER BY p.slug, f.id`).map(([id, slug, title, status, pr, days]) => ({
  id: +id, slug, title, status, pr, days: +days, prState: prState(pr),
}));

const failedJobs = () => sql(`
  SELECT payload->>'slug', payload->>'job', count(*)
  FROM events
  WHERE event_type = 'scheduled_job.failed' AND created_at > now() - interval '24 hours'
  GROUP BY 1, 2 ORDER BY 3 DESC`).map(([slug, job, n]) => ({ slug, job, count: +n }));

const previousReport = () => {
  const [row] = sql(`SELECT payload FROM events WHERE event_type = '${EVENT}' ORDER BY id DESC LIMIT 1`);
  try { return row ? JSON.parse(row[0]) : null; } catch { return null; }
};

// -- transport ----------------------------------------------------------------
// notify-slack.sh exits 78 when no webhook is configured: that is "not here",
// not a failure, and the report goes to Herramientas instead.
const sendSlack = (text) => {
  const r = spawnSync(join(ROOT, 'scripts/notify-slack.sh'), [text], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status === 78) return false;
  if (r.status !== 0) throw new Error(`slack: ${String(r.stderr).trim().slice(0, 300)}`);
  return true;
};

export async function run({ notify, event, log, dryRun, now }) {
  const phases = runGates(log);
  const planned = existsSync(PLAN) ? plannedPhases(readFileSync(PLAN, 'utf8')) : [];
  const pending = pendingFeatures();
  const failed = failedJobs();
  const current = {
    phases: phases.map(({ phase, ok, total, passed, failing }) => ({ phase, ok, total, passed, failing: failing.map((f) => f.id) })),
    current: phases.find((p) => !p.passed)?.phase ?? planned.find((p) => !phases.some((q) => q.phase === p)) ?? null,
    pending: pending.map(({ id, slug, status, prState: pr }) => ({ id, slug, status, pr })),
    failed_jobs: failed,
  };
  const previous = previousReport();
  const changes = diff(previous, current);

  // lang-sweep: allow — the report is read by the team, Spanish by rule
  const date = now.toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'long' });
  const lines = [[{ b: `Qué queda — ${date}` }]]; // lang-sweep: allow
  if (changes.length) lines.push('', [{ b: 'Desde el último informe' }], ...changes.map((c) => `· ${c}`)); // lang-sweep: allow
  else lines.push('', previous ? 'Sin cambios desde el último informe.' : 'Primer informe.'); // lang-sweep: allow

  lines.push('', [{ b: 'Inmobiliaria' }]);
  for (const p of phases) {
    lines.push(`${p.passed ? '✔' : '✖'} ${p.phase} ${p.ok}/${p.total}`);
    for (const f of p.failing) lines.push(`   ${f.id}: ${trim(f.msg)}`);
    for (const f of p.skipped) lines.push(`   ${f.id}: ${trim(f.msg)}`);
  }
  const notReached = planned.filter((p) => !phases.some((q) => q.phase === p));
  if (notReached.length) {
    const noGate = notReached.filter((p) => !existsSync(join(GATES, `${p.toLowerCase()}.mjs`)));
    lines.push(`· pendientes: ${notReached.join(', ')}${noGate.length ? ` (sin gate aún: ${noGate.join(', ')})` : ''}`); // lang-sweep: allow
  }

  lines.push('', [{ b: `Features abiertas (${pending.length})` }]); // lang-sweep: allow
  for (const f of pending) {
    const flags = [];
    if (f.days >= STALE_DAYS) flags.push(`${f.days} días parada`); // lang-sweep: allow
    if (f.prState === 'MERGED' && f.status !== 'deployed') flags.push('PR ya mergeado, fila sin cerrar'); // lang-sweep: allow
    if (f.prState === 'OPEN') flags.push('PR abierto'); // lang-sweep: allow
    lines.push(`· ${f.slug} #${f.id} ${f.status} — ${trim(f.title, 60)}${flags.length ? ` (${flags.join('; ')})` : ''}`);
  }

  if (failed.length) {
    lines.push('', [{ b: 'Jobs fallidos en 24 h' }]); // lang-sweep: allow
    for (const j of failed) lines.push(`· ${j.slug}/${j.job} ×${j.count}`);
  }

  await event(EVENT, current);

  const slackText = render(lines, 'slack');
  if (dryRun) { console.log(`--- remaining-audit → slack (dry-run) ---\n${slackText}\n---`); }
  let channel = 'slack';
  // Telegram is the channel the team reads; Slack is an optional extra, not a
  // missing one, so its absence is never announced in the report.
  if (!dryRun && !sendSlack(slackText)) {
    channel = 'telegram';
    notify(render(lines, 'telegram'));
  }
  const summary = `${current.current ?? 'todo cerrado'} · ${pending.length} features abiertas · ${channel}`; // lang-sweep: allow
  log(summary);
  return summary;
}
