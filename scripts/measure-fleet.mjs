#!/usr/bin/env node
// measure-fleet.mjs — mide la flota y la plataforma, y guarda una fila por
// (repo, commit, métrica) en la BD. SOLO LECTURA sobre el código: no formatea,
// no arregla, no commitea. Un auditor que repara no es fiable para informar.
//
//   node scripts/measure-fleet.mjs [--repo <slug>] [--dry-run] [--json]
//                                 [--baseline] [--fail-on low|medium|high]
//
// Diseño (el porqué, que es lo que no se ve en el código):
// - La INTERPRETACIÓN de la salida de cada herramienta vive en
//   scripts/metrics/normalize.mjs, es pura y está testeada con muestras reales.
//   Aquí solo hay fontanería: lanzar procesos y persistir.
// - Cada colector está AISLADO y con timeout: una herramienta que se cuelga o
//   que cambia de formato no puede tumbar la medición de los otros doce repos.
// - Lo que no se puede medir se guarda como NULL con su nota. Nunca 0: un 0
//   falso aprueba presupuestos y miente en las tendencias.
// - Se mide el checkout de `main`, no el árbol de trabajo (que puede tener
//   cambios sin commitear — auditar el disco es auditar mi mesa).
import { execFileSync } from 'node:child_process';
import {
  existsSync, readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync, cpSync, symlinkSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  intrinsic, fromKnip, fromDepcruise, fromTypeCoverage, fromJscpd,
  crossRepoClones, conformance,
} from './metrics/normalize.mjs';
import { evaluate, failsOn, baseline } from './metrics/budgets.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'node_modules', '.bin');
const QUALITY = join(ROOT, 'quality');
const TMP = join(ROOT, 'tmp', 'metrics');
const SRC_EXT = /\.(astro|ts|tsx|js|mjs|cjs)$/;
const SKIP_DIR = /^(node_modules|dist|\.astro|\.git|wt-.*|analysis|backups|tmp)$/;

// Vocabulario de métricas: dirección, holgura para la línea base y severidad.
// Añadir una métrica es añadir una entrada aquí (y su normalizador).
const METRIC_SPEC = {
  dup_pct: { direction: 'down', slack: 2, severity: 'medium' },
  cross_repo_clones: { direction: 'down', slack: 2, severity: 'medium' },
  dead_files: { direction: 'down', slack: 0, severity: 'high' },
  dead_exports: { direction: 'down', slack: 2, severity: 'low' },
  unlisted_deps: { direction: 'down', slack: 0, severity: 'high' , absolute: true },
  dep_cycles: { direction: 'down', slack: 0, severity: 'high' , absolute: true },
  dep_violations: { direction: 'down', slack: 0, severity: 'high' , absolute: true },
  type_coverage_pct: { direction: 'up', slack: 0.5, severity: 'medium' },
  largest_file_loc: { direction: 'down', slack: 50, severity: 'low' },
  theme_missing: { direction: 'down', slack: 0, severity: 'high' , absolute: true },
  theme_behind: { direction: 'down', slack: 0, severity: 'medium' , absolute: true },
  i18n_runtime_behind: { direction: 'down', slack: 0, severity: 'medium' , absolute: true },
  composer_behind: { direction: 'down', slack: 0, severity: 'low' },
  gate_missing_typecheck: { direction: 'down', slack: 0, severity: 'medium' },
  gate_missing_locales: { direction: 'down', slack: 0, severity: 'high' , absolute: true },
  deployed_behind: { direction: 'down', slack: 0, severity: 'medium', absolute: true },
};

// -- args ---------------------------------------------------------------------
const argv = process.argv.slice(2);
const has = (f) => argv.includes(`--${f}`);
const val = (f) => { const i = argv.indexOf(`--${f}`); return i >= 0 ? argv[i + 1] : null; };
const onlyRepo = val('repo');
const dryRun = has('dry-run');
const asJson = has('json');
const makeBaseline = has('baseline');
const failOn = val('fail-on');

