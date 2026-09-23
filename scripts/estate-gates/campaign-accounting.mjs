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

//
// WHAT IS COUNTED: people, not rows. `reached` is the number of DISTINCT leads
// with at least one row in a sent state. A lead with two sent-state rows in the
// same campaign is not "reached twice"; it is a person the campaign messaged
// twice, and that is its own failure (idempotency broken), named by lead.
//
// WHEN IT IS COUNTED: at the moment the report was written. Twilio can call
// back hours later with `failed` / `undelivered` (63016 and friends) and the
// chassis then patches an `enviado` row to `error`. The report was true when
// written; the ledger moved afterwards. Such a row is a LATE FAILURE: it is
// counted as sent for the purpose of checking the report, and reported as a
// NOTE of its own, never as an over-claim. A refusal is only held against the
// report when its `error_en` (or, if empty, `updated`) is at or before the
// completion time. When no completion time is known at all, every refusal is
// treated as known at report time — the conservative reading — and the
// failure line says so.
//
// The informe contract, v1 (the gate refuses any other `v` by name):
//   v                 1
//   alcanzados        whole number — distinct leads with a sent-state row
//   intentados_ids    array of lead ids the campaign attempted; REQUIRED.
//                     It is the idempotency ledger a resume reads, so every
//                     lead the ledger shows as sent must be in it.
//   completada_en     optional ISO date — used as the completion time only
//                     when no campana.completada event gives one
//   excluidos         optional [{lead, code}] — refused / written off
//   aparcados         optional array — parked for retry
//   revision_humana   optional array — awaiting a human

/** A message provably left. These, and only these, may be counted as reached. */
export const SENT = new Set(['enviado', 'entregado', 'abierto', 'click']);
/** The row was written and then the outcome became unknowable. Never counted, never resent. */
export const UNKNOWN = new Set(['registrado']);
/** The provider refused. Never counted — unless the refusal arrived after the report (a late failure). */
export const REFUSED = new Set(['error']);
/** A rehearsal that never reached anybody. Never counted. */
export const REHEARSAL = new Set(['simulado']);

/** The contract version this gate understands. A report that says anything else is reported by name, never assumed compatible. */
export const INFORME_VERSION = 1;

/** A PocketBase record id: 15 lowercase alphanumerics by default; anything outside [a-z0-9] is refused before it reaches a filter or SQL. */
export const RECORD_ID = /^[a-z0-9]+$/;

/** The PocketBase filter for every `envios` row of one campaign. Throws on an id that is not a record id. */
export function enviosFilter(id, quote) {
  const s = String(id ?? '');
  if (!RECORD_ID.test(s)) throw new Error(`refusing to build a filter from campaign id ${JSON.stringify(s)}`);
  return `campana = ${quote(s)}`;
}

/** Milliseconds since the epoch for a number, an ISO string or a PocketBase date ("2026-09-23 17:38:57.123Z"); NaN when absent. */
export function toMillis(v) {
  if (typeof v === 'number') return v;
  if (!v) return NaN;
  return Date.parse(String(v).trim().replace(' ', 'T'));
}

const ids = (list) => (Array.isArray(list) ? list.map((x) => String(x?.lead ?? x ?? '')).filter(Boolean) : []);
const estadoOf = (e) => String(e?.estado ?? '');
const leadOf = (e) => String(e?.lead ?? '');

/**
 * Sort a campaign's ledger into its buckets, as of the completion time.
 * A refused row whose error time is strictly after `completedAt` is a late
 * failure, and counts as sent at report time.
 */
export function classify(envios, completedAt = NaN) {
  const b = { sent: [], late: [], unknown: [], refused: [], simulated: [], other: [] };
  for (const e of envios ?? []) {
    const estado = estadoOf(e);
    if (SENT.has(estado)) b.sent.push(e);
    else if (REFUSED.has(estado)) {
      const at = toMillis(e?.error_en) || toMillis(e?.updated);
      (Number.isFinite(completedAt) && Number.isFinite(at) && at > completedAt ? b.late : b.refused).push(e);
    } else if (UNKNOWN.has(estado)) b.unknown.push(e);
    else if (REHEARSAL.has(estado)) b.simulated.push(e);
    else b.other.push(e);
  }
  return b;
}

