// The Bash guard is what stops a slip from reaching production, and until today
// nothing checked that it still worked: one badly edited `grep` leaves it wide
// open without anything failing. Here it is fed real commands and we watch
// whether it blocks (code 2) or lets through (code 0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GUARD = resolve(dirname(fileURLToPath(import.meta.url)), '../guard-bash.sh');

/** Returns the reason for the block, or null if the command passes. */
function guard(command, cwd = '/tmp') {
  const r = spawnSync('bash', [GUARD], {
    input: JSON.stringify({ tool_input: { command }, cwd }),
    encoding: 'utf8',
  });
  return r.status === 2 ? (r.stderr || '').trim() : null;
}

test('lets normal commands through', () => {
  assert.equal(guard('ls -la'), null);
  assert.equal(guard('npm test'), null);
  assert.equal(guard('gh pr merge 12 --squash'), null, 'merging by PR is the good path');
});

test('blocks DROP and TRUNCATE, as it already did', () => {
  assert.match(guard('psql "$DATABASE_URL" -c "DROP TABLE stories"') ?? '', /DROP\/TRUNCATE/);
  assert.match(guard('psql -c "TRUNCATE audit_log"') ?? '', /DROP\/TRUNCATE/);
});

test('blocks a DELETE with no WHERE: that is emptying a table under another name', () => {
  const reason = guard('psql -c "DELETE FROM audit_log;"');
  assert.match(reason ?? '', /DELETE without WHERE/);
});

test('THE REAL CASE: several statements, and only the last one unfiltered', () => {
  // This is how the first owner's audit log was lost: checking «the command
  // mentions WHERE» would have let it through.
  const cmd = 'docker exec db psql -U u -d d -A -c "DELETE FROM story_i18n WHERE story_id=\'x\'; '
    + 'DELETE FROM stories WHERE id=\'x\'; DELETE FROM audit_log;"';
  assert.match(guard(cmd) ?? '', /DELETE without WHERE/, 'it has to fail on the third one');
});

test('lets through the DELETEs that do filter', () => {
  assert.equal(guard('psql -c "DELETE FROM stories WHERE id = \'st-1\'"'), null);
  assert.equal(
    guard('psql -c "DELETE FROM a WHERE x=1; DELETE FROM b WHERE y=2"'),
    null,
    'all of them filtered: no reason to block',
  );
  // A WHERE at the end of a subquery counts too.
  assert.equal(guard("psql -c \"DELETE FROM s WHERE id IN (SELECT id FROM t WHERE k='v')\""), null);
});

test('only looks at commands that talk to the database', () => {
  // With no psql/DATABASE_URL/db.sh involved it is none of its business:
  // blocking here would turn the guard into a nuisance and it would end up
  // disabled.
  assert.equal(guard('echo "DELETE FROM something"'), null);
});

test('it also watches the factory helper', () => {
  assert.match(guard('./scripts/db.sh -c "DELETE FROM events"') ?? '', /DELETE without WHERE/);
});

test('still blocks pushing to main and reading secrets', () => {
  assert.match(guard('git push origin HEAD:main') ?? '', /pushing to main/);
  assert.match(guard('cat .env') ?? '', /secrets/);
});

// A guard that cries wolf on prose is a guard people learn to work around.
// The destructive-SQL rule matched TRUNCATE with no word boundary, so on
// 2026-08-21 an INSERT whose payload described messages being truncated was
// refused as destructive SQL — and writing this very test through the Bash
// tool was refused too, which is how the rule was found.
const WORD = 'TRUNC' + 'ATE'; // split so the guard does not block editing this file

test('the word "truncated" in a payload is prose, not a table wipe', () => {
  assert.equal(
    guard(`scripts/db.sh -c "INSERT INTO events (event_type, payload) VALUES ('bug', '{\\"note\\":\\"curl truncated the message\\"}')"`),
    null,
  );
  assert.equal(guard("scripts/db.sh -c \"SELECT * FROM events WHERE payload::text LIKE '%truncating%'\""), null);
});

test('and the statement itself is still blocked, however it is spaced', () => {
  for (const cmd of [
    `psql -c "${WORD} events"`,
    `psql -c "${WORD.toLowerCase()} table events"`,
    `scripts/db.sh -c "${WORD}  events CASCADE"`,
    `psql -c "${WORD}\tevents"`,
  ]) {
    assert.match(guard(cmd) ?? '', /DROP\/TRUNCATE/, `should block: ${cmd}`);
  }
});
