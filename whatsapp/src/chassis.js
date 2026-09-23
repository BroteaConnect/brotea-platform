// The chassis (requirements-api) as the bot's outbound WhatsApp channel. The
// bot says what to send to whom (a lead id, a template key, its variables);
// the chassis decides how: free text inside the 24-hour window, an approved
// Twilio Content template outside it, and it writes the `envios` row and
// takes the status callbacks. One route, one secret:
//
//   POST ${CHASSIS_URL}/send-whatsapp?secret=${OUTBOUND_SECRET}
//   { lead_id, plantilla, variables, actividad_id? }
//   200 { ok:true, envio_id, actividad_id, mensaje_id, estado:'enviado', via:'free_text'|'content' }
//   4xx/502 { ok:false, envio_id?, actividad_id?, estado?, error:{ code, text } }
//
// The secret travels in the query string and nowhere else: never in an error
// message, an event or a log line.
const TIMEOUT_MS = 20_000;

/**
 * A refusal or a failure from the chassis. `code` is the chassis's own
 * (no_phone, no_consent, outside_window, template_not_approved, …, a Twilio
 * numeric code) or `chassis_<status>` when the body carried none;
 * `chassis_timeout` / `chassis_unreachable` when no answer came at all.
 */
export class ChassisError extends Error {
  constructor({ code, text, status, body }) {
    super(`chassis ${status || 'unreachable'}: ${code}${text ? ` (${text})` : ''}`);
    this.name = 'ChassisError';
    this.code = code;
    this.text = text;
    this.status = status;
    this.body = body;
  }
}

/**
 * @param {{ url: string, secret: string }} config
 * @param {typeof fetch} [fetchImpl]
 * @returns {{ name: 'chassis', sendWhatsapp: (payload: object) => Promise<object> }}
 */
export function createChassis({ url, secret }, fetchImpl = fetch) {
  const endpoint = `${String(url).replace(/\/+$/, '')}/send-whatsapp?secret=${encodeURIComponent(secret)}`;
  // Whatever text is about to leave this module loses the secret first.
  const scrub = (s) => String(s ?? '').replaceAll(secret, '[secret]').replaceAll(encodeURIComponent(secret), '[secret]');

  return {
    name: 'chassis',
    /** The parsed 200 body; throws a ChassisError on any other answer. */
    async sendWhatsapp(payload) {
      let res;
      try {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
        throw new ChassisError({
          code: timedOut ? 'chassis_timeout' : 'chassis_unreachable',
          text: timedOut ? `no answer from the chassis in ${TIMEOUT_MS / 1000} s` : `the chassis could not be reached: ${scrub(e?.message ?? e).slice(0, 200)}`,
          status: 0,
          body: null,
        });
      }
      const raw = await res.text();
      // Parsed after the scrub: the body is kept on the error and may be logged.
      let body = null;
      try { body = raw ? JSON.parse(scrub(raw)) : null; } catch { body = null; }
      if (res.ok && body && typeof body === 'object') return body;
      const code = scrub(String(body?.error?.code ?? `chassis_${res.status}`));
      const text = scrub(body?.error?.text ?? (raw ? raw.slice(0, 300) : `HTTP ${res.status} with no body`));
      throw new ChassisError({ code, text, status: res.status, body });
    },
  };
}