/**
 * Does one campaign's report agree with the ledger it claims to describe?
 *
 * @param row     the `campanas` record
 * @param envios  EVERY `envios` row whose `campana` is this campaign (the caller
 *                must have read them all — a truncated page is not a ledger)
 * @param opts.completedAt  when the report was written (ms or date string):
 *                the campana.completada event's time; falls back to
 *                informe.completada_en
 * @returns {{level: 'pass'|'fail'|'note', message: string, notes: string[]}}
 *          `notes` are facts that are true and not failures (late failures).
 */
export function accountingVerdict(row, envios, { completedAt } = {}) {
  const id = String(row?.id ?? '');
  const name = String(row?.nombre ?? '').slice(0, 60);
  const estado = String(row?.estado ?? '');
  const who = `"${name}" (${id})`;
  const informe = row?.informe;
  const notes = [];
  const out = (level, message) => ({ level, message, notes });

  // A campaign that has not finished is not making a claim yet.
  if (estado !== 'completada') {
    return out('note', `${who} is estado ${estado || 'empty'} — not yet claiming a result`);
  }
  if (!informe || typeof informe !== 'object' || !Object.keys(informe).length) {
    return out('fail', `${who} is completada with no informe — a finished campaign that reports nothing cannot be checked`);
  }
  if (Number(informe.v) !== INFORME_VERSION) {
    return out('fail', `${who} carries informe v${informe.v ?? 'absent'}; this gate reads v${INFORME_VERSION} — refusing to interpret a contract it does not know`);
  }

  const at = Number.isFinite(toMillis(completedAt)) ? toMillis(completedAt) : toMillis(informe.completada_en);
  const b = classify(envios, at);
  // Sent at report time: provably left, or left and failed only afterwards.
  const sentRows = [...b.sent, ...b.late];
  const perLead = new Map();
  for (const e of sentRows) perLead.set(leadOf(e), (perLead.get(leadOf(e)) ?? 0) + 1);
  const reached = perLead.size;
  const otherNames = [...new Set(b.other.map(estadoOf))].map((s) => s || 'empty');
  const ledger = `ledger: ${(envios ?? []).length} envios row(s) — ${b.sent.length} sent row(s) to ${reached} distinct lead(s), `
    + `${b.unknown.length} unresolved, ${b.refused.length} refused, ${b.simulated.length} simulado`
    + (b.late.length ? `, ${b.late.length} failed after the report` : '')
    + (b.other.length ? `, ${b.other.length} in an estado this gate does not know (${otherNames.join(', ')})` : '');
  const claimed = informe.alcanzados;

  // Strict on type, deliberately: this gate exists to distrust the report, and
  // `"1"` in a JSON field means whoever built it did not build it the way the
  // contract says. Coercing it here would hide that.
  if (typeof claimed !== 'number' || !Number.isInteger(claimed)) {
    return out('fail', `${who} reports alcanzados = ${JSON.stringify(informe.alcanzados)}, which is not a whole number (${ledger})`);
  }
  // v1 requires the idempotency ledger: without it a resume cannot know whom it
  // already messaged, and this gate cannot check that nobody sent is missing.
  if (!Array.isArray(informe.intentados_ids)) {
    return out('fail', `${who} carries informe v1 without intentados_ids (${JSON.stringify(informe.intentados_ids)}) — the contract requires the idempotency ledger (${ledger})`);
  }

  // A late failure is a fact, not a lie: the report was true when written.
  if (b.late.length) {
    const codes = [...new Set(b.late.map((e) => String(e?.error_codigo ?? '')).filter(Boolean))];
    notes.push(`${who}: ${b.late.length} send(s) failed after the report was written${codes.length ? ` (${codes.join(', ')})` : ''} — the report was true when written; ${new Set(b.sent.map(leadOf)).size} lead(s) are still in a sent state today`);
  }

  // One person, one message per campaign.
  const twice = [...perLead].filter(([, n]) => n > 1);
  if (twice.length) {
    const [lead, n] = twice[0];
    return out('fail', `${who}: lead ${lead} was messaged ${n} times — idempotency broken${twice.length > 1 ? ` (and ${twice.length - 1} more lead(s) likewise)` : ''} (${ledger})`);
  }

  // The decisive assertion: the report's headline number IS the ledger's, or
  // the report is wrong. Over-claiming is the defect; under-claiming is also a
  // disagreement and is not quietly tolerated.
  if (claimed !== reached) {
    const blind = !Number.isFinite(at) && b.refused.length
      ? ' (no completion time is known, so a refusal that arrived after the report cannot be told apart from one known when it was written)'
      : '';
    const how = claimed > reached
      ? `it claims ${claimed - reached} more than the ledger can show — a lead that was never messaged is being counted as contacted${blind}`
      : `it claims ${reached - claimed} fewer than the ledger shows`;
    return out('fail', `${who} reports alcanzados ${claimed} but ${ledger}; ${how}`);
  }

  // A campaign that reached nobody has not completed; it has failed quietly.
  if (reached === 0) {
    return out('fail', `${who} is completada having reached nobody (${ledger}) — a campaign that sent nothing must not report success`);
  }

  // Nobody may be both reached and written off.
  const excluded = ids(informe.excluidos);
  const both = excluded.filter((l) => perLead.has(l));
  if (both.length) {
    return out('fail', `${who} lists ${both.length} lead(s) as excluded that the ledger shows were sent to (${both.slice(0, 3).join(', ')}) — the report contradicts itself`);
  }

  // Idempotency is a wider set than accounting by construction: everyone
  // reached was attempted. The reverse need not hold.
  const attempted = new Set(ids(informe.intentados_ids));
  const missing = [...perLead.keys()].filter((l) => !attempted.has(l));
  if (missing.length) {
    return out('fail', `${who}: ${missing.length} lead(s) the ledger shows as sent are not in intentados_ids (${missing.slice(0, 3).join(', ')}) — a resume would not know they were messaged, so a resend is possible`);
  }

  const parked = Array.isArray(informe.aparcados) ? informe.aparcados.length : 0;
  const human = Array.isArray(informe.revision_humana) ? informe.revision_humana.length : 0;
  const extra = [
    b.refused.length ? `${b.refused.length} refused` : null,
    b.late.length ? `${b.late.length} failed after the report` : null,
    parked ? `${parked} parked for retry` : null,
    human ? `${human} awaiting a human` : null,
    b.unknown.length ? `${b.unknown.length} unresolved` : null,
    b.simulated.length ? `${b.simulated.length} simulado` : null,
    b.other.length ? `${b.other.length} in an unknown estado (${otherNames.join(', ')})` : null,
  ].filter(Boolean).join(', ');
  return out('pass', `${who} reports alcanzados ${claimed} and the ledger agrees (${reached} distinct lead(s) in a sent state)${extra ? `; also ${extra}` : ''}`);
}

/**
 * Which `campanas` rows G9b judges: EVERY completada row — one with an empty
 * informe included, so the verdict fails it by name instead of the gate
 * skipping it. Rows whose id is not a record id are returned apart, to be
 * failed by the caller before any query is built from them.
 */
export function campaignsToCheck(rows) {
  const completed = (rows ?? []).filter((c) => c?.estado === 'completada');
  return {
    check: completed.filter((c) => RECORD_ID.test(String(c?.id ?? ''))),
    bad: completed.filter((c) => !RECORD_ID.test(String(c?.id ?? ''))),
  };
}
