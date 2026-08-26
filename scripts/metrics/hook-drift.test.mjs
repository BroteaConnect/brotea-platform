// The server half of a brick decides who gets in. Every case below is a way
// this check has been, or could be, wrong in the direction that matters: an
// answer of "clean" for an instance nobody actually looked at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  instanceOf, planFor, classifyHooks, describeHooks, unclaimedInstances,
} from '../lib/hook-drift.mjs';

const AUTH = { version: '1.3.0', hooks: [
  { file: 'brotea-auth.pb.js', sha: 'aaaaaaaaaaaa' },
  { file: 'brotea-roles.js', sha: 'bbbbbbbbbbbb' },
] };
const catalog = (brick) => (brick === 'auth' ? AUTH : null);

const app = (slug, features, serviceSlugs) => ({
  slug, repo: `projects/${slug}`,
  lock: { features, ...(serviceSlugs ? { service_slugs: serviceSlugs } : {}) },
});

test('an app sits on its own instance unless it says otherwise', () => {
  assert.equal(instanceOf({}, 'toby'), 'toby');
  assert.equal(instanceOf({ service_slugs: { pocketbase: 'inmobiliaria' } }, 'inmobiliaria-crm'), 'inmobiliaria');
  assert.equal(instanceOf({ service_slugs: { pocketbase: '  ' } }, 'toby'), 'toby', 'blank is not a redirection');
});

test('THE REGRESSION: an instance is measured against every lockfile that targets it', () => {
  // `node scripts/pb-hooks.mjs inmobiliaria --check` answered "no brick ships
  // hooks" and exited 0 while that instance ran a hook missing an entire round
  // of role validation. It read projects/inmobiliaria/brotea.json, which
  // declares no auth — the CRM next door is what declares it.
  const plan = planFor([
    app('inmobiliaria', { db: { version: '1.0.0' } }),
    app('inmobiliaria-crm', { auth: { version: '1.1.0' } }, { pocketbase: 'inmobiliaria' }),
  ], catalog);

  assert.deepEqual([...plan.keys()], ['inmobiliaria'], 'one instance, not two');
  const entry = plan.get('inmobiliaria');
  assert.deepEqual(entry.wanted.map((w) => w.file), ['brotea-auth.pb.js', 'brotea-roles.js']);
  assert.deepEqual(entry.apps, ['inmobiliaria', 'inmobiliaria-crm']);
  assert.deepEqual(entry.declaring, ['inmobiliaria-crm'], 'the CRM is what makes this instance interesting');
});

test('the version reported is the catalog\'s, not the lockfile\'s', () => {
  // Installing copies the catalog's files, so labelling them with the app's
  // recorded brick version would write a manifest that lies: auth@1.1.0 on the
  // tin, 1.3.0's bytes inside. That mislabelling is what made a stale hook look
  // like a migration backlog instead of a live exposure.
  const plan = planFor([app('crm', { auth: { version: '1.1.0' } })], catalog);
  assert.equal(plan.get('crm').wanted[0].version, '1.3.0');
});

test('a clean instance is clean', () => {
  const running = new Map([['brotea-auth.pb.js', 'aaaaaaaaaaaa'], ['brotea-roles.js', 'bbbbbbbbbbbb']]);
  const v = classifyHooks({ wanted: planFor([app('x', { auth: {} })], catalog).get('x').wanted, running, manifest: {} });
  assert.equal(v.ok, true);
});

test('a declared hook that is not on the instance is missing, and a changed one is stale', () => {
  const wanted = planFor([app('x', { auth: {} })], catalog).get('x').wanted;
  const v = classifyHooks({
    wanted,
    running: new Map([['brotea-roles.js', '7d915561fc4b']]),
    manifest: { hooks: [{ file: 'brotea-roles.js', sha: '7d915561fc4b', brick: 'auth', version: '1.1.0' }] },
  });
  assert.deepEqual(v.missing.map((h) => h.file), ['brotea-auth.pb.js']);
  assert.deepEqual(v.stale.map((h) => h.file), ['brotea-roles.js']);
  assert.equal(v.ok, false);
});

test('the manifest cannot vouch for a hook — only the bytes can', () => {
  // The manifest is written by our own installer. A hook edited inside the
  // container leaves it agreeing with itself while different code answers
  // requests, so the running hash is hashed from the container and the manifest
  // is only ever used to say where a file came from.
  const wanted = planFor([app('x', { auth: {} })], catalog).get('x').wanted;
  const v = classifyHooks({
    wanted,
    running: new Map([['brotea-auth.pb.js', 'aaaaaaaaaaaa'], ['brotea-roles.js', 'edited123456']]),
    manifest: { hooks: wanted.map(({ file, sha, brick, version }) => ({ file, sha, brick, version })) },
  });
  assert.deepEqual(v.stale.map((h) => h.file), ['brotea-roles.js']);
  assert.equal(v.stale[0].claimed.sha, 'bbbbbbbbbbbb', 'and it reports what the instance claimed');
});

test('a neighbour app\'s hook is accounted for; a stranger\'s is not', () => {
  // Before the union, "unaccounted" had to be softened to a log line because one
  // app's lockfile is not the whole truth on a shared PocketBase. Against the
  // union it means what it says, so it can fail the check again.
  const plan = planFor([
    app('storefront', { db: {} }),
    app('crm', { auth: {} }, { pocketbase: 'storefront' }),
  ], catalog);
  const running = new Map([
    ['brotea-auth.pb.js', 'aaaaaaaaaaaa'], ['brotea-roles.js', 'bbbbbbbbbbbb'],
    ['leftover.pb.js', 'cccccccccccc'],
  ]);
  const v = classifyHooks({ wanted: plan.get('storefront').wanted, running, manifest: {} });
  assert.deepEqual(v.unaccounted.map((h) => h.file), ['leftover.pb.js']);
});

test('two bricks shipping one file is a conflict, not a last-wins', () => {
  const two = (brick) => (brick === 'auth' ? AUTH
    : brick === 'admin' ? { version: '2.0.0', hooks: [{ file: 'brotea-roles.js', sha: 'zzzzzzzzzzzz' }] }
      : null);
  const plan = planFor([app('x', { auth: {}, admin: {} })], two);
  assert.match(plan.get('x').conflicts[0], /brotea-roles\.js/);
});

test('an instance no lockfile targets is a hole, never a pass', () => {
  const plan = planFor([app('f4-canary', { auth: {} })], catalog);
  assert.deepEqual(unclaimedInstances(plan, ['f4-canary', 'social-canary']), ['social-canary']);
});

test('describeHooks names the file, the brick and the app that wants it', () => {
  const wanted = planFor([app('crm', { auth: {} }, { pocketbase: 'inmo' })], catalog).get('inmo').wanted;
  const lines = describeHooks({
    instance: 'inmo',
    verdict: classifyHooks({ wanted, running: new Map(), manifest: {} }),
  });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /brotea-auth\.pb\.js is declared by auth@1\.3\.0 \(crm\) and is NOT on inmo/);
});
