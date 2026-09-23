#!/usr/bin/env node
// measure-fleet.mjs — measures the fleet and the platform, and stores one row
// per (repo, commit, metric) in the DB. READ-ONLY over the code: it does not
// format, does not fix, does not commit. An auditor that repairs cannot be
// trusted to report.
//
//   node scripts/measure-fleet.mjs [--repo <slug>] [--dry-run] [--json]
//                                 [--baseline] [--fail-on low|medium|high]
//
// Design (the why, which is what the code does not show):
// - The INTERPRETATION of each tool's output lives in
//   scripts/metrics/normalize.mjs, is pure and is tested with real samples.
//   Here there is only plumbing: spawning processes and persisting.
// - Every collector is ISOLATED and has a timeout: a tool that hangs or that
//   changes format cannot take down the measurement of the other twelve repos.
// - What cannot be measured is stored as NULL with its note. Never 0: a fake 0
//   passes budgets and lies in the trends.
// - The `main` checkout is measured, not the working tree (which may have
//   uncommitted changes — auditing the disk is auditing my own desk).
import { execFileSync } from 'node:child_process';
import {
  existsSync, readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync, cpSync, symlinkSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  intrinsic, fromKnip, fromDepcruise, fromTypeCoverage, fromJscpd,
  crossRepoClones, conformance, featuresBehind, holesIn, polish,
} from './metrics/normalize.mjs';
import { evaluate, failsOn, baseline } from './metrics/budgets.mjs';
import { strLit } from './lib/sql-literal.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'node_modules', '.bin');
const QUALITY = join(ROOT, 'quality');
const TMP = join(ROOT, 'tmp', 'metrics');
const SRC_EXT = /\.(astro|ts|tsx|js|mjs|cjs)$/;
const SKIP_DIR = /^(node_modules|dist|\.astro|\.git|wt-.*|analysis|backups|tmp)$/;

// Metric vocabulary: direction, slack for the baseline and severity.
// Adding a metric means adding an entry here (and its normalizer).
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
  template_behind: { direction: 'down', slack: 0, severity: 'medium', absolute: true },
  i18n_runtime_behind: { direction: 'down', slack: 0, severity: 'medium' , absolute: true },
  composer_behind: { direction: 'down', slack: 0, severity: 'low' },
  gate_missing_typecheck: { direction: 'down', slack: 0, severity: 'medium' },
  gate_missing_locales: { direction: 'down', slack: 0, severity: 'high' , absolute: true },
  deployed_behind: { direction: 'down', slack: 0, severity: 'medium', absolute: true },
  // Interface polish (docs/design-engineering.md). Calibrated, not absolute:
  // the fleet was generated before the rules existed, and a gate that is red
  // everywhere on day one is off on day two. `motion_unreduced` is the
  // exception — motion with no reduced-motion path is an accessibility breach,
  // and base.css 1.1.0 provides the path to every app that syncs it.
  transition_all: { direction: 'down', slack: 0, severity: 'medium' },
  motion_hardcoded: { direction: 'down', slack: 2, severity: 'low' },
  motion_unreduced: { direction: 'down', slack: 0, severity: 'medium', absolute: true },
  copy_dashes: { direction: 'down', slack: 0, severity: 'low' },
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

// -- catalogs: what the factory demands TODAY ---------------------------------
const catalog = {
  theme: JSON.parse(readFileSync(join(ROOT, 'themes/brotea/theme.json'), 'utf8')).version,
  i18nRuntime: JSON.parse(readFileSync(join(ROOT, 'i18n/locales.json'), 'utf8')).runtime,
  // Per stack: an astro app is behind the astro template, not the react one.
  templates: Object.fromEntries(readdirSync(join(ROOT, 'templates'))
    .map((name) => [name, join(ROOT, 'templates', name, 'stack.json')])
    .filter(([, manifest]) => existsSync(manifest))
    .map(([name, manifest]) => [name, JSON.parse(readFileSync(manifest, 'utf8')).version])),
  composer: (readFileSync(join(ROOT, 'cli/brotea.mjs'), 'utf8').match(/VERSION = '([^']+)'/) || [])[1],
  // The bricks, so an app can be told it is behind on one. Read from the same
  // manifests the composer reads, rather than from a second list that would
  // drift from them.
  features: Object.fromEntries(readdirSync(join(ROOT, 'feature-templates'))
    .map((name) => [name, join(ROOT, 'feature-templates', name, 'feature.json')])
    .filter(([, manifest]) => existsSync(manifest))
    .map(([name, manifest]) => [name, JSON.parse(readFileSync(manifest, 'utf8')).version])),
};

