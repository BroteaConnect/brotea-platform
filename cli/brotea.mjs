#!/usr/bin/env node
// brotea — template factory (composer). Deterministic, zero-dependency.
// The agent decides WHAT (which stack, which features); this CLI does the HOW
// (copy slices, wire anchors, resolve the requires DAG, record brotea.json).
//
//   brotea new <slug> --stack <react|astro> [--features a,b] [--theme <name>]
//                     [--locales en,es] [--default-locale es] [--dir <path>]
//   brotea add <feature> [--app <path>] [--upgrade]   --upgrade re-copies a brick already installed
//   brotea theme <name> [--app <path>]
//   brotea i18n <check|add|promote|sync> [<locale>] [--app <path>] [--fix]
//   brotea list [stacks|features|themes|locales]
//   brotea defaults                             the features a new project is created with
import {
  readFileSync, writeFileSync, existsSync, readdirSync, statSync, cpSync, mkdirSync,
} from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { renderModel } from '../scripts/lib/model.mjs';
import { templateVerdict } from '../scripts/lib/template-range.mjs';
import { defaultFeatures, lockEntry, validateChat } from '../scripts/lib/chat-block.mjs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'); // brotea/
const TEMPLATES = join(ROOT, 'templates');
const FEATURES = join(ROOT, 'feature-templates');
const THEMES = join(ROOT, 'themes');
const FACTORIES = join(ROOT, 'factory-templates');
const I18N = join(ROOT, 'i18n');
const QUALITY = join(ROOT, 'quality');
const VERSION = '0.8.0'; // composer version, recorded in every brotea.json
const DEFAULT_THEME = 'brotea';

const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };
const log = (m) => console.log(m);
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const writeJson = (p, o) => writeFileSync(p, `${JSON.stringify(o, null, 2)}\n`);

function parseArgs(argv) {
  const pos = []; const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      opts[k] = (argv[i + 1] && !argv[i + 1].startsWith('--')) ? argv[++i] : 'true';
    } else pos.push(a);
  }
  return { pos, opts };
}

const listStacks = () =>
  readdirSync(TEMPLATES).filter((d) => statSync(join(TEMPLATES, d)).isDirectory());

// A stack says what it is in `templates/<stack>/stack.json`, because two things
// about it decide what may be installed on it:
//
//   family — which runtime files it takes and which bricks fit it. A brick
//            listing the FAMILY (`astro`) works on every stack in it; a brick
//            listing one stack by name works only there. That asymmetry is the
//            point: an SSR-only brick can say so, and the twenty bricks that
//            do not care keep working without being edited.
//   render — `static` (a bundle behind nginx) or `server` (a running node).
//            A brick that needs a request handler declares `"render": "server"`
//            and is refused on a static stack, instead of installing happily
//            and shipping a route nobody will ever execute.
//   version — what a brick may depend on: the anchors it wires into, the
//            runtime files it expects, the render contract. It was the last
//            surface of the chassis carrying none, so a brick could not say
//            which template it needs and nothing could refuse it. Bump it when
//            one of those promises changes, not when a colour does.
// `owned`: the files the template keeps owning after scaffold, re-copied by
// `brotea template sync` when the app's copy is provably untouched. Everything
// else in the template is a seed the app owns from day one (pages, the layout,
// package.json) — a seed is never synced.
const STACK_KEYS = new Set(['name', 'version', 'family', 'render', 'description', 'runtime', 'owned']);
const stackMeta = (stack) => {
  const p = join(TEMPLATES, stack, 'stack.json');
  if (!existsSync(p)) die(`template '${stack}' has no stack.json — a stack must say its family and render mode`);
  const m = readJson(p);
  for (const k of ['name', 'version', 'family', 'render', 'runtime']) if (!m[k]) die(`${p}: missing '${k}'`);
  const unknown = Object.keys(m).filter((k) => !STACK_KEYS.has(k));
  if (unknown.length) {
    die(`${p}: unknown field(s) ${unknown.map((k) => `'${k}'`).join(', ')} — nothing reads them.`
      + ` Known fields: ${[...STACK_KEYS].join(', ')}`);
  }
  if (!['static', 'server'].includes(m.render)) die(`${p}: render must be 'static' or 'server'`);
  if (!/^\d+\.\d+\.\d+$/.test(String(m.version))) die(`${p}: version must be x.y.z (got '${m.version}')`);
  if (!m.runtime.port || !m.runtime.health) die(`${p}: runtime needs 'port' and 'health'`);
  if (m.owned !== undefined && (!Array.isArray(m.owned) || m.owned.some((f) => typeof f !== 'string' || !f))) {
    die(`${p}: owned must be a list of app-relative paths`);
  }
  for (const f of m.owned ?? []) {
    if (!existsSync(join(TEMPLATES, stack, f))) die(`${p}: owned file '${f}' does not exist in the template`);
  }
  return m;
};

// Templates and bricks ship files with the project's identity punched out:
// `__PROJECT_NAME__` in a title, `__PROJECT_SLUG__` in the form that tells the
// factory which project a requirement belongs to. NOTHING used to replace them.
// Every app that reads correctly today reads correctly because a human edited
// it by hand — and the one time nobody did, a landing went to production with
// `data-project="__PROJECT_SLUG__"`, so its form named a project that does not
// exist.
const PLACEHOLDER = /__PROJECT_(NAME|SLUG|DESCRIPTION)__/;
const SKIP_DIRS = /(^|\/)(node_modules|\.git|dist|\.astro|public\/fonts)(\/|$)/;
// Fonts, images and lockfiles: nothing to substitute, and reading them as text
// would corrupt them on write.
const SKIP_FILES = /\.(otf|ttf|woff2?|png|jpe?g|gif|webp|ico|pdf|zip)$|package-lock\.json$/i;

/** A human name for a slug, when nobody passed one: `my-app` → `My App`. */
const nameFromSlug = (slug) =>
  slug.split(/[-_]/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/**
 * Replace the identity markers everywhere under `dir`. Idempotent: a file with
 * no marker is not rewritten, so re-running `add` touches nothing.
 */
function substituteIdentity(dir, project) {
  const values = {
    __PROJECT_NAME__: project.name,
    __PROJECT_SLUG__: project.slug,
    __PROJECT_DESCRIPTION__: project.description,
  };
  let touched = 0;
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (SKIP_DIRS.test(full)) continue;
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile() || SKIP_FILES.test(entry.name)) continue;
      let text;
      try { text = readFileSync(full, 'utf8'); } catch { continue; }
      if (!PLACEHOLDER.test(text)) continue;
      for (const [marker, value] of Object.entries(values)) text = text.split(marker).join(value);
      writeFileSync(full, text);
      touched += 1;
    }
  };
  walk(dir);
  return touched;
}

/** Does this brick fit this stack? By name, or by family. */
const supportsStack = (m, stack) =>
  m.stacks.includes(stack) || m.stacks.includes(stackMeta(stack).family);
const listFeatures = () =>
  readdirSync(FEATURES).filter((d) =>
    !d.startsWith('_') && !d.startsWith('.') && existsSync(join(FEATURES, d, 'feature.json')));
const listThemes = () =>
  readdirSync(THEMES).filter((d) =>
    !d.startsWith('_') && !d.startsWith('.') && existsSync(join(THEMES, d, 'theme.json')));

// Manifest schema (docs/feature-service-contract.md). `env` entries may set
// build:true — the key is inlined at build time and must reach the Dockerfile.
// `services` declares platform services the deploy skill provisions per app:
//   { name, resource, env: [{ key, from, build? }] }
// Everything the composer actually reads. A key outside this set is refused
// rather than ignored, because ignoring is how `provides` and `nav` survived:
// every one of the ten bricks declared `provides` and nothing had ever read it,
// and three declared a `nav` that duplicated links `wire` was already
// inserting. A dead field is worse than a missing one — `db` declared
// `provides: ["db", "auth"]`, so the day anyone resolved requirements through
// it, `db` would have satisfied a requirement for `auth`.
// `dependencies` (2026-09-11): the npm packages a brick's installed files
// import, merged into the app's package.json. The rules always allowed "the
// security-critical engine as a pinned library dependency"; until the `ui`
// brick (Radix) nothing needed one, so nothing carried it. The composer does
// not run npm — it says so, and `npm ci` in the Dockerfile refuses a stale lock.
// `stage` and `chat` (2026-11-12): the leaf a brick offers to the project's
// chat, and how mature it is. The chat reads them from the lockfile and from
// nowhere else, so they are validated here, where they are written
// (scripts/lib/chat-block.mjs, docs/chat-contract.md).
const MANIFEST_KEYS = new Set([
  'name', 'version', 'description', 'requires', 'stacks', 'render', 'template', 'dependencies', 'env', 'services', 'wire',
  'stage', 'chat',
]);

