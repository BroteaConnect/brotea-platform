# orchestrator

Brotea's brain: scans the DB state machines every 15s and turns them into
BullMQ jobs (Redis: brotea-redis container from compose/), executed one at
a time by invoking Claude Code headless with the matching skill:
- order.new_project event without projects row → /new-project
- features.status='proposed' → /analyze-feature
- features.status='approved' (human /approve in Telegram) → /implement-feature

Job rules: jobId dedup, 3 attempts max then stop + alert to Telegram
(spending-limit hard rule), 30 min timeout, everything logged to events.
On final failure a job is logged as `job.blocked` and the scanner will not
re-queue it until a human runs `/retry <job_id>` in Telegram (inserts
`job.retry_requested`, which clears the block). Jobs are removed on
complete/fail so a later status reset (e.g. `/editfeature`) re-triggers
cleanly. Error events carry the tail of claude's stdout (that's where
`claude -p` prints failures), not just the exit code.
Runs as brotea-orchestrator.service (env: /etc/brotea/orchestrator.env).
Do NOT put project code or secrets here.

## A Claude session limit pauses the queue

A session limit belongs to the account, not to the job that ran into it, so
that run is not a failure and nothing is retried. `src/policy.js` does two
things and adds no job:

- **The job is parked.** The same job, under the same `jobId`, moves to
  BullMQ's delayed set until the reset Claude states ("resets 6pm (UTC)") plus
  two minutes. It spends none of its three attempts, and the scanner still
  finds it by id, so it is not queued again. Event: `job.deferred`.
- **The queue is paused**, once, until that same instant: the worker takes no
  job and the scanner queues none. Event: `queue.paused {until, reason,
  job_id, kind}`. At the reset the scanner writes `queue.resumed` and work
  goes on.

The pause is the newest `queue.paused` / `queue.resumed` row in `events` and
nothing else. The service reads it before the worker takes its first job and
again on every scan, so a restart in the middle of a limit launches nothing.

An expired OAuth session is not a limit. It cannot be waited out, so it takes
the three attempts and ends in `job.blocked` for a human, like any fault.

Is the queue paused, and until when?

```sql
SELECT id, event_type, payload->>'until' AS until, created_at
  FROM events
 WHERE event_type IN ('queue.paused', 'queue.resumed')
 ORDER BY id DESC LIMIT 1;
```

Paused means the newest row is a `queue.paused` whose `until` is still ahead.

To end a pause by hand, write the closing row yourself. That is for a limit
that was lifted early, and for a reset time that was misread: a wrong reset
now holds the whole queue, not one job. The next scan (15 s) resumes the
worker and lets the parked jobs go; if the limit is in fact still there, the
first run finds it and the queue pauses again.

```sql
INSERT INTO events (actor, event_type, payload)
VALUES ('human', 'queue.resumed', '{"note": "lifted by hand"}');
```

A `queue.paused` row written the same way, with an ISO `until` in its payload,
pauses the queue until then: the running job finishes and nothing else starts.

`node --test src/*.test.mjs` runs all of this against a fake queue. It needs
neither Redis nor the database, and platform CI has neither.
