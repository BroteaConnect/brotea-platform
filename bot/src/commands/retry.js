import { requestRetry } from '../db.js';
import { JOB_ID_RE } from '../lib/jobs.js';
import { replyOpts } from '../lib/reply.js';

export default {
  command: 'retry',
  description: 'Reactivar un trabajo detenido',
  async handler(ctx) {
    const jobId = ctx.match.trim();
    if (!JOB_ID_RE.test(jobId)) {
      await ctx.reply(
        'Uso: /retry <job_id> (p. ej. analyze-5, implement-3, new-project-mi-slug) — ' +
          'o usa el botón 🔁 de la alerta.',
        replyOpts(ctx),
      );
      return;
    }
    const result = await requestRetry(jobId, ctx.state.user.id);
    if (result.error === 'not_blocked') {
      await ctx.reply(`El trabajo ${jobId} no está bloqueado (o ya se pidió reintento).`, replyOpts(ctx));
      return;
    }
    await ctx.reply(`🔁 Reintento de ${jobId} solicitado. El orquestador lo re-encolará en unos segundos.`, replyOpts(ctx));
  },
};
