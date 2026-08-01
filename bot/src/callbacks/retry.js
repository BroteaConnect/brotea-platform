import { requestRetry } from '../db.js';
import { JOB_ID_RE } from '../lib/jobs.js';

// Retry button on failure alerts (attached via notify-telegram.sh -b
// "🔁 Reintentar|retry:<job_id>").
export default {
  ns: 'retry',
  async handler(ctx, payload) {
    if (!JOB_ID_RE.test(payload)) {
      await ctx.answerCallbackQuery({ text: 'Identificador de trabajo inválido.' });
      return;
    }
    const result = await requestRetry(payload, ctx.state.user.id);
    if (result.error === 'not_blocked') {
      await ctx.answerCallbackQuery({
        text: `${payload} no está bloqueado (o ya se pidió reintento).`,
        show_alert: true,
      });
      return;
    }
    await ctx.answerCallbackQuery({ text: 'Reintento solicitado.' });
    const original = ctx.callbackQuery.message?.text;
    if (original) {
      await ctx.editMessageText(
        `${original}\n\n🔁 Reintento solicitado por ${ctx.state.user.display_name}.`,
      );
    }
  },
};