function validateManifest(name, m) {
  const fail = (msg) => die(`invalid manifest '${name}': ${msg}`);
  for (const k of ['name', 'version', 'stacks']) if (!m[k]) fail(`missing '${k}'`);
  if (m.name !== name) fail(`name '${m.name}' != directory '${name}'`);
  const unknown = Object.keys(m).filter((k) => !MANIFEST_KEYS.has(k));
  if (unknown.length) {
    fail(`unknown field(s) ${unknown.map((k) => `'${k}'`).join(', ')} — nothing reads them.`
      + ` Declaring something the composer ignores reads as a contract and is not one.`
      + ` Known fields: ${[...MANIFEST_KEYS].join(', ')}`);
  }
  // `render: "server"` means the brick ships request handlers and cannot work
  // on a stack that builds a bundle and stops. Anything else is a typo, and a
  // typo here would silently mean "no requirement".
  if (m.render !== undefined && m.render !== 'server') {
    fail(`render must be 'server' if present (got '${m.render}')`);
  }
  // Checked here as well as at install time so a typo is caught by `list
  // features` in CI, rather than by the first app unlucky enough to want it.
  if (m.template !== undefined) {
    const v = templateVerdict({ need: m.template, have: '999.0.0' });
    if (v.code === 'malformed') fail(v.reason);
  }
  if (m.dependencies !== undefined) {
    const ok = m.dependencies && typeof m.dependencies === 'object' && !Array.isArray(m.dependencies)
      && Object.entries(m.dependencies).every(([k, v]) => k && typeof v === 'string' && /^[\^~]?\d+\.\d+\.\d+/.test(v));
    if (!ok) fail(`dependencies must be { "<package>": "<pinned range, e.g. ^1.2.3>" }`);
  }
  for (const problem of validateChat({ stage: m.stage, chat: m.chat })) fail(problem);
  for (const e of (m.env || [])) if (!e.key) fail(`env entry without 'key'`);
  for (const s of (m.services || [])) {
    if (!s.name) fail(`service entry without 'name'`);
    if (!s.resource) fail(`service '${s.name}' without 'resource'`);
    for (const e of (s.env || [])) {
      if (!e.key || !e.from) fail(`service '${s.name}' env needs 'key' and 'from'`);
    }
  }
  return m;
}

function manifest(name) {
  const p = join(FEATURES, name, 'feature.json');
  if (!existsSync(p)) die(`unknown feature: ${name}`);
  return validateManifest(name, readJson(p));
}

// Idempotent: insert `line` right after the first line containing `anchor`,
// unless the line is already present. Re-running install is a no-op.
/**
 * Wire a line into a base file, and FAIL if it cannot.
 *
 * This used to log a warning and carry on, so a brick whose anchor had moved
 * installed "successfully" and simply did nothing — the nav link never
 * appeared, the meta tag never rendered, and the first sign was a canary that
 * could not read its own configuration. A wiring step that cannot wire has not
 * partially succeeded; it has failed.
 */
function insertAfterAnchor(file, anchor, line) {
  if (!existsSync(file)) {
    die(`wire target missing: ${file}\n  The brick expects this file to exist in the stack it declares.`);
  }
  const src = readFileSync(file, 'utf8');
  if (src.split('\n').some((l) => l.trim() === line.trim())) return; // already wired
  const lines = src.split('\n');
  const idx = lines.findIndex((l) => l.includes(anchor));
  if (idx === -1) {
    die(`anchor '${anchor}' not found in ${file}\n`
      + '  Either the base template moved it or the brick is aimed at the wrong file.\n'
      + '  Refusing rather than installing a brick that would silently do nothing.');
  }
  lines.splice(idx + 1, 0, line);
  writeFileSync(file, lines.join('\n'));
}

function mergeEnv(appDir, env) {
  if (!env || !env.length) return;
  const f = join(appDir, '.env.example');
  let src = existsSync(f) ? readFileSync(f, 'utf8') : '';
  let changed = false;
  for (const e of env) {
    if (!new RegExp(`^${e.key}=`, 'm').test(src)) {
      src += `${src && !src.endsWith('\n') ? '\n' : ''}${e.key}=${e.default ?? ''}\n`;
      changed = true;
    }
  }
  if (changed) writeFileSync(f, src);
}

// Wire one build-time key into the app Dockerfile at the standard anchor.
// ENV is inserted first, then ARG lands above it — the pair reads:
//   ARG KEY
//   ENV KEY=$KEY
function wireBuildArg(appDir, key) {
  const df = join(appDir, 'Dockerfile');
  insertAfterAnchor(df, '# brotea:build-args', `ENV ${key}=$${key}`);
  insertAfterAnchor(df, '# brotea:build-args', `ARG ${key}`);
}

// A `requires` entry is either a bare name or `name@>=x.y.z` (`name@x.y.z`
// reads the same way: a MINIMUM, never an exact pin). Bricks depend on each
// other's exported surface, and "the dependency is installed" is not the same
// question as "the installed one has what I need" — the auth brick asked for
// `setAuthToken`, added in db 1.1.0, from an app carrying db 1.0.0. That
// composed and built fine and blew up in the type-check of a canary; a fleet
// migration would have blown up in production instead.
function parseRequire(entry) {
  const [name, range] = String(entry).split('@');
  return { name, min: range ? range.replace(/^[>=^~\s]+/, '') : null };
}

/** -1, 0 or 1. Missing parts count as 0, so "1.1" < "1.1.1". */
function cmpVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Every file a brick would copy, as paths relative to the app root. */
function filesUnder(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(full).isDirectory()) out.push(...filesUnder(full, rel));
    else out.push(rel);
  }
  return out;
}

/** path -> the brick that installed it, from the lockfile. */
function fileOwners(brotea) {
  const owners = new Map();
  for (const [feat, meta] of Object.entries(brotea.features || {})) {
    for (const f of (meta && meta.files) || []) owners.set(f, feat);
  }
  return owners;
}

/**
 * Merge a brick's collections into the app's model.
 *
 * A brick used to ship `shared/pb/schema.json`, which the composer copied like
 * any other file — so the second brick to ship one silently replaced the
 * first's entire data model. File ownership now catches that as a collision,
 * but a collision is the wrong answer: two bricks each owning their own
 * collections is normal and should just work.
 *
 * So the model is merged, not copied, and the collision that matters is
 * narrower: two bricks declaring a collection of the SAME NAME. That one is a
 * genuine conflict, because only one of them can own its fields and rules.
 */
function mergeTables(appDir, name, brotea) {
  const src = join(FEATURES, name, 'pb', 'schema.json');
  if (!existsSync(src)) return [];
  const incoming = readJson(src);
  const dest = join(appDir, 'pb', 'schema.json');
  const current = existsSync(dest) ? readJson(dest) : { $comment: 'Composed from the bricks installed in this app. Apply with: node scripts/pb-schema.mjs <slug> pb/schema.json', collections: [] };

  const owners = new Map();
  for (const [feat, meta] of Object.entries(brotea.features || {})) {
    for (const c of (meta && meta.collections) || []) owners.set(c, feat);
  }

  const byName = new Map((current.collections || []).map((c) => [c.name, c]));
  const added = [];
  for (const col of incoming.collections || []) {
    const owner = owners.get(col.name);
    if (owner && owner !== name) {
      die(`'${name}' declares a collection named '${col.name}', which belongs to '${owner}'.\n`
        + '  Two bricks cannot own the same collection: only one can define its fields and rules.');
    }
    byName.set(col.name, col);
    added.push(col.name);
  }
  // `users` first if present: relations resolve by name against what exists or
  // was just created, and everything tends to point at users.
  const ordered = [...byName.values()].sort((a, b) => (a.name === 'users' ? -1 : b.name === 'users' ? 1 : 0));
  mkdirSync(dirname(dest), { recursive: true });
  writeJson(dest, { ...current, collections: ordered });
  if (added.length) log(`+ tables: ${added.join(', ')}`);

  // The app's TypeScript model follows its collections. Two copies of one fact
  // — `select.values` in the schema and a hand-written union in the UI — drift
  // the moment either changes, and the copy the database enforces is not the
  // one the screen reads.
  const model = renderModel(appDir);
  if (model) {
    const modelPath = join(appDir, 'src', 'lib', 'model.ts');
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, model);
    log('+ src/lib/model.ts (generated from the schema)');
  }
  return added;
}

