// Transport-agnostic inbound handling: who is this, may they talk, answer,
// remember. A known contact gets the agent. An unknown sender never does:
// when the inbound project is known it becomes a lead in that project's CRM
// and is asked for consent with fixed copy; otherwise it is dropped in
// silence (an allowlist that replies advertises itself) and logged so a
// contact can be added on purpose.
//
// A voice note from a known contact is heard: downloaded through the
// transport, transcribed, and then handled as the text it says. Without a
// transcriber (no GROQ_API_KEY) the contact is told so in their language;
// a stranger's audio is dropped as any media-only message.
import { normalizePhone, leadPhoneE164, guessLocale, isConsentYes, isOptOut, maskPhones } from './rules.js';
import { createPocketBase, pbQuote } from './pocketbase.js';
import { t, escapeHtml } from './copy.js';

const MS_HOUR = 3_600_000;
// Strangers cost a CRM row and a message each, and a bot that answers every
// number on the internet is a target. Ceilings, not budgets: in memory, so a
// restart resets them.
export const STRANGER_TURNS_PER_HOUR = 3;
export const STRANGER_LEADS_PER_DAY = 50;
// The consent text goes on the lead (consentimiento_texto, 300 chars): the
// agency name is capped so the copy always fits with the site URL in it.
const AGENCY_NAME_MAX = 30;
const CONSENT_TEXT_MAX = 300;
const USER_ID = /^[a-z0-9]{15}$/;
const LOCALES = new Set(['es', 'en']);
// A yes to a request nobody remembers is not consent: the request must be on record.
const CONSENT_REQUEST_WINDOW_HOURS = 30 * 24;
const CONSENT_REMINDER_HOURS = 24;
// A voice note is a message, not a dictation: what goes to the model and into
// the history is cut here (a long file is still logged with its full size).
export const TRANSCRIPT_CHARS_MAX = 4000;
// A lead's message is a reply to a campaign when a WhatsApp send of that
// campaign reached them in the last week. Only sends that went out (or were
// simulated) link: an error or a row still `registrado` never reached anyone.
export const CAMPAIGN_REPLY_WINDOW_HOURS = 168;
export const SEEN_MAX = 2000;
const LIVE_SEND_STATES = ['enviado', 'entregado', 'abierto', 'click'];
const SIMULATED_SEND_STATE = 'simulado';
// One notice per lead and campaign per day: a chatty lead is linked on every
// message but the agent hears about the reply once.
const CAMPAIGN_NOTICE_DEDUPE_HOURS = 24;
// WhatsApp lets a business write freely only inside 24 h of the person's last message.
const AGENT_WINDOW_HOURS = 24;
const NOTICE_PREVIEW_CHARS = 200;
/** PocketBase's datetime form, for filters. */
const pbStamp = (ms) => new Date(ms).toISOString().replace('T', ' ');
/**
 * Why a Telegram send failed, as a code and never as text: the script's
 * error message quotes its own command line, which carries the lead's name
 * and words. timeout | exit_<n> | not_configured | spawn_error.
 */
export const telegramFailure = (e) => {
  if (e?.notConfigured) return 'not_configured';
  if (e?.killed || e?.signal) return 'timeout';
  if (Number.isInteger(e?.code)) return `exit_${e.code}`;
  return 'spawn_error';
};
/** Twilio's five-digit error code when the message carries one, else null. */
const twilioCode = (e) => (/\b(\d{5})\b/.exec(String(e?.message ?? e)) || [])[1] ?? null;

