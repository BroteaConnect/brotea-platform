import { findAllowedUser } from '../db.js';

// Gate: only the Brotea supergroup, only allowlisted users. Applies both to
// messages and to button presses (callback queries), including buttons on
// messages sent by scripts/notify-telegram.sh (same bot token).
export function authGate(groupChatId) {
  return async (ctx, next) => {
    if (!ctx.from) return;
    const chatId = ctx.chat?.id ?? ctx.callbackQuery?.message?.chat?.id;
    if (chatId !== groupChatId) {
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery();
      } else if (ctx.chat?.type === 'private' && (await findAllowedUser(ctx.from.id))) {
        await ctx.reply('Hablemos en el grupo de Brotea; aquí no proceso órdenes.');
      }
      return;
    }
    const user = await findAllowedUser(ctx.from.id);
    if (!user) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery();
      return; // silence for non-allowlisted members
    }
    ctx.state = { user };
    await next();
  };
}