// -- Coolify domains (a single call, cached) ----------------------------------
// The app name in Coolify is the slug or "<slug>-landing" (historical).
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
    } catch { /* no Coolify: the collector reports it as a hole */ }
  }
  return domainsCache.get(slug) ?? domainsCache.get(`${slug}-landing`) ?? null;
};

// -- discovery ----------------------------------------------------------------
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

// -- ALWAYS measure what is merged --------------------------------------------
// The local checkout can lag behind origin/main (it happened to me: I merged
// three PRs and never pulled, so the first measurement described a state that
// no longer existed). An ephemeral worktree of origin/main is measured: it
// does not touch the checkout —which is also production for bot and
// orchestrator— and guarantees the metric describes what is really on main.
//
// The clone's node_modules is symlinked inside the worktree so that knip and
// type-coverage can resolve: it is a link in a temporary directory that is
// never committed (unlike the one that broke a deploy this morning).
function withMergedCheckout(repo, fn) {
  if (repo.kind === 'platform') return fn(repo); // the platform IS the repo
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

// -- collectors: each isolated, each with its reason for skipping --------------
// They return { metrics, notes }. They never throw: a failure is data, not a
// stop.
const collectors = {
  intrinsic: ({ dir }) => ({ metrics: intrinsic(listSources(dir)), notes: {} }),

  knip: ({ dir, kind }) => {
    if (kind !== 'project') return { skip: 'knip needs its own config for the platform' };
    // knip resolves the paths in its config RELATIVE TO THE CONFIG FILE, so
    // the shared one has to be dropped inside the repo while measuring.
    const tmpCfg = join(dir, 'knip.json');
    const hadCfg = existsSync(tmpCfg);
    if (hadCfg) return { skip: 'the repo already ships its own knip.json' };
    try {
      cpSync(join(QUALITY, 'knip.json'), tmpCfg);
      // knip exits with code != 0 when it FINDS findings, like a linter: the
      // JSON on stdout is valid all the same and is what we care about.
      let out = '';
      try { out = sh(join(BIN, 'knip'), ['--reporter', 'json', '--no-progress'], { cwd: dir }); }
      catch (e) { out = String(e.stdout ?? ''); if (!out.trim()) throw e; }
      const m = fromKnip(JSON.parse(out || '{}'));
      // without node_modules knip cannot judge dependencies: an honest hole
      if (!existsSync(join(dir, 'node_modules'))) {
        return { metrics: { dead_files: m.dead_files, dead_exports: m.dead_exports, unused_deps: null, unlisted_deps: null },
          notes: { unused_deps: 'no node_modules', unlisted_deps: 'no node_modules' } };
      }
      return { metrics: m, notes: {} };
    } finally {
      if (!hadCfg) rmSync(tmpCfg, { force: true });
    }
  },

  depcruise: ({ dir, kind }) => {
    if (kind !== 'project') return { skip: 'the platform is not a single module graph' };
    const targets = ['src', 'jobs'].filter((d) => existsSync(join(dir, d)));
    if (!targets.length) return { skip: 'no src/' };
    const out = sh(join(BIN, 'depcruise'),
      ['--config', join(QUALITY, 'depcruise.cjs'), '--output-type', 'json', ...targets], { cwd: dir });
    return { metrics: fromDepcruise(JSON.parse(out)), notes: {} };
  },

  typeCoverage: ({ dir }) => {
    if (!existsSync(join(dir, 'tsconfig.json'))) {
      return { metrics: { type_coverage_pct: null }, notes: { type_coverage_pct: 'no tsconfig.json' } };
    }
    if (!existsSync(join(dir, 'node_modules'))) {
      return { metrics: { type_coverage_pct: null }, notes: { type_coverage_pct: 'no node_modules: types do not resolve' } };
    }
    let out = '';
    try { out = sh(join(BIN, 'type-coverage'), [], { cwd: dir }); }
    catch (e) { out = String(e.stdout ?? ''); } // exits != 0 if below the min
    return { metrics: fromTypeCoverage(out), notes: {} };
  },

  jscpd: ({ dir }) => {
    const outDir = join(TMP, 'repo');
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    sh(join(BIN, 'jscpd'), ['.', '--config', join(QUALITY, 'jscpd.json'), '--output', outDir], { cwd: dir });
    const rep = join(outDir, 'jscpd-report.json');
    if (!existsSync(rep)) return { skip: 'jscpd produced no report' };
    return { metrics: fromJscpd(JSON.parse(readFileSync(rep, 'utf8'))), notes: {} };
  },

  // Does the site serve what is merged? This is the question the control plane
  // cannot answer: Coolify stores git_commit_sha: "HEAD" and a failed deploy
  // leaves the previous container serving, with green CI and the deployment
  // row saying it went fine. Only the stamp the app itself publishes at
  // /version.json tells them apart.
  deployed: ({ slug, kind, sha }) => {
    if (kind !== 'project') return { skip: 'the platform is not deployed' };
    const domain = domainOf(slug);
    if (!domain) return { metrics: { deployed_behind: null }, notes: { deployed_behind: 'no app in Coolify' } };
    let stamp = null;
    try {
      const out = sh('curl', ['-s', '--max-time', '10', `${domain}/version.json`]);
      stamp = JSON.parse(out);
    } catch { /* 404 or invalid JSON: there is no stamp */ }
    if (!stamp?.commit) {
      return { metrics: { deployed_behind: null },
        notes: { deployed_behind: 'no build stamp (pending a deploy with stamp-and-deploy)' } };
    }
    const live = String(stamp.commit).slice(0, 12);
    const merged = String(sha ?? '').slice(0, 12);
    return {
      metrics: { deployed_behind: live === merged ? 0 : 1 },
      notes: live === merged ? {} : { deployed_behind: `serving ${live}, ${merged} on main (source: ${stamp.source})` },
    };
  },

  polish: ({ dir, kind }) => {
    if (kind !== 'project') return { skip: 'the platform is not an interface' };
    // Its own file list: css and the dictionaries are not in SRC_EXT, and a
    // polish rule over a .mjs is noise.
    const files = [];
    const walk = (d, base) => {
      for (const name of readdirSync(d)) {
        if (SKIP_DIR.test(name)) continue;
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p, base);
        else if (/\.(css|astro|tsx|jsx|vue|svelte)$/.test(name) || /(^|\/)src\/locales\/[^/]+\.json$/.test(p)) {
          files.push({ path: p.slice(base.length + 1), text: readFileSync(p, 'utf8') });
        }
      }
    };
    walk(dir, dir);
    return { metrics: polish(files), notes: {} };
  },

  conformance: ({ dir, kind }) => {
    if (kind !== 'project') return { skip: 'the platform carries no app lockfile' };
    const lockPath = join(dir, 'brotea.json');
    const pkgPath = join(dir, 'package.json');
    if (!existsSync(lockPath)) return { skip: 'no brotea.json' };
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {};
    // "features_behind = 2" is a number nobody can act on; "auth 1.1.0 → 1.3.0"
    // is a task. The note rides with the finding into the digest.
    const behind = featuresBehind(lock, catalog);
    return {
      metrics: conformance(lock, catalog, pkg),
      notes: behind.length
        ? { features_behind: behind.map((f) => `${f.name} ${f.have} → ${f.want}`).join(', ') }
        : {},
    };
  },
};

