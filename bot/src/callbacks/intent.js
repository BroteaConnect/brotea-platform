import { createFeature, findProjectBySlug, logEvent } from '../db.js';
import { slugify, truncate } from '../lib/reply.js';
import { featureAnnouncement } from '../views/feature.js';
import { stripMention } from '../intents/index.js';

// Confirmation buttons for natural-language proposals. The confirmation
// message is always a reply to the user's original message, so the source
// text is recovered from reply_to_message — no server-side state.
export default {
  ns: 'intent',
  async handler(ctx, payload) {
    if (payload === 'cancel') {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText('Vale, no registro nada. 👍');
      return;
    }
    const source = ctx.callbackQuery.message?.reply_to_message?.text;
    if (!source) {
      await ctx.answerCallbackQuery({
        text: 'No encuentro el mensaje original; vuelve a enviarlo.',
        show_alert: true,
      });
      return;
    }
    const text = stripMention(source, ctx.me.username);

    const [action, slug] = payload.split(':');
    if (action === 'feature') {
      const project = await findProjectBySlug(slug);
      if (!project) {
        await ctx.answerCallbackQuery({ text: 'Ese proyecto ya no existe.', show_alert: true });
        return;
      }
      const title = truncate(text);
      const featureId = await createFeature(project.id, title, text);
      await logEvent('feature.proposed', {
        feature_id: featureId,
        project: project.slug,
        title,
        proposed_by: ctx.from.id,
      });
      const view = featureAnnouncement(featureId, project, title);
      await ctx.answerCallbackQuery({ text: 'Feature registrada.' });
      await ctx.editMessageText(view.text, view.keyboard);
      return;
    }

    if (action === 'idea') {
      const ideaSlug = slugify(text);
      const existing = await findProjectBySlug(ideaSlug);
      if (existing) {
        await ctx.answerCallbackQuery({
          text: `Ya existe el proyecto ${existing.slug}.`,
          show_alert: true,
        });
        return;
      }
      await logEvent('order.new_project', {
        slug: ideaSlug,
        description: text,
        ordered_by: ctx.from.id,
        topic_id: ctx.callbackQuery.message?.message_thread_id ?? 0,
      });
      await ctx.answerCallbackQuery({ text: 'Idea registrada.' });
      await ctx.editMessageText(
        `💡 Idea registrada: proyecto ${ideaSlug}. El agente creará el repo y la landing, ` +
          'abrirá un topic del proyecto y ahí verás el progreso.',
      );
      return;
    }

    await ctx.answerCallbackQuery({ text: 'Acción desconocida.' });
  },
};
