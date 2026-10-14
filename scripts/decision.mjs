#!/usr/bin/env node
// decision.mjs — the decisions CLI, starting with the half that needs no database.
//
//   node scripts/decision.mjs render [--from <backfill.json>]   write docs/decisions/
//   node scripts/decision.mjs render --check                    exit 1 if the mirror is stale
//
// A decision is a row (docs/chassis-v2/04 §1.6: the `decisions` table, with
// `decision_transition()` as its only writer of status). Until that table
// exists, the rows live in a curated backfill file beside this mirror
// (docs/decisions/backfill-2026-10.json) and this command renders one ADR file
// per row plus the README index. The row is canonical; the Markdown is a
// rendered mirror whose header nobody edits by hand: the `rendered:` stamp
// carries the backfill file's content hash, so a hand edit of a header, or a
// row edited without re-rendering, makes `--check` fail with the file's path.
//
// The output is deterministic (no timestamps) so `--check` can be a byte
// comparison and CI can run it without a database. `propose`, `accept`,
// `implement`, `ingest`, `backfill` and the rest of the CLI designed in
// docs/chassis-v2/02 UC-26 land with the table; this file is their home.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const DEFAULT_FROM = 'docs/decisions/backfill-2026-10.json';

const KINDS = ['recommendation', 'design', 'policy', 'rejection'];
const STATUSES = ['proposed', 'accepted', 'rejected', 'deferred', 'implemented', 'verified', 'superseded'];
const KEY = /^D-\d{4}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_MAX = 48;
const WRAP = 78;

function usage(code = 0) {
  const text = readFileSync(new URL(import.meta.url)).toString().split('\n')
    .slice(1).filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/ ?/, '')).join('\n');
  (code ? console.error : console.log)(text);
  process.exit(code);
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : (process.argv[i + 1] ?? null);
}

// ---------- pure: row → text ----------

// The file name: the title lowercased, possessives dropped, non-alphanumerics
// to hyphens, cut on a word boundary at SLUG_MAX, and never ending on a
// function word. Deterministic, so a row renders to the same path every time.
const TAIL_WORDS = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'by', 'for', 'in', 'is', 'its', 'not',
  'of', 'on', 'only', 'or', 'the', 'to', 'with', 'whose']);
export function slugOf(title) {
  const words = title.toLowerCase().replace(/'s\b/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const kept = [];
  for (const w of words) {
    if (kept.length && kept.join('-').length + 1 + w.length > SLUG_MAX) break;
    kept.push(w);
  }
  while (kept.length > 1 && TAIL_WORDS.has(kept[kept.length - 1])) kept.pop();
  return kept.join('-').slice(0, SLUG_MAX);
}

function yaml(value) {
  if (value === null || value === undefined) return '~';
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string' && DATE.test(value)) return value;
  if (typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_:-]*$/.test(value)) return value;
  return JSON.stringify(value);
}

