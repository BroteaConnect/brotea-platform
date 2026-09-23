import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, TRANSCRIPT_CHARS_MAX } from './handle.js';

const contact = { id: 7, phone: '+34600000000', display_name: 'Ana', role: 'manager', locale: 'es', project_id: 14, project_slug: 'inmobiliaria', project_name: 'Inmobiliaria' };

function fakeDb() {
  const events = []; const messages = [];
  return {
    events, messages,
    logEvent: async (t, p) => { events.push({ t, p }); },
    findContact: async (phone) => (phone === contact.phone ? contact : null),
    contactsPerProject: async () => [],
    loadHistory: async () => messages.map(({ role, content }) => ({ role, content })),
    saveMessage: async (id, role, content) => { messages.push({ id, role, content }); },
  };
}
const fakeTransport = () => { const sent = []; return { sent, send: async (to, text) => { sent.push({ to, text }); } }; };
const config = { historyTurns: 30 };
// The real handler resolves PocketBase credentials per project slug from
// ~/.config/brotea; tests must not depend on what this machine has.
const pocketBaseFor = (slug) => (slug === 'inmobiliaria' ? { slug } : null);

test('unknown senders get nothing back and leave an event', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'x' }, log: () => {} });
  const r = await h.handle({ from: 'whatsapp:+10000000000', text: 'hola' }, tr);
  assert.equal(r, null);
  assert.equal(tr.sent.length, 0);
  assert.equal(db.events[0].t, 'whatsapp.unknown_sender');
  assert.equal(db.events[0].p.phone, '+10000000000');
});

test('a known contact is answered, both turns remembered, and the reply logged', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const agents = { reply: async (c, text) => `eco: ${text}` };
  const h = createHandler({ config, db, pocketBaseFor, agents, log: () => {} });
  const r = await h.handle({ from: 'whatsapp:+34600000000', text: '  leads sin contactar ' }, tr);
  assert.equal(r, 'eco: leads sin contactar');
  assert.deepEqual(tr.sent, [{ to: '+34600000000', text: 'eco: leads sin contactar' }]);
  assert.deepEqual(db.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(db.events.at(-1).t, 'whatsapp.replied');
});

test('messages from one phone are answered in order, each seeing the previous', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const agents = { reply: async (c, text) => { await new Promise((r) => setTimeout(r, text === 'a' ? 30 : 1)); return `${(await db.loadHistory()).length}:${text}`; } };
  const h = createHandler({ config, db, pocketBaseFor, agents, log: () => {} });
  const [a, b] = await Promise.all([
    h.handle({ from: contact.phone, text: 'a' }, tr),
    h.handle({ from: contact.phone, text: 'b' }, tr),
  ]);
  assert.equal(a, '1:a');
  assert.equal(b, '3:b');
});

test('an agent failure becomes a fixed apology and an event, not silence', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { throw new Error('boom'); } }, log: () => {} });
  await h.handle({ from: contact.phone, text: 'hola' }, tr);
  assert.equal(tr.sent.length, 1);
  assert.equal(db.events.at(-1).t, 'whatsapp.reply_failed');
  assert.match(db.events.at(-1).p.error, /boom/);
});

test('an empty or media-only message gets the fixed answer without a model call', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  let called = 0;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { called++; return 'x'; } }, log: () => {} });
  await h.handle({ from: contact.phone, text: '', hasMedia: true }, tr);
  assert.equal(called, 0);
  assert.equal(tr.sent.length, 1);
});

test('the transport that answers the turn is the one the agent gets to send with', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  let seen;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async (c, text, deps) => { seen = deps; return 'x'; } }, log: () => {} });
  await h.handle({ from: contact.phone, text: 'hola' }, tr);
  assert.equal(seen.transport, tr);
  assert.deepEqual(seen.pb, { slug: 'inmobiliaria' });
});

// -- Voice notes are heard as text -----------------------------------------------------------------

