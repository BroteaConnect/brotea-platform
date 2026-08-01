#!/usr/bin/env node
// create-forum-topic.mjs "<name>"
// Creates a forum topic in the Brotea supergroup and prints the new
// message_thread_id (stored as topics.topic_id) on stdout.
// Requires env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (never printed).
const name = process.argv[2];
if (!name) {
  console.error('usage: create-forum-topic.mjs "<name>"');
  process.exit(64);
}
const token = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;
if (!token) { console.error('TELEGRAM_BOT_TOKEN is not set'); process.exit(1); }
if (!chatId) { console.error('TELEGRAM_CHAT_ID is not set'); process.exit(1); }

const res = await fetch(`https://api.telegram.org/bot${token}/createForumTopic`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ chat_id: chatId, name }),
});
const data = await res.json();
if (data.ok) {
  console.log(data.result.message_thread_id);
} else {
  console.error(`createForumTopic failed: ${data.description ?? 'unknown error'}`);
  process.exit(1);
}
