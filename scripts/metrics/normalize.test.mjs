// Tests de los normalizadores. Las muestras de fixtures/ son salida REAL de las
// herramientas, capturada de la flota: un test contra una salida inventada no
// prueba nada, solo confirma lo que yo creía que devolvía la herramienta (y
// justo eso ya me falló una vez con knip, que agrupa por fichero en `issues`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  intrinsic, fromKnip, fromDepcruise, fromTypeCoverage, fromJscpd,
  crossRepoClones, conformance,
} from './normalize.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const fixture = (n) => JSON.parse(readFileSync(join(DIR, 'fixtures', n), 'utf8'));

test('intrinsic: líneas, ficheros y el fichero más grande', () => {
  assert.deepEqual(intrinsic([{ path: 'a', lines: 10 }, { path: 'b', lines: 42 }]),
    { loc_src: 52, files_src: 2, largest_file_loc: 42 });
  assert.deepEqual(intrinsic([]), { loc_src: 0, files_src: 0, largest_file_loc: 0 });
});

test('fromKnip lee la forma real de knip 5 (files + issues por fichero)', () => {
  const m = fromKnip(fixture('knip.json'));
  for (const k of ['dead_files', 'dead_exports', 'unused_deps', 'unlisted_deps']) {
    assert.equal(typeof m[k], 'number', `${k} debe ser número`);
    assert.ok(m[k] >= 0);
  }
  // La app medida tiene exports sin usar en su runtime i18n (helpers que otras
  // apps sí usan): si esto diera 0, el normalizador estaría leyendo mal.
  assert.ok(m.dead_exports > 0, 'debería detectar exports sin usar');
});

test('fromKnip no revienta con formas inesperadas', () => {
  assert.deepEqual(fromKnip({}), { dead_files: 0, dead_exports: 0, unused_deps: 0, unlisted_deps: 0 });
  assert.deepEqual(fromKnip(null), { dead_files: 0, dead_exports: 0, unused_deps: 0, unlisted_deps: 0 });
});

test('fromDepcruise cuenta violaciones por regla y separa errores', () => {
  const m = fromDepcruise(fixture('depcruise.json'));
  assert.equal(typeof m.modules_cruised, 'number');
  assert.ok(m.modules_cruised > 0);
  assert.equal(m.dep_cycles, 0, 'la flota no debería tener ciclos');
  // con una salida sintética comprobamos que sí sabe contar
  const fake = { summary: { totalCruised: 3, violations: [
    { rule: { name: 'sin-ciclos', severity: 'error' } },
    { rule: { name: 'sin-huerfanos', severity: 'warn' } },
    { rule: { name: 'sin-deps-sin-declarar', severity: 'error' } },
  ] } };
  assert.deepEqual(fromDepcruise(fake),
    { dep_cycles: 1, orphan_modules: 1, dep_violations: 2, modules_cruised: 3 });
});

test('fromTypeCoverage parsea el stdout y devuelve null si el formato cambia', () => {
  assert.deepEqual(fromTypeCoverage('(3267 / 3279) 99.63%\ntype-coverage success.'),
    { type_coverage_pct: 99.63 });
  assert.deepEqual(fromTypeCoverage('algo totalmente distinto'), { type_coverage_pct: null });
  assert.deepEqual(fromTypeCoverage(''), { type_coverage_pct: null });
});

test('fromJscpd saca porcentaje, clones y líneas', () => {
  const m = fromJscpd(fixture('jscpd-fleet.json'));
  assert.ok(m.dup_pct > 0 && m.dup_pct <= 100);
  assert.ok(m.dup_clones > 0);
  assert.ok(m.dup_lines > 0);
  assert.deepEqual(fromJscpd({}), { dup_pct: null, dup_clones: null, dup_lines: null });
});

test('crossRepoClones solo cuenta clones entre repos DISTINTOS', () => {
  // Este es el bug que tuve al medir a mano: con rutas relativas './repo/…' un
  // repoOf ingenuo devuelve '.' para todo y el resultado sale 0.
  const repoOf = (p) => (String(p).match(/(?:^\.\/|^\/?(?:.*\/)?projects\/)([^/]+)\//) || [])[1];
  const real = crossRepoClones(fixture('jscpd-fleet.json'), repoOf);
  assert.ok(real.cross_repo_clones > 0,
    'las landings gemelas comparten el formulario: debe detectarlo');
  assert.ok(real.pairs.length > 0);
  assert.ok(real.pairs.every((p) => p.repos[0] !== p.repos[1]));
  // dos clones en el MISMO repo no cuentan
  const same = crossRepoClones({ duplicates: [
    { firstFile: { name: './a/x.ts' }, secondFile: { name: './a/y.ts' } },
  ] }, repoOf);
  assert.equal(same.cross_repo_clones, 0);
});

test('conformance compara el lockfile con el catálogo, y el gate con lo que CI ejecuta', () => {
  const cat = { theme: '2.0.0', i18nRuntime: '1.0.0', composer: '0.5.0' };
  const alDia = conformance(
    { theme: { version: '2.0.0' }, i18n: { runtime: '1.0.0' }, composer: '0.5.0' },
    cat,
    { scripts: { test: 'tsc --noEmit && node --test src/locales/*.test.mjs && astro build' } },
  );
  assert.deepEqual(alDia, {
    theme_missing: 0, theme_behind: 0, i18n_runtime_behind: 0, composer_behind: 0,
    gate_missing_typecheck: 0, gate_missing_locales: 0,
  });

  // el caso real de sam-self-cleaning-bottle: lockfile sin entrada de tema
  const sam = conformance({ composer: '0.5.0', i18n: { runtime: '1.0.0' } }, cat,
    { scripts: { test: 'node --test src/locales/*.test.mjs && astro build' } });
  assert.equal(sam.theme_missing, 1, 'un lockfile sin tema miente por omisión');
  assert.equal(sam.gate_missing_typecheck, 1, 'ese CI no comprueba tipos');
  assert.equal(sam.gate_missing_locales, 0);

  // que el script `typecheck` EXISTA no cuenta: cuenta lo que corre `npm test`
  const conScriptSinUsar = conformance({}, cat,
    { scripts: { typecheck: 'tsc --noEmit', test: 'vite build' } });
  assert.equal(conScriptSinUsar.gate_missing_typecheck, 1);
});