const voice = { url: 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1', contentType: 'audio/ogg' };
const audioTransport = (bytes = Buffer.from('OggS')) => {
  const tr = fakeTransport();
  tr.fetched = [];
  tr.fetchMedia = async (url) => { tr.fetched.push(url); return { bytes, contentType: 'audio/ogg' }; };
  return tr;
};
const fakeTranscriber = (text = 'quiero ver los leads de hoy') => {
  const calls = [];
  return { calls, enabled: true, transcribe: async (input) => { calls.push(input); return { text, seconds: 4.2 }; } };
};

test('a voice note with no transcriber gets the "not yet" line and an event, and the model is never called', async () => {
  const db = fakeDb(); const tr = audioTransport();
  let called = 0;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => { called++; return 'x'; } }, log: () => {} });
  const r = await h.handle({ from: contact.phone, text: '', hasMedia: true, media: [voice] }, tr);
  assert.equal(r, 'Todavía no puedo escuchar notas de voz; escríbeme el mensaje y lo atiendo.'); // lang-sweep: allow
  assert.deepEqual(tr.sent, [{ to: contact.phone, text: r }]);
  assert.equal(called, 0);
  assert.equal(tr.fetched.length, 0);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.audio_unavailable']);
  assert.deepEqual(db.events[0].p, { contact_id: 7, project_id: 14, via: 'whatsapp' });
  assert.equal(db.messages.length, 0);
});

test('a voice note is transcribed, logged by size only, then answered as the text it says', async () => {
  const db = fakeDb(); const tr = audioTransport(); const transcriber = fakeTranscriber();
  const agents = { reply: async (c, text) => `eco: ${text}` };
  const h = createHandler({ config, db, pocketBaseFor, agents, transcriber, log: () => {} });
  const r = await h.handle({ from: contact.phone, text: '', providerMessageId: 'MM1', hasMedia: true, media: [voice] }, tr);
  assert.equal(r, 'eco: quiero ver los leads de hoy');
  assert.deepEqual(tr.fetched, [voice.url]);
  assert.equal(transcriber.calls.length, 1);
  assert.equal(transcriber.calls[0].language, 'es');
  assert.equal(transcriber.calls[0].contentType, 'audio/ogg');
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.transcribed', 'whatsapp.replied']);
  assert.deepEqual(db.events[0].p, { contact_id: 7, project_id: 14, via: 'whatsapp', chars: 27, seconds: 4.2, content_type: 'audio/ogg' });
  assert.equal(JSON.stringify(db.events).includes('quiero'), false);
  assert.equal(db.events[1].p.contact_id, 7);
  assert.equal(db.events[1].p.chars_in, 27);
  assert.deepEqual(db.messages.map((m) => [m.role, m.content]), [['user', '🎤 quiero ver los leads de hoy'], ['assistant', r]]);
  assert.deepEqual(tr.sent, [{ to: contact.phone, text: r }]);
});

test('a download or transcription failure is said in one line and logged without the words', async () => {
  const db = fakeDb();
  let called = 0;
  const agents = { reply: async () => { called++; return 'x'; } };
  const down = audioTransport();
  down.fetchMedia = async () => { throw new Error('Twilio media 404: download failed for +34600000000'); };
  const h = createHandler({ config, db, pocketBaseFor, agents, transcriber: fakeTranscriber(), log: () => {} });
  const r = await h.handle({ from: contact.phone, text: '', hasMedia: true, media: [voice] }, down);
  assert.equal(r, 'No he podido escuchar la nota de voz; ¿me lo escribes?');
  assert.deepEqual(down.sent, [{ to: contact.phone, text: r }]);
  assert.equal(db.events.at(-1).t, 'whatsapp.audio_failed');
  assert.match(db.events.at(-1).p.error, /Twilio media 404/);
  assert.doesNotMatch(db.events.at(-1).p.error, /600000000/);
  assert.equal(db.events.at(-1).p.status, null);

  const tr = audioTransport();
  const broken = { enabled: true, transcribe: async () => { throw Object.assign(new Error('Groq 429: rate limited'), { status: 429 }); } };
  const h2 = createHandler({ config, db, pocketBaseFor, agents, transcriber: broken, log: () => {} });
  await h2.handle({ from: contact.phone, text: '', hasMedia: true, media: [voice] }, tr);
  assert.equal(db.events.at(-1).t, 'whatsapp.audio_failed');
  assert.equal(db.events.at(-1).p.status, 429);
  const silent = { enabled: true, transcribe: async () => ({ text: '' }) };
  const h3 = createHandler({ config, db, pocketBaseFor, agents, transcriber: silent, log: () => {} });
  assert.match(await h3.handle({ from: contact.phone, text: '', hasMedia: true, media: [voice] }, tr), /No he podido escuchar/);
  assert.match(db.events.at(-1).p.error, /empty transcript/);
  assert.equal(called, 0);
  assert.equal(db.messages.length, 0);
});

