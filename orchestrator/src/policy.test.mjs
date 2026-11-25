// What a session limit does to the queue, and what a real failure still does.
//
// A limit used to multiply work: every failed attempt added a delayed copy of
// the job, BullMQ retried the original anyway, and the scanner queued it again
// once it was gone. One waiting feature through one hour of limit was 49
// launches of `claude -p` and 49 copies. These tests hold the opposite: a limit
// adds nothing, pauses the queue once, and costs the job none of its attempts.
//
// The queue is a fake, because platform CI has no Redis. It is not a guess: it
// encodes what BullMQ 5.80.2 does (the version the lockfile resolves), as read
// from its source and then watched against a real Redis with this same policy.
//
//   classes/worker.js, handleFailed:
//     - a thrown DelayedError returns early: no moveToFailed, no `failed`
//       event, and no next job fetched while the worker is paused;
//     - any other error goes to job.moveToFailed and THEN `failed` is emitted,
//       on every attempt and not only the last.
//   classes/job.js, moveToFailed: retried while attemptsMade + 1 < attempts,
//     after delay * 2^attemptsMade; removed otherwise (removeOnFail). Either
//     way attemptsMade goes up by one.
//   classes/job.js, moveToDelayed: called with `skipAttempt`, so attemptsMade
//     does not move; it needs the lock token the processor was handed.
//   classes/queue.js, add: an id that already exists is not added again.
//   classes/job.js, promote: a delayed job becomes due at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPolicy, JOB_OPTIONS } from './policy.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const ms = (iso) => Date.parse(iso);

const WALL = "claude exited 1: You've hit your session limit · resets 6pm (UTC)";
const FAULT = 'claude exited 1: TypeError: x is not a function';
const OAUTH = 'claude exited 1: Failed to authenticate: OAuth session expired and could not be refreshed';
const FIVE_PM = '2026-11-25T17:00:00Z';
const AFTER_RESET = '2026-11-25T18:02:00.000Z'; // "resets 6pm" plus the two minutes of margin

/** Stands in for BullMQ's own class. The name is what the worker goes by. */
class DelayedError extends Error {
  constructor() {
    super('bullmq:movedToDelayed');
    this.name = 'DelayedError';
  }
}

/** The `events` table: append-only, ids only ever grow. */
function fakeLedger() {
  const rows = [];
  const ledger = {
    rows,
    refuse: new Set(), // event types the database will not take right now
    async log(type, payload) {
      if (ledger.refuse.has(type)) throw new Error('connection terminated unexpectedly');
      rows.push({ id: rows.length + 1, type, payload });
      return rows.length;
    },
    of: (type) => rows.filter((row) => row.type === type),
    /** What latestPauseEvent() of index.js selects. */
    async latestPause() {
      const row = rows.findLast((r) => r.type === 'queue.paused' || r.type === 'queue.resumed');
      return row ? { id: row.id, type: row.type, until: Date.parse(row.payload.until) } : null;
    },
  };
  return ledger;
}