function installFeature(appDir, stack, name, brotea, chain = [], opts = {}) {
  const m = manifest(name);
  if (!supportsStack(m, stack)) {
    die(`feature '${name}' does not support stack '${stack}' (it declares: ${m.stacks.join(', ')})`);
  }
  const onTemplate = templateVerdict({
    need: m.template, have: brotea.template?.version, stack,
  });
  if (!onTemplate.ok) die(`feature '${name}': ${onTemplate.reason}`);
  if (m.render === 'server' && stackMeta(stack).render !== 'server') {
    die(`feature '${name}' needs a server: it ships request handlers, and '${stack}' builds a static bundle.\n`
      + `    Scaffold with --stack astro-ssr, or drop the feature.`);
  }
  // Resolve the requires DAG first (topological, cycle-guarded).
  for (const entry of (m.requires || [])) {
    const { name: req, min } = parseRequire(entry);
    if (chain.includes(req)) die(`dependency cycle: ${[...chain, req].join(' -> ')}`);
    if (!brotea.features[req]) {
      installFeature(appDir, stack, req, brotea, [...chain, name]);
      // The catalog itself may be behind what this brick asks for.
      const got = brotea.features[req]?.version;
      if (min && cmpVersions(got, min) < 0) {
        die(`'${name}' needs ${req}@>=${min}, but the catalog only has ${req}@${got}`);
      }
      continue;
    }
    const have = brotea.features[req].version;
    if (min && cmpVersions(have, min) < 0) {
      die(`'${name}' needs ${req}@>=${min}, but this app carries ${req}@${have}.\n`
        + `  Refusing rather than half-installing: the app would compose, build, and fail later.\n`
        + `  Upgrade it first:  brotea add ${req} --upgrade --app <path>`);
    }
  }
  if (brotea.features[name] && !opts.upgrade) { log(`= ${name} already installed (skip)`); return; }
  if (opts.upgrade && brotea.features[name]) {
    log(`↻ upgrading ${name} ${brotea.features[name].version} → ${m.version}`);
  }
  const fdir = join(FEATURES, name);
  // Who owns which file. `cpSync` overwrites without a word, so two bricks
  // shipping the same path — two `pb/schema.json`, say — used to mean the
  // second one silently deleted the first one's model. The lockfile records
  // ownership so the collision becomes a refusal instead of a data loss.
  const owners = fileOwners(brotea);
  const installed = [];
  // `shared/`, then the FAMILY, then the stack by name — later wins, so a brick
  // may ship an `astro-ssr/` variant of a file it also ships under `astro/`.
  //
  // The family step is why this list exists. A brick's directories are named
  // after stacks, so on `astro-ssr` only `shared/` used to match: every astro
  // brick reported "installed" and copied NOTHING — no pages, no components,
  // the soft failure this composer refuses everywhere else. It was invisible
  // because `[...lang]/index.astro` is a REST route: it answers /anything/at/all
  // with the home page, so the missing calendar page still returned 200.
  const family = stackMeta(stack).family;
  for (const sub of [...new Set(['shared', family, stack])]) {
    const s = join(fdir, sub);
    if (!existsSync(s)) continue;
    for (const rel of filesUnder(s)) {
      const owner = owners.get(rel);
      if (owner && owner !== name) {
        die(`'${name}' would overwrite ${rel}, which belongs to '${owner}'.\n`
          + '  Two bricks cannot ship the same file. Rename one, or make one require the other.');
      }
      installed.push(rel);
    }
    cpSync(s, appDir, { recursive: true });
  }
  // Wiring follows the same rule: what the family declares applies to every
  // stack in it, and a stack may add its own on top.
  const wires = [...(m.wire?.[family] ?? []), ...(family === stack ? [] : m.wire?.[stack] ?? [])];
  for (const w of wires) {
    const file = join(appDir, w.file);
    for (const ins of (w.inserts || [])) insertAfterAnchor(file, ins.anchor, ins.line);
  }
  const serviceEnv = (m.services || []).flatMap((s) => s.env || []);
  mergeEnv(appDir, [...(m.env || []), ...serviceEnv]);
  for (const e of [...(m.env || []), ...serviceEnv]) {
    if (e.build) wireBuildArg(appDir, e.key);
  }
  mergeFeatureI18n(appDir, name);
  const collections = mergeTables(appDir, name, brotea);
  const dependencies = mergeDependencies(appDir, name, m.dependencies);
  brotea.features[name] = {
    version: m.version,
    ...(installed.length ? { files: installed.sort() } : {}),
    ...(dependencies.length ? { dependencies: dependencies.sort() } : {}),
    ...(collections.length ? { collections: collections.sort() } : {}),
    ...(m.services && m.services.length
      ? { services: m.services.map((s) => s.name) } : {}),
    // The leaf this brick offers to the project's chat, and its maturity. The
    // chat page reads them from here at build time: no block, no button.
    ...lockEntry(m),
  };
  log(`+ installed ${name}@${m.version}`);
}

/**
 * The npm packages a brick's files import, into the app's package.json.
 * A package the app already carries (either section) is left at the app's
 * range: the brick pins an engine, it does not fight the app over versions.
 * Returns the packages this brick is responsible for, for the lockfile.
 */
function mergeDependencies(appDir, name, wanted) {
  const entries = Object.entries(wanted || {});
  if (!entries.length) return [];
  const pkgPath = join(appDir, 'package.json');
  if (!existsSync(pkgPath)) die(`'${name}' declares npm dependencies but ${appDir} has no package.json`);
  const pkg = readJson(pkgPath);
  pkg.dependencies = pkg.dependencies ?? {};
  const added = [];
  for (const [dep, range] of entries) {
    if (pkg.dependencies[dep] || pkg.devDependencies?.[dep]) { log(`= ${dep} already in package.json (left at the app's range)`); continue; }
    pkg.dependencies[dep] = range;
    added.push(dep);
  }
  if (added.length) {
    writeJson(pkgPath, pkg);
    log(`+ package.json: ${added.map((d) => `${d}@${wanted[d]}`).join(', ')}`);
    log('  next: `npm install` in the app, so package-lock.json moves with it (npm ci refuses a stale lock)');
  }
  return entries.map(([dep]) => dep);
}

// Theme contract (docs/theme-contract.md): a theme must define every semantic
// token below. Templates and UI bricks may only style against these variables,
// which is what makes any theme work with any template.
const THEME_COLORS = [
  'bg', 'surface', 'text', 'muted', 'primary', 'primary-contrast',
  'accent', 'border', 'ok', 'warn', 'danger',
];
// Vocabulary tokens a theme MAY define and which, if it does not, are derived
// from a mandatory one. That way the vocabulary grows without invalidating any
// existing theme and without migrating the fleet: the variable ALWAYS exists,
// which is what lets a template use it with no conditionals and no hardcoding.
const THEME_COLORS_OPTIONAL = {
  'ok-strong': 'ok',          // the green that also passes AA as TEXT
  'danger-strong': 'danger',  // same in red (market data)
  'bg-invert': 'text',        // full-bleed band with the background inverted
  'text-invert': 'bg',
  // The brand's bright emphasis mark — Brotea's Glow Yellow. Not `accent`,
  // which is the tertiary brand colour and carries a different meaning
  // (`accent` is pink here, and pink is the alert). It exists because a design
  // that says "Eggplant ground, Glow mark" could otherwise only be written as
  // a hex, and a hex is a colour no theme can ever change.
  'highlight': 'accent',
  'highlight-contrast': 'text-invert',
  // A SECOND dark ground. Brotea's guidelines name three (Dark Eggplant, Node
  // Green, Deep Garnet); `bg-invert` covers the first, and this is the one a
  // channel or a secondary band sits on.
  'ground-alt': 'bg-invert',
};
// Mode-dependent constants the vocabulary guarantees but no theme has to
// think about. The image outline is the one rule that must NOT follow the
// palette: a tinted hairline picks up the surface under it and reads as dirt on
// the edge of the photo, so it is pure black on a light ground and pure white
// on a dark one, at a tenth of opacity, whatever the brand's ink is.
const THEME_COLORS_CONSTANT = {
  'outline-image': { light: 'oklch(0 0 0 / 0.1)', dark: 'oklch(1 0 0 / 0.1)' },
};
const THEME_SHAPE = ['radius', 'radius-lg', 'shadow'];
// Motion is a theme decision exactly like a radius: a playful brand bounces, a
// professional one is crisp, and a brick that writes `cubic-bezier(...)` or
// `300ms` by hand has hardcoded the equivalent of a hex. Every token here has a
// default, so no theme is obliged to say anything and the variable always
// exists. The defaults are the ones interaction design has converged on:
// strong ease-out for anything entering (the built-in CSS curves are too weak
// to read as intentional), UI under 300ms, exits faster than entrances, a press
// that scales to 0.96 and never below 0.95.
const THEME_MOTION = {
  'ease-out': 'cubic-bezier(0.23, 1, 0.32, 1)',
  'ease-in-out': 'cubic-bezier(0.77, 0, 0.175, 1)',
  'duration-press': '150ms',
  'duration-fast': '200ms',
  'duration-enter': '300ms',
  'duration-exit': '150ms',
  'stagger': '60ms',
  'press-scale': '0.96',
};

