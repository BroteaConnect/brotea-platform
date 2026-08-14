// normalize.mjs — from each tool's raw output to metrics.
//
// EVERYTHING in this file is PURE: in comes the JSON (or the stdout) the tool
// produced, out comes an object `{ metric: value }`. No files, no processes, no
// network. That is deliberate: the part that can be wrong is the interpretation
// of the output, not the `spawn`, so the interpretation is tested with real
// samples (scripts/metrics/normalize.test.mjs) and the plumbing stays thin.
//
// Conventions:
// - `null` means "could not be measured" and comes with a note. Never 0,
//   because a fake 0 is worse than an honest hole: a 0 passes the budgets.
// - A lower value is better in every count metric; the ones that are "upward"
//   percentages carry the `_pct` suffix and their budget uses `min`.

/** Intrinsic metrics: they need no tool, only the list of files. */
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
 * knip --reporter json. Its output groups by problem type; the keys change
 * across versions, so we count with tolerance: whatever does not exist stays
 * at 0 and does not blow up the run.
 */
export function fromKnip(json) {
  // Real shape of knip 5 (checked against fixtures/knip.json, not assumed):
  //   { files: ["path", …],                      ← files nobody uses
  //     issues: [ { file, exports[], types[], dependencies[], devDependencies[],
  //                 unlisted[], unresolved[], … }, … ] }  ← one entry per file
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
 * type-coverage writes the result on stdout, not as JSON:
 *   "(3267 / 3279) 99.63%"
 * Parsing stdout is fragile by nature, so if the format changes we return null
 * (an honest hole) instead of a made-up number.
 */
export function fromTypeCoverage(stdout) {
  const m = /\((\d+)\s*\/\s*(\d+)\)\s*([\d.]+)%/.exec(String(stdout ?? ''));
  if (!m) return { type_coverage_pct: null };
  return { type_coverage_pct: Number(m[3]) };
}

/** jscpd: statistics.total from jscpd-report.json. */
export function fromJscpd(json) {
  const t = json?.statistics?.total ?? {};
  return {
    dup_pct: typeof t.percentage === 'number' ? Number(t.percentage.toFixed(2)) : null,
    dup_clones: Array.isArray(json?.duplicates) ? json.duplicates.length : null,
    dup_lines: t.duplicatedLines ?? null,
  };
}

/**
 * The leading indicator of the next fleet migration: clones whose two sides are
 * in DIFFERENT repositories. Eight copies of the same form handler mean the
 * next fix is eight PRs — that is measurable debt, not a feeling.
 *
 * `repoOf` maps a path to a repo (injected so this can be tested without disk).
 */
export function crossRepoClones(json, repoOf) {
  const dups = Array.isArray(json?.duplicates) ? json.duplicates : [];
  const pairs = new Map(); // "repoA|repoB" -> number of clones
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
    // the pairs, so the digest can say BETWEEN WHICH repos the copy sits
    pairs: [...pairs.entries()]
      .map(([k, n]) => ({ repos: k.split('|'), clones: n }))
      .sort((x, y) => y.clones - x.clones),
  };
}

/**
 * Conformance with the factory catalogs. It needs no external tool: it compares
 * the app's lockfile with what the catalog demands today. 1 = breaches.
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
    // the script existing is not the script running: look at `test`, which is what CI runs
    gate_missing_typecheck: /tsc|astro check/.test(test) ? 0 : 1,
    gate_missing_locales: /locales\/\*\.test\.mjs/.test(test) ? 0 : 1,
  };
}