test('a long transcript is cut before the model and the history, and the event says so', async () => {
  const db = fakeDb(); const tr = audioTransport();
  const transcriber = fakeTranscriber('x'.repeat(TRANSCRIPT_CHARS_MAX + 500));
  let got;
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async (c, text) => { got = text; return 'ok'; } }, transcriber, log: () => {} });
  await h.handle({ from: contact.phone, text: '', media: [voice] }, tr);
  assert.equal(got.length, TRANSCRIPT_CHARS_MAX);
  assert.equal(db.messages[0].content, `🎤 ${'x'.repeat(TRANSCRIPT_CHARS_MAX)}`);
  assert.equal(db.events[0].t, 'whatsapp.transcribed');
  assert.equal(db.events[0].p.chars, TRANSCRIPT_CHARS_MAX);
  assert.equal(db.events[0].p.truncated, true);
  // A short one is not marked at all.
  const db2 = fakeDb();
  const h2 = createHandler({ config, db: db2, pocketBaseFor, agents: { reply: async () => 'ok' }, transcriber: fakeTranscriber('corto'), log: () => {} });
  await h2.handle({ from: contact.phone, text: '', media: [voice] }, tr);
  assert.equal('truncated' in db2.events[0].p, false);
});

test('the form\'s signed content type wins over the storage header, and a failed fixed reply is an event, not a throw', async () => {
  const db = fakeDb(); const transcriber = fakeTranscriber();
  const tr = audioTransport();
  tr.fetchMedia = async () => ({ bytes: Buffer.from('OggS'), contentType: 'application/octet-stream' });
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'ok' }, transcriber, log: () => {} });
  await h.handle({ from: contact.phone, text: '', media: [voice] }, tr);
  assert.equal(transcriber.calls[0].contentType, 'audio/ogg');
  assert.equal(db.events[0].p.content_type, 'audio/ogg');

  const mute = { send: async () => { throw new Error('Twilio 400: +34600000000 is unreachable'); } };
  const h2 = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'ok' }, log: () => {} });
  assert.equal(await h2.handle({ from: contact.phone, text: '', media: [voice] }, mute), null);
  assert.deepEqual(db.events.slice(-2).map((e) => e.t), ['whatsapp.audio_unavailable', 'whatsapp.reply_failed']);
  assert.doesNotMatch(db.events.at(-1).p.error, /600000000/);
  assert.equal(db.events.at(-1).p.contact_id, 7);
});

test('a transport with no media download (the console) fails the audio turn softly', async () => {
  const db = fakeDb(); const tr = fakeTransport();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'x' }, transcriber: fakeTranscriber(), log: () => {} });
  assert.match(await h.handle({ from: contact.phone, text: '', media: [voice] }, tr), /No he podido escuchar/);
  assert.equal(db.events.at(-1).t, 'whatsapp.audio_failed');
  assert.match(db.events.at(-1).p.error, /cannot fetch media/);
});

test('a picture or a document from a contact still gets the text-only line; a stranger\'s voice note is dropped', async () => {
  const db = fakeDb(); const tr = audioTransport(); const transcriber = fakeTranscriber();
  const h = createHandler({ config, db, pocketBaseFor, agents: { reply: async () => 'x' }, transcriber, log: () => {} });
  const r = await h.handle({ from: contact.phone, text: '', hasMedia: true, media: [{ url: voice.url, contentType: 'image/jpeg' }] }, tr);
  assert.equal(r, 'Solo leo texto por ahora. Cuéntame en un mensaje qué necesitas.'); // lang-sweep: allow
  assert.equal(tr.fetched.length, 0);
  assert.equal(transcriber.calls.length, 0);
  assert.equal(db.events.length, 0);

  const s = await h.handle({ from: 'whatsapp:+10000000000', text: '', hasMedia: true, media: [voice] }, tr);
  assert.equal(s, null);
  assert.equal(tr.fetched.length, 0);
  assert.equal(transcriber.calls.length, 0);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.unknown_sender']);
});

