// policy.js — what the orchestrator decides, with nothing in it that opens a
// connection: what gets queued, what a dead run means, and when the whole
// queue stands still. index.js hands it BullMQ and Postgres; policy.test.mjs
// hands it fakes. That is why this file imports nothing: platform CI has no
// Redis, no database and no node_modules for this package.

const MINUTE = 60_000;

export const JOB_OPTIONS = {
  attempts: 3, // hard rule: max 3 retries on the same failure
  backoff: { type: 'exponential', delay: MINUTE },
  removeOnComplete: true, // so a later status reset (e.g. /editfeature) re-triggers cleanly
  removeOnFail: true, // freed on final failure; the block set prevents an auto-requeue loop
};

/**
 * Is this failure a wall rather than a fault, and when does the wall come down?
 *
 * 109 job starts produced 28 implementations. Every recorded failure and every
 * block was a session or OAuth limit — not one was a real error. The retries
 * did nothing but hit the same wall three times, burn the attempt budget, and
 * leave the feature blocked waiting for a human who then had to /retry work
 * that had never actually failed.
 *
 * Claude states the reset time in the message ("resets 6pm (UTC)"), so the wait
 * does not have to be guessed.
 *
 * @param {unknown} message what the dead run said
 * @param {Date} [now] the clock, for the tests
 * @returns {number | null} milliseconds to wait, or null if this is a genuine failure
 */
export function waitFor(message, now = new Date()) {
  const text = String(message);

  // An expired OAuth session cannot be waited out: it needs a human to
  // re-authenticate. Retrying is pure waste, and so is waiting.
  if (/OAuth session expired|could not be refreshed/i.test(text)) return null;

  const limit = text.match(/session limit.*?resets\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (!limit) return null;

  const [, rawHour, rawMinute, meridiem] = limit;
  let hour = Number(rawHour) % 12;
  if (meridiem.toLowerCase() === 'pm') hour += 12;
  const reset = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, Number(rawMinute || 0), 0,
  ));
  // A reset that already passed today is tomorrow's.
  if (reset <= now) reset.setUTCDate(reset.getUTCDate() + 1);
  // Two minutes of margin: coming back the same second the window opens is how
  // a "wait" turns into another failed attempt.
  return (reset - now) + 120_000;
}

/**
 * The decisions, bound to whatever carries them out.
 *
 * A session limit belongs to the account, not to the job that ran into it, so
 * what waits is the queue. The first version of this deferred the job instead:
 * a delayed COPY per failed attempt, each with a generated id and three
 * attempts of its own, while BullMQ went on retrying the original and the
 * scanner, finding the id free again, queued it once more. One waiting feature
 * through one hour of limit came to 49 launches of `claude -p`, 49 copies
 * waiting for the reset and not a single `job.blocked` to stop any of it.
 *
 * Now a limit does two things and adds nothing:
 *
 * - The run that hit the wall is parked: the SAME job goes to BullMQ's delayed
 *   set until the reset. It keeps its id, so the scanner still finds it and
 *   does not queue it again, and it keeps its attempts, because a wall is not
 *   the job's fault.
 * - The queue is paused until the reset, once. The pause is the newest
 *   `queue.paused` / `queue.resumed` row in `events` and nothing else, which is
 *   what lets it outlive a restart: the worker's own pause flag is only this
 *   row acted upon, and syncPause() re-reads it before the worker first starts
 *   and on every scan after that.
 *
 * @param {object} deps
 * @param {{ add: Function, getJob: Function }} deps.queue BullMQ's Queue, or a fake
 * @param {() => unknown} deps.pauseWorker stop taking jobs; must not wait for the active one
 * @param {() => unknown} deps.resumeWorker take jobs again, or for the first time
 * @param {() => Promise<unknown>} deps.releaseParked let every delayed job run now
 * @param {(prompt: string) => Promise<string>} deps.runClaude rejects with the reason
 * @param {(type: string, payload: object) => Promise<number>} deps.logEvent resolves to the row id
 * @param {() => Promise<{ id: number, type: string, until: number } | null>} deps.latestPauseEvent
 *   the newest `queue.paused` / `queue.resumed` row, `until` in epoch milliseconds
 * @param {(jobId: string) => boolean} deps.isBlocked a human has to /retry this one first
 * @param {(message: string) => Promise<unknown>} deps.alert tell the team
 * @param {new () => Error} deps.DelayedError BullMQ's: thrown once the job is parked
 * @param {() => number} [deps.now]
 * @param {(line: string) => void} [deps.log]
 */
