// The canaries the platform CI builds are composed from a list written by hand,
// and a brick missing from the list is a brick nothing type-checks or builds.
// `roadmap` 1.1.0 failed `astro check` on every freshly composed app, five
// errors in the script of its page, and no step said so: the astro leg built
// `social-calendar,admin-users,landing,chat`, and `roadmap`, `newsletter`,
// `analytics` and `error-tracking` were in no list that is built (found
// 2026-11-25). `landing` had gone the same way on 2026-09-03.
//
// These hold the rule that replaces remembering, in its two halves: a canary
// carries every brick its stack installs, and every brick installs on a stack
// some leg of the workflow builds. Whether the bricks a canary does carry
// type-check and build is the slow half, and CI's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtLegs, homeless, installs, unbuilt } from '../lib/unbuilt-bricks.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const node = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

// ─── The rule, on the catalog of the day of the incident ────────────────────

const STACKS = {
  astro: { family: 'astro', render: 'static' },
  'astro-ssr': { family: 'astro', render: 'server' },
  react: { family: 'react', render: 'static' },
};
const CATALOG = [
  { name: 'admin-users', stacks: ['astro'] },
  { name: 'analytics', stacks: ['react', 'astro'] },
  { name: 'auth', stacks: ['react', 'astro'] },
  { name: 'chat', stacks: ['astro'] },
  { name: 'db', stacks: ['react', 'astro'] },
  { name: 'error-tracking', stacks: ['react', 'astro'] },
  { name: 'landing', stacks: ['astro'] },
  { name: 'list', stacks: ['react', 'astro'] },
  { name: 'newsletter', stacks: ['react', 'astro'] },
  { name: 'roadmap', stacks: ['react', 'astro'] },
  { name: 'social-calendar', stacks: ['astro'] },
  { name: 'ui', stacks: ['react'] },
];
// Written out, not computed: these are what the functions are held to.
const ASTRO = ['admin-users', 'analytics', 'auth', 'chat', 'db', 'error-tracking', 'landing', 'list', 'newsletter', 'roadmap', 'social-calendar'];
const REACT = ['analytics', 'auth', 'db', 'error-tracking', 'list', 'newsletter', 'roadmap', 'ui'];
const FOUR = ['analytics', 'error-tracking', 'newsletter', 'roadmap'];
const ask = (stack, carried, bricks = CATALOG) => unbuilt({ bricks, stacks: STACKS, stack, carried });
const orphans = (built, bricks = CATALOG) => homeless({ bricks, stacks: STACKS, built });

test('THE REGRESSION: the four bricks the astro leg never built are named', () => {
  // What `--features social-calendar,admin-users,landing,chat` puts in a
  // lockfile: the four that were asked for, and the three they require.
  assert.deepEqual(ask('astro', ['db', 'auth', 'social-calendar', 'list', 'admin-users', 'landing', 'chat']), FOUR);
});

test('…and the react leg had the same four missing', () => {
  // `--features auth,list,ui`, with `db` through `auth`.
  assert.deepEqual(ask('react', ['db', 'auth', 'list', 'ui']), FOUR);
});

test('a canary that carries every brick its stack installs owes nothing', () => {
  assert.deepEqual(ask('astro', ASTRO), []);
  assert.deepEqual(ask('react', REACT), []);
  // And what the other family installs is not asked of it: `ui` is react's.
  assert.deepEqual(ask('astro', []), ASTRO);
  assert.deepEqual(ask('react', []), REACT);
});

test('a brick is carried whether it was named or came through `requires`', () => {
  // The lockfile is what is read, not the list in the workflow: `db` is in no
  // `--features` of the astro leg and is built all the same.
  const bricks = [{ name: 'db', stacks: ['astro'] }, { name: 'auth', stacks: ['astro'] }];
  assert.deepEqual(ask('astro', ['db', 'auth'], bricks), []);
  assert.deepEqual(ask('astro', ['auth'], bricks), ['db']);
});

