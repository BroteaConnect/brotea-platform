// Coherencia de enrutado de una app de Coolify: el puerto que expone, las
// etiquetas de Traefik y el host del healthcheck tienen que decir lo mismo.
//
// Existe porque el 2026-08-06 tumbamos rafael-news durante tres minutos. Al
// pasar la app de nginx estático (80) a servidor node (4321), Coolify aceptó el
// nuevo `ports_exposes` pero NO regeneró sus etiquetas: Traefik siguió mandando
// el tráfico al 80, donde ya no había nadie. El contenedor estaba sano, la
// pantalla de despliegue en verde, y la web devolvía 502.
//
// Funciones puras y sin red: lo que decidía si producción vivía o no tiene que
// poder probarse sin desplegar nada.

/** El puerto al que Traefik debe mandar el tráfico. `ports_exposes` puede traer
 *  varios separados por coma; el primero es el que enruta Coolify. */
export const routedPort = (portsExposes) =>
  String(portsExposes ?? '').split(',')[0].trim();

/**
 * Reescribe el puerto de las etiquetas de Traefik. Devuelve las etiquetas tal
 * cual si ya son correctas, para que quien llama sepa si hay algo que mandar.
 */
export function labelsWithPort(labels, port) {
  if (!labels || !port) return labels ?? '';
  return String(labels).replace(/(loadbalancer\.server\.port=)\d+/g, `$1${port}`);
}

/** Los puertos que las etiquetas dicen hoy (para diagnosticar y para el test). */
export const portsInLabels = (labels) =>
  [...String(labels ?? '').matchAll(/loadbalancer\.server\.port=(\d+)/g)].map((m) => m[1]);

/**
 * El parche que hay que aplicarle a la app antes de desplegar, o null si no
 * hace falta ninguno.
 *
 * `health_check_host`: 'localhost' dentro del contenedor resuelve primero a
 * `::1`, y un servidor node escuchando en 0.0.0.0 (IPv4) rechaza esa conexión.
 * El healthcheck daba «connection refused» con la app perfectamente arrancada,
 * y Coolify revertía el despliegue. 127.0.0.1 no tiene esa ambigüedad.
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
