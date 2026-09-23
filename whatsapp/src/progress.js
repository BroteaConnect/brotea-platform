// Feature progress back to the chat that asked. A contact who requested a
// feature on WhatsApp (`request_feature` → a `feature.proposed` event) hears
// when the factory starts on it, when it is live and when it was turned down.
//
// Two ways in: `tick` is the service's periodic check over every contact
// with pending news, and `deliverFor` runs right after a contact's own turn
// (their message has just opened the 24-hour window, so whatever waited goes
// out then). Both read the same query and write the same ledger.
//
// The ledger is `feature.progress_notified` {feature_id, contact_id,
// project_id, status, stage, channel, via, uncertain?}: one row per (feature,
// contact, stage, channel), channel `whatsapp`, `telegram` or `printed` (the
// console transport). A notice counts as sent once its row exists, so
// delivery is at-least-once: a row that fails to write after a send is sent
// again. A send that timed out may have gone out: it gets its row with
// `uncertain: true` and is not repeated.
//
// Inside the window (or on the console) the contact gets the copy in their
// language. Outside it Twilio is never called: the project's Telegram topic
// gets one Spanish line once per stage, and the WhatsApp notice waits for the
// contact's next message. The window is judged here, from the contact's last
// Twilio inbound (23.5 h); that check is the real guard. Twilio usually
// reports 63016 (outside the window) later, through the message status, not
// on the send; when the send itself does fail with it, the notice takes the
// Telegram path too.
//
// A failed send is tried again after 1, 5 and 30 minutes and then left
// alone until the process restarts (the factory's three-retry rule).
// Failures are `feature.progress_notice_failed`, once per (feature, contact,
// stage, channel) per process.
import { t, escapeHtml } from './copy.js';
import { maskPhones } from './rules.js';
import { telegramFailure } from './handle.js';

const MS_HOUR = 3_600_000;
const MS_MINUTE = 60_000;
// WhatsApp's window is 24 h; half an hour of margin so a notice is never
// racing its edge.
export const PROGRESS_WINDOW_HOURS = 23.5;
/** Waits after the 1st, 2nd and 3rd failed attempt; after the last one there is no next. */
export const RETRY_BACKOFF_MS = [1 * MS_MINUTE, 5 * MS_MINUTE, 30 * MS_MINUTE];
export const MAX_ATTEMPTS = 3;
const TITLE_MAX = 200;
const LOCALES = new Set(['es', 'en']);

/** The stage a feature status is news for; proposed and awaiting_approval are not news. */
export const STAGE_OF = {
  analyzing: 'started', approved: 'started', implementing: 'started', in_review: 'started',
  deployed: 'live', rejected: 'rejected',
};

