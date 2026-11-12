// chat-intake.mjs — installed by the `chat` brick. What the project's admin
// planted in the chat reaches the factory.
//
// Every hour: read the rows of `feature_requests` still in their first state.
// Each one becomes a feature of this project, proposed like one asked for in
// Telegram or by WhatsApp, so the orchestrator analyses and ships it; the
// project's own Telegram topic is told who asked and which feature it is; and
// the row moves on to `planted`, with the feature's number as its answer.
//
// While the plant leaf is a flower, a request is a test. It creates nothing:
// the job only checks that the factory could have taken it, tells the topic
// that a test arrived, and marks the row `received`.
//
// WHICH of the two a request is does not come from the row. The row is
// written by a browser: the chat marks it `simulated` while the leaf is a
// flower, and anybody with an admin session could post one that says
// otherwise. What decides is this project's own lockfile, the `brotea.json`
// beside this directory, which only changes through a pull request. A row is
// built only when the lockfile says the leaf bears fruit AND the row does not
// call itself a test.
//
// The feature is written by the scheduler (`ctx.proposeFeature`), not here: a
// job never holds the platform database. That is also what makes it safe to
// run twice. The scheduler proposes a request at most once, by its id, so a
// run that dies before marking the row is repeated without a second build.
//
// Order matters: propose, tell, mark. If the mark fails, the topic is told
// again next hour, which is noise. Marking first would leave a feature nobody
// was told about, or a request nobody read.
import { readFileSync } from 'node:fs';

export const when = { hourly: true };

/** Enough for a normal hour. More than this waits for the next one, in order. */
export const MAX_PER_RUN = 10;

/** The project's lockfile: this file is `<project>/jobs/chat-intake.mjs`. */
const LOCKFILE = new URL('../brotea.json', import.meta.url);

/**
 * The stage of the plant leaf as the project's lockfile records it, or null
 * when there is no lockfile or it names no such leaf. Null is not fruit: a job
 * that cannot tell what stage it is in builds nothing.
 */
export function stageIn(lockfile = LOCKFILE) {
  try {
    return JSON.parse(readFileSync(lockfile, 'utf8')).features?.chat?.stage ?? null;
  } catch {
    return null;
  }
}

const bearsFruit = (stage) => stage === 'fruit' || stage === 'ripe';

// The bot corrects a feature when somebody replies to a message that names
// "feature #N", and it takes the first one it finds (bot/src/lib/reply.js).
// What a person typed must never be that marker: "like feature #12 but blue"
// in a test message would send the reply of a teammate to feature 12. A word
// joiner after the hash keeps the text as it reads and breaks the pattern.
const quiet = (s) => String(s ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replace(/#(?=\d)/g, '#\u2060');

const askerOf = (row) => row.expand?.user?.email || row.expand?.user?.name || row.user;

/**
 * The feature a request asks for. The title is what was typed (the scheduler
 * cuts it to one line of a readable length); the description keeps all of it
 * and says where it came from, for the agent that will analyse it. It names
 * the request and not the person: a project's repository is public, and what
 * is written about a feature ends up in it.
 */
export function featureOf(row) {
  const text = String(row.text ?? '').trim();
  return {
    request: row.id,
    title: text,
    description: `${text}\n\nPlanted from the project chat (request ${row.id}).`,
  };
}

/**
 * The Telegram message for one request. Spanish, because Telegram is where the
 * team reads. Everything a person typed is escaped: the scheduler sends HTML.
 * A planted feature is named "Feature #N" on its first line, which is what
 * lets the team correct it by replying to the message.
 */
export function messageFor(row, { featureId = null, test = false, flower = true } = {}) {
  const who = quiet(askerOf(row));
  const what = quiet(String(row.text ?? '').slice(0, 1500));
  if (test) {
    return [
      '🧪 <b>Prueba del chat del proyecto</b>', // lang-sweep: allow — Telegram payload
      // Why it is a test: the leaf is a flower, or the request said so itself.
      flower
        ? 'La hoja de plantar está en flor: esto es una prueba y no se construye.' // lang-sweep: allow — Telegram payload
        : 'La petición llegó marcada como prueba: no se construye.', // lang-sweep: allow — Telegram payload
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

export async function run({ pb, notify, event, proposeFeature, log, dryRun }, { stage = stageIn() } = {}) {
  if (!pb) return 'this project has no PocketBase';
  const requests = pb.collection('feature_requests');
  const waiting = await requests.getFullList({ filter: 'status = "requested"', sort: 'created', expand: 'user' });
  const batch = waiting.slice(0, MAX_PER_RUN);
  const real = bearsFruit(stage);
  let planted = 0;
  let tests = 0;
  let rehearsed = 0;
  let declined = 0;
  for (const row of batch) {
    // The collection asks for a text, and a space is one. A request that says
    // nothing is answered and set aside, or it would stand first in line every
    // hour and nothing behind it would ever be read.
    if (String(row.text ?? '').trim() === '') {
      if (!dryRun) await requests.update(row.id, { status: 'declined', answer: 'empty request' });
      declined++;
      continue;
    }
    if (!real || row.simulated === true) {
      // The rehearsal writes nothing and throws if the factory has no project
      // for this repository: the one thing a test can find out before the
      // leaf is promoted and a real request depends on it.
      await proposeFeature(featureOf(row), { rehearse: true });
      await notify(messageFor(row, { test: true, flower: !real }));
      // A test is recorded as a test: nothing that counts features should
      // ever count this one. Ids only, never the words. A row that said it
      // was real while the lockfile says flower did not come from the chat.
      await event('chat.request_simulated', {
        request: row.id, by: row.user, ...(row.simulated === true ? {} : { claimed_real: true }),
      });
      // --dry-run neutralises notify and event and NOTHING else: pb is live.
      if (!dryRun) await requests.update(row.id, { status: 'received' });
      tests++;
      continue;
    }
    const proposed = await proposeFeature(featureOf(row));
    await notify(messageFor(row, { featureId: proposed.feature_id }));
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
  return `${planted} planted, ${tests} test(s)`
    + `${rehearsed ? `, ${rehearsed} rehearsed` : ''}${declined ? `, ${declined} declined` : ''}`;
}
