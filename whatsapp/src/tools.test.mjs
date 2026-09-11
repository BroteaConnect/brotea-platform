import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTools } from './tools.js';

const contact = { id: 7, phone: '+34600000000', display_name: 'Ana', role: 'manager', locale: 'es', project_id: 14 };

// A PocketBase that remembers what it was asked, and answers with fixed rows.
function fakePb(rows) {
  const calls = [];
  return {
    calls,
    list: async (collection, opts) => { calls.push({ collection, ...opts }); return rows; },
    getOne: async () => { throw new Error('not used'); },
    create: async () => { throw new Error('not used'); },
    update: async () => { throw new Error('not used'); },
  };
}
const fakeDb = () => ({ logEvent: async () => {} });
const toolNamed = (tools, name) => tools.find((t) => t.name === name);

test('the toolset exposes the latest-leads tool next to the stale-leads one', () => {
  const names = buildTools({ pb: fakePb([]), db: fakeDb(), contact }).map((t) => t.name);
  assert.ok(names.includes('list_stale_leads'));
  assert.ok(names.includes('list_recent_leads'));
});

test('list_recent_leads asks PocketBase for the newest leads first and returns the lead view', async () => {
  // Fixture rows carry the PocketBase field names and Spanish app data, as production does.
  const pb = fakePb([
    { id: 'a1', nombre: 'Laura', telefono: '+34611111111', etapa: 'nuevo', origen: 'web', created: '2026-09-11 09:00:00.000Z', mensaje: 'Quiero visitar el ático', expand: { propiedad: { titulo: 'Ático en Chamberí' } } }, // lang-sweep: allow
    { id: 'b2', nombre: 'Marta', telefono: '+34622222222', etapa: 'contactado', origen: 'cartel', created: '2026-09-10 09:00:00.000Z' }, // lang-sweep: allow
  ]);
  const tool = toolNamed(buildTools({ pb, db: fakeDb(), contact }), 'list_recent_leads');
  const out = JSON.parse(await tool.run({ limit: 5 }));

  assert.equal(pb.calls.length, 1);
  assert.equal(pb.calls[0].collection, 'leads');
  assert.equal(pb.calls[0].sort, '-created');
  assert.equal(pb.calls[0].filter, '');
  assert.equal(pb.calls[0].max, 5);
  assert.equal(out.length, 2);
  assert.equal(out[0].id, 'a1');
  assert.equal(out[0].propiedad, 'Ático en Chamberí'); // lang-sweep: allow
  assert.equal(out[0].created, '2026-09-11 09:00:00.000Z');
  assert.equal(out[1].propiedad, null);
});

test('list_recent_leads filters by origin and stage with quoted values, and caps at the limit', async () => {
  const pb = fakePb([{ id: 'a1', nombre: 'A', etapa: 'nuevo', origen: 'web' }, { id: 'b2', nombre: 'B', etapa: 'nuevo', origen: 'web' }]); // lang-sweep: allow
  const tool = toolNamed(buildTools({ pb, db: fakeDb(), contact }), 'list_recent_leads');
  const out = JSON.parse(await tool.run({ limit: 1, origin: "hist'órico", stage: 'nuevo' }));

  assert.equal(pb.calls[0].filter, "origen = 'hist\\'órico' && etapa = 'nuevo'");
  assert.equal(out.length, 1);
});