function wrap(text) {
  const out = [];
  for (const para of String(text).split(/\n{2,}/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > WRAP) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    if (line) out.push(line);
    out.push('');
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

function evidenceOf(row) {
  if (row.status === 'rejected') return 'A rejection carries no evidence; the condition that reopens it is in the Decision.';
  if (row.status === 'accepted' || row.status === 'proposed' || row.status === 'deferred') {
    return 'None yet. Evidence (PR urls, event ids, the gate\'s last PASS line) is rendered from `links` once the row reaches `implemented`.';
  }
  const links = row.links ?? {};
  const items = [...(links.prs ?? []).map((p) => `PR ${p}`), ...(links.events ?? []).map((e) => `event ${e}`), ...(links.gates ?? [])];
  return items.length ? items.map((i) => `- ${i}`).join('\n') : 'None recorded.';
}

export function renderAdr(row, meta) {
  const front = {
    key: row.key,
    title: row.title,
    kind: row.kind,
    scope: row.scope,
    plan: row.plan,
    status: row.status,
    proposed_by: row.proposed_by ?? meta.proposed_by,
    decided_by: row.decided_by ?? meta.decided_by,
    decided_at: row.decided_at ?? meta.decided_at,
    owner: row.owner ?? meta.decided_by,
    source: row.source,
    gate: row.gate ?? null,
    review_by: row.review_by ?? null,
    supersedes: row.supersedes ?? null,
    superseded_by: row.superseded_by ?? null,
    links: row.links ?? { prs: [], events: [], gates: [], metrics: [], features: [] },
    inferred: row.inferred ?? false,
    rendered: `${meta.file}@sha256:${meta.hash} ${row.key}`,
  };
  const lines = ['---'];
  for (const [k, v] of Object.entries(front)) {
    lines.push(`${k}: ${k === 'links' ? JSON.stringify(v) : yaml(v)}`);
  }
  lines.push('---', '', `# ${row.key} — ${row.title}`, '');
  const sections = [['Context', row.context], ['Options considered', row.options], ['Recommendation', row.recommendation],
    ['Decision', row.decision], ['Rationale', row.rationale]];
  for (const [title, text] of sections) {
    if (text === undefined || text === null || text === '') continue;
    lines.push(`## ${title}`, '', wrap(text), '');
  }
  lines.push('## Evidence', '', wrap(evidenceOf(row)), '');
  return lines.join('\n');
}

export function renderIndex(rows, meta) {
  const byStatus = {};
  for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  const counts = Object.entries(byStatus).map(([s, n]) => `${n} ${s}`).join(', ');
  const cell = (s) => String(s ?? '—').replace(/\|/g, '\\|');
  const lines = [
    '# Decisions',
    '',
    'One file per decision, rendered by `node scripts/decision.mjs render` from',
    `\`${meta.file}\` — the curated rows that \`decision.mjs backfill\` loads into`,
    'the `decisions` table once it exists (docs/chassis-v2/04 §1.6, UC-26). The row',
    'is canonical and the file is its mirror: edit the row, re-render, and let',
    '`render --check` (CI) prove the two agree. Prose sections may later be edited',
    'in a docs PR and ingested back into the row; the header never is.',
    '',
    `Decided by ${meta.decided_by} on ${meta.decided_at}; ${rows.length} rows (${counts}).`,
    'A `rejection` row is a deliberate non-goal with the condition that reopens it,',
    'so no analyst re-proposes it (D-0015). `review_by` is the date by which an',
    'accepted decision is re-examined; a gate is the command whose PASS flips the',
    'row to `verified` once it is implemented (run by the decision-audit job).',
    '',
    '| Key | Title | Kind | Scope | Status | Gate | Review by |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    lines.push(`| [${r.key}](${meta.fileOf(r)}) | ${cell(r.title)} | ${r.kind} | ${r.scope} | ${r.status} | ${r.gate ? 'yes' : '—'} | ${cell(r.review_by)} |`);
  }
  lines.push('');
  return lines.join('\n');
}

// ---------- validation ----------

function validate(doc) {
  const errors = [];
  if (doc.schema !== 1) errors.push(`schema: expected 1, got ${doc.schema}`);
  if (!Array.isArray(doc.decisions) || !doc.decisions.length) errors.push('decisions: empty');
  for (const f of ['decided_by', 'decided_at']) if (!doc[f]) errors.push(`${f}: missing at the top level`);
  const seen = new Set();
  const slugs = new Map();
  for (const r of doc.decisions ?? []) {
    const at = r.key ?? '(no key)';
    if (!KEY.test(r.key ?? '')) errors.push(`${at}: key must match D-NNNN`);
    if (seen.has(r.key)) errors.push(`${at}: duplicate key`);
    seen.add(r.key);
    if (!KINDS.includes(r.kind)) errors.push(`${at}: kind must be one of ${KINDS.join('|')}`);
    if (!STATUSES.includes(r.status)) errors.push(`${at}: status must be one of ${STATUSES.join('|')}`);
    for (const f of ['title', 'scope', 'plan', 'source', 'context', 'decision', 'rationale']) {
      if (!r[f]) errors.push(`${at}: ${f} is required`);
    }
    if (r.kind === 'rejection' && r.status !== 'rejected') errors.push(`${at}: a rejection row is rejected`);
    if (['accepted', 'deferred'].includes(r.status) && !DATE.test(r.review_by ?? '')) errors.push(`${at}: ${r.status} needs review_by`);
    if (r.review_by && !DATE.test(r.review_by)) errors.push(`${at}: review_by is not a date`);
    if (r.title) {
      const s = slugOf(r.title);
      if (slugs.has(s)) errors.push(`${at}: slug collides with ${slugs.get(s)} (${s})`);
      slugs.set(s, r.key);
    }
  }
  return errors;
}

// ---------- render ----------

function render({ from, check }) {
  const path = join(ROOT, from);
  if (!existsSync(path)) { console.error(`decision: ${from} not found`); process.exit(2); }
  const raw = readFileSync(path);
  const doc = JSON.parse(raw.toString());
  const errors = validate(doc);
  if (errors.length) {
    for (const e of errors) console.error(`${from}: ${e}`);
    process.exit(1);
  }
  const dir = dirname(path);
  const meta = {
    file: basename(path),
    hash: createHash('sha256').update(raw).digest('hex').slice(0, 12),
    decided_by: doc.decided_by,
    decided_at: doc.decided_at,
    proposed_by: doc.proposed_by ?? 'agent',
    fileOf: (r) => `${r.key}-${slugOf(r.title)}.md`,
  };
  const rows = [...doc.decisions].sort((a, b) => a.key.localeCompare(b.key));
  const want = new Map();
  for (const r of rows) want.set(meta.fileOf(r), renderAdr(r, meta));
  want.set('README.md', renderIndex(rows, meta));

  const stale = [];
  for (const [name, text] of want) {
    const p = join(dir, name);
    const have = existsSync(p) ? readFileSync(p, 'utf8') : null;
    if (have !== text) stale.push(name);
    if (!check) { mkdirSync(dir, { recursive: true }); writeFileSync(p, text); }
  }
  const stray = readdirSync(dir).filter((n) => /^D-\d{4}-.*\.md$/.test(n) && !want.has(n));

  const rel = relative(ROOT, dir);
  if (check) {
    for (const n of stale) console.error(`${rel}/${n}: stale, run: node scripts/decision.mjs render --from ${from}`);
    for (const n of stray) console.error(`${rel}/${n}: no row in ${from}`);
    if (stale.length || stray.length) process.exit(1);
    console.log(`decision: ${rel}/ mirrors ${from} (${rows.length} rows)`);
    return;
  }
  console.log(`decision: wrote ${stale.length} of ${want.size} files in ${rel}/ (${rows.length} rows)`);
  for (const n of stray) console.error(`${rel}/${n}: no row in ${from}; delete it or add the row`);
  if (stray.length) process.exit(1);
}

// Entry point only when run as a script; the test imports the pure functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h') usage(0);
  if (cmd === 'render') {
    render({ from: arg('--from') ?? DEFAULT_FROM, check: process.argv.includes('--check') });
  } else {
    console.error(`decision: unknown command "${cmd}" (only render exists until the decisions table does)`);
    usage(1);
  }
}
