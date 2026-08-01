#!/usr/bin/env node
// delete-forum-topic.mjs <topic_id>
// Deletes a forum topic (and all its messages) in the Brotea supergroup.
// Requires env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (never printed).
const topicId = process.argv[2];
if (!topicId || !/^\d+$/.test(topicId)) {
  console.error('usage: delete-forum-topic.mjs <topic_id>');
  process.exit(64);
}
const token = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;
if (!token) { console.error('TELEGRAM_BOT_TOKEN is not set'); process.exit(1); }
if (!chatId) { console.error('TELEGRAM_CHAT_ID is not set'); process.exit(1); }

const res = await fetch(`https://api.telegram.org/bot${token}/deleteForumTopic`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ chat_id: chatId, message_thread_id: Number(topicId) }),
});
const data = await res.json();
if (data.ok) {
  console.log(`deleted topic ${topicId}`);
} else {
  console.error(`deleteForumTopic failed: ${data.description ?? 'unknown error'}`);
  process.exit(1);
}