const log = (m) => { if (!asJson) console.log(m); };
const sh = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 240000, ...opts });

// -- catálogos: qué exige la fábrica HOY --------------------------------------
const catalog = {
  theme: JSON.parse(readFileSync(join(ROOT, 'themes/brotea/theme.json'), 'utf8')).version,
  i18nRuntime: JSON.parse(readFileSync(join(ROOT, 'i18n/locales.json'), 'utf8')).runtime,
  composer: (readFileSync(join(ROOT, 'cli/brotea.mjs'), 'utf8').match(/VERSION = '([^']+)'/) || [])[1],
};

// -- dominios de Coolify (una sola llamada, cacheada) -------------------------
// El nombre de la app en Coolify es el slug o "<slug>-landing" (histórico).
let domainsCache = null;
const domainOf = (slug) => {
  if (domainsCache === null) {
    domainsCache = new Map();
    try {
      const out = sh('node', [join(ROOT, 'scripts/coolify-api.mjs'), 'GET', '/applications'],
        { maxBuffer: 32 * 1024 * 1024 });
      for (const app of JSON.parse(out.split('\n').slice(1).join('\n'))) {
        const fqdn = (app.fqdn || '').split(',')[0].trim();
        if (fqdn) domainsCache.set(app.name, fqdn);
      }
    } catch { /* sin Coolify: el colector lo reporta como hueco */ }
  }
  return domainsCache.get(slug) ?? domainsCache.get(`${slug}-landing`) ?? null;
};

// -- descubrimiento -----------------------------------------------------------
const listSources = (dir, base = dir, out = []) => {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.test(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) listSources(p, base, out);
    else if (SRC_EXT.test(name)) {
      out.push({ path: p.slice(base.length + 1), lines: readFileSync(p, 'utf8').split('\n').length });
    }
  }
  return out;
};

const repos = () => {
  const found = [];
  const pdir = join(ROOT, 'projects');
  if (existsSync(pdir)) {
    for (const slug of readdirSync(pdir).sort()) {
      if (!existsSync(join(pdir, slug, '.git'))) continue;
      if (onlyRepo && slug !== onlyRepo) continue;
      found.push({ slug, dir: join(pdir, slug), kind: 'project' });
    }
  }
  if (!onlyRepo || onlyRepo === '_platform') {
    found.push({ slug: '_platform', dir: ROOT, kind: 'platform' });
  }
  return found;
};

// -- medir SIEMPRE lo que está mergeado ---------------------------------------
// El checkout local puede ir por detrás de origin/main (a mí me pasó: mergeé
// tres PRs y nunca hice pull, así que la primera medición describía un estado
// que ya no existía). Se mide un worktree efímero de origin/main: no toca el
// checkout —que además es producción para bot y orquestador— y garantiza que la
// métrica describe lo que de verdad está en main.
//
// El node_modules del clon se enlaza dentro del worktree para que knip y
// type-coverage puedan resolver: es un enlace en un directorio temporal que
// nunca se commitea (a diferencia del que rompió un despliegue esta mañana).
function withMergedCheckout(repo, fn) {
  if (repo.kind === 'platform') return fn(repo); // la plataforma ES el repo
  const tmp = join(TMP, 'checkout', repo.slug);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(dirname(tmp), { recursive: true });
  try { sh('git', ['-C', repo.dir, 'fetch', '-q', 'origin'], { timeout: 120000 }); } catch {}
  let sha = '';
  try { sha = sh('git', ['-C', repo.dir, 'rev-parse', 'origin/main']).trim().slice(0, 12); } catch {}
  try {
    sh('git', ['-C', repo.dir, 'worktree', 'add', '--detach', '-q', tmp, 'origin/main']);
  } catch (e) {
    return fn({ ...repo, stale: String(e.message).split('\n')[0].slice(0, 120) });
  }
  try {
    const nm = join(repo.dir, 'node_modules');
    if (existsSync(nm)) { try { symlinkSync(nm, join(tmp, 'node_modules')); } catch {} }
    return fn({ ...repo, dir: tmp, sha });
  } finally {
    try { sh('git', ['-C', repo.dir, 'worktree', 'remove', '--force', tmp]); } catch {}
    rmSync(tmp, { recursive: true, force: true });
  }
}

