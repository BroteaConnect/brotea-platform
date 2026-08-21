// A keyboard whose callback_data breaks Telegram's 64-byte cap makes Telegram
// reject the WHOLE message, so an alert would be lost in order to attach a
// button to it. These assert the shape the bot's `ops` namespace parses, and
// the refusal that keeps the alert when the reference is too long.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertFor, CALLBACK_MAX_BYTES } from '../lib/job-alerts.mjs';

const failure = (over = {}) => ({
  slug: 'inmobiliaria', name: 'resumen', message: 'PocketBase: superuser auth failed', eventId: 4321, ...over,
});

test('every button addresses the job the way the bot parses it', () => {
  const { buttons } = alertFor(failure());
  const data = buttons.split(';').map((b) => b.split('|')[1]);
  assert.deepEqual(data, [
    'ops:retry:inmobiliaria/resumen',
    'ops:why:4321',
    'ops:mute:inmobiliaria/resumen',
  ]);
});

test('the alert is plain text and names the job first', () => {
  const { text } = alertFor(failure());
  assert.match(text, /^🔴 inmobiliaria\/resumen\n\n/);
  assert.ok(text.includes('superuser auth failed'));
});

test('a failure with no recorded event still gets its other buttons', () => {
  const { buttons, dropped } = alertFor(failure({ eventId: null }));
  assert.ok(!buttons.includes('ops:why'));
  assert.equal(buttons.split(';').length, 2);
  assert.deepEqual(dropped, []);
});

test('no callback_data ever exceeds the cap', () => {
  for (const slug of ['_platform', 'maria-landing-empresa-limpieza', 'bookddy-gestior-foro-libros']) {
    for (const name of ['resumen', 'metricas-flota', 'rule-audit']) {
      for (const [, data] of alertFor(failure({ slug, name })).buttons.split(';').map((b) => [null, b.split('|')[1]])) {
        assert.ok(Buffer.byteLength(data, 'utf8') <= CALLBACK_MAX_BYTES, `${data} is too long`);
      }
    }
  }
});

test('a reference too long to address loses its buttons, never its alert', () => {
  const { text, buttons, dropped } = alertFor(failure({
    slug: 'a'.repeat(40), name: 'b'.repeat(40), eventId: 7,
  }));
  assert.ok(text.includes('superuser auth failed'), 'the alert itself must survive');
  // Only the event-addressed button is short enough to survive.
  assert.equal(buttons, '📜 Ver error|ops:why:7');
  assert.deepEqual(dropped, ['🔁 Reintentar', '🔕 Silenciar 24h']);
});

test('the button spec never contains the characters that separate it', () => {
  const { buttons } = alertFor(failure());
  for (const button of buttons.split(';')) {
    const [label, data] = button.split('|');
    assert.ok(label && data, `unparseable button: ${button}`);
    assert.ok(!data.includes(';') && !data.includes('|'));
  }
});
