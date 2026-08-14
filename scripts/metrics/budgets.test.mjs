// Tests for the budget evaluator. What is tested here is the policy: that a
// hole does not count as a pass, that the bar can only tighten and that
// --fail-on respects severity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, failsOn, baseline } from './budgets.mjs';

const budgets = {
  default: {
    dup_pct: { max: 5, severity: 'medium' },
    dead_files: { max: 0, severity: 'high' },
    type_coverage_pct: { min: 95, severity: 'high' },
  },
  repos: { 'inmobiliaria-crm': { type_coverage_pct: { min: 99, severity: 'high' } } },
};

test('evaluate flags only what breaches, with value and limit', () => {
  const f = evaluate('landing', { dup_pct: 7, dead_files: 0 }, budgets);
  assert.equal(f.length, 1);
  assert.deepEqual(f[0], { repo: 'landing', metric: 'dup_pct', value: 7, limit: 'max 5', severity: 'medium' });
});

test('a per-repo budget overrides the default one', () => {
  assert.equal(evaluate('landing', { type_coverage_pct: 96 }, budgets).length, 0);
  assert.equal(evaluate('inmobiliaria-crm', { type_coverage_pct: 96 }, budgets).length, 1,
    'the CRM is held to 99');
});

test('a hole (null) counts as neither a pass nor a fail', () => {
  // A fake 0 would pass the budget; null means "not measured" and is reported
  // as a hole, not as a success.
  assert.equal(evaluate('x', { type_coverage_pct: null }, budgets).length, 0);
  assert.equal(evaluate('x', { type_coverage_pct: 0 }, budgets).length, 1);
});

test('metrics with no budget are ignored (they are measured, not gated)', () => {
  assert.equal(evaluate('x', { loc_src: 999999 }, budgets).length, 0);
});

test('failsOn respects severity', () => {
  const f = evaluate('landing', { dup_pct: 7 }, budgets); // medium
  assert.equal(failsOn(f, 'high'), false);
  assert.equal(failsOn(f, 'medium'), true);
  assert.equal(failsOn([], 'low'), false);
});

test('findings are sorted: the severe ones first', () => {
  const f = evaluate('landing', { dup_pct: 7, dead_files: 3 }, budgets);
  assert.deepEqual(f.map((x) => x.severity), ['high', 'medium']);
});

const spec = {
  dup_pct: { direction: 'down', slack: 1, severity: 'medium' },
  type_coverage_pct: { direction: 'up', slack: 0.5, severity: 'high' },
};

test('baseline takes the WORST value in the fleet, not the average', () => {
  const b = baseline(spec, { a: { dup_pct: 3 }, b: { dup_pct: 9 } });
  assert.equal(b.default.dup_pct.max, 10, '9 + 1 of slack');
  const up = baseline(spec, { a: { type_coverage_pct: 99 }, b: { type_coverage_pct: 90 } });
  assert.equal(up.default.type_coverage_pct.min, 89.5, '90 - 0.5');
});

test('the bar only tightens: it never loosens on regeneration', () => {
  const previous = { default: { dup_pct: { max: 4, severity: 'medium' } } };
  // it got worse (8): the cap does NOT rise to 9
  assert.equal(baseline(spec, { a: { dup_pct: 8 } }, previous).default.dup_pct.max, 4);
  // it improved (1): the cap drops to 2
  assert.equal(baseline(spec, { a: { dup_pct: 1 } }, previous).default.dup_pct.max, 2);
});

test('with no data for a metric the previous budget is kept', () => {
  const previous = { default: { dup_pct: { max: 4, severity: 'medium' } } };
  assert.deepEqual(baseline(spec, { a: {} }, previous).default.dup_pct, { max: 4, severity: 'medium' });
});

test('a contract metric (absolute) is never calibrated: its cap is 0', () => {
  // The real case: sam-self-cleaning-bottle had a lockfile with no theme entry.
  // Calibrating against the current state would have left max:1, that is,
  // blessing the violation forever.
  const spec2 = { theme_missing: { direction: 'down', slack: 0, severity: 'high', absolute: true } };
  const b = baseline(spec2, { sam: { theme_missing: 1 }, other: { theme_missing: 0 } });
  assert.deepEqual(b.default.theme_missing, { max: 0, severity: 'high' });
  assert.equal(evaluate('sam', { theme_missing: 1 }, b).length, 1, 'it must still be a finding');
});

test('baseline ignores non-numeric values (holes)', () => {
  const b = baseline(spec, { a: { dup_pct: null }, b: { dup_pct: 2 } });
  assert.equal(b.default.dup_pct.max, 3);
});