function validateTheme(name, t) {
  const fail = (msg) => die(`invalid theme '${name}': ${msg}`);
  for (const k of ['name', 'version', 'fonts', 'color', 'shape', 'space', 'container']) {
    if (!t[k]) fail(`missing '${k}'`);
  }
  if (t.name !== name) fail(`name '${t.name}' != directory '${name}'`);
  if (!t.fonts.sans || !t.fonts.display) fail(`fonts needs 'sans' and 'display'`);
  for (const c of THEME_COLORS) if (!t.color.light?.[c]) fail(`color.light missing '${c}'`);
  // An unknown name is a typo that would show up as a color that never
  // applies. `light` was not checked: the typo only fired on `dark`.
  const known = [...THEME_COLORS, ...Object.keys(THEME_COLORS_OPTIONAL), ...Object.keys(THEME_COLORS_CONSTANT)];
  for (const set of ['light', 'dark']) {
    for (const c of Object.keys(t.color[set] || {})) {
      if (!known.includes(c)) fail(`color.${set} has unknown token '${c}'`);
    }
  }
  for (const s of THEME_SHAPE) if (!t.shape[s]) fail(`shape missing '${s}'`);
  // `motion` is optional and partial, but a typo in it would be a curve that
  // never applies — the same silence `dark` used to hide.
  if (t.motion !== undefined) {
    if (typeof t.motion !== 'object' || Array.isArray(t.motion)) fail(`motion must be an object of tokens`);
    for (const [k, v] of Object.entries(t.motion)) {
      if (!(k in THEME_MOTION)) fail(`motion has unknown token '${k}' (known: ${Object.keys(THEME_MOTION).join(', ')})`);
      if (typeof v !== 'string' || !v.trim()) fail(`motion.${k} must be a non-empty string`);
    }
  }
  if (!Array.isArray(t.space) || t.space.length !== 6) fail(`space must be an array of 6 steps`);
  return t;
}

function theme(name) {
  const p = join(THEMES, name, 'theme.json');
  if (!existsSync(p)) die(`unknown theme: ${name}. available: ${listThemes().join(', ')}`);
  return validateTheme(name, readJson(p));
}

function themeCss(t) {
  const colorVars = (set, indent) =>
    Object.entries(set).map(([k, v]) => `${indent}--${k}: ${v};`).join('\n');
  // A derived token resolves AGAINST ITS OWN set. If the theme redefines `ok`
  // in dark but not `ok-strong`, the light `ok-strong` would leak into dark
  // mode — a green meant for a bone background sitting on eggplant. And if the
  // dark set touches neither of the two, nothing is emitted: let it inherit
  // from light.
  const light = { ...t.color.light };
  for (const [k, from] of Object.entries(THEME_COLORS_OPTIONAL)) {
    light[k] = light[k] ?? light[from];
  }
  for (const [k, v] of Object.entries(THEME_COLORS_CONSTANT)) light[k] = light[k] ?? v.light;
  let dark = t.color.dark && Object.keys(t.color.dark).length ? { ...t.color.dark } : null;
  if (dark) {
    for (const [k, from] of Object.entries(THEME_COLORS_OPTIONAL)) {
      if (dark[k] === undefined && dark[from] !== undefined) dark[k] = dark[from];
    }
    // A constant is emitted in the dark set unconditionally: it is the one
    // token whose dark value is not derived from anything the theme wrote.
    for (const [k, v] of Object.entries(THEME_COLORS_CONSTANT)) dark[k] = dark[k] ?? v.dark;
  }
  const motion = { ...THEME_MOTION, ...(t.motion ?? {}) };
  let css = `/* Generated by \`brotea theme ${t.name}\` — do not edit by hand.
 * Edit themes/${t.name}/theme.json in the factory and re-run instead.
 * theme: ${t.name}@${t.version} */
:root {
  --font-sans: ${t.fonts.sans};
  --font-display: ${t.fonts.display};
  --font-brand: ${t.fonts.brand ?? t.fonts.display};
${colorVars(light, '  ')}
  --radius: ${t.shape.radius};
  --radius-lg: ${t.shape['radius-lg']};
  --shadow: ${t.shape.shadow};
${t.space.map((v, i) => `  --space-${i + 1}: ${v};`).join('\n')}
  --container: ${t.container};
  --measure: ${t.measure ?? t.container};
${Object.entries(motion).map(([k, v]) => `  --${k}: ${v};`).join('\n')}${dark ? '\n  color-scheme: light dark;' : ''}
}
`;
  if (dark) {
    // `.invert`: a full-bleed region on the opposite ground (the portal's
    // newsletter band). `bg-invert` alone is not enough — there are buttons
    // and cards inside — so the region gets the WHOLE vocabulary of the other
    // mode and is styled with the usual tokens, without hardcoding a single
    // color. COMPLETE sets are emitted (a theme's `dark` may be partial:
    // mixing half of each palette inside the band would be unreadable).
    const fullDark = { ...light, ...dark };
    css += `.invert {
${colorVars(fullDark, '  ')}
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
${colorVars(dark, '    ')}
  }
  :root:not([data-theme="light"]) .invert {
${colorVars(light, '    ')}
  }
}
:root[data-theme="dark"] {
${colorVars(dark, '  ')}
}
:root[data-theme="dark"] .invert {
${colorVars(light, '  ')}
}
`;
  }
  return css;
}

// Write the generated tokens into the app and record provenance. Works on any
// directory with a src/ (including the templates themselves, which have no
// lockfile — then only the css is written). When the caller already holds the
// lockfile object in memory (cmdNew), it is mutated instead of re-read, so a
// later writeJson can't clobber the theme entry.
function applyTheme(appDir, name, brotea = null) {
  const t = theme(name);
  const outDir = join(appDir, 'src', 'styles');
  mkdirSync(outDir, { recursive: true });
  // A theme may carry brand font files: themes/<name>/fonts/* is copied into
  // the app's public/fonts/ and themes/<name>/fonts.css (the @font-face
  // block, /fonts/-relative urls) is prepended to the generated css so the
  // app stays fully self-contained.
  const fontsDir = join(THEMES, name, 'fonts');
  const fontsCssPath = join(THEMES, name, 'fonts.css');
  let fontsCss = '';
  if (existsSync(fontsDir)) {
    if (!existsSync(fontsCssPath)) die(`theme '${name}' has fonts/ but no fonts.css`);
    cpSync(fontsDir, join(appDir, 'public', 'fonts'), { recursive: true });
    fontsCss = readFileSync(fontsCssPath, 'utf8').trimEnd() + '\n\n';
    log(`+ brand fonts → public/fonts/`);
  }
  writeFileSync(join(outDir, 'theme.css'), fontsCss + themeCss(t));
  const bpath = join(appDir, 'brotea.json');
  if (brotea) {
    brotea.theme = { name: t.name, version: t.version };
  } else if (existsSync(bpath)) {
    const lock = readJson(bpath);
    lock.theme = { name: t.name, version: t.version };
    lock.composer = VERSION;
    writeJson(bpath, lock);
  } else {
    log(`  (no brotea.json in ${appDir} — css written, provenance not recorded)`);
  }
  log(`+ theme ${t.name}@${t.version} → src/styles/theme.css`);
}

// ---------------------------------------------------------------------------
// i18n contract (docs/i18n-contract.md). Copy is DATA, exactly like a theme:
// flat, sorted `key: value` dictionaries in the app's src/locales/, one file per
// language, compiled into the bundle at build time. The catalog
// (i18n/locales.json) owns the fleet policy and the locale metadata; the app
// gets a self-contained copy in src/locales/config.json so it builds without
// the factory.
// ---------------------------------------------------------------------------

function i18nCatalog() {
  const p = join(I18N, 'locales.json');
  if (!existsSync(p)) die(`missing locale catalog: ${p}`);
  const c = readJson(p);
  if (!c.locales || !c.policy?.minimum?.length) die('locale catalog needs `locales` and `policy.minimum`');
  for (const [code, l] of Object.entries(c.locales)) {
    for (const k of ['native', 'english', 'dir', 'intl']) {
      if (!l[k]) die(`locale '${code}' in the catalog is missing '${k}'`);
    }
    if (!['ltr', 'rtl'].includes(l.dir)) die(`locale '${code}': dir must be 'ltr' or 'rtl'`);
  }
  for (const code of c.policy.minimum) {
    if (!c.locales[code]) die(`policy.minimum lists unknown locale '${code}'`);
  }
  return c;
}

const listLocales = () => Object.keys(i18nCatalog().locales);

// Which runtime files a stack gets. Astro-family stacks route by URL (the
// locale is a path segment); the react SPA needs the persisted-choice hook.
// The family comes from the template's stack.json — the name is only sniffed
// for an app whose lockfile names a template that no longer exists, which is
// the one case where dying would be worse than guessing.
const stackKind = (stack) =>
  (existsSync(join(TEMPLATES, stack, 'stack.json'))
    ? stackMeta(stack).family
    : (stack.includes('react') ? 'react' : 'astro'));
const I18N_RUNTIME = {
  astro: [
    ['i18n.ts', 'src/lib/i18n.ts'],
    ['locales.test.mjs', 'src/locales/locales.test.mjs'],
    ['LanguageSwitcher.astro', 'src/components/LanguageSwitcher.astro'],
  ],
  react: [
    ['i18n.ts', 'src/lib/i18n.ts'],
    ['useLocale.ts', 'src/lib/useLocale.ts'],
    ['LocaleContext.tsx', 'src/lib/LocaleContext.tsx'],
    ['locales.test.mjs', 'src/locales/locales.test.mjs'],
    ['LanguageSwitcher.tsx', 'src/components/LanguageSwitcher.tsx'],
  ],
};

