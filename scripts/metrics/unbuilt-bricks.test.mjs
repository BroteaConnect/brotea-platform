// The canaries the platform CI builds are composed from a list written by hand,
// and a brick missing from the list is a brick nothing type-checks or builds.
// `roadmap` 1.1.0 failed `astro check` on every freshly composed app, five
// errors in the script of its page, and no step said so: the astro leg built
// `social-calendar,admin-users,landing,chat`, and `roadmap`, `newsletter`,
// `analytics` and `error-tracking` were in no list that is built (found
// 2026-11-25). `landing` had gone the same way on 2026-09-03.
//
// These hold the rule that replaces remembering: a canary carries every brick
// of its family, and one it does not carry is named. Whether the bricks it does
// carry type-check and build is the slow half, and CI's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unbuilt } from '../lib/unbuilt-bricks.mjs';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const node = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const FAMILIES = { astro: 'astro', 'astro-ssr': 'astro', react: 'react' };
// The catalog as it stood on the day of the incident, by the stacks each brick declares.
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
const ask = (stack, carried, bricks = CATALOG) => unbuilt({ bricks, families: FAMILIES, stack, carried });

test('THE REGRESSION: the four bricks the astro leg never built are named', () => {
  // What `--features social-calendar,admin-users,landing,chat` puts in a
  // lockfile: the four that were asked for, and the three they require.
  const carried = ['db', 'auth', 'social-calendar', 'list', 'admin-users', 'landing', 'chat'];
  assert.deepEqual(ask('astro', carried), ['analytics', 'error-tracking', 'newsletter', 'roadmap']);
});

test('…and the react leg had the same four missing', () => {
  // `--features auth,list,ui`, with `db` through `auth`.
  assert.deepEqual(ask('react', ['db', 'auth', 'list', 'ui']), ['analytics', 'error-tracking', 'newsletter', 'roadmap']);
});

test('a canary that carries every brick of its family owes nothing', () => {
  const astro = CATALOG.filter((b) => b.stacks.includes('astro')).map((b) => b.name);
  const react = CATALOG.filter((b) => b.stacks.includes('react')).map((b) => b.name);
  assert.deepEqual(ask('astro', astro), []);
  assert.deepEqual(ask('react', react), []);
  // The other family's bricks are not this canary's to carry.
  assert.ok(!astro.includes('ui'));
  assert.ok(!react.includes('landing'));
});

test('a brick is carried whether it was named or came through `requires`', () => {
  // The lockfile is what is read, not the list in the workflow: `db` is in no
  // `--features` of the astro leg and is built all the same.
  const bricks = [{ name: 'db', stacks: ['astro'] }, { name: 'auth', stacks: ['astro'] }];
  assert.deepEqual(ask('astro', ['db', 'auth'], bricks), []);
  assert.deepEqual(ask('astro', ['auth'], bricks), ['db']);
});

test('a brick only one stack of the family can install is still the family\'s to answer for', () => {
  // A static canary cannot carry it, and that is the point: it is a brick of
  // this family that no step builds until a leg on that stack exists. Leaving
  // it out in silence is exactly the failure this file is about.
  const bricks = [...CATALOG, { name: 'sessions', stacks: ['astro-ssr'] }];
  const everyAstro = CATALOG.filter((b) => b.stacks.includes('astro')).map((b) => b.name);
  assert.deepEqual(ask('astro', everyAstro, bricks), ['sessions']);
  assert.deepEqual(ask('astro-ssr', [...everyAstro, 'sessions'], bricks), []);
  // It is none of react's business.
  assert.deepEqual(ask('react', CATALOG.filter((b) => b.stacks.includes('react')).map((b) => b.name), bricks), []);
});

test('a server canary answers for the whole family too, not only for what names it', () => {
  assert.deepEqual(ask('astro-ssr', ['db', 'auth', 'social-calendar']),
    ['admin-users', 'analytics', 'chat', 'error-tracking', 'landing', 'list', 'newsletter', 'roadmap']);
});

