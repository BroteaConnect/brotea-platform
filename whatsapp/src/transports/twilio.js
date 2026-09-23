// Twilio's WhatsApp channel: inbound as a signed form POST, outbound through
// the Messages API. The sandbox and a production sender share this shape.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { chunk } from '../rules.js';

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

/** Twilio's inbound form → the transport-agnostic inbound shape. */
export const parseInbound = (form) => ({
  from: form.From,
  to: form.To,
  text: form.Body ?? '',
  providerMessageId: form.MessageSid ?? null,
  hasMedia: Number(form.NumMedia || 0) > 0,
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
  };
}
