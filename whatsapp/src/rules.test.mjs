import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staleLeads, hoursWaiting, chunk, normalizePhone, leadPhoneE164, guessLocale, isConsentYes, isOptOut, maskPhones } from './rules.js';

const now = new Date('2026-09-04T12:00:00Z');
const at = (h) => new Date(now - h * 3_600_000).toISOString().replace('T', ' ');

test('stale leads: over 48h, parked and won excluded, most abandoned first, no date = most urgent', () => {
  const leads = [
    { id: 'fresh', etapa: 'nuevo', created: at(3) },
    { id: 'old', etapa: 'contactado', created: at(200), ultimo_contacto: at(72) },
    { id: 'older', etapa: 'visita', created: at(300) },
    { id: 'parked', etapa: 'nutriendo', created: at(900) },
    { id: 'won', etapa: 'vendido', created: at(900) },
    { id: 'undated', etapa: 'nuevo', created: '' },
  ];
  assert.deepEqual(staleLeads(leads, now).map((x) => x.lead.id), ['undated', 'older', 'old']);
});

test('last contact resets the clock', () => {
  assert.equal(Math.round(hoursWaiting({ created: at(100), ultimo_contacto: at(10) }, now)), 10);
  assert.equal(hoursWaiting({ created: 'not a date' }, now), Infinity);
});

test('chunk splits on paragraphs and never exceeds the limit', () => {
  const text = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} `.repeat(20).trim()).join('\n\n');
  const parts = chunk(text, 500);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= 500, `part of ${p.length} chars`);
  assert.equal(parts.join('\n\n').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
  assert.deepEqual(chunk('short'), ['short']);
});

test('phones normalise to E.164 whatever the transport wrapped them in', () => {
  assert.equal(normalizePhone('whatsapp:+34 600 000 000'), '+34600000000');
  assert.equal(normalizePhone('34600000000'), '+34600000000');
  assert.equal(normalizePhone(''), null);
});

test('a CRM phone goes out only as one unmistakable E.164 number', () => {
  assert.equal(leadPhoneE164('034-61-2345678'), '+34612345678');
  assert.equal(leadPhoneE164('611 111 111'), '+34611111111');
  assert.equal(leadPhoneE164('+34611111111'), '+34611111111');
  assert.equal(leadPhoneE164('0034611111111'), '+34611111111');
  assert.equal(leadPhoneE164('whatsapp:+34 611 111 111'), '+34611111111');
  assert.equal(leadPhoneE164('+1 415 555 0100'), '+14155550100');
  assert.equal(leadPhoneE164('12345678'), null);
  assert.equal(leadPhoneE164('611111'), null);
  assert.equal(leadPhoneE164('34611111111'), null); // no plus: could be anywhere
  assert.equal(leadPhoneE164('0034511111111'), null); // 5 is not a Spanish mobile or landline
  assert.equal(leadPhoneE164(''), null);
  assert.equal(leadPhoneE164(null), null);
});

test('the language of a first message is guessed from a few unmistakable words, Spanish by default', () => {
  assert.equal(guessLocale('Hi, I am looking for a flat with two bedrooms near the beach'), 'en');
  assert.equal(guessLocale('hello please price?'), 'en');
  assert.equal(guessLocale('Hola, busco un piso de dos habitaciones'), 'es');
  assert.equal(guessLocale('hola, me interesa el apartment del anuncio'), 'es');
  assert.equal(guessLocale('¿?'), 'es');
  assert.equal(guessLocale(''), 'es');
});

test('a consent yes and an opt-out are whole messages, not words inside one', () => {
  for (const s of ['sí', 'SI', ' Sí. ', 'acepto', 'yes!', 'OK', 'accept']) assert.equal(isConsentYes(s), true, s); // lang-sweep: allow
  for (const s of ['sí, pero', 'no', 'yes please', '']) assert.equal(isConsentYes(s), false, s); // lang-sweep: allow
  for (const s of ['BAJA', 'baja.', 'stop', 'no quiero', 'no me escribas', 'Unsubscribe!']) assert.equal(isOptOut(s), true, s);
  for (const s of ['no quiero un piso caro', 'stop by tomorrow', 'sí']) assert.equal(isOptOut(s), false, s);
});

test('an opt-out sentence with "más" still counts; one that names something else is a message', () => { // lang-sweep: allow
  for (const s of ['no me escribas más', 'No me escribas mas.', 'no quiero más mensajes', 'no quiero más', 'No me escribáis más!']) assert.equal(isOptOut(s), true, s); // lang-sweep: allow
  for (const s of ['no me escribas el precio', 'no quiero más de 300.000', 'no me escribas más tarde, llámame', 'no quiero más mensajes de ese piso']) assert.equal(isOptOut(s), false, s); // lang-sweep: allow
});

test('a provider error loses its phone numbers before it is logged', () => {
  assert.equal(maskPhones('To number +34 600 000 000 is not valid (63003)'), 'To number +… is not valid (63003)');
  assert.equal(maskPhones('code 21211'), 'code 21211');
});
