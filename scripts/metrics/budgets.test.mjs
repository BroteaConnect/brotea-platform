// Tests del evaluador de presupuestos. Lo que se prueba aquí es la política:
// que un hueco no cuente como aprobado, que el listón solo pueda apretarse y
// que --fail-on respete la severidad.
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

test('evaluate marca solo lo que incumple, con valor y límite', () => {
  const f = evaluate('landing', { dup_pct: 7, dead_files: 0 }, budgets);
  assert.equal(f.length, 1);
  assert.deepEqual(f[0], { repo: 'landing', metric: 'dup_pct', value: 7, limit: 'máx 5', severity: 'medium' });
});

test('un presupuesto por repo pisa al de por defecto', () => {
  assert.equal(evaluate('landing', { type_coverage_pct: 96 }, budgets).length, 0);
  assert.equal(evaluate('inmobiliaria-crm', { type_coverage_pct: 96 }, budgets).length, 1,
    'al CRM se le exige 99');
});

test('un hueco (null) NO se considera aprobado ni suspenso', () => {
  // Un 0 falso pasaría el presupuesto; null significa "no medido" y se reporta
  // como hueco, no como éxito.
  assert.equal(evaluate('x', { type_coverage_pct: null }, budgets).length, 0);
  assert.equal(evaluate('x', { type_coverage_pct: 0 }, budgets).length, 1);
});

test('métricas sin presupuesto se ignoran (se miden, no se gatean)', () => {
  assert.equal(evaluate('x', { loc_src: 999999 }, budgets).length, 0);
});

test('failsOn respeta la severidad', () => {
  const f = evaluate('landing', { dup_pct: 7 }, budgets); // medium
  assert.equal(failsOn(f, 'high'), false);
  assert.equal(failsOn(f, 'medium'), true);
  assert.equal(failsOn([], 'low'), false);
});

test('hallazgos ordenados: primero lo grave', () => {
  const f = evaluate('landing', { dup_pct: 7, dead_files: 3 }, budgets);
  assert.deepEqual(f.map((x) => x.severity), ['high', 'medium']);
});

const spec = {
  dup_pct: { direction: 'down', slack: 1, severity: 'medium' },
  type_coverage_pct: { direction: 'up', slack: 0.5, severity: 'high' },
};

test('baseline toma el PEOR valor de la flota, no la media', () => {
  const b = baseline(spec, { a: { dup_pct: 3 }, b: { dup_pct: 9 } });
  assert.equal(b.default.dup_pct.max, 10, '9 + 1 de holgura');
  const up = baseline(spec, { a: { type_coverage_pct: 99 }, b: { type_coverage_pct: 90 } });
  assert.equal(up.default.type_coverage_pct.min, 89.5, '90 - 0.5');
});

test('el listón solo aprieta: nunca se afloja al regenerar', () => {
  const previo = { default: { dup_pct: { max: 4, severity: 'medium' } } };
  // ha empeorado (8): el tope NO sube a 9
  assert.equal(baseline(spec, { a: { dup_pct: 8 } }, previo).default.dup_pct.max, 4);
  // ha mejorado (1): el tope baja a 2
  assert.equal(baseline(spec, { a: { dup_pct: 1 } }, previo).default.dup_pct.max, 2);
});

test('sin datos de una métrica se conserva el presupuesto anterior', () => {
  const previo = { default: { dup_pct: { max: 4, severity: 'medium' } } };
  assert.deepEqual(baseline(spec, { a: {} }, previo).default.dup_pct, { max: 4, severity: 'medium' });
});

test('una métrica de contrato (absolute) nunca se calibra: su tope es 0', () => {
  // El caso real: sam-self-cleaning-bottle tenía el lockfile sin entrada de
  // tema. Calibrar sobre el estado actual habría dejado max:1, es decir,
  // bendecir la violación para siempre.
  const spec2 = { theme_missing: { direction: 'down', slack: 0, severity: 'high', absolute: true } };
  const b = baseline(spec2, { sam: { theme_missing: 1 }, otro: { theme_missing: 0 } });
  assert.deepEqual(b.default.theme_missing, { max: 0, severity: 'high' });
  assert.equal(evaluate('sam', { theme_missing: 1 }, b).length, 1, 'debe seguir siendo hallazgo');
});

test('baseline ignora valores no numéricos (huecos)', () => {
  const b = baseline(spec, { a: { dup_pct: null }, b: { dup_pct: 2 } });
  assert.equal(b.default.dup_pct.max, 3);
});