// -- Unknown senders become leads when the inbound project is known ---------------------------

const project = { id: 14, name: 'Inmobiliaria', slug: 'inmobiliaria' };
const stranger = '+34611222333';

/** A CRM in memory: leads found by the last nine digits, settings by key, writes recorded. */
function fakePb({ leads = [], settings = {}, users = {} } = {}) {
  const writes = [];
  let seq = 0;
  return {
    writes, leads,
    list: async (collection, { filter }) => {
      if (collection === 'settings') {
        const key = /key = '([^']+)'/.exec(filter)?.[1];
        return key in settings ? [{ key, value: settings[key] }] : [];
      }
      if (collection === 'leads') {
        const digits = /telefono ~ '([^']+)'/.exec(filter)?.[1];
        return leads.filter((l) => String(l.telefono).includes(digits));
      }
      return [];
    },
    getOne: async (collection, id) => {
      if (collection === 'users' && users[id]) return users[id];
      throw new Error(`${collection} ${id}: 404`);
    },
    create: async (collection, body) => {
      const row = { id: `${collection}${++seq}`.padEnd(15, '0'), ...body };
      writes.push({ op: 'create', collection, body });
      if (collection === 'leads') leads.push(row);
      return row;
    },
    update: async (collection, id, body) => {
      writes.push({ op: 'update', collection, id, body });
      const row = leads.find((l) => l.id === id);
      if (row) Object.assign(row, body);
      return row ?? { id, ...body };
    },
  };
}

function strangerDb({ inbound = [project] } = {}) {
  const db = fakeDb();
  db.projectBySlug = async (slug) => (slug === project.slug ? project : null);
  db.contactsPerProject = async () => inbound.map((p) => ({ ...p, contacts: 2 }));
  db.siteUrl = async () => 'https://inmobiliaria.example';
  db.crmUrl = async () => 'https://crm-inmobiliaria.example';
  db.topicFor = async () => 4242;
  // The events this run logged are the record the handler reads back.
  db.latestEvent = async (type, leadId) => {
    const e = [...db.events].reverse().find((x) => x.t === type && x.p.lead_id === leadId);
    return e ? { payload: e.p, created_at: new Date() } : null;
  };
  return db;
}
const fakeNotify = () => { const sent = []; const fn = async (topic, text) => { sent.push({ topic, text }); }; fn.sent = sent; return fn; };
const strangerHandler = ({ db, pb, notify, cfg = { ...config, inboundProject: 'inmobiliaria' } }) =>
  createHandler({ config: cfg, db, pocketBaseFor: () => pb, agents: { reply: async () => { throw new Error('the model must never see a stranger'); } }, notify, log: () => {}, warn: () => {} });

test('an unknown sender with text becomes a lead, is asked for consent, and the team hears', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const notify = fakeNotify();
  const pb = fakePb({ settings: { 'agentes.guardia': { v: 1, text: 'abcdefghij12345' }, 'negocio.razonSocial': { v: 1, text: 'Casas del Sur' } }, users: { abcdefghij12345: { id: 'abcdefghij12345', name: 'Marta' } } });
  const h = strangerHandler({ db, pb, notify });
  const r = await h.handle({ from: `whatsapp:${stranger}`, text: 'Hola, busco un piso en el centro <3', profileName: ' Pepe ' }, tr);

  const created = pb.writes.find((w) => w.op === 'create' && w.collection === 'leads').body;
  assert.equal(created.origen, 'whatsapp');
  assert.equal(created.nombre, 'Pepe');
  assert.equal(created.telefono, stranger);
  assert.equal(created.etapa, 'nuevo');
  assert.equal(created.idioma, 'es');
  assert.equal(created.canal_preferido, 'whatsapp');
  assert.equal(created.consentimiento, false);
  assert.equal(created.asignado, 'abcdefghij12345');

  const types = db.events.map((e) => e.t);
  assert.deepEqual(types, ['lead.created', 'lead.consent_requested']);
  for (const e of db.events) { assert.equal(e.p.via, 'whatsapp'); assert.equal(e.p.lead_id, pb.leads[0].id); assert.equal(e.p.project_id, 14); }
  assert.equal(db.events[0].p.origen, 'whatsapp');
  assert.equal(db.events[0].p.assigned, true);
  assert.equal(db.events[0].p.contact_id, null);
  assert.equal(db.events[1].p.text, r);

  assert.equal(tr.sent.length, 1);
  assert.equal(tr.sent[0].to, stranger);
  assert.equal(tr.sent[0].text, r);
  assert.match(r, /Casas del Sur/);
  assert.match(r, /responde SÍ/);
  assert.match(r, /BAJA/);
  assert.match(r, /https:\/\/inmobiliaria\.example\/privacidad/);
  assert.ok(r.length <= 300, `consent text of ${r.length} chars`);

  assert.equal(notify.sent.length, 1);
  assert.equal(notify.sent[0].topic, '4242');
  assert.match(notify.sent[0].text, /Nuevo lead por WhatsApp: <b>Pepe<\/b> · asignado a Marta/);
  assert.match(notify.sent[0].text, /&lt;3/);
  assert.match(notify.sent[0].text, /crm-inmobiliaria\.example/);
  assert.doesNotMatch(notify.sent[0].text, /611222333/);
});

