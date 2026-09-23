// cu15.mjs — how the E5 gate decides what CU-15 has actually done.
//
// CU-15 is the consent campaign against the 216 imported real leads: a
// reserved owner decision that must not run until the owner says yes in
// Telegram topic 331. Two ways to get this wrong, both of them a gate that
// lies, and both of them the reason this lives apart from the gate as a pure
// function: it takes rows and counts, does no IO, and every branch is testable
// without writing a single row to production PocketBase.
//
//   · the false positive: counting any campana.* event makes a one-recipient
//     rehearsal read as "CU-15 left a trail";
//   · the false negative: a campaign that HAS sent while its estado still says
//     borrador is an inconsistency, not a quiet note — reporting it as benign
//     is the failure that matters on the one campaign nobody may run by
//     accident.
//
// The identifier is the marker 'CU-15' in `nombre`, case-insensitive, and it
// is only as good as its uniqueness: two matching rows are refused rather than
// silently resolved by picking the first.

/** The contract: CU-15 is the row whose nombre carries this marker. */
export const CU15 = /cu-15/i;
/** A campaign in one of these has CLAIMED to be sending. */
export const SENDING = new Set(['programada', 'en_curso', 'pausada', 'completada']);

/**
 * Which campanas row is CU-15.
 * → { row } when exactly one matches, { matches } when none or several do.
 */
export function findCu15(rows) {
  const matches = (rows ?? []).filter((c) => CU15.test(String(c?.nombre ?? '')));
  return { row: matches.length === 1 ? matches[0] : null, matches };
}

/** `segmento` is READ, never evaluated: turning it into recipients is the campaign's job, and the owner's decision. */
const segmentSummary = (row) => {
  const s = row?.segmento;
  const n = s && typeof s === 'object' ? Object.keys(s).length : 0;
  return n ? `segmento set (${n} criterion/criteria, not evaluated here)` : 'no segmento set';
};

/**
 * The verdict about the CU-15 row, its campana.* events and its envios rows.
 * → { level: 'pass' | 'fail' | 'note', message }
 *
 * The TRAIL is read before the estado on purpose: a campaign that has sent has
 * sent, whatever its row says about itself, and a borrador with envios rows is
 * the inconsistency this gate exists to catch.
 */
export function cu15Verdict(row, { events = 0, sent = 0 } = {}) {
  const id = String(row?.id ?? '');
  const name = String(row?.nombre ?? '').slice(0, 60);
  const estado = String(row?.estado ?? '');
  const who = `CU-15 "${name}" (${id})`;
  const trail = `${sent} envios row(s), ${events} campana.* event(s) naming it`;
  if (sent >= 1 && events >= 1) return { level: 'pass', message: `${who}, estado ${estado}, has sent: ${trail}` };
  if (sent >= 1 || events >= 1) {
    return SENDING.has(estado)
      ? { level: 'fail', message: `${who} says estado ${estado} but its trail is incomplete: ${trail} — a send leaves both` }
      : { level: 'fail', message: `${who} says estado ${estado || 'empty'} yet it has already sent: ${trail} — the row and the trail disagree about the one campaign nobody may run by accident` };
  }
  if (estado === 'borrador') return { level: 'note', message: `${who} is armed and unrun: estado borrador, ${trail}, ${segmentSummary(row)} — it waits for the owner's yes in Telegram topic 331 and the gate never asks for it` };
  if (SENDING.has(estado)) return { level: 'fail', message: `${who} says estado ${estado} but left no trail: ${trail}` };
  return { level: 'note', message: `${who} is estado ${estado || 'empty'} with no send (${trail}) — nothing to assert` };
}
