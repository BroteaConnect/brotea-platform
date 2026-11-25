// Brotea orchestrator: watches the DB state machines, enqueues work in
// BullMQ, and executes each job by invoking Claude Code headless with the
// matching skill. Humans stay in the loop via approvals (bot /approve).
import { spawn, execFile } from 'node:child_process';
import { Queue, Worker, DelayedError } from 'bullmq';
import pg from 'pg';
import { createPolicy } from './policy.js';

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
  const { rows } = await pool.query(
    "INSERT INTO events (actor, event_type, payload) VALUES ('orchestrator', $1, $2) RETURNING id",
    [eventType, payload],
  );
  return Number(rows[0].id);
}

// Whether the queue is paused is whatever the newest of these two rows says,
// and nothing held in this process: that is what lets a pause outlive a
// restart. Whoever wrote the row does not matter, so a `queue.resumed` typed
// by hand ends a pause early (orchestrator/README.md).
async function latestPauseEvent() {
  const { rows } = await pool.query(`
    SELECT id, event_type, payload->>'until' AS until
      FROM events
     WHERE event_type IN ('queue.paused', 'queue.resumed')
     ORDER BY id DESC
     LIMIT 1`);
  const row = rows[0];
  return row ? { id: Number(row.id), type: row.event_type, until: Date.parse(row.until) } : null;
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

// --- Scanner: the DB state machines are the source of truth -------------
async function scan() {
  // While the account sits behind a session limit nothing queued could run, so
  // nothing is queued and nothing below is even asked. This same call is what
  // starts the worker on the first scan, and what resumes it at the reset.
  if (await policy.syncPause()) return;
  const { enqueue } = policy;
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

// What a dead run means, and what the queue does about it, lives in policy.js
// so that it can be tested without Redis or a database. This file only wires.
const policy = createPolicy({
  queue,
  runClaude,
  logEvent,
  latestPauseEvent,
  isBlocked: (jobId) => blockedJobs.has(jobId),
  alert: (message) => notify(ALERTS_TOPIC, message),
  DelayedError,
  // `true` is "do not wait for the active job": the active job is the one
  // asking, from inside its own run, and would be waiting for itself.
  pauseWorker: () => worker.pause(true),
  resumeWorker,
  releaseParked,
});

// `autorun: false`: the worker takes its first job only after the first scan
// has read the pause from the ledger. A restart in the middle of a limit must
// not launch a run just to be told about the limit again.
const worker = new Worker('brotea-jobs', policy.runJob,
  { connection, concurrency: 1, autorun: false });
worker.on('failed', policy.onFailed);

function resumeWorker() {
  if (worker.isPaused()) worker.resume();
  // Never started: this is the first scan, and it found no pause.
  else if (!worker.isRunning()) worker.run().catch((e) => worker.emit('error', e));
}

// A pause ended by hand ends for the jobs it parked as well. This promotes
// every delayed job, so a retry that was sitting out its backoff goes early
// too; that costs a minute or two of waiting and nothing else.
async function releaseParked() {
  for (const job of await queue.getDelayed()) {
    await job.promote().catch(() => {}); // already promoted: nothing to do
  }
}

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
