// Tests for the normalizers. The samples in fixtures/ are REAL output from the
// tools, captured from the fleet: a test against made-up output proves nothing,
// it only confirms what I believed the tool returned (and that is exactly what
// already bit me once with knip, which groups by file under `issues`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  intrinsic, fromKnip, fromDepcruise, fromTypeCoverage, fromJscpd,
  crossRepoClones, conformance, featuresBehind, holesIn, polish,
} from './normalize.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const fixture = (n) => JSON.parse(readFileSync(join(DIR, 'fixtures', n), 'utf8'));

test('intrinsic: lines, files and the largest file', () => {
  assert.deepEqual(intrinsic([{ path: 'a', lines: 10 }, { path: 'b', lines: 42 }]),
    { loc_src: 52, files_src: 2, largest_file_loc: 42 });
  assert.deepEqual(intrinsic([]), { loc_src: 0, files_src: 0, largest_file_loc: 0 });
});

test('fromKnip reads the real shape of knip 5 (files + issues per file)', () => {
  const m = fromKnip(fixture('knip.json'));
  for (const k of ['dead_files', 'dead_exports', 'unused_deps', 'unlisted_deps']) {
    assert.equal(typeof m[k], 'number', `${k} must be a number`);
    assert.ok(m[k] >= 0);
  }
  // The measured app has unused exports in its i18n runtime (helpers that other
  // apps do use): if this came out 0, the normalizer would be reading it wrong.
  assert.ok(m.dead_exports > 0, 'it should detect unused exports');
});

test('fromKnip does not blow up on unexpected shapes', () => {
  assert.deepEqual(fromKnip({}), { dead_files: 0, dead_exports: 0, unused_deps: 0, unlisted_deps: 0 });
  assert.deepEqual(fromKnip(null), { dead_files: 0, dead_exports: 0, unused_deps: 0, unlisted_deps: 0 });
});

test('fromDepcruise counts violations per rule and separates errors', () => {
  const m = fromDepcruise(fixture('depcruise.json'));
  assert.equal(typeof m.modules_cruised, 'number');
  assert.ok(m.modules_cruised > 0);
  assert.equal(m.dep_cycles, 0, 'the fleet should have no cycles');
  // with synthetic output we check that it does know how to count
  const fake = { summary: { totalCruised: 3, violations: [
    { rule: { name: 'sin-ciclos', severity: 'error' } },
    { rule: { name: 'sin-huerfanos', severity: 'warn' } },
    { rule: { name: 'sin-deps-sin-declarar', severity: 'error' } }, // lang-sweep: allow — depcruise rule name, renamed in its own commit
  ] } };
  assert.deepEqual(fromDepcruise(fake),
    { dep_cycles: 1, orphan_modules: 1, dep_violations: 2, modules_cruised: 3 });
});

test('fromTypeCoverage parses the stdout and returns null if the format changes', () => {
  assert.deepEqual(fromTypeCoverage('(3267 / 3279) 99.63%\ntype-coverage success.'),
    { type_coverage_pct: 99.63 });
  assert.deepEqual(fromTypeCoverage('something else entirely'), { type_coverage_pct: null });
  assert.deepEqual(fromTypeCoverage(''), { type_coverage_pct: null });
});

test('fromJscpd extracts percentage, clones and lines', () => {
  const m = fromJscpd(fixture('jscpd-fleet.json'));
  assert.ok(m.dup_pct > 0 && m.dup_pct <= 100);
  assert.ok(m.dup_clones > 0);
  assert.ok(m.dup_lines > 0);
  assert.deepEqual(fromJscpd({}), { dup_pct: null, dup_clones: null, dup_lines: null });
});