test('an English first message gets the English copy and a placeholder name without a profile', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  const r = await h.handle({ from: stranger, text: 'Hi, looking for a flat with 2 bedrooms' }, tr);
  assert.equal(pb.leads[0].nombre, 'WhatsApp contact');
  assert.equal(pb.leads[0].idioma, 'en');
  assert.equal(pb.leads[0].asignado, undefined);
  assert.match(r, /reply YES/);
  assert.equal(db.events[0].p.assigned, false);
});

test('the second message finds the lead, and SÍ turns consent on with the text that was shown', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const notify = fakeNotify(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify });
  await h.handle({ from: stranger, text: 'hola, busco piso' }, tr);
  await h.handle({ from: stranger, text: ' sí. ' }, tr);
  assert.equal(pb.writes.filter((w) => w.op === 'create' && w.collection === 'leads').length, 1);
  const upd = pb.writes.find((w) => w.op === 'update').body;
  assert.equal(upd.consentimiento, true);
  assert.match(upd.consentimiento_en, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(upd.consentimiento_texto.length <= 300);
  assert.equal(upd.consentimiento_texto, tr.sent[0].text);
  assert.equal(db.events.at(-1).t, 'lead.consent_given');
  assert.equal(db.events.at(-1).p.lead_id, pb.leads[0].id);
  assert.equal(tr.sent.length, 2);
  assert.match(tr.sent[1].text, /Gracias/);
  assert.equal(notify.sent.length, 1);
});

test('BAJA from a known lead turns consent off and confirms in one line', async () => {
  const db = strangerDb(); const tr = fakeTransport();
  const pb = fakePb({ leads: [{ id: 'lead000000000001', nombre: 'Ana', telefono: '611 222 333', idioma: 'es', consentimiento: true }] }); // lang-sweep: allow
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  const r = await h.handle({ from: stranger, text: 'BAJA' }, tr);
  const upd = pb.writes.find((w) => w.op === 'update');
  assert.equal(upd.id, 'lead000000000001');
  assert.equal(upd.body.consentimiento, false);
  assert.deepEqual(db.events.map((e) => e.t), ['lead.consent_revoked']);
  assert.equal(r, 'Hecho: no volveremos a escribirte.');
  assert.equal(r.split('\n').length, 1);
});

test('a plain message from a lead is logged as an inbound activity; consent is asked again only after a day', async () => {
  const db = strangerDb(); const tr = fakeTransport();
  db.latestEvent = async () => ({ payload: { text: 'asked an hour ago' } });
  const pb = fakePb({ leads: [{ id: 'lead000000000001', nombre: 'Ana', telefono: '+34611222333', idioma: 'en', consentimiento: false }] }); // lang-sweep: allow
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  assert.equal(await h.handle({ from: stranger, text: 'any news?' }, tr), null);
  const act = pb.writes.find((w) => w.collection === 'actividades').body;
  assert.deepEqual(act, { lead: 'lead000000000001', tipo: 'whatsapp', direccion: 'entrante', nota: 'any news?', estado_envio: 'registrado' });
  assert.deepEqual(db.events.map((e) => e.t), ['lead.message_received']);
  assert.equal(tr.sent.length, 0);

  db.latestEvent = async () => null;
  const r = await h.handle({ from: stranger, text: 'hello?' }, tr);
  assert.match(r, /reply YES/);
  assert.equal(db.events.at(-1).t, 'lead.consent_requested');
  assert.equal(db.events.at(-1).p.text, r);
});

