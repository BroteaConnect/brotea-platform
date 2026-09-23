// The E5 accounting gate: a campaign's report must agree with its ledger.
//
// Every case here is a shape production can really produce. The first two are
// the defect itself: the chassis writes the `envios` row before it calls
// Twilio, so a refused send and an unresolved send both leave a row that names
// the lead and the campaign. A gate that counts rows counts them as reached.
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { REFUSED, SENT, UNKNOWN, accountingVerdict, campaignsToCheck, enviosFilter } from '../estate-gates/campaign-accounting.mjs';
import { pageAll, pbQuote } from '../estate-gates/lib.mjs';

const campaign = (over = {}) => ({ id: 'c00000000000001', nombre: 'Rehearsal campaign', estado: 'completada', informe: { v: 1, alcanzados: 1, intentados_ids: ['l1'] }, ...over });
const envio = (lead, estado, over = {}) => ({ id: `e_${lead}_${estado}`, lead, estado, campana: 'c00000000000001', ...over });

test('the sets never overlap and error is not a sent state', () => {
  for (const e of SENT) assert.ok(!REFUSED.has(e) && !UNKNOWN.has(e), `${e} is in more than one set`);
  assert.ok(!SENT.has('error'), 'error must never count as sent');
  assert.ok(!SENT.has('registrado'), 'registrado must never count as sent');
  assert.ok(!SENT.has('simulado'), 'simulado must never count as sent');
});

test('a refused send is not a reached lead — the defect this gate exists for', () => {
  // One lead, one envios row, provider refused it (21211 on an old number).
  const v = accountingVerdict(campaign({ informe: { v: 1, alcanzados: 1, intentados_ids: ['l1'] } }), [envio('l1', 'error', { error_codigo: '21211' })]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /never messaged is being counted as contacted/);
});

test('an unresolved send is not a reached lead either', () => {
  const v = accountingVerdict(campaign({ informe: { v: 1, alcanzados: 1, intentados_ids: ['l1'] } }), [envio('l1', 'registrado')]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /1 more than the ledger can show/);
});

test('a truthful report passes', () => {
  const v = accountingVerdict(campaign({ informe: { v: 1, alcanzados: 1, intentados_ids: ['l1'] } }), [envio('l1', 'entregado')]);
  assert.equal(v.level, 'pass');
  assert.match(v.message, /the ledger agrees/);
});

test('a truthful report that also had refusals passes and names them', () => {
  const informe = { v: 1, alcanzados: 2, intentados_ids: ['l1', 'l2', 'l3'], excluidos: [{ lead: 'l3', code: '63024' }] };
  const v = accountingVerdict(campaign({ informe }), [envio('l1', 'entregado'), envio('l2', 'enviado'), envio('l3', 'error', { error_codigo: '63024' })]);
  assert.equal(v.level, 'pass');
  assert.match(v.message, /1 refused/);
});

test('under-claiming is a disagreement too, not a safe rounding', () => {
  const v = accountingVerdict(campaign({ informe: { v: 1, alcanzados: 1, intentados_ids: ['l1', 'l2'] } }), [envio('l1', 'entregado'), envio('l2', 'abierto')]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /1 fewer than the ledger shows/);
});

test('a campaign that reached nobody must not report success', () => {
  const v = accountingVerdict(campaign({ informe: { v: 1, alcanzados: 0, intentados_ids: ['l1'] } }), [envio('l1', 'error', { error_codigo: '63016' })]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /reached nobody/);
});

test('a lead cannot be both reached and excluded', () => {
  const informe = { v: 1, alcanzados: 1, intentados_ids: ['l1'], excluidos: [{ lead: 'l1', code: '63024' }] };
  const v = accountingVerdict(campaign({ informe }), [envio('l1', 'entregado')]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /contradicts itself/);
});

test('the idempotency ledger may not be smaller than the send ledger', () => {
  const v = accountingVerdict(campaign({ informe: { v: 1, alcanzados: 2, intentados_ids: ['l1'] } }), [envio('l1', 'entregado'), envio('l2', 'enviado')]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /not in intentados_ids \(l2\)/);
  assert.match(v.message, /resend is possible/);
});

test('an unfinished campaign is a note, not a verdict', () => {
  for (const estado of ['borrador', 'programada', 'en_curso', 'pausada', 'cancelada']) {
    assert.equal(accountingVerdict(campaign({ estado }), []).level, 'note');
  }
});