test('every brick of that day installs on a stack that was built, and a leg taken away leaves its bricks named', () => {
  assert.deepEqual(orphans(['astro', 'react']), []);
  assert.deepEqual(orphans(['astro']), ['ui']);
  assert.deepEqual(orphans(['react']), ['admin-users', 'chat', 'landing', 'social-calendar']);
  assert.deepEqual(orphans([]), CATALOG.map((b) => b.name));
});

test('a brick that needs a server is not a static canary\'s to carry, and is nobody\'s until a server stack is built', () => {
  // The case with no brick behind it yet. A static canary cannot install it,
  // so asking the static leg for it would be a failure with no way out; what
  // must not happen is that it is left out in silence.
  const bricks = [...CATALOG, { name: 'sessions', stacks: ['astro'], render: 'server' }];
  assert.deepEqual(ask('astro', ASTRO, bricks), [], 'not asked of the static canary');
  assert.deepEqual(orphans(['astro', 'react'], bricks), ['sessions'], 'named as built by nobody');
  // The way out: a leg on a stack that can install it. That canary answers
  // for it, and for everything else its stack installs.
  assert.deepEqual(orphans(['astro', 'react', 'astro-ssr'], bricks), []);
  assert.deepEqual(ask('astro-ssr', ASTRO, bricks), ['sessions']);
  assert.deepEqual(ask('astro-ssr', [...ASTRO, 'sessions'], bricks), []);
});

test('a brick that names one stack is asked of that stack alone', () => {
  const bricks = [...CATALOG, { name: 'drafts', stacks: ['astro-ssr'] }];
  assert.deepEqual(ask('astro', ASTRO, bricks), []);
  assert.deepEqual(ask('react', REACT, bricks), []);
  assert.deepEqual(ask('astro-ssr', ASTRO, bricks), ['drafts']);
  assert.deepEqual(orphans(['astro', 'react'], bricks), ['drafts']);
  assert.deepEqual(orphans(['astro-ssr', 'react'], bricks), []);
});

test('a brick whose stacks name nothing in the catalog is built by nobody, and is named', () => {
  // A typo passes `brotea list features`, installs nowhere, and would
  // otherwise be asked of no canary at all.
  const bricks = [...CATALOG, { name: 'typo', stacks: ['atsro'] }, { name: 'none' }];
  for (const stack of Object.keys(STACKS)) assert.ok(!ask(stack, [], bricks).includes('typo'), stack);
  assert.deepEqual(orphans(Object.keys(STACKS), bricks), ['none', 'typo']);
});

test('installs() refuses what the composer refuses: another family, and a server brick on a static stack', () => {
  const family = { name: 'x', stacks: ['astro'] };
  const byName = { name: 'x', stacks: ['astro-ssr'] };
  const server = { name: 'x', stacks: ['astro'], render: 'server' };
  for (const [brick, stack, want] of [
    [family, 'astro', true], [family, 'astro-ssr', true], [family, 'react', false],
    [byName, 'astro-ssr', true], [byName, 'astro', false], [byName, 'react', false],
    [server, 'astro-ssr', true], [server, 'astro', false],
    [{ name: 'x', stacks: ['react', 'astro'] }, 'react', true],
    [{ name: 'x', stacks: ['react'], render: 'server' }, 'react', false],
  ]) assert.equal(installs(brick, stack, STACKS), want, `${JSON.stringify(brick)} on ${stack}`);
});

test('a stack the catalog does not have installs nothing, whatever it is called', () => {
  // `stacks.toString` is a function on every object: a lockfile that names it
  // must not read as a stack that asks for no brick.
  for (const stack of ['toString', 'constructor', '__proto__', 'landing-astro', '']) {
    assert.equal(installs({ name: 'x', stacks: ['astro', stack] }, stack, STACKS), false, stack);
    assert.deepEqual(ask(stack, []), [], stack);
  }
  assert.deepEqual(unbuilt({}), []);
  assert.deepEqual(homeless({}), []);
  assert.deepEqual(unbuilt({ bricks: CATALOG, stacks: STACKS, stack: 'astro' }), ASTRO);
});

// ─── Which steps of a workflow build a canary ───────────────────────────────