test('a yes from a lead who was never asked, or who already consented, is a plain message, not a consent record', async () => {
  const db = strangerDb(); const tr = fakeTransport();
  const pb = fakePb({ leads: [
    { id: 'lead000000000001', nombre: 'Ana', telefono: '+34611222333', idioma: 'es', consentimiento: true, consentimiento_texto: 'web form evidence' }, // lang-sweep: allow
    { id: 'lead000000000002', nombre: 'Bea', telefono: '+34611222444', idioma: 'es', consentimiento: false }, // lang-sweep: allow
  ] });
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  await h.handle({ from: stranger, text: 'sí' }, tr);
  assert.equal(pb.writes.filter((w) => w.op === 'update').length, 0);
  assert.equal(pb.leads[0].consentimiento_texto, 'web form evidence');
  assert.deepEqual(db.events.map((e) => e.t), ['lead.message_received']);
  assert.equal(tr.sent.length, 0);

  const r = await h.handle({ from: '+34611222444', text: 'ok' }, tr);
  assert.equal(pb.writes.filter((w) => w.op === 'update').length, 0);
  assert.deepEqual(db.events.slice(1).map((e) => e.t), ['lead.message_received', 'lead.consent_requested']);
  assert.match(r, /responde SÍ/);
  assert.equal(await h.handle({ from: '+34611222444', text: 'sí' }, tr), 'Gracias. Tomamos nota y te escribimos en cuanto tengamos algo que encaje contigo.'); // lang-sweep: allow
  assert.equal(pb.leads[1].consentimiento, true);
  assert.equal(pb.leads[1].consentimiento_texto, r);
});

test('a send that fails leaves the lead and the team line but no consent request on record, and no phone in the error', async () => {
  const db = strangerDb(); const notify = fakeNotify(); const pb = fakePb();
  const tr = { send: async () => { throw new Error('Twilio 400: To number +34611222333 is not a valid WhatsApp user (63003)'); } };
  const h = strangerHandler({ db, pb, notify });
  assert.equal(await h.handle({ from: stranger, text: 'hola' }, tr), null);
  assert.equal(pb.leads.length, 1);
  assert.deepEqual(db.events.map((e) => e.t), ['lead.created', 'whatsapp.reply_failed']);
  assert.doesNotMatch(db.events[1].p.error, /611222333/);
  assert.match(db.events[1].p.error, /\+…/);
  assert.equal(notify.sent.length, 1);
});

test('the consent request without a public site drops the where-to-read sentence', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  db.siteUrl = async () => null;
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  const r = await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.doesNotMatch(r, /privacidad|\{url\}/);
  assert.match(r, /responde SÍ/);
});

test('two projects with contacts and no configured slug: strangers are dropped and the ambiguity is said once', async () => {
  const db = strangerDb({ inbound: [project, { id: 15, name: 'Other', slug: 'other' }] }); const tr = fakeTransport(); const pb = fakePb();
  const warnings = [];
  const h = createHandler({ config: { ...config, inboundProject: null }, db, pocketBaseFor: () => pb, agents: { reply: async () => 'x' }, log: () => {}, warn: (m) => warnings.push(m) });
  await h.handle({ from: stranger, text: 'hola' }, tr);
  await h.handle({ from: '+34611222444', text: 'hola' }, tr);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.inbound_project_ambiguous', 'whatsapp.unknown_sender', 'whatsapp.unknown_sender']);
  assert.deepEqual(db.events[0].p.project_ids, [14, 15]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /WHATSAPP_INBOUND_PROJECT/);

  const db2 = strangerDb();
  const h2 = createHandler({ config: { ...config, inboundProject: 'nope' }, db: db2, pocketBaseFor: () => pb, agents: { reply: async () => 'x' }, log: () => {}, warn: () => {} });
  await h2.handle({ from: stranger, text: 'hola' }, tr);
  assert.deepEqual(db2.events.map((e) => e.t), ['whatsapp.inbound_project_unknown', 'whatsapp.unknown_sender']);
  assert.equal(db2.events[0].p.slug, 'nope');
});

