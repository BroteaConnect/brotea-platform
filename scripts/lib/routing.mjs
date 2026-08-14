// Routing coherence of a Coolify app: the port it exposes, the Traefik labels
// and the healthcheck host all have to say the same thing.
//
// It exists because on 2026-08-06 we took rafael-news down for three minutes.
// Moving the app from static nginx (80) to a node server (4321), Coolify
// accepted the new `ports_exposes` but did NOT regenerate its labels: Traefik
// kept sending traffic to 80, where there was nobody left. The container was
// healthy, the deploy screen green, and the site returned 502.
//
// Pure functions, no network: whatever decided if production lived or not has
// to be testable without deploying anything.

/** The port Traefik must send traffic to. `ports_exposes` can carry several
 *  separated by commas; the first one is the one Coolify routes. */
export const routedPort = (portsExposes) =>
  String(portsExposes ?? '').split(',')[0].trim();

/**
 * Rewrites the port in the Traefik labels. Returns the labels unchanged if they
 * are already correct, so the caller knows whether there is anything to send.
 */
export function labelsWithPort(labels, port) {
  if (!labels || !port) return labels ?? '';
  return String(labels).replace(/(loadbalancer\.server\.port=)\d+/g, `$1${port}`);
}

/** The ports the labels state today (for diagnosis and for the test). */
export const portsInLabels = (labels) =>
  [...String(labels ?? '').matchAll(/loadbalancer\.server\.port=(\d+)/g)].map((m) => m[1]);

/**
 * The patch that must be applied to the app before deploying, or null if none
 * is needed.
 *
 * `health_check_host`: 'localhost' inside the container resolves to `::1`
 * first, and a node server listening on 0.0.0.0 (IPv4) refuses that connection.
 * The healthcheck gave «connection refused» with the app perfectly booted, and
 * Coolify rolled the deploy back. 127.0.0.1 has no such ambiguity.
 */
export function routingPatch(app, { decode, encode }) {
  const patch = {};
  const port = routedPort(app.ports_exposes);

  if (app.health_check_enabled && app.health_check_host === 'localhost') {
    patch.health_check_host = '127.0.0.1';
  }

  if (port && app.custom_labels) {
    const labels = decode(app.custom_labels);
    const fixed = labelsWithPort(labels, port);
    if (fixed !== labels) patch.custom_labels = encode(fixed);
  }

  return Object.keys(patch).length ? patch : null;
}
