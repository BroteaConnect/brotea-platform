import { Bot } from 'grammy';
import { config } from './config.js';
import { pool, logEvent } from './db.js';
import { authGate } from './middleware/auth.js';
import { commands } from './commands/index.js';
import { routeCallback } from './callbacks/index.js';
import { onPlainText } from './intents/index.js';

const bot = new Bot(config.botToken);

bot.use(authGate(config.groupChatId));
for (const c of commands) bot.command(c.command, c.handler);
bot.on('callback_query:data', routeCallback());
// Registered commands are consumed above; everything else lands here.
bot.on('message:text', onPlainText());

bot.catch(async (err) => {
  console.error('bot error:', err.error);
  try {
    await logEvent('bot.error', { message: String(err.error), update_id: err.ctx?.update?.update_id });
  } catch (e) {
    console.error('could not log bot.error event:', e);
  }
});

async function main() {
  await bot.api.setMyCommands(
    commands.map(({ command, description }) => ({ command, description })),
  );
  await logEvent('bot.started', { mode: 'long-polling' });
  console.log('brotea-bot: polling started');
  await bot.start({ allowed_updates: ['message', 'callback_query'] });
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, async () => {
    await bot.stop();
    await pool.end();
    process.exit(0);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
