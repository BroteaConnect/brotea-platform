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
 * Which notes are HOLES — a metric that could not be measured — as opposed to
 * explanations of a value that was.
 *
 * A note means one of two things and the two were conflated, so every report
 * overstated what it had failed to measure: `deployed_behind` names the SHAs
 * it is comparing and `features_behind` names the bricks, and neither is a
 * hole. The test is the VALUE, not the presence of a note: a hole has no
 * number.
 *
 * @returns {{repo: string, metric: string, note: string}[]}
 */
export function holesIn(measured, notes) {
  return Object.entries(notes ?? {})
    .flatMap(([repo, metrics]) => Object.entries(metrics ?? {})
      .map(([metric, note]) => ({ repo, metric, note })))
    .filter(({ repo, metric }) => (measured?.[repo]?.[metric] ?? null) === null);
}

/**
 * Which bricks an app has installed at a version the catalog has moved past.
 * Exported so a report can NAME them: "2 features behind" is a number nobody
 * can act on, "auth 1.1.0 → 1.3.0" is a task.
 * @returns {{name: string, have: string, want: string}[]} sorted by name
 */
export function featuresBehind(lock, catalog) {
  const want = catalog?.features ?? {};
  return Object.entries(lock?.features ?? {})
    .map(([name, entry]) => ({ name, have: entry?.version, want: want[name] }))
    .filter((f) => f.have && f.want && f.have !== f.want)
    .sort((a, b) => a.name.localeCompare(b.name));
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
    // The template's OWNED files (base.css): `template.owned` is how far they
    // were synced, `template.version` is provenance and stands in for it on a
    // lockfile `new` wrote before the split. An app that records no template
    // at all is not counted here — six apps never came from one, and a metric
    // red forever is decoration.
    template_behind: behind(lock?.template?.owned ?? lock?.template?.version, catalog.templates?.[lock?.stack]),
    i18n_runtime_behind: behind(lock?.i18n?.runtime, catalog.i18nRuntime),
    composer_behind: behind(lock?.composer, catalog.composer),
    // How many BRICKS the app is behind on. The theme, the i18n runtime and
    // the composer were each watched; the bricks — the part that actually
    // ships behaviour — were not, so `inmobiliaria-crm` sat on auth@1.1.0
    // while the catalog moved to 1.3.0 with nothing reporting it. A brick the
    // catalog no longer has is NOT counted: deleting a brick would otherwise
    // put every app that ever installed it in breach.
    features_behind: featuresBehind(lock, catalog).length,
    // the script existing is not the script running: look at `test`, which is what CI runs
    gate_missing_typecheck: /tsc|astro check/.test(test) ? 0 : 1,
    gate_missing_locales: /locales\/\*\.test\.mjs/.test(test) ? 0 : 1,
  };
}

/**
 * Interface polish: the four rules from the vendored design-engineering skills
 * (docs/design-engineering.md) that a regex can hold, over the app's own
 * sources. Everything else those skills say needs eyes, and eyes are the
 * reviewer's job; these are the ones that keep coming back in generated code
 * and never get noticed, because every one of them ships with a green build.
 *
 * files: [{ path, text }] — style-bearing sources (.css, .astro, .tsx, .jsx,
 * .vue, .svelte) plus the locale dictionaries. `src/styles/` is the
 * template's: `theme.css` is where the curves and durations are DEFINED and
 * `base.css` is what collapses them under reduced motion, so neither is a
 * place where a brick hardcoded anything.
 *
 * - transition_all    `transition: all` / `transition-property: all`, which
 *                     animates whatever changed instead of what was meant.
 * - motion_hardcoded  a `cubic-bezier(…)` or a non-zero duration written in a
 *                     transition/animation outside src/styles/: the theme
 *                     cannot change it, exactly like a hex.
 * - motion_unreduced  1 when the app animates anywhere and nothing in it
 *                     mentions `prefers-reduced-motion` (base.css 1.1.0 does,
 *                     so this names the apps scaffolded before it).
 * - copy_dashes       em/en dashes inside locale VALUES: page copy the
 *                     factory wrote, and the single most common tell that it
 *                     did. Keys, code and docs are not copy and are not read.
 */
export function polish(files) {
  const out = { transition_all: 0, motion_hardcoded: 0, motion_unreduced: 0, copy_dashes: 0 };
  let animates = false;
  let reduces = false;
  const templateOwned = (p) => /(^|\/)src\/styles\/(theme|base)\.css$/.test(p);
  const dictionary = (p) => /(^|\/)src\/locales\/[^/]+\.json$/.test(p);
  for (const { path, text } of files) {
    if (dictionary(path)) {
      let dict;
      try { dict = JSON.parse(text); } catch { continue; }
      for (const v of Object.values(dict ?? {})) {
        if (typeof v === 'string') out.copy_dashes += (v.match(/[—–]/g) ?? []).length;
      }
      continue;
    }
    if (/prefers-reduced-motion/.test(text)) reduces = true;
    if (/@keyframes|\banimation(-name)?\s*:|\btransition(-property|-duration)?\s*:/.test(text)) animates = true;
    if (templateOwned(path)) continue;
    out.transition_all += (text.match(/\btransition(-property)?\s*:\s*all\b/g) ?? []).length;
    for (const decl of text.match(/\b(transition|animation)(-[a-z-]+)?\s*:[^;{}]*/g) ?? []) {
      if (/cubic-bezier\(/.test(decl)) { out.motion_hardcoded += 1; continue; }
      // A duration that is not zero: `0s`, `0ms` and `0.01ms` are how a
      // transition is turned OFF, which is the opposite of hardcoding one.
      if (/(^|[\s,:])(?!0*\.?0*m?s\b)\d*\.?\d+m?s\b/.test(decl.replace(/0\.01ms/g, '0ms'))) out.motion_hardcoded += 1;
    }
  }
  out.motion_unreduced = animates && !reduces ? 1 : 0;
  return out;
}