/** The slice of BullMQ described at the top of this file. */
function fakeBull(clock) {
  const jobs = new Map();
  let generated = 0;
  let locks = 0;
  const bull = {
    jobs,
    created: 0, // jobs that came to exist, whoever added them
    failedEvents: 0, // times the worker emitted `failed`
    worker: { started: false, paused: false },
    policy: null,
    queue: {
      async add(name, data, opts = {}) {
        const id = opts.jobId ?? String(++generated);
        if (jobs.has(id)) return jobs.get(id);
        bull.created += 1;
        const job = {
          id,
          name,
          data,
          opts,
          attemptsMade: 0,
          state: 'waiting',
          dueAt: clock.now() + (opts.delay ?? 0),
          token: null,
          async moveToDelayed(timestamp, token) {
            assert.equal(job.state, 'active', 'only the active job can be moved to delayed');
            assert.equal(token, job.token, 'moveToDelayed needs the lock token the processor was handed');
            job.state = 'delayed';
            job.dueAt = timestamp;
          },
        };
        jobs.set(id, job);
        return job;
      },
      async getJob(id) {
        return jobs.get(id);
      },
    },
    /** One job through the processor, the way the worker settles it. */
    async run(job) {
      job.state = 'active';
      job.token = `lock-${++locks}`;
      try {
        await bull.policy.runJob(job, job.token);
        jobs.delete(job.id); // removeOnComplete
      } catch (err) {
        if (err.name === 'DelayedError') {
          assert.equal(job.state, 'delayed', 'DelayedError is for a job that was moved to delayed first');
          return;
        }
        if (job.attemptsMade + 1 < job.opts.attempts) {
          job.state = 'delayed';
          job.dueAt = clock.now() + 2 ** job.attemptsMade * job.opts.backoff.delay;
        } else {
          jobs.delete(job.id); // removeOnFail
        }
        job.attemptsMade += 1;
        bull.failedEvents += 1;
        await bull.policy.onFailed(job, err);
      }
    },
    /** The worker loop: every job that is due, unless it is paused or was never started. */
    async work() {
      for (let turns = 0; turns < 50; turns += 1) {
        if (!bull.worker.started || bull.worker.paused) return;
        const due = [...jobs.values()].find((job) => job.state !== 'active' && job.dueAt <= clock.now());
        if (!due) return;
        await bull.run(due);
      }
      assert.fail('the worker never ran out of due jobs: something keeps waking them');
    },
    /** A run that happens although nothing should start it: a race, a second worker. */
    force: (id) => bull.run(jobs.get(id)),
    /** releaseParked() of index.js: promote every delayed job. */
    async promoteDelayed() {
      for (const job of jobs.values()) {
        if (job.state === 'delayed') job.dueAt = clock.now();
      }
    },
  };
  return bull;
}

/**
 * A service over a database and a queue. `boot()` is the service starting:
 * fresh memory and a worker that has not taken a job yet, over the same ledger
 * and the same queue — which is all a restart leaves behind.
 */
function world({ at = FIVE_PM, claude }) {
  let time = ms(at);
  const clock = { now: () => time, advance: (by) => { time += by; }, set: (iso) => { time = ms(iso); } };
  const ledger = fakeLedger();
  const bull = fakeBull(clock);
  const w = {
    clock, ledger, bull, alerts: [], launches: [],
    latestPause: ledger.latestPause,
    releaseParked: bull.promoteDelayed,
  };
  w.boot = () => {
    bull.worker = { started: false, paused: false };
    w.policy = createPolicy({
      queue: bull.queue,
      pauseWorker: () => { bull.worker.paused = true; },
      resumeWorker: () => { bull.worker.paused = false; bull.worker.started = true; },
      releaseParked: () => w.releaseParked(),
      runClaude: async (prompt) => {
        w.launches.push(new Date(clock.now()).toISOString());
        return claude(prompt, w);
      },
      logEvent: ledger.log,
      latestPauseEvent: () => w.latestPause(),
      isBlocked: (id) => ledger.of('job.blocked').some((row) => row.payload.job_id === id),
      alert: async (message) => { w.alerts.push(message); },
      DelayedError,
      now: clock.now,
      log: () => {},
    });
    bull.policy = w.policy;
  };
  w.boot();
  return w;
}

/** scan() of index.js, with the database reduced to a list of features. */
async function scan(w, features) {
  if (await w.policy.syncPause()) return;
  for (const feature of features) {
    if (feature.status !== 'proposed') continue;
    await w.policy.enqueue(`analyze-${feature.id}`, 'analyze-feature',
      `/analyze-feature ${feature.id}`, { feature_id: feature.id });
  }
}

/** Let time pass a second at a time: the scanner every 15 s, the worker whenever something is due. */
async function live(w, features, until) {
  while (w.clock.now() < ms(until)) {
    if (w.clock.now() % (15 * SECOND) === 0) await scan(w, features);
    await w.bull.work();
    w.clock.advance(SECOND);
  }
}

const always = (message) => async () => { throw new Error(message); };
const inOrder = (...steps) => async (prompt, w) => {
  const step = steps[w.launches.length - 1] ?? 'done';
  if (step === 'done') return 'done';
  throw new Error(step);
};
const attemptsStarted = (w) => w.ledger.of('job.started').map((row) => row.payload.attempt);

