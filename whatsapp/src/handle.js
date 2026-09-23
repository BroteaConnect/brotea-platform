// Transport-agnostic inbound handling: who is this, may they talk, answer,
// remember. Unknown senders are dropped in silence (an allowlist that replies
// advertises itself) and logged so a new contact can be added on purpose.
import { normalizePhone } from './rules.js';
import { createPocketBase } from './pocketbase.js';
import { t } from './copy.js';

export function createHandler({ config, db, agents, notify, log = console.log, pocketBaseFor = createPocketBase }) {
  // One conversation at a time per phone: two messages typed quickly must be
  // answered in order, and the second must see the first in the history.
  const queues = new Map();
  const pbs = new Map();

  const pbFor = (slug) => {
    if (!pbs.has(slug)) pbs.set(slug, pocketBaseFor(slug));
    return pbs.get(slug);
  };

  const handleOne = async ({ from, text, providerMessageId, hasMedia }, transport) => {
    const phone = normalizePhone(from);
    const contact = phone && await db.findContact(phone);
    if (!contact) {
      await db.logEvent('whatsapp.unknown_sender', { phone, preview: String(text ?? '').slice(0, 80) });
      log(`dropped message from unknown sender ${phone}`);
      return null;
    }
    const body = String(text ?? '').trim();
    if (!body) {
      const reply = t(contact.locale, hasMedia ? 'media_only' : 'empty');
      await transport.send(contact.phone, reply);
      return reply;
    }
    const pb = pbFor(contact.project_slug);
    if (!pb) throw new Error(`no PocketBase credentials for project ${contact.project_slug}`);

    await db.saveMessage(contact.id, 'user', body, providerMessageId);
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
    /** Queue an inbound message; resolves with the reply text (null if dropped). */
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
