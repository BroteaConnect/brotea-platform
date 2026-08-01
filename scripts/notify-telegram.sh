#!/usr/bin/env bash
# notify-telegram.sh <topic_id> "<message>" [attachment] [-b "label|data[;label|data]"] [-H]
#
# Sends a message (Spanish, per Brotea convention) to a topic of the Brotea
# forum supergroup. topic_id is the Telegram forum thread id (topics.topic_id
# in the DB); use 0 or "general" for the group's General topic.
# An optional attachment (.png/.jpg → photo with caption, else document).
#
# -b attaches inline buttons (one per ';'-separated "label|callback_data"
# pair); presses are handled by brotea-bot, which shares this bot token.
# Known callback namespaces live in bot/src/callbacks/ — e.g. for a blocked
# job alert: -b "🔁 Reintentar|retry:implement-3".
#
# -H sends the message as HTML (Telegram's subset: <b> <i> <a> <code> …).
# Plain text is the default because unescaped '<' in a raw message would make
# Telegram reject the whole send; only pass -H when the caller escapes its data.
#
# Requires env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (never printed).
set -euo pipefail

usage() { echo "usage: $(basename "$0") <topic_id> \"<message>\" [attachment] [-b \"label|data[;label|data]\"] [-H]" >&2; exit 64; }

buttons=""
html=""
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    -b|--buttons) buttons="${2:-}"; shift 2 ;;
    -H|--html) html=1; shift ;;
    *) args+=("$1"); shift ;;
  esac
done
set -- "${args[@]}"

[ $# -ge 2 ] || usage
topic_id="$1"
message="$2"
attachment="${3:-}"

mode_args=()
[ -n "$html" ] && mode_args=(-F "parse_mode=HTML")

markup_args=()
if [ -n "$buttons" ]; then
  reply_markup="$(jq -cn --arg spec "$buttons" \
    '{inline_keyboard: [$spec | split(";")[] | split("|") | [{text: .[0], callback_data: .[1]}]]}')"
  markup_args=(-F "reply_markup=${reply_markup}")
fi

: "${TELEGRAM_BOT_TOKEN:?TELEGRAM_BOT_TOKEN is not set}" >/dev/null
: "${TELEGRAM_CHAT_ID:?TELEGRAM_CHAT_ID is not set (forum supergroup id, e.g. -100...)}" >/dev/null

api="https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}"

thread_args=()
if [ "$topic_id" != "0" ] && [ "$topic_id" != "general" ]; then
  thread_args=(-F "message_thread_id=${topic_id}")
fi

if [ -n "$attachment" ]; then
  [ -r "$attachment" ] || { echo "attachment not readable: $attachment" >&2; exit 66; }
  case "${attachment,,}" in
    *.png|*.jpg|*.jpeg) method=sendPhoto;    field=photo ;;
    *)                  method=sendDocument; field=document ;;
  esac
  resp="$(curl -sS --max-time 30 -X POST "${api}/${method}" \
    -F "chat_id=${TELEGRAM_CHAT_ID}" "${thread_args[@]}" "${markup_args[@]}" "${mode_args[@]}" \
    -F "${field}=@${attachment}" -F "caption=${message}")"
else
  resp="$(curl -sS --max-time 30 -X POST "${api}/sendMessage" \
    -F "chat_id=${TELEGRAM_CHAT_ID}" "${thread_args[@]}" "${markup_args[@]}" "${mode_args[@]}" \
    -F "text=${message}" -F "disable_web_page_preview=true")"
fi

if [ "$(jq -r '.ok' <<<"$resp" 2>/dev/null)" = "true" ]; then
  echo "sent: message_id=$(jq -r '.result.message_id' <<<"$resp") topic=${topic_id}"
else
  echo "telegram send failed: $(jq -r '.description // "unparseable response"' <<<"$resp" 2>/dev/null)" >&2
  exit 1
fi
