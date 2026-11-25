# orchestrator

Brotea's brain: scans the DB state machines every 15s and turns them into
BullMQ jobs (Redis: brotea-redis container from compose/), executed one at
a time by invoking Claude Code headless with the matching skill:
- order.new_project event without projects row → /new-project
- features.status='proposed' → /analyze-feature, or /add-feature when the
  feature is a template brick
- features.status='approved' (set by analyze-feature itself: nobody approves
  by hand) → /implement-feature
- features.status='in_review' with a pr_url whose PR is merged → ship: the
  update-docs skill, then /deploy <slug> production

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