// -- measurement --------------------------------------------------------------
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
  log(`· ${repo.slug} (${sha || 'no commit'}): ${Object.keys(metrics).length} metric(s)`
    + `${Object.keys(repoNotes).length ? ` · ${Object.keys(repoNotes).length} note(s)` : ''}`);
  });
}

// -- fleet scope: duplication ACROSS repos, the leading indicator -------------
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
  log(`· _fleet: ${cross.cross_repo_clones} clones across different repos`);
} catch (e) {
  errors.push(`_fleet/jscpd: ${String(e.message).split('\n')[0].slice(0, 160)}`);
}

// -- budgets ------------------------------------------------------------------
const budgetsPath = join(QUALITY, 'budgets.json');
let budgets = existsSync(budgetsPath) ? JSON.parse(readFileSync(budgetsPath, 'utf8')) : { default: {}, repos: {} };

if (makeBaseline) {
  const clean = Object.fromEntries(Object.entries(measured)
    .map(([r, m]) => [r, Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith('_')))]));
  const next = baseline(METRIC_SPEC, clean, budgets);
  next.generated = new Date().toISOString().slice(0, 10);
  next.note = 'Generated by `measure-fleet.mjs --baseline`. The bar only tightens: on regeneration, a metric that gets worse does NOT loosen its limit.';
  if (!dryRun) writeFileSync(budgetsPath, `${JSON.stringify(next, null, 2)}\n`);
  // Evaluation runs against the JUST-generated baseline, not the previous one:
  // otherwise a --baseline run never reports anything and the `absolute`
  // metrics (which are not calibrated) would slip by unnoticed on the very day
  // they are installed.
  budgets = next;
  log(`\n✓ baseline ${dryRun ? '(dry-run, not written)' : 'written'} to quality/budgets.json`);
}

