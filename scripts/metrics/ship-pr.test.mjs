// The check-reading in ship-pr.mjs is where every wrong report this fleet
// tooling has made came from, and until now nothing tested it. Each case below
// is a run that actually happened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readChecks, ghRepo } from '../lib/ship-pr.mjs';

/** A checksOf() that returns a scripted sequence, then repeats the last line. */
const scripted = (...answers) => {
  let i = 0;
  return () => answers[Math.min(i++, answers.length - 1)];
};
const noSleep = () => {};

test('checks that have not registered yet are not a failure', () => {
  // The first pass of fleet-sync called ten GREEN pull requests red, because
  // GitHub registers a PR's checks a moment after the push and `gh pr checks`
  // answers "no checks reported" and exits non-zero until it does.
  const r = readChecks({
    checksOf: scripted('', 'no checks reported on the ... branch', 'platform\tpass\t1m0s'),
    watch: () => 'platform\tpass\t1m0s',
    sleep: noSleep,
  });
  assert.equal(r.state, 'green');
});

test('a genuinely failing check is red', () => {
  const r = readChecks({
    checksOf: scripted('platform\tfail\t2m0s'),
    watch: () => 'platform\tfail\t2m0s',
    sleep: noSleep,
  });
  assert.equal(r.state, 'red');
});

test('pending resolves through the watch, and the watch has the last word', () => {
  // `gh pr checks` exits non-zero while anything is pending, so its OUTPUT is
  // read and never the exit code. A pending-then-failing run must come out red.
  const r = readChecks({
    checksOf: scripted('platform\tpending\t0s'),
    watch: () => 'platform\tfail\t3m0s',
    sleep: noSleep,
  });
  assert.equal(r.state, 'red');
});

test('checks that never appear are "none", not green', () => {
  // Reporting green here would merge a PR whose CI never ran — the exact
  // failure the "never merge on missing CI" rule exists to stop.
  const r = readChecks({ checksOf: scripted(''), watch: () => '', sleep: noSleep, tries: 3 });
  assert.equal(r.state, 'none');
});

test('a watch that returns nothing falls back to what was already read', () => {
  // `gh pr checks --watch` throws with empty stdout when the terminal is not a
  // TTY; the already-registered result is still the truth.
  const r = readChecks({
    checksOf: scripted('platform\tpass\t1m0s'),
    watch: () => '',
    sleep: noSleep,
  });
  assert.equal(r.state, 'green');
});

test('it stops waiting as soon as the checks register', () => {
  let calls = 0;
  readChecks({
    checksOf: () => { calls += 1; return 'platform\tpass\t1m0s'; },
    watch: () => 'platform\tpass\t1m0s',
    sleep: noSleep,
    tries: 30,
  });
  assert.equal(calls, 1, 'a registered check must not be polled thirty times');
});

test('ghRepo reads both remote spellings, and refuses to guess', () => {
  const git = (url) => () => url;
  assert.equal(ghRepo(git('git@github.com:BroteaConnect/toby.git'), '.'), 'BroteaConnect/toby');
  assert.equal(ghRepo(git('https://github.com/BroteaConnect/brotea-platform.git'), '.'), 'BroteaConnect/brotea-platform');
  assert.equal(ghRepo(git('https://github.com/BroteaConnect/toby'), '.'), 'BroteaConnect/toby');
  assert.equal(ghRepo(() => { throw new Error('no remote'); }, '.'), null);
});
