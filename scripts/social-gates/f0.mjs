#!/usr/bin/env node
// f0.mjs — the runnable F0 gate of the social publishing factory.
//
// Plan: docs/social-factory-buildout.md — §3 F0 ("a canary app deploys, an
// operator can plan a week for 4 networks, and pb-schema.mjs applies the schema
// idempotently twice in a row"), §4.1 (the editorial data model) and §4.3 (the
// `social-calendar` brick). F0 deliberately ships NO `services[]`: the
// `social-gateway` of §4.3 does not exist until F4, so G1 asserts its absence —
// that assertion IS the F0/F4 boundary.
//
// Gate catalog:
//   G1  the brick composes and the canary builds
//   G2  pb-schema.mjs applies the model idempotently, twice, with no dropped
//       field and no dropped RULE (a nulled rule locks the app out of its own
//       data; an empty users.createRule opens registration to the internet)
//   G3  variant fan-out is one row per network, and `handoff` is a real state
//   G4  the locale gate passes and no copy or colour is hardcoded
//   G5  deployed == merged (/version.json vs origin/main)
//
// Usage:
//   node scripts/social-gates/f0.mjs [--slug social-canary] [--app <path>]
//        [--url https://<slug>.brotea.dev] [--only 1,2,5] [--skip-build]
//
// Output: exactly one line per assertion, `PASS  [Gn] …` or `FAIL  [Gn] …`,
// then one summary line. Exit 0 only if every selected assertion passed.
//
// G2/G3 need the app's PocketBase. Credentials are read the way
// scripts/pb-schema.mjs reads them (~/.config/brotea/pb-<slug>.env: PB_URL,
// PB_ADMIN_EMAIL, PB_ADMIN_PASS). Nothing from that file — token, password or
// any fragment — is ever printed. A missing file is a FAIL, not a crash.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { superuserToken, authFailure } from '../lib/pb-auth.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BRICK = join(ROOT, 'feature-templates', 'social-calendar');
const CLI = join(ROOT, 'cli', 'brotea.mjs');
const PB_SCHEMA = join(ROOT, 'scripts', 'pb-schema.mjs');
const BUILD_TIMEOUT = 15 * 60 * 1000;

const COLLECTIONS = ['brands', 'assets', 'posts', 'variants'];
// `users` is part of the model's security, not a detail: PocketBase's default
// `createRule = ""` lets anyone register, and an authenticated stranger has full
// CRUD on all four editorial collections. Its rules are snapshotted and asserted
// exactly like the others.
const AUTH_COLLECTION = 'users';
const RULE_COLLECTIONS = [...COLLECTIONS, AUTH_COLLECTION];
const NETWORKS = ['youtube', 'facebook', 'instagram', 'tiktok', 'linkedin'];
const PUBLISHING = ['youtube', 'facebook', 'instagram', 'tiktok'];
const STATES = ['draft', 'scheduled', 'queued', 'published', 'failed', 'handoff', 'skipped'];
// name → [collection, field, target]. A relation whose target does not resolve
// is silently skipped by pb-schema.mjs, which still prints SCHEMA OK.
const RELATIONS = [
  ['assets', 'brand', 'brands'],
  ['posts', 'brand', 'brands'],
  ['posts', 'approved_by', 'users'],
  ['variants', 'post', 'posts'],
  ['variants', 'media', 'assets'],
];

// ---------------------------------------------------------------------------
// args
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    opts[key] = (argv[i + 1] && !argv[i + 1].startsWith('--')) ? argv[++i] : 'true';
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const SLUG = opts.slug && opts.slug !== 'true' ? opts.slug : 'social-canary';
const APP = resolve(opts.app && opts.app !== 'true' ? opts.app : join(ROOT, 'projects', SLUG));
const URL_BASE = (opts.url && opts.url !== 'true' ? opts.url : `https://${SLUG}.brotea.dev`)
  .replace(/\/+$/, '');
const SKIP_BUILD = opts['skip-build'] === 'true';
const SELECTED = opts.only && opts.only !== 'true'
  ? new Set(String(opts.only).split(',').map((s) => Number(s.trim().replace(/^g/i, ''))).filter(Boolean))
  : new Set([1, 2, 3, 4, 5]);