test('an empty catalog, an empty canary and a stack nobody declared do not throw', () => {
  assert.deepEqual(unbuilt({ bricks: [], families: FAMILIES, stack: 'astro', carried: [] }), []);
  assert.deepEqual(unbuilt({ bricks: CATALOG, families: FAMILIES, stack: 'astro' }).length, 11);
  assert.deepEqual(unbuilt({ bricks: [{ name: 'x', stacks: ['svelte'] }], families: {}, stack: 'svelte', carried: [] }), ['x']);
  assert.deepEqual(unbuilt({ bricks: [{ name: 'x' }], families: FAMILIES, stack: 'astro', carried: [] }), []);
});

// ─── The script, on canaries composed from the real catalog ─────────────────
// Composing copies files and installs nothing, so this is the fast half of what
// the CI steps do, with the same two commands.

const scratch = [];
after(() => { for (const dir of scratch) rmSync(dir, { recursive: true, force: true }); });

/** Every brick of the real catalog that declares the family or one of its stacks. */
function catalogOf(family) {
  const stacks = readdirSync(join(ROOT, 'templates'))
    .filter((d) => existsSync(join(ROOT, 'templates', d, 'stack.json')))
    .filter((d) => readJson(join(ROOT, 'templates', d, 'stack.json')).family === family);
  return readdirSync(join(ROOT, 'feature-templates'))
    .filter((d) => !d.startsWith('_') && !d.startsWith('.') && statSync(join(ROOT, 'feature-templates', d)).isDirectory())
    .filter((d) => existsSync(join(ROOT, 'feature-templates', d, 'feature.json')))
    .filter((d) => readJson(join(ROOT, 'feature-templates', d, 'feature.json')).stacks.some((s) => s === family || stacks.includes(s)));
}

function compose(stack, features) {
  const dir = mkdtempSync(join(tmpdir(), 'unbuilt-bricks-'));
  scratch.push(dir);
  const app = join(dir, 'canary');
  const r = node(join(ROOT, 'cli', 'brotea.mjs'), 'new', 'canary', '--stack', stack, '--features', features.join(','), '--dir', app);
  assert.equal(r.status, 0, r.stderr);
  return app;
}
const check = (app) => node(join(ROOT, 'scripts', 'unbuilt-bricks.mjs'), '--app', app);

test('the script passes a canary that carries the whole family, and says what it counted', () => {
  for (const [stack, family] of [['astro', 'astro'], ['react', 'react']]) {
    const bricks = catalogOf(family);
    const r = check(compose(stack, bricks));
    assert.equal(r.status, 0, `${stack}: ${r.stderr}`);
    assert.match(r.stdout, new RegExp(`carries every brick of the ${family} family \\(${bricks.length}\\)`), stack);
    for (const brick of bricks) assert.ok(r.stdout.includes(brick), `${stack}: ${brick} is not in the count`);
  }
});

test('the script refuses a canary one brick short, by name, with the line GitHub annotates', () => {
  for (const [stack, family] of [['astro', 'astro'], ['react', 'react']]) {
    const short = catalogOf(family).filter((b) => b !== 'roadmap');
    const r = check(compose(stack, short));
    assert.equal(r.status, 1, stack);
    // The names end at the colon, so this is the missing one and no other.
    assert.match(r.stderr, /^::error::no step builds roadmap: /, stack);
  }
});

test('the script refuses the canary CI built until 2026-11-25, naming the four', () => {
  const r = check(compose('astro', ['social-calendar', 'admin-users', 'landing', 'chat']));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^::error::no step builds analytics, error-tracking, newsletter, roadmap: /);
});

test('a canary that is not there is not a canary with every brick', () => {
  // Exit 2, never 0: a step that could not look must not read as a pass.
  const nowhere = join(mkdtempSync(join(tmpdir(), 'unbuilt-bricks-')), 'gone');
  scratch.push(join(nowhere, '..'));
  const r = check(nowhere);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no brotea\.json/);
  assert.equal(node(join(ROOT, 'scripts', 'unbuilt-bricks.mjs')).status, 2, 'and neither is no --app at all');
});