export function createPolicy({
  queue, pauseWorker, resumeWorker, releaseParked, runClaude, logEvent, latestPauseEvent,
  isBlocked, alert, DelayedError, now = Date.now, log = console.log,
}) {
  // The newest pause row this process has acted upon, and the instant the
  // pause it declares ends (0: none). A copy of the ledger, never the truth.
  let pause = { id: 0, until: 0 };

  const isPaused = () => pause.until > now();
  const stamp = (ms) => new Date(ms).toISOString();

  /**
   * The wall is up until `until`: stop the worker and write it down, once. A
   * second run that dies on the same wall finds the pause standing and adds
   * nothing to the ledger; a wall that moved further away is a new fact.
   *
   * @returns the instant the pause ends
   */
  async function pauseUntil(until, details) {
    await pauseWorker();
    if (until <= pause.until) return pause.until;
    pause = { ...pause, until };
    try {
      const id = await logEvent('queue.paused', { until: stamp(until), ...details });
      // A scan may have applied a newer row while this one was being written.
      pause = { ...pause, id: Math.max(pause.id, id) };
    } catch (e) {
      // The run is parked and the worker is stopped all the same. What is lost
      // is only the memory of it: after a restart the next run finds the wall
      // for itself, and this is tried again.
      log(`queue.paused was not recorded, so this pause will not outlive a restart: ${e.message}`);
    }
    log(`queue paused until ${stamp(until)} (limit, not a fault)`);
    return until;
  }

  /**
   * Read the pause from the ledger and make the worker agree with it. It runs
   * before the worker first starts and on every scan after that, so a pause
   * outlives a restart of the service and ends by itself at the reset. A
   * `queue.resumed` row written by hand ends one early; a `queue.paused` row
   * written by hand starts one.
   *
   * @returns true while the queue is paused
   */
  async function syncPause() {
    const row = await latestPauseEvent();
    // Rows are applied once and only forwards. A read that left before this
    // process wrote its own row must not undo that row when it comes back.
    if (row && row.id > pause.id) {
      // A `queue.resumed` that arrives while the pause still stands was
      // written by hand: the limit was lifted, or the reset was misread. The
      // jobs the wall parked go with it, or they would sleep on until a reset
      // nobody believes in any more. Best effort: it must never be the reason
      // a pause cannot end.
      if (row.type === 'queue.resumed' && isPaused()) {
        await releaseParked().catch((e) => log(`parked jobs were not released: ${e.message}`));
        log(`queue resumed by hand (it was paused until ${stamp(pause.until)})`);
      }
      const until = row.type === 'queue.paused' && Number.isFinite(row.until) ? row.until : 0;
      pause = { id: row.id, until };
    }
    if (isPaused()) {
      await pauseWorker();
      return true;
    }
    if (pause.until) {
      // The reset has passed. Close the pause in the ledger, once.
      try {
        const id = await logEvent('queue.resumed', { until: stamp(pause.until) });
        log(`queue resumed (it was paused until ${stamp(pause.until)})`);
        pause = { id: Math.max(pause.id, id), until: 0 };
      } catch (e) {
        // The pause is over whether or not that was written. `until` is kept,
        // so the next scan tries the row again.
        log(`queue.resumed was not recorded: ${e.message}`);
      }
    }
    resumeWorker();
    return false;
  }

  /**
   * Queue one unit of work under its own id, unless that would be pointless
   * (the account is behind a limit), forbidden (a human has to /retry it) or a
   * duplicate (a job with that id is queued, running, or parked behind a wall).
   */
  async function enqueue(jobId, kind, prompt, meta) {
    if (isPaused()) return false;
    if (isBlocked(jobId)) return false; // awaiting human /retry
    const existing = await queue.getJob(jobId);
    if (existing) return false;
    await queue.add(kind, { prompt, meta }, { jobId, ...JOB_OPTIONS });
    await logEvent('job.queued', { job_id: jobId, kind, ...meta });
    log(`queued ${jobId}`);
    return true;
  }

  /**
   * The worker's processor. `token` is the lock BullMQ gave this run; parking
   * the job needs it.
   */
  async function runJob(job, token) {
    await logEvent('job.started', { job_id: job.id, kind: job.name, attempt: job.attemptsMade + 1 });
    log(`running ${job.id} (attempt ${job.attemptsMade + 1})`);
    let result;
    try {
      result = await runClaude(job.data.prompt);
    } catch (err) {
      const reason = String(err.message).slice(0, 500);
      const at = now();
      const wait = waitFor(reason, new Date(at));
      // A fault. BullMQ counts the attempt, schedules the retry and calls onFailed.
      if (wait === null) throw err;

      // A wall. The pause comes first: it is a fact about the account, and it
      // has to stand even if parking this one job were to fail.
      const until = await pauseUntil(at + wait, { reason, job_id: job.id, kind: job.name });
      await job.moveToDelayed(until, token);
      const minutes = Math.round((until - at) / MINUTE);
      await logEvent('job.deferred', {
        job_id: job.id, kind: job.name, minutes, until: stamp(until), error: reason,
      }).catch(() => {});
      log(`deferring ${job.id} for ${minutes} min (limit, not a fault)`);
      // Not a failure: BullMQ leaves the job where moveToDelayed put it, spends
      // no attempt and emits no `failed`.
      throw new DelayedError();
    }
    await logEvent('job.completed', { job_id: job.id, kind: job.name, summary: result.slice(-500) });
    return result;
  }

  /**
   * BullMQ calls this after EVERY failed attempt, not only the last: by then it
   * has already scheduled the retry, or removed the job. So this only records,
   * and on the last attempt blocks. It must never queue anything — that is
   * what turned one limit into forty-nine jobs. A run that died on a limit
   * does not get here at all: runJob parks it.
   */
  async function onFailed(job, err) {
    const reason = String(err.message).slice(0, 500);
    const final = job && job.attemptsMade >= (job.opts.attempts ?? 1);
    await logEvent('job.failed', {
      job_id: job?.id, kind: job?.name, attempt: job?.attemptsMade, final, error: reason,
    }).catch(() => {});
    if (final && job) {
      // The job is removed on final failure (removeOnFail). Record the block so
      // the scanner won't auto-requeue it; a human clears it with /retry <job_id>.
      await logEvent('job.blocked', { job_id: job.id, kind: job.name, error: reason }).catch(() => {});
      await alert(
        `🛑 Trabajo ${job.id} falló tras 3 intentos y se detuvo (regla de gasto). ` + // lang-sweep: allow — Telegram payload
        `Revisa y reactívalo con /retry ${job.id}. Error: ${reason.slice(0, 200)}`); // lang-sweep: allow — Telegram payload
    }
  }

  return { enqueue, syncPause, isPaused, runJob, onFailed };
}
