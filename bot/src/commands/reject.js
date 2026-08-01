import { rejectFeature } from '../db.js';
import { replyOpts } from '../lib/reply.js';
import { rejectOutcome } from '../views/feature.js';

export default {
  command: 'reject',
  description: 'Descartar una feature aún no implementada',
  async handler(ctx) {
    const featureId = Number(ctx.match.trim());
    if (!Number.isInteger(featureId) || featureId <= 0) {
      await ctx.reply('Uso: /reject <feature_id> — o usa el botón 🗑 del mensaje de la feature.', replyOpts(ctx));
      return;
    }
    const result = await rejectFeature(featureId, ctx.state.user.id);
    await ctx.reply(rejectOutcome(result, featureId), replyOpts(ctx));
  },
};
