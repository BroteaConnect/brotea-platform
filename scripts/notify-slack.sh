#!/usr/bin/env bash
# notify-slack.sh "<message>"
#
# Posts a message to Slack through an incoming webhook. The counterpart of
# notify-telegram.sh for the one audience that reads Slack instead: the
# owner's "what is left" report (jobs/remaining-audit.mjs).
#
# The webhook URL is a credential. It is read from SLACK_WEBHOOK_URL, or from
# ~/.config/brotea/slack.env (a `SLACK_WEBHOOK_URL=https://hooks.slack.com/…`
# line) when the variable is not exported — the hourly jobs cron sources only
# backup.env, and a new secret should not widen that file. Nothing from either
# is printed. Without a webhook the script exits 78 (EX_CONFIG) so a caller can
# fall back to Telegram rather than lose the message.
#
# The message is sent verbatim as Slack mrkdwn (*bold*, `code`, newlines kept).
# Slack caps a text block at 40 000 characters, well above anything we send.
set -euo pipefail

usage() { echo "usage: $(basename "$0") \"<message>\"" >&2; exit 64; }
[ $# -eq 1 ] || usage
message="$1"

if [ -z "${SLACK_WEBHOOK_URL:-}" ] && [ -r "$HOME/.config/brotea/slack.env" ]; then
  # shellcheck disable=SC1091
  set -a; . "$HOME/.config/brotea/slack.env"; set +a
fi
if [ -z "${SLACK_WEBHOOK_URL:-}" ]; then
  echo "notify-slack: SLACK_WEBHOOK_URL is not set (export it or write ~/.config/brotea/slack.env)" >&2
  exit 78
fi

# JSON-encode with node rather than by hand: a message carries quotes, backslashes
# and newlines, and a hand-rolled escape is how a report arrives cut in half.
payload=$(MESSAGE="$message" node -e 'process.stdout.write(JSON.stringify({ text: process.env.MESSAGE, mrkdwn: true }))')

# Slack answers the literal string `ok` on success; anything else is the reason
# (`invalid_payload`, `no_service`, …) and is worth surfacing. --data-binary
# keeps the payload byte-for-byte; -s hides the progress meter, -S keeps errors.
response=$(curl -sS --max-time 20 -X POST -H 'Content-type: application/json' \
  --data-binary "$payload" "$SLACK_WEBHOOK_URL") || { echo "notify-slack: request failed: $response" >&2; exit 1; }
if [ "$response" != "ok" ]; then
  echo "notify-slack: Slack answered: $response" >&2
  exit 1
fi