const localesDir = (appDir) => join(appDir, 'src', 'locales');
const dictPath = (appDir, code) => join(localesDir(appDir), `${code}.json`);
// Sorted on write: dictionaries are edited by humans, by the agent and by the
// copy editor, and a stable order is what keeps the diffs reviewable.
const writeDict = (appDir, code, dict) => {
  const sorted = {};
  for (const k of Object.keys(dict).sort()) sorted[k] = dict[k];
  writeJson(dictPath(appDir, code), sorted);
};
const readDict = (appDir, code) =>
  (existsSync(dictPath(appDir, code)) ? readJson(dictPath(appDir, code)) : null);

function readI18nConfig(appDir) {
  const p = join(localesDir(appDir), 'config.json');
  if (!existsSync(p)) die(`no src/locales/config.json in ${appDir} — is this a brotea app with i18n?`);
  return readJson(p);
}

function writeI18nConfig(appDir, cfg, catalog) {
  const meta = (field) => Object.fromEntries(cfg.locales.map((c) => [c, catalog.locales[c][field]]));
  writeJson(join(localesDir(appDir), 'config.json'), {
    defaultLocale: cfg.defaultLocale,
    locales: cfg.locales,
    required: cfg.required,
    native: meta('native'),
    dir: meta('dir'),
    intl: meta('intl'),
  });
}

function copyI18nRuntime(appDir, stack) {
  for (const [from, to] of I18N_RUNTIME[stackKind(stack)]) {
    const src = join(I18N, 'runtime', from);
    if (!existsSync(src)) die(`missing i18n runtime file: ${src}`);
    mkdirSync(dirname(join(appDir, to)), { recursive: true });
    cpSync(src, join(appDir, to));
  }
}

// Scaffold i18n into an app. `locales` must include the fleet minimum (that is
// the whole point: every project is bilingual from birth) and the default must
// be one of them with a dictionary already present — a project cannot be born
// with its primary language untranslated.
function applyI18n(appDir, stack, { locales, defaultLocale }, brotea = null) {
  const catalog = i18nCatalog();
  const min = catalog.policy.minimum;
  const codes = [...new Set([...min, ...locales])];
  for (const c of codes) {
    if (!catalog.locales[c]) die(`unknown locale '${c}'. available: ${listLocales().join(', ')}`);
  }
  const def = defaultLocale || catalog.policy.default;
  if (!min.includes(def)) {
    die(`--default-locale must be one of the fleet minimum (${min.join(', ')}) at creation; `
      + `add another language later with \`brotea i18n add\` and promote it`);
  }
  mkdirSync(localesDir(appDir), { recursive: true });
  // Keys come from whichever dictionary the template shipped (prefer the new
  // default, then the minimum in order) so a template's own copy is never lost.
  const source = [def, ...min, ...codes].map((c) => readDict(appDir, c)).find(Boolean) ?? {};
  for (const c of codes) {
    const existing = readDict(appDir, c) ?? {};
    const filled = {};
    for (const k of Object.keys(source)) filled[k] = existing[k] ?? '';
    writeDict(appDir, c, { ...filled, ...existing });
  }
  // Extra languages start OUT of `required`: they are live but may be
  // incomplete, t() falls back, and CI does not block on work in progress.
  const cfg = { defaultLocale: def, locales: codes, required: min.filter((c) => codes.includes(c)) };
  writeI18nConfig(appDir, cfg, catalog);
  copyI18nRuntime(appDir, stack);
  const entry = { ...cfg, runtime: catalog.runtime };
  if (brotea) brotea.i18n = entry;
  else if (existsSync(join(appDir, 'brotea.json'))) {
    const lock = readJson(join(appDir, 'brotea.json'));
    lock.i18n = entry;
    lock.composer = VERSION;
    writeJson(join(appDir, 'brotea.json'), lock);
  }
  log(`+ i18n ${codes.join(', ')} (default ${def}, required ${cfg.required.join('+')})`);
}

// A brick brings its own copy: feature-templates/<name>/i18n/<code>.json is
// merged into the app's dictionaries for the locales the app actually ships.
// Brick keys must be namespaced (`newsletter.*`); an unnamespaced collision
// keeps the app's value and warns rather than silently rewriting copy.
function mergeFeatureI18n(appDir, name) {
  const dir = join(FEATURES, name, 'i18n');
  if (!existsSync(dir) || !existsSync(join(localesDir(appDir), 'config.json'))) return;
  const cfg = readI18nConfig(appDir);
  const brickDefault = readJson(join(dir, `${existsSync(join(dir, `${cfg.defaultLocale}.json`))
    ? cfg.defaultLocale : 'en'}.json`));
  for (const code of cfg.locales) {
    const fragPath = join(dir, `${code}.json`);
    const frag = existsSync(fragPath) ? readJson(fragPath)
      // locale the brick does not translate: keep the keys present but empty,
      // so the app's own dictionaries stay key-aligned and t() falls back
      : Object.fromEntries(Object.keys(brickDefault).map((k) => [k, '']));
    const dict = readDict(appDir, code) ?? {};
    for (const [k, v] of Object.entries(frag)) {
      if (dict[k] !== undefined && dict[k] !== v && dict[k] !== '') {
        log(`  ! i18n collision on '${k}' (${code}): keeping the app's value`);
        continue;
      }
      dict[k] = v;
    }
    writeDict(appDir, code, dict);
  }
  log(`+ i18n copy from ${name}`);
}

// Report translation state; the CI gate itself is src/locales/locales.test.mjs
// (it must run where the factory does not exist). --fix rewrites files sorted.
function i18nCheck(appDir, { fix = false } = {}) {
  const cfg = readI18nConfig(appDir);
  const base = readDict(appDir, cfg.defaultLocale) ?? die(`no ${cfg.defaultLocale}.json`);
  const baseKeys = Object.keys(base);
  const ph = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  let bad = 0;
  log(`i18n: ${baseKeys.length} keys · default ${cfg.defaultLocale} · required ${cfg.required.join('+')}`);
  for (const code of cfg.locales) {
    const dict = readDict(appDir, code);
    if (!dict) { log(`  ✖ ${code}: no dictionary`); bad++; continue; }
    const missing = baseKeys.filter((k) => !dict[k] || String(dict[k]).trim() === '');
    const extra = Object.keys(dict).filter((k) => base[k] === undefined);
    const drift = baseKeys.filter((k) => dict[k] && ph(dict[k]) !== ph(base[k]));
    const done = baseKeys.length - missing.length;
    const pct = baseKeys.length ? Math.round((done / baseKeys.length) * 100) : 100;
    const req = cfg.required.includes(code);
    const state = missing.length === 0 && !drift.length && !extra.length ? '✓' : (req ? '✖' : '·');
    if (state === '✖') bad++;
    log(`  ${state} ${code}${req ? ' (required)' : ''}: ${done}/${baseKeys.length} (${pct}%)`
      + `${missing.length ? ` · falta: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` +${missing.length - 5}` : ''}` : ''}`
      + `${drift.length ? ` · placeholders: ${drift.join(', ')}` : ''}`
      + `${extra.length ? ` · sobra: ${extra.join(', ')}` : ''}`);
    const keys = Object.keys(dict);
    if (String(keys) !== String([...keys].sort())) {
      if (fix) { writeDict(appDir, code, dict); log(`    → ${code}.json reordenado`); }
      else { log(`    ! ${code}.json sin ordenar (usa --fix)`); bad++; }
    }
  }
  return bad;
}