const findings = Object.entries(measured).flatMap(([repo, m]) =>
  evaluate(repo, Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith('_'))), budgets));

// -- persistence --------------------------------------------------------------
const dbPath = join(ROOT, 'scripts', 'db.sh');
if (!dryRun) {
  const rows = [];
  for (const [repo, m] of Object.entries(measured)) {
    for (const [metric, value] of Object.entries(m)) {
      if (metric.startsWith('_')) continue;
      const note = notes[repo]?.[metric] ?? null;
      // A note is tool output (knip, jscpd): quoted with strLit, not with a
      // $n$ strip, which a note holding '$$n$n$' walked straight through.
      rows.push(`(${strLit(repo)},${strLit(m._sha ?? '')},${strLit(metric)},`
        + `${Number.isFinite(value) ? value : 'NULL'},`
        + `${note ? strLit(String(note)) : 'NULL'})`);
    }
  }
  if (rows.length) {
    const sql = `INSERT INTO code_metrics (repo, commit_sha, metric, value, note) VALUES ${rows.join(',')}
      ON CONFLICT (repo, commit_sha, metric)
      DO UPDATE SET value = EXCLUDED.value, note = EXCLUDED.note, measured_at = now()`;
    execFileSync(dbPath, ['-q', '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    log(`\n✓ ${rows.length} rows in code_metrics`);
  }
}

// -- report -------------------------------------------------------------------
if (asJson) {
  console.log(JSON.stringify({ catalog, measured, notes, findings, errors }, null, 2));
} else {
  if (findings.length) {
    log(`\n${findings.length} finding(s) against budget:`);
    for (const f of findings) log(`  [${f.severity}] ${f.repo} · ${f.metric} = ${f.value} (${f.limit})`);
  } else log('\n✓ no budget breached');
  const holes = holesIn(measured, notes);
  if (holes.length) {
    log(`\n${holes.length} hole(s) — what could NOT be measured, and why:`);
    for (const h of holes.slice(0, 12)) log(`  · ${h.repo}/${h.metric}: ${h.note}`);
  }
  if (errors.length) log(`\n${errors.length} collector error(s): ${errors.slice(0, 3).join(' | ')}`);
}

if (failOn && failsOn(findings, failOn)) process.exit(1);
