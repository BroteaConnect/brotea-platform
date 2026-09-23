// Voice notes become text through Groq's OpenAI-compatible audio endpoint
// (https://console.groq.com/docs/speech-to-text and
// https://console.groq.com/docs/api-reference, read 2026-09-23): multipart
// `file` + `model` + `language` + `response_format`, Bearer key. Plain
// fetch, no SDK. `verbose_json` is the OpenAI shape with a top-level
// `duration`; Groq's reference shows only `text` for `json`, so the
// duration is read when it is there and never required. Without a key the
// transcriber says so through `enabled` and the caller degrades to text.
export const GROQ_TRANSCRIPTIONS_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
export const TRANSCRIPTION_MODEL = 'whisper-large-v3-turbo';
const TIMEOUT_MS = 60_000;

// Groq accepts flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav, webm; the name
// tells it which. WhatsApp voice notes arrive as audio/ogg (Opus).
const EXTENSIONS = [
  ['audio/ogg', 'ogg'], ['audio/opus', 'ogg'],
  ['audio/mpeg', 'mp3'], ['audio/mp3', 'mp3'], ['audio/mpga', 'mp3'],
  ['audio/mp4', 'm4a'], ['audio/m4a', 'm4a'], ['audio/x-m4a', 'm4a'], ['audio/aac', 'm4a'],
  ['audio/wav', 'wav'], ['audio/x-wav', 'wav'], ['audio/wave', 'wav'],
  ['audio/webm', 'webm'], ['audio/flac', 'flac'], ['audio/x-flac', 'flac'],
];

/** `voice.<ext>` for a content type; unknown audio is sent as ogg, the WhatsApp default. */
export const filenameFor = (contentType) => {
  const base = String(contentType ?? '').split(';')[0].trim().toLowerCase();
  const ext = EXTENSIONS.find(([mime]) => mime === base)?.[1] ?? 'ogg';
  return `voice.${ext}`;
};

/**
 * @param {{ apiKey?: string | null, fetch?: typeof globalThis.fetch }} deps
 * @returns {{ enabled: boolean, transcribe(input: { bytes: Buffer | Uint8Array, contentType?: string, language?: string }): Promise<{ text: string, seconds?: number }> }}
 */
export function createTranscriber({ apiKey = null, fetch = globalThis.fetch } = {}) {
  const enabled = typeof apiKey === 'string' && apiKey.length > 0;
  // An error message never carries the key, whatever the provider echoed.
  const scrub = (s) => (enabled ? String(s).split(apiKey).join('[key]') : String(s));

  const transcribe = async ({ bytes, contentType = 'audio/ogg', language = 'es' }) => {
    if (!enabled) throw new Error('transcription is not enabled: no API key');
    const form = new FormData();
    form.set('file', new Blob([bytes], { type: String(contentType).split(';')[0].trim() || 'audio/ogg' }), filenameFor(contentType));
    form.set('model', TRANSCRIPTION_MODEL);
    form.set('language', language);
    form.set('response_format', 'verbose_json');
    const res = await fetch(GROQ_TRANSCRIPTIONS_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = scrub(data?.error?.message ?? data?.message ?? 'transcription failed').slice(0, 200);
      throw Object.assign(new Error(`Groq ${res.status}: ${detail}`), { status: res.status });
    }
    const text = String(data?.text ?? '').trim();
    const duration = Number(data?.duration);
    return Number.isFinite(duration) && duration >= 0 ? { text, seconds: Math.round(duration * 10) / 10 } : { text };
  };

  return { enabled, transcribe };
}
