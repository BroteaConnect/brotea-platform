// docs-check.test.mjs — the instructions do not contradict the recorded
// decisions, on the committed tree. CI picks this file up through its test
// glob, so a README that says "commit straight to main" again fails here.
//
// An agent follows the sentence it reads last. The README said one thing, and
// CLAUDE.md and the guard said another, for three months.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, filesToRead, findings, REFUSED } from '../docs-check.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const decisions = (text) => findings(text).map((f) => f.decision);

test('the committed tree: no instruction contradicts a recorded decision', () => {
  const { files, problems } = check(ROOT);
  assert.deepEqual(problems, []);
  assert.ok(files > 20, 'it read the docs, the skills and the agents');
  const r = spawnSync(process.execPath, ['scripts/docs-check.mjs'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('it reads the instructions people act on, and not the history or the vendored skills', () => {
  const files = filesToRead(ROOT);
  for (const f of ['README.md', 'CLAUDE.md', 'docs/platform.md', '.claude/skills/new-project/SKILL.md', '.claude/agents/coordinator.md', 'scripts/README.md']) {
    assert.ok(files.includes(f), `${f} is not read`);
  }
  for (const f of files) {
    assert.doesNotMatch(f, /^docs\/(chassis-v2|decisions)\//, 'the design quotes the retired sentences on purpose');
    assert.doesNotMatch(f, /^\.agents\//, 'a vendored skill is somebody else\'s text');
  }
  assert.ok(!files.includes('docs/build-queue.md'), 'the queue is a log of what was true when it was written');
  assert.ok(!files.some((f) => f.startsWith('.claude/skills/animate/')), 'vendored skills are links, not read');
});

test('D-0011: the sentences that sent changes straight to main are refused', () => {
  // The README's own words until 2026-11-12.
  assert.deepEqual(decisions('branch. For small changes, commit straight to `main` and push: CI validates'), ['D-0011']);
  assert.deepEqual(decisions('Small fixes can be pushed directly to main.'), ['D-0011']);
  assert.deepEqual(decisions('Hotfix: commit directly on master, then tell the team.'), ['D-0011']);
});

test('…and the sentences that forbid it are not', () => {
  for (const line of [
    'Never push or `git merge` directly on main',
    'The Bash guard refuses a push to `main` and a `git merge` on it',
    'nothing reaches `main` except through a PR with green CI',
    'Nothing is committed straight to main: every change is a pull request.',
    '- **push to main does auto-deploy**, so the documenter\'s own commit redeploys',
  ]) assert.deepEqual(decisions(line), [], line);
});

test('D-0014: the organisation is BroteaConnect', () => {
  assert.deepEqual(decisions('1. Create the public GitHub repo with gh (`gh repo create brotea/<slug>'), ['D-0014']);
  // Built in two pieces: D-0014's own gate greps the tree for this string.
  assert.deepEqual(decisions(`clone https://${'github.com'}/${'brotea'}/toby`), ['D-0014']);
  for (const line of [
    'gh repo create BroteaConnect/<slug> --public',
    'https://github.com/BroteaConnect/brotea-platform',
    '~/.config/brotea/<name> is where the factory keeps its secrets',
    'POST /api/0/projects/brotea/<slug>/alerts/ with that recipient.',
    'cd /home/ubuntu/brotea/projects/<slug>',
  ]) assert.deepEqual(decisions(line), [], line);
});

test('D-0002: one name per event', () => {
  assert.deepEqual(decisions('block env dumps and emit `guard.denied`'), ['D-0002']);
  assert.deepEqual(decisions('a block is the event `guard.blocked`'), []);
});

test('a finding names the line, the decision and the reason, and every refusal has a decision', () => {
  const [f] = findings('first line\nFor small changes, commit straight to main.\n');
  assert.equal(f.line, 2);
  assert.equal(f.decision, 'D-0011');
  assert.match(f.why, /pull request/);
  for (const r of REFUSED) assert.match(r.decision, /^D-\d{4}$/);
});
