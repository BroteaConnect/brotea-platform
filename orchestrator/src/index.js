// Brotea orchestrator: watches the DB state machines, enqueues work in
// BullMQ, and executes each job by invoking Claude Code headless with the
// matching skill. No step waits for a person: a feature reaches `approved`
// from its own analysis, and the one gate before a merge or a deploy is green
// CI. People follow on Telegram and step in by correcting or discarding a
// feature before it is implemented, and with /retry on a blocked job.
import { spawn, execFile } from 'node:child_process';
import { Queue, Worker } from 'bullmq';
import pg from 'pg';

const BROTEA_DIR = process.env.BROTEA_DIR ?? '/home/ubuntu/brotea';
const CLAUDE_BIN = process.env.CLAUDE_BIN ?? '/home/ubuntu/.local/bin/claude';
const SCAN_INTERVAL_MS = 15_000;
const JOB_TIMEOUT_MS = 30 * 60_000;
const ALERTS_TOPIC = 19;

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
const connection = {
  host: redisUrl.hostname,
  port: Number(redisUrl.port || 6379),
  password: redisUrl.password || undefined,
};

const queue = new Queue('brotea-jobs', { connection });

async function logEvent(eventType, payload) {
  await pool.query(
    "INSERT INTO events (actor, event_type, payload) VALUES ('orchestrator', $1, $2)",
    [eventType, payload],
  );
}

function prMerged(prUrl) {
  return new Promise((resolve) => {
    execFile('gh', ['pr', 'view', prUrl, '--json', 'state', '--jq', '.state'],
      { env: process.env },
      (err, out) => resolve(!err && out.trim() === 'MERGED'));
  });
}

function notify(topicId, message) {
  return new Promise((resolve) => {
    execFile(
      `${BROTEA_DIR}/scripts/notify-telegram.sh`,
      [String(topicId), message],
      { env: process.env },
      (err) => {
        if (err) console.error('notify failed:', err.message);
        resolve();
      },
    );
  });
}

// Jobs that hit the 3-retry ceiling are "blocked": the scanner refuses to
// re-queue them until a human /retry (event job.retry_requested) clears the
// block. This stops a persistent failure from looping while still allowing
// recovery from a transient one. Refreshed once per scan.
let blockedJobs = new Set();
async function refreshBlocked() {
  const { rows } = await pool.query(`
    SELECT b.payload->>'job_id' AS job_id
      FROM events b
     WHERE b.event_type = 'job.blocked'
       AND b.id > COALESCE((
         SELECT max(r.id) FROM events r
          WHERE r.event_type = 'job.retry_requested'
            AND r.payload->>'job_id' = b.payload->>'job_id'), 0)`);
  blockedJobs = new Set(rows.map((r) => r.job_id));
}

async function enqueue(jobId, kind, prompt, meta) {
  if (blockedJobs.has(jobId)) return false; // awaiting human /retry
  const existing = await queue.getJob(jobId);
  if (existing) return false;
  await queue.add(kind, { prompt, meta }, {
    jobId,
    attempts: 3, // hard rule: max 3 retries on the same failure
    backoff: { type: 'exponential', delay: 60_000 },
    removeOnComplete: true, // so a later status reset (e.g. /editfeature) re-triggers cleanly
    removeOnFail: true, // freed on final failure; the block set prevents an auto-requeue loop
  });
  await logEvent('job.queued', { job_id: jobId, kind, ...meta });
  console.log(`queued ${jobId}`);
  return true;
}

// --- Scanner: the DB state machines are the source of truth -------------
async function scan() {
  await refreshBlocked();
  // 1. New-project orders with no matching projects row yet. An order is
  // consumed by a later project.deleted event for its slug — otherwise
  // deleting a project resurrects it on the next scan (events are
  // append-only, so the old order would match forever). A fresh order
  // after the deletion still creates the project again, as it should.
  const orders = await pool.query(`
    SELECT DISTINCT ON (e.payload->>'slug') e.id, e.payload
      FROM events e
     WHERE e.event_type = 'order.new_project'
       AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.slug = e.payload->>'slug')
       AND NOT EXISTS (
         SELECT 1 FROM events d
          WHERE d.event_type = 'project.deleted'
            AND d.payload->>'slug' = e.payload->>'slug'
            AND d.id > e.id)
     ORDER BY e.payload->>'slug', e.id DESC`);
  for (const { payload } of orders.rows) {
    const slug = payload.slug;
    const desc = String(payload.description ?? '').replaceAll('"', "'");
    await enqueue(`new-project-${slug}`, 'new-project',
      `/new-project ${slug} "${desc}"`, { slug });
  }

  // 2. Proposed features -> analysis (freeform) or template install.
  // Template features are pre-designed by the factory, so they skip analysis
  // and go straight to add-feature (CLI install → build → PR → auto-merge).
  const proposed = await pool.query(
    "SELECT id, source, template_name FROM features WHERE status = 'proposed'");
  for (const { id, source, template_name } of proposed.rows) {
    if (source === 'template' && template_name) {
      await enqueue(`add-feature-${id}`, 'add-feature',
        `/add-feature ${id}`, { feature_id: id, template_name });
    } else {
      await enqueue(`analyze-${id}`, 'analyze-feature',
        `/analyze-feature ${id}`, { feature_id: id });
    }
  }

  // 3. Approved features -> implementation.
  const approved = await pool.query(
    "SELECT id FROM features WHERE status = 'approved'");
  for (const { id } of approved.rows) {
    await enqueue(`implement-${id}`, 'implement-feature',
      `/implement-feature ${id}`, { feature_id: id });
  }

  // 4. Merged PRs -> ship (docs + automatic production deploy).
  const inReview = await pool.query(`
    SELECT f.id, f.title, f.pr_url, p.slug
      FROM features f JOIN projects p ON p.id = f.project_id
     WHERE f.status = 'in_review' AND f.pr_url IS NOT NULL`);
  for (const f of inReview.rows) {
    if (!(await prMerged(f.pr_url))) continue;
    await enqueue(`ship-${f.id}`, 'ship',
      `Feature ${f.id} ("${f.title}") of project ${f.slug} was merged (${f.pr_url}) ` +
      'by the factory auto-merge. The factory ships autonomously — no human approval is ' +
      'required. Do exactly two things, in order: ' +
      `1) Run the update-docs skill for feature ${f.id}. ` +
      `2) Run /deploy ${f.slug} production. The deploy skill enforces the only gate: CI on ` +
      'main must be green — if it is still in progress, wait for it with gh run watch; if it ' +
      'failed, stop and report. Never write an approvals row yourself.',
      { feature_id: f.id });
  }
}

