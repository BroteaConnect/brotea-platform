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
// project_id, status, stage, channel, via}: one row per (feature, contact,
// stage, channel), channel `whatsapp`, `telegram` or `printed` (the console
// transport). A notice counts as sent once its row exists, so delivery is
// at-least-once: a row that fails to write after a send is sent again.
//
// Inside the window (or on the console) the contact gets the copy in their
// language. Outside it Twilio is never called: the project's Telegram topic
// gets one Spanish line once per stage, and the WhatsApp notice waits for the
// contact's next message. Twilio's 63016 (outside the window) is the same
// case. Failures are `feature.progress_notice_failed`, once per (feature,
// stage, channel) per process.
import { t, escapeHtml } from './copy.js';
import { maskPhones } from './rules.js';
import { telegramFailure } from './handle.js';

const MS_HOUR = 3_600_000;
// WhatsApp's window is 24 h; half an hour of margin so a notice is never
// racing its edge (a send Twilio refuses is only retried on the next tick).
export const PROGRESS_WINDOW_HOURS = 23.5;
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

export function createProgress({ db, notify, log = console.log, now = () => Date.now(), since }) {
  const failedOnce = new Set();
  // contact_id → the last inbound Twilio answered 63016 for: until the
  // contact writes again, their window is known to be shut.
  const shut = new Map();

  const ledgerIds = (row, stage) => ({
    feature_id: Number(row.feature_id), contact_id: Number(row.contact_id), project_id: Number(row.project_id),
    status: row.status, stage,
  });

  /** One failure event per (feature, stage, channel) per process; the log line follows the same rule. */
  const failed = async (row, stage, channel, code, detail) => {
    const key = `${row.feature_id}:${stage}:${channel}`;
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
    const links = [row.pr_url && `<a href="${escapeHtml(row.pr_url)}">PR</a>`, url && `<a href="${escapeHtml(url)}">app</a>`].filter(Boolean).join(' · ');
    return `🔔 <b>Feature #${row.feature_id}</b> «${escapeHtml(String(row.title ?? '').slice(0, TITLE_MAX))}» está en <b>${escapeHtml(row.status)}</b>${links ? ` · ${links}` : ''}\n` // lang-sweep: allow
      + `La pidió ${who} por WhatsApp y está fuera de la ventana de 24 h: se le avisará por WhatsApp en su próximo mensaje.`; // lang-sweep: allow
  };

  /** Tell the team on Telegram, once per stage; a failure is an event and no ledger row. */
  const toTelegram = async (row, stage) => {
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
    if (code) return failed(row, stage, 'telegram', code);
    await db.logEvent('feature.progress_notified', { ...ledgerIds(row, stage), channel: 'telegram', via: 'whatsapp' });
    return undefined;
  };

  /** Everything owed on one row; resolves when it is done or known to wait. */
  const deliverRow = async (row, transport) => {
    const stage = STAGE_OF[row.status];
    if (!stage) return;
    const told = new Set(row.told ?? []);
    const direct = transport.name === 'console' ? 'printed' : 'whatsapp';
    if (told.has(`${stage}:${direct}`)) return;
    if (direct === 'printed' || windowOpen(row)) {
      const text = await noticeFor(row, stage);
      try {
        await transport.send(row.phone, text);
      } catch (e) {
        const code = twilioCode(e) ?? 'send_failed';
        if (code !== OUTSIDE_WINDOW || direct === 'printed') return failed(row, stage, direct, code, maskPhones(e.message));
        // Twilio says the window is shut: the same as knowing it beforehand.
        shut.set(row.contact_id, new Date(row.last_inbound_at).getTime());
        return told.has(`${stage}:telegram`) ? undefined : toTelegram(row, stage);
      }
      // The history keeps what the contact was told, after the turn's reply.
      try {
        await db.saveMessage(row.contact_id, 'assistant', text);
      } catch (e) {
        log(`feature ${row.feature_id} notice not saved to the history of contact ${row.contact_id}: ${maskPhones(e.message)}`);
      }
      await db.logEvent('feature.progress_notified', { ...ledgerIds(row, stage), channel: direct, via: 'whatsapp' });
      return;
    }
    if (!told.has(`${stage}:telegram`)) await toTelegram(row, stage);
  };

  /** Deliver each row on its own: one row throwing never stops the others. */
  const deliverRows = async (rows, transport) => {
    for (const row of rows) {
      try {
        await deliverRow(row, transport);
      } catch (e) {
        log(`feature ${row.feature_id} progress for contact ${row.contact_id} failed: ${maskPhones(e.message)}`);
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

  /**
   * Whatever this contact is owed, now. Called inside the contact's turn
   * (after the reply went out), so it never queues itself.
   */
  const deliverFor = async (contact, transport) => {
    const rows = await db.pendingProgress({ since, contactId: Number(contact.id) });
    await deliverRows(rows, transport);
  };

  /**
   * One pass over every contact with news. `runFor(phone, fn)` is the
   * handler's per-phone queue: a notice never interleaves with a turn for
   * the same phone, and the rows are read again inside it so a turn that
   * already delivered them is not repeated. Resolves with how many contacts
   * were visited.
   */
  const tick = async (transport, runFor = (phone, fn) => fn()) => {
    const rows = await db.pendingProgress({ since });
    const contacts = new Map();
    for (const row of rows) if (owed(row, transport)) contacts.set(row.contact_id, row);
    for (const row of contacts.values()) {
      try {
        await runFor(row.phone, () => deliverFor({ id: row.contact_id }, transport));
      } catch (e) {
        log(`feature progress for contact ${row.contact_id} failed: ${maskPhones(e.message)}`);
      }
    }
    return contacts.size;
  };

  return { tick, deliverFor };
}