test('a leg is a step that composes an app, asks about that same app and runs its gate', () => {
  const workflow = `
jobs:
  platform:
    steps:
      - uses: actions/checkout@v4
      # A comment that quotes it is not a leg:
      #   node cli/brotea.mjs new quoted --stack react --dir /tmp/quoted
      #   node scripts/unbuilt-bricks.mjs --app /tmp/quoted && npm test
      - name: The real one, written over several lines
        run: |
          node cli/brotea.mjs new check-canary --stack astro \\
            --features landing,chat \\
            --dir /tmp/check-canary
          node scripts/unbuilt-bricks.mjs --app /tmp/check-canary
          cd /tmp/check-canary
          npm test
      - name: Composes and builds, and never asks
        run: |
          node cli/brotea.mjs new silent --stack react --dir /tmp/silent
          cd /tmp/silent && npm test
      - name: Asks about an app it did not compose
        run: |
          node cli/brotea.mjs new mine --stack react --dir /tmp/mine
          node scripts/unbuilt-bricks.mjs --app /tmp/somebody-elses
          npm test --prefix /tmp/mine
      - name: Composes and asks, and builds nothing
        run: |
          node cli/brotea.mjs new unbuilt --stack astro-ssr --dir /tmp/unbuilt
          node scripts/unbuilt-bricks.mjs --app /tmp/unbuilt
      - name: The call is commented out
        run: |
          node cli/brotea.mjs new muted --stack react --dir /tmp/muted
          # node scripts/unbuilt-bricks.mjs --app /tmp/muted
          npm test --prefix /tmp/muted
      - name: Through a variable
        run: |
          app=/tmp/ssr-check-canary
          node cli/brotea.mjs new ssr-check-canary --stack astro-ssr --dir "$app"
          node scripts/unbuilt-bricks.mjs --app "$app"
          npm test --prefix "$app"
`;
  assert.deepEqual(builtLegs(workflow), [
    { step: 'The real one, written over several lines', stack: 'astro', app: '/tmp/check-canary' },
    { step: 'Through a variable', stack: 'astro-ssr', app: '"$app"' },
  ]);
  assert.deepEqual(builtLegs(''), []);
  assert.deepEqual(builtLegs(undefined), []);
});

// ─── The real catalog and the real workflow ─────────────────────────────────

