// Twilio's WhatsApp channel: inbound as a signed form POST, outbound through
// the Messages API. The sandbox and a production sender share this shape.
//
// Media: an inbound with NumMedia > 0 carries MediaUrl{N}/MediaContentType{N}
// (https://www.twilio.com/docs/messaging/guides/webhook-request, read
// 2026-09-23). The URL is a Media subresource under the account
// (https://www.twilio.com/docs/messaging/api/media-resource, same date):
// HTTP Basic with the account credentials, and in practice a 307 to a
// short-lived storage URL that must be followed WITHOUT the credentials
// (Node's fetch drops Authorization on a cross-origin redirect anyway, so
// the hop is taken by hand).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { chunk } from '../rules.js';

/** The most media items read from one inbound; WhatsApp sends one per message anyway. */
export const MEDIA_ITEMS_MAX = 3;
/** A voice note is well under a megabyte; anything past this is not one. */
export const MEDIA_BYTES_MAX = 16 * 1024 * 1024;
const TWILIO_API_ORIGIN = 'https://api.twilio.com/';

/**
 * X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + Σ sorted(key+value))).
 * `url` must be the exact URL Twilio called, query string included.
 */
export function signature(authToken, url, params) {
  const keys = Object.keys(params).sort();
  const data = url + keys.map((k) => k + params[k]).join('');
  return createHmac('sha1', authToken).update(data).digest('base64');
}

export function validSignature(authToken, url, params, given) {
  if (!given) return false;
  const a = Buffer.from(signature(authToken, url, params));
  const b = Buffer.from(String(given));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The media items on an inbound form, in order, at most MEDIA_ITEMS_MAX. */
const mediaOf = (form) => {
  const n = Math.min(Number(form.NumMedia || 0), MEDIA_ITEMS_MAX);
  const items = [];
  for (let i = 0; i < n; i++) {
    const url = form[`MediaUrl${i}`];
    if (url) items.push({ url, contentType: form[`MediaContentType${i}`] ?? '' });
  }
  return items;
};

/** Twilio's inbound form → the transport-agnostic inbound shape. */
export const parseInbound = (form) => ({
  from: form.From,
  to: form.To,
  text: form.Body ?? '',
  providerMessageId: form.MessageSid ?? null,
  hasMedia: Number(form.NumMedia || 0) > 0,
  media: mediaOf(form),
  profileName: form.ProfileName ?? null,
});

export function createTwilioTransport({ accountSid, authToken, from }, fetchImpl = fetch) {
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
  const auth = 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const sendOne = async (to, body) => {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ From: from, To: `whatsapp:${to}`, Body: body }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Twilio ${res.status}: ${data.message ?? 'send failed'}${data.code ? ` (${data.code})` : ''}`);
    return data.sid;
  };
  return {
    name: 'twilio',
    async send(to, text) {
      const ids = [];
      for (const part of chunk(text)) ids.push(await sendOne(to, part));
      return ids;
    },
    /**
     * Download one inbound media item: Basic auth to Twilio, one redirect
     * hop followed bare. Resolves `{ bytes, contentType }`; throws with the
     * HTTP status on anything but a 2xx, and on a body past MEDIA_BYTES_MAX.
     */
    async fetchMedia(url) {
      // The credentials go to Twilio and nowhere else, whatever the form said.
      if (!String(url).startsWith(TWILIO_API_ORIGIN)) throw new Error('Twilio media: not a Twilio URL');
      const discard = (r) => r?.body?.cancel?.()?.catch?.(() => {});
      const first = await fetchImpl(url, { headers: { Authorization: auth }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
      let res = first;
      if (first.status >= 300 && first.status < 400) {
        const location = first.headers.get('location');
        if (!location) throw new Error(`Twilio media ${first.status}: redirect without a location`);
        const next = new URL(location, url);
        if (next.protocol !== 'https:') throw new Error('Twilio media: redirect is not https');
        await discard(first);
        res = await fetchImpl(next.href, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
      }
      if (!res.ok) { await discard(res); throw new Error(`Twilio media ${res.status}: download failed`); }
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > MEDIA_BYTES_MAX) { await discard(res); throw new Error(`Twilio media: ${declared} bytes is over the ${MEDIA_BYTES_MAX} cap`); }
      // Counted as it streams: a body with no declared length is cut at the
      // cap, not buffered first. Leaving the loop cancels the stream (the
      // iterator holds the lock, so cancelling it by hand would throw).
      const chunks = [];
      let n = 0; let over = false;
      for await (const c of res.body) {
        n += c.length;
        if (n > MEDIA_BYTES_MAX) { over = true; break; }
        chunks.push(c);
      }
      if (over) throw new Error(`Twilio media: over the ${MEDIA_BYTES_MAX} cap`);
      const bytes = Buffer.concat(chunks);
      const contentType = res.headers.get('content-type') || first.headers.get('content-type') || '';
      return { bytes, contentType };
    },
  };
}
