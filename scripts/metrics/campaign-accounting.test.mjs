// The E5 accounting gate: a campaign's report must agree with its ledger.
//
// Every case here is a shape production can really produce. The first two are
// the defect itself: the chassis writes the `envios` row before it calls
// Twilio, so a refused send and an unresolved send both leave a row that names
// the lead and the campaign. A gate that counts rows counts them as reached.
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { REFUSED, SENT, UNKNOWN, accountingVerdict } from '../estate-gates/campaign-accounting.mjs';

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
