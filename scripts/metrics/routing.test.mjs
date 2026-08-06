// El caso que tumbó rafael-news el 2026-08-06, congelado en un test: al pasar
// una app de nginx (80) a servidor node (4321), Coolify aceptó el puerto nuevo
// pero dejó las etiquetas de Traefik apuntando al viejo. Contenedor sano,
// despliegue en verde, web en 502 durante tres minutos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelsWithPort, portsInLabels, routedPort, routingPatch } from '../lib/routing.mjs';

const b64 = {
  decode: (s) => Buffer.from(s, 'base64').toString(),
  encode: (s) => Buffer.from(s).toString('base64'),
};
const LABELS = [
  'traefik.enable=true',
  'traefik.http.services.http-0-abc.loadbalancer.server.port=80',
  'traefik.http.services.https-0-abc.loadbalancer.server.port=80',
].join('\n');

test('routedPort toma el primero de la lista', () => {
  assert.equal(routedPort('4321'), '4321');
  assert.equal(routedPort('4321,9229'), '4321');
  assert.equal(routedPort(' 80 '), '80');
  assert.equal(routedPort(null), '');
});

test('labelsWithPort reescribe TODOS los servicios, http y https', () => {
  const fixed = labelsWithPort(LABELS, '4321');
  assert.deepEqual(portsInLabels(fixed), ['4321', '4321']);
  // y no toca nada más: una etiqueta perdida rompe el enrutado entero
  assert.ok(fixed.includes('traefik.enable=true'));
  assert.equal(fixed.split('\n').length, LABELS.split('\n').length);
});

test('labelsWithPort no inventa puertos donde no los hay', () => {
  assert.equal(labelsWithPort('traefik.enable=true', '4321'), 'traefik.enable=true');
  assert.equal(labelsWithPort('', '4321'), '');
});

test('routingPatch arregla el puerto obsoleto de las etiquetas', () => {
  const patch = routingPatch(
    { ports_exposes: '4321', custom_labels: b64.encode(LABELS) }, b64,
  );
  assert.ok(patch, 'con las etiquetas en el puerto viejo tiene que haber parche');
  assert.deepEqual(portsInLabels(b64.decode(patch.custom_labels)), ['4321', '4321']);
});

test('routingPatch saca el healthcheck de localhost (que resuelve a ::1)', () => {
  const patch = routingPatch(
    { ports_exposes: '4321', health_check_enabled: true, health_check_host: 'localhost' }, b64,
  );
  assert.equal(patch?.health_check_host, '127.0.0.1');
});

test('routingPatch no toca un healthcheck desactivado ni uno ya explícito', () => {
  assert.equal(routingPatch({ ports_exposes: '80', health_check_host: 'localhost' }, b64), null);
  assert.equal(
    routingPatch({ ports_exposes: '80', health_check_enabled: true, health_check_host: '127.0.0.1' }, b64),
    null,
  );
});

test('routingPatch devuelve null cuando ya está todo coherente', () => {
  const patch = routingPatch(
    { ports_exposes: '80', custom_labels: b64.encode(LABELS), health_check_enabled: false }, b64,
  );
  assert.equal(patch, null, 'sin cambios no se manda PATCH: cada escritura es una oportunidad de romper algo');
});
