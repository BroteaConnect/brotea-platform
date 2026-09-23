// A job payload carries lead names copied from WhatsApp profiles and web forms,
// and run-jobs.mjs writes it into SQL text. These tests hold the two helpers
// that keep that text inert: a jsonb literal that cannot close its own dollar
// quote, and an event_type that is validated instead of escaped.
//
// The round-trip block asks Postgres itself (a read-only SELECT through
// scripts/db.sh) to parse each literal back; it is skipped where there is no
// DATABASE_URL, as in CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eventType, jsonLit } from '../lib/sql-literal.mjs';

const ATTACKS = [
  '$$j$j$',
  '$j$',
  'x$$j$j$::jsonb); select 1; --',
  "x$j$::jsonb); DELETE FROM events; --",
  '$', '$$', '$j', 'j$', '$$$j$$j$$j$j$j$$',
  'Łukasz 李 🙂 Zoë — Øresund \u00f1',
  'line one\nline two\r\n\ttabbed',
  "it's a \"quote\" and a \\backslash\\ and \\u0024",
  ":'var' :\"var\" :var \\gexec \\! echo hi",
];

const BODY = /^\$j\$([\s\S]*)\$j\$::jsonb$/;

test('the literal body never contains a $, whatever the payload', () => {
  for (const s of ATTACKS) {
    for (const o of [s, { name: s }, { [s]: [s, { s }] }]) {
      const lit = jsonLit(o);
      const m = BODY.exec(lit);
      assert.ok(m, `not a $j$…$j$::jsonb literal: ${lit}`);
      assert.equal(m[1].includes('$'), false, `a $ leaked into the body: ${lit}`);
    }
  }
});

test('the body is still the JSON of the value ($ written as \\u0024)', () => {
  for (const s of ATTACKS) {
    const o = { name: s, n: 14, ok: true, none: null };
    assert.deepEqual(JSON.parse(BODY.exec(jsonLit(o))[1]), o);
  }
});

test('a value JSON cannot represent is refused, not written as "undefined"', () => {
  assert.throws(() => jsonLit(undefined), TypeError);
  assert.throws(() => jsonLit(() => 1), TypeError);
});

test('an event type is dotted lower-case segments or a throw', () => {
  for (const ok of ['scheduled_job.ran', 'scheduled_job.failed', 'lead.consent_requested',
    'metrics.fleet_measured', 'project.daily_digest', 'a.b.c', 'e5.gate_1']) {
    assert.equal(eventType(ok), ok);
  }
  for (const bad of ['', 'ran', 'lead.', '.lead', 'lead..x', 'Lead.Sent', 'lead.sent ',
    "lead.x', '{}'::jsonb); --", 'lead.x;drop', 'lead-x.y', 'lead.x\n', null, undefined, 42, {}]) {
    assert.throws(() => eventType(bad), /invalid event type/, `accepted ${JSON.stringify(bad)}`);
  }
});

const DB_SH = join(fileURLToPath(new URL('../..', import.meta.url)), 'scripts', 'db.sh');

test('Postgres parses each literal back to exactly the original object (read-only)', {
  skip: process.env.DATABASE_URL ? false : 'no DATABASE_URL (CI)',
}, () => {
  for (const s of ATTACKS) {
    const o = { name: s, nested: { [s]: [s] }, n: 14 };
    const out = execFileSync(DB_SH, ['-Aqt', '-v', 'ON_ERROR_STOP=1', '-c', `SELECT ${jsonLit(o)}`], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    // one statement, one row: an injected second statement would print more
    const lines = out.split('\n').filter(Boolean);
    assert.equal(lines.length, 1, `expected one row for ${JSON.stringify(s)}, got: ${out}`);
    assert.deepEqual(JSON.parse(lines[0]), o);
  }
});
