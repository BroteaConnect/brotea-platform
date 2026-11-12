#!/usr/bin/env node
// skills-lock.mjs — are the vendored skills still the ones that were installed?
//
//   node scripts/skills-lock.mjs --check     exit 1 naming every skill that drifted
//   node scripts/skills-lock.mjs --print     the hash of each vendored skill, as computed here
//
// The factory vendors third-party skills under .agents/skills/ (installed with
// the `skills` CLI, symlinked into .claude/skills/). A skill is a prompt the
// agents load and obey, written by somebody else: a line added to one of them
// is an instruction to every agent that reads it. skills-lock.json records the
// hash of each skill as it was installed, and until now nothing compared the
// two — the lock was a record, not a control.
//
// The hash is the one the `skills` CLI writes as `computedHash`: sha256 over
// every file of the skill, sorted by relative path, feeding the path and then
// the bytes. It is reproduced here rather than asked of the CLI so that CI
// installs nothing; the first check is that it reproduces the lock, which it
// does for all the skills vendored today.
//
// What fails the check:
//   · a vendored skill whose files no longer hash to the lock (edited in
//     place, or updated without the lock);
//   · a directory under .agents/skills/ that the lock does not name;
//   · a lock entry with no directory;
//   · a link in .claude/skills/ that leaves .agents/skills/ or points at a
//     skill the lock does not name.
// The factory's own skills are plain directories in .claude/skills/, reviewed
// by pull request like any other file: they are not this file's business.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function filesOf(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '.git' && entry.name !== 'node_modules') filesOf(path, base, out);
    } else if (entry.isFile()) {
      out.push({ path: relative(base, path).split(sep).join('/'), content: readFileSync(path) });
    }
  }
  return out;
}

/** The `computedHash` of a skill directory, as the `skills` CLI computes it. */
export function hashSkill(dir) {
  const hash = createHash('sha256');
  for (const file of filesOf(dir).sort((a, b) => a.path.localeCompare(b.path))) {
    hash.update(file.path);
    hash.update(file.content);
  }
  return hash.digest('hex');
}

/** Every way the vendored skills disagree with the lock; empty when they agree. */
export function verify(root = ROOT) {
  const problems = [];
  const lockPath = join(root, 'skills-lock.json');
  const vendored = join(root, '.agents/skills');
  const linked = join(root, '.claude/skills');
  let lock;
  try {
    lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch (e) {
    return [`skills-lock.json cannot be read: ${e.message}`];
  }
  const skills = lock?.skills;
  if (lock?.version !== 1 || !skills || typeof skills !== 'object') return ['skills-lock.json is not a version 1 lock'];

  for (const [name, entry] of Object.entries(skills)) {
    const dir = join(vendored, name);
    if (!/^[0-9a-f]{64}$/.test(entry?.computedHash ?? '')) { problems.push(`${name}: the lock holds no hash`); continue; }
    if (!existsSync(dir)) { problems.push(`${name}: locked, but .agents/skills/${name} does not exist`); continue; }
    if (hashSkill(dir) !== entry.computedHash) {
      problems.push(`${name}: the files under .agents/skills/${name} are not the ones the lock recorded`);
    }
  }
  if (existsSync(vendored)) {
    for (const entry of readdirSync(vendored, { withFileTypes: true })) {
      if (entry.isDirectory() && !Object.hasOwn(skills, entry.name)) {
        problems.push(`${entry.name}: vendored under .agents/skills/ but not in the lock`);
      }
    }
  }
  if (existsSync(linked)) {
    for (const name of readdirSync(linked)) {
      const path = join(linked, name);
      if (!lstatSync(path).isSymbolicLink()) continue;
      const target = resolve(linked, readlinkSync(path));
      const inside = relative(vendored, target);
      if (inside.startsWith('..') || inside.includes(sep) || !Object.hasOwn(skills, inside)) {
        problems.push(`${name}: .claude/skills/${name} links to something the lock does not name`);
      }
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode === '--print') {
    const vendored = join(ROOT, '.agents/skills');
    for (const name of readdirSync(vendored).sort()) console.log(`${hashSkill(join(vendored, name))}  ${name}`);
  } else if (mode === '--check') {
    const problems = verify();
    for (const p of problems) console.error(`✖ ${p}`);
    if (problems.length) {
      console.error('\nA vendored skill is changed by reinstalling it with the `skills` CLI, which rewrites the lock; never by hand.');
      process.exit(1);
    }
    const n = Object.keys(JSON.parse(readFileSync(join(ROOT, 'skills-lock.json'), 'utf8')).skills).length;
    console.log(`skills-lock: ${n} vendored skills match the lock`);
  } else {
    console.error('usage: skills-lock.mjs --check | --print');
    process.exit(64);
  }
}