/** Twilio's five-digit error code when the message carries one, else null. */
const twilioCode = (e) => (/\b(\d{5})\b/.exec(String(e?.message ?? e)) || [])[1] ?? null;
const OUTSIDE_WINDOW = '63016';
/** A send that was cut off while waiting: it may well have gone out. */
const timedOut = (e) => e?.name === 'TimeoutError' || e?.name === 'AbortError';
/** An HTML attribute value: escapeHtml plus the double quote. */
const escapeAttr = (s) => escapeHtml(s).replace(/"/g, '&quot;');

export function createProgress({ db, notify, log = console.log, now = () => Date.now(), since }) {
  const failedOnce = new Set();
  // `${feature}:${contact}:${stage}:${channel}` → { n, nextAt }: failed attempts and when the next may run.
  const attempts = new Map();
  // contact_id → the last inbound Twilio answered 63016 for: until the
  // contact writes again, their window is known to be shut.
  const shut = new Map();

  const keyOf = (row, stage, channel) => `${row.feature_id}:${row.contact_id}:${stage}:${channel}`;
  /** Whether this notice may be attempted now: under the attempt cap and past its backoff. */
  const mayTry = (row, stage, channel) => {
    const a = attempts.get(keyOf(row, stage, channel));
    return !a || (a.n < MAX_ATTEMPTS && now() >= a.nextAt);
  };

  const ledgerIds = (row, stage) => ({
    feature_id: Number(row.feature_id), contact_id: Number(row.contact_id), project_id: Number(row.project_id),
    status: row.status, stage,
  });

  const ledger = (row, stage, channel, uncertain = false) => db.logEvent('feature.progress_notified', {
    ...ledgerIds(row, stage), channel, via: 'whatsapp', ...(uncertain ? { uncertain: true } : {}),
  });

  /**
   * A failed attempt: counted, backed off, and one failure event per notice
   * per process (the log line follows the same rule, plus one when it gives up).
   */
  const failed = async (row, stage, channel, code, detail) => {
    const key = keyOf(row, stage, channel);
    const n = (attempts.get(key)?.n ?? 0) + 1;
    attempts.set(key, { n, nextAt: now() + RETRY_BACKOFF_MS[Math.min(n, RETRY_BACKOFF_MS.length) - 1] });
    if (n >= MAX_ATTEMPTS) log(`feature ${row.feature_id} ${stage} notice for contact ${row.contact_id} on ${channel}: giving up after ${n} attempts (${code})`);
    if (failedOnce.has(key)) return;
    failedOnce.add(key);
    log(`feature ${row.feature_id} ${stage} notice for contact ${row.contact_id} not sent on ${channel}: ${code}${detail ? ` (${detail})` : ''}`);
    try {
      await db.logEvent('feature.progress_notice_failed', { ...ledgerIds(row, stage), channel, code });
    } catch (e) {
      log(`feature ${row.feature_id} failure not recorded: ${maskPhones(e.message)}`);
    }
  };

  const windowOpen = (row) => {
    if (!row.last_inbound_at) return false;
    if (shut.get(row.contact_id) === new Date(row.last_inbound_at).getTime()) return false;
    return new Date(row.last_inbound_at).getTime() > now() - PROGRESS_WINDOW_HOURS * MS_HOUR;
  };

  /** Where the live feature can be seen: the CRM, else the public site; null when neither is deployed. */
  const liveUrl = async (projectId) => {
    try {
      return (await db.crmUrl(projectId)) ?? (await db.siteUrl(projectId)) ?? null;
    } catch { return null; }
  };

  /**
   * The contact's copy. Never the PR: the repositories are private. The live
   * notice points at the deployed app the service already knows.
   */
  const noticeFor = async (row, stage) => {
    const locale = LOCALES.has(row.locale) ? row.locale : 'es';
    const vars = { id: row.feature_id, titulo: String(row.title ?? '').trim().slice(0, TITLE_MAX) }; // lang-sweep: allow
    if (stage === 'live') {
      const url = await liveUrl(row.project_id);
      return url ? t(locale, 'feature_progress_live', { ...vars, url }) : t(locale, 'feature_progress_live_nourl', vars);
    }
    return t(locale, `feature_progress_${stage}`, vars);
  };

  /** The team's line: Spanish HTML, the feature and where it is, never a phone. */
  const teamLine = async (row, stage) => {
    const url = stage === 'live' ? await liveUrl(row.project_id) : null;
    const who = escapeHtml(String(row.display_name ?? '').trim() || `contacto ${row.contact_id}`);
    const links = [row.pr_url && `<a href="${escapeAttr(row.pr_url)}">PR</a>`, url && `<a href="${escapeAttr(url)}">app</a>`].filter(Boolean).join(' · ');
    return `🔔 <b>Feature #${row.feature_id}</b> «${escapeHtml(String(row.title ?? '').slice(0, TITLE_MAX))}» está en <b>${escapeHtml(row.status)}</b>${links ? ` · ${links}` : ''}\n` // lang-sweep: allow
      + `La pidió ${who} por WhatsApp y está fuera de la ventana de 24 h: se le avisará por WhatsApp en su próximo mensaje.`; // lang-sweep: allow
  };

  /**
   * Tell the team on Telegram, once per stage. A failure is an event and no
   * ledger row; a timeout may have been delivered, so it is recorded as
   * uncertain and not repeated.
   */
  const toTelegram = async (row, stage) => {
    if (!mayTry(row, stage, 'telegram')) return;
    let code = null;
    try {
      const topic = await db.topicFor(row.project_id);
      if (!topic) code = 'no_topic';
      else {
        if (!notify) throw Object.assign(new Error('no Telegram notifier'), { notConfigured: true });
        await notify(String(topic), await teamLine(row, stage));
      }
    } catch (e) {
      code = telegramFailure(e);
    }
    if (code === 'timeout') {
      log(`feature ${row.feature_id} ${stage} Telegram notice timed out; recorded as uncertain, not repeated`);
      await ledger(row, stage, 'telegram', true);
      return;
    }
    if (code) {
      await failed(row, stage, 'telegram', code);
      return;
    }
    await ledger(row, stage, 'telegram');
  };

  /**
   * The contact's side of one row. Resolves with the stage when the row
   * still owes the team a Telegram line (the caller sends it, outside the
   * phone's queue), else null.
   */
  const deliverDirect = async (row, transport) => {
    const stage = STAGE_OF[row.status];
    if (!stage) return null;
    const told = new Set(row.told ?? []);
    const direct = transport.name === 'console' ? 'printed' : 'whatsapp';
    if (told.has(`${stage}:${direct}`)) return null;
    const teamOwed = direct === 'whatsapp' && !told.has(`${stage}:telegram`) ? stage : null;
    if (direct === 'whatsapp' && !windowOpen(row)) return teamOwed;
    if (!mayTry(row, stage, direct)) return null;
    const text = await noticeFor(row, stage);
    let uncertain = false;
    try {
      await transport.send(row.phone, text);
    } catch (e) {
      if (timedOut(e)) {
        // Twilio may have accepted it before the wait ran out: never twice.
        uncertain = true;
        log(`feature ${row.feature_id} ${stage} notice for contact ${row.contact_id} timed out; recorded as uncertain, not repeated`);
      } else {
        const code = twilioCode(e) ?? 'send_failed';
        if (code === OUTSIDE_WINDOW && direct === 'whatsapp') {
          // Twilio said at once that the window is shut: as if we had known.
          shut.set(row.contact_id, new Date(row.last_inbound_at).getTime());
          return teamOwed;
        }
        await failed(row, stage, direct, code, maskPhones(e.message));
        return null;
      }
    }
    // The history keeps what the contact was told, after the turn's reply.
    try {
      await db.saveMessage(row.contact_id, 'assistant', text);
    } catch (e) {
      log(`feature ${row.feature_id} notice not saved to the history of contact ${row.contact_id}: ${maskPhones(e.message)}`);
    }
    await ledger(row, stage, direct, uncertain);
    return null;
  };

  /**
   * The contact's side of every row, each on its own (one row throwing never
   * stops the others). Resolves with the rows that still owe a Telegram line.
   */
  const deliverDirectAll = async (rows, transport) => {
    const team = [];
    for (const row of rows) {
      try {
        const stage = await deliverDirect(row, transport);
        if (stage) team.push({ row, stage });
      } catch (e) {
        log(`feature ${row.feature_id} progress for contact ${row.contact_id} failed: ${maskPhones(e.message)}`);
      }
    }
    return team;
  };

  const deliverTeam = async (team) => {
    for (const { row, stage } of team) {
      try {
        await toTelegram(row, stage);
      } catch (e) {
        log(`feature ${row.feature_id} Telegram progress failed: ${maskPhones(e.message)}`);
      }
    }
  };

  /** Whether a row may still need something, judged without sending anything. */
  const owed = (row, transport) => {
    const stage = STAGE_OF[row.status];
    if (!stage) return false;
    const told = new Set(row.told ?? []);
    const direct = transport.name === 'console' ? 'printed' : 'whatsapp';
    if (told.has(`${stage}:${direct}`)) return false;
    return direct === 'printed' || windowOpen(row) || !told.has(`${stage}:telegram`);
  };

  const pendingFor = (contactId) => db.pendingProgress({ since, contactId: Number(contactId) });

  /**
   * Whatever this contact is owed, now. Called inside the contact's turn
   * (after the reply went out), so it never queues itself.
   */
  const deliverFor = async (contact, transport) => {
    await deliverTeam(await deliverDirectAll(await pendingFor(contact.id), transport));
  };

  /**
   * One pass over every contact with news. `runFor(phone, fn)` is the
   * handler's per-phone queue: a WhatsApp notice never interleaves with a
   * turn for the same phone, and the rows are read again inside it so a turn
   * that already delivered them is not repeated. The Telegram lines go out
   * after, outside the queue: they never hold up the contact's next turn.
   * Resolves with how many contacts were visited.
   */
  const tick = async (transport, runFor = (phone, fn) => fn()) => {
    const rows = await db.pendingProgress({ since });
    const contacts = new Map();
    for (const row of rows) if (owed(row, transport)) contacts.set(row.contact_id, row);
    for (const row of contacts.values()) {
      try {
        const team = await runFor(row.phone, async () => deliverDirectAll(await pendingFor(row.contact_id), transport));
        await deliverTeam(team ?? []);
      } catch (e) {
        log(`feature progress for contact ${row.contact_id} failed: ${maskPhones(e.message)}`);
      }
    }
    return contacts.size;
  };

  return { tick, deliverFor };
}