export function createHandler({ config, db, agents, notify, transcriber = { enabled: false }, progress = null, log = console.log, warn = console.warn, pocketBaseFor = createPocketBase, now = () => Date.now() }) {
  // One conversation at a time per phone: two messages typed quickly must be
  // answered in order, and the second must see the first in the history.
  const queues = new Map();
  // Twilio redelivers a webhook it thinks failed, with the same MessageSid.
  // Handled twice, one message would write two PocketBase activities, create a
  // lead twice or answer twice. The last SEEN_MAX sids are remembered in
  // process memory: a redelivery arrives seconds later, not across a restart.
  const seen = new Set();
  const pbs = new Map();
  const strangerTurns = new Map(); // phone → timestamps within the last hour
  let leadsToday = { day: '', n: 0 };
  const warnedOnce = new Set(); // inbound-project problems are said once per process

  const pbFor = (slug) => {
    if (!pbs.has(slug)) pbs.set(slug, pocketBaseFor(slug));
    return pbs.get(slug);
  };

  /** Turns this phone has had this hour, counting this one; 0 while under the ceiling. */
  const overTurnLimit = (phone) => {
    const since = now() - MS_HOUR;
    if (strangerTurns.size > 500) for (const [k, v] of strangerTurns) if (!v.some((x) => x > since)) strangerTurns.delete(k);
    const ts = (strangerTurns.get(phone) ?? []).filter((x) => x > since);
    ts.push(now());
    strangerTurns.set(phone, ts);
    return ts.length > STRANGER_TURNS_PER_HOUR ? ts.length : 0;
  };
  /** Leads this process would have created today, counting this one; 0 while under the ceiling. */
  const overLeadLimit = () => {
    const day = new Date(now()).toISOString().slice(0, 10);
    if (leadsToday.day !== day) leadsToday = { day, n: 0 };
    return leadsToday.n >= STRANGER_LEADS_PER_DAY ? leadsToday.n + 1 : 0;
  };

  const warnOnce = async (eventType, payload, message) => {
    if (warnedOnce.has(eventType)) return;
    warnedOnce.add(eventType);
    await db.logEvent(eventType, payload);
    warn(message);
  };

  /** The project a stranger belongs to: configured, or the only one with contacts; null otherwise. */
  const inboundProject = async () => {
    if (config.inboundProject) {
      const project = await db.projectBySlug(config.inboundProject);
      if (!project) await warnOnce('whatsapp.inbound_project_unknown', { slug: config.inboundProject }, `WHATSAPP_INBOUND_PROJECT=${config.inboundProject} names no project: unknown senders are dropped`);
      return project;
    }
    const rows = await db.contactsPerProject();
    if (rows.length === 1) return { id: rows[0].id, name: rows[0].name, slug: rows[0].slug };
    if (rows.length > 1) await warnOnce('whatsapp.inbound_project_ambiguous', { project_ids: rows.map((r) => r.id) }, `${rows.length} projects have WhatsApp contacts: set WHATSAPP_INBOUND_PROJECT or unknown senders are dropped`);
    return null;
  };

  const settingText = async (pb, key) => {
    const [row] = await pb.list('settings', { filter: `key = ${pbQuote(key)}`, perPage: 1, max: 1 });
    let v = row?.value;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
    return typeof v?.text === 'string' ? v.text.trim() : '';
  };

  /** The on-duty agent from settings, only when it names a real user. */
  const onDuty = async (pb) => {
    const id = await settingText(pb, 'agentes.guardia');
    if (!USER_ID.test(id)) return null;
    try {
      const u = await pb.getOne('users', id);
      return { id, name: String(u?.name ?? '').trim() };
    } catch { return null; }
  };

  /**
   * The consent request as sent, and as stored on the lead when accepted.
   * The agency is what the CRM settings say; failing that, the project's
   * name up to its " — tagline".
   */
  const consentCopy = async (pb, project, locale) => {
    const agencia = ((await settingText(pb, 'negocio.razonSocial')) || String(project.name).split(' — ')[0]).trim().slice(0, AGENCY_NAME_MAX);
    const url = await db.siteUrl(project.id);
    return t(locale, url ? 'consent_request' : 'consent_request_nourl', { agencia, url }).slice(0, CONSENT_TEXT_MAX);
  };

  /**
   * The lead behind a phone, matched on the unmistakable E.164 form of what
   * the CRM stores. The cheap pass wants the last nine digits contiguous; a
   * phone typed with spaces into the web form ("611 222 333") needs the
   * wider sweep on its last three digits.
   */
  const findLead = async (pb, phone) => {
    const same = (rows) => rows.find((l) => leadPhoneE164(l.telefono) === phone) ?? null;
    const exact = same(await pb.list('leads', { filter: `telefono ~ ${pbQuote(phone.slice(-9))}`, sort: '-created', max: 50 }));
    return exact ?? same(await pb.list('leads', { filter: `telefono ~ ${pbQuote(phone.slice(-3))}`, sort: '-created', max: 500 }));
  };

  /** Send fixed copy; a transport failure is an event, never a crash of the turn. */
  const sendFixed = async (transport, phone, text, ids) => {
    try {
      await transport.send(phone, text);
    } catch (e) {
      await db.logEvent('whatsapp.reply_failed', { ...ids, error: maskPhones(e.message).slice(0, 500) });
      log(`reply failed for ${ids.lead_id ? `lead ${ids.lead_id}` : `contact ${ids.contact_id}`}: ${maskPhones(e.message)}`);
      return null;
    }
    return text;
  };

  const notifyNewLead = async ({ project, lead, guardia, body }) => {
    if (!notify) return;
    try {
      const topic = await db.topicFor(project.id);
      if (!topic) return;
      const crm = await db.crmUrl(project.id);
      const who = guardia?.name ? escapeHtml(guardia.name) : 'nadie';
      // Telegram is where the team reads, and they read Spanish. No phone here.
      await notify(String(topic), `📥 Nuevo lead por WhatsApp: <b>${escapeHtml(lead.nombre)}</b> · asignado a ${who} · «${escapeHtml(body.slice(0, 200))}» · responde en 24 h o hará falta plantilla${crm ? ` · <a href="${crm}">CRM</a>` : ''}`); // lang-sweep: allow
    } catch (e) {
      log(`telegram notify failed for lead ${lead.id}: ${e.message}`);
    }
  };

  /**
   * The campaign send this lead's message answers: a WhatsApp `envios` row of
   * a campaign, created in the last CAMPAIGN_REPLY_WINDOW_HOURS, that went out.
   * The newest live send wins; the newest simulated one only when there is
   * no live one. Null when nothing links.
   */
  const recentCampaignSend = async (pb, leadId) => {
    const since = pbStamp(now() - CAMPAIGN_REPLY_WINDOW_HOURS * MS_HOUR);
    const states = [...LIVE_SEND_STATES, SIMULATED_SEND_STATE].map((x) => `estado = ${pbQuote(x)}`).join(' || ');
    const rows = await pb.list('envios', {
      filter: `lead = ${pbQuote(leadId)} && campana != '' && canal = 'whatsapp' && created >= ${pbQuote(since)} && (${states})`,
      sort: '-created', perPage: 50, max: 50,
    });
    const newest = (pick) => rows.filter(pick).sort((a, b) => String(b.created).localeCompare(String(a.created)))[0] ?? null;
    return newest((r) => LIVE_SEND_STATES.includes(r.estado)) ?? newest((r) => r.estado === SIMULATED_SEND_STATE);
  };

  /** The agent a campaign reply is for: the lead's assignee, else the on-duty agent; null when neither. */
  const agentFor = async (pb, lead) => {
    const id = String(lead.asignado ?? '');
    if (!USER_ID.test(id)) return onDuty(pb);
    try {
      const u = await pb.getOne('users', id);
      return { id, name: String(u?.name ?? '').trim() };
    } catch { return { id, name: '' }; }
  };

  const campaignName = async (pb, campanaId) => {
    try {
      const c = await pb.getOne('campanas', campanaId);
      return String(c?.nombre ?? '').trim() || campanaId;
    } catch { return campanaId; }
  };

  /**
   * Tell the agent a lead answered a campaign. Inside the agent's own 24-hour
   * window (their last real WhatsApp message) the notice goes to them on
   * WhatsApp; outside it Twilio is never called. Whenever the WhatsApp notice
   * did not really go out, the project's Telegram topic hears it (Spanish, no
   * phone). The outcome is always an event, whatever failed.
   */
  const notifyCampaignReply = async ({ pb, project, lead, agent, send, actividadId, body, transport }) => {
    let contact = null;
    let lookupError = null;
    try {
      if (agent) contact = await db.agentContact(project.id, agent.id);
    } catch (e) { lookupError = e; }
    const leadName = String(lead.nombre ?? '').trim() || lead.id;
    const campaign = await campaignName(pb, send.campana);
    const preview = body.slice(0, NOTICE_PREVIEW_CHARS);
    const out = {
      project_id: project.id, via: 'whatsapp', lead_id: lead.id, campana_id: send.campana, actividad_id: actividadId,
      agent_user_id: agent?.id ?? null, agent_contact_id: contact?.id ?? null,
    };
    if (!agent) out.whatsapp = 'no_agent';
    else if (lookupError) {
      out.whatsapp = 'failed';
      log(`agent contact lookup failed for lead ${lead.id}: ${maskPhones(lookupError.message)}`);
    } else if (!contact) out.whatsapp = 'no_contact';
    else if (!contact.last_inbound_at || new Date(contact.last_inbound_at).getTime() <= now() - AGENT_WINDOW_HOURS * MS_HOUR) out.whatsapp = 'outside_window';
    else {
      const agentLocale = LOCALES.has(contact.locale) ? contact.locale : 'es';
      const text = t(agentLocale, 'campaign_reply_notice', { nombre: leadName, campana: campaign, mensaje: preview }); // lang-sweep: allow
      try {
        await transport.send(contact.phone, text);
        out.whatsapp = transport.name === 'console' ? 'printed' : 'sent';
      } catch (e) {
        out.whatsapp = 'failed';
        const code = twilioCode(e);
        if (code) out.whatsapp_code = code;
        log(`campaign reply notice failed for lead ${lead.id}: ${maskPhones(e.message)}`);
      }
      if (out.whatsapp !== 'failed') {
        // The agent's history keeps that they were told, not the lead's words.
        try {
          await db.saveMessage(contact.id, 'assistant', t(agentLocale, 'campaign_reply_history', { nombre: leadName, campana: campaign })); // lang-sweep: allow
        } catch (e) {
          log(`campaign reply notice not saved to the history of contact ${contact.id}: ${maskPhones(e.message)}`);
        }
      }
    }
    if (out.whatsapp === 'sent') out.telegram = 'not_needed';
    else {
      try {
        const topic = await db.topicFor(project.id);
        if (!topic) out.telegram = 'no_topic';
        else {
          if (!notify) throw Object.assign(new Error('no Telegram notifier'), { notConfigured: true });
          const crm = await db.crmUrl(project.id);
          const who = agent ? escapeHtml(agent.name || contact?.display_name || agent.id) : 'nadie';
          // Telegram is where the team reads, and they read Spanish. No phone here.
          await notify(String(topic), `📣 Respuesta a campaña: <b>${escapeHtml(leadName)}</b> · campaña <b>${escapeHtml(campaign)}</b> · agente ${who} · «${escapeHtml(preview)}»${crm ? ` · <a href="${crm}">CRM</a>` : ''}`); // lang-sweep: allow
          out.telegram = 'sent';
        }
      } catch (e) {
        out.telegram = 'failed';
        out.telegram_error = telegramFailure(e);
        log(`telegram campaign reply notice failed for lead ${lead.id}: ${out.telegram_error}`);
      }
    }
    out.notified = out.whatsapp === 'sent' || out.telegram === 'sent';
    await db.logEvent('campana.reply_notice', out);
    return out;
  };

  const createLead = async ({ pb, project, phone, body, profileName }, transport) => {
    const n = overLeadLimit();
    if (n) {
      await db.logEvent('whatsapp.unknown_rate_limited', { n, limit: 'leads_per_day', project_id: project.id });
      log('unknown sender not turned into a lead: daily ceiling reached');
      return null;
    }
    const locale = guessLocale(body);
    const guardia = await onDuty(pb);
    const nombre = String(profileName ?? '').trim().slice(0, 80) || t(locale, 'lead_placeholder_name');
    const lead = await pb.create('leads', {
      nombre, telefono: phone, mensaje: body.slice(0, 2000), etapa: 'nuevo', origen: 'whatsapp', idioma: locale, // lang-sweep: allow
      canal_preferido: 'whatsapp', consentimiento: false, ...(guardia ? { asignado: guardia.id } : {}),
    });
    leadsToday.n++;
    const ids = { project_id: project.id, via: 'whatsapp', lead_id: lead.id };
    await db.logEvent('lead.created', { ...ids, origen: 'whatsapp', contact_id: null, assigned: !!guardia });
    // The first message is an inbound activity like every later one: the
    // chassis reads exactly such a row to know the lead's 24-hour window is open.
    try {
      await pb.create('actividades', { lead: lead.id, tipo: 'whatsapp', direccion: 'entrante', nota: body.slice(0, 2000), estado_envio: 'registrado' });
    } catch (e) {
      await db.logEvent('whatsapp.activity_failed', { ...ids, error: maskPhones(e.message).slice(0, 500) }).catch(() => {});
      log(`inbound activity not written for lead ${lead.id}: ${maskPhones(e.message)}`);
    }
    // The team hears about the lead whether or not the request went out: a
    // row in the CRM with no message behind it is exactly what they must see.
    try {
      return await requestConsent(transport, phone, await consentCopy(pb, project, locale), ids);
    } finally {
      await notifyNewLead({ project, lead: { ...lead, nombre }, guardia, body });
    }
  };

  /** Send the consent request and put it on record only when it went out; the record carries the text shown. */
  const requestConsent = async (transport, phone, text, ids) => {
    const sent = await sendFixed(transport, phone, text, ids);
    if (sent) await db.logEvent('lead.consent_requested', { ...ids, text: sent });
    return sent;
  };

  const answerLead = async ({ pb, project, lead, phone, body }, transport) => {
    const locale = LOCALES.has(lead.idioma) ? lead.idioma : guessLocale(body); // lang-sweep: allow
    const ids = { project_id: project.id, via: 'whatsapp', lead_id: lead.id };
    const at = new Date(now()).toISOString();
    // A campaign link is extra: a failed read never costs the lead their
    // opt-out, their activity or their consent reminder.
    let send = null;
    try {
      send = await recentCampaignSend(pb, lead.id);
    } catch (e) {
      await db.logEvent('campana.link_failed', { project_id: project.id, lead_id: lead.id, error: maskPhones(e.message).slice(0, 300) }).catch(() => {});
      log(`campaign link not read for lead ${lead.id}: ${maskPhones(e.message)}`);
    }
    const campaignIds = send ? { ...ids, campana_id: send.campana } : ids;
    if (isConsentYes(body) && !lead.consentimiento) {
      // Only a yes to a request on record flips the flag, with the exact text
      // that was shown; a record already true keeps its own evidence.
      const asked = await db.latestEvent('lead.consent_requested', lead.id, CONSENT_REQUEST_WINDOW_HOURS);
      if (asked) {
        const consentimiento_texto = String(asked.payload?.text || await consentCopy(pb, project, locale)).slice(0, CONSENT_TEXT_MAX);
        await pb.update('leads', lead.id, { consentimiento: true, consentimiento_en: at, consentimiento_texto });
        await db.logEvent('lead.consent_given', campaignIds);
        return sendFixed(transport, phone, t(locale, 'consent_thanks'), ids);
      }
    }
    if (isOptOut(body)) {
      // The same place every opt-out ends: the flag, when, and what they wrote.
      await pb.update('leads', lead.id, { consentimiento: false, consentimiento_en: at, consentimiento_texto: body.slice(0, CONSENT_TEXT_MAX) });
      await db.logEvent('lead.consent_revoked', campaignIds);
      return sendFixed(transport, phone, t(locale, 'consent_revoked'), ids);
    }
    const actividad = await pb.create('actividades', {
      lead: lead.id, tipo: 'whatsapp', direccion: 'entrante', nota: body.slice(0, 2000), estado_envio: 'registrado',
      ...(send ? { campana: send.campana } : {}),
    });
    await db.logEvent('lead.message_received', campaignIds);
    let reply = null;
    if (!lead.consentimiento && !(await db.latestEvent('lead.consent_requested', lead.id, CONSENT_REMINDER_HOURS))) {
      reply = await requestConsent(transport, phone, t(locale, 'consent_pending'), ids);
    }
    if (send) {
      // The link is on record before anyone is told, so a notice that fails
      // never costs the reply its campaign. Neither lookup may stop the link.
      let agent = null;
      try { agent = await agentFor(pb, lead); } catch (e) { log(`agent not resolved for lead ${lead.id}: ${maskPhones(e.message)}`); }
      // Only a notice that reached someone silences the next day's; an unreadable record means due.
      let noticeDue = true;
      try {
        noticeDue = !(await db.latestEvent('campana.reply_notice', lead.id, CAMPAIGN_NOTICE_DEDUPE_HOURS, { campana_id: send.campana, notified: true }));
      } catch (e) { log(`notice dedupe not read for lead ${lead.id}: ${maskPhones(e.message)}`); }
      const sentAt = Date.parse(String(send.created).replace(' ', 'T'));
      await db.logEvent('campana.reply_linked', {
        ...campaignIds, envio_id: send.id, envio_estado: send.estado, actividad_id: actividad?.id ?? null,
        hours_since_send: Number.isFinite(sentAt) ? Math.round((now() - sentAt) / MS_HOUR * 10) / 10 : null,
        agent_user_id: agent?.id ?? null, notice_due: noticeDue,
      });
      if (noticeDue) {
        try {
          await notifyCampaignReply({ pb, project, body, transport, lead, agent, send, actividadId: actividad?.id ?? null });
        } catch (e) {
          // Only the event write itself can land here; the link is already on record.
          log(`campaign reply notice not recorded for lead ${lead.id}: ${maskPhones(e.message)}`);
        }
      }
    }
    return reply;
  };

  const handleStranger = async ({ phone, body, profileName }, transport) => {
    const drop = async () => {
      await db.logEvent('whatsapp.unknown_sender', { phone, preview: body.slice(0, 80) });
      log(`dropped message from unknown sender ${phone}`);
      return null;
    };
    if (!phone || !body) return drop();
    const project = await inboundProject();
    if (!project) return drop();
    // A yes or an opt-out never calls the model or creates a lead, and an
    // ignored opt-out is the one thing this path may never do.
    const control = isOptOut(body) || isConsentYes(body);
    const n = control ? 0 : overTurnLimit(phone);
    if (n) {
      await db.logEvent('whatsapp.unknown_rate_limited', { n, limit: 'turns_per_hour', project_id: project.id });
      log('unknown sender over the hourly ceiling, ignored');
      return null;
    }
    const pb = pbFor(project.slug);
    if (!pb) {
      log(`no PocketBase credentials for project ${project.slug}`);
      return drop();
    }
    const lead = await findLead(pb, phone);
    const turn = { pb, project, phone, body, profileName };
    if (lead) return answerLead({ ...turn, lead }, transport);
    // "BAJA" from a number the CRM has never seen: nothing to leave, nothing to create.
    return isOptOut(body) ? drop() : createLead(turn, transport);
  };

  /** The first media item when it is audio; images and documents stay "text only". */
  const audioOf = (media) => {
    const first = Array.isArray(media) ? media[0] : null;
    return first && /^audio\//i.test(String(first.contentType ?? '')) ? first : null;
  };

  /**
   * A voice note becomes the words of the turn. Without a transcriber the
   * contact is told so; a download or transcription that fails is said the
   * same way and logged with the error, never with the audio or the words.
   * Resolves `{ text, seconds }`, or `{ reply }` when the turn ended in a
   * fixed answer.
   */
  const hear = async (contact, audio, transport) => {
    const ids = { contact_id: contact.id, project_id: contact.project_id, via: 'whatsapp' };
    // A transport failure here is an event, as everywhere else, never a throw.
    const said = async (key) => ({ reply: await sendFixed(transport, contact.phone, t(contact.locale, key), ids) });
    if (!transcriber?.enabled) {
      await db.logEvent('whatsapp.audio_unavailable', ids);
      return said('audio_unavailable');
    }
    try {
      if (typeof transport.fetchMedia !== 'function') throw new Error(`the ${transport.name ?? 'current'} transport cannot fetch media`);
      const { bytes, contentType } = await transport.fetchMedia(audio.url);
      // The form's type is signed by Twilio and is what audioOf trusted; the storage hop's header is the fallback.
      const type = audio.contentType || contentType || '';
      const heard = await transcriber.transcribe({ bytes, contentType: type, language: contact.locale || 'es' });
      const text = String(heard.text ?? '').slice(0, TRANSCRIPT_CHARS_MAX);
      if (!text) throw new Error('empty transcript');
      const truncated = heard.text.length > text.length;
      await db.logEvent('whatsapp.transcribed', { ...ids, chars: text.length, seconds: heard.seconds ?? null, content_type: type, ...(truncated ? { truncated: true } : {}) });
      return { text };
    } catch (e) {
      await db.logEvent('whatsapp.audio_failed', { ...ids, error: maskPhones(e.message).slice(0, 300), status: e.status ?? null });
      log(`audio failed for contact ${contact.id}: ${maskPhones(e.message)}`);
      return said('audio_failed');
    }
  };

  const handleOne = async ({ from, text, providerMessageId, hasMedia, media, profileName }, transport) => {
    const phone = normalizePhone(from);
    const contact = phone && await db.findContact(phone);
    let body = String(text ?? '').trim();
    if (!contact) return handleStranger({ phone, body, profileName }, transport);
    const audio = audioOf(media);
    // The stored turn keeps a mark so the history reads as what it was.
    let stored = body;
    if (audio) {
      const heard = await hear(contact, audio, transport);
      if ('reply' in heard) return heard.reply;
      body = [body, heard.text].filter(Boolean).join('\n');
      stored = [stored, `🎤 ${heard.text}`].filter(Boolean).join('\n');
    }
    if (!body) {
      const reply = t(contact.locale, hasMedia || (media?.length ?? 0) > 0 ? 'media_only' : 'empty');
      await transport.send(contact.phone, reply);
      return reply;
    }
    const pb = pbFor(contact.project_slug);
    if (!pb) throw new Error(`no PocketBase credentials for project ${contact.project_slug}`);

    await db.saveMessage(contact.id, 'user', stored, providerMessageId);
    let reply;
    try {
      reply = await agents.reply(contact, body, { pb, notify, transport });
    } catch (e) {
      await db.logEvent('whatsapp.reply_failed', {
        contact_id: contact.id, project_id: contact.project_id, error: String(e.message).slice(0, 500),
      });
      log(`reply failed for ${contact.phone}: ${e.message}`);
      reply = t(contact.locale, 'error');
      await transport.send(contact.phone, reply);
      return reply;
    }
    await db.saveMessage(contact.id, 'assistant', reply);
    await transport.send(contact.phone, reply);
    await db.logEvent('whatsapp.replied', {
      contact_id: contact.id, project_id: contact.project_id, chars_in: body.length, chars_out: reply.length,
    });
    // The contact's message has just opened their 24-hour window: any
    // feature news waiting for them goes out now, after the reply, so the
    // history reads in the order they saw it. Never at the turn's expense.
    if (progress) {
      try {
        await progress.deliverFor(contact, transport);
      } catch (e) {
        log(`feature progress for contact ${contact.id} failed: ${maskPhones(e.message)}`);
      }
    }
    return reply;
  };

  /** Run `fn` in this phone's queue: after whatever is in flight for it, before whatever comes next. */
  const runFor = (phone, fn) => {
    const key = normalizePhone(phone) ?? '?';
    const prev = queues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    queues.set(key, next);
    next.finally(() => { if (queues.get(key) === next) queues.delete(key); }).catch(() => {});
    return next;
  };

  return {
    /** Queue an inbound message; resolves with the reply text (null if dropped or answered in silence). */
    handle(inbound, transport) {
      const sid = inbound.providerMessageId;
      if (sid) {
        if (seen.has(sid)) {
          log(`duplicate delivery of ${sid} ignored`);
          return Promise.resolve(null);
        }
        seen.add(sid);
        if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
      }
      return runFor(inbound.from, () => handleOne(inbound, transport));
    },
    /**
     * Run work for a phone in the same queue as its turns (the feature
     * progress poller): it never interleaves with a conversation.
     */
    runFor,
  };
}
