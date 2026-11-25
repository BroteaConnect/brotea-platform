// The gate puts a type check in an app's `npm test`, so it also has to install
// what that check needs — and what it needs depends on the stack, not only on
// the family. `templates/astro-ssr` ships `src/lib/csrf.ts`, which imports
// `node:crypto` and uses `Buffer`. The gate read its dev dependencies by family
// alone, nothing declared `@types/node`, and a freshly composed server app
// failed `astro check` on a clean install: three errors in a file it had never
// edited, with no brick installed (found 2026-11-12, gate 1.6.0).
//
// These hold the composer's half of the fix — which packages `brotea quality
// sync` writes for which stack — without installing anything. Whether the
// result really type-checks and builds is CI's "A composed server app passes
// its own gate", which is the slow half and the true one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const gate = readJson(join(ROOT, 'quality', 'gate.json'));
const brotea = (...args) => spawnSync(process.execPath, [join(ROOT, 'cli', 'brotea.mjs'), ...args], { encoding: 'utf8' });

const NODE_TYPES = '@types/node';

/** A freshly composed app of a stack, with nothing installed in it. */
function composed(t, stack) {
  const dir = mkdtempSync(join(tmpdir(), 'quality-sync-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = join(dir, 'app');
  const made = brotea('new', 'gate-canary', '--stack', stack, '--dir', app);
  assert.equal(made.status, 0, made.stderr);
  return {
    app,
    pkg: () => readJson(join(app, 'package.json')),
    lock: () => readJson(join(app, 'brotea.json')),
    edit(file, change) {
      const path = join(app, file);
      const json = readJson(path);
      change(json);
      writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
    },
    sync() {
      const r = brotea('quality', 'sync', '--app', app);
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    },
  };
}

test('every key of dev_dependencies names a family or a stack of the catalog', () => {
  // A key that names neither is read by nobody, and the sync still reports
  // success: the packages under it are simply never installed.
  const stacks = readdirSync(join(ROOT, 'templates'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const families = stacks.map((stack) => readJson(join(ROOT, 'templates', stack, 'stack.json')).family);
  const known = new Set([...stacks, ...families]);
  for (const key of Object.keys(gate.dev_dependencies)) {
    assert.ok(known.has(key), `dev_dependencies.${key} is neither a stack nor a family (${[...known].join(', ')})`);
  }
});

test('a server app is given what its family needs and, on top, what its own stack needs', (t) => {
  const canary = composed(t, 'astro-ssr');
  assert.equal(canary.pkg().devDependencies?.[NODE_TYPES], undefined, 'the template is a seed and does not declare it');
  const said = canary.sync();
  const dev = canary.pkg().devDependencies;
  for (const [dep, range] of Object.entries(gate.dev_dependencies.astro)) assert.equal(dev[dep], range, dep);
  assert.ok(gate.dev_dependencies['astro-ssr']?.[NODE_TYPES], 'the gate declares the types the server template imports');
  assert.equal(dev[NODE_TYPES], gate.dev_dependencies['astro-ssr'][NODE_TYPES]);
  assert.match(said, /\+devDeps .*@types\/node/);
  assert.equal(canary.lock().quality.version, gate.version);
});

test('a static app of the same family is not handed what only the server stack imports', (t) => {
  const canary = composed(t, 'astro');
  canary.sync();
  const dev = canary.pkg().devDependencies;
  for (const dep of Object.keys(gate.dev_dependencies.astro)) assert.ok(dev[dep], dep);
  assert.equal(dev[NODE_TYPES], undefined);
});

test('an app that already carries the package keeps its own range, in either section', (t) => {
  for (const section of ['devDependencies', 'dependencies']) {
    const canary = composed(t, 'astro-ssr');
    canary.edit('package.json', (pkg) => { pkg[section] = { ...pkg[section], [NODE_TYPES]: '^20.11.0' }; });
    const said = canary.sync();
    const pkg = canary.pkg();
    assert.equal(pkg[section][NODE_TYPES], '^20.11.0', section);
    const other = section === 'dependencies' ? 'devDependencies' : 'dependencies';
    assert.equal(pkg[other]?.[NODE_TYPES], undefined, `${section}: not declared a second time`);
    assert.doesNotMatch(said, /@types\/node/, section);
  }
});

test('an app synced before the gate knew is given the package by the next sync, and the line fleet-sync reads says so', (t) => {
  // What an app of the fleet looks like today: on the server stack, the
  // previous gate materialized, the type checker installed and no Node types.
  const canary = composed(t, 'astro-ssr');
  canary.sync();
  canary.edit('package.json', (pkg) => { delete pkg.devDependencies[NODE_TYPES]; });
  canary.edit('brotea.json', (lock) => { lock.quality = { version: '1.5.0' }; });

  const said = canary.sync();
  assert.equal(canary.pkg().devDependencies[NODE_TYPES], gate.dev_dependencies['astro-ssr'][NODE_TYPES]);
  assert.equal(canary.lock().quality.version, gate.version);
  // scripts/fleet-sync.mjs refreshes package-lock.json when — and only when —
  // the sync's output carries this marker. `npm ci` refuses a lockfile that
  // disagrees with package.json, so losing the marker turns the app's CI red.
  assert.ok(said.includes('+devDeps'), said);
  assert.match(said, /\+devDeps @types\/node\b/, 'and only the one that was missing');

  // And it settles: a sync with nothing to add must not ask for a lockfile.
  assert.ok(!canary.sync().includes('+devDeps'));
});

test("the server stack's Node types describe the Node its image runs", () => {
  // Types ahead of the runtime let a call compile that the container does not
  // have. Moving one of the two numbers without the other is the whole risk.
  const dockerfile = readFileSync(join(ROOT, 'templates', 'astro-ssr', 'Dockerfile'), 'utf8');
  const runs = [...new Set([...dockerfile.matchAll(/^FROM node:(\d+)/gm)].map((m) => m[1]))];
  assert.equal(runs.length, 1, `every stage of the image runs one Node (found ${runs.join(', ') || 'none'})`);
  const range = gate.dev_dependencies['astro-ssr'][NODE_TYPES];
  assert.match(range, new RegExp(`^\\^${runs[0]}\\.\\d+\\.\\d+$`), `@types/node ${range} against node:${runs[0]}`);
});
