// job-alerts.mjs — turns a scheduled-job failure into an alert someone can act
// on from a phone.
//
// The chassis already alerted. On 2026-08-21 an audit found that
// `inmobiliaria/resumen` had been failing three times an evening for a week
// and `_platform/metricas-flota` every Monday for a month, both of them
// announced daily in Alertas, and neither triaged — because acting on the
// alert meant an SSH session and knowing the flags by heart. So the alert
// carries its own verbs now.
//
// The one hard constraint is Telegram's: `callback_data` is capped at 64
// BYTES, and a keyboard that breaks the cap makes Telegram reject the whole
// message. That would lose the alert itself in order to attach a button to
// it — the same class of silent loss that `curl -F` had just cost us — so a
// reference too long to address simply loses its buttons and keeps its alert.

export const CALLBACK_MAX_BYTES = 64;

const fits = (data) => Buffer.byteLength(data, 'utf8') <= CALLBACK_MAX_BYTES;

/**
 * @param {{slug: string, name: string, message: string, eventId: number|null}} failure
 * @returns {{text: string, buttons: string, dropped: string[]}}
 *   `text` is plain, never HTML: an error message can contain anything,
 *   including a '<' that would make Telegram reject the alert.
 *   `buttons` is the "label|data;label|data" spec notify-telegram.sh -b takes.
 *   `dropped` names the buttons that did not fit, so a caller can log them
 *   rather than let them disappear.
 */
export function alertFor({ slug, name, message, eventId }) {
  const ref = `${slug}/${name}`;
  const candidates = [
    ['🔁 Reintentar', `ops:retry:${ref}`],
    ...(eventId ? [['📜 Ver error', `ops:why:${eventId}`]] : []),
    ['🔕 Silenciar 24h', `ops:mute:${ref}`],
  ];
  const kept = candidates.filter(([, data]) => fits(data));
  const dropped = candidates.filter(([, data]) => !fits(data)).map(([label]) => label);
  return {
    text: `🔴 ${ref}\n\n${message}`,
    buttons: kept.map(([label, data]) => `${label}|${data}`).join(';'),
    dropped,
  };
}
