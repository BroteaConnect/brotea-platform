import { rejectFeature } from '../db.js';
import { replyOpts } from '../lib/reply.js';
import { rejectOutcome } from '../views/feature.js';

// Buttons on a feature announcement: feat:edit:<id> | feat:reject:<id>
export default {
  ns: 'feat',
  async handler(ctx, payload) {
    const [action, idText] = payload.split(':');
    const featureId = Number(idText);
    if (!Number.isInteger(featureId) || featureId <= 0) {
      await ctx.answerCallbackQuery({ text: 'Referencia de feature inválida.' });
      return;
    }
    if (action === 'edit') {
      await ctx.answerCallbackQuery();
      // The prompt carries the "feature #N" marker; the reply-intent handler
      // picks the id up from it when the user answers.
      await ctx.reply(
        `✏️ Responde a este mensaje con la nueva descripción para la feature #${featureId}.`,
        replyOpts(ctx, { reply_markup: { force_reply: true, selective: true } }),
      );
      return;
    }
    if (action === 'reject') {
      const result = await rejectFeature(featureId, ctx.state.user.id);
      if (result.error) {
        await ctx.answerCallbackQuery({ text: rejectOutcome(result, featureId), show_alert: true });
        return;
      }
      await ctx.answerCallbackQuery({ text: 'Feature descartada.' });
      const original = ctx.callbackQuery.message?.text;
      if (original) {
        await ctx.editMessageText(
          `${original}\n\n🗑 Descartada por ${ctx.state.user.display_name}.`,
        );
      }
      return;
    }
    await ctx.answerCallbackQuery({ text: 'Acción desconocida.' });
  },
};
