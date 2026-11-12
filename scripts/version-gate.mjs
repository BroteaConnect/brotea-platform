#!/usr/bin/env node
// version-gate.mjs — refuse a change that edits something apps install without
// moving the version that describes it.
//
//   node scripts/version-gate.mjs                        against origin/main
//   node scripts/version-gate.mjs --base <ref>           against anything else
//   node scripts/version-gate.mjs --base <a> --head <b>  any past range, without
//                                                        checking anything out
//
// A version is a promise that two copies carrying the same number are the same
// bytes. Two apps in the fleet are blocked from migrating because that promise
// was broken by accident: `auth`'s `callback.astro` and `admin-users`'
// `users.astro` both got the SSR locale fix inside their existing version, so
// every app that had already installed it kept different bytes under the same
// number.
//
// What makes it worth a gate rather than a note is the delay. While a brick sits
// at the head version there is nothing to migrate and `brick-sync` never
// compares, so the damage is invisible. It surfaces on the day the brick is
// bumped for an unrelated reason — both of f4-canary's blocks appeared minutes
// apart, from a bump that touched neither file.
import { execFileSync } from 'node:child_process';
import { unbumped, describeUnbumped, BRICK_CARRIED, BRICK_INSTALLED, TREE_INSTALLED } from './lib/version-gate.mjs';

const args = process.argv.slice(2);
const at = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const base = at('--base', 'origin/main');
const head = at('--head', 'HEAD');

const KINDS = [
  { prefix: 'feature-templates/', manifest: 'feature.json', label: 'brick', installed: BRICK_INSTALLED, carried: BRICK_CARRIED },
  { prefix: 'templates/', manifest: 'stack.json', label: 'template', installed: TREE_INSTALLED },
  { prefix: 'themes/', manifest: 'theme.json', label: 'theme', installed: TREE_INSTALLED },
];

const git = (...argv) => execFileSync('git', argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let mergeBase;
try {
  mergeBase = git('merge-base', base, head).trim();
} catch {
  // A shallow clone has no common ancestor to find. Saying so is the only
  // honest answer: a gate that silently passes because it could not look is
  // worse than one that is not there, since it reports green either way.
  console.error(`✖ cannot find a merge base with ${base} — fetch enough history (actions/checkout needs fetch-depth: 0)`);
  process.exit(2);
}

const changed = git('diff', '--name-only', `${mergeBase}...${head}`).split('\n').filter(Boolean);
const manifestIn = (ref) => (path) => {
  try {
    return JSON.parse(git('show', `${ref}:${path}`));
  } catch {
    return null;
  }
};
const versionIn = (ref) => (path) => manifestIn(ref)(path)?.version ?? null;

const offenders = unbumped({
  changed, kinds: KINDS, versionAt: versionIn(mergeBase), versionNow: versionIn(head),
  manifestAt: manifestIn(mergeBase), manifestNow: manifestIn(head),
});

if (!offenders.length) {
  // Counted with the same rule `unbumped` uses, or the all-clear misreports what
  // it looked at: `feature-templates/README.md` is not a brick, it is a file
  // that happens to live one level above them.
  const units = new Set();
  for (const path of changed) {
    const kind = KINDS.find((k) => path.startsWith(k.prefix));
    if (!kind) continue;
    const rest = path.slice(kind.prefix.length);
    if (rest.includes('/')) units.add(`${kind.prefix}${rest.slice(0, rest.indexOf('/'))}`);
  }
  console.log(units.size
    ? `✓ ${units.size} versioned unit(s) touched, each with a version to match`
    : '✓ nothing versioned was touched');
  process.exit(0);
}

for (const o of offenders) console.error(`✖ ${describeUnbumped(o)}`);
console.error('\n  A version is a promise that two copies with the same number are the same bytes.');
console.error('  An app that already installed this version will keep the old file forever, and');
console.error('  brick-sync will block it the day the version moves for some other reason.');
console.error('  Bump the version, or move the change to a file projects do not install.');
process.exit(1);