// -- colectores: cada uno aislado, con su motivo de omisión --------------------
// Devuelven { metrics, notes }. Nunca lanzan: un fallo es un dato, no un corte.
const collectors = {
  intrinsic: ({ dir }) => ({ metrics: intrinsic(listSources(dir)), notes: {} }),

  knip: ({ dir, kind }) => {
    if (kind !== 'project') return { skip: 'knip necesita una config propia para la plataforma' };
    // knip resuelve las rutas de su config RELATIVAS AL FICHERO de config, así
    // que la compartida hay que dejarla dentro del repo mientras se mide.
    const tmpCfg = join(dir, 'knip.json');
    const hadCfg = existsSync(tmpCfg);
    if (hadCfg) return { skip: 'el repo ya trae knip.json propio' };
    try {
      cpSync(join(QUALITY, 'knip.json'), tmpCfg);
      // knip sale con código != 0 cuando ENCUENTRA hallazgos, como un linter:
      // el JSON de stdout es válido igualmente y es lo que nos interesa.
      let out = '';
      try { out = sh(join(BIN, 'knip'), ['--reporter', 'json', '--no-progress'], { cwd: dir }); }
      catch (e) { out = String(e.stdout ?? ''); if (!out.trim()) throw e; }
      const m = fromKnip(JSON.parse(out || '{}'));
      // sin node_modules, knip no puede juzgar dependencias: hueco honesto
      if (!existsSync(join(dir, 'node_modules'))) {
        return { metrics: { dead_files: m.dead_files, dead_exports: m.dead_exports, unused_deps: null, unlisted_deps: null },
          notes: { unused_deps: 'sin node_modules', unlisted_deps: 'sin node_modules' } };
      }
      return { metrics: m, notes: {} };
    } finally {
      if (!hadCfg) rmSync(tmpCfg, { force: true });
    }
  },

  depcruise: ({ dir, kind }) => {
    if (kind !== 'project') return { skip: 'la plataforma no es un grafo de módulos único' };
    const targets = ['src', 'jobs'].filter((d) => existsSync(join(dir, d)));
    if (!targets.length) return { skip: 'sin src/' };
    const out = sh(join(BIN, 'depcruise'),
      ['--config', join(QUALITY, 'depcruise.cjs'), '--output-type', 'json', ...targets], { cwd: dir });
    return { metrics: fromDepcruise(JSON.parse(out)), notes: {} };
  },

  typeCoverage: ({ dir }) => {
    if (!existsSync(join(dir, 'tsconfig.json'))) {
      return { metrics: { type_coverage_pct: null }, notes: { type_coverage_pct: 'sin tsconfig.json' } };
    }
    if (!existsSync(join(dir, 'node_modules'))) {
      return { metrics: { type_coverage_pct: null }, notes: { type_coverage_pct: 'sin node_modules: los tipos no resuelven' } };
    }
    let out = '';
    try { out = sh(join(BIN, 'type-coverage'), [], { cwd: dir }); }
    catch (e) { out = String(e.stdout ?? ''); } // sale != 0 si baja del mínimo
    return { metrics: fromTypeCoverage(out), notes: {} };
  },

  jscpd: ({ dir }) => {
    const outDir = join(TMP, 'repo');
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    sh(join(BIN, 'jscpd'), ['.', '--config', join(QUALITY, 'jscpd.json'), '--output', outDir], { cwd: dir });
    const rep = join(outDir, 'jscpd-report.json');
    if (!existsSync(rep)) return { skip: 'jscpd no generó informe' };
    return { metrics: fromJscpd(JSON.parse(readFileSync(rep, 'utf8'))), notes: {} };
  },

  // ¿La web sirve lo que está mergeado? Es la pregunta que el plano de control
  // no puede responder: Coolify guarda git_commit_sha: "HEAD" y un despliegue
  // fallido deja el contenedor anterior sirviendo, con CI verde y la fila de
  // despliegue diciendo que fue bien. Solo lo distingue el sello que publica la
  // propia app en /version.json.
  deployed: ({ slug, kind, sha }) => {
    if (kind !== 'project') return { skip: 'la plataforma no se despliega' };
    const domain = domainOf(slug);
    if (!domain) return { metrics: { deployed_behind: null }, notes: { deployed_behind: 'sin app en Coolify' } };
    let stamp = null;
    try {
      const out = sh('curl', ['-s', '--max-time', '10', `${domain}/version.json`]);
      stamp = JSON.parse(out);
    } catch { /* 404 o JSON inválido: no hay sello */ }
    if (!stamp?.commit) {
      return { metrics: { deployed_behind: null },
        notes: { deployed_behind: 'sin sello de build (pendiente de despliegue con stamp-and-deploy)' } };
    }
    const live = String(stamp.commit).slice(0, 12);
    const merged = String(sha ?? '').slice(0, 12);
    return {
      metrics: { deployed_behind: live === merged ? 0 : 1 },
      notes: live === merged ? {} : { deployed_behind: `sirve ${live}, en main ${merged} (fuente: ${stamp.source})` },
    };
  },

  conformance: ({ dir, kind }) => {
    if (kind !== 'project') return { skip: 'la plataforma no lleva lockfile de app' };
    const lockPath = join(dir, 'brotea.json');
    const pkgPath = join(dir, 'package.json');
    if (!existsSync(lockPath)) return { skip: 'sin brotea.json' };
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {};
    return { metrics: conformance(lock, catalog, pkg), notes: {} };
  },
};

