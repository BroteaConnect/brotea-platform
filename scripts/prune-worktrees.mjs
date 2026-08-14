#!/usr/bin/env node
// prune-worktrees.mjs — remove the worktrees whose work already landed.
//
//   node scripts/prune-worktrees.mjs          say what would go
//   node scripts/prune-worktrees.mjs --yes    remove them
//
// A feature gets a worktree, and often a second one for its docs. Nothing ever
// removed them: 17 were still on disk when this was written, holding 3.4 GB of
// duplicated `node_modules` for branches merged weeks ago.
//
// Two conditions, both required, because the cost of being wrong is somebody's
// unpushed work:
//
//   1. The branch no longer exists on the remote. The factory squash-merges, so
//      `git branch --merged` reports nothing and cannot be used — but the merge
//      deletes the remote branch, and that IS the signal.
//   2. The worktree is clean: no modified, staged or untracked files.
//
// Anything else is left alone and listed, because a worktree with uncommitted
// work is the one thing here worth more than the disk it occupies.
import { execSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const apply = process.argv.includes('--yes');
const HERE = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
// `projects/` lives in the main checkout, and this tool is usually run from a
// worktree while somebody is mid-change. Follow git back to the real root.
const ROOT = existsSync(join(HERE, 'projects'))
  ? HERE
  : join(execSync('git rev-parse --path-format=absolute --git-common-dir', { cwd: HERE, encoding: 'utf8' }).trim(), '..');
const PROJECTS = join(ROOT, 'projects');
const sh = (cmd, cwd) => execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

if (!existsSync(PROJECTS)) { console.error('no projects/ here — run from the factory root'); process.exit(1); }

let removed = 0;
let kept = 0;

for (const slug of readdirSync(PROJECTS).sort()) {
  const repo = join(PROJECTS, slug);
  if (!existsSync(join(repo, '.git'))) continue;
  try { sh('git fetch -q --prune origin', repo); } catch { /* offline is not fatal */ }

  const lines = sh('git worktree list --porcelain', repo).split('\n\n').slice(1);
  for (const block of lines) {
    const path = (block.match(/^worktree (.+)$/m) || [])[1];
    const branch = (block.match(/^branch refs\/heads\/(.+)$/m) || [])[1];
    if (!path || !branch || !existsSync(path)) continue;

    const dirty = sh('git status --porcelain', path);
    const onRemote = sh(`git ls-remote --heads origin ${branch}`, repo).length > 0;

    if (dirty) {
      console.log(`keep  ${slug}/${path.split('/').pop()} — ${dirty.split('\n').length} uncommitted change(s)`);
      kept++;
      continue;
    }
    if (onRemote) {
      console.log(`keep  ${slug}/${path.split('/').pop()} — ${branch} still open upstream`);
      kept++;
      continue;
    }
    console.log(`${apply ? 'prune' : 'would'} ${slug}/${path.split('/').pop()} — ${branch} was merged and deleted`);
    if (apply) {
      sh(`git worktree remove ${path} --force`, repo);
      try { sh(`git branch -D ${branch}`, repo); } catch { /* already gone */ }
    }
    removed++;
  }
}

console.log(`\n${removed} ${apply ? 'removed' : 'would be removed'}, ${kept} kept`);
if (!apply && removed) console.log('re-run with --yes to remove them');
