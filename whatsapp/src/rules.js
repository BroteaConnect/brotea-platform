// The product rules the agent applies to leads. They mirror
// projects/inmobiliaria/jobs/lib.mjs (the scheduled agenda) on purpose: an
// agent that calls a lead "unattended" must mean the same thing the 09:00
// digest means, or the manager gets two truths.
export const STALE_HOURS = 48;
export const ALERT_DAYS = 5;
export const EXCLUDED_STAGES = ['nutriendo', 'vendido'];

const MS_HOUR = 3_600_000;

export const parseDate = (s) => {
  if (s instanceof Date) return s;
  if (!s) return null;
  const d = new Date(String(s).replace(' ', 'T'));
  return Number.isFinite(d.getTime()) ? d : null;
};

/** When the lead last got attention: the last contact, else its creation. */
export const waitingSince = (lead) => parseDate(lead.ultimo_contacto) ?? parseDate(lead.created);

/** Hours a lead has been waiting; Infinity when no usable date exists. */
export const hoursWaiting = (lead, now = new Date()) => {
  const since = waitingSince(lead);
  return since ? (now - since) / MS_HOUR : Infinity;
};

/** Unattended leads, most abandoned first. */
export function staleLeads(leads, now = new Date()) {
  return leads
    .filter((l) => !EXCLUDED_STAGES.includes(l.etapa))
    .map((l) => ({ lead: l, hours: hoursWaiting(l, now) }))
    .filter((x) => x.hours > STALE_HOURS)
    .sort((a, b) => b.hours - a.hours);
}

/** Split a long reply into WhatsApp-sized messages, on paragraph boundaries when possible. */
export function chunk(text, max = 1500) {
  const out = [];
  let rest = String(text).trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/** Normalise a sender to E.164 ("whatsapp:+34 600 000 000" → "+34600000000"). */
export const normalizePhone = (raw) => {
  const digits = String(raw ?? '').replace(/^whatsapp:/i, '').replace(/[^\d+]/g, '');
  if (!digits) return null;
  return digits.startsWith('+') ? `+${digits.slice(1).replace(/\+/g, '')}` : `+${digits}`;
};

/**
 * A CRM phone, typed by a person, as E.164 — or null when it could be a number
 * in another country. Accepts +country numbers, bare 9-digit Spanish numbers
 * (6-9 first) and their 0034/034 spellings; a lead's name must never reach a
 * stranger because 10 digits happened to be valid somewhere else.
 */
export const leadPhoneE164 = (raw) => {
  const digits = String(raw ?? '').replace(/^whatsapp:/i, '').replace(/[^\d+]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  if (/^[6789]\d{8}$/.test(digits)) return `+34${digits}`;
  const spelled = /^0{1,2}34([6789]\d{8})$/.exec(digits);
  return spelled ? `+34${spelled[1]}` : null;
};
