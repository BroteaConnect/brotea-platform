// Two apps in the fleet are blocked from migrating by files that were changed
// without a version bump. Nobody did anything wrong except let two different
// files both be truthfully called 1.3.0. These are the cases that gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unbumped, describeUnbumped, BRICK_CARRIED, BRICK_INSTALLED, TREE_INSTALLED } from '../lib/version-gate.mjs';

const KINDS = [
  { prefix: 'feature-templates/', manifest: 'feature.json', label: 'brick', installed: BRICK_INSTALLED, carried: BRICK_CARRIED },
  { prefix: 'templates/', manifest: 'stack.json', label: 'template', installed: TREE_INSTALLED },
  { prefix: 'themes/', manifest: 'theme.json', label: 'theme', installed: TREE_INSTALLED },
];
const gate = (changed, before, after) => unbumped({
  changed, kinds: KINDS,
  versionAt: (p) => (p in before ? before[p] : null),
  versionNow: (p) => (p in after ? after[p] : null),
});

test('THE REGRESSION: a shipped file changed and the version did not', () => {
  // `auth`'s callback.astro got the SSR locale fix inside 1.3.0. Every app that
  // had already installed 1.3.0 kept the old file, and both copies were
  // truthfully "1.3.0" — until an unrelated bump froze the comparison point and
  // blocked f4-canary from migrating at all.
  const r = gate(
    ['feature-templates/auth/astro/src/pages/[...lang]/auth/callback.astro'],
    { 'feature-templates/auth/feature.json': '1.3.0' },
    { 'feature-templates/auth/feature.json': '1.3.0' },
  );
  assert.equal(r.length, 1);
  assert.equal(r[0].unit, 'auth');
  assert.equal(r[0].version, '1.3.0');
});

test('the same change WITH a bump passes', () => {
  const r = gate(
    ['feature-templates/auth/astro/src/pages/[...lang]/auth/callback.astro'],
    { 'feature-templates/auth/feature.json': '1.3.0' },
    { 'feature-templates/auth/feature.json': '1.4.0' },
  );
  assert.deepEqual(r, []);
});

test('files a project never installs do not owe a bump', () => {
  // Forcing a version bump for a README is how a gate teaches people to bump
  // meaninglessly, and then the number stops meaning anything at all.
  const r = gate(
    ['feature-templates/auth/wire.md', 'feature-templates/auth/README.md',
      'feature-templates/auth/tests/bridge.test.mjs'],
    { 'feature-templates/auth/feature.json': '1.3.0' },
    { 'feature-templates/auth/feature.json': '1.3.0' },
  );
  assert.deepEqual(r, []);
  assert.ok(BRICK_INSTALLED('pb/hooks/brotea-roles.js'), 'hooks reach an instance');
  assert.ok(BRICK_INSTALLED('i18n/es.json'), 'brick copy is merged into the app');
  assert.ok(!BRICK_INSTALLED('tests/x.test.mjs'));
  assert.ok(TREE_INSTALLED('src/layouts/Layout.astro'), 'a template is copied whole');
  assert.ok(!TREE_INSTALLED('README.md'));
});

test('editing the manifest alone is not evidence that a bump is owed', () => {
  // Otherwise every bump would demand a bump, and the gate could never be green.
  const r = gate(
    ['feature-templates/auth/feature.json'],
    { 'feature-templates/auth/feature.json': '1.3.0' },
    { 'feature-templates/auth/feature.json': '1.3.0' },
  );
  assert.deepEqual(r, []);
});

test('a brand-new brick has no version to bump', () => {
  const r = gate(
    ['feature-templates/brand-new/shared/src/x.ts'],
    {},
    { 'feature-templates/brand-new/feature.json': '1.0.0' },
  );
  assert.deepEqual(r, []);
});

