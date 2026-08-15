#!/usr/bin/env node
// fleet-sync.mjs — bring every project up to the factory's current catalogs.
//
//   node scripts/fleet-sync.mjs --dry-run          what would change, nothing written
//   node scripts/fleet-sync.mjs                    one PR per project, merged on green CI
//   node scripts/fleet-sync.mjs --slug toby        just that one
//   node scripts/fleet-sync.mjs --i18n             also re-copy the i18n runtime
//   node scripts/fleet-sync.mjs --no-merge         leave the PRs open for review
//
// The catalogs (quality gate, i18n runtime) are materialized INSIDE each repo,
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
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const noMerge = has('--no-merge');
const only = val('--slug');

const run = (cmd, argv, opts = {}) =>
  execFileSync(cmd, argv, { encoding: 'utf8', stdio: 'pipe', ...opts }).trim();
const git = (repo, ...argv) => run('git', ['-C', repo, ...argv]);
const quiet = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };
/** Synchronous sleep: this script is a sequence of blocking steps, not a server. */
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** The GitHub repo a project pushes to, as owner/name. */
function ghRepo(repo) {
  const url = quiet(() => git(repo, 'remote', 'get-url', 'origin'), '');
  const m = String(url).match(/[:/]([^/:]+\/[^/]+?)(\.git)?$/);
  return m ? m[1] : null;
}

const projects = readdirSync(PROJECTS)
  .filter((d) => existsSync(join(PROJECTS, d, '.git')) && existsSync(join(PROJECTS, d, 'brotea.json')))
  .filter((d) => !only || d === only);

if (!projects.length) { console.error(`no projects to sync${only ? ` matching '${only}'` : ''}`); process.exit(1); }

const gate = JSON.parse(readFileSync(join(ROOT, 'quality', 'gate.json'), 'utf8')).version;
console.log(`· gate ${gate}${withI18n ? ' + i18n runtime' : ''}${dryRun ? '  (dry run)' : ''}\n`);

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
    say('would-sync', `${at} → ${gate}, ${changed} file(s)`);
    git(repo, 'checkout', '-q', '--', '.');
    quiet(() => git(repo, 'clean', '-qfd'));
    continue;
  }

  const repoName = ghRepo(repo);
  if (!repoName) { say('no-remote', 'skipped'); continue; }

  quiet(() => git(repo, 'branch', '-D', BRANCH));
  git(repo, 'checkout', '-q', '-b', BRANCH);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', `chore(quality): catalog sync — gate ${at} → ${gate}

Generated by \`node scripts/fleet-sync.mjs\` in the factory. The gate lives
inside the repo because it has to run in a CI where the factory does not exist;
this is the other half of that deal.`);
  try {
    git(repo, 'push', '-q', '-u', 'origin', BRANCH, '--force-with-lease');
  } catch (e) {
    // One repo that cannot be pushed is one repo behind, not a fleet migration
    // abandoned half-way: the rest of the pass still runs and the summary says
    // which one needs a look.
    git(repo, 'checkout', '-q', 'main');
    say('push-failed', String(e.stderr ?? e.message).split('\n').filter(Boolean).pop() ?? '');
    continue;
  }

  // OPEN pull requests only. `gh pr view <branch>` happily returns the branch's
  // last MERGED pull request, so the second sweep of the same fleet found the
  // first sweep's #14, watched its long-finished checks, "merged" it again and
  // reported ten successes while nothing had been proposed at all.
  const existing = quiet(() => run('gh', ['pr', 'list', '--repo', repoName, '--head', BRANCH,
    '--state', 'open', '--json', 'number', '-q', '.[0].number']));
  const pr = existing || run('gh', ['pr', 'create', '--repo', repoName, '--base', 'main', '--head', BRANCH,
    '--title', `chore(quality): catalog sync — gate ${gate}`,
    '--body', `The factory's quality catalog moved to **${gate}**; this repo was on **${at}**.\n\n`
      + 'The gate is materialized inside the repo because it has to run in a CI where the factory does not '
      + 'exist. Migrating is the other half of that deal, and this branch is generated by '
      + '`scripts/fleet-sync.mjs` — no hand edits.']).split('\n').pop();
  const num = String(pr).match(/(\d+)\s*$/)?.[1] ?? pr;

  git(repo, 'checkout', '-q', 'main');

  if (noMerge) { say('pr-open', `#${num}`); continue; }

  // Green CI is the one hard gate, and reading it has two traps.
  //
  // GitHub registers a PR's checks a moment AFTER the push, so `--watch` right
  // away answers "no checks reported" and exits non-zero — which reads exactly
  // like a failure. The first pass of this script called ten PRs red while all
  // ten were green minutes later. So the checks are waited FOR before being
  // waited ON.
  //
  // And `gh pr checks` exits non-zero while anything is pending or failing, so
  // its OUTPUT is what gets read, never the exit code of a chained `&&` — that
  // is how a red PR got merged on 2026-08-13.
  const checksOf = () => {
    try { return run('gh', ['pr', 'checks', num, '--repo', repoName]); }
    catch (e) { return String(e.stdout ?? ''); }
  };
  let checks = '';
  for (let i = 0; i < 30 && !/\b(pass|fail|pending)\b/.test(checks); i += 1) {
    checks = checksOf();
    if (!/\b(pass|fail|pending)\b/.test(checks)) sleep(10_000);
  }
  if (!checks) { say('no-ci', `#${num} — no checks appeared, left open`); continue; }
  try { checks = run('gh', ['pr', 'checks', num, '--repo', repoName, '--watch', '--interval', '20']); }
  catch (e) { checks = String(e.stdout ?? '') || checks; }
  if (!checks || /\bfail\b/.test(checks)) {
    say('red', `#${num} — left open: ${checks.split('\n').filter(Boolean).pop() ?? 'no checks reported'}`);
    continue;
  }

  run('gh', ['pr', 'merge', num, '--repo', repoName, '--squash', '--delete-branch']);
  git(repo, 'pull', '-q', '--ff-only');

  // Say it landed only if it landed. Every wrong report this script has made
  // was optimistic, and a migration that lies about being done is worse than
  // one that fails: nobody looks again.
  const landed = quiet(() => JSON.parse(readFileSync(join(repo, 'brotea.json'), 'utf8')).quality?.version);
  if (landed !== gate) { say('unverified', `#${num} — main still reports gate ${landed ?? '(none)'}`); continue; }
  say('merged', `#${num} → gate ${gate}`);
}

console.log('');
const by = (s) => report.filter((r) => r.state === s).length;
console.log(`${report.length} project(s): ${by('merged')} merged, ${by('current')} already current, `
  + `${by('would-sync')} would sync, ${by('red') + by('no-ci')} red, `
  + `${by('dirty') + by('branched') + by('no-remote')} skipped`
  + `${by('push-failed') ? `, ${by('push-failed')} could not be pushed` : ''}`
  + `${by('unverified') ? `, ${by('unverified')} merged but not verified` : ''}`);
if (by('red') + by('no-ci') + by('push-failed') + by('unverified')) process.exit(1);
