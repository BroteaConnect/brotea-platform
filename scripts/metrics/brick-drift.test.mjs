// Upgrading a brick re-copies its files over the app's. Getting this decision
// wrong is silent in both directions: too strict and the tool refuses the whole
// fleet while looking thorough, too loose and it deletes someone's work with a
// green build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFiles, applyIdentity, describe, provenance } from '../lib/brick-drift.mjs';

const io = ({ owned, now, shipped, current }) => ({
  owned: new Map(owned.map((r) => [r, `feature-templates/x/shared/${r}`])),
  shipsNow: new Set(now ?? owned),
  shippedAt: (rel) => (rel in shipped ? shipped[rel] : null),
  current: (rel) => (rel in current ? current[rel] : null),
});

test('a file identical to what the brick shipped is safe to overwrite', () => {
  const r = classifyFiles(io({
    owned: ['a.ts'], shipped: { 'a.ts': 'x\n' }, current: { 'a.ts': 'x\n' },
  }));
  assert.deepEqual(r.identical, ['a.ts']);
  assert.deepEqual(r.lost, []);
});

test('THE REGRESSION: a trailing newline is not a local edit', () => {
  // The first run of brick-sync refused all three drifting apps, because its
  // git helper trimmed output and every file lost its final newline. A tool
  // that refuses everything is indistinguishable from a careful one.
  const withNewline = classifyFiles(io({
    owned: ['a.ts'], shipped: { 'a.ts': 'x\n' }, current: { 'a.ts': 'x\n' },
  }));
  assert.deepEqual(withNewline.differs, [], 'identical content must not read as edited');

  const trimmed = classifyFiles(io({
    owned: ['a.ts'], shipped: { 'a.ts': 'x' }, current: { 'a.ts': 'x\n' },
  }));
  assert.deepEqual(trimmed.differs, ['a.ts'], 'and a real byte difference must still be caught');
});

test('a file that differs and is still shipped would be overwritten', () => {
  const r = classifyFiles(io({
    owned: ['a.ts', 'b.ts'],
    shipped: { 'a.ts': 'old\n', 'b.ts': 'same\n' },
    current: { 'a.ts': 'edited\n', 'b.ts': 'same\n' },
  }));
  assert.deepEqual(r.lost, ['a.ts']);
});

test('a file the new version no longer ships keeps its local change', () => {
  const r = classifyFiles(io({
    owned: ['gone.ts'], now: [],
    shipped: { 'gone.ts': 'old\n' }, current: { 'gone.ts': 'edited\n' },
  }));
  assert.deepEqual(r.differs, ['gone.ts']);
  assert.deepEqual(r.lost, [], 'nothing copies over a file the brick dropped');
});

test('a file the new version ships UNCHANGED still loses the edit', () => {
  // The two versions being identical does not save the app: re-copying puts
  // the original back over whatever is there.
  const r = classifyFiles(io({
    owned: ['a.ts'], shipped: { 'a.ts': 'v1\n' }, current: { 'a.ts': 'v1 plus a hand edit\n' },
  }));
  assert.deepEqual(r.lost, ['a.ts']);
});

test('a file the brick shipped and the app does not have is absent, not edited', () => {
  const r = classifyFiles(io({ owned: ['a.ts'], shipped: { 'a.ts': 'x\n' }, current: {} }));
  assert.deepEqual(r.absent, ['a.ts']);
  assert.deepEqual(r.lost, [], 'an absent file cannot lose anything');
});

test('unreadable history is a difference, never a false all-clear', () => {
  // shippedAt returning null means we could not recover what was shipped. That
  // must never be treated as "matches".
  const r = classifyFiles(io({ owned: ['a.ts'], shipped: {}, current: { 'a.ts': 'x\n' } }));
  assert.deepEqual(r.identical, []);
  assert.deepEqual(r.lost, ['a.ts']);
});

test('applyIdentity substitutes the markers the composer substitutes', () => {
  const out = applyIdentity('<h1>__PROJECT_NAME__</h1><form data-project="__PROJECT_SLUG__">',
    { name: 'Árbol Madre', slug: 'arbol-madre', description: 'd' });
  assert.equal(out, '<h1>Árbol Madre</h1><form data-project="arbol-madre">');
  assert.ok(!/__PROJECT_/.test(out));
});

test('applyIdentity on an app with no recorded identity empties the markers, and says so by matching nothing', () => {
  // An app scaffolded before the lockfile recorded who it is has no project
  // block. Substituting empty strings is what the composer would have done.
  assert.equal(applyIdentity('a__PROJECT_SLUG__b', {}), 'ab');
});

test('describe names the blocking file rather than a count', () => {
  assert.equal(describe({ brick: 'auth', have: '1.1.0', want: '1.3.0', lost: [] }),
    'auth 1.1.0 → 1.3.0');
  assert.match(describe({ brick: 'admin-users', have: '1.0.0', want: '1.1.0', lost: ['src/x.astro'] }),
    /blocked: src\/x\.astro differ/);
});

test('provenance: an unrecorded app is adopted at the OLDEST version that shipped its bytes', () => {
  const r = provenance({
    '1.0.0': { identical: ['src/styles/base.css'], differs: [], absent: [] },
    '1.1.0': { identical: ['src/styles/base.css'], differs: [], absent: [] },
    '1.2.0': { identical: [], differs: ['src/styles/base.css'], absent: [] },
  });
  assert.deepEqual(r, { verdict: 'adopt', version: '1.0.0' });
});

test('provenance: no owned file at all is not this template, and nothing is written', () => {
  assert.deepEqual(provenance({ '1.0.0': { identical: [], differs: [], absent: ['src/styles/base.css'] } }),
    { verdict: 'absent', version: null });
  assert.deepEqual(provenance({}), { verdict: 'absent', version: null });
});

test('provenance: bytes no version ever shipped are a hand edit, not ours to overwrite', () => {
  assert.deepEqual(provenance({
    '1.0.0': { identical: [], differs: ['src/styles/base.css'], absent: [] },
    '1.1.0': { identical: [], differs: ['src/styles/base.css'], absent: [] },
  }), { verdict: 'differs', version: null });
});