// --- Worker: one job at a time, Claude Code headless --------------------
function runClaude(prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_BIN, ['-p', prompt, '--permission-mode', 'acceptEdits'], {
      cwd: BROTEA_DIR,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('job timed out after 30 minutes'));
    }, JOB_TIMEOUT_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out.slice(-4000));
      // claude -p writes errors to stdout, not stderr — include both tails
      // so job.blocked/job.failed events carry the real reason, not "exit 1: ".
      else reject(new Error(
        `claude exited ${code}: ${(err.trim() || out.trim() || '(no output)').slice(-1200)}`));
    });
  });
}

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
 * @returns milliseconds to wait, or null if this is a genuine failure
 */
function waitFor(message) {
  const text = String(message);

  // An expired OAuth session cannot be waited out: it needs a human to
  // re-authenticate. Retrying is pure waste, and so is waiting.
  if (/OAuth session expired|could not be refreshed/i.test(text)) return null;

  const limit = text.match(/session limit.*?resets\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (!limit) return null;

  const [, rawHour, rawMinute, meridiem] = limit;
  let hour = Number(rawHour) % 12;
  if (meridiem.toLowerCase() === 'pm') hour += 12;
  const now = new Date();
  const reset = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, Number(rawMinute || 0), 0,
  ));
  // A reset that already passed today is tomorrow's.
  if (reset <= now) reset.setUTCDate(reset.getUTCDate() + 1);
  // Two minutes of margin: coming back the same second the window opens is how
  // a "wait" turns into another failed attempt.
  return (reset - now) + 120_000;
}

const worker = new Worker('brotea-jobs', async (job) => {
  await logEvent('job.started', { job_id: job.id, kind: job.name, attempt: job.attemptsMade + 1 });
  console.log(`running ${job.id} (attempt ${job.attemptsMade + 1})`);
  const result = await runClaude(job.data.prompt);
  await logEvent('job.completed', { job_id: job.id, kind: job.name, summary: result.slice(-500) });
  return result;
}, { connection, concurrency: 1 });

worker.on('failed', async (job, err) => {
  const reason = String(err.message).slice(0, 500);

  // A limit is not a failure, so it must not spend the failure budget. Requeue
  // the same work for after the window reopens and say so; the 3-attempt
  // ceiling stays for errors that are actually the job's fault.
  const wait = job && waitFor(reason);
  if (wait) {
    const minutes = Math.round(wait / 60_000);
    await logEvent('job.deferred', { job_id: job.id, kind: job.name, minutes, error: reason })
      .catch(() => {});
    console.log(`deferring ${job.id} for ${minutes} min (limit, not a fault)`);
    await queue.add(job.name, job.data, { ...job.opts, jobId: undefined, delay: wait });
    return;
  }

  const final = job && job.attemptsMade >= (job.opts.attempts ?? 1);
  await logEvent('job.failed', {
    job_id: job?.id, kind: job?.name, attempt: job?.attemptsMade, final, error: reason,
  }).catch(() => {});
  if (final && job) {
    // The job is removed on final failure (removeOnFail). Record the block so
    // the scanner won't auto-requeue it; a human clears it with /retry <job_id>.
    await logEvent('job.blocked', { job_id: job.id, kind: job.name, error: reason }).catch(() => {});
    await notify(ALERTS_TOPIC,
      `🛑 Trabajo ${job.id} falló tras 3 intentos y se detuvo (regla de gasto). ` + // lang-sweep: allow — Telegram payload
      `Revisa y reactívalo con /retry ${job.id}. Error: ${reason.slice(0, 200)}`); // lang-sweep: allow — Telegram payload
  }
});

async function main() {
  await logEvent('orchestrator.started', { scan_interval_ms: SCAN_INTERVAL_MS });
  console.log('orchestrator: scanner started');
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      await scan();
    } catch (e) {
      console.error('scan error:', e.message);
    }
    await new Promise((r) => setTimeout(r, SCAN_INTERVAL_MS));
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, async () => {
    await worker.close();
    await queue.close();
    await pool.end();
    process.exit(0);
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
