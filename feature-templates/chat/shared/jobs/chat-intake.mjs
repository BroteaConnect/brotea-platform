// chat-intake.mjs — installed by the `chat` brick. What the project's admin
// planted in the chat reaches the factory.
//
// Every hour: read the rows of `feature_requests` still in their first state.
// Each one becomes a feature of this project, proposed like one asked for in
// Telegram or by WhatsApp, so the orchestrator analyses and ships it; the
// project's own Telegram topic is told who asked and which feature it is; and
// the row moves on to `planted`, with the feature's number as its answer.
//
// A request planted while the leaf is a flower is a test. It creates nothing:
// the job only checks that the factory could have taken it, tells the topic
// that a test arrived, and marks the row `received`.
//
// The feature is written by the scheduler (`ctx.proposeFeature`), not here: a
// job never holds the platform database. That is also what makes it safe to
// run twice. The scheduler proposes a request at most once, by its id, so a
// run that dies before marking the row is repeated without a second build.
//
// Order matters: propose, tell, mark. If the mark fails, the topic is told
// again next hour, which is noise. Marking first would leave a feature nobody
// was told about, or a request nobody read.

export const when = { hourly: true };

/** Enough for a normal hour. More than this waits for the next one, in order. */
export const MAX_PER_RUN = 10;

const escapeHtml = (s) => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const askerOf = (row) => row.expand?.user?.email || row.expand?.user?.name || row.user;

/**
 * The feature a request asks for. The title is what was typed (the scheduler
 * cuts it to one line of a readable length); the description keeps all of it
 * and says where it came from, for the agent that will analyse it.
 */
export function featureOf(row) {
  const text = String(row.text ?? '').trim();
  return {
    request: row.id,
    title: text,
    description: `${text}\n\nPlanted from the project chat by ${askerOf(row)}.`,
  };
}

/**
 * The Telegram message for one request. Spanish, because Telegram is where the
 * team reads. Everything a person typed is escaped: the scheduler sends HTML.
 * It names the feature as "Feature #N", which is what lets the team correct it
 * by replying to the message.
 */
export function messageFor(row, featureId = null) {
  const who = escapeHtml(askerOf(row));
  const what = escapeHtml(String(row.text ?? '').slice(0, 1500));
  if (row.simulated) {
    return [
      '🧪 <b>Prueba del chat del proyecto</b>', // lang-sweep: allow — Telegram payload
      'La hoja de plantar está en flor: esto es una prueba y no se construye.', // lang-sweep: allow — Telegram payload
      '',
      `<b>Quién:</b> ${who}`, // lang-sweep: allow — Telegram payload
      `<b>Qué:</b> ${what}`, // lang-sweep: allow — Telegram payload
    ].join('\n');
  }
  if (!featureId) {
    // A dry run proposes nothing, so there is no number to name.
    return `🌱 Ensayo: ${who} ha plantado desde el chat del proyecto:\n${what}`; // lang-sweep: allow — Telegram payload
  }
  return [
    `🌱 <b>Feature #${featureId}</b> plantada desde el chat del proyecto (${who}):`, // lang-sweep: allow — Telegram payload
    what,
    '',
    `Para corregirla, responde a este mensaje. Para descartarla antes de que empiece: /reject ${featureId}`, // lang-sweep: allow — Telegram payload
  ].join('\n');
}

export async function run({ pb, notify, event, proposeFeature, log, dryRun }) {
  if (!pb) return 'this project has no PocketBase';
  const requests = pb.collection('feature_requests');
  const waiting = await requests.getFullList({ filter: 'status = "requested"', sort: 'created', expand: 'user' });
  const batch = waiting.slice(0, MAX_PER_RUN);
  let planted = 0;
  let tests = 0;
  let rehearsed = 0;
  for (const row of batch) {
    if (row.simulated) {
      // The rehearsal writes nothing and throws if the factory has no project
      // for this repository: the one thing a test can find out before the
      // leaf is promoted and a real request depends on it.
      await proposeFeature(featureOf(row), { rehearse: true });
      await notify(messageFor(row));
      // A test is recorded as a test: nothing that counts features should
      // ever count this one. Ids only, never the words.
      await event('chat.request_simulated', { request: row.id, by: row.user });
      // --dry-run neutralises notify and event and NOTHING else: pb is live.
      if (!dryRun) await requests.update(row.id, { status: 'received' });
      tests++;
      continue;
    }
    const proposed = await proposeFeature(featureOf(row));
    await notify(messageFor(row, proposed.feature_id));
    // Under --dry-run the scheduler only rehearses the proposal: nothing was
    // planted, and the summary must not say it was.
    if (proposed.rehearsed) {
      rehearsed++;
      continue;
    }
    if (!dryRun) await requests.update(row.id, { status: 'planted', answer: `feature #${proposed.feature_id}` });
    planted++;
  }
  if (waiting.length > batch.length) log(`${waiting.length - batch.length} more waiting for the next run`);
  return `${planted} planted, ${tests} test(s)${rehearsed ? `, ${rehearsed} rehearsed` : ''}`;
}