test('N limit failures in a row add no job and pause the queue once', async () => {
  const N = 6;
  const w = world({ claude: always(WALL) });
  await scan(w, [{ id: 7, status: 'proposed' }]);
  assert.equal(w.bull.created, 1, 'the scanner queued the feature');

  // Whatever keeps starting it — retries, a race, a second worker — every run
  // dies on the same wall.
  for (let i = 0; i < N; i += 1) {
    await w.bull.force('analyze-7');
    w.clock.advance(5 * MINUTE);
  }

  assert.equal(w.launches.length, N);
  assert.equal(w.bull.created, 1, 'no copy: the queue holds what the scanner put there');
  assert.deepEqual([...w.bull.jobs.keys()], ['analyze-7'], 'the same job, under the same id');
  const job = w.bull.jobs.get('analyze-7');
  assert.equal(job.attemptsMade, 0, 'a wall spends none of the three attempts');
  assert.equal(job.state, 'delayed');
  assert.equal(new Date(job.dueAt).toISOString(), AFTER_RESET, 'parked until the reset');

  assert.equal(w.ledger.of('queue.paused').length, 1, 'exactly one pause');
  const [paused] = w.ledger.of('queue.paused');
  assert.equal(paused.payload.until, AFTER_RESET);
  assert.match(paused.payload.reason, /session limit/);
  assert.equal(paused.payload.job_id, 'analyze-7');
  assert.equal(w.ledger.of('job.deferred').length, N, 'each run that hit the wall says so');
  assert.equal(w.bull.failedEvents, 0, 'a wall is not a failure');
  assert.equal(w.ledger.of('job.failed').length, 0);
  assert.equal(w.ledger.of('job.blocked').length, 0);
  assert.deepEqual(w.alerts, []);
  assert.equal(w.bull.worker.paused, true);
  assert.equal(w.policy.isPaused(), true);

  // A scan that was already past its own check when the wall went up queues
  // nothing either, and the next one is told to stand still.
  assert.equal(await w.policy.enqueue('analyze-8', 'analyze-feature', '/analyze-feature 8', {}), false);
  assert.equal(w.bull.created, 1);
  assert.equal(await w.policy.syncPause(), true);
  assert.equal(w.ledger.of('queue.paused').length, 1, 'asking again declares nothing');
});

test('several jobs caught by the same wall are one pause, and none of them is copied', async () => {
  const w = world({ claude: always(WALL) });
  const features = [7, 8, 9].map((id) => ({ id, status: 'proposed' }));
  w.bull.worker.started = true; // nothing has run yet: all three get queued
  for (const feature of features) {
    await w.policy.enqueue(`analyze-${feature.id}`, 'analyze-feature', `/analyze-feature ${feature.id}`, {});
  }
  for (const feature of features) await w.bull.force(`analyze-${feature.id}`);

  assert.equal(w.bull.created, 3);
  assert.equal(w.ledger.of('queue.paused').length, 1);
  for (const job of w.bull.jobs.values()) {
    assert.equal(job.attemptsMade, 0);
    assert.equal(new Date(job.dueAt).toISOString(), AFTER_RESET);
  }
});

test('one waiting feature through one hour of limit: one launch, no copy, then it runs', async () => {
  const feature = { id: 7, status: 'proposed' };
  const w = world({
    claude: async (prompt, { clock }) => {
      if (clock.now() < ms('2026-11-25T18:00:00Z')) throw new Error(WALL);
      feature.status = 'analyzing';
      return 'done';
    },
  });

  await live(w, [feature], '2026-11-25T18:00:00Z');
  // The hour that used to cost 17 re-enqueues, 49 launches and 49 copies.
  assert.equal(w.launches.length, 1, 'one launch found the wall, and nothing asked again');
  assert.equal(w.bull.created, 1, 'the scanner queued it once and never again');
  assert.deepEqual([...w.bull.jobs.keys()], ['analyze-7']);
  assert.equal(w.bull.jobs.get('analyze-7').attemptsMade, 0);
  assert.equal(w.ledger.of('job.queued').length, 1);
  assert.equal(w.ledger.of('queue.paused').length, 1);
  assert.equal(w.ledger.of('queue.resumed').length, 0);
  assert.equal(w.ledger.of('job.failed').length, 0);
  assert.equal(w.ledger.of('job.blocked').length, 0);

  await live(w, [feature], '2026-11-25T18:15:00Z');
  assert.deepEqual(w.launches, ['2026-11-25T17:00:00.000Z', AFTER_RESET], 'it ran again when the window opened');
  assert.equal(feature.status, 'analyzing');
  assert.deepEqual(attemptsStarted(w), [1, 1], 'and that run was still its first attempt');
  assert.equal(w.bull.created, 1, 'the parked job was found under its id, not queued again');
  assert.equal(w.bull.jobs.size, 0);
  assert.equal(w.ledger.of('job.completed').length, 1);
  assert.equal(w.ledger.of('queue.resumed').length, 1, 'the pause is closed once, however many scans follow');
  assert.equal(w.bull.worker.paused, false);
});