test('templates and themes are gated the same way', () => {
  const r = gate(
    ['templates/astro/src/layouts/Layout.astro', 'themes/brotea/tokens.json'],
    { 'templates/astro/stack.json': '1.0.0', 'themes/brotea/theme.json': '2.1.0' },
    { 'templates/astro/stack.json': '1.0.0', 'themes/brotea/theme.json': '2.1.0' },
  );
  assert.deepEqual(r.map((x) => `${x.label}:${x.unit}`), ['template:astro', 'theme:brotea']);
});

test('each offender names its files, not a count', () => {
  const [o] = gate(
    ['feature-templates/auth/shared/src/lib/auth.ts', 'feature-templates/auth/i18n/es.json'],
    { 'feature-templates/auth/feature.json': '1.3.0' },
    { 'feature-templates/auth/feature.json': '1.3.0' },
  );
  const line = describeUnbumped(o);
  assert.match(line, /brick 'auth' still says 1\.3\.0/);
  assert.match(line, /feature-templates\/auth\/i18n\/es\.json/);
  assert.match(line, /feature-templates\/auth\/shared\/src\/lib\/auth\.ts/);
});

// The manifest is not copied into an app, but two of its keys are: the leaf a
// brick offers to the project chat, and its maturity. The composer writes them
// into the lockfile and the chat reads them from there.
const leaf = (over = {}) => ({ schema: 2, kind: 'action', thresholds: { act: 0.9, ask: 0.6 }, examples: { es: ['uno'] }, ...over });
const carried = (before, after) => unbumped({
  changed: ['feature-templates/chat/feature.json'],
  kinds: KINDS,
  versionAt: () => before.version,
  versionNow: () => after.version,
  manifestAt: () => before,
  manifestNow: () => after,
});

test('promoting a leaf without a bump reaches no app, and is refused', () => {
  const r = carried(
    { version: '1.0.0', stage: 'flower', chat: leaf() },
    { version: '1.0.0', stage: 'fruit', chat: leaf() },
  );
  assert.equal(r.length, 1);
  assert.equal(r[0].unit, 'chat');
  assert.deepEqual(r[0].files, ['feature-templates/chat/feature.json']);
  assert.match(describeUnbumped(r[0]), /brick 'chat' still says 1\.0\.0/);
});

test('so is changing what the leaf says, or giving a brick its first leaf', () => {
  assert.equal(carried(
    { version: '1.0.0', stage: 'flower', chat: leaf() },
    { version: '1.0.0', stage: 'flower', chat: leaf({ examples: { es: ['uno', 'dos'] } }) },
  ).length, 1);
  assert.equal(carried(
    { version: '1.2.0' },
    { version: '1.2.0', stage: 'flower', chat: leaf() },
  ).length, 1);
});

test('the same change with a bump passes', () => {
  assert.deepEqual(carried(
    { version: '1.0.0', stage: 'flower', chat: leaf() },
    { version: '1.1.0', stage: 'fruit', chat: leaf() },
  ), []);
});

test('what an app does not carry still owes nothing: a description, or the order of the keys', () => {
  assert.deepEqual(carried(
    { version: '1.0.0', description: 'one', stage: 'flower', chat: leaf() },
    { version: '1.0.0', description: 'another', stage: 'flower', chat: leaf() },
  ), []);
  assert.deepEqual(carried(
    { version: '1.0.0', stage: 'flower', chat: { schema: 2, kind: 'action', thresholds: { act: 0.9, ask: 0.6 }, examples: { es: ['uno'] } } },
    { version: '1.0.0', chat: { examples: { es: ['uno'] }, thresholds: { ask: 0.6, act: 0.9 }, kind: 'action', schema: 2 }, stage: 'flower' },
  ), []);
  // A brick with no leaf, before and after, is the case every other brick is in.
  assert.deepEqual(carried({ version: '1.3.0', requires: [] }, { version: '1.3.0', requires: ['db'] }), []);
});

test('a caller that cannot read manifests keeps the old rule: the manifest alone owes nothing', () => {
  const r = unbumped({
    changed: ['feature-templates/chat/feature.json'],
    kinds: KINDS,
    versionAt: () => '1.0.0',
    versionNow: () => '1.0.0',
  });
  assert.deepEqual(r, []);
});
