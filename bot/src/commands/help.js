import { replyOpts } from '../lib/reply.js';

export default {
  command: 'help',
  description: 'Ayuda',
  async handler(ctx) {
    // Imported lazily to avoid a circular import at module load time.
    const { commands } = await import('./index.js');
    await ctx.reply(
      [
        '🤖 Formas de hablar conmigo:',
        `• Mencióname (@${ctx.me.username}) en el topic de un proyecto contando qué quieres y te propondré registrarlo como feature.`,
        `• Mencióname en un topic general con una idea y te propondré crear el proyecto.`,
        '• Responde a un mensaje mío sobre una feature para corregir su descripción.',
        '• Los botones bajo mis mensajes hacen lo mismo que los comandos, sin memorizar ids.',
        '',
        'Comandos:',
        ...commands.map((c) => `/${c.command} — ${c.description}`),
      ].join('\n'),
      replyOpts(ctx),
    );
  },
};
