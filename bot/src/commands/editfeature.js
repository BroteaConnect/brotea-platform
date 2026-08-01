import { editFeature } from '../db.js';
import { replyOpts } from '../lib/reply.js';
import { editOutcome } from '../views/feature.js';

export default {
  command: 'editfeature',
  description: 'Corregir una feature y re-analizarla',
  async handler(ctx) {
    const text = ctx.match.trim();
    const sep = text.indexOf(' ');
    const featureId = Number(sep === -1 ? text : text.slice(0, sep));
    const newDescription = sep === -1 ? '' : text.slice(sep + 1).trim();
    if (!Number.isInteger(featureId) || featureId <= 0 || !newDescription) {
      await ctx.reply(
        'Uso: /editfeature <feature_id> <nueva descripción> — o responde al mensaje ' +
          'de la feature con el cambio.',
        replyOpts(ctx),
      );
      return;
    }
    const result = await editFeature(featureId, ctx.state.user.id, newDescription);
    await ctx.reply(editOutcome(result, featureId), replyOpts(ctx));
  },
};
