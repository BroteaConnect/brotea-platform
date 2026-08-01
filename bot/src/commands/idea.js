import { findProjectBySlug, logEvent } from '../db.js';
import { replyOpts, slugify } from '../lib/reply.js';

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export default {
  command: 'idea',
  description: 'Registrar la idea de un proyecto nuevo',
  async handler(ctx) {
    const text = ctx.match.trim();
    if (!text) {
      await ctx.reply(
        'Uso: /idea <descripción de la idea> (el slug del proyecto se genera solo; ' +
          'si quieres uno concreto, ponlo como primera palabra en kebab-case).',
        replyOpts(ctx),
      );
      return;
    }
    // Optional explicit slug as first token; otherwise derive one.
    const [first, ...rest] = text.split(/\s+/);
    const explicit = SLUG_RE.test(first) && first.includes('-') && rest.length > 0;
    const slug = explicit ? first : slugify(text);
    const description = explicit ? rest.join(' ') : text;
    if (!slug) {
      await ctx.reply('No he podido derivar un nombre de esa descripción; añade alguna palabra más.', replyOpts(ctx));
      return;
    }
    const existing = await findProjectBySlug(slug);
    if (existing) {
      await ctx.reply(
        `Ya existe el proyecto ${existing.slug} (estado: ${existing.status}). ` +
          'Propón la mejora como feature en su topic.',
        replyOpts(ctx),
      );
      return;
    }
    await logEvent('order.new_project', {
      slug,
      description,
      ordered_by: ctx.from.id,
      topic_id: ctx.message.message_thread_id ?? 0,
    });
    await ctx.reply(
      `💡 Idea registrada: proyecto ${slug}. El agente creará el repo y la landing, ` +
        'abrirá un topic del proyecto y ahí verás el progreso.',
      replyOpts(ctx),
    );
  },
};
