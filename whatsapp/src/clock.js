// Europe/Madrid wall time, both ways, through Intl only. The agency lives in
// one timezone and PocketBase stores UTC; the model reads and writes wall
// time. Never a fixed offset: DST would shift every visit twice a year.
export const TZ = 'Europe/Madrid';

const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'long',
});

/** { year, month, day, hour, minute, weekday } of `date` on the Madrid wall clock. */
export function madridParts(date) {
  const out = {};
  for (const { type, value } of parts.formatToParts(date)) if (type !== 'literal') out[type] = value;
  // Some ICU builds print midnight as "24" with hour12: false.
  if (out.hour === '24') out.hour = '00';
  return out;
}

/** "YYYY-MM-DD HH:mm" on the Madrid wall clock. */
export function madridStamp(date) {
  const p = madridParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** What the prompt says the time is: "2026-09-23 14:05, Wednesday". */
export const clockLine = (date) => `${madridStamp(date)}, ${madridParts(date).weekday}`;

const WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * "YYYY-MM-DDTHH:mm" read as Madrid wall time → the UTC instant, or null when
 * the text is not a date or names a wall time that does not exist (the hour
 * skipped when the clocks go forward).
 */
export function madridWallToUtc(text) {
  const m = WALL.exec(String(text ?? '').trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  // Read the guess back on the Madrid clock; the gap between the two is the
  // offset in force at that instant. Two passes settle a DST boundary.
  let guess = asUtc;
  for (let i = 0; i < 2; i++) {
    const p = madridParts(new Date(guess));
    const seen = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    guess -= seen - asUtc;
  }
  const back = madridParts(new Date(guess));
  const same = Number(back.year) === y && Number(back.month) === mo && Number(back.day) === d
    && Number(back.hour) === h && Number(back.minute) === mi;
  return same ? new Date(guess) : null;
}

const DATE_FMT = {
  es: new Intl.DateTimeFormat('es-ES', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }),
  en: new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }),
};
const TIME_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });

/** The day and the hour as a person in that language would read them. */
export const madridWords = (date, locale) => ({
  fecha: (DATE_FMT[locale] ?? DATE_FMT.es).format(date), // PocketBase field names as keys, lang-sweep: allow
  hora: TIME_FMT.format(date).replace(/^24:/, '00:'),
});
