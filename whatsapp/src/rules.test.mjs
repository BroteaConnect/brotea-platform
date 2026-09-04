import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staleLeads, hoursWaiting, chunk, normalizePhone } from './rules.js';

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
