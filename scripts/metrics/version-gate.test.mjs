// Two apps in the fleet are blocked from migrating by files that were changed
// without a version bump. Nobody did anything wrong except let two different
// files both be truthfully called 1.3.0. These are the cases that gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unbumped, describeUnbumped, BRICK_INSTALLED, TREE_INSTALLED } from '../lib/version-gate.mjs';

const KINDS = [
  { prefix: 'feature-templates/', manifest: 'feature.json', label: 'brick', installed: BRICK_INSTALLED },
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
