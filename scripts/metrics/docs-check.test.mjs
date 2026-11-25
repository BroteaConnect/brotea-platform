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
  // Two files that are not documents: each opens with a paragraph that is read
  // as one, and each described a human approval six weeks after D-0001.
  assert.deepEqual(files.filter((f) => !f.endsWith('.md')), ['orchestrator/src/index.js', 'schema.sql'],
    'these two and no other source: this file quotes the refused sentences, and so may any test');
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

test('D-0001: the sentences that still described a human approval are refused', () => {
  // The four texts as they stood until 2026-11-25, each in its own words: the
  // orchestrator's header, its README, docs/platform.md and schema.sql.
  for (const line of [
    '// matching skill. Humans stay in the loop via approvals (bot /approve).',
    "- features.status='approved' (human /approve in Telegram) → /implement-feature",
    '  Pipeline: /idea → new-project; proposed → analyze; /approve → implement.',
    '-- Must be human-approved before being applied; rename to schema.sql on apply.',
  ]) assert.deepEqual([...new Set(decisions(line))], ['D-0001'], line);
  // Each half of the first one is refused by itself.
  assert.deepEqual(decisions('Humans stay in the loop via approvals.'), ['D-0001']);
  assert.deepEqual(decisions('Send /approve 12 in the topic to start the implementation.'), ['D-0001']);
  assert.deepEqual(decisions('| proposed | analyze |/approve| implement |'), ['D-0001'], 'in a table cell');
  // The schema's sentence, said the other ways it can be said.
  assert.deepEqual(decisions('A migration has to be human-approved before it is merged.'), ['D-0001']);
  assert.deepEqual(decisions('Must be approved by a human before being applied.'), ['D-0001']);
});

test('…and the sentences that say it is gone, or name another approval, are not', () => {
  for (const line of [
    // Saying the command is gone, and stating the decision itself.
    '  remain as shortcuts. There is no /approve: the factory is autonomous and',
    'announcements and /status; /approve removed (autonomous flow). Alerts can attach',
    'No change has to be human-approved before it is merged.',
    'Humans are no longer in the loop via approvals.',
    // What the four texts say now.
    '// matching skill. No step waits for a person: a feature reaches `approved`',
    "- features.status='approved' (set by analyze-feature itself: nobody approves",
    '  add-feature); approved, which the analysis sets itself, → implement; a',
    // The rule that stays: an agent does not write the table.
    '- Never write `approvals`. Never read `.env*` or `secrets/`. Never print a',
    '  approved automatically by the factory, no human approval row involved).',
    // Approvals that are real and are not the factory waiting for a person.
    '3. **No real campaign to leads without two things:** the consent campaign',
    '   (CU-15) has run, and the owner has said yes in the project topic (331).',
    '  request WhatsApp approval with a category (`utility` | `marketing`), read',
    '   human-approved legal identity (B1);',
    '`brotea.dev`, then have a human approve the legal identity in them. The Meta',
    '   The legal pages are human-approved before publication.',
    'The client stays in the loop via approvals: a post waits in the calendar for a yes.',
    'Meta keeps a person in the loop with approvals of every template.',
    // A path that ends in the same word, and a route of an app, are another thing altogether.
    'PATCH /api/posts/<id>/approve is the button of the calendar, on a post of the client.',
    'The calendar exposes `/approve` and `/reject` under `/api/posts/<id>`.',
    'The `/approve` endpoint of the calendar takes the id of a post.',
    'see https://example.com/approve for the form',
  ]) assert.deepEqual(decisions(line), [], line);
});

test('a finding names the line, the decision and the reason, and every refusal has a decision', () => {
  const [f] = findings('first line\nFor small changes, commit straight to main.\n');
  assert.equal(f.line, 2);
  assert.equal(f.decision, 'D-0011');
  assert.match(f.why, /pull request/);
  for (const r of REFUSED) assert.match(r.decision, /^D-\d{4}$/);
});
