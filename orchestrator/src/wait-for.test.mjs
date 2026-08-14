// The rule that decides whether a failure is the job's fault or a closed door.
// It is worth testing precisely because getting it wrong is invisible: too
// eager and the factory burns its retry budget on a wall, too shy and a real
// error waits until tomorrow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The orchestrator boots a queue on import, so the function is read from source
// rather than imported. Ugly, and better than a test that needs Redis.
const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('function waitFor('), src.indexOf('const worker = new Worker'));
// eslint-disable-next-line no-new-func
const waitFor = new Function(`${body}; return waitFor;`)();

const MINUTE = 60_000;

test('a real error is not a wall', () => {
  for (const msg of ['claude exited 1: TypeError: x is not a function', 'job timed out after 30 minutes', '']) {
    assert.equal(waitFor(msg), null, msg);
  }
});

test('an expired OAuth session needs a human, not patience', () => {
  // Waiting for this one would park the job until tomorrow and change nothing.
  assert.equal(waitFor('claude exited 1: Failed to authenticate: OAuth session expired and could not be refreshed'), null);
});

test('a session limit waits until the stated reset, with margin', () => {
  const wait = waitFor("claude exited 1: You've hit your session limit · resets 6pm (UTC)");
  assert.ok(wait > 0, 'must wait');
  assert.ok(wait <= 24 * 60 * MINUTE + 3 * MINUTE, 'never more than a day');
  assert.ok(wait >= 2 * MINUTE, 'always past the reset, never on it');
});

test('minutes in the reset time are honoured', () => {
  const withMinutes = waitFor("session limit · resets 6:10pm (UTC)");
  const onTheHour = waitFor("session limit · resets 6pm (UTC)");
  assert.ok(Math.abs((withMinutes - onTheHour) - 10 * MINUTE) < 1000,
    'ten past six is ten minutes after six');
});

test('a reset that already passed today means tomorrow, not a negative wait', () => {
  // Whatever the clock says, some hour of the day is always in the past.
  for (const h of ['1am', '11am', '1pm', '11pm']) {
    const wait = waitFor(`session limit · resets ${h} (UTC)`);
    assert.ok(wait > 0, `${h} must be a positive wait`);
  }
});
