// What the gate installs so that its own type check can run.
//
// `astro check` and `tsc` arrive with the gate, so everything they need has to
// arrive with it too. On 2026-11-12 a fresh app on the server stack failed its
// gate with no brick installed: the template's own `src/lib/csrf.ts` uses
// node:crypto and Buffer, and nothing declared Node's types. The gate's
// `dev_dependencies` were keyed by family only, so there was no way to say
// "the server stack, and not the static one".
//
// These tests hold the rule that fixed it — the family's packages, then the
// stack's own on top — and the way the fix travels: `quality sync` is the only
// verb that reaches the package.json of an app already scaffolded. The proof
// that the app then type-checks and builds is CI's, which installs and runs it
// (.github/workflows/ci.yml, "A composed server app passes its own gate").
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const brotea = (root, ...args) => spawnSync(process.execPath, [join(root, 'cli', 'brotea.mjs'), ...args], { encoding: 'utf8' });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

const made = [];
const scratch = (prefix) => { const dir = mkdtempSync(join(tmpdir(), prefix)); made.push(dir); return dir; };
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

/** A copy of what the composer reads, so a test can change the gate without touching the catalog. */
function catalogCopy(change) {
  const dir = scratch('gate-deps-catalog-');
  for (const part of ['cli', 'scripts/lib', 'templates', 'themes', 'i18n', 'quality', 'feature-templates']) {
    cpSync(join(ROOT, part), join(dir, part), { recursive: true });
  }
  const path = join(dir, 'quality', 'gate.json');
  const gate = readJson(path);
  change(gate);
  writeJson(path, gate);
  return dir;
}

/** A freshly composed app with no bricks, not yet synced. */
function compose(stack) {
  const app = join(scratch('gate-deps-app-'), 'app');
  const r = brotea(ROOT, 'new', `deps-${stack}`, '--stack', stack, '--dir', app);
  assert.equal(r.status, 0, r.stderr);
  return app;
}

function sync(app, root = ROOT) {
  const r = brotea(root, 'quality', 'sync', '--app', app);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

const pkgOf = (app) => readJson(join(app, 'package.json'));
const gate = readJson(join(ROOT, 'quality', 'gate.json'));

test('THE REGRESSION: the gate gives a server app the types its own files need', () => {
  const wanted = gate.dev_dependencies['astro-ssr']?.['@types/node'];
  assert.ok(wanted, 'quality/gate.json declares no @types/node for the server stack');
  const app = compose('astro-ssr');
  // The template does not declare them, and that is the point: its type check
  // arrives with the gate, so the gate is what has to bring them.
  assert.equal(pkgOf(app).devDependencies['@types/node'], undefined);
  sync(app);
  assert.equal(pkgOf(app).devDependencies['@types/node'], wanted);
});

test('a stack adds to what its family gets, it does not replace it', () => {
  const app = compose('astro-ssr');
  sync(app);
  const dev = pkgOf(app).devDependencies;
  for (const dep of Object.keys(gate.dev_dependencies.astro)) assert.ok(dev[dep], `${dep} is the family's and must still arrive`);
});

test('only the server stack gets them: a static bundle is not handed Node globals to lean on', () => {
  // `Buffer` and `process` type-checking in code that ships to a browser is a
  // bug the type check would stop catching.
  for (const stack of ['astro', 'react']) {
    const app = compose(stack);
    sync(app);
    const pkg = pkgOf(app);
    assert.equal(pkg.devDependencies['@types/node'], undefined, stack);
    assert.equal(pkg.dependencies['@types/node'], undefined, stack);
  }
});

test('a template whose own files import from Node gets Node\'s types from its gate', () => {
  // The same failure on any stack, caught before an install: a file the type
  // check reads, an import nothing has types for.
  const filesUnder = (dir) => readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
  const usesNode = /\bfrom\s+['"]node:|\bimport\s*\(\s*['"]node:|\brequire\s*\(\s*['"]node:/;
  for (const stack of readdirSync(join(ROOT, 'templates')).filter((d) => statSync(join(ROOT, 'templates', d)).isDirectory())) {
    const checked = filesUnder(join(ROOT, 'templates', stack, 'src')).filter((f) => /\.(ts|tsx|mts|cts|astro)$/.test(f));
    const offender = checked.find((f) => usesNode.test(readFileSync(f, 'utf8')));
    if (!offender) continue;
    const app = compose(stack);
    sync(app);
    const pkg = pkgOf(app);
    assert.ok(pkg.devDependencies['@types/node'] ?? pkg.dependencies['@types/node'],
      `${offender.slice(ROOT.length + 1)} imports from Node, and a synced '${stack}' app has no @types/node:`
      + ' declare it under that stack in quality/gate.json (dev_dependencies)');
  }
});

test('a range the app already states is never overwritten', () => {
  for (const section of ['devDependencies', 'dependencies']) {
    const app = compose('astro-ssr');
    const pkg = pkgOf(app);
    pkg[section]['@types/node'] = '^20.0.0';
    writeJson(join(app, 'package.json'), pkg);
    const out = sync(app);
    const after = pkgOf(app);
    assert.equal(after[section]['@types/node'], '^20.0.0', section);
    // Stated once: a package in `dependencies` is not repeated in the other block.
    const other = section === 'dependencies' ? 'devDependencies' : 'dependencies';
    assert.equal(after[other]['@types/node'], undefined, section);
    assert.doesNotMatch(out, /@types\/node/, section);
  }
});

test('an app synced before the entry existed gets it on its next sync, and the sync says so', () => {
  // This is how the fix reaches the fleet. `scripts/fleet-sync.mjs` refreshes
  // package-lock.json when the output carries `+devDeps`; without that word a
  // new devDependency lands with a stale lock and `npm ci` turns the app red.
  const before = catalogCopy((g) => { delete g.dev_dependencies['astro-ssr']; g.version = '1.5.0'; });
  const app = compose('astro-ssr');
  sync(app, before);
  assert.equal(pkgOf(app).devDependencies['@types/node'], undefined);
  assert.equal(readJson(join(app, 'brotea.json')).quality.version, '1.5.0');

  const out = sync(app);
  assert.match(out, /\+devDeps @types\/node/);
  assert.ok(pkgOf(app).devDependencies['@types/node']);
  assert.equal(readJson(join(app, 'brotea.json')).quality.version, gate.version);

  // And only once: a sync that adds nothing must not ask for a lock refresh.
  assert.doesNotMatch(sync(app), /\+devDeps/);
});

test('a key that names neither a stack nor a family is refused, not ignored', () => {
  // For as long as only the family was read, an `astro-ssr` entry would have
  // been exactly this: declared, installed nowhere, and nobody told.
  const typo = catalogCopy((g) => {
    g.dev_dependencies['astro-srr'] = g.dev_dependencies['astro-ssr'];
    delete g.dev_dependencies['astro-ssr'];
  });
  const app = compose('astro-ssr');
  const untouched = readFileSync(join(app, 'package.json'), 'utf8');
  const r = brotea(typo, 'quality', 'sync', '--app', app);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /dev_dependencies names 'astro-srr', which is neither a stack nor a family/);
  assert.equal(readFileSync(join(app, 'package.json'), 'utf8'), untouched);
});