test('a finished campaign with no informe, or an unknown contract, fails by name', () => {
  assert.equal(accountingVerdict(campaign({ informe: null }), []).level, 'fail');
  assert.equal(accountingVerdict(campaign({ informe: {} }), []).level, 'fail');
  const v = accountingVerdict(campaign({ informe: { v: 2, alcanzados: 1 } }), [envio('l1', 'enviado')]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /refusing to interpret a contract it does not know/);
});

test('a non-numeric alcanzados is refused rather than coerced', () => {
  for (const bad of [null, undefined, '1', 1.5, NaN, {}]) {
    const v = accountingVerdict(campaign({ informe: { v: 1, alcanzados: bad } }), [envio('l1', 'enviado')]);
    assert.equal(v.level, 'fail', `alcanzados ${JSON.stringify(bad)} should not be accepted`);
  }
});

test('a rank comparison would have passed the defect — the sets do not', () => {
  // RANK = {registrado 0, enviado 1, entregado 2, abierto 3, click 4, error 5}.
  // `RANK[estado] >= RANK.enviado` is true for 'error', which is the whole trap.
  const RANK = { registrado: 0, enviado: 1, entregado: 2, abierto: 3, click: 4, error: 5 };
  assert.ok(RANK.error >= RANK.enviado, 'the trap is real: error outranks enviado');
  assert.ok(!SENT.has('error'), 'the gate must not use that ordering');
});

// -- people, not rows ---------------------------------------------------------

test('reached counts distinct leads, and a lead messaged twice fails by name', () => {
  // Two sent rows for l1: counting rows would make alcanzados 2 "agree".
  const informe = { v: 1, alcanzados: 2, intentados_ids: ['l1'] };
  const v = accountingVerdict(campaign({ informe }), [envio('l1', 'enviado'), envio('l1', 'entregado', { id: 'e_l1_again' })]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /lead l1 was messaged 2 times — idempotency broken/);
  assert.match(v.message, /2 sent row\(s\) to 1 distinct lead\(s\)/);
});

test('a lead with one sent row and one refused row is one person reached', () => {
  const informe = { v: 1, alcanzados: 1, intentados_ids: ['l1'] };
  const v = accountingVerdict(campaign({ informe }), [envio('l1', 'error', { error_codigo: '21211' }), envio('l1', 'entregado')]);
  assert.equal(v.level, 'pass');
});

// -- a late failure is not a lie ----------------------------------------------

const DONE_AT = '2026-09-20 10:00:00.000Z';

test('a send that failed after the report was written is a note, not an over-claim', () => {
  const informe = { v: 1, alcanzados: 2, intentados_ids: ['l1', 'l2'] };
  const envios = [envio('l1', 'entregado'), envio('l2', 'error', { error_codigo: '63016', enviado_en: '2026-09-20 09:59:00.000Z', error_en: '2026-09-20 14:00:00.000Z' })];
  const v = accountingVerdict(campaign({ informe }), envios, { completedAt: Date.parse('2026-09-20T10:00:00Z') });
  assert.equal(v.level, 'pass', v.message);
  assert.doesNotMatch(v.message, /never messaged/);
  assert.equal(v.notes.length, 1);
  assert.match(v.notes[0], /1 send\(s\) failed after the report was written \(63016\) — the report was true when written/);
});

test('the completion time falls back to informe.completada_en, and to updated when error_en is empty', () => {
  const informe = { v: 1, alcanzados: 2, intentados_ids: ['l1', 'l2'], completada_en: DONE_AT };
  const envios = [envio('l1', 'entregado'), envio('l2', 'error', { error_codigo: '63016', error_en: '', updated: '2026-09-21 08:00:00.000Z' })];
  const v = accountingVerdict(campaign({ informe }), envios);
  assert.equal(v.level, 'pass', v.message);
  assert.equal(v.notes.length, 1);
});

test('a refusal known when the report was written still makes an over-claim fail', () => {
  const informe = { v: 1, alcanzados: 2, intentados_ids: ['l1', 'l2'] };
  const envios = [envio('l1', 'entregado'), envio('l2', 'error', { error_codigo: '21211', error_en: '2026-09-20 09:30:00.000Z' })];
  const v = accountingVerdict(campaign({ informe }), envios, { completedAt: DONE_AT });
  assert.equal(v.level, 'fail');
  assert.match(v.message, /never messaged is being counted as contacted/);
  assert.equal(v.notes.length, 0);
});