test('crossRepoClones only counts clones across DIFFERENT repos', () => {
  // This is the bug I hit measuring by hand: with relative paths './repo/…' a
  // naive repoOf returns '.' for everything and the result comes out 0.
  const repoOf = (p) => (String(p).match(/(?:^\.\/|^\/?(?:.*\/)?projects\/)([^/]+)\//) || [])[1];
  const real = crossRepoClones(fixture('jscpd-fleet.json'), repoOf);
  assert.ok(real.cross_repo_clones > 0,
    'the twin landings share the form: it must detect that');
  assert.ok(real.pairs.length > 0);
  assert.ok(real.pairs.every((p) => p.repos[0] !== p.repos[1]));
  // two clones in the SAME repo do not count
  const same = crossRepoClones({ duplicates: [
    { firstFile: { name: './a/x.ts' }, secondFile: { name: './a/y.ts' } },
  ] }, repoOf);
  assert.equal(same.cross_repo_clones, 0);
});

test('conformance compares the lockfile with the catalog, and the gate with what CI runs', () => {
  const cat = { theme: '2.0.0', i18nRuntime: '1.0.0', composer: '0.5.0', features: {} };
  const upToDate = conformance(
    { theme: { version: '2.0.0' }, i18n: { runtime: '1.0.0' }, composer: '0.5.0' },
    cat,
    { scripts: { test: 'tsc --noEmit && node --test src/locales/*.test.mjs && astro build' } },
  );
  assert.deepEqual(upToDate, {
    theme_missing: 0, theme_behind: 0, template_behind: 0, i18n_runtime_behind: 0, composer_behind: 0,
    features_behind: 0, gate_missing_typecheck: 0, gate_missing_locales: 0,
  });

  // The template's owned files: `owned` when the lockfile has it, provenance
  // as the stand-in before the split, and no count at all for an app that
  // records no template (it never came from one).
  const tcat = { ...cat, templates: { astro: '1.2.0' } };
  assert.equal(conformance({ stack: 'astro', template: { version: '1.0.0', owned: '1.2.0' } }, tcat, {}).template_behind, 0);
  assert.equal(conformance({ stack: 'astro', template: { version: '1.0.0', owned: '1.0.0' } }, tcat, {}).template_behind, 1);
  assert.equal(conformance({ stack: 'astro', template: { version: '1.1.0' } }, tcat, {}).template_behind, 1);
  assert.equal(conformance({ stack: 'astro' }, tcat, {}).template_behind, 0);

  // the real sam-self-cleaning-bottle case: lockfile with no theme entry
  const sam = conformance({ composer: '0.5.0', i18n: { runtime: '1.0.0' } }, cat,
    { scripts: { test: 'node --test src/locales/*.test.mjs && astro build' } });
  assert.equal(sam.theme_missing, 1, 'a lockfile with no theme lies by omission');
  assert.equal(sam.gate_missing_typecheck, 1, 'that CI does not typecheck');
  assert.equal(sam.gate_missing_locales, 0);

  // the `typecheck` script EXISTING does not count: what counts is what `npm test` runs
  const withUnusedScript = conformance({}, cat,
    { scripts: { typecheck: 'tsc --noEmit', test: 'vite build' } });
  assert.equal(withUnusedScript.gate_missing_typecheck, 1);
});

// The theme, the i18n runtime and the composer were each watched. The bricks —
// the part that actually ships behaviour — were not, which is how
// inmobiliaria-crm sat on auth@1.1.0 while the catalog moved to 1.3.0 with
// nothing reporting it. The docs blamed a `brotea audit` command that was
// never written; this is the half of its job that was genuinely missing.
test('featuresBehind names the bricks an app is behind on', () => {
  const catalog = { features: { auth: '1.3.0', db: '1.2.0', list: '1.2.0' } };
  const lock = {
    features: {
      db: { version: '1.0.0' },
      auth: { version: '1.1.0' },
      list: { version: '1.2.0' },
    },
  };
  assert.deepEqual(featuresBehind(lock, catalog), [
    { name: 'auth', have: '1.1.0', want: '1.3.0' },
    { name: 'db', have: '1.0.0', want: '1.2.0' },
  ]);
});

test('a brick the catalog no longer has is not a breach', () => {
  // Deleting a brick from the catalog would otherwise put every app that ever
  // installed it in breach, for a change it cannot act on.
  const behind = featuresBehind(
    { features: { retired: { version: '1.0.0' }, db: { version: '1.2.0' } } },
    { features: { db: '1.2.0' } },
  );
  assert.deepEqual(behind, []);
});

test('featuresBehind survives an app with no features and a catalog with none', () => {
  assert.deepEqual(featuresBehind({}, {}), []);
  assert.deepEqual(featuresBehind({ features: { db: { version: '1.0.0' } } }, {}), []);
  assert.deepEqual(featuresBehind(null, { features: { db: '1.0.0' } }), []);
});

test('conformance counts the bricks featuresBehind names', () => {
  const m = conformance(
    { theme: { version: '2.0.0' }, features: { auth: { version: '1.1.0' }, db: { version: '1.0.0' } } },
    { theme: '2.0.0', features: { auth: '1.3.0', db: '1.2.0' } },
    {},
  );
  assert.equal(m.features_behind, 2);
});

// Every report overstated what it had failed to measure, because a note meant
// two different things: "no number" and "here is why this number is what it
// is". The Monday digest said "3 métricas no medibles hoy" for a repo where
// everything had been measured and two values simply carried an explanation.
test('a note explaining a measured value is not a hole', () => {
  const measured = { app: { deployed_behind: 1, features_behind: 1, type_coverage_pct: null } };
  const notes = {
    app: {
      deployed_behind: 'serving abc, def on main',
      features_behind: 'auth 1.1.0 → 1.3.0',
      type_coverage_pct: 'no tsconfig.json',
    },
  };
  assert.deepEqual(holesIn(measured, notes), [
    { repo: 'app', metric: 'type_coverage_pct', note: 'no tsconfig.json' },
  ]);
});

test('a note on a metric that was never measured at all is a hole', () => {
  // _fleet notes describe the fleet, not a repo directory, so a metric absent
  // from `measured` must not be silently treated as present.
  assert.deepEqual(holesIn({}, { app: { unused_deps: 'no node_modules' } }), [
    { repo: 'app', metric: 'unused_deps', note: 'no node_modules' },
  ]);
});

test('holesIn survives an empty or absent report', () => {
  assert.deepEqual(holesIn(undefined, undefined), []);
  assert.deepEqual(holesIn({}, {}), []);
  assert.deepEqual(holesIn({ app: { x: 0 } }, { app: {} }), []);
});

test('a measured zero is a value, never a hole', () => {
  // "a hole is never a zero" is the rule this whole module exists to keep.
  assert.deepEqual(holesIn({ app: { dead_files: 0 } }, { app: { dead_files: 'clean' } }), []);
});

test('polish: the four rules a regex can hold', () => {
  const css = `
    .a { transition: all 300ms ease; }
    .b { transition-property: all; }
    .c { transition: opacity var(--duration-fast) var(--ease-out); }
    .d { transition: opacity 200ms cubic-bezier(0.2, 0, 0, 1); }
    .e { animation: rise 0.4s ease-out both; }
    .f { transition-duration: 0s; }
  `;
  const m = polish([{ path: 'src/components/X.astro', text: css }]);
  assert.equal(m.transition_all, 2);
  // .a (300ms), .d (a curve), .e (0.4s); .c is tokens and .f is a zero
  assert.equal(m.motion_hardcoded, 3);
  assert.equal(m.motion_unreduced, 1, 'it animates and nothing reduces');
});

test('polish: the template files are where motion is defined, not hardcoded', () => {
  const base = `@media (prefers-reduced-motion: reduce) { * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; } }`;
  const theme = `:root { --ease-out: cubic-bezier(0.23, 1, 0.32, 1); --duration-press: 150ms; }`;
  const m = polish([
    { path: 'src/styles/base.css', text: base },
    { path: 'src/styles/theme.css', text: theme },
    { path: 'src/pages/index.astro', text: '.x { transition: scale var(--duration-press) var(--ease-out); }' },
  ]);
  assert.deepEqual(m, { transition_all: 0, motion_hardcoded: 0, motion_unreduced: 0, copy_dashes: 0 });
});

test('polish: an app with no motion at all owes nothing to reduced motion', () => {
  assert.equal(polish([{ path: 'src/a.css', text: '.a { color: red; }' }]).motion_unreduced, 0);
});

test('polish: dashes are counted in dictionary values only', () => {
  const m = polish([
    { path: 'src/locales/en.json', text: JSON.stringify({ 'a.b': 'one — two – three', 'c': 'plain' }) },
    { path: 'src/locales/es.json', text: '{ not json' },
    { path: 'src/pages/index.astro', text: '<!-- a comment — with a dash -->' },
  ]);
  assert.equal(m.copy_dashes, 2);
});
