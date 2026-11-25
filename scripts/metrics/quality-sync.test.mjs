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
import nodeFs, { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const gate = readJson(join(ROOT, 'quality', 'gate.json'));
const brotea = (...args) => spawnSync(process.execPath, [join(ROOT, 'cli', 'brotea.mjs'), ...args], { encoding: 'utf8' });

const NODE_TYPES = '@types/node';
const STACKS = readdirSync(join(ROOT, 'templates'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
const familyOf = (stack) => readJson(join(ROOT, 'templates', stack, 'stack.json')).family;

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

test('every key of dev_dependencies and of test_script names a family or a stack of the catalog', () => {
  // A key that names neither is read by nobody, and the sync still reports
  // success: the packages under it are simply never installed, and the stack a
  // script was meant for is handed its family's line instead.
  const known = new Set([...STACKS, ...STACKS.map(familyOf)]);
  for (const table of ['dev_dependencies', 'test_script']) {
    for (const key of Object.keys(gate[table])) {
      assert.ok(known.has(key), `${table}.${key} is neither a stack nor a family (${[...known].join(', ')})`);
    }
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

// ---------------------------------------------------------------------------
// The same question about the line itself: which `test` script (gate 1.7.0).
//
// The gate REPLACES an app's `test` script, so a test the template's own
// script ran and the gate's does not is a test nobody runs again. That is what
// happened on `templates/astro-ssr`: its script runs `src/lib/*.test.mjs` — the
// six tests of the double-submit CSRF check, the only protection a form post
// has on that stack — and `test_script`, read by family alone, gave the server
// stack the static one's line. From its first sync on, a server app carried
// the tests, passed them by hand, and ran them nowhere (found 2026-11-25).
//
// Nothing is installed here either, so these cannot RUN the CSRF tests: they
// load `csrf.ts` through esbuild, which arrives with astro. What they hold is
// which line each stack is given, that no test file is left outside it, and
// that `sync` and `check` agree on it. Whether the tests really run is CI's
// server canary again, which breaks the check and expects the gate to refuse.
// ---------------------------------------------------------------------------
const CSRF_TESTS = 'src/lib/csrf.test.mjs';

/** The step of a `test` script that hands files to the runner, and its patterns. */
const runnerStep = (script) => script.split(' && ').find((step) => step.startsWith('node --test '));
const patternsOf = (script) => runnerStep(script).split(/\s+/).slice(2);

/**
 * The test files `npm test` would run in an app, in the two steps it takes.
 * `sh`, the shell npm hands the script to, expands the patterns, and then the
 * runner globs every argument it was handed AGAIN. So a pattern that matched
 * nothing arrives as itself and matches nothing a second time. And a real path
 * with a `[` in it is read as a character class and skipped in the same
 * silence: a test under `src/pages/[...lang]/`, which every astro app has, is
 * never run through a pattern the shell expands (measured on Node 22.23.5).
 * `fs.globSync` stands in for that second step; it gave the runner's answer
 * in both cases. It is Node 22's, like the runner it stands in for, and it is
 * asked for here and not in the imports so that an older Node fails the tests
 * that are about that runner, and not every test in this file.
 */
function ranByNpmTest(app) {
  assert.equal(typeof nodeFs.globSync, 'function', `node ${process.version} has no fs.globSync, and this models the runner of Node 22`);
  const patterns = patternsOf(readJson(join(app, 'package.json')).scripts.test);
  const handed = spawnSync('sh', ['-c', `printf '%s\\n' ${patterns.join(' ')}`], { cwd: app, encoding: 'utf8' });
  assert.equal(handed.status, 0, handed.stderr);
  return handed.stdout.split('\n').filter(Boolean).flatMap((arg) => nodeFs.globSync(arg, { cwd: app }));
}

/** Every test file an app carries, wherever it is. */
const testFilesIn = (app) => readdirSync(app, { recursive: true })
  .filter((file) => /\.test\.[cm]?[jt]sx?$/.test(file) && !file.split('/').includes('node_modules'));

const check = (app) => brotea('quality', 'check', '--app', app);

test("a server app's gate still runs the CSRF tests its template ran", (t) => {
  const canary = composed(t, 'astro-ssr');
  assert.ok(ranByNpmTest(canary.app).includes(CSRF_TESTS), 'the template ships the tests, and its own script runs them');
  canary.sync();
  assert.ok(ranByNpmTest(canary.app).includes(CSRF_TESTS),
    `after the sync nothing runs ${CSRF_TESTS}: ${canary.pkg().scripts.test}`);
  assert.equal(canary.pkg().scripts.test, gate.test_script['astro-ssr'], "the line is the server stack's own entry");
});

test('no test file of a freshly composed app is left out of its own `npm test`', (t) => {
  // Stated for every stack, because the server one is only where it was found:
  // a test file a template gains tomorrow, in a directory the gate's line does
  // not name, is dropped by an app's first sync in the same silence.
  for (const stack of STACKS) {
    const canary = composed(t, stack);
    canary.sync();
    const run = ranByNpmTest(canary.app);
    const carried = testFilesIn(canary.app);
    assert.ok(carried.includes('src/locales/locales.test.mjs'), `${stack}: the walk finds the app's tests (${carried.join(', ')})`);
    for (const file of carried) assert.ok(run.includes(file), `${stack}: ${file} is in the app and \`npm test\` never runs it`);
  }
});

test("a stack's own line runs everything its family's line runs", () => {
  // A script is one command line, so a stack's entry stands INSTEAD of its
  // family's and every step is written twice. The day a check is added to the
  // family's line and not to the stack's, the server stack's gate is the one
  // that got weaker, and it reads green. So apart from the files it hands the
  // runner, a stack's line has to BE its family's, and it may only hand more.
  const withOwnLine = STACKS.filter((name) => name !== familyOf(name) && gate.test_script[name]);
  assert.ok(withOwnLine.includes('astro-ssr'), 'the server stack has a line of its own, or there is nothing here to hold');
  for (const stack of withOwnLine) {
    const own = gate.test_script[stack];
    const family = gate.test_script[familyOf(stack)];
    assert.equal(own.replace(runnerStep(own), runnerStep(family)), family,
      `${stack}: apart from the files it hands the runner, the line has to be its family's`);
    for (const pattern of patternsOf(family)) {
      assert.ok(patternsOf(own).includes(pattern), `${stack}: its family runs ${pattern} and it does not`);
    }
  }
});

test('`quality sync` and `quality check` agree on the line, on every stack', (t) => {
  // Two places resolve it: `sync` writes it and `check` compares against it.
  // If one reads the stack's entry and the other the family's, every server
  // app reads as drifted the moment it is synced.
  for (const stack of STACKS) {
    const canary = composed(t, stack);
    canary.sync();
    assert.equal(canary.pkg().scripts.test, gate.test_script[stack] ?? gate.test_script[familyOf(stack)],
      `${stack}: its own entry by name, or else its family's`);
    const checked = check(canary.app);
    assert.equal(checked.status, 0, `${stack}: ${checked.stdout}${checked.stderr}`);
  }
});

test('a server app synced by the previous gate reads as drifted, and the next sync gives it its tests back', (t) => {
  // What a server app synced by any gate before this one carries: the family's
  // line, the one that never names `src/lib`. 1.6.0 is the last such gate.
  const canary = composed(t, 'astro-ssr');
  canary.sync();
  canary.edit('package.json', (pkg) => { pkg.scripts.test = gate.test_script.astro; });
  assert.ok(!ranByNpmTest(canary.app).includes(CSRF_TESTS), 'the app as the fleet has it: the tests are there and not run');

  // The line alone first, with the gate number still current, so that the
  // refusal can only be about the line: an older number is refused anyway.
  const lineOnly = check(canary.app);
  assert.notEqual(lineOnly.status, 0, 'the check accepts the line that drops the tests');
  assert.match(lineOnly.stdout, /the `test` script is not the gate one/);
  assert.match(lineOnly.stderr, /\b1 gate problem/, 'and the line is the only thing it refuses');

  canary.edit('brotea.json', (lock) => { lock.quality = { version: '1.6.0' }; });
  assert.match(check(canary.app).stderr, /\b2 gate problem/, 'the number and the line');

  const said = canary.sync();
  assert.equal(canary.pkg().scripts.test, gate.test_script['astro-ssr']);
  assert.ok(ranByNpmTest(canary.app).includes(CSRF_TESTS));
  assert.equal(canary.lock().quality.version, gate.version);
  // A line in `scripts` installs nothing, and fleet-sync refreshes
  // package-lock.json when the sync says `+devDeps` and only then: this change
  // must not ask for a lockfile it has no reason to touch.
  assert.ok(!said.includes('+devDeps'), said);
  const after = check(canary.app);
  assert.equal(after.status, 0, `${after.stdout}${after.stderr}`);
});

test('a server app with no test in src/lib is not turned red by the pattern that matches nothing', (t) => {
  // The file is a seed: an app may have deleted it, or replaced the module it
  // tests. The gate must not fail over a file the app is not required to have.
  // This starts the real runner the way `npm test` does. It skips a pattern
  // that matches nothing on Node 22 and 24, and answers `Could not find` and
  // exits 1 on Node 20 (measured on 20.20.2, 22.0.0, 22.23.5 and 24.22.3). The
  // generated CI, which is where an app's `npm test` runs, pins 22, and the
  // test after this one holds the platform's CI to the same number.
  const canary = composed(t, 'astro-ssr');
  canary.sync();
  const step = runnerStep(canary.pkg().scripts.test);
  assert.ok(patternsOf(canary.pkg().scripts.test).includes('src/lib/*.test.mjs'), `the line under test names src/lib: ${step}`);
  rmSync(join(canary.app, CSRF_TESTS));
  assert.deepEqual(testFilesIn(canary.app).filter((file) => file.startsWith('src/lib/')), [], 'nothing left for the pattern to match');

  // NODE_TEST_CONTEXT is how a runner tells its own files they are being run:
  // inherited, the runner started here would run nothing and exit 0. And
  // NODE_OPTIONS is whatever this machine adds to every node; an app's CI
  // starts the runner with neither.
  const { NODE_TEST_CONTEXT, NODE_OPTIONS, ...env } = process.env;
  const ran = spawnSync('sh', ['-c', step], {
    cwd: canary.app,
    encoding: 'utf8',
    env: { ...env, PATH: `${dirname(process.execPath)}${delimiter}${env.PATH}` },
  });
  assert.equal(ran.status, 0, `node ${process.version}: ${ran.stdout}${ran.stderr}`);
  const passed = Number(/\bpass (\d+)/.exec(ran.stdout)?.[1] ?? 0);
  assert.ok(passed > 0, `the rest of the app's tests still ran:\n${ran.stdout}${ran.stderr}`);
});

test('the platform CI runs on the Node the generated CI pins', () => {
  // What the test above proves, it proves about the Node it ran on, and what a
  // runner does with a pattern that matches nothing changed between 20 and 22.
  // The canaries need the same thing for the reason they give themselves: they
  // run the command the fleet's CI runs, and on another Node that is a
  // lookalike. Two files state the number, and nothing else tied them.
  const pinned = (file) => {
    const found = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/^\s*node-version:\s*(\S+)\s*$/gm)].map((m) => m[1]);
    assert.equal(new Set(found).size, 1, `${file} pins one Node (found ${found.join(', ') || 'none'})`);
    return found[0];
  };
  assert.equal(pinned('.github/workflows/ci.yml'), pinned('quality/gate-ci.yml'));
});
