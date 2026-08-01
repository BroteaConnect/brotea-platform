import { findProjectBySlug } from '../db.js';
import { projectListView, projectDetailView } from '../views/status.js';

// Buttons on /status: proj:<slug> shows a project in place, proj:_list goes back.
export default {
  ns: 'proj',
  async handler(ctx, payload) {
    const view =
      payload === '_list'
        ? await projectListView()
        : await detailOrNull(payload);
    if (!view) {
      await ctx.answerCallbackQuery({ text: 'Ese proyecto ya no existe.' });
      return;
    }
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(view.text, view.keyboard ?? undefined);
  },
};

async function detailOrNull(slug) {
  const project = await findProjectBySlug(slug);
  return project ? projectDetailView(project, { backButton: true }) : null;
}