// -- medición -----------------------------------------------------------------
mkdirSync(TMP, { recursive: true });
const measured = {};
const notes = {};
const errors = [];

for (const target of repos()) {
  withMergedCheckout(target, (repo) => {
  const sha = repo.sha ?? (() => {
    try { return sh('git', ['-C', repo.dir, 'rev-parse', 'HEAD']).trim().slice(0, 12); } catch { return ''; }
  })();
  const metrics = {};
  const repoNotes = {};
  if (repo.stale) repoNotes._checkout = `no se pudo aislar origin/main: ${repo.stale}`;
  for (const [name, fn] of Object.entries(collectors)) {
    try {
      const r = fn({ ...repo, sha });
      if (r?.skip) { repoNotes[`_${name}`] = r.skip; continue; }
      Object.assign(metrics, r.metrics);
      Object.assign(repoNotes, r.notes);
    } catch (e) {
      const msg = String(e.message ?? e).split('\n')[0].slice(0, 160);
      repoNotes[`_${name}`] = `error: ${msg}`;
      errors.push(`${repo.slug}/${name}: ${msg}`);
    }
  }
  measured[repo.slug] = { ...metrics, _sha: sha };
  notes[repo.slug] = repoNotes;
  log(`· ${repo.slug} (${sha || 'sin commit'}): ${Object.keys(metrics).length} métricas`
    + `${Object.keys(repoNotes).length ? ` · ${Object.keys(repoNotes).length} nota(s)` : ''}`);
  });
}

