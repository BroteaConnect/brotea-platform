// The rule that decides whether a failure is the job's fault or a closed door.
// It is worth testing precisely because getting it wrong is invisible: too
// eager and the factory burns its retry budget on a wall, too shy and a real
// error waits until tomorrow. And since a wall now pauses the whole queue, too
// eager also means nothing runs until the "reset".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from './policy.js';

const MINUTE = 60_000;
const at = (iso) => new Date(iso);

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

// The same rule against a clock that stands still. The pause is recorded as an
// instant, and "once" depends on every run that dies on one wall naming the
// same instant: the reset plus the margin, whenever it is asked.
test('every run that hits the same wall is told the same instant', () => {
  const wall = "claude exited 1: You've hit your session limit · resets 6pm (UTC)";
  const until = Date.parse('2026-11-25T18:02:00Z');
  for (const now of ['2026-11-25T12:00:00Z', '2026-11-25T17:00:00Z', '2026-11-25T17:59:59.999Z']) {
    assert.equal(at(now).getTime() + waitFor(wall, at(now)), until, now);
  }
  assert.equal(waitFor(wall, at('2026-11-25T17:00:00Z')), 62 * MINUTE);
});

test('on the stroke of the reset, the next one is a day away', () => {
  const wall = "session limit · resets 6pm (UTC)";
  assert.equal(waitFor(wall, at('2026-11-25T18:00:00Z')), 24 * 60 * MINUTE + 2 * MINUTE);
  assert.equal(waitFor("session limit · resets 12am (UTC)", at('2026-11-25T23:30:00Z')), 32 * MINUTE);
  assert.equal(waitFor("session limit · resets 12pm (UTC)", at('2026-11-25T11:30:00Z')), 32 * MINUTE);
});
