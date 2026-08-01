import { editFeature, findProjectByTopic } from '../db.js';
import { featureRef, inlineKeyboard, replyOpts, slugify, truncate } from '../lib/reply.js';
import { editOutcome } from '../views/feature.js';

export function stripMention(text, username) {
  return text.replace(new RegExp(`@${username}\\b`, 'gi'), '').trim();
}

// Natural-language entry point. To stay quiet during normal team
// conversation, the bot only reacts when it is mentioned or when the user
// replies to one of its messages; commands remain as shortcuts. Proposals
// derived from free text are always confirmed with buttons before touching
// the database, so misreadings cost one tap.
export function onPlainText() {
  return async (ctx) => {
    const text = ctx.message.text;
    const me = ctx.me;

    // Replying to a bot message that names a feature = correcting that feature.
    if (ctx.message.reply_to_message?.from?.id === me.id && !text.startsWith('/')) {
      const featureId = featureRef(ctx.message.reply_to_message.text);
      if (featureId) {
        const result = await editFeature(featureId, ctx.state.user.id, text);
        await ctx.reply(editOutcome(result, featureId), replyOpts(ctx));
        return;
      }
    }

    if (text.startsWith('/')) {
      // An unknown command fell through the registered handlers. Stay quiet
      // if it was addressed to a different bot in the group.
      const addressee = /^\/\w+@(\w+)/.exec(text)?.[1];
      if (!addressee || addressee.toLowerCase() === me.username.toLowerCase()) {
        await ctx.reply('No conozco ese comando. Usa /help para ver lo disponible.', replyOpts(ctx));
      }
      return;
    }

    if (!new RegExp(`@${me.username}\\b`, 'i').test(text)) return;
    const clean = stripMention(text, me.username);
    if (!clean) {
      await ctx.reply('Cuéntame la idea o la feature en el mismo mensaje en el que me mencionas. 🙂', replyOpts(ctx));
      return;
    }

    const threadId = ctx.message.message_thread_id;
    const project = threadId ? await findProjectByTopic(threadId) : null;
    const confirmOpts = (keyboard) =>
      replyOpts(ctx, {
        reply_parameters: { message_id: ctx.message.message_id },
        ...keyboard,
      });

    if (project) {
      await ctx.reply(
        `¿Registro esto como feature de ${project.name}?\n«${truncate(clean, 200)}»`,
        confirmOpts(inlineKeyboard([
          [['✅ Registrar', `intent:feature:${project.slug}`], ['❌ No', 'intent:cancel']],
        ])),
      );
      return;
    }

    const slug = slugify(clean);
    if (!slug) {
      await ctx.reply('No he entendido la idea; cuéntamela con alguna palabra más.', replyOpts(ctx));
      return;
    }
    await ctx.reply(
      `¿Creo el proyecto ${slug} a partir de esta idea?\n«${truncate(clean, 200)}»`,
      confirmOpts(inlineKeyboard([
        [['🚀 Crear proyecto', 'intent:idea:_'], ['❌ No', 'intent:cancel']],
      ])),
    );
  };
}