// -- ámbito flota: duplicación ENTRE repos, el indicador adelantado -----------
try {
  const outDir = join(TMP, 'fleet');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  sh(join(BIN, 'jscpd'), ['.', '--config', join(QUALITY, 'jscpd-fleet.json'), '--output', outDir],
    { cwd: join(ROOT, 'projects'), timeout: 600000 });
  const rep = JSON.parse(readFileSync(join(outDir, 'jscpd-report.json'), 'utf8'));
  const repoOf = (p) => (String(p).match(/(?:^\.\/|^\/?(?:.*\/)?projects\/)([^/]+)\//) || [])[1];
  const cross = crossRepoClones(rep, repoOf);
  measured._fleet = { ...fromJscpd(rep), cross_repo_clones: cross.cross_repo_clones, _sha: '' };
  notes._fleet = cross.pairs.length
    ? { cross_repo_clones: cross.pairs.slice(0, 5).map((p) => `${p.repos.join('↔')}:${p.clones}`).join(' ') }
    : {};
  log(`· _fleet: ${cross.cross_repo_clones} clones entre repos distintos`);
} catch (e) {
  errors.push(`_fleet/jscpd: ${String(e.message).split('\n')[0].slice(0, 160)}`);
}

// -- presupuestos -------------------------------------------------------------
const budgetsPath = join(QUALITY, 'budgets.json');
let budgets = existsSync(budgetsPath) ? JSON.parse(readFileSync(budgetsPath, 'utf8')) : { default: {}, repos: {} };

if (makeBaseline) {
  const clean = Object.fromEntries(Object.entries(measured)
    .map(([r, m]) => [r, Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith('_')))]));
  const next = baseline(METRIC_SPEC, clean, budgets);
  next.generated = new Date().toISOString().slice(0, 10);
  next.note = 'Generado por `measure-fleet.mjs --baseline`. El listón solo aprieta: al regenerar, una métrica que empeora NO afloja su límite.';
  if (!dryRun) writeFileSync(budgetsPath, `${JSON.stringify(next, null, 2)}\n`);
  // Se evalúa contra la línea base RECIÉN generada, no contra la anterior: si no,
  // un run con --baseline nunca reporta nada y las métricas `absolute` (que no se
  // calibran) pasarían desapercibidas justo el día que se instalan.
  budgets = next;
  log(`\n✓ línea base ${dryRun ? '(dry-run, no escrita)' : 'escrita'} en quality/budgets.json`);
}

const findings = Object.entries(measured).flatMap(([repo, m]) =>
  evaluate(repo, Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith('_'))), budgets));

// -- persistencia -------------------------------------------------------------
const dbPath = join(ROOT, 'scripts', 'db.sh');
if (!dryRun) {
  const rows = [];
  for (const [repo, m] of Object.entries(measured)) {
    for (const [metric, value] of Object.entries(m)) {
      if (metric.startsWith('_')) continue;
      const note = notes[repo]?.[metric] ?? null;
      rows.push(`('${repo}','${m._sha ?? ''}','${metric}',`
        + `${typeof value === 'number' ? value : 'NULL'},`
        + `${note ? `$n$${String(note).replaceAll('$n$', '')}$n$` : 'NULL'})`);
    }
  }
  if (rows.length) {
    const sql = `INSERT INTO code_metrics (repo, commit_sha, metric, value, note) VALUES ${rows.join(',')}
      ON CONFLICT (repo, commit_sha, metric)
      DO UPDATE SET value = EXCLUDED.value, note = EXCLUDED.note, measured_at = now()`;
    execFileSync(dbPath, ['-q', '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    log(`\n✓ ${rows.length} filas en code_metrics`);
  }
}

// -- informe ------------------------------------------------------------------
if (asJson) {
  console.log(JSON.stringify({ catalog, measured, notes, findings, errors }, null, 2));
} else {
  if (findings.length) {
    log(`\n${findings.length} hallazgo(s) contra presupuesto:`);
    for (const f of findings) log(`  [${f.severity}] ${f.repo} · ${f.metric} = ${f.value} (${f.limit})`);
  } else log('\n✓ ningún presupuesto incumplido');
  const holes = Object.entries(notes).flatMap(([r, n]) => Object.entries(n).map(([k, v]) => `${r}/${k}: ${v}`));
  if (holes.length) {
    log(`\n${holes.length} hueco(s) — lo que NO se pudo medir y por qué:`);
    for (const h of holes.slice(0, 12)) log(`  · ${h}`);
  }
  if (errors.length) log(`\n${errors.length} error(es) de colector: ${errors.slice(0, 3).join(' | ')}`);
}

if (failOn && failsOn(findings, failOn)) process.exit(1);