function cmdI18n({ pos, opts }) {
  const sub = pos[0] || 'check';
  const appDir = resolve(opts.app || process.cwd());
  // Retrofit an app built before this contract: same scaffolding as `new`,
  // reading the stack from the lockfile. Existing dictionaries are preserved,
  // so it is safe to re-run.
  if (sub === 'init') {
    const bpath = join(appDir, 'brotea.json');
    if (!existsSync(bpath)) die(`no brotea.json in ${appDir} — is this a brotea app?`);
    const brotea = readJson(bpath);
    if (!brotea.stack) die('brotea.json has no `stack`');
    applyI18n(appDir, brotea.stack, {
      locales: (opts.locales === 'true' ? '' : opts.locales || '')
        .split(',').map((s) => s.trim()).filter(Boolean),
      defaultLocale: opts['default-locale'] !== 'true' ? opts['default-locale'] : null,
    }, brotea);
    brotea.composer = VERSION;
    writeJson(bpath, brotea);
    log(`✓ i18n scaffolded into the ${brotea.stack} app — now move the copy into `
      + `src/locales/, route pages through src/pages/[...lang]/ and re-run \`i18n check\``);
    return;
  }
  if (sub === 'check') {
    const bad = i18nCheck(appDir, { fix: opts.fix === 'true' });
    if (bad) die(`${bad} problema(s) de i18n`);
    log('✓ i18n OK');
    return;
  }
  if (sub === 'sync') {
    const brotea = existsSync(join(appDir, 'brotea.json')) ? readJson(join(appDir, 'brotea.json')) : {};
    const cfg = readI18nConfig(appDir);
    const catalog = i18nCatalog();
    writeI18nConfig(appDir, cfg, catalog);
    copyI18nRuntime(appDir, brotea.stack || 'astro');
    if (brotea.stack) {
      brotea.i18n = { ...cfg, runtime: catalog.runtime };
      brotea.composer = VERSION;
      writeJson(join(appDir, 'brotea.json'), brotea);
    }
    log(`✓ i18n runtime ${catalog.runtime} synced (${cfg.locales.join(', ')})`);
    return;
  }
  const code = pos[1];
  if (!code) die(`usage: brotea i18n ${sub} <locale> [--app <path>]`);
  const catalog = i18nCatalog();
  const cfg = readI18nConfig(appDir);
  if (sub === 'add') {
    if (!catalog.locales[code]) die(`unknown locale '${code}'. available: ${listLocales().join(', ')}`);
    if (cfg.locales.includes(code)) die(`'${code}' is already shipped by this app`);
    const base = readDict(appDir, cfg.defaultLocale) ?? {};
    writeDict(appDir, code, Object.fromEntries(Object.keys(base).map((k) => [k, ''])));
    cfg.locales = [...cfg.locales, code];
    writeI18nConfig(appDir, cfg, catalog);
    log(`+ ${code} (${catalog.locales[code].native}, ${catalog.locales[code].dir}) — `
      + `${Object.keys(base).length} textos por traducir en src/locales/${code}.json`);
    log(`  live but not required yet: t() falls back until you \`brotea i18n promote ${code}\``);
    return;
  }
  if (sub === 'promote') {
    if (!cfg.locales.includes(code)) die(`'${code}' is not shipped by this app — \`brotea i18n add ${code}\` first`);
    if (cfg.required.includes(code)) die(`'${code}' is already required`);
    const base = readDict(appDir, cfg.defaultLocale) ?? {};
    const dict = readDict(appDir, code) ?? {};
    const missing = Object.keys(base).filter((k) => !dict[k] || String(dict[k]).trim() === '');
    if (missing.length) {
      die(`'${code}' still has ${missing.length} untranslated key(s): ${missing.slice(0, 8).join(', ')}`);
    }
    cfg.required = [...cfg.required, code];
    writeI18nConfig(appDir, cfg, catalog);
    log(`✓ ${code} promoted: CI now blocks if it falls behind`);
    return;
  }
  die(`unknown i18n subcommand '${sub}' (check|add|promote|sync)`);
}

// ---------------------------------------------------------------------------
// Quality gate (quality/gate.json). The gate has to run in the project's CI,
// where the factory does NOT exist, so it is MATERIALIZED inside the repo —
// just like the i18n gate — and its version is recorded in the lockfile so the
// fleet migrates with the same machinery as the theme and the languages.
// ---------------------------------------------------------------------------
const gateManifest = () => {
  const p = join(QUALITY, 'gate.json');
  if (!existsSync(p)) die(`missing quality gate manifest: ${p}`);
  const g = readJson(p);
  for (const k of ['name', 'version', 'materializes', 'test_script']) {
    if (!g[k]) die(`invalid gate.json: missing '${k}'`);
  }
  return g;
};

const hashOf = (p) => (existsSync(p)
  ? createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 12) : null);

// The `test` script the gate gives a stack: its FAMILY's line, or the stack's
// own BY NAME when it has one — the order the dev dependencies follow in
// `applyQuality`, with one difference. Packages add up, so a stack's are merged
// on top of its family's; a script is one command line, so a stack's entry
// stands INSTEAD of the family's and has to repeat it
// (scripts/metrics/quality-sync.test.mjs holds the two lines together).
//
// The family alone was one fact short here too. The gate REPLACES the app's
// script, and `templates/astro-ssr` ran a directory the family's line does not
// name: `src/lib/*.test.mjs`, the tests of the CSRF check that is the only
// protection a form post has on that stack. From its first sync on, a server
// app carried those tests, passed them by hand, and ran them nowhere.
//
// One function, because two places need the answer and must not differ:
// `quality sync` writes the line and `quality check` compares against it, so a
// disagreement reads as drift on every app of the stack.
//
// It reads the lockfile's `stack` and nothing else, so an app that runs a
// server while its lockfile still says `astro` keeps the family's line. A
// family the catalog has no line for is given astro's, as it was before this
// function existed.
const gateTestScript = (g, stack) =>
  g.test_script[stack] ?? g.test_script[stackKind(stack)] ?? g.test_script.astro;

function applyQuality(appDir, brotea = null) {
  const g = gateManifest();
  const lock = brotea ?? (existsSync(join(appDir, 'brotea.json')) ? readJson(join(appDir, 'brotea.json')) : null);
  if (!lock?.stack) die('no brotea.json with a `stack` — run `brotea i18n init` first or scaffold with `new`');
  const kind = stackKind(lock.stack);

  // The gate boots the image and asks it for a 200, and where to ask comes
  // from here. An app that predates the contract gets it now, from its stack;
  // one that already states it is left alone, because a project may legitimately
  // answer somewhere its stack does not know about.
  if (!lock.runtime && existsSync(join(TEMPLATES, lock.stack, 'stack.json'))) {
    lock.runtime = stackMeta(lock.stack).runtime;
    log(`+ runtime contract: port ${lock.runtime.port}, health ${lock.runtime.health}`);
  }

  for (const m of g.materializes) {
    if (m.stacks && !m.stacks.includes(kind)) continue;
    const dest = join(appDir, m.to);
    // `ifMissing`: a seed, not a generated file. It is placed if absent and
    // from then on it belongs to the app — overwriting the tsconfig of someone
    // who already has one (and has it on `strict`) would loosen their bar
    // without warning.
    if (m.ifMissing && existsSync(dest)) { log(`= ${m.to} (already there, left alone)`); continue; }
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(join(QUALITY, m.from), dest);
    log(`+ ${m.to}`);
  }

  // package.json: the `test` script IS the gate (what CI runs), and prebuild
  // stamps local builds too.
  const pkgPath = join(appDir, 'package.json');
  const pkg = existsSync(pkgPath) ? readJson(pkgPath) : { scripts: {} };
  pkg.scripts = pkg.scripts ?? {};
  pkg.scripts.prebuild = 'node scripts/build-stamp.mjs';
  pkg.scripts.test = gateTestScript(g, lock.stack);
  // What that script needs installed: the FAMILY's packages, then the stack's
  // own by name on top — the order a brick's directories and its wiring already
  // follow. The family's entry brings the type checker, and it cannot know what
  // one stack's own files import: `astro-ssr` ships `csrf.ts`, which uses
  // `node:crypto` and `Buffer`, and while this read the family alone nothing
  // declared `@types/node` — a freshly composed server app failed the
  // `astro check` the line above had just given it.
  const wantDev = { ...(g.dev_dependencies?.[kind] ?? {}), ...(g.dev_dependencies?.[lock.stack] ?? {}) };
  const added = [];
  pkg.devDependencies = pkg.devDependencies ?? {};
  for (const [dep, range] of Object.entries(wantDev)) {
    if (!pkg.devDependencies[dep] && !pkg.dependencies?.[dep]) {
      pkg.devDependencies[dep] = range;
      added.push(dep);
    }
  }
  writeJson(pkgPath, pkg);
  log(`= package.json: test + prebuild${added.length ? ` · +devDeps ${added.join(', ')}` : ''}`);

  // Dockerfile: the commit enters as a build-arg at the standard anchor
  if (existsSync(join(appDir, 'Dockerfile'))) {
    const df = readFileSync(join(appDir, 'Dockerfile'), 'utf8');
    if (!df.includes('PUBLIC_BUILD_COMMIT')) {
      wireBuildArg(appDir, 'PUBLIC_BUILD_COMMIT');
      log('= Dockerfile: ARG/ENV PUBLIC_BUILD_COMMIT');
    }
  }

  // Ignores: the stamp is generated, and `node_modules` WITHOUT a trailing
  // slash (with the slash it does not match a symlink, and that is how a
  // committed symlink took a deploy down).
  const gi = join(appDir, '.gitignore');
  let ig = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
  if (/^node_modules\/$/m.test(ig)) ig = ig.replace(/^node_modules\/$/m, 'node_modules');
  if (!ig.includes('public/version.json')) {
    ig = `${ig.replace(/\n?$/, '\n')}# build stamp (generated on every build)\npublic/version.json\n`;
  }
  writeFileSync(gi, ig);
  if (!existsSync(join(appDir, '.dockerignore'))) {
    writeFileSync(join(appDir, '.dockerignore'), 'node_modules\ndist\n.astro\n.git\n');
    log('+ .dockerignore');
  }

  // The identity markers, for an app scaffolded before anything substituted
  // them. `f4-canary` served a page titled `__PROJECT_NAME__` for weeks. An app
  // that predates the `project` block falls back to its directory name, which
  // is the slug for every project in the fleet.
  lock.project = lock.project ?? {
    slug: basename(appDir),
    name: nameFromSlug(basename(appDir)),
    description: nameFromSlug(basename(appDir)),
  };
  const written = substituteIdentity(appDir, lock.project);
  if (written) log(`= ${lock.project.name} (${lock.project.slug}) written into ${written} file(s)`);

  lock.quality = { version: g.version };
  lock.composer = VERSION;
  writeJson(join(appDir, 'brotea.json'), lock);
  log(`✓ gate ${g.version} materialized`);
  if (added.length) log(`  next: \`npm install\` in the app to sync package-lock (npm ci requires it)`);
}

