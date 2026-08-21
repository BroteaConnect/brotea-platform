import { execFile } from 'node:child_process';
import { jobFailure, muteJob, logEvent } from '../db.js';

// Buttons on the scheduled-job alerts that scripts/run-jobs.mjs sends to
// Alertas. They exist because the alert alone was not enough: a broken
// `resumen` alerted every evening for a week and nobody triaged it, because
// acting on it meant an SSH session and knowing the flags by heart.
//
// This is deliberately NOT a shell. Each button maps to one fixed argv with
// its arguments validated against a pattern first, so the worst a malformed
// callback can do is be refused.
const FACTORY = new URL('../../../', import.meta.url).pathname.replace(/\/$/, '');
const REF = /^[a-z0-9_][a-z0-9_-]*\/[a-z0-9][a-z0-9-]*$/;
const MUTE_HOURS = 24;
const RUN_TIMEOUT_MS = 30 * 60 * 1000; // metricas-flota measures the fleet first

// One retry per job at a time; a second press while the first still runs
// would race the 'scheduled_job.ran' guard.
const inFlight = new Set();

const runJob = (slug, job) => new Promise((resolve) => {
  execFile('node', [`${FACTORY}/scripts/run-jobs.mjs`, '--slug', slug, `--force=${job}`], {
    cwd: FACTORY, encoding: 'utf8', timeout: RUN_TIMEOUT_MS,
  }, (err, stdout, stderr) => resolve({
    ok: !err,
    // run-jobs prints its own '✖ slug/job: reason' line; that is the useful
    // half, and it is on stderr when it fails.
    tail: (`${stdout}${stderr}`).trim().split('\n').slice(-4).join('\n').slice(0, 500),
  }));
});

const append = async (ctx, line) => {
  const original = ctx.callbackQuery.message?.text;
  if (!original) return;
  try {
    await ctx.editMessageText(`${original}\n\n${line}`);
  } catch {
    // Editing fails if the text is unchanged or the message is too old; the
    // answerCallbackQuery has already told the user what happened.
  }
};

async function retry(ctx, ref) {
  if (inFlight.has(ref)) {
    await ctx.answerCallbackQuery({ text: `${ref} ya se está reintentando.`, show_alert: true });
    return;
  }
  const [slug, job] = ref.split('/');
  inFlight.add(ref);
  await ctx.answerCallbackQuery({ text: `Reintentando ${ref}…` });
  await append(ctx, `🔁 Reintento lanzado por ${ctx.state.user.display_name}.`);
  try {
    const { ok, tail } = await runJob(slug, job);
    await logEvent('scheduled_job.retry_run', { slug, job, ok, by_user: ctx.state.user.id });
    await append(ctx, ok ? `✅ Reintento OK.` : `❌ El reintento ha vuelto a fallar:\n${tail}`);
  } finally {
    inFlight.delete(ref);
  }
}

async function why(ctx, id) {
  const row = await jobFailure(id);
  if (!row) {
    await ctx.answerCallbackQuery({ text: 'Ese fallo ya no está registrado.', show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery();
  // show_alert caps at ~200 characters, so the reason goes as a reply.
  await ctx.reply(`📜 ${row.slug}/${row.job}\n\n${row.error ?? '(sin motivo registrado)'}`, {
    message_thread_id: ctx.callbackQuery.message?.message_thread_id,
    reply_to_message_id: ctx.callbackQuery.message?.message_id,
  });
}

async function mute(ctx, ref) {
  const [slug, job] = ref.split('/');
  const until = await muteJob(slug, job, MUTE_HOURS, ctx.state.user.id);
  await ctx.answerCallbackQuery({ text: `${ref} silenciado ${MUTE_HOURS} h.` });
  await append(ctx, `🔕 Silenciado por ${ctx.state.user.display_name} hasta ${until.slice(0, 16).replace('T', ' ')} UTC.`);
}

export default {
  ns: 'ops',
  async handler(ctx, payload) {
    const sep = payload.indexOf(':');
    const verb = sep === -1 ? payload : payload.slice(0, sep);
    const arg = sep === -1 ? '' : payload.slice(sep + 1);

    if (verb === 'why') {
      if (!/^\d+$/.test(arg)) {
        await ctx.answerCallbackQuery({ text: 'Referencia de fallo inválida.' });
        return;
      }
      await why(ctx, Number(arg));
      return;
    }
    if (!REF.test(arg)) {
      await ctx.answerCallbackQuery({ text: 'Identificador de job inválido.' });
      return;
    }
    if (verb === 'retry') { await retry(ctx, arg); return; }
    if (verb === 'mute') { await mute(ctx, arg); return; }
    await ctx.answerCallbackQuery({ text: 'Acción de ops desconocida.' });
  },
};
