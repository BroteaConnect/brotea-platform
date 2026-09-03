#!/usr/bin/env node
// fleet-sync.mjs — bring every project up to the factory's current catalogs.
//
//   node scripts/fleet-sync.mjs --dry-run          what would change, nothing written
//   node scripts/fleet-sync.mjs                    one PR per project, merged on green CI
//   node scripts/fleet-sync.mjs --slug toby        just that one
//   node scripts/fleet-sync.mjs --i18n             also re-copy the i18n runtime
//   node scripts/fleet-sync.mjs --theme            also re-generate the theme
//   node scripts/fleet-sync.mjs --template         also re-copy the template's OWNED files
//   node scripts/fleet-sync.mjs --no-merge         leave the PRs open for review
//
// The catalogs (quality gate, i18n runtime, theme) are materialized INSIDE each repo,
// because the gate has to run in a CI where the factory does not exist. That
// buys independence and costs migration: when the catalog moves, ten repos are
// behind and each needs a branch, a PR, green CI and a merge.
//
// Doing that by hand is how a fleet ends up on five different gate versions —
// which is exactly where it was: 1.0.0, 1.1.0 and 1.2.0 all at once, some with
// a workflow whose comments were in the wrong language and whose image check
// assumed nginx.
//
// What it will NOT do, because each of these has cost us something:
//   - touch a repo with uncommitted work (it is someone's unfinished feature)
//   - push to the trunk (every change is a PR, like any other change)
//   - merge on red or missing CI
//   - add devDependencies without updating package-lock.json — `npm ci` fails
//     on a lockfile that disagrees with package.json, and the whole fleet's CI
//     would go red at once
//
// `--theme` re-generates `src/styles/theme.css` from the theme the app already
// has, at the catalog's current version. It is a version migration, never a
// rebrand: an app on `brotea-news` gets `brotea-news` again. It was the last
// catalog with a metric (`theme_behind`) and no way to act on it — nine apps sat
// on brotea@2.0.0 while the catalog was at 2.1.0, and moving one by hand is how
// the gate ended up on five versions at once.
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shipPr, ghRepo } from './lib/ship-pr.mjs';
import { classifyFiles, applyIdentity, provenance } from './lib/brick-drift.mjs';
import { versionsOf, fileAt } from './lib/catalog-history.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The catalogs come from THIS tree (so a change can be tried from a worktree
// before it lands), but the clones live only in the factory root — `projects/`
// is gitignored, so a worktree has no copy of it.
const FACTORY = existsSync(join(ROOT, 'projects'))
  ? ROOT
  : dirname(execFileSync('git', ['-C', ROOT, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim());
const PROJECTS = join(FACTORY, 'projects');
const BRANCH = 'chore/catalog-sync';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const dryRun = has('--dry-run');
const withI18n = has('--i18n');
const withTheme = has('--theme');
const withTemplate = has('--template');
const noMerge = has('--no-merge');
const only = val('--slug');

const run = (cmd, argv, opts = {}) =>
  execFileSync(cmd, argv, { encoding: 'utf8', stdio: 'pipe', ...opts }).trim();
const git = (repo, ...argv) => run('git', ['-C', repo, ...argv]);
// File CONTENT is never trimmed: a trailing newline lost here reads as an edit.
const gitRaw = (argv) => execFileSync('git', ['-C', ROOT, ...argv], { encoding: 'utf8', stdio: 'pipe' });
const quiet = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };
/** Synchronous sleep: this script is a sequence of blocking steps, not a server. */
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// Sorted, so two runs of the same fleet produce comparable reports. Filesystem
// order is arbitrary and made a half-finished sweep look like it had skipped
// repos it simply had not reached yet.
const projects = readdirSync(PROJECTS)
  .filter((d) => existsSync(join(PROJECTS, d, '.git')) && existsSync(join(PROJECTS, d, 'brotea.json')))
  .filter((d) => !only || d === only)
  .sort();

if (!projects.length) { console.error(`no projects to sync${only ? ` matching '${only}'` : ''}`); process.exit(1); }

const gate = JSON.parse(readFileSync(join(ROOT, 'quality', 'gate.json'), 'utf8')).version;
const themeVersion = (name) => quiet(
  () => JSON.parse(readFileSync(join(ROOT, 'themes', name, 'theme.json'), 'utf8')).version,
);
const label = `gate ${gate}${withI18n ? ' + i18n runtime' : ''}${withTheme ? ' + theme' : ''}${withTemplate ? ' + template' : ''}`;

// -- the template's owned files: safe to re-copy, or not ours to touch --------
// `--template` re-copies the files a template keeps OWNING after scaffold
// (stack.json `owned`, today `src/styles/base.css`). Before anything is
// written, each one is compared with what the template shipped at the version
// the lockfile records — recovered from this repo's history — and only a
// byte-identical (or absent) file is overwritten. An app whose lockfile records
// no template at all (every app scaffolded before 2026-08-26) is judged by the
// same bytes against EVERY version the template ever had: a match is
// provenance the tool can prove and `--adopt` records; no match is a hand edit;
// no file at all is an app that never came from this template, left alone.
const templateMeta = (stack) => quiet(() => JSON.parse(readFileSync(join(ROOT, 'templates', stack, 'stack.json'), 'utf8')));
function inspectTemplate(repo, lock) {
  const stack = lock.stack;
  const meta = templateMeta(stack);
  if (!meta) return { state: 'skip', detail: `stack '${stack}' is not in the catalog` };
  const owned = meta.owned ?? [];
  if (!owned.length) return { state: 'skip', detail: `template ${stack} owns no files` };
  const manifest = `templates/${stack}/stack.json`;
  const history = versionsOf((argv) => run('git', ['-C', ROOT, ...argv]), manifest);
  if (!history.length) return { state: 'skip', detail: 'no version history for the template' };
  const project = lock.project ?? {};
  const at = (ref) => classifyFiles({
    owned: new Map(owned.map((rel) => [rel, `templates/${stack}/${rel}`])),
    shipsNow: new Set(owned),
    shippedAt: (rel) => { const t = fileAt(gitRaw, ref, `templates/${stack}/${rel}`); return t === null ? null : applyIdentity(t, project); },
    current: (rel) => quiet(() => readFileSync(join(repo, rel), 'utf8')),
  });
  const recorded = lock.template?.version ?? null;
  if (recorded) {
    if (recorded === meta.version && (lock.template.owned ?? recorded) === meta.version) return { state: 'current' };
    const entry = history.find((h) => h.version === (lock.template.owned ?? recorded));
    if (!entry) return { state: 'template-unverifiable', detail: `template ${stack}@${lock.template.owned ?? recorded} is not in the factory's history` };
    const found = at(entry.ref);
    if (found.lost.length) return { state: 'template-blocked', detail: `${found.lost.join(', ')} differ(s) from what ${stack}@${entry.version} shipped` };
    return { state: 'sync', adopt: null, from: entry.version };
  }
  const byVersion = Object.fromEntries(history.map((h) => [h.version, at(h.ref)]));
  const p = provenance(byVersion);
  if (p.verdict === 'absent') return { state: 'template-absent', detail: `carries none of ${owned.join(', ')} — not scaffolded from ${stack}, left alone` };
  if (p.verdict === 'differs') return { state: 'template-blocked', detail: `${owned.join(', ')} match(es) no version ${stack} ever shipped` };
  return { state: 'sync', adopt: p.version, from: p.version };
}
console.log(`· ${label}${dryRun ? '  (dry run)' : ''}\n`);

const report = [];
for (const slug of projects) {
  const repo = join(PROJECTS, slug);
  const lock = JSON.parse(readFileSync(join(repo, 'brotea.json'), 'utf8'));
  const at = lock.quality?.version ?? '(none)';
  const say = (state, detail = '') => { report.push({ slug, from: at, state, detail }); console.log(`  ${state.padEnd(9)} ${slug}${detail ? `  ${detail}` : ''}`); };

  // A dirty tree is someone's unfinished work, not something to commit for them.
  const dirty = git(repo, 'status', '--porcelain', '--untracked-files=no');
  if (dirty) { say('dirty', 'uncommitted changes — skipped'); continue; }

  // `--prune`: the previous pass's branch was deleted on merge, and without
  // pruning the stale remote-tracking ref makes `--force-with-lease` refuse the
  // next push ("stale info") — the second sweep of the same fleet cannot run.
  git(repo, 'fetch', '-q', '--prune', 'origin');
  const head = quiet(() => git(repo, 'symbolic-ref', '--short', 'HEAD'), '');
  if (head !== 'main') { say('branched', `on '${head}' — skipped`); continue; }
  git(repo, 'reset', '-q', '--hard', 'origin/main');

  // Materialize the catalogs. The CLI writes the files and the lockfile.
  const before = git(repo, 'rev-parse', 'HEAD');
  const out = [run('node', [join(ROOT, 'cli', 'brotea.mjs'), 'quality', 'sync', '--app', repo])];
  if (withI18n) out.push(run('node', [join(ROOT, 'cli', 'brotea.mjs'), 'i18n', 'sync', '--app', repo]));
  // The app's OWN theme, re-generated at the catalog's version. Passing a fixed
  // name here would silently rebrand every app that chose a different one.
  if (withTheme && lock.theme?.name) {
    out.push(run('node', [join(ROOT, 'cli', 'brotea.mjs'), 'theme', lock.theme.name, '--app', repo]));
  }
  // The owned files, only when the app's copies are provably the template's.
  // A refusal here does not stop the gate or the theme from moving in the same
  // PR: it is reported on its own line, and the file stays as it is.
  let templateNote = '';
  if (withTemplate) {
    const t = inspectTemplate(repo, lock);
    if (t.state === 'sync') {
      const argv = [join(ROOT, 'cli', 'brotea.mjs'), 'template', 'sync', '--app', repo];
      if (t.adopt) argv.push('--adopt', t.adopt);
      out.push(run('node', argv));
      templateNote = t.adopt ? `template adopted at ${t.adopt}` : `template owned files from ${t.from}`;
    } else if (t.state !== 'current' && t.state !== 'skip') {
      say(t.state, t.detail);
    }
  }

  if (!git(repo, 'status', '--porcelain')) { say('current', `already on ${at}`); continue; }

  // `npm ci` refuses a lockfile that disagrees with package.json, so a new
  // devDependency without a lockfile update turns the app's CI red — and this
  // script would do it to every repo in one pass.
  if (out.join('\n').includes('+devDeps') && existsSync(join(repo, 'package-lock.json'))) {
    if (dryRun) console.log('           (would refresh package-lock.json)');
    else run('npm', ['install', '--package-lock-only', '--silent', '--no-audit', '--no-fund'], { cwd: repo });
  }

  const changed = git(repo, 'status', '--porcelain').split('\n').length;
  if (dryRun) {
    say('would-sync', `${at} → ${gate}, ${changed} file(s)${templateNote ? `, ${templateNote}` : ''}`);
    git(repo, 'checkout', '-q', '--', '.');
    quiet(() => git(repo, 'clean', '-qfd'));
    continue;
  }

  const repoName = ghRepo(git, repo);
  if (!repoName) { say('no-remote', 'skipped'); continue; }

  const result = shipPr({
    repo,
    repoName,
    branch: BRANCH,
    title: `chore(quality): catalog sync — ${label}`,
    body: `The factory's quality catalog moved to **${gate}**; this repo was on **${at}**.\n\n`
      + (withTheme && lock.theme?.name
        ? `Its theme (\`${lock.theme.name}\`) is re-generated at the catalog's current version — a version migration, not a rebrand.\n\n`
        : '')
      + (templateNote
        ? `The template's owned files (\`src/styles/base.css\`) are re-copied: every one of them was byte-identical to what the template shipped at the recorded version, recovered from the factory's history, so this overwrites no local edit${templateNote.startsWith('template adopted') ? `; the lockfile had no template provenance and it is recorded from that same evidence (${templateNote})` : ''}.\n\n`
        : '')
      + 'The gate is materialized inside the repo because it has to run in a CI where the factory does not '
      + 'exist. Migrating is the other half of that deal, and this branch is generated by '
      + '`scripts/fleet-sync.mjs` — no hand edits.',
    message: `chore(quality): catalog sync — ${label} (gate ${at} → ${gate})

Generated by \`node scripts/fleet-sync.mjs\` in the factory. The gate lives
inside the repo because it must run in a CI where the factory does not exist;
this is the other half of that deal.`,
    noMerge,
    run,
    git,
    sleep,
    quiet,
  });
  if (result.state !== 'merged') { say(result.state, result.detail); continue; }

  // Say it landed only if it landed. Every wrong report this script has made
  // was optimistic, and a migration that lies about being done is worse than
  // one that fails: nobody looks again.
  const after = quiet(() => JSON.parse(readFileSync(join(repo, 'brotea.json'), 'utf8')), {});
  if (after.quality?.version !== gate) {
    say('unverified', `#${result.num} — main still reports gate ${after.quality?.version ?? '(none)'}`);
    continue;
  }
  // The theme is verified too, or `--theme` could report success for a repo
  // whose stylesheet never moved.
  const wantTheme = withTheme && lock.theme?.name ? themeVersion(lock.theme.name) : null;
  if (wantTheme && after.theme?.version !== wantTheme) {
    say('unverified', `#${result.num} — main still reports theme ${after.theme?.version ?? '(none)'}`);
    continue;
  }
  if (templateNote) {
    const want = templateMeta(lock.stack)?.version;
    if (after.template?.owned !== want) {
      say('unverified', `#${result.num} — main still reports template owned files at ${after.template?.owned ?? '(none)'}`);
      continue;
    }
  }
  say('merged', `#${result.num} → ${label}`);
}

console.log('');
const by = (s) => report.filter((r) => r.state === s).length;
// A project can produce two rows (its template refused, its gate synced), so
// the count is of projects seen, never of rows.
const seen = new Set(report.map((r) => r.slug)).size;
console.log(`${seen} project(s): ${by('merged')} merged, ${by('current')} already current, `
  + `${by('would-sync')} would sync, ${by('red') + by('no-ci')} red, `
  + `${by('dirty') + by('branched') + by('no-remote')} skipped`
  + `${by('template-blocked') + by('template-absent') + by('template-unverifiable')
    ? `, template left alone in ${by('template-blocked')} blocked / ${by('template-absent')} absent / ${by('template-unverifiable')} unverifiable`
    : ''}`
  + `${by('push-failed') ? `, ${by('push-failed')} could not be pushed` : ''}`
  + `${by('unverified') ? `, ${by('unverified')} merged but not verified` : ''}`);
if (by('red') + by('no-ci') + by('push-failed') + by('unverified')) process.exit(1);