test('a real error still reaches job.failed, and job.blocked on the third attempt', async () => {
  const feature = { id: 7, status: 'proposed' };
  const w = world({ claude: always(FAULT) });
  await live(w, [feature], '2026-11-25T17:10:00Z');

  assert.deepEqual(w.launches, [
    '2026-11-25T17:00:00.000Z',
    '2026-11-25T17:01:00.000Z', // 60 s of backoff
    '2026-11-25T17:03:00.000Z', // 120 s
  ]);
  assert.deepEqual(attemptsStarted(w), [1, 2, 3]);
  assert.deepEqual(
    w.ledger.of('job.failed').map((row) => [row.payload.attempt, row.payload.final]),
    [[1, false], [2, false], [3, true]],
  );
  const [blocked, ...more] = w.ledger.of('job.blocked');
  assert.deepEqual(more, [], 'blocked once');
  assert.equal(blocked.payload.job_id, 'analyze-7');
  assert.match(blocked.payload.error, /TypeError/);
  assert.equal(w.alerts.length, 1);
  assert.match(w.alerts[0], /\/retry analyze-7/);

  assert.equal(w.bull.created, 1, 'a blocked job is not queued again until a human asks');
  assert.equal(w.bull.jobs.size, 0);
  assert.equal(w.ledger.of('queue.paused').length, 0, 'a fault does not pause anything');
  assert.equal(w.ledger.of('job.deferred').length, 0);
  assert.equal(w.bull.worker.paused, false);
});

test('an expired OAuth session is a block for a human, not a pause', async () => {
  const w = world({ claude: always(OAUTH) });
  await live(w, [{ id: 7, status: 'proposed' }], '2026-11-25T17:10:00Z');

  assert.equal(w.launches.length, 3);
  assert.equal(w.ledger.of('job.failed').length, 3);
  assert.equal(w.ledger.of('job.blocked').length, 1);
  assert.equal(w.alerts.length, 1);
  assert.equal(w.ledger.of('queue.paused').length, 0);
  assert.equal(w.policy.isPaused(), false);
});

test('a wall in the middle of the retries costs no attempt', async () => {
  const w = world({ claude: inOrder(FAULT, WALL, FAULT, FAULT) });
  await live(w, [{ id: 7, status: 'proposed' }], '2026-11-25T18:15:00Z');

  assert.deepEqual(w.launches, [
    '2026-11-25T17:00:00.000Z', // fault: attempt 1
    '2026-11-25T17:01:00.000Z', // the wall
    AFTER_RESET, //                fault: attempt 2, not 3
    '2026-11-25T18:04:00.000Z', // fault: attempt 3
  ]);
  assert.deepEqual(attemptsStarted(w), [1, 2, 2, 3]);
  assert.deepEqual(w.ledger.of('job.failed').map((row) => row.payload.final), [false, false, true]);
  assert.equal(w.ledger.of('job.blocked').length, 1, 'blocked by three faults, the wall not among them');
  assert.equal(w.ledger.of('queue.paused').length, 1);
  assert.equal(w.bull.created, 1);
});

