// The case that took rafael-news down on 2026-08-06, frozen into a test: moving
// an app from nginx (80) to a node server (4321), Coolify accepted the new port
// but left the Traefik labels pointing at the old one. Healthy container, green
// deploy, site on 502 for three minutes.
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

test('routedPort takes the first one in the list', () => {
  assert.equal(routedPort('4321'), '4321');
  assert.equal(routedPort('4321,9229'), '4321');
  assert.equal(routedPort(' 80 '), '80');
  assert.equal(routedPort(null), '');
});

test('labelsWithPort rewrites ALL the services, http and https', () => {
  const fixed = labelsWithPort(LABELS, '4321');
  assert.deepEqual(portsInLabels(fixed), ['4321', '4321']);
  // and it touches nothing else: one lost label breaks the whole routing
  assert.ok(fixed.includes('traefik.enable=true'));
  assert.equal(fixed.split('\n').length, LABELS.split('\n').length);
});

test('labelsWithPort does not invent ports where there are none', () => {
  assert.equal(labelsWithPort('traefik.enable=true', '4321'), 'traefik.enable=true');
  assert.equal(labelsWithPort('', '4321'), '');
});

test('routingPatch fixes the stale port in the labels', () => {
  const patch = routingPatch(
    { ports_exposes: '4321', custom_labels: b64.encode(LABELS) }, b64,
  );
  assert.ok(patch, 'with the labels on the old port there has to be a patch');
  assert.deepEqual(portsInLabels(b64.decode(patch.custom_labels)), ['4321', '4321']);
});

test('routingPatch moves the healthcheck off localhost (which resolves to ::1)', () => {
  const patch = routingPatch(
    { ports_exposes: '4321', health_check_enabled: true, health_check_host: 'localhost' }, b64,
  );
  assert.equal(patch?.health_check_host, '127.0.0.1');
});

test('routingPatch leaves a disabled or already explicit healthcheck alone', () => {
  assert.equal(routingPatch({ ports_exposes: '80', health_check_host: 'localhost' }, b64), null);
  assert.equal(
    routingPatch({ ports_exposes: '80', health_check_enabled: true, health_check_host: '127.0.0.1' }, b64),
    null,
  );
});

test('routingPatch returns null when everything is already consistent', () => {
  const patch = routingPatch(
    { ports_exposes: '80', custom_labels: b64.encode(LABELS), health_check_enabled: false }, b64,
  );
  assert.equal(patch, null, 'no changes means no PATCH is sent: every write is a chance to break something');
});

// -- What the stack requires --------------------------------------------------
// A server stack listens on 4321. An app created from the static default is
// routed to 80, where nobody is listening: the container is healthy, the
// deploy is green and the site is a 502.

test('a server stack moves the app to its port, labels included', () => {
  const patch = routingPatch(
    { ports_exposes: '80', custom_labels: b64.encode(LABELS) }, b64, { port: '4321' },
  );
  assert.equal(patch?.ports_exposes, '4321');
  assert.deepEqual(portsInLabels(b64.decode(patch.custom_labels)), ['4321', '4321'],
    'the labels follow the NEW port, not the one the app still exposes');
});

test('an app already on its stack port is left alone', () => {
  const labels = labelsWithPort(LABELS, '4321');
  assert.equal(
    routingPatch({ ports_exposes: '4321', custom_labels: b64.encode(labels) }, b64, { port: '4321' }),
    null,
  );
});

test('no wanted port means nothing is converged', () => {
  // rafael-news ran a node server for weeks with `"stack": "astro"` in its
  // lockfile. Forcing a static app back to 80 to match a file would have taken
  // production down, so the rule only ever moves an app TO a server port.
  const app = { ports_exposes: '4321', custom_labels: b64.encode(labelsWithPort(LABELS, '4321')) };
  assert.equal(routingPatch(app, b64, { port: null }), null);
  assert.equal(routingPatch(app, b64), null);
});
