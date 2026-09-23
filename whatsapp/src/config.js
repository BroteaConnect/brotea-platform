// Environment validation. Fails fast: a service that boots without its
// credentials answers nothing and looks alive to systemd.
const required = ['DATABASE_URL'];

const PROVIDERS = new Set(['twilio', 'console']);
// The day feature progress was built: no WhatsApp request before it is
// followed (there are none), and a rehearsal requested that day is.
const DEFAULT_PROGRESS_SINCE = '2026-09-23T00:00:00Z';

export function loadConfig(env = process.env) {
  const missing = required.filter((k) => !env[k]);
  const provider = env.WHATSAPP_PROVIDER || 'twilio';
  if (!PROVIDERS.has(provider)) {
    throw new Error(`WHATSAPP_PROVIDER must be one of ${[...PROVIDERS].join(', ')}, got "${provider}"`);
  }
  if (provider === 'twilio') {
    for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_FROM', 'PUBLIC_URL']) {
      if (!env[k]) missing.push(k);
    }
  }
  if (missing.length) throw new Error(`Missing env: ${missing.join(', ')}`);
  const progressSince = env.FEATURE_PROGRESS_SINCE || DEFAULT_PROGRESS_SINCE;
  if (!Number.isFinite(Date.parse(progressSince))) throw new Error(`FEATURE_PROGRESS_SINCE must be an ISO date, got "${progressSince}"`);
  const progressPollMs = Number(env.FEATURE_PROGRESS_POLL_MS || 60_000);
  if (!Number.isInteger(progressPollMs) || progressPollMs < 1000) throw new Error(`FEATURE_PROGRESS_POLL_MS must be an integer of at least 1000, got "${env.FEATURE_PROGRESS_POLL_MS}"`);
  return {
    databaseUrl: env.DATABASE_URL,
    provider,
    port: Number(env.PORT || 8790),
    // Where to bind. Loopback by default; the Coolify proxy reaches the host
    // as host.docker.internal = the docker0 address (10.0.0.1 here), so the
    // service binds there in production. Never 0.0.0.0: the box has a public IP.
    listenHost: env.LISTEN_HOST || '127.0.0.1',
    // The URL Twilio was told to call. Signatures are computed over it, so it
    // comes from config and never from the Host header a proxy may rewrite.
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    twilio: {
      accountSid: env.TWILIO_ACCOUNT_SID,
      authToken: env.TWILIO_AUTH_TOKEN,
      // e.g. whatsapp:+14155238886 (the sandbox number) or the agency's own
      from: env.TWILIO_WHATSAPP_FROM,
    },
    model: env.WHATSAPP_MODEL || 'claude-opus-5',
    // Turns of history replayed per request. WhatsApp threads are long-lived;
    // the whole thread is not the context, the recent part is.
    historyTurns: Number(env.WHATSAPP_HISTORY_TURNS || 30),
    maxIterations: Number(env.WHATSAPP_MAX_ITERATIONS || 8),
    // The project an unknown sender becomes a lead of (a slug). Unset: the
    // one project that has WhatsApp contacts, if there is exactly one;
    // otherwise strangers are dropped as before.
    inboundProject: env.WHATSAPP_INBOUND_PROJECT || null,
    // Voice notes are transcribed through Groq when this is set. Optional:
    // without it an audio inbound gets a fixed "not yet" answer, never a crash.
    groqApiKey: env.GROQ_API_KEY || null,
    // The chassis (requirements-api) as the outbound channel for anything the
    // agency starts: it owns the templates, the 24-hour window, the `envios`
    // rows and Twilio's status callbacks. Optional: without both values the
    // bot keeps sending the visit confirmation through Twilio directly, and
    // the template tool says so instead of sending.
    chassis: env.CHASSIS_URL && env.OUTBOUND_SECRET
      ? { url: env.CHASSIS_URL.replace(/\/+$/, ''), secret: env.OUTBOUND_SECRET }
      : null,
    // Feature progress goes back to the contact who asked for the feature.
    // Only requests made from `since` on are followed, so the first boot does
    // not send a burst of notices about old features.
    featureProgress: { since: new Date(progressSince).toISOString(), pollMs: progressPollMs },
  };
}
