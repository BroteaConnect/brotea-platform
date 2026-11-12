// decisions.test.mjs — the decisions mirror renders deterministically from its
// record files and is fresh on the committed tree (CI picks this file up
// through its test glob, so a row edited without `node scripts/decision.mjs
// render` fails here).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { renderAdr, renderIndex, slugOf, validateRecords } from '../decision.mjs';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');

test('slugOf is deterministic, bounded and never ends on a function word', () => {
  assert.equal(slugOf('Drop the approvals table'), 'drop-the-approvals-table');
  assert.equal(slugOf("Custody for any chain component: the factory's own signing key, attestations only"),
    'custody-for-any-chain-component-the-factory-own');
  assert.equal(slugOf('Platform changes reach main only by PR with green CI'),
    'platform-changes-reach-main-only-by-pr');
  for (const t of ['A', 'The', 'x'.repeat(200), 'Ünïcode — dashes & symbols!']) {
    const s = slugOf(t);
    assert.ok(s.length <= 48 && /^[a-z0-9-]*$/.test(s), `${t} → ${s}`);
    assert.equal(slugOf(t), s);
  }
});

const row = {
  key: 'D-0099', title: 'Example: a title with a colon', kind: 'design', scope: 'platform', plan: 'chassis-v2',
  status: 'accepted', source: 'docs/x.md', gate: "grep -q 'a' b.json", review_by: '2027-01-01',
  context: 'Why.', decision: 'What.', rationale: 'Because.',
};
const meta = { file: 'backfill.json', hash: 'abc', decided_by: 'human:owner', decided_at: '2026-10-14', proposed_by: 'agent', fileOf: (r) => `${r.key}-${slugOf(r.title)}.md` };

test('renderAdr carries the header the design names and the prose sections, in order', () => {
  const text = renderAdr(row, meta);
  const header = text.split('---')[1];
  for (const k of ['key', 'title', 'kind', 'scope', 'plan', 'status', 'proposed_by', 'decided_by', 'decided_at', 'owner',
    'source', 'gate', 'review_by', 'supersedes', 'superseded_by', 'links', 'inferred', 'rendered']) {
    assert.match(header, new RegExp(`^${k}: `, 'm'), k);
  }
  assert.match(header, /^rendered: "backfill\.json@sha256:abc D-0099"$/m);
  assert.match(header, /^gate: "grep -q 'a' b\.json"$/m);
  const order = ['# D-0099 — Example', '## Context', 'Why.', '## Decision', 'What.', '## Rationale', 'Because.', '## Evidence'];
  let at = -1;
  for (const s of order) { const i = text.indexOf(s); assert.ok(i > at, s); at = i; }
  assert.equal(renderAdr(row, meta), text);
});

test('renderIndex links every row to its file', () => {
  const text = renderIndex([row], meta);
  assert.match(text, /\| \[D-0099\]\(D-0099-example-a-title-with-a-colon\.md\) \| Example: a title with a colon \| design \| platform \| accepted \| yes \| 2027-01-01 \|/);
});

const proposed = { ...row, key: 'D-0100', title: 'Only a proposal', status: 'proposed', review_by: null };

test('a proposed row has no decider, whatever its record says at the top', () => {
  const text = renderAdr(proposed, meta);
  const header = text.split('---')[1];
  assert.match(header, /^status: proposed$/m);
  assert.match(header, /^decided_by: ~$/m);
  assert.match(header, /^decided_at: ~$/m);
  assert.match(header, /^owner: human:owner$/m);
  assert.match(text, /binds nothing until the owner accepts it/);
});

test('renderIndex names every record with its own counts', () => {
  const text = renderIndex([row, proposed], {
    fileOf: meta.fileOf,
    records: [
      { file: 'backfill.json', decided_by: 'human:owner', decided_at: '2026-10-14', rows: [row] },
      { file: 'record.json', rows: [proposed] },
    ],
  });
  assert.match(text, /^2 rows \(1 accepted, 1 proposed\) in 2 records, one per sitting:$/m);
  assert.match(text, /^- `backfill\.json` — decided by human:owner on 2026-10-14; 1 row \(1 accepted\)\.$/m);
  assert.match(text, /^- `record\.json` — nothing decided yet; 1 row \(1 proposed\)\.$/m);
});

test('validateRecords checks every sitting at once', () => {
  const doc = (decisions, top = { decided_by: 'human:owner', decided_at: '2026-10-14' }) => ({ schema: 1, ...top, decisions });
  assert.deepEqual(validateRecords([{ file: 'a.json', doc: doc([row]) }]), []);
  // A key is unique across sittings, not per file.
  const twice = validateRecords([
    { file: 'a.json', doc: doc([row]) },
    { file: 'b.json', doc: doc([{ ...row, title: 'Another title' }]) },
  ]);
  assert.ok(twice.includes('b.json: D-0099: duplicate key (also in a.json)'), twice.join('\n'));
  // A sitting that only proposes names no decider; one that decides must.
  assert.deepEqual(validateRecords([{ file: 'c.json', doc: doc([proposed], {}) }]), []);
  assert.ok(validateRecords([{ file: 'd.json', doc: doc([row], {}) }]).includes('d.json: decided_by: missing at the top level'));
  // An accepted row without a review date is refused, a proposed one is not.
  assert.ok(validateRecords([{ file: 'e.json', doc: doc([{ ...row, review_by: null }]) }]).includes('e.json: D-0099: accepted needs review_by'));
});

test('docs/decisions/ mirrors its record files on the committed tree', () => {
  const r = spawnSync(process.execPath, ['scripts/decision.mjs', 'render', '--check'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const doc = JSON.parse(readFileSync(`${ROOT}/docs/decisions/backfill-2026-10.json`, 'utf8'));
  assert.ok(doc.decisions.filter((d) => d.kind === 'rejection').length >= 13, 'D-0015: the non-goals are rejection rows');
});