// Drift: is the app on the current gate version with its generated files
// intact? A generated file edited by hand is silent drift.
function qualityCheck(appDir) {
  const g = gateManifest();
  const lockPath = join(appDir, 'brotea.json');
  const lock = existsSync(lockPath) ? readJson(lockPath) : {};
  let bad = 0;
  const have = lock.quality?.version ?? null;
  if (have !== g.version) { log(`  ✖ gate ${have ?? '(none)'} · catalog ${g.version}`); bad++; }
  else log(`  ✓ gate ${have}`);
  for (const m of g.materializes) {
    if (m.stacks && !m.stacks.includes(stackKind(lock.stack ?? 'astro'))) continue;
    if (m.ifMissing) continue; // seed: it belongs to the app, content not compared
    const a = hashOf(join(appDir, m.to));
    const b = hashOf(join(QUALITY, m.from));
    if (a === null) { log(`  ✖ missing ${m.to}`); bad++; }
    else if (a !== b) { log(`  ✖ ${m.to} differs from the catalog (edited by hand?)`); bad++; }
  }
  const test = (existsSync(join(appDir, 'package.json')) ? readJson(join(appDir, 'package.json')).scripts?.test : '') ?? '';
  if (test !== gateTestScript(g, lock.stack ?? 'astro')) { log('  ✖ the `test` script is not the gate one'); bad++; }
  return bad;
}

// ---------------------------------------------------------------------------
// template sync — the files a template keeps owning after scaffold.
//
// The theme, the i18n runtime, the gate and the bricks each had a way to reach
// an app already scaffolded; the template did not, so `base.css` 1.1.0 — the
// rendering details every interface is worse without — reached new apps only.
// A template file is either a SEED (the app owns it from day one: pages, the
// layout, package.json) or OWNED (listed in stack.json, the template keeps it:
// base.css). Only owned files are ever re-copied, and the SAFETY of doing so —
// is the app's copy provably what the template shipped? — is the fleet
// script's job (scripts/fleet-sync.mjs --template), exactly as `add --upgrade`
// copies and brick-sync decides. This verb copies and records.
//
// `--adopt <version>` is for an app whose lockfile has no `template` block
// (every app scaffolded before 2026-08-26). Writing today's version there would
// assert the app came from today's template, which nobody can check — so the
// caller has to say which version it proved (fleet-sync proves it by matching
// the owned files' bytes against the factory's history), and that is what is
// recorded as provenance before the owned files move.
// ---------------------------------------------------------------------------
function applyTemplateSync(appDir, opts = {}) {
  const bpath = join(appDir, 'brotea.json');
  if (!existsSync(bpath)) die(`no brotea.json in ${appDir} — an app with no lockfile has no template to sync`);
  const lock = readJson(bpath);
  if (!lock.stack) die(`${bpath} names no stack`);
  const meta = stackMeta(lock.stack);
  const adopt = opts.adopt && opts.adopt !== 'true' ? String(opts.adopt) : null;
  if (adopt && !/^\d+\.\d+\.\d+$/.test(adopt)) die(`--adopt wants x.y.z (got '${adopt}')`);
  if (!lock.template) {
    if (!adopt) {
      die(`${bpath} records no template version, and recording today's would assert the app came from today's template.\n`
        + `  Pass --adopt <x.y.z> with the version you proved (scripts/fleet-sync.mjs --template proves it from the owned files' bytes).`);
    }
    lock.template = { name: meta.name, version: adopt, owned: adopt };
    log(`+ template provenance adopted: ${meta.name}@${adopt}`);
  } else if (adopt) {
    die(`${bpath} already records template ${lock.template.name}@${lock.template.version}; --adopt is for a lockfile that records none`);
  }
  if (lock.template.name !== meta.name) die(`${bpath} records template '${lock.template.name}' but the stack is '${lock.stack}'`);
  const owned = meta.owned ?? [];
  let written = 0;
  for (const rel of owned) {
    const src = readFileSync(join(TEMPLATES, lock.stack, rel), 'utf8');
    const dst = join(appDir, rel);
    if (existsSync(dst) && readFileSync(dst, 'utf8') === src) continue;
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, src);
    written += 1;
    log(`+ ${rel}`);
  }
  const from = lock.template.owned ?? lock.template.version;
  lock.template.owned = meta.version;
  lock.composer = VERSION;
  writeJson(bpath, lock);
  log(`+ template ${meta.name} owned files ${from} → ${meta.version} (${written} file(s) written, ${owned.length} owned)`);
}

function cmdTemplate({ pos, opts }) {
  const sub = pos[0];
  const appDir = resolve(opts.app || process.cwd());
  if (sub === 'sync') { applyTemplateSync(appDir, opts); return; }
  die(`unknown template subcommand '${sub}' (sync)`);
}

function cmdQuality({ pos, opts }) {
  const sub = pos[0] || 'check';
  const appDir = resolve(opts.app || process.cwd());
  if (sub === 'sync') { applyQuality(appDir); return; }
  if (sub === 'check') {
    log(`quality gate · ${appDir}`);
    const bad = qualityCheck(appDir);
    if (bad) die(`${bad} gate problem(s)`);
    log('✓ conformant');
    return;
  }
  die(`unknown quality subcommand '${sub}' (sync|check)`);
}

function cmdTheme({ pos, opts }) {
  const name = pos[0];
  if (!name) die(`usage: brotea theme <name> [--app <path>]. available: ${listThemes().join(', ')}`);
  applyTheme(resolve(opts.app || process.cwd()), name);
}

