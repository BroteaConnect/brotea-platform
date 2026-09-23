import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diff, parseGate, plannedPhases, render } from './remaining-audit.mjs';

const E3 = `PASS  [G1] docs/design-read.md on origin/main has its pre-flight table
FAIL  [G3] /?municipio=Madrid&hab=2 rendered 12 visible card(s) (5 qualify)
FAIL  [G3] no form[data-filters] on the catalogue
NOTE  [G6] Lighthouse: not runnable — no \`lighthouse\` module on this host
PASS  [G7] landing 200, deployed 29420e39b614 vs origin/main 29420e39b614
FAIL  E3: 2/4 assertions`;

test('parseGate counts verdict lines, keeps failures, ignores notes', () => {
  const g = parseGate(E3);
  assert.equal(g.ok, 2);
  assert.equal(g.total, 4);
  assert.equal(g.passed, false);
  assert.deepEqual(g.failing.map((f) => f.id), ['G3', 'G3']);
  assert.match(g.failing[1].msg, /form\[data-filters\]/);
});

test('parseGate never reads a crash before the summary as a pass', () => {
  const g = parseGate('PASS  [G1] fine\nTypeError: boom\n');
  assert.equal(g.ok, 1);
  assert.equal(g.passed, false);
});

test('parseGate passes only on an all-PASS run with its summary line', () => {
  assert.equal(parseGate('PASS  [G1] a\nPASS  [G2] b\nPASS  E0: 2/2 assertions').passed, true);
});

test('parseGate treats a --no-apply write as skipped, not failed', () => {
  const g = parseGate('PASS  [G1] a\nFAIL  [G2] not run: --no-apply (the instance was not to be written to)\nFAIL  E1: 1/2 assertions');
  assert.equal(g.total, 1);
  assert.equal(g.passed, true);
  assert.deepEqual(g.skipped.map((s) => s.id), ['G2']);
});

test('plannedPhases reads the plan headings in order', () => {
  const md = '### E0 — Baseline\ntext\n### E1 — Model\n## Team\n### E4 — Wave 1';
  assert.deepEqual(plannedPhases(md), ['E0', 'E1', 'E4']);
});

test('diff says what moved, names a regression, and is silent when nothing changed', () => {
  const prev = {
    phases: [{ phase: 'E2', ok: 6, total: 6, passed: true }, { phase: 'E3', ok: 9, total: 14, passed: false }],
    pending: [{ id: 72 }, { id: 77 }],
  };
  const same = { phases: prev.phases, pending: prev.pending };
  assert.deepEqual(diff(prev, same), []);
  assert.deepEqual(diff(null, same), []);

  const moved = {
    phases: [{ phase: 'E2', ok: 5, total: 6, passed: false }, { phase: 'E3', ok: 14, total: 14, passed: true }, { phase: 'E4', ok: 0, total: 5, passed: false }],
    pending: [{ id: 77 }, { id: 80 }],
  };
  const lines = diff(prev, moved);
  assert.match(lines[0], /E2: REGRESIÓN/);
  assert.match(lines[1], /E3: cerrada/);
  assert.match(lines[2], /E4: gate nuevo, 0\/5/);
  assert.match(lines[3], /features cerradas: #72/);
  assert.match(lines[4], /features nuevas: #80/);
});

test('render escapes for each dialect and bolds accordingly', () => {
  const lines = [[{ b: 'Head <1>' }], 'a & b'];
  assert.equal(render(lines, 'slack'), '*Head &lt;1&gt;*\na &amp; b');
  assert.equal(render(lines, 'telegram'), '<b>Head &lt;1&gt;</b>\na &amp; b');
});
