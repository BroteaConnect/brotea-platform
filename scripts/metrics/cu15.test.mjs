// CU-15 is the consent campaign against 216 real leads and a reserved owner
// decision, so the E5 gate's verdict about it is the one place where both
// directions of error are expensive: saying it ran when it has not, and saying
// "armed and unrun" about a campaign that has already sent. Neither branch can
// be produced on production PocketBase without creating the very rows nobody
// may create, which is exactly why the verdict is a pure function.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CU15, SENDING, cu15Verdict, findCu15 } from '../estate-gates/cu15.mjs';

const row = (over = {}) => ({ id: 'abc123', nombre: 'CU-15 consentimiento', estado: 'borrador', ...over });

// -- finding the row -----------------------------------------------------------

test('the marker is CU-15, case-insensitive, and nothing looser', () => {
  assert.equal(CU15.test('cu-15 consent'), true);
  assert.equal(CU15.test('Campaña CU-15'), true);
  assert.equal(CU15.test('CU15'), false);
  assert.equal(CU15.test('CU 15'), false);
});

test('exactly one match is the campaign', () => {
  const { row: found, matches } = findCu15([{ id: 'a', nombre: 'Ensayo' }, row({ id: 'b' })]);
  assert.equal(found.id, 'b');
  assert.equal(matches.length, 1);
});

test('no match is no campaign, and no crash on a row without a nombre', () => {
  const { row: found, matches } = findCu15([{ id: 'a' }, { id: 'b', nombre: null }, { id: 'c', nombre: 'CU-14' }]); // lang-sweep: allow — production identifiers and real row names
  assert.equal(found, null);
  assert.equal(matches.length, 0);
  assert.deepEqual(findCu15(undefined), { row: null, matches: [] });
});

test('several matches are refused, not silently resolved to the first', () => {
  const { row: found, matches } = findCu15([row({ id: 'a' }), row({ id: 'b', nombre: 'CU-15 v2' }), row({ id: 'c', nombre: 'Ensayo CU-150 (borrar)' })]); // lang-sweep: allow — production identifiers and real row names
  assert.equal(found, null);
  assert.deepEqual(matches.map((m) => m.id), ['a', 'b', 'c']);
});

// -- the verdict ---------------------------------------------------------------

test('a full trail passes, whatever the estado says', () => {
  const v = cu15Verdict(row({ estado: 'completada' }), { events: 1, sent: 216 });
  assert.equal(v.level, 'pass');
  assert.match(v.message, /has sent: 216 envios row\(s\), 1 campana\.\* event\(s\)/);
});

test('a borrador that has already sent FAILS — the false negative that matters', () => {
  const v = cu15Verdict(row({ estado: 'borrador' }), { events: 0, sent: 216 });
  assert.equal(v.level, 'fail');
  assert.match(v.message, /already sent/);
  assert.doesNotMatch(v.message, /armed and unrun/);
});

test('a cancelada with events but no envios fails the same way', () => {
  const v = cu15Verdict(row({ estado: 'cancelada' }), { events: 3, sent: 0 });
  assert.equal(v.level, 'fail');
  assert.match(v.message, /already sent/);
});

test('a sending state with half a trail fails: a send leaves both', () => {
  for (const estado of SENDING) {
    const v = cu15Verdict(row({ estado }), { events: 1, sent: 0 });
    assert.equal(v.level, 'fail', estado);
    assert.match(v.message, /trail is incomplete/);
  }
});

test('a sending state with no trail at all fails', () => {
  const v = cu15Verdict(row({ estado: 'programada' }), { events: 0, sent: 0 });
  assert.equal(v.level, 'fail');
  assert.match(v.message, /left no trail/);
});

test('a borrador with no trail is armed and unrun, and names topic 331', () => {
  const v = cu15Verdict(row({ estado: 'borrador', segmento: { consentimiento: false, origen: 'import' } }), { events: 0, sent: 0 });
  assert.equal(v.level, 'note');
  assert.match(v.message, /armed and unrun/);
  assert.match(v.message, /topic 331/);
  assert.match(v.message, /segmento set \(2 criterion\/criteria, not evaluated here\)/);
});

test('an unset segmento is reported as unset, and is never evaluated', () => {
  assert.match(cu15Verdict(row(), { events: 0, sent: 0 }).message, /no segmento set/);
  assert.match(cu15Verdict(row({ segmento: {} }), {}).message, /no segmento set/);
  assert.match(cu15Verdict(row({ segmento: 'not an object' }), {}).message, /no segmento set/);
});

test('a cancelada with no send asserts nothing', () => {
  const v = cu15Verdict(row({ estado: 'cancelada' }), { events: 0, sent: 0 });
  assert.equal(v.level, 'note');
  assert.match(v.message, /nothing to assert/);
});

test('an estado nobody wrote is a note, not a crash', () => {
  const v = cu15Verdict(row({ estado: undefined }), {});
  assert.equal(v.level, 'note');
  assert.match(v.message, /estado empty/);
});

test('every verdict names the campaign and its id', () => {
  for (const estado of ['borrador', 'programada', 'completada', 'cancelada']) {
    for (const trail of [{ events: 0, sent: 0 }, { events: 1, sent: 1 }, { events: 1, sent: 0 }]) {
      const v = cu15Verdict(row({ estado }), trail);
      assert.match(v.message, /CU-15 "CU-15 consentimiento" \(abc123\)/);
      assert.ok(['pass', 'fail', 'note'].includes(v.level));
    }
  }
});