function cmdNew({ pos, opts }) {
  const slug = pos[0];
  if (!slug) die('usage: brotea new <slug> --stack <stack> [--features a,b] [--name "Human Name"] [--dir <path>]');
  const { stack } = opts;
  if (!stack) die('--stack is required');
  if (!listStacks().includes(stack)) die(`unknown stack '${stack}'. available: ${listStacks().join(', ')}`);
  const appDir = resolve(opts.dir || join(process.cwd(), slug));
  // --force scaffolds into an existing directory (e.g. a freshly-cloned empty
  // repo). cpSync merges files in without touching .git.
  if (existsSync(appDir) && opts.force !== 'true') {
    die(`target already exists: ${appDir} (use --force to scaffold into it)`);
  }
  mkdirSync(appDir, { recursive: true });
  cpSync(join(TEMPLATES, stack), appDir, {
    recursive: true,
    // stack.json describes the stack to the composer; it is not part of the
    // app, and an app carrying it would invite someone to edit it there and
    // wonder why nothing changed.
    filter: (src) => !/(^|\/)(node_modules|\.git|dist|\.astro|stack\.json)(\/|$)/.test(src),
  });
  // `runtime` is the service contract the generated quality gate reads (it
  // boots the image and asks it for 200). It comes from the stack rather than
  // from a human remembering: an app on a server stack answers on 4321 at
  // /healthz, and a gate that assumed nginx on 80 would fail a file the repo
  // is not allowed to edit.
  // Who this project is, recorded so `add` can substitute the same way later —
  // a brick installed next month must not have to guess the slug from a
  // directory name.
  const project = {
    slug,
    name: opts.name && opts.name !== 'true' ? opts.name : nameFromSlug(slug),
    description: opts.description && opts.description !== 'true'
      ? opts.description
      : (opts.name && opts.name !== 'true' ? opts.name : nameFromSlug(slug)),
  };
  // `stack` stays the plain name every tool already reads; `template` carries
  // its provenance the way `theme` does. Two fields rather than one object so
  // this lands without rewriting thirteen lockfiles and twelve read sites — and
  // `new` is the only writer, so they cannot drift.
  const meta = stackMeta(stack);
  const brotea = {
    schema: 2,
    composer: VERSION,
    stack,
    // `version` is provenance — which template tree the seeds came from, what a
    // brick's `template` range is judged against. `owned` is how far the
    // template-owned files have been synced; `new` writes them equal and
    // `template sync` moves the second one.
    template: { name: meta.name, version: meta.version, owned: meta.version },
    project,
    runtime: meta.runtime,
    features: {},
  };
  writeJson(join(appDir, 'brotea.json'), brotea);
  log(`✓ created ${slug} (${stack}) at ${appDir}`);
  applyTheme(appDir, opts.theme && opts.theme !== 'true' ? opts.theme : DEFAULT_THEME, brotea);
  // i18n before the features so each brick can merge its own copy in
  applyI18n(appDir, stack, {
    locales: (opts.locales === 'true' ? '' : opts.locales || '')
      .split(',').map((s) => s.trim()).filter(Boolean),
    defaultLocale: opts['default-locale'] !== 'true' ? opts['default-locale'] : null,
  }, brotea);
  const features = (opts.features === 'true' ? '' : opts.features || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  for (const f of features) installFeature(appDir, stack, f, brotea);
  // Last, so it covers the stack's files AND everything the bricks brought in.
  const touched = substituteIdentity(appDir, project);
  if (touched) log(`= ${project.name} (${project.slug}) written into ${touched} file(s)`);
  writeJson(join(appDir, 'brotea.json'), brotea);
  log(`✓ done. features: ${Object.keys(brotea.features).join(', ') || '(none)'}`);
}

function cmdAdd({ pos, opts }) {
  const name = pos[0];
  if (!name) die('usage: brotea add <feature> [--app <path>] [--upgrade]');
  const appDir = resolve(opts.app || process.cwd());
  const bpath = join(appDir, 'brotea.json');
  if (!existsSync(bpath)) die(`no brotea.json in ${appDir} — is this a brotea app?`);
  const brotea = readJson(bpath);
  // Normalize schema-1 lockfiles (feature values were bare version strings).
  for (const [f, v] of Object.entries(brotea.features || {})) {
    if (typeof v === 'string') brotea.features[f] = { version: v };
  }
  brotea.schema = brotea.schema || 2;
  brotea.composer = VERSION;
  const upgrade = opts.upgrade === 'true' || opts.upgrade === true;
  installFeature(appDir, brotea.stack, name, brotea, [], { upgrade });

  // A brick's files carry the identity markers too. An app scaffolded before
  // the lockfile recorded who it is falls back to its directory name, which is
  // the slug for every project in the fleet — and the substitution is
  // idempotent, so it can only ever help.
  const project = brotea.project ?? {
    slug: basename(appDir),
    name: nameFromSlug(basename(appDir)),
    description: nameFromSlug(basename(appDir)),
  };
  brotea.project = project;
  const touched = substituteIdentity(appDir, project);
  if (touched) log(`= ${project.name} (${project.slug}) written into ${touched} file(s)`);

  writeJson(bpath, brotea);
  log(`✓ ${name} ${upgrade ? 'upgraded in' : 'added to'} the ${brotea.stack} app`);
}

// C3: instantiate a factory from its manifest into a target directory. The
// manifest references the live layout (single source of truth); this verb is
// how a SECOND host gets its own copy. The chassis itself is not copied —
// the new host must run the services in _chassis/chassis.json.
function cmdNewFactory({ pos }) {
  const [type, targetArg] = pos;
  if (!type || !targetArg) die('usage: brotea new-factory <type> <target-dir>');
  const manifestPath = join(FACTORIES, type, 'brotea-factory.json');
  if (!existsSync(manifestPath)) {
    const types = existsSync(FACTORIES)
      ? readdirSync(FACTORIES).filter((d) => !d.startsWith('_') && existsSync(join(FACTORIES, d, 'brotea-factory.json')))
      : [];
    die(`unknown factory type '${type}'. available: ${types.join(', ') || '(none)'}`);
  }
  const m = readJson(manifestPath);
  const target = resolve(targetArg);
  if (existsSync(target) && readdirSync(target).length) die(`target not empty: ${target}`);
  mkdirSync(target, { recursive: true });

  const skip = /(^|\/)(node_modules|\.git|dist|\.astro|wt-[^/]+)(\/|$)/;
  const copy = (rel) => {
    const src = join(ROOT, rel);
    if (!existsSync(src)) { log(`  ! missing component: ${rel}`); return; }
    cpSync(src, join(target, rel), { recursive: true, filter: (s) => !skip.test(s) });
    log(`+ ${rel}`);
  };
  for (const [key, value] of Object.entries(m.components)) {
    if (Array.isArray(value)) value.forEach(copy);
    else copy(value);
    void key;
  }
  // the factory definition travels with the instance
  copy(`factory-templates/_chassis`);
  copy(`factory-templates/${type}`);
  mkdirSync(join(target, 'projects'), { recursive: true });

  writeJson(join(target, 'brotea-factory.lock'), {
    type: m.name,
    version: m.version,
    composer: VERSION,
    instantiated_from: ROOT,
  });
  log(`✓ factory '${m.name}' v${m.version} instantiated at ${target}`);
  log(`  next: npm install (runtime deps) · provide ~/.config/brotea/*.env credentials`);
  log(`  · stand up the chassis services (factory-templates/_chassis/chassis.json)`);
  log(`  · then run the canary defined in brotea-factory.json`);
}

function cmdList({ pos }) {
  if ((pos[0] || 'features') === 'stacks') {
    log('stacks:');
    for (const s of listStacks()) {
      const m = stackMeta(s);
      log(`  - ${s}@${m.version}  [${m.family} · ${m.render}]  — ${m.description || ''}`);
    }
    return;
  }
  if (pos[0] === 'locales') {
    const c = i18nCatalog();
    log(`locales (minimum per project: ${c.policy.minimum.join('+')}, default ${c.policy.default}):`);
    for (const [code, l] of Object.entries(c.locales)) {
      const min = c.policy.minimum.includes(code) ? ' [minimum]' : '';
      log(`  - ${code}  ${l.native} (${l.english})  ${l.dir} · ${l.intl}${min}`);
    }
    return;
  }
  if (pos[0] === 'themes') {
    log('themes:');
    for (const n of listThemes()) {
      const t = theme(n);
      log(`  - ${n}@${t.version}  — ${t.description || ''}`);
    }
    return;
  }
  log('features:');
  for (const f of listFeatures()) {
    const m = manifest(f);
    const req = m.requires && m.requires.length ? `  requires: ${m.requires.join(',')}` : '';
    const srv = m.render === 'server' ? '  needs: a server' : '';
    const leaf = m.chat ? `  leaf: ${m.chat.kind}/${m.chat.render} · ${m.stage}` : '';
    log(`  - ${f}@${m.version}  [${m.stacks.join(',')}]${req}${srv}${leaf}  — ${m.description || ''}`);
  }
}

// What a new project is created with. It is a verb and not a sentence in a
// skill because the answer changes with the catalog: sign-in and the project
// chat once the chat's leaf bears fruit, the landing with its form until then
// (decision D-0055). Promoting the chat brick is what flips it.
function cmdDefaults() {
  const stage = listFeatures().includes('chat') ? manifest('chat').stage : undefined;
  log(defaultFeatures(stage).join(','));
}

const { pos, opts } = parseArgs(process.argv.slice(2));
const cmd = pos.shift();
if (cmd === 'new') cmdNew({ pos, opts });
else if (cmd === 'add') cmdAdd({ pos, opts });
else if (cmd === 'theme') cmdTheme({ pos, opts });
else if (cmd === 'i18n') cmdI18n({ pos, opts });
else if (cmd === 'quality') cmdQuality({ pos, opts });
else if (cmd === 'template') cmdTemplate({ pos, opts });
else if (cmd === 'new-factory') cmdNewFactory({ pos, opts });
else if (cmd === 'list') cmdList({ pos, opts });
else if (cmd === 'defaults') cmdDefaults();
else log(`brotea — template factory

usage:
  brotea new <slug> --stack <react|astro> [--features a,b] [--theme <name>]
                    [--locales en,es] [--default-locale es] [--dir <path>]
  brotea add <feature> [--app <path>] [--upgrade]   --upgrade re-copies a brick already installed
  brotea theme <name> [--app <path>]
  brotea i18n init [--app <path>] [--locales en,es]  retrofit an existing app
  brotea i18n check [--app <path>] [--fix]     translation state (CI gate lives in the app's tests)
  brotea i18n add <locale> [--app <path>]      ship one more language
  brotea i18n promote <locale> [--app <path>]  make it required (CI blocks if it falls behind)
  brotea i18n sync [--app <path>]              re-copy the runtime + catalog metadata
  brotea quality sync [--app <path>]           materialize the gate (CI, test, stamp, Dockerfile)
  brotea quality check [--app <path>]          is the app on the gate version with the generated files intact?
  brotea template sync [--app <path>] [--adopt <x.y.z>]
                                               re-copy the files the template OWNS (stack.json 'owned');
                                               --adopt records provenance for a lockfile that has none
  brotea new-factory <type> <target-dir>
  brotea list [stacks|features|themes|locales]
  brotea defaults                              the features a new project is created with`);