test('the pause outlives a restart of the service', async () => {
  const features = [7, 8, 9].map((id) => ({ id, status: 'proposed' }));
  const w = world({
    claude: async (prompt, { clock }) => {
      if (clock.now() < ms('2026-11-25T18:00:00Z')) throw new Error(WALL);
      features.find((f) => prompt.endsWith(` ${f.id}`)).status = 'analyzing';
      return 'done';
    },
  });
  // 7 and 8 are queued before anything runs; 7 finds the wall, 8 is left waiting.
  w.bull.worker.started = true;
  await w.policy.enqueue('analyze-7', 'analyze-feature', '/analyze-feature 7', {});
  await w.policy.enqueue('analyze-8', 'analyze-feature', '/analyze-feature 8', {});
  await w.bull.work();
  assert.equal(w.launches.length, 1);
  assert.equal(w.bull.jobs.get('analyze-8').state, 'waiting');

  w.clock.set('2026-11-25T17:30:00Z');
  w.boot(); // nothing of the old process is left
  assert.equal(w.policy.isPaused(), false, 'it does not know yet');
  await w.bull.work();
  assert.equal(w.launches.length, 1, 'and still takes no job before it has read the ledger');

  await live(w, features, '2026-11-25T18:00:00Z');
  assert.equal(w.launches.length, 1, 'half an hour of scans later, nothing has been launched');
  assert.equal(w.bull.worker.paused, true);
  assert.equal(w.bull.created, 2, 'and feature 9 was not queued behind the wall');
  assert.equal(w.ledger.of('queue.paused').length, 1, 'the pause was read back, not declared again');

  await live(w, features, '2026-11-25T18:15:00Z');
  assert.deepEqual(features.map((f) => f.status), ['analyzing', 'analyzing', 'analyzing']);
  assert.equal(w.launches.length, 4);
  assert.equal(w.bull.created, 3);
  assert.equal(w.ledger.of('queue.resumed').length, 1);
});

test('a queue.resumed row written by hand ends the pause, and lets the parked job go', async () => {
  const feature = { id: 7, status: 'proposed' };
  let wallIsUp = true;
  const w = world({
    claude: async () => {
      if (wallIsUp) throw new Error(WALL);
      feature.status = 'analyzing';
      return 'done';
    },
  });
  await live(w, [feature], '2026-11-25T17:20:00Z');
  assert.equal(w.policy.isPaused(), true);

  // The limit was lifted, or the reset time was misread: somebody says so.
  wallIsUp = false;
  w.ledger.rows.push({ id: w.ledger.rows.length + 1, type: 'queue.resumed', payload: { by: 'a human' } });
  await live(w, [feature], '2026-11-25T17:21:00Z');

  assert.equal(w.policy.isPaused(), false);
  assert.equal(w.bull.worker.paused, false);
  assert.deepEqual(w.launches, ['2026-11-25T17:00:00.000Z', '2026-11-25T17:20:00.000Z'],
    'the job the wall parked does not wait for a reset nobody believes in');
  assert.equal(feature.status, 'analyzing');
  assert.deepEqual(attemptsStarted(w), [1, 1]);
  assert.equal(w.bull.created, 1);
  assert.equal(w.ledger.of('queue.resumed').length, 1, 'the row that ended it is the only one');
});

test('lifting a pause by hand while the wall still stands costs one launch and pauses again', async () => {
  const feature = { id: 7, status: 'proposed' };
  const w = world({ claude: always(WALL) });
  await live(w, [feature], '2026-11-25T17:20:00Z');
  w.ledger.rows.push({ id: w.ledger.rows.length + 1, type: 'queue.resumed', payload: {} });
  await live(w, [feature], '2026-11-25T18:00:00Z');

  assert.deepEqual(w.launches, ['2026-11-25T17:00:00.000Z', '2026-11-25T17:20:00.000Z']);
  assert.equal(w.ledger.of('queue.paused').length, 2, 'the wall was found again, and recorded again');
  assert.equal(w.policy.isPaused(), true);
  assert.equal(w.bull.created, 1);
  assert.equal(w.bull.jobs.get('analyze-7').attemptsMade, 0);
});

