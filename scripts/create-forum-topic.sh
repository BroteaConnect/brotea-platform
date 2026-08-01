#!/usr/bin/env bash
# create-forum-topic.sh "<name>"
#
# Creates a forum topic in the Brotea supergroup and prints the new
# message_thread_id (the value stored as topics.topic_id) on stdout.
# Requires env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (never printed).
set -euo pipefail

usage() { echo "usage: $(basename "$0") \"<name>\"" >&2; exit 64; }
[ $# -ge 1 ] || usage
name="$1"

: "${TELEGRAM_BOT_TOKEN:?TELEGRAM_BOT_TOKEN is not set}" >/dev/null
: "${TELEGRAM_CHAT_ID:?TELEGRAM_CHAT_ID is not set}" >/dev/null

resp="$(curl -sS --max-time 30 \
  "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/createForumTopic" \
  -F "chat_id=${TELEGRAM_CHAT_ID}" -F "name=${name}")"

if [ "$(jq -r '.ok' <<<"$resp" 2>/dev/null)" = "true" ]; then
  jq -r '.result.message_thread_id' <<<"$resp"
else
  echo "createForumTopic failed: $(jq -r '.description // "unparseable response"' <<<"$resp" 2>/dev/null)" >&2
  exit 1
fi
