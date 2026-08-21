#!/usr/bin/env node
// brick-sync.mjs — bring every app up to the catalog's current bricks.
//
//   node scripts/brick-sync.mjs --dry-run        what would change, nothing written
//   node scripts/brick-sync.mjs                  one PR per app, merged on green CI
//   node scripts/brick-sync.mjs --slug toby      just that one
//   node scripts/brick-sync.mjs --brick auth     just that brick, everywhere
//   node scripts/brick-sync.mjs --no-merge       leave the PRs open for review
//
// Why this exists. The theme, the i18n runtime and the quality gate each had a
// migration path; the BRICKS — the part that actually ships behaviour — had
// only `brotea add <name> --upgrade`, run by hand, per app. So nothing moved:
// on 2026-08-21 the first fleet-wide measurement of `features_behind` found
// inmobiliaria-crm on auth@1.1.0 with the catalog at 1.3.0, missing an entire
// round of security fixes, and two more apps behind on db and admin-users.
//
// The danger this has that catalog sync does not. `--upgrade` re-copies the
// brick's files over the app's, and an app may have edited one. Overwriting it
// would be silent: the build stays green, the tests stay green, and the change
// someone made by hand is gone.
//
// So before anything is written, each owned file is compared against what the
// brick shipped AT THE VERSION THE LOCKFILE RECORDS, recovered from this repo's
// git history. Three outcomes, and only the first is upgraded:
//
//   clean         every owned file is byte-identical to what the brick shipped
//   blocked       a file differs, and the new version would copy over it
//   unverifiable  that version is not in the factory's history
//
// "Differs" is deliberately not called "edited". It can be a hand edit, and it
// can be an app installed from an earlier tree of the SAME version — f4-canary
// differs from admin-users@1.0.0 because it predates a fix that landed without
// a version bump. Both readings end at the same decision, but only one of them
// is a fact, so only that one is reported.
//
// A blocked brick is REFUSED and its files are named. It is not a case for a
// human to review in a pull request: by the time the PR exists the difference
// is already gone from the diff's "after" side and only a careful reader would
// notice. A blocked brick does not block the others in the same app.
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { featuresBehind } from './metrics/normalize.mjs';
import { shipPr, ghRepo } from './lib/ship-pr.mjs';
import { classifyFiles, applyIdentity } from './lib/brick-drift.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The catalog comes from THIS tree so a change can be tried from a worktree,
// but the clones live only in the factory root — `projects/` is gitignored.
const FACTORY = existsSync(join(ROOT, 'projects'))
  ? ROOT
  : dirname(execFileSync('git', ['-C', ROOT, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim());
const PROJECTS = join(FACTORY, 'projects');
const FEATURES = join(ROOT, 'feature-templates');
const BRANCH = 'chore/brick-sync';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const dryRun = has('--dry-run');
const noMerge = has('--no-merge');
const onlySlug = val('--slug');
const onlyBrick = val('--brick');

const run = (cmd, argv, opts = {}) =>
  execFileSync(cmd, argv, { encoding: 'utf8', stdio: 'pipe', ...opts }).trim();
const git = (repo, ...argv) => run('git', ['-C', repo, ...argv]);
// File CONTENT must never be trimmed. `run` trims, which is right for a status
// or a listing and catastrophic here: every file would lose its trailing
// newline and compare as edited, so the tool would refuse the whole fleet and
// look thorough doing it.
const gitRaw = (repo, ...argv) =>
  execFileSync('git', ['-C', repo, ...argv], { encoding: 'utf8', stdio: 'pipe' });
const quiet = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };
/** Synchronous sleep: this script is a sequence of blocking steps, not a server. */
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

// -- the catalog: what the factory ships today --------------------------------
const catalog = {
  features: Object.fromEntries(readdirSync(FEATURES)
    .map((name) => [name, join(FEATURES, name, 'feature.json')])
    .filter(([, m]) => existsSync(m))
    .map(([name, m]) => [name, readJson(m).version])),
};

// -- history: what a brick shipped at a given version --------------------------

/**
 * The commit whose tree holds the LAST state of `brick` at `version`.
 *
 * Not the commit that set the version: a later commit can change the brick's
 * files without bumping it, and what the app installed is whatever was there
 * when it ran. So this walks back to the bump and then takes the commit just
 * before the NEXT bump — the final tree at that version.
 */
function refFor(brick, version) {
  const manifest = `feature-templates/${brick}/feature.json`;
  const shas = quiet(() => git(ROOT, 'log', '--format=%H', '--', manifest), '');
  const list = String(shas).split('\n').filter(Boolean);
  const versionAt = (sha) => quiet(() => JSON.parse(git(ROOT, 'show', `${sha}:${manifest}`)).version);
  for (let i = 0; i < list.length; i += 1) {
    if (versionAt(list[i]) !== version) continue;
    return i === 0 ? list[i] : `${list[i - 1]}^`;
  }
  return null;
}

/** Every path the brick ships for `stack`, app-relative, as it was at `ref`. */
function ownedAt(ref, brick, stack, family) {
  const owned = new Map();     // app-relative path -> path in the platform repo
  for (const sub of [...new Set(['shared', family, stack])]) {
    const prefix = `feature-templates/${brick}/${sub}/`;
    const listing = quiet(() => git(ROOT, 'ls-tree', '-r', '--name-only', ref, '--', prefix), '');
    // Later directories win, exactly as the composer copies them: a brick may
    // ship an `astro-ssr/` variant of a file it also ships under `astro/`.
    for (const path of String(listing).split('\n').filter(Boolean)) {
      owned.set(path.slice(prefix.length), path);
    }
  }
  return owned;
}

/**
 * Compare an app's copy of each owned file with what the brick shipped at the
 * version the lockfile records, and say what an upgrade would overwrite.
 */
function inspect(repo, lock, brick, have, stack, family) {
  const ref = refFor(brick, have);
  if (!ref) return { verified: false };

  const owned = ownedAt(ref, brick, stack, family);
  const shipsNow = new Set(ownedAt('HEAD', brick, stack, family).keys());
  const project = lock.project ?? {};
  const found = classifyFiles({
    owned,
    shipsNow,
    // The composer substitutes the identity markers on install, so the app's
    // copy is never byte-identical to the source. Substituting the same way is
    // what makes the comparison mean "is this the file we installed".
    shippedAt: (rel) => quiet(() => applyIdentity(gitRaw(ROOT, 'show', `${ref}:${owned.get(rel)}`), project)),
    current: (rel) => quiet(() => readFileSync(join(repo, rel), 'utf8')),
  });
  return { verified: true, ref, ...found };
}

// -- the pass -----------------------------------------------------------------
const projects = readdirSync(PROJECTS)
  .filter((d) => existsSync(join(PROJECTS, d, '.git')) && existsSync(join(PROJECTS, d, 'brotea.json')))
  .filter((d) => !onlySlug || d === onlySlug);

if (!projects.length) { console.error(`no projects${onlySlug ? ` matching '${onlySlug}'` : ''}`); process.exit(1); }

console.log(`· catalog: ${Object.entries(catalog.features).map(([n, v]) => `${n}@${v}`).join(' ')}`);
if (dryRun) console.log('  (dry run)');
console.log('');

const report = [];
for (const slug of projects) {
  const repo = join(PROJECTS, slug);
  const say = (state, detail = '') => {
    report.push({ slug, state, detail });
    console.log(`  ${state.padEnd(11)} ${slug}${detail ? `  ${detail}` : ''}`);
  };

  let lock = readJson(join(repo, 'brotea.json'));
  const behind = featuresBehind(lock, catalog).filter((f) => !onlyBrick || f.name === onlyBrick);
  if (!behind.length) { say('current'); continue; }
  const wanted = behind.map((f) => `${f.name} ${f.have} → ${f.want}`).join(', ');

  // A dirty tree is someone's unfinished work, not something to commit for them.
  if (git(repo, 'status', '--porcelain', '--untracked-files=no')) { say('dirty', `${wanted} — uncommitted changes`); continue; }
  git(repo, 'fetch', '-q', '--prune', 'origin');
  const head = quiet(() => git(repo, 'symbolic-ref', '--short', 'HEAD'), '');
  if (head !== 'main') { say('branched', `on '${head}' — skipped`); continue; }
  git(repo, 'reset', '-q', '--hard', 'origin/main');
  lock = readJson(join(repo, 'brotea.json'));

  const stack = lock.stack;
  const family = quiet(() => readJson(join(ROOT, 'templates', stack, 'stack.json')).family, stack) ?? stack;

  // Safety FIRST: nothing is written for a brick whose files cannot be shown to
  // be untouched. A brick that is blocked does NOT block the others in the same
  // app — f4-canary is behind on both `db` and `admin-users`, and only one of
  // them is unverifiable.
  const blocked = []; const unverified = []; const plan = [];
  for (const f of behind) {
    const found = inspect(repo, lock, f.name, f.have, stack, family);
    if (!found.verified) { unverified.push(`${f.name}@${f.have}`); continue; }
    if (found.lost.length) { blocked.push(`${f.name}: ${found.lost.join(', ')}`); continue; }
    plan.push({ ...f, clean: found.identical.length, absent: found.absent });
  }

  // Reported whether or not anything else in this app moves: a brick nobody is
  // told about is a brick nobody upgrades.
  if (unverified.length) say('unverifiable', `${unverified.join(', ')} — version not in the factory's history`);
  if (blocked.length) say('blocked', blocked.join(' | '));
  if (!plan.length) { if (!unverified.length && !blocked.length) say('current'); continue; }

  const summary = plan.map((f) => `${f.name} ${f.have} → ${f.want}`).join(', ');
  if (dryRun) { say('would-sync', `${summary} (${plan.reduce((n, f) => n + f.clean, 0)} file(s) verified clean)`); continue; }

  // Apply. The composer enforces `requires` ranges itself and dies rather than
  // half-installing, which is why each brick is a separate call.
  try {
    for (const f of plan) run('node', [join(ROOT, 'cli', 'brotea.mjs'), 'add', f.name, '--upgrade', '--app', repo]);
  } catch (e) {
    git(repo, 'checkout', '-q', '--', '.');
    quiet(() => git(repo, 'clean', '-qfd'));
    say('refused', String(e.stderr ?? e.message).split('\n').filter(Boolean).slice(-2).join(' '));
    continue;
  }

  if (!git(repo, 'status', '--porcelain')) { say('no-op', `${summary} changed no files`); continue; }

  const repoName = ghRepo(git, repo);
  if (!repoName) { say('no-remote', 'skipped'); continue; }

  const result = shipPr({
    repo,
    repoName,
    branch: BRANCH,
    title: `chore(bricks): ${summary}`,
    body: `The factory's brick catalog moved on; this app was behind.\n\n`
      + plan.map((f) => `- \`${f.name}\` **${f.have} → ${f.want}**`).join('\n')
      + `\n\nGenerated by \`scripts/brick-sync.mjs\` — no hand edits.\n\n`
      + `Every file these bricks own was compared against what the brick shipped at the version this app `
      + `recorded, recovered from the factory's git history, and all of them were byte-identical: this `
      + `upgrade overwrites no local change. An app with a locally edited file that the new version also `
      + `ships is refused by the tool and never reaches a pull request.`,
    message: `chore(bricks): ${summary}\n\n`
      + `Generated by \`node scripts/brick-sync.mjs\` in the factory. Every owned file was\n`
      + `verified byte-identical to what the brick shipped at the recorded version\n`
      + `before anything was written, so no local edit is lost here.`,
    noMerge,
    run,
    git,
    sleep,
    quiet,
  });
  if (result.state !== 'merged') { say(result.state, `${result.detail} — ${summary}`); continue; }

  // Say it landed only if it landed.
  const after = quiet(() => readJson(join(repo, 'brotea.json')).features, {});
  const stillBehind = plan.filter((f) => after?.[f.name]?.version !== f.want);
  if (stillBehind.length) { say('unverified', `#${result.num} — main still reports ${stillBehind.map((f) => `${f.name}@${after?.[f.name]?.version ?? '?'}`).join(', ')}`); continue; }
  say('merged', `#${result.num} → ${summary}`);
}

console.log('');
const by = (s) => report.filter((r) => r.state === s).length;
// An app can produce two lines (one brick blocked, another synced), so the
// count is of projects seen, never of report rows.
const seen = new Set(report.map((r) => r.slug)).size;
console.log(`${seen} project(s): ${by('merged')} merged, ${by('current')} current, `
  + `${by('would-sync')} would sync, ${by('blocked')} blocked by a file that differs, `
  + `${by('unverifiable')} unverifiable, ${by('red') + by('no-ci')} red, `
  + `${by('dirty') + by('branched') + by('no-remote')} skipped`
  + `${by('refused') ? `, ${by('refused')} refused by the composer` : ''}`);
if (by('red') + by('no-ci') + by('push-failed') + by('unverified') + by('blocked') + by('unverifiable')) process.exit(1);
