// metricas-flota.mjs — job de PLATAFORMA (lunes 08:30 Madrid): mide la flota y
// cuenta lo que ha cambiado desde la última medición.
//
// Por qué semanal y no diario: el valor de esta métrica está en la TENDENCIA, y
// una tendencia con ruido diario no se lee. Semanal es una frecuencia a la que
// un humano puede reaccionar, y el digest cabe en una pantalla.
//
// El job no calcula nada: lanza `measure-fleet.mjs`, que ya sabe medir y
// guardar, y luego lee de la BD para contar la historia. Así la lógica de
// medición vive en un sitio y el job es solo el mensajero.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

export const when = { daily: '08:30', dow: [1] }; // lunes

const ROOT = new URL('../', import.meta.url).pathname.replace(/\/$/, '');
const sql = (q) => execFileSync(join(ROOT, 'scripts/db.sh'), ['-Aqt', '-F', '\t', '-c', q],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  .split('\n').filter(Boolean).map((l) => l.split('\t'));

const num = (v) => (v === '' || v === null ? null : Number(v));
const fmt = (v, d = 0) => (v === null ? '—' : v.toFixed(d));

export async function run({ notify, event, log, dryRun }) {
  // 1. medir (measure-fleet guarda las filas; aquí solo nos interesa que corra)
  const args = ['scripts/measure-fleet.mjs', ...(dryRun ? ['--dry-run'] : []), '--json'];
  let report = {};
  try {
    const out = execFileSync('node', args, {
      cwd: ROOT, encoding: 'utf8', timeout: 1500000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    report = JSON.parse(out);
  } catch (e) {
    // Si la medición falla, el digest tiene que decirlo: un informe que se calla
    // un fallo es peor que no enviar informe.
    await notify(`📉 <b>Métricas de la flota</b>\n\nLa medición ha fallado: `
      + `<code>${String(e.message).split('\n')[0].slice(0, 200)}</code>`);
    throw e;
  }

  // 2. deltas contra la penúltima medición de cada métrica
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
    `${totals.repos} repos · <b>${totals.loc}</b> líneas de código${delta('_fleet', 'loc_src', totals.loc)}`,
    `Duplicación: <b>${fmt(fleet.dup_pct, 1)}%</b>${delta('_fleet', 'dup_pct', fleet.dup_pct)}`
      + ` · ${fleet.cross_repo_clones ?? '—'} clones entre repos distintos`
      + `${delta('_fleet', 'cross_repo_clones', fleet.cross_repo_clones)}`,
  ];

  if (findings.length) {
    lineas.push('', `<b>${findings.length} incumplimiento(s) de presupuesto</b>`
      + `${altos.length ? ` · ${altos.length} grave(s)` : ''}:`);
    for (const f of findings.slice(0, 8)) {
      lineas.push(`• ${f.repo} · <code>${f.metric}</code> = ${f.value} (${f.limit})`);
    }
    if (findings.length > 8) lineas.push(`… y ${findings.length - 8} más`);
  } else {
    lineas.push('', '✅ Ningún presupuesto incumplido.');
  }

  const huecos = Object.values(report.notes ?? {}).reduce((n, o) => n + Object.keys(o).length, 0);
  if (huecos) {
    lineas.push('', `<i>${huecos} métricas no medibles hoy (falta node_modules o tsconfig en algún`
      + ` repo). Un hueco se declara; nunca se cuenta como cero.</i>`);
  }

  await event('metrics.fleet_measured', {
    repos: totals.repos, loc: totals.loc, dup_pct: fleet.dup_pct,
    cross_repo_clones: fleet.cross_repo_clones, findings: findings.length, high: altos.length, holes: huecos,
  });
  await notify(lineas.join('\n'));
  log(`digest enviado · ${findings.length} hallazgo(s), ${huecos} hueco(s)`);
  return `${totals.loc} líneas, ${findings.length} hallazgos`;
}
