#!/usr/bin/env node
// guard.mjs — the PreToolUse guard for Bash tool calls (Brotea hard rules).
//
//   <hook payload as JSON on stdin> | node scripts/guard.mjs
//
// Exit 0 lets the command run. Exit 2 blocks it, and the one line on stderr is
// what the agent reads. There is no third outcome: anything this file cannot
// decide — a payload it cannot parse, a command it cannot read, its own crash —
// is a block named `guard.unavailable`. The harness only blocks on exit 2, so
// scripts/guard-bash.sh, the hook's entry point, turns every other exit code of
// this process into one.
//
// The rules live in scripts/lib/guard.mjs. This file is the plumbing: read the
// payload, ask, and leave a trace.
//
// The trace is an `events` row — `guard.blocked {rule, command_sha}` or
// `guard.unavailable {reason, command_sha}`. The command text never enters it:
// a blocked command is exactly the one most likely to carry a credential, so
// the row holds the rule's name and a sha256 of the command, which is enough to
// tell two blocks of the same command apart from two different ones. When the
// database cannot be reached the same line goes to tmp/guard-events.ndjson, so
// a block is never silent.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPOOL = join(ROOT, 'tmp', 'guard-events.ndjson');

let payload = null;
let command = null;

/** Best effort and bounded: recording a block must never be what lets the command through. */
function record(eventType, data) {
  const row = {
    ...data,
    command_sha: typeof command === 'string' ? createHash('sha256').update(command).digest('hex') : null,
    job_id: process.env.BROTEA_JOB_ID ?? null,
    session_id: typeof payload?.session_id === 'string' ? payload.session_id : null,
  };
  try {
    if (process.env.DATABASE_URL) {
      const body = JSON.stringify(row).replaceAll('$', '\\u0024');   // nothing can close the $j$ quote
      const sql = `INSERT INTO events (actor, event_type, payload) VALUES ('guard', '${eventType}', $j$${body}$j$::jsonb)`;
      const r = spawnSync(join(ROOT, 'scripts/db.sh'), ['-q', '-c', sql], { stdio: 'ignore', timeout: 3000 });
      if (r.status === 0) return;
    }
  } catch { /* fall through to the file */ }
  try {
    mkdirSync(dirname(SPOOL), { recursive: true });
    appendFileSync(SPOOL, `${JSON.stringify({ at: new Date().toISOString(), event_type: eventType, payload: row })}\n`);
  } catch { /* the block itself still happens */ }
}

function stop(eventType, rule, reason, data) {
  record(eventType, data);
  process.stderr.write(`guard BLOCKED (${rule}): ${reason}\n`);
  process.exit(2);
}

const unavailable = (reason, detail) => stop('guard.unavailable', 'guard.unavailable',
  `${detail} — the guard blocks what it cannot check`, { reason });

process.on('uncaughtException', (e) => unavailable('internal', `the guard failed (${e?.message ?? e})`));

try {
  let input;
  try {
    input = readFileSync(0, 'utf8');
  } catch {
    unavailable('payload', 'the hook payload could not be read');
  }
  try {
    payload = JSON.parse(input);
  } catch {
    unavailable('payload', 'the hook payload is not JSON');
  }
  if (payload === null || typeof payload !== 'object') unavailable('payload', 'the hook payload is not an object');

  // The hook is registered for Bash. Asked about another tool it has no rule.
  if (typeof payload.tool_name === 'string' && payload.tool_name !== 'Bash') process.exit(0);

  command = payload.tool_input?.command;
  if (typeof command !== 'string') unavailable('payload', 'the hook payload carries no command');

  const { judge } = await import('./lib/guard.mjs');
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
  const v = judge(command, { cwd });
  if (v.verdict === 'allow') process.exit(0);
  if (v.event === 'guard.unavailable') stop(v.event, v.rule, v.reason, { reason: 'parse' });
  stop('guard.blocked', v.rule, v.reason, { rule: v.rule });
} catch (e) {
  unavailable('internal', `the guard failed (${e?.message ?? e})`);
}
