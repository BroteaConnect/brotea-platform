import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t, escapeHtml } from './copy.js';

test('the consent request fits consentimiento_texto (300) in both languages with a long agency and a long site URL', () => {
  const vars = { agencia: 'A'.repeat(30), url: `https://${'b'.repeat(32)}` };
  for (const locale of ['es', 'en']) {
    const s = t(locale, 'consent_request', vars);
    assert.ok(s.length <= 300, `${locale}: ${s.length} chars`);
    assert.doesNotMatch(s, /\{\w+\}/);
    assert.match(s, new RegExp(`${vars.url}/privacidad`));
    assert.match(s, /BAJA|STOP/);
    assert.match(s, /SÍ|YES/);
    const bare = t(locale, 'consent_request_nourl', { agencia: vars.agencia });
    assert.ok(bare.length <= 300, `${locale} without url: ${bare.length} chars`);
    assert.doesNotMatch(bare, /\{\w+\}|privacidad/);
    assert.match(bare, /BAJA|STOP/);
  }
});

test('the rest of the consent copy exists in both languages and the revocation is one line', () => {
  for (const locale of ['es', 'en']) {
    for (const key of ['consent_thanks', 'consent_revoked', 'consent_pending', 'lead_placeholder_name']) {
      assert.notEqual(t(locale, key), key, `${locale}.${key}`);
    }
    assert.equal(t(locale, 'consent_revoked').split('\n').length, 1);
  }
});

test('a person\'s text is escaped before it becomes Telegram HTML', () => {
  assert.equal(escapeHtml('<b>&'), '&lt;b&gt;&amp;');
});