test('a pause ends even if the parked jobs could not be released', async () => {
  const w = world({ claude: always(WALL) });
  await live(w, [{ id: 7, status: 'proposed' }], '2026-11-25T17:20:00Z');
  w.releaseParked = async () => { throw new Error('Connection is closed.'); };
  w.ledger.rows.push({ id: w.ledger.rows.length + 1, type: 'queue.resumed', payload: {} });

  assert.equal(await w.policy.syncPause(), false);
  assert.equal(w.bull.worker.paused, false);
  assert.equal(w.bull.jobs.get('analyze-7').state, 'delayed', 'the job keeps the reset it was given');
});

test('a pause closed long ago releases nothing when the service starts', async () => {
  const w = world({ claude: always(FAULT) });
  await w.ledger.log('queue.paused', { until: '2026-11-24T18:02:00.000Z' });
  await w.ledger.log('queue.resumed', { until: '2026-11-24T18:02:00.000Z' });
  const features = [{ id: 7, status: 'proposed' }];
  await scan(w, features);
  await w.bull.work(); // a fault: the retry sits out its backoff
  const retryAt = w.bull.jobs.get('analyze-7').dueAt;
  assert.equal(retryAt, ms(FIVE_PM) + MINUTE);

  w.clock.advance(15 * SECOND);
  w.boot();
  await scan(w, features);
  assert.equal(w.bull.jobs.get('analyze-7').dueAt, retryAt, 'a restart is no reason to cut a backoff short');
  assert.equal(w.ledger.of('queue.resumed').length, 1);
});

test('a queue.paused row written by hand pauses the queue until the instant it names', async () => {
  const feature = { id: 7, status: 'proposed' };
  const w = world({ claude: async () => { feature.status = 'analyzing'; return 'done'; } });
  w.ledger.rows.push({
    id: 1, type: 'queue.paused', payload: { until: '2026-11-25T17:30:00Z', reason: 'maintenance' },
  });

  await live(w, [feature], '2026-11-25T17:30:00Z');
  assert.equal(w.launches.length, 0);
  assert.equal(w.bull.created, 0);
  assert.equal(w.bull.worker.started, false, 'the worker never started');

  await live(w, [feature], '2026-11-25T17:31:00Z');
  assert.deepEqual(w.launches, ['2026-11-25T17:30:00.000Z']);
  assert.equal(w.ledger.of('queue.resumed').length, 1);
});

test('a queue.paused row that names no instant pauses nothing', async () => {
  const w = world({ claude: async () => 'done' });
  w.ledger.rows.push({ id: 1, type: 'queue.paused', payload: { until: 'tomorrow, probably' } });
  assert.equal(await w.policy.syncPause(), false);
  assert.equal(w.bull.worker.started, true);
});

test('a pause that could not be written down still parks the job and stops the worker', async () => {
  const w = world({ claude: always(WALL) });
  // Yesterday's pause, opened and closed: the newest rows the ledger will have.
  await w.ledger.log('queue.paused', { until: '2026-11-24T18:02:00.000Z' });
  await w.ledger.log('queue.resumed', { until: '2026-11-24T18:02:00.000Z' });
  await scan(w, [{ id: 7, status: 'proposed' }]);
  w.ledger.refuse.add('queue.paused');
  w.ledger.refuse.add('job.deferred');
  await w.bull.work();

  const job = w.bull.jobs.get('analyze-7');
  assert.equal(job.state, 'delayed');
  assert.equal(job.attemptsMade, 0, 'the database being down does not turn a wall into a spent attempt');
  assert.equal(w.bull.failedEvents, 0);
  assert.equal(w.bull.worker.paused, true);
  assert.equal(w.policy.isPaused(), true);
  assert.equal(w.bull.created, 1);

  // The next scan reads yesterday's rows again. It has seen them already, so
  // they do not contradict what this process knows, and the pause holds.
  w.ledger.refuse.clear();
  w.clock.advance(15 * SECOND);
  await scan(w, [{ id: 7, status: 'proposed' }, { id: 8, status: 'proposed' }]);
  assert.equal(w.policy.isPaused(), true);
  assert.equal(w.bull.worker.paused, true);
  assert.equal(w.bull.created, 1);
  assert.equal(w.ledger.of('queue.paused').length, 1, 'only yesterday is on record');

  // At the reset it ends like any other, and is closed in the ledger.
  w.clock.set(AFTER_RESET);
  assert.equal(await w.policy.syncPause(), false);
  assert.equal(w.bull.worker.paused, false);
  assert.equal(w.ledger.of('queue.resumed').length, 2);
});