test('with no completion time known, a refusal is held against the report and the line says why', () => {
  const informe = { v: 1, alcanzados: 2, intentados_ids: ['l1', 'l2'] };
  const envios = [envio('l1', 'entregado'), envio('l2', 'error', { error_codigo: '63016', error_en: '2026-09-21 08:00:00.000Z' })];
  const v = accountingVerdict(campaign({ informe }), envios);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /no completion time is known/);
});

// -- the idempotency ledger ---------------------------------------------------

test('informe v1 without intentados_ids fails: the contract requires it', () => {
  for (const informe of [{ v: 1, alcanzados: 1 }, { v: 1, alcanzados: 1, intentados_ids: 'l1' }]) {
    const v = accountingVerdict(campaign({ informe }), [envio('l1', 'enviado')]);
    assert.equal(v.level, 'fail');
    assert.match(v.message, /without intentados_ids/);
  }
});

test('a lead in a sent state missing from intentados_ids fails even when the sizes match', () => {
  // Same length as reached — the old length comparison passed this.
  const informe = { v: 1, alcanzados: 2, intentados_ids: ['l1', 'l9'] };
  const v = accountingVerdict(campaign({ informe }), [envio('l1', 'entregado'), envio('l2', 'enviado')]);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /1 lead\(s\) the ledger shows as sent are not in intentados_ids \(l2\)/);
});

// -- the ledger summary names everything --------------------------------------

test('simulado and unknown estados are named in the ledger summary', () => {
  const informe = { v: 1, alcanzados: 2, intentados_ids: ['l1'] };
  const envios = [envio('l1', 'entregado'), envio('l2', 'simulado'), envio('l3', 'rebotado')];
  const v = accountingVerdict(campaign({ informe }), envios);
  assert.equal(v.level, 'fail');
  assert.match(v.message, /1 simulado/);
  assert.match(v.message, /1 in an estado this gate does not know \(rebotado\)/);
  const ok = accountingVerdict(campaign({ informe: { v: 1, alcanzados: 1, intentados_ids: ['l1'] } }), envios);
  assert.equal(ok.level, 'pass');
  assert.match(ok.message, /1 simulado/);
  assert.match(ok.message, /1 in an unknown estado \(rebotado\)/);
});

// -- reading the ledger -------------------------------------------------------

test('the envios filter quotes the id and refuses anything that is not a record id', () => {
  assert.equal(enviosFilter('c00000000000001', pbQuote), "campana = 'c00000000000001'");
  for (const bad of ['x" || campana != "', "a'b", '', null, 'ABC']) assert.throws(() => enviosFilter(bad, pbQuote), /refusing to build a filter/);
});

test('pageAll reads every page and refuses a truncated read', async () => {
  const pages = { 1: { items: [1, 2], totalItems: 3, totalPages: 2 }, 2: { items: [3], totalItems: 3, totalPages: 2 } };
  assert.deepEqual(await pageAll(async (p) => pages[p]), [1, 2, 3]);
  // PocketBase says 3 exist but only one page of 2 comes back.
  await assert.rejects(pageAll(async () => ({ items: [1, 2], totalItems: 3, totalPages: 1 })), /read 2 of 3 record\(s\)/);
  await assert.rejects(pageAll(async () => ({ items: [1] })), /did not report totalItems/);
  assert.deepEqual(await pageAll(async () => ({ items: [], totalItems: 0, totalPages: 0 })), []);
});

test('G9b judges every completada row, an empty informe included, and sets bad ids apart', () => {
  const rows = [
    campaign({ id: 'aaaaaaaaaaaaaa1', informe: { v: 1, alcanzados: 1, intentados_ids: ['l1'] } }),
    campaign({ id: 'aaaaaaaaaaaaaa2', informe: {} }),
    campaign({ id: 'aaaaaaaaaaaaaa3', informe: null }),
    campaign({ id: 'aaaaaaaaaaaaaa4', estado: 'en_curso' }),
    campaign({ id: "x' or '1'='1" }),
  ];
  const { check, bad } = campaignsToCheck(rows);
  assert.deepEqual(check.map((c) => c.id), ['aaaaaaaaaaaaaa1', 'aaaaaaaaaaaaaa2', 'aaaaaaaaaaaaaa3']);
  assert.deepEqual(bad.map((c) => c.id), ["x' or '1'='1"]);
  for (const c of check.slice(1)) assert.match(accountingVerdict(c, []).message, /completada with no informe/);
});