test('a lead whose phone only matches on its tail is not the same person', async () => {
  const db = strangerDb(); const tr = fakeTransport();
  const pb = fakePb({ leads: [{ id: 'lead000000000001', nombre: 'Other', telefono: '+44611222333', consentimiento: true }] });
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.equal(pb.leads.length, 2);
  assert.equal(db.events[0].t, 'lead.created');
});

test('with no inbound project, a stranger is dropped as before', async () => {
  const db = strangerDb({ inbound: [project, { id: 15, name: 'Other', slug: 'other' }] }); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify(), cfg: { ...config, inboundProject: null } });
  assert.equal(await h.handle({ from: stranger, text: 'hola' }, tr), null);
  assert.equal(pb.writes.length, 0);
  assert.equal(tr.sent.length, 0);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.inbound_project_ambiguous', 'whatsapp.unknown_sender']);
});

test('with exactly one project holding contacts, that project takes the stranger', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify(), cfg: { ...config, inboundProject: null } });
  await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.equal(db.events[0].t, 'lead.created');
  assert.equal(db.events[0].p.project_id, 14);
});

test('the fourth message in an hour from a stranger is silence and a rate-limit event without the phone', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  for (const text of ['hola', 'sigo aquí', '¿hay alguien?']) await h.handle({ from: stranger, text }, tr); // lang-sweep: allow
  const before = { sent: tr.sent.length, writes: pb.writes.length };
  assert.equal(await h.handle({ from: stranger, text: 'hola?' }, tr), null);
  assert.equal(tr.sent.length, before.sent);
  assert.equal(pb.writes.length, before.writes);
  const ev = db.events.at(-1);
  assert.equal(ev.t, 'whatsapp.unknown_rate_limited');
  assert.equal(ev.p.n, 4);
  assert.equal(JSON.stringify(ev.p).includes('611222333'), false);

  // An opt-out is never rate-limited away: the fourth message being BAJA still lands.
  const r = await h.handle({ from: stranger, text: 'BAJA' }, tr);
  assert.equal(r, 'Hecho: no volveremos a escribirte.');
  assert.equal(db.events.at(-1).t, 'lead.consent_revoked');
  assert.equal(pb.leads[0].consentimiento, false);
  // And a stranger the CRM never saw who writes only "STOP" gets no lead.
  const pb2 = fakePb(); const db2 = strangerDb();
  const h2 = strangerHandler({ db: db2, pb: pb2, notify: fakeNotify() });
  assert.equal(await h2.handle({ from: '+34611222555', text: 'STOP' }, tr), null);
  assert.equal(pb2.leads.length, 0);
  assert.deepEqual(db2.events.map((e) => e.t), ['whatsapp.unknown_sender']);
});

test('a media-only or empty message from a stranger stays silent, and the model is never called', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  assert.equal(await h.handle({ from: stranger, text: '', hasMedia: true }, tr), null);
  assert.equal(await h.handle({ from: stranger, text: '   ' }, tr), null);
  assert.equal(tr.sent.length, 0);
  assert.equal(pb.writes.length, 0);
  assert.deepEqual(db.events.map((e) => e.t), ['whatsapp.unknown_sender', 'whatsapp.unknown_sender']);
});

test('without a company name in settings, the consent request names the project up to its tagline', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  db.projectBySlug = async () => ({ ...project, name: 'Inmobiliaria — gestión de leads y propiedades' }); // lang-sweep: allow
  const h = strangerHandler({ db, pb, notify: fakeNotify() });
  const r = await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.match(r, /^Hola, somos Inmobiliaria\. /);
});

test('a Telegram failure never costs the stranger their consent request', async () => {
  const db = strangerDb(); const tr = fakeTransport(); const pb = fakePb();
  const h = strangerHandler({ db, pb, notify: async () => { throw new Error('telegram down'); } });
  const r = await h.handle({ from: stranger, text: 'hola' }, tr);
  assert.match(r, /responde SÍ/);
  assert.deepEqual(db.events.map((e) => e.t), ['lead.created', 'lead.consent_requested']);
});