/** What the composer would list, read here by hand so that it is a second reading and not the script's own. */
function catalog(root) {
  const features = join(root, 'feature-templates');
  const templates = join(root, 'templates');
  const bricks = readdirSync(features)
    .filter((d) => !d.startsWith('_') && !d.startsWith('.') && existsSync(join(features, d, 'feature.json')))
    .map((d) => {
      const m = readJson(join(features, d, 'feature.json'));
      return { name: d, stacks: m.stacks ?? [], render: m.render, requires: (m.requires ?? []).map((r) => String(r).split('@')[0]) };
    });
  const stacks = Object.fromEntries(readdirSync(templates)
    .filter((d) => existsSync(join(templates, d, 'stack.json')))
    .map((d) => [d, readJson(join(templates, d, 'stack.json'))]));
  return { bricks, stacks };
}
const real = catalog(ROOT);
const legs = builtLegs(readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'));
const built = [...new Set(legs.map((leg) => leg.stack))];

test('the workflow has legs that build a canary, each on a stack of the catalog', () => {
  assert.ok(legs.length > 0, 'no step of ci.yml composes an app, asks scripts/unbuilt-bricks.mjs about it and runs `npm test`:'
    + ' either the legs are gone or builtLegs() no longer reads how they are written');
  for (const leg of legs) assert.ok(Object.hasOwn(real.stacks, leg.stack), `"${leg.step}" builds on '${leg.stack}', which is not a stack of the catalog`);
});

test('every brick of the catalog installs on a stack the workflow builds a canary on', () => {
  const nobody = homeless({ bricks: real.bricks, stacks: real.stacks, built });
  assert.deepEqual(nobody, [], `no step builds ${nobody.join(', ')}: ${nobody.length === 1 ? 'it installs' : 'they install'} on none of the`
    + ` stacks ci.yml builds a canary on (${built.join(', ')}). A brick like that needs a leg of its own: a step that composes an`
    + ' app on a stack that can install it, calls scripts/unbuilt-bricks.mjs on that app and runs `npm test`.');
});

// ─── The script, on canaries composed from the real catalog ─────────────────
// Composing copies files and installs nothing, so this is the fast half of what
// the legs do, with the same two commands.

const scratch = [];
after(() => { for (const dir of scratch) rmSync(dir, { recursive: true, force: true }); });
const tmp = () => { const dir = mkdtempSync(join(tmpdir(), 'unbuilt-bricks-')); scratch.push(dir); return dir; };

function compose(stack, features, root = ROOT) {
  const app = join(tmp(), 'canary');
  const r = node(join(root, 'cli', 'brotea.mjs'), 'new', 'canary', '--stack', stack, '--features', features.join(','), '--dir', app);
  assert.equal(r.status, 0, `composing ${features.join(',')} on ${stack}: ${r.stderr}`);
  return app;
}
const check = (app, root = ROOT) => node(join(root, 'scripts', 'unbuilt-bricks.mjs'), '--app', app);
const installable = (stack, { bricks, stacks } = real) => bricks.filter((b) => installs(b, stack, stacks)).map((b) => b.name).sort();
/** The names a refusal lists, between "no step builds" and the colon. */
const named = (stderr) => (/^::error::no step builds ([^:]+): /.exec(stderr)?.[1] ?? '').split(', ').filter(Boolean);

test('the script passes a canary that carries everything its stack installs, and says what it counted', () => {
  for (const stack of built) {
    const wanted = installable(stack);
    // If the composer refuses a brick this list holds, the two rules have
    // parted, and that is this test's to say.
    const r = check(compose(stack, wanted));
    assert.equal(r.status, 0, `${stack}: ${r.stderr}`);
    assert.ok(r.stdout.includes(`carries the ${wanted.length} brick(s) its stack installs: ${wanted.join(', ')}`), `${stack}: ${r.stdout}`);
  }
});

test('the script refuses a canary one brick short, by name, with the line GitHub annotates', () => {
  for (const stack of built) {
    const wanted = installable(stack);
    // One that nothing else brings back in through `requires`.
    const required = new Set(real.bricks.flatMap((b) => b.requires));
    const left = wanted.find((name) => !required.has(name));
    assert.ok(left, `every brick ${stack} installs is required by another: pick the canary apart some other way`);
    const r = check(compose(stack, wanted.filter((name) => name !== left)));
    assert.equal(r.status, 1, stack);
    assert.deepEqual(named(r.stderr), [left], `${stack}: ${r.stderr}`);
  }
});

test('the script refuses the canary CI built until 2026-11-25, and the four are among the names', () => {
  // Among, not exactly: the day a brick joins the catalog this canary lacks
  // one more, and that is none of this test's business.
  const r = check(compose('astro', ['social-calendar', 'admin-users', 'landing', 'chat']));
  assert.equal(r.status, 1);
  const names = named(r.stderr);
  for (const brick of FOUR) assert.ok(names.includes(brick), `${brick} is not named in: ${r.stderr}`);
  for (const brick of ['landing', 'chat', 'db', 'auth']) assert.ok(!names.includes(brick), `${brick} is carried and was named`);
});

test('a canary that could not be asked is exit 2: never a pass, and not "a brick is missing" either', () => {
  const dir = tmp();
  const lockfile = (name, text) => { mkdirSync(join(dir, name)); writeFileSync(join(dir, name, 'brotea.json'), text); return join(dir, name); };
  const whole = readFileSync(join(compose('astro', ['roadmap']), 'brotea.json'), 'utf8');
  for (const [what, app, says] of [
    ['a directory that is not there', join(dir, 'gone'), /no brotea\.json/],
    ['a lockfile cut short', lockfile('torn', '{ "stack": "astro", "features": {'), /cannot read .*brotea\.json/],
    ['a lockfile that is null', lockfile('null', 'null'), /names no stack/],
    ['a lockfile with no stack', lockfile('stackless', '{ "features": {} }'), /names no stack/],
    ['a stack that left the catalog', lockfile('retired', whole.replace('"stack": "astro"', '"stack": "landing-astro"')), /not a stack of this catalog/],
    ['a stack named like a property of every object', lockfile('proto', whole.replace('"stack": "astro"', '"stack": "toString"')), /not a stack of this catalog/],
  ]) {
    const r = check(app);
    assert.equal(r.status, 2, `${what}: exit ${r.status}, ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, says, what);
    assert.match(r.stderr, /^✖ /, `${what}: said in words, not as a stack trace`);
  }
  assert.equal(node(join(ROOT, 'scripts', 'unbuilt-bricks.mjs')).status, 2, 'and neither is no --app at all');
});

test('a lockfile written before features were objects is read the same way, and an entry the catalog does not know is not counted', () => {
  // Schema 1 recorded a bare version per brick; the names are what is read.
  const wanted = installable('react');
  const app = compose('react', wanted);
  const lock = readJson(join(app, 'brotea.json'));
  for (const name of Object.keys(lock.features)) lock.features[name] = lock.features[name].version;
  lock.features.squatter = '1.0.0';
  writeFileSync(join(app, 'brotea.json'), JSON.stringify(lock));
  const r = check(app);
  assert.equal(r.status, 0, r.stderr);
  // The line says how many bricks the stack installs, which is what was asked.
  assert.ok(r.stdout.includes(`carries the ${wanted.length} brick(s) its stack installs: ${wanted.join(', ')}`), r.stdout);
  assert.ok(!r.stdout.includes('squatter'), r.stdout);
});

test('with a brick that needs a server in the catalog: the static canary is not asked for it, and a server canary is', () => {
  // A family with a static stack and a server one: `astro` and `astro-ssr`.
  const server = Object.keys(real.stacks).find((s) => real.stacks[s].render === 'server');
  const still = Object.keys(real.stacks).find((s) => real.stacks[s].render !== 'server' && real.stacks[s].family === real.stacks[server]?.family);
  assert.ok(server && still, 'this needs a family with a static stack and a server one');

  // A copy of what the two commands read, so the catalog itself is not touched,
  // and in it the smallest brick there is: a manifest, no file, nothing to wire.
  const root = tmp();
  for (const part of ['cli', 'scripts/lib', 'templates', 'themes', 'i18n', 'quality', 'feature-templates']) {
    cpSync(join(ROOT, part), join(root, part), { recursive: true });
  }
  cpSync(join(ROOT, 'scripts', 'unbuilt-bricks.mjs'), join(root, 'scripts', 'unbuilt-bricks.mjs'));
  const brick = 'server-only-fixture';
  mkdirSync(join(root, 'feature-templates', brick));
  writeFileSync(join(root, 'feature-templates', brick, 'feature.json'), JSON.stringify({
    name: brick, version: '1.0.0', description: 'Ships a request handler.', requires: [], stacks: [real.stacks[server].family], render: 'server',
  }, null, 2));
  const copy = catalog(root);

  const onStatic = installable(still, copy);
  assert.ok(!onStatic.includes(brick));
  const quiet = check(compose(still, onStatic, root), root);
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.ok(!quiet.stdout.includes(brick), quiet.stdout);

  const onServer = installable(server, copy);
  assert.ok(onServer.includes(brick));
  const asked = check(compose(server, onServer.filter((name) => name !== brick), root), root);
  assert.equal(asked.status, 1);
  assert.deepEqual(named(asked.stderr), [brick], asked.stderr);
  assert.equal(check(compose(server, onServer, root), root).status, 0);

  // And the half this script does not answer: while only static stacks are
  // built nobody builds it, and a leg on the server stack is what changes that.
  const statics = Object.keys(copy.stacks).filter((s) => copy.stacks[s].render !== 'server');
  assert.ok(homeless({ ...copy, built: statics }).includes(brick));
  assert.ok(!homeless({ ...copy, built: [...statics, server] }).includes(brick));
});
