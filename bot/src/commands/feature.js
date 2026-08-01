import { createFeature, findProjectByTopic, logEvent } from '../db.js';
import { replyOpts, truncate } from '../lib/reply.js';
import { featureAnnouncement } from '../views/feature.js';

export default {
  command: 'feature',
  description: 'Proponer una feature (en el topic de un proyecto)',
  async handler(ctx) {
    const text = ctx.match.trim();
    if (!text) {
      await ctx.reply('Uso: /feature <qué quieres que haga el proyecto>', replyOpts(ctx));
      return;
    }
    const threadId = ctx.message.message_thread_id;
    const project = threadId ? await findProjectByTopic(threadId) : null;
    if (!project) {
      await ctx.reply('Este comando funciona dentro del topic de un proyecto.', replyOpts(ctx));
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
    await ctx.reply(view.text, replyOpts(ctx, view.keyboard));
  },
};
