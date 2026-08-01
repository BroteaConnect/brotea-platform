import { findProjectByTopic } from '../db.js';
import { replyOpts } from '../lib/reply.js';
import { projectListView, projectDetailView } from '../views/status.js';

export default {
  command: 'status',
  description: 'Estado de proyectos o del topic actual',
  async handler(ctx) {
    const threadId = ctx.message.message_thread_id;
    const project = threadId ? await findProjectByTopic(threadId) : null;
    const view = project ? await projectDetailView(project) : await projectListView();
    await ctx.reply(view.text, replyOpts(ctx, view.keyboard ?? {}));
  },
};
