// campaign-accounting.mjs — whether a campaign's report tells the truth about
// how many people it actually reached.
//
// Why this exists as its own pure function, next to cu15.mjs and for the same
// reason: the chassis writes the `envios` row BEFORE it calls Twilio
// (`estado: 'registrado'`, src/whatsapp.js) and patches it to `'error'` when
// the provider refuses. So a row linking a lead to a campaign proves only that
// a send was ATTEMPTED. Any accounting query that matches lead + plantilla +
// campana without looking at `estado` counts somebody who was never messaged
// as contacted — and that number then travels into the completion event, the
// Telegram line and the manager's report. On 191 old phone numbers, refusals
// like 21211 / 63016 are near-certain, so this is not a hypothetical.
//
// The gate therefore recomputes the number from the ledger itself and refuses
// to take the report's word for it. A report that agrees with the ledger is
// the only report this gate calls true.
//
// THE TRAP THIS FILE EXISTS TO AVOID, written down because it is subtle:
// the chassis `RANK` is { registrado 0, enviado 1, entregado 2, abierto 3,
// click 4, error 5 }. That is a MONOTONE-PROGRESS rank, not a success
// ordering, and `error` is the HIGHEST value in it. So the natural-looking
// predicate `RANK[estado] >= RANK.enviado` counts every refusal as a send.
// Never rank-compare. The sets below are the whole vocabulary.

/** A message provably left. These, and only these, may be counted as reached. */
export const SENT = new Set(['enviado', 'entregado', 'abierto', 'click']);
/** The row was written and then the outcome became unknowable. Never counted, never resent. */
export const UNKNOWN = new Set(['registrado']);
/** The provider refused. Never counted. */
export const REFUSED = new Set(['error']);
/** A rehearsal that never reached anybody. Never counted. */
export const REHEARSAL = new Set(['simulado']);

/** The contract version this gate understands. A report that says anything else is reported by name, never assumed compatible. */
export const INFORME_VERSION = 1;

const count = (envios, set) => (envios ?? []).filter((e) => set.has(String(e?.estado ?? ''))).length;
const leadsWith = (envios, set) => new Set((envios ?? []).filter((e) => set.has(String(e?.estado ?? ''))).map((e) => String(e?.lead ?? '')));
const ids = (list) => (Array.isArray(list) ? list.map((x) => String(x?.lead ?? x ?? '')).filter(Boolean) : []);

/**
 * Does one campaign's report agree with the ledger it claims to describe?
 *
 * @param row     the `campanas` record
 * @param envios  EVERY `envios` row whose `campana` is this campaign
 * @returns {{level: 'pass'|'fail'|'note', message: string}}
 */
export function accountingVerdict(row, envios) {
  const id = String(row?.id ?? '');
  const name = String(row?.nombre ?? '').slice(0, 60);
  const estado = String(row?.estado ?? '');
  const who = `"${name}" (${id})`;
  const informe = row?.informe;

  // A campaign that has not finished is not making a claim yet.
  if (estado !== 'completada') {
    return { level: 'note', message: `${who} is estado ${estado || 'empty'} — not yet claiming a result` };
  }
  if (!informe || typeof informe !== 'object' || !Object.keys(informe).length) {
    return { level: 'fail', message: `${who} is completada with no informe — a finished campaign that reports nothing cannot be checked` };
  }
  if (Number(informe.v) !== INFORME_VERSION) {
    return { level: 'fail', message: `${who} carries informe v${informe.v ?? 'absent'}; this gate reads v${INFORME_VERSION} — refusing to interpret a contract it does not know` };
  }

  const reached = count(envios, SENT);
  const unknown = count(envios, UNKNOWN);
  const refused = count(envios, REFUSED);
  const claimed = informe.alcanzados;
  const ledger = `ledger: ${envios.length} envios row(s) — ${reached} sent, ${unknown} unresolved, ${refused} refused`;

  // Strict on type, deliberately: this gate exists to distrust the report, and
  // `"1"` in a JSON field means whoever built it did not build it the way the
  // contract says. Coercing it here would hide that.
  if (typeof claimed !== 'number' || !Number.isInteger(claimed)) {
    return { level: 'fail', message: `${who} reports alcanzados = ${JSON.stringify(informe.alcanzados)}, which is not a whole number (${ledger})` };
  }

  // The decisive assertion: the report's headline number IS the ledger's, or
  // the report is wrong. Over-claiming is the defect; under-claiming is also a
  // disagreement and is not quietly tolerated.
  if (claimed !== reached) {
    const how = claimed > reached
      ? `it claims ${claimed - reached} more than the ledger can show — a lead that was never messaged is being counted as contacted`
      : `it claims ${reached - claimed} fewer than the ledger shows`;
    return { level: 'fail', message: `${who} reports alcanzados ${claimed} but ${ledger}; ${how}` };
  }

  // A campaign that reached nobody has not completed; it has failed quietly.
  if (reached === 0) {
    return { level: 'fail', message: `${who} is completada having reached nobody (${ledger}) — a campaign that sent nothing must not report success` };
  }

  // Nobody may be both reached and written off.
  const sentLeads = leadsWith(envios, SENT);
  const excluded = ids(informe.excluidos);
  const both = excluded.filter((l) => sentLeads.has(l));
  if (both.length) {
    return { level: 'fail', message: `${who} lists ${both.length} lead(s) as excluded that the ledger shows were sent to (${both.slice(0, 3).join(', ')}) — the report contradicts itself` };
  }

  // Idempotency is a wider set than accounting by construction: everyone
  // reached was attempted. The reverse need not hold.
  const attempted = ids(informe.intentados_ids);
  if (attempted.length && attempted.length < reached) {
    return { level: 'fail', message: `${who} records ${attempted.length} attempted but ${reached} reached — the idempotency ledger is smaller than the send ledger, so a resend is possible` };
  }

  const parked = Array.isArray(informe.aparcados) ? informe.aparcados.length : 0;
  const human = Array.isArray(informe.revision_humana) ? informe.revision_humana.length : 0;
  const extra = [
    refused ? `${refused} refused` : null,
    parked ? `${parked} parked for retry` : null,
    human ? `${human} awaiting a human` : null,
    unknown ? `${unknown} unresolved` : null,
  ].filter(Boolean).join(', ');
  return {
    level: 'pass',
    message: `${who} reports alcanzados ${claimed} and the ledger agrees (${reached} envios row(s) in a sent state)${extra ? `; also ${extra}` : ''}`,
  };
}