test('a wall that moved further away is a new fact; the same wall again is not', async () => {
  const w = world({ claude: async () => { throw new Error(w.message); } });
  await scan(w, [{ id: 7, status: 'proposed' }]);
  w.message = WALL;
  await w.bull.force('analyze-7');
  w.message = WALL.replace('6pm', '7pm');
  await w.bull.force('analyze-7');
  w.message = WALL;
  await w.bull.force('analyze-7');

  assert.deepEqual(w.ledger.of('queue.paused').map((row) => row.payload.until),
    [AFTER_RESET, '2026-11-25T19:02:00.000Z']);
  assert.equal(new Date(w.bull.jobs.get('analyze-7').dueAt).toISOString(), '2026-11-25T19:02:00.000Z',
    'the job sleeps as long as the queue does');
});

test('a read of the ledger that left before the pause was written does not undo it', async () => {
  const w = world({ claude: always(WALL) });
  const features = [{ id: 7, status: 'proposed' }, { id: 8, status: 'proposed' }];
  // Yesterday's pause, long closed, is the newest row there is.
  await w.ledger.log('queue.paused', { until: '2026-11-24T18:02:00.000Z' });
  await w.ledger.log('queue.resumed', { until: '2026-11-24T18:02:00.000Z' });
  await scan(w, [features[0]]);
  const before = await w.ledger.latestPause();

  await w.bull.work(); // the wall, and today's pause
  assert.equal(w.policy.isPaused(), true);

  // A scan whose SELECT was already on its way comes back with the old answer.
  w.latestPause = async () => before;
  w.clock.advance(15 * SECOND);
  await scan(w, features);
  assert.equal(w.policy.isPaused(), true);
  assert.equal(w.bull.worker.paused, true);
  assert.equal(w.bull.created, 1, 'and nothing was queued on the strength of it');
  assert.equal(w.ledger.of('queue.resumed').length, 1, 'nor was the pause closed');
});

test('a pause nobody closed is closed by the first scan that finds it expired', async () => {
  // The service was down across the reset.
  const w = world({ at: '2026-11-27T09:00:00Z', claude: async () => 'done' });
  await w.ledger.log('queue.paused', { until: AFTER_RESET });
  const feature = { id: 7, status: 'proposed' };
  await scan(w, [feature]);

  assert.equal(w.policy.isPaused(), false);
  assert.equal(w.bull.worker.started, true);
  assert.equal(w.ledger.of('queue.resumed').length, 1);
  assert.equal(w.bull.created, 1, 'and the same scan goes on to queue work');
});

test('with no pause on record the first scan starts the worker', async () => {
  const w = world({ claude: async () => 'done' });
  assert.equal(w.bull.worker.started, false, 'autorun is off: the ledger is read first');
  assert.equal(await w.policy.syncPause(), false);
  assert.equal(w.bull.worker.started, true);
  assert.equal(w.ledger.rows.length, 0, 'and writes nothing to say so');
});

test('a job is queued with the three-attempt rule, under the id the scanner asked for', async () => {
  const w = world({ claude: async () => 'done' });
  const ask = () => w.policy.enqueue('implement-12', 'implement-feature', '/implement-feature 12', { feature_id: 12 });
  assert.equal(await ask(), true);
  assert.equal(await ask(), false, 'the id is taken: asking twice queues once');
  const job = w.bull.jobs.get('implement-12');
  assert.deepEqual(job.opts, { jobId: 'implement-12', ...JOB_OPTIONS });
  assert.equal(job.opts.attempts, 3);
  assert.deepEqual(job.data, { prompt: '/implement-feature 12', meta: { feature_id: 12 } });
  assert.deepEqual(w.ledger.of('job.queued').map((row) => row.payload),
    [{ job_id: 'implement-12', kind: 'implement-feature', feature_id: 12 }]);
});
