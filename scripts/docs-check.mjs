#!/usr/bin/env node
// docs-check.mjs — do the instructions still say what was decided?
//
//   node scripts/docs-check.mjs            exit 1 naming file, line and decision
//
// The README told whoever read it that a small change could be committed
// straight to main, while CLAUDE.md and the Bash guard said the opposite, and
// the new-project skill created repositories in an organisation that is not
// the factory's. An agent follows the sentence it reads last. So a sentence
// that contradicts a recorded decision is refused here, by name, and stays
// refused: fixing the text once does not stop it from being written again.
//
// What is read: the instructions people and agents act on — README.md,
// CLAUDE.md, every README, the factory's own skills and agents, and docs/.
// What is not: docs/chassis-v2/ and docs/decisions/, which quote these
// sentences to explain why they were retired, docs/build-queue.md and the
// dated bootstrap notes, which are history, and the vendored skills, which are
// somebody else's text (scripts/skills-lock.mjs watches those).
//
// A refusal is data: add a row to REFUSED with the decision that retired the
// sentence. This is the first check of the docs gate of chassis v2 (06
// FR-HMI-04); dead paths and stale versions join it with the doctor.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Sentences a recorded decision retired. `pattern` is tried on each line. */
export const REFUSED = [
  {
    decision: 'D-0011',
    pattern: /\b(commit|commits|committed|push|pushed|pushes)\b[^.\n]{0,40}\b(straight|directly)\s+(to|on|onto)\s+`?(main|master)\b/i,
    allow: /\b(never|not|no|nothing|refus|forbid|block|without|instead of|except)\b/i,
    why: 'every change reaches main through a pull request with green CI, the platform included',
  },
  {
    decision: 'D-0014',
    pattern: /(github\.com[/:]|gh repo (create|clone|view) |repos\/)brotea\//i,
    why: 'the GitHub organisation is BroteaConnect for every repository of the factory',
  },
  {
    decision: 'D-0002',
    pattern: /`guard\.denied`/,
    why: 'a blocked command is the event guard.blocked; one name per event',
  },
];

const READ = [/^README\.md$/, /^CLAUDE\.md$/, /(^|\/)README\.md$/, /^docs\/[^/]+\.md$/, /^\.claude\/agents\/[^/]+\.md$/, /^\.claude\/skills\/[^/]+\/[^/]+\.md$/];
const SKIP = [/^docs\/build-queue\.md$/, /^docs\/bootstrap-/, /^docs\/chassis-v2\//, /^docs\/decisions\//, /^\.agents\//, /node_modules\//];

/** The files of a tree this check reads, as repo-relative paths. */
export function filesToRead(root = ROOT) {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  }).split('\0').filter(Boolean);
  return listed.filter((rel) => {
    if (!READ.some((re) => re.test(rel)) || SKIP.some((re) => re.test(rel))) return false;
    try {
      // A vendored skill is a link into .agents/: somebody else's text.
      const parts = rel.split('/');
      for (let i = 1; i <= parts.length; i++) {
        if (lstatSync(resolve(root, parts.slice(0, i).join('/'))).isSymbolicLink()) return false;
      }
      return true;
    } catch {
      return false;       // listed by git, gone from the working tree
    }
  }).sort();
}

/** Every refused sentence in a text: [{line, decision, why, text}]. */
export function findings(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    for (const r of REFUSED) {
      if (r.pattern.test(line) && !(r.allow && r.allow.test(line))) {
        out.push({ line: i + 1, decision: r.decision, why: r.why, text: line.trim().slice(0, 100) });
      }
    }
  });
  return out;
}

export function check(root = ROOT) {
  const problems = [];
  const files = filesToRead(root);
  for (const rel of files) {
    for (const f of findings(readFileSync(resolve(root, rel), 'utf8'))) problems.push({ file: rel, ...f });
  }
  return { files: files.length, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, problems } = check();
  for (const p of problems) {
    console.error(`✖ ${p.file}:${p.line} contradicts ${p.decision} (${p.why})\n    ${p.text}`);
  }
  if (problems.length) process.exit(1);
  if (!files) { console.error('✖ docs-check read no file: it checked nothing'); process.exit(2); }
  console.log(`docs-check: ${files} files, no sentence contradicts a recorded decision`);
}