// ---------------------------------------------------------------------------
// reporting
// ---------------------------------------------------------------------------
let failed = 0;
const clip = (s, n = 240) => {
  const one = String(s).replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n)}…` : one;
};
const pass = (gate, msg) => console.log(`PASS  [G${gate}] ${msg}`);
const fail = (gate, msg) => { failed++; console.log(`FAIL  [G${gate}] ${msg}`); };
const assert = (gate, cond, msg, why = '') => {
  if (cond) pass(gate, msg);
  else fail(gate, why ? `${msg} — ${clip(why)}` : msg);
  return !!cond;
};

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

function sh(cmd, args, extra = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8', timeout: BUILD_TIMEOUT, maxBuffer: 64 * 1024 * 1024, ...extra,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return { ok: r.status === 0, status: r.status, out, error: r.error };
}

const lastLines = (out, n = 3) => String(out).trim().split('\n').slice(-n).join(' / ');

// ---------------------------------------------------------------------------
// PocketBase (G2, G3) — credentials are used, never echoed
// ---------------------------------------------------------------------------
function credentials(gate) {
  const file = join(homedir(), '.config', 'brotea', `pb-${SLUG}.env`);
  if (!existsSync(file)) {
    fail(gate, `instance not provisioned: no credential file for '${SLUG}' in ~/.config/brotea`);
    return null;
  }
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (e) {
    fail(gate, `instance not provisioned: credential file for '${SLUG}' is unreadable (${e.code})`);
    return null;
  }
  const pick = (k) => (raw.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  const url = pick('PB_URL');
  const email = pick('PB_ADMIN_EMAIL');
  const secret = pick('PB_ADMIN_PASS');
  if (!url || !email || !secret) {
    fail(gate, `instance not provisioned: the credential file for '${SLUG}' lacks PB_URL/PB_ADMIN_EMAIL/PB_ADMIN_PASS`);
    return null;
  }
  return { url: url.replace(/\/+$/, ''), email, password: secret };
}

// G2 logs in, then shells out to pb-schema.mjs TWICE, then G3 logs in again:
// four superuser logins in about a second, against a window that allows two
// every three. The gate was failing itself. Waiting the window out is the
// whole fix — see scripts/lib/pb-auth.mjs.
async function superuser(gate, creds) {
  try {
    const { token, status } = await superuserToken(creds);
    if (!token) {
      fail(gate, `${authFailure(status)} against the '${SLUG}' PocketBase`);
      return null;
    }
    return token;
  } catch (e) {
    fail(gate, `the '${SLUG}' PocketBase is unreachable (${e.name}: ${clip(e.cause?.message ?? e.message, 80)})`);
    return null;
  }
}

const pbGet = async (creds, token, path) => {
  const res = await fetch(`${creds.url}${path}`, {
    headers: { Authorization: token }, signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
  return res.json();
};

const liveCollections = async (creds, token) =>
  (await pbGet(creds, token, '/api/collections?perPage=200')).items ?? [];

// PocketBase names them listRule/viewRule/…; pb/schema.json declares them as
// list/view/…. Same five rules, two spellings.
const RULES = ['list', 'view', 'create', 'update', 'delete'];
const liveRule = (col, name) => col?.[`${name}Rule`] ?? null;

/**
 * collection → entry → snapshot string. Entries are the fields
 * ("type:sortedValues:maxSelect:required") plus `@rules`, the five API rules.
 *
 * The rules belong in here because nulling them is the one catastrophic schema
 * failure — pb-schema.mjs sends all five on every PATCH and nulls whatever it was
 * not given, which locks the app out of its own data — and a snapshot that only
 * looked at fields could not see it happen. No ids, no timestamps.
 */
function snapshot(collections) {
  const out = {};
  for (const col of collections) {
    if (!RULE_COLLECTIONS.includes(col.name)) continue;
    const fields = {};
    for (const f of col.fields ?? []) {
      const values = Array.isArray(f.values) ? [...f.values].sort().join('|') : '';
      fields[f.name] = `${f.type}:${values}:${f.maxSelect ?? ''}:${f.required ? 1 : 0}`;
    }
    fields['@rules'] = RULES
      .map((r) => `${r}=${liveRule(col, r) === null ? '(null: PUBLIC/LOCKED)' : liveRule(col, r)}`)
      .join(' ~ ');
    out[col.name] = fields;
  }
  return out;
}

function snapshotDiff(a, b) {
  const diffs = [];
  for (const col of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const fa = a[col] ?? {};
    const fb = b[col] ?? {};
    for (const f of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
      if (fa[f] !== fb[f]) {
        diffs.push(`${col}.${f}: '${fa[f] ?? '(absent)'}' vs '${fb[f] ?? '(absent)'}'`);
      }
    }
  }
  return diffs;
}

// ---------------------------------------------------------------------------
// hardcoded copy / colour scanner (G4)
// ---------------------------------------------------------------------------
// The app's locales.test.mjs checks key parity, emptiness, sorting, placeholders
// and plurals — it cannot see a string literal baked into markup or into a
// client script, and no other scanner in this repo can either. This is that
// check. It is deliberately narrow: class names, import paths, `client:load`,
// aria roles, `data-*` keys and machine values must never trip it, because a
// noisy gate is a gate that gets ignored.
/** Replace every char outside `keep` ranges with spaces, so indices still map to lines. */
function maskTo(src, keep) {
  const chars = new Array(src.length).fill(' ');
  for (const [from, to] of keep) {
    for (let i = from; i < to; i++) chars[i] = src[i] === '\n' ? '\n' : src[i];
  }
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') chars[i] = '\n';
  return chars.join('');
}

function astroRegions(src) {
  const blocks = []; // [from, to) of <script> bodies (client code)
  const elements = []; // [from, to) of whole <script>/<style> elements
  const re = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(src))) {
    const bodyStart = m.index + `<${m[1]}${m[2]}>`.length;
    const bodyEnd = bodyStart + m[3].length;
    // A JSON copy island is data, not code: it holds translated copy on purpose.
    const isData = /type\s*=\s*"application\/json"/i.test(m[2]);
    if (m[1].toLowerCase() === 'script' && !isData) blocks.push([bodyStart, bodyEnd]);
    elements.push([m.index, m.index + m[0].length]);
  }
  let fmEnd = 0;
  if (src.startsWith('---')) {
    const close = src.indexOf('\n---', 3);
    if (close !== -1) fmEnd = src.indexOf('\n', close + 1) + 1 || src.length;
  }
  const markupKeep = [];
  let cursor = fmEnd;
  for (const [from, to] of elements.sort((x, y) => x[0] - y[0])) {
    if (from > cursor) markupKeep.push([cursor, from]);
    cursor = Math.max(cursor, to);
  }
  if (cursor < src.length) markupKeep.push([cursor, src.length]);
  return { scripts: maskTo(src, blocks), markup: maskTo(src, markupKeep) };
}

/**
 * Drop `{ … }` expressions (balanced) so `=>` inside them is not read as markup.
 * Returns the leftover depth as well: this counter has no quote awareness, so a
 * single `{` inside an attribute value would leave depth > 0 and blank every
 * later text node in the file — the scan would go quiet in the BLIND direction.
 * The caller turns a non-zero depth into a failure instead of trusting it.
 */
function stripExpressions(masked) {
  const chars = masked.split('');
  let depth = 0;
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '{') { depth++; chars[i] = ' '; continue; }
    if (chars[i] === '}' && depth > 0) { depth--; chars[i] = ' '; continue; }
    if (depth > 0 && chars[i] !== '\n') chars[i] = ' ';
  }
  return { text: chars.join(''), depth };
}

const lineOf = (src, index) => src.slice(0, index).split('\n').length;
const HAS_WORD = /[A-Za-zÀ-ſ]{2,}/;
// `value` and `content` are user-facing too (a submit button's label, a meta
// description); machine values reach them through `{…}`, never as a literal.
const COPY_ATTRS = /\b(title|placeholder|alt|aria-label|aria-description|value|content)\s*=\s*"([^"]*)"/gi;
const ASSIGN_COPY = /\b(textContent|innerText|innerHTML|placeholder|ariaLabel|alt|title)\s*=\s*(['"`])([^'"`\n]*)\2/g;
// The brick's own idioms. Nearly every runtime node it builds comes from the
// helpers of src/lib/social.ts, so a literal there is copy that ASSIGN_COPY
// cannot see: `el('p', 'none', 'No posts this week')` and `option('', 'Choose a
// brand')` assign nothing.
// `el(tag, cls, TEXT)` — groups: 1/2/3 the three quote chars, 4 the text.
const EL_COPY = /\bel\(\s*(['"`])[^'"`\n]*\1\s*,\s*(?:(['"`])[^'"`\n]*\2|undefined|null)\s*,\s*(['"`])([^'"`\n]*)\3/g;
// `option(value, LABEL)` — the value may be a literal or an identifier.
const OPTION_COPY = /\boption\(\s*(?:(['"`])[^'"`\n]*\1|[A-Za-z_$][\w.$]*)\s*,\s*(['"`])([^'"`\n]*)\2/g;
const TEXT_NODE_COPY = /\bcreateTextNode\(\s*(['"`])([^'"`\n]*)\1/g;
const APPEND_COPY = /\.append(?:Child)?\(\s*(['"`])([^'"`\n]*)\1/g;
// [regex, group holding the literal, label]
const HELPER_COPY = [
  [EL_COPY, 4, 'el() text argument'],
  [OPTION_COPY, 3, 'option() label argument'],
  [TEXT_NODE_COPY, 2, 'createTextNode literal'],
  [APPEND_COPY, 2, 'append() literal'],
];
// A hex needs a COLOUR context: after `:`, `(`, `,` or whitespace. A following
// `{` disqualifies it, because `#abcdef { … }` is an id selector, not a colour.
const HEX = /(?:^|[:\s(,])#[0-9a-fA-F]{3,8}\b(?!\s*\{)/gm;
const COLOR_FN = /\b(?:rgba?|hsla?)\s*\(/g;
const COLOR_WORD = /:\s*(red|blue|green|white|black|orange|purple|pink|gray|grey|yellow|cyan|magenta|brown|silver|gold)\b/gi;

function scanFile(file, src) {
  const hits = [];
  const add = (index, what) => hits.push(`${file}:${lineOf(src, index)} ${what}`);
  const isJsx = /\.(tsx|jsx)$/.test(file);
  const isTs = /\.ts$/.test(file);
  let scripts;
  let markup;
  if (isJsx) ({ scripts, markup } = { scripts: src, markup: src });
  // A .ts module is all code and has no markup region: scanning it as an .astro
  // file would mask the whole thing away (no <script> tag to keep) and read as a
  // clean pass — src/lib/social.ts builds most of this brick's DOM.
  else if (isTs) ({ scripts, markup } = { scripts: src, markup: '' });
  else ({ scripts, markup } = astroRegions(src));

  // 1. text nodes in markup / JSX. In an .astro file the markup region is
  //    exact, so `{ … }` expressions are removed and whatever text is left
  //    between two tags is copy. A .tsx file is all code, so there the check is
  //    the heuristic one: text between tags that contains no brace at all.
  let text = src;
  if (!isJsx) {
    const stripped = stripExpressions(markup);
    text = stripped.text;
    if (stripped.depth !== 0) {
      hits.push(`${file}:1 unbalanced { } in the markup (depth ${stripped.depth} at EOF) — the copy scan cannot be trusted on this file`);
    }
  }
  const nodeRe = isJsx ? />([^<>{}]+)</g : />([^<>]+)</g;
  let m;
  while ((m = nodeRe.exec(text))) {
    if (HAS_WORD.test(m[1])) add(m.index, `hardcoded text node: "${clip(m[1], 60)}"`);
  }
  // 2. user-facing attributes with a literal value
  COPY_ATTRS.lastIndex = 0;
  while ((m = COPY_ATTRS.exec(markup))) {
    if (HAS_WORD.test(m[2])) add(m.index, `hardcoded ${m[1]} attribute: "${clip(m[2], 60)}"`);
  }
  // 3. literals assigned into the DOM from a client script
  ASSIGN_COPY.lastIndex = 0;
  while ((m = ASSIGN_COPY.exec(scripts))) {
    if (HAS_WORD.test(m[3])) add(m.index, `hardcoded ${m[1]} literal: "${clip(m[3], 60)}"`);
  }
  // 3b. literals handed to the brick's own node builders
  for (const [re, group, label] of HELPER_COPY) {
    re.lastIndex = 0;
    while ((m = re.exec(scripts))) {
      if (HAS_WORD.test(m[group])) add(m.index, `hardcoded ${label}: "${clip(m[group], 60)}"`);
    }
  }
  // 4. colours (theme tokens only — docs/theme-contract.md)
  for (const re of [HEX, COLOR_FN, COLOR_WORD]) {
    re.lastIndex = 0;
    while ((m = re.exec(src))) add(m.index, `hardcoded colour: "${clip(m[0], 40)}"`);
  }
  return hits;
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/**
 * App-relative paths of the UI files this brick installs. `.ts` is included on
 * purpose: src/lib/social.ts creates most of the brick's runtime DOM, so leaving
 * it out made the scan blind to the files that hold the most copy.
 */
function brickUiFiles() {
  const files = [];
  for (const sub of ['shared', 'astro']) {
    const base = join(BRICK, sub);
    if (!existsSync(base)) continue;
    for (const full of walk(base)) {
      if (/\.(astro|ts|tsx|jsx)$/.test(full)) files.push(relative(base, full));
    }
  }
  return files;
}

/**
 * The brick ships 3 pages, 5 components and src/lib/social.ts. If a rename or a
 * moved directory makes brickUiFiles() come back short, the scan must fail loudly
 * — "0 file(s) are installed" plus "no hardcoded copy" is a gate reporting a pass
 * for work it never did.
 */
const MIN_UI_FILES = 8;

// ---------------------------------------------------------------------------
// G1 — the brick composes and the canary builds
// ---------------------------------------------------------------------------
function gate1() {
  const manifestPath = join(BRICK, 'feature.json');
  if (!assert(1, existsSync(manifestPath), 'the brick manifest exists (feature-templates/social-calendar/feature.json)')) {
    return;
  }
  const manifest = readJson(manifestPath);

  const services = manifest.services;
  assert(1, services === undefined || (Array.isArray(services) && services.length === 0),
    'the brick declares no services[] (F0/F4 boundary: social-gateway does not exist until F4)',
    services === undefined ? '' : `it declares ${JSON.stringify(services)}`);

  const listed = sh('node', [CLI, 'list', 'features']);
  assert(1, listed.ok && listed.out.includes('social-calendar@'),
    '`brotea list features` validates and lists social-calendar@', lastLines(listed.out));

  const tmp = mkdtempSync(join(tmpdir(), 'brotea-f0-'));
  try {
    const probe = join(tmp, 'f0-probe');
    const made = sh('node', [CLI, 'new', 'f0-probe', '--stack', 'astro',
      '--features', 'db,social-calendar', '--dir', probe]);
    if (assert(1, made.ok, 'the composer scaffolds an astro app with db,social-calendar', lastLines(made.out))) {
      for (const rel of ['pb/schema.json', 'src/locales/en.json', 'src/locales/es.json',
        'src/locales/locales.test.mjs']) {
        assert(1, existsSync(join(probe, rel)), `the composed app has ${rel}`);
      }
      const lock = existsSync(join(probe, 'brotea.json')) ? readJson(join(probe, 'brotea.json')) : {};
      assert(1, !!lock.features?.['social-calendar'],
        'brotea.json records social-calendar', `features: ${Object.keys(lock.features ?? {}).join(', ')}`);
      assert(1, !!lock.features?.db, 'requires: ["db"] installed the db brick first');

      // insertAfterAnchor fails SOFT: a wrong anchor only logs a warning, so a
      // typo would ship a green build with no nav link at all.
      const navPath = join(probe, 'src', 'components', 'Nav.astro');
      const nav = existsSync(navPath) ? readFileSync(navPath, 'utf8') : '';
      const wires = ((manifest.wire?.astro ?? []).find((w) => w.file === 'src/components/Nav.astro')
        ?.inserts ?? []).map((i) => i.line.trim());
      const missing = wires.filter((line) => !nav.split('\n').some((l) => l.trim() === line));
      assert(1, wires.length > 0 && missing.length === 0,
        `the nav wire landed in Nav.astro (${wires.length} link(s))`,
        wires.length === 0 ? 'the manifest declares no Nav.astro insert' : `missing: ${missing.join(' | ')}`);

      const i18n = sh('node', [CLI, 'i18n', 'check', '--app', probe]);
      assert(1, i18n.ok, '`brotea i18n check` passes on the composed app', lastLines(i18n.out));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  if (SKIP_BUILD) return;
  if (!assert(1, existsSync(join(APP, 'package.json')), `the canary app is at ${APP}`)) return;
  if (!existsSync(join(APP, 'node_modules'))) {
    const install = existsSync(join(APP, 'package-lock.json'))
      ? sh('npm', ['ci'], { cwd: APP }) : sh('npm', ['install'], { cwd: APP });
    if (!assert(1, install.ok, 'the canary installs its dependencies', lastLines(install.out))) return;
  }
  const build = sh('npm', ['run', 'build'], { cwd: APP });
  assert(1, build.ok, '`npm run build` is green in the canary', lastLines(build.out));
  const test = sh('npm', ['run', 'test'], { cwd: APP });
  assert(1, test.ok, '`npm run test` is green in the canary', lastLines(test.out));
}

// ---------------------------------------------------------------------------
// G2 — idempotent schema
// ---------------------------------------------------------------------------
async function gate2() {
  const schemaPath = join(APP, 'pb', 'schema.json');
  if (!assert(2, existsSync(schemaPath), `the app ships pb/schema.json (${schemaPath})`)) return;
  const declared = (readJson(schemaPath).collections ?? []).map((c) => c.name);
  const absent = COLLECTIONS.filter((c) => !declared.includes(c));
  assert(2, absent.length === 0, `pb/schema.json declares ${COLLECTIONS.join(', ')}`,
    `missing: ${absent.join(', ')}`);

  const creds = credentials(2);
  if (!creds) return;
  const token = await superuser(2, creds);
  if (!token) return;

  try {
    // Run 1. `+ created` on a fresh instance, `= updated` afterwards — the
    // stdout of the two runs is SUPPOSED to differ, so it is never compared.
    // What is compared is the resulting schema.
    const first = sh('node', [PB_SCHEMA, SLUG, schemaPath]);
    assert(2, first.ok && first.out.includes('SCHEMA OK'),
      'pb-schema.mjs applies the model (run 1: SCHEMA OK)', lastLines(first.out));
    const before = snapshot(await liveCollections(creds, token));

    const second = sh('node', [PB_SCHEMA, SLUG, schemaPath]);
    assert(2, second.ok && second.out.includes('SCHEMA OK'),
      'pb-schema.mjs re-applies the model (run 2: SCHEMA OK)', lastLines(second.out));
    const live = await liveCollections(creds, token);
    const after = snapshot(live);

    // A relation whose target cannot be resolved is dropped with a `~ … (second
    // pass)` note and the script still exits 0. That is a silent green.
    const soft = [...first.out.split('\n'), ...second.out.split('\n')]
      .filter((l) => l.includes('second pass') || /^\s*~ /.test(l));
    assert(2, soft.length === 0, 'no relation was deferred or dropped while applying',
      soft.join(' | '));

    // Two empty snapshots are "identical" and would pass this vacuously, which
    // is exactly what happens if the collections were never created.
    const covered = Object.keys(before).length;
    const comparable = covered === RULE_COLLECTIONS.length;
    const diffs = snapshotDiff(before, after);
    assert(2, comparable && diffs.length === 0,
      'the schema after run 2 is identical to the schema after run 1 (fields and rules)',
      comparable
        ? diffs.join(' | ')
        : `nothing to compare: run 1 left ${covered}/${RULE_COLLECTIONS.length} of ${RULE_COLLECTIONS.join(', ')} live`);

    const byName = new Map(live.map((c) => [c.name, c]));

    // The rules the app depends on, checked against the file that declares them.
    // For the editorial four every rule is a non-null expression, so a null live
    // rule (superuser-only: the UI 403s on every read and write while
    // pb-schema.mjs still prints SCHEMA OK) can only mismatch and fail.
    const declaredRules = new Map((readJson(schemaPath).collections ?? [])
      .map((c) => [c.name, c.rules ?? {}]));
    const show = (v) => (v === null ? '(null — superuser only)' : `'${v}'`);
    for (const name of RULE_COLLECTIONS) {
      const col = byName.get(name);
      const wanted = declaredRules.get(name) ?? {};
      const wrong = RULES
        .map((r) => ({ r, live: liveRule(col, r), want: wanted[r] ?? null }))
        .filter((x) => x.live !== x.want)
        .map((x) => `${x.r}: live ${show(x.live)} vs declared ${show(x.want)}`);
      assert(2, !!col && wrong.length === 0,
        `${name}'s five API rules are exactly what pb/schema.json declares`,
        col ? wrong.join(' | ') : 'the collection does not exist');
    }

    // Said out loud, because a regression here silently re-opens PUBLIC SIGNUP:
    // with `createRule = ""` any stranger can register, and an authenticated
    // stranger has full CRUD on every brand, asset, post and variant.
    const declaredCreate = declaredRules.get(AUTH_COLLECTION)?.create;
    assert(2, declaredRules.has(AUTH_COLLECTION) && declaredCreate === null,
      `pb/schema.json pins ${AUTH_COLLECTION}.create to null, so a re-provision cannot restore self-signup`,
      declaredRules.has(AUTH_COLLECTION)
        ? `it declares create: ${JSON.stringify(declaredCreate)}`
        : `the ${AUTH_COLLECTION} collection is not declared at all`);
    const liveCreate = liveRule(byName.get(AUTH_COLLECTION), 'create');
    assert(2, liveCreate === null,
      `${AUTH_COLLECTION}.createRule is null live: public signup is closed`,
      `createRule is ${JSON.stringify(liveCreate)} — anyone on the internet can register and then read and delete every editorial row`);
    // The pin must not have cost the collection its built-in auth fields.
    const authFields = (byName.get(AUTH_COLLECTION)?.fields ?? []).map((f) => f.name);
    const lostFields = ['email', 'password', 'verified'].filter((f) => !authFields.includes(f));
    assert(2, lostFields.length === 0,
      `${AUTH_COLLECTION} keeps its built-in auth fields after the rules are pinned`,
      `missing: ${lostFields.join(', ')} (fields: ${authFields.join(', ')})`);
    for (const [collection, field, target] of RELATIONS) {
      const def = (byName.get(collection)?.fields ?? []).find((f) => f.name === field);
      const targetId = byName.get(target)?.id;
      assert(2, !!def && def.type === 'relation' && !!targetId && def.collectionId === targetId,
        `${collection}.${field} exists and resolves to '${target}'`,
        !def ? 'the field was never created' : `type=${def.type} target=${def.collectionId ?? '(none)'}`);
    }

    const emptySelects = [];
    for (const name of COLLECTIONS) {
      for (const f of byName.get(name)?.fields ?? []) {
        if (f.type === 'select' && !(Array.isArray(f.values) && f.values.length)) {
          emptySelects.push(`${name}.${f.name}`);
        }
      }
    }
    assert(2, emptySelects.length === 0, 'every live select field enumerates its values',
      `valueless: ${emptySelects.join(', ')}`);
  } catch (e) {
    fail(2, `the live schema of '${SLUG}' could not be read (${clip(e.message)})`);
  }
}

// ---------------------------------------------------------------------------
// G3 — variant fan-out and the handoff state
// ---------------------------------------------------------------------------
async function gate3() {
  const creds = credentials(3);
  if (!creds) return;
  const token = await superuser(3, creds);
  if (!token) return;

  let live;
  try {
    live = await liveCollections(creds, token);
  } catch (e) {
    fail(3, `the live schema of '${SLUG}' could not be read (${clip(e.message)})`);
    return;
  }
  const variants = live.find((c) => c.name === 'variants');
  if (!assert(3, !!variants, 'the `variants` collection exists')) return;

  const field = (name) => (variants.fields ?? []).find((f) => f.name === name);
  const sameSet = (a, b) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

  const network = field('network');
  assert(3, !!network && network.type === 'select' && sameSet(network.values ?? [], NETWORKS),
    `variants.network is a select over ${NETWORKS.join(',')}`,
    `got ${network ? `${network.type} ${JSON.stringify(network.values ?? [])}` : '(no field)'}`);

  const state = field('state');
  assert(3, !!state && state.type === 'select' && sameSet(state.values ?? [], STATES),
    `variants.state is a select over ${STATES.join(',')}`,
    `got ${state ? `${state.type} ${JSON.stringify(state.values ?? [])}` : '(no field)'}`);
  assert(3, !!state && (state.values ?? []).includes('handoff'),
    'variants.state includes `handoff` (LinkedIn\'s only compliant path, terminal by design)');

  let rows;
  try {
    rows = (await pbGet(creds, token, '/api/collections/variants/records?perPage=500')).items ?? [];
  } catch (e) {
    fail(3, `the variants records could not be read (${clip(e.message)})`);
    return;
  }
  // `variants.post` is not required, so an empty relation is a legal row. Four
  // orphans with post === '' would otherwise group together and satisfy "one
  // variant row per publishing network" without a single post being planned.
  const byPost = new Map();
  let orphans = 0;
  for (const row of rows) {
    if (!row.post) { orphans++; continue; }
    const list = byPost.get(row.post) ?? [];
    list.push(row);
    byPost.set(row.post, list);
  }
  let best = null;
  for (const [post, list] of byPost) {
    const covered = PUBLISHING.filter((n) => list.filter((v) => v.network === n).length === 1);
    if (!best || covered.length > best.covered.length) best = { post, list, covered };
  }
  const complete = best && best.covered.length === PUBLISHING.length;
  const orphanNote = orphans ? ` (${orphans} row(s) with no post were ignored)` : '';
  assert(3, !!complete,
    `at least one post has exactly one variant row per publishing network (${PUBLISHING.join(',')})`,
    best
      ? `best post ${best.post}: ${PUBLISHING.map((n) => `${n}=${best.list.filter((v) => v.network === n).length}`).join(' ')}${orphanNote}`
      : `no variant row belongs to a post — nobody has planned a week yet${orphanNote}`);
}

// ---------------------------------------------------------------------------
// G4 — the locale gate, and no hardcoded copy
// ---------------------------------------------------------------------------
function gate4() {
  const locales = join(APP, 'src', 'locales');
  let complete = true;
  for (const rel of ['en.json', 'es.json', 'locales.test.mjs']) {
    complete = assert(4, existsSync(join(locales, rel)), `the app has src/locales/${rel}`) && complete;
  }
  if (complete) {
    const unit = sh('node', ['--test', 'src/locales/locales.test.mjs'], { cwd: APP });
    assert(4, unit.ok, '`node --test src/locales/locales.test.mjs` passes', lastLines(unit.out));
    const en = readJson(join(locales, 'en.json'));
    const keys = Object.keys(en).filter((k) => k.startsWith('social.'));
    assert(4, keys.length > 0, `en.json carries the brick's social.* copy (${keys.length} keys)`,
      'no social.* key — the UI copy is hardcoded somewhere');
  }
  const i18n = sh('node', [CLI, 'i18n', 'check', '--app', APP]);
  assert(4, i18n.ok, '`brotea i18n check` passes on the app', lastLines(i18n.out));

  const files = brickUiFiles();
  if (!assert(4, files.length >= MIN_UI_FILES,
    `the brick still ships its UI files (${files.length} found, >= ${MIN_UI_FILES} expected)`,
    'the scanner found (almost) nothing to scan — a renamed or moved directory would make every check below vacuous')) {
    return;
  }
  const missing = files.filter((rel) => !existsSync(join(APP, rel)));
  if (!assert(4, missing.length === 0, `the brick's ${files.length} UI file(s) are installed`,
    `missing: ${missing.join(', ')}`)) return;
  const hits = files.flatMap((rel) => scanFile(rel, readFileSync(join(APP, rel), 'utf8')));
  assert(4, hits.length === 0, 'no hardcoded copy or colour in the brick\'s UI files',
    hits.slice(0, 6).join(' | ') + (hits.length > 6 ? ` (+${hits.length - 6} more)` : ''));
}

// ---------------------------------------------------------------------------
// G5 — deployed == merged
// ---------------------------------------------------------------------------
async function gate5() {
  const why = (e) => `${e.name}: ${clip(e.cause?.message ?? e.message, 80)}`;
  try {
    const res = await fetch(`${URL_BASE}/`, { signal: AbortSignal.timeout(20000) });
    assert(5, res.status === 200, `${URL_BASE}/ serves 200`, `HTTP ${res.status}`);
  } catch (e) {
    fail(5, `${URL_BASE}/ is unreachable (${why(e)})`);
  }

  let stamp = null;
  try {
    const res = await fetch(`${URL_BASE}/version.json`, { signal: AbortSignal.timeout(20000) });
    stamp = res.ok ? await res.json() : null;
    assert(5, !!stamp, `${URL_BASE}/version.json is served`, `HTTP ${res.status}`);
  } catch (e) {
    fail(5, `${URL_BASE}/version.json is unreachable (${why(e)})`);
  }
  const deployed = String(stamp?.commit ?? stamp?.sha ?? stamp?.git_sha ?? '').trim().toLowerCase();
  if (!assert(5, !!deployed, 'the build stamp carries a commit sha',
    `keys: ${stamp ? Object.keys(stamp).join(', ') : '(no stamp)'}`)) return;

  if (!assert(5, existsSync(join(APP, '.git')), `the app checkout is a git repo (${APP})`)) return;
  const fetched = sh('git', ['-C', APP, 'fetch', 'origin', 'main'], { timeout: 120000 });
  assert(5, fetched.ok, 'origin/main is fetched', lastLines(fetched.out));
  // Always origin/main, never the local worktree HEAD: "deployed == merged".
  const head = sh('git', ['-C', APP, 'rev-parse', 'origin/main'], { timeout: 60000 });
  const merged = head.ok ? head.out.trim().toLowerCase() : '';
  if (!assert(5, !!merged, 'origin/main resolves to a commit', lastLines(head.out))) return;
  const same = merged.startsWith(deployed) || deployed.startsWith(merged);
  assert(5, same, 'the deployed commit is origin/main',
    `deployed ${deployed.slice(0, 12)} vs origin/main ${merged.slice(0, 12)}`);
}

// ---------------------------------------------------------------------------
const GATES = { 1: gate1, 2: gate2, 3: gate3, 4: gate4, 5: gate5 };
for (const n of [1, 2, 3, 4, 5]) {
  if (SELECTED.has(n)) await GATES[n]();
}
console.log(failed === 0 ? 'F0: ALL SELECTED GATES PASS' : `F0: ${failed} ASSERTION(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
