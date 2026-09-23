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

export function createHandler({ config, db, agents, notify, transcriber = { enabled: false }, log = console.log, warn = console.warn, pocketBaseFor = createPocketBase, now = () => Date.now() }) {
  // One conversation at a time per phone: two messages typed quickly must be
  // answered in order, and the second must see the first in the history.
  const queues = new Map();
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
    if (isConsentYes(body) && !lead.consentimiento) {
      // Only a yes to a request on record flips the flag, with the exact text
      // that was shown; a record already true keeps its own evidence.
      const asked = await db.latestEvent('lead.consent_requested', lead.id, CONSENT_REQUEST_WINDOW_HOURS);
      if (asked) {
        const consentimiento_texto = String(asked.payload?.text || await consentCopy(pb, project, locale)).slice(0, CONSENT_TEXT_MAX);
        await pb.update('leads', lead.id, { consentimiento: true, consentimiento_en: at, consentimiento_texto });
        await db.logEvent('lead.consent_given', ids);
        return sendFixed(transport, phone, t(locale, 'consent_thanks'), ids);
      }
    }
    if (isOptOut(body)) {
      // The same place every opt-out ends: the flag, when, and what they wrote.
      await pb.update('leads', lead.id, { consentimiento: false, consentimiento_en: at, consentimiento_texto: body.slice(0, CONSENT_TEXT_MAX) });
      await db.logEvent('lead.consent_revoked', ids);
      return sendFixed(transport, phone, t(locale, 'consent_revoked'), ids);
    }
    await pb.create('actividades', { lead: lead.id, tipo: 'whatsapp', direccion: 'entrante', nota: body.slice(0, 2000), estado_envio: 'registrado' });
    await db.logEvent('lead.message_received', ids);
    if (!lead.consentimiento && !(await db.latestEvent('lead.consent_requested', lead.id, CONSENT_REMINDER_HOURS))) {
      return requestConsent(transport, phone, t(locale, 'consent_pending'), ids);
    }
    return null;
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
    return reply;
  };

  return {
    /** Queue an inbound message; resolves with the reply text (null if dropped or answered in silence). */
    handle(inbound, transport) {
      const key = normalizePhone(inbound.from) ?? '?';
      const prev = queues.get(key) ?? Promise.resolve();
      const next = prev.catch(() => {}).then(() => handleOne(inbound, transport));
      queues.set(key, next);
      next.finally(() => { if (queues.get(key) === next) queues.delete(key); });
      return next;
    },
  };
}
