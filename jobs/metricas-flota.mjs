// metricas-flota.mjs — PLATFORM job (Monday 08:30 Madrid): measures the fleet
// and reports what has changed since the last measurement.
//
// Why weekly and not daily: the value of this metric is in the TREND, and a
// trend with daily noise cannot be read. Weekly is a frequency a human can
// react to, and the digest fits on one screen.
//
// The job computes nothing: it launches `measure-fleet.mjs`, which already
// knows how to measure and store, and then reads from the DB to tell the
// story. That way the measuring logic lives in one place and the job is just
// the messenger.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { holesIn } from '../scripts/metrics/normalize.mjs';

export const when = { daily: '08:30', dow: [1] }; // Monday

const ROOT = new URL('../', import.meta.url).pathname.replace(/\/$/, '');
const sql = (q) => execFileSync(join(ROOT, 'scripts/db.sh'), ['-Aqt', '-F', '\t', '-c', q],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  .split('\n').filter(Boolean).map((l) => l.split('\t'));

const num = (v) => (v === '' || v === null ? null : Number(v));
// The digest goes out as HTML, and a collector note is data we did not write:
// an unescaped '<' or '&' would make Telegram reject the whole message. That
// failure mode already cost this job a month of silence.
const esc = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const fmt = (v, d = 0) => (v === null ? '—' : v.toFixed(d));

export async function run({ notify, event, log, dryRun }) {
  // 1. measure (measure-fleet stores the rows; here we only care that it runs)
  const args = ['scripts/measure-fleet.mjs', ...(dryRun ? ['--dry-run'] : []), '--json'];
  let report = {};
  try {
    const out = execFileSync('node', args, {
      cwd: ROOT, encoding: 'utf8', timeout: 1500000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    report = JSON.parse(out);
  } catch (e) {
    // If the measurement fails, the digest has to say so: a report that keeps
    // quiet about a failure is worse than sending no report at all.
    // (Telegram payload stays Spanish: humans read it there.)
    await notify(`📉 <b>Métricas de la flota</b>\n\nLa medición ha fallado: ` // lang-sweep: allow — Telegram payload
      + `<code>${String(e.message).split('\n')[0].slice(0, 200)}</code>`);
    throw e;
  }

  // 2. deltas against the second-to-last measurement of each metric
  const prev = new Map();
  for (const [repo, metric, value] of sql(`
    SELECT repo, metric, value FROM (
      SELECT repo, metric, value,
             row_number() OVER (PARTITION BY repo, metric ORDER BY measured_at DESC) AS rn
      FROM code_metrics
    ) t WHERE rn = 2`)) {
    prev.set(`${repo}|${metric}`, num(value));
  }

  const fleet = report.measured?._fleet ?? {};
  const totals = Object.entries(report.measured ?? {})
    .filter(([r]) => !r.startsWith('_'))
    .reduce((a, [, m]) => ({ loc: a.loc + (m.loc_src ?? 0), repos: a.repos + 1 }), { loc: 0, repos: 0 });

  const delta = (repo, metric, current) => {
    const before = prev.get(`${repo}|${metric}`);
    if (before === null || before === undefined || current === null || current === undefined) return '';
    const d = current - before;
    if (Math.abs(d) < 0.01) return '';
    return ` (${d > 0 ? '+' : ''}${Number(d.toFixed(2))})`;
  };

  const findings = report.findings ?? [];
  const altos = findings.filter((f) => f.severity === 'high');
  const lineas = [
    `📊 <b>Métricas de la flota</b>`,
    '',
    `${totals.repos} repos · <b>${totals.loc}</b> líneas de código${delta('_fleet', 'loc_src', totals.loc)}`, // lang-sweep: allow — Telegram payload
    `Duplicación: <b>${fmt(fleet.dup_pct, 1)}%</b>${delta('_fleet', 'dup_pct', fleet.dup_pct)}`
      + ` · ${fleet.cross_repo_clones ?? '—'} clones entre repos distintos`
      + `${delta('_fleet', 'cross_repo_clones', fleet.cross_repo_clones)}`,
  ];

  if (findings.length) {
    lineas.push('', `<b>${findings.length} incumplimiento(s) de presupuesto</b>`
      + `${altos.length ? ` · ${altos.length} grave(s)` : ''}:`);
    for (const f of findings.slice(0, 8)) {
      lineas.push(`• ${f.repo} · <code>${f.metric}</code> = ${f.value} (${f.limit})`);
      // Where the collector explained the value, say it: "features_behind = 1"
      // is a number nobody can act on, "auth 1.1.0 → 1.3.0" is a task.
      const note = report.notes?.[f.repo]?.[f.metric];
      if (note) lineas.push(`   ↳ ${esc(note)}`);
    }
    if (findings.length > 8) lineas.push(`… y ${findings.length - 8} más`); // lang-sweep: allow — Telegram payload
  } else {
    lineas.push('', '✅ Ningún presupuesto incumplido.');
  }

  // Only a metric with no number is a hole; a note explaining a value is not.
  // Overstating them makes the one sentence about unmeasured metrics untrue.
  const huecos = holesIn(report.measured, report.notes).length;
  if (huecos) {
    lineas.push('', `<i>${huecos} métricas no medibles hoy (falta node_modules o tsconfig en algún` // lang-sweep: allow — Telegram payload
      + ` repo). Un hueco se declara; nunca se cuenta como cero.</i>`); // lang-sweep: allow — Telegram payload
  }

  await event('metrics.fleet_measured', {
    repos: totals.repos, loc: totals.loc, dup_pct: fleet.dup_pct,
    cross_repo_clones: fleet.cross_repo_clones, findings: findings.length, high: altos.length, holes: huecos,
  });
  await notify(lineas.join('\n'));
  log(`digest sent · ${findings.length} finding(s), ${huecos} hole(s)`);
  return `${totals.loc} lines, ${findings.length} findings`;
}
