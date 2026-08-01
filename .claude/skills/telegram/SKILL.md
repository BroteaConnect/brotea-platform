---
name: telegram
description: How to notify the team on Telegram — resolve the right topic from the DB and send with scripts/notify-telegram.sh. Use whenever a message, alert or result must reach a Telegram topic.
---

# Notify Telegram

## Resolve the topic
- Project message: `select topic_id from topics where project_id = ...`
  (topics is the project↔Telegram nexus).
- Department message: query topics by department key — one of: projects,
  documentation, tools, deployments, alerts (English enum keys; display
  titles may be in Spanish).
- No topic found: fall back to the alerts department topic and say which
  project the message was for. Never invent a topic_id.

## Send
`scripts/notify-telegram.sh <topic_id> "<message>"`
- Message text always in Spanish (the one exception to English-everywhere).
- Keep it short: what happened, link (PR/URL/diagram), what is expected
  from the humans next.
- Attachments (e.g. PNG diagrams): pass the file path as a third argument
  if the script supports it; otherwise link to it.

## Logging
Insert event notification.sent (payload: topic_id, kind, summary) after a
successful send. On send failure, insert notification.failed and continue —
a broken notifier must never abort the main task.
