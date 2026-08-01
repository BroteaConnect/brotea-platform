// normalize.mjs — de la salida cruda de cada herramienta a métricas.
//
// TODO lo de este fichero es PURO: entra el JSON (o el stdout) que produjo la
// herramienta, sale un objeto `{ metrica: valor }`. Ni ficheros, ni procesos, ni
// red. Es deliberado: la parte que puede estar mal es la interpretación de la
// salida, no el `spawn`, así que la interpretación se testea con muestras reales
// (scripts/metrics/normalize.test.mjs) y la fontanería se queda fina.
//
// Convenciones:
// - `null` significa "no se pudo medir" y va acompañado de una nota. Nunca 0,
//   porque un 0 falso es peor que un hueco honesto: un 0 pasa los presupuestos.
// - Un valor menor es mejor en todas las métricas de conteo; las que son
//   porcentaje "hacia arriba" llevan el sufijo `_pct` y su presupuesto usa `min`.

/** Métricas intrínsecas: no necesitan herramienta, solo la lista de ficheros. */
export function intrinsic(files) {
  // files: [{ path, lines }]
  if (!files.length) return { loc_src: 0, files_src: 0, largest_file_loc: 0 };
  const lines = files.map((f) => f.lines);
  return {
    loc_src: lines.reduce((a, b) => a + b, 0),
    files_src: files.length,
    largest_file_loc: Math.max(...lines),
  };
}

/**
 * knip --reporter json. Su salida agrupa por tipo de problema; las claves
 * cambian según la versión, así que contamos con tolerancia: lo que no exista
 * queda en 0 y no revienta el run.
 */
export function fromKnip(json) {
  // Forma real de knip 5 (comprobada contra fixtures/knip.json, no supuesta):
  //   { files: ["ruta", …],                      ← ficheros que nadie usa
  //     issues: [ { file, exports[], types[], dependencies[], devDependencies[],
  //                 unlisted[], unresolved[], … }, … ] }  ← una entrada por fichero
  const perFile = Array.isArray(json?.issues) ? json.issues : [];
  const sum = (key) =>
    perFile.reduce((n, f) => n + (Array.isArray(f?.[key]) ? f[key].length : 0), 0);
  return {
    dead_files: Array.isArray(json?.files) ? json.files.length : 0,
    dead_exports: sum('exports') + sum('types'),
    unused_deps: sum('dependencies') + sum('devDependencies'),
    unlisted_deps: sum('unlisted') + sum('unresolved'),
  };
}

/** dependency-cruiser --output-type json. */
export function fromDepcruise(json) {
  const violations = json?.summary?.violations ?? [];
  const by = (name) => violations.filter((v) => v.rule?.name === name).length;
  return {
    dep_cycles: by('sin-ciclos'),
    orphan_modules: by('sin-huerfanos'),
    dep_violations: violations.filter((v) => v.rule?.severity === 'error').length,
    modules_cruised: json?.summary?.totalCruised ?? null,
  };
}

/**
 * type-coverage escribe el resultado en stdout, no en JSON:
 *   "(3267 / 3279) 99.63%"
 * Parsear stdout es frágil por naturaleza, así que si el formato cambia
 * devolvemos null (hueco honesto) en vez de un número inventado.
 */
export function fromTypeCoverage(stdout) {
  const m = /\((\d+)\s*\/\s*(\d+)\)\s*([\d.]+)%/.exec(String(stdout ?? ''));
  if (!m) return { type_coverage_pct: null };
  return { type_coverage_pct: Number(m[3]) };
}

/** jscpd: statistics.total del jscpd-report.json. */
export function fromJscpd(json) {
  const t = json?.statistics?.total ?? {};
  return {
    dup_pct: typeof t.percentage === 'number' ? Number(t.percentage.toFixed(2)) : null,
    dup_clones: Array.isArray(json?.duplicates) ? json.duplicates.length : null,
    dup_lines: t.duplicatedLines ?? null,
  };
}

/**
 * El indicador adelantado de la próxima migración de flota: clones cuyos dos
 * lados están en repositorios DISTINTOS. Ocho copias del mismo handler de
 * formulario significan que el siguiente arreglo son ocho PRs — eso es deuda
 * medible, no una sensación.
 *
 * `repoOf` mapea una ruta a un repo (inyectado para poder testear sin disco).
 */
export function crossRepoClones(json, repoOf) {
  const dups = Array.isArray(json?.duplicates) ? json.duplicates : [];
  const pairs = new Map(); // "repoA|repoB" -> nº de clones
  for (const d of dups) {
    const a = repoOf(d?.firstFile?.name ?? '');
    const b = repoOf(d?.secondFile?.name ?? '');
    if (!a || !b || a === b) continue;
    const key = [a, b].sort().join('|');
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
  const total = [...pairs.values()].reduce((x, y) => x + y, 0);
  return {
    cross_repo_clones: total,
    // los pares, para que el digest pueda decir ENTRE QUÉ repos está la copia
    pairs: [...pairs.entries()]
      .map(([k, n]) => ({ repos: k.split('|'), clones: n }))
      .sort((x, y) => y.clones - x.clones),
  };
}

/**
 * Conformidad con los catálogos de la fábrica. No necesita herramienta externa:
 * compara el lockfile de la app con lo que el catálogo exige hoy. 1 = incumple.
 */
export function conformance(lock, catalog, pkg) {
  const missing = (v) => (v === undefined || v === null ? 1 : 0);
  const behind = (have, want) => (have && want && have !== want ? 1 : 0);
  const test = String(pkg?.scripts?.test ?? '');
  return {
    theme_missing: missing(lock?.theme?.version),
    theme_behind: behind(lock?.theme?.version, catalog.theme),
    i18n_runtime_behind: behind(lock?.i18n?.runtime, catalog.i18nRuntime),
    composer_behind: behind(lock?.composer, catalog.composer),
    // que el script exista no es que se ejecute: mira el `test`, que es lo que corre CI
    gate_missing_typecheck: /tsc|astro check/.test(test) ? 0 : 1,
    gate_missing_locales: /locales\/\*\.test\.mjs/.test(test) ? 0 : 1,
  };
}
