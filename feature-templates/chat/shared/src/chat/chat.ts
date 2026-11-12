// The chat's own leaf: plant a feature.
//
// It is the leaf a new project needs first, because a new project has no
// other. The project's admin says what is missing, sees exactly what would be
// sent, and plants it: one row in `feature_requests`, which the factory reads
// (jobs/chat-intake.mjs). The chat falls back on this leaf whenever nothing
// else matches, so "that does not exist yet" always has a next step.
//
// An action, so `open` is its dry run: it shows the request and changes
// nothing. Only `act` writes, and what it writes is the request, never the
// receipt.
import { hasRole, signOutAndAnnounce, withFreshSession } from '../lib/auth';
import { create } from '../lib/pb';
import type { LeafModule } from '../lib/chat';

const plant: LeafModule = {
  // Courtesy: the create rule of `feature_requests` asks for the same role.
  allowed: () => hasRole('admin'),

  open(ctx) {
    // Reached through one of its own sentences ("I want a new feature"), there
    // is nothing to plant yet: the sentence names the wish, not the feature.
    if (ctx.via === 'router') return { type: 'ask', text: ctx.t('chat.plant.ask') };
    return {
      type: 'card',
      title: ctx.t('chat.plant.title'),
      source: ctx.t('chat.plant.source'),
      rows: [
        { lead: ctx.t('chat.plant.what'), text: ctx.text },
        { lead: ctx.t('chat.plant.who'), text: ctx.user.email },
      ],
      note: ctx.t(ctx.leaf.simulated ? 'chat.plant.note.test' : 'chat.plant.note'),
      action: { id: 'plant', label: ctx.t('chat.plant.action') },
    };
  },

  async act(ctx) {
    const row = await withFreshSession(() => create<{ id: string }>('feature_requests', {
      text: ctx.text,
      status: 'requested',
      simulated: ctx.leaf.simulated,
      user: ctx.user.id,
    }));
    if (!row) {
      // The session ended and could not be renewed: back to the gate, and the
      // chat reports that nothing was done.
      signOutAndAnnounce();
      throw new Error('signed out');
    }
    return { summary: ctx.t('chat.plant.done', { id: row.id }) };
  },
};

export default plant;
