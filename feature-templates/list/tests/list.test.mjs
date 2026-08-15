// Every assertion here is a way a list screen in this fleet has been wrong, or
// would be wrong the first time somebody uses it in Spanish.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { debounce, fold, latest, paginate, search, sortBy, view } from '../shared/src/lib/list.mjs';

test('the search finds an accented word typed without accents', () => {
  const rows = [{ city: 'Móstoles' }, { city: 'Madrid' }];
  assert.equal(search(rows, 'mostoles').length, 1);
  assert.equal(search(rows, 'MÓSTOLES').length, 1);
  assert.equal(fold('Àéîö'), 'aeio');
});

test('ñ is a letter, not an accented n', () => {
  // Folding it would make `año` and `ano` the same word, which is a search
  // result nobody wants to explain.
  const rows = [{ w: 'año' }, { w: 'ano' }];
  assert.equal(search(rows, 'año').length, 1);
  assert.equal(search(rows, 'ano').length, 1);
  assert.equal(fold('Ñu'), 'ñu'); // lang-sweep: allow
});

test('words match in any order and across fields', () => {
  const rows = [{ street: 'Calle Mayor, 3', city: 'Madrid' }, { street: 'Gran Vía', city: 'Bilbao' }];
  assert.equal(search(rows, 'mayor 3').length, 1, 'a substring search finds nothing here');
  assert.equal(search(rows, 'madrid calle').length, 1);
  assert.equal(search(rows, 'madrid bilbao').length, 0, 'ALL the words, not any');
});

test('the search can be restricted to named fields', () => {
  const rows = [{ name: 'Ana', notes: 'called Bilbao office' }];
  assert.equal(search(rows, 'bilbao').length, 1);
  assert.equal(search(rows, 'bilbao', ['name']).length, 0);
});

test('an empty query is the whole list, not an empty one', () => {
  const rows = [{ a: 1 }, { a: 2 }];
  assert.equal(search(rows, '').length, 2);
  assert.equal(search(rows, '   ').length, 2);
});

test('sorting is stable, and the empties go last', () => {
  const rows = [
    { id: 1, price: null }, { id: 2, price: 100 }, { id: 3, price: '' },
    { id: 4, price: 20 }, { id: 5, price: 100 },
  ];
  assert.deepEqual(sortBy(rows, 'price').map((r) => r.id), [4, 2, 5, 1, 3]);
  // 2 before 5 both ways: equal rows keep the order they came in, so a
  // re-render does not reshuffle the screen under someone's cursor.
  assert.deepEqual(sortBy(rows, 'price', 'desc').map((r) => r.id), [2, 5, 4, 1, 3]);
});

test('numbers sort as numbers and dates as dates, not as text', () => {
  assert.deepEqual(sortBy([{ n: 9 }, { n: 10 }], 'n').map((r) => r.n), [9, 10]);
  const dates = [{ d: '2026-01-09' }, { d: '2026-01-10' }, { d: '2025-12-31' }];
  assert.deepEqual(sortBy(dates, 'd').map((r) => r.d), ['2025-12-31', '2026-01-09', '2026-01-10']);
});

test('a page beyond the end is the last page, never an empty screen', () => {
  // This is the failure that hid 26 leads: rows exist, the screen says there
  // are none, and nothing errors.
  const rows = Array.from({ length: 65 }, (_, i) => ({ i }));
  const p = paginate(rows, { page: 99, size: 20 });
  assert.equal(p.page, 4);
  assert.equal(p.items.length, 5);
  assert.equal(p.hasNext, false);
  assert.equal(p.hasPrev, true);
});

test('the counters read the way a human says them', () => {
  const rows = Array.from({ length: 65 }, (_, i) => ({ i }));
  const p = paginate(rows, { page: 2, size: 20 });
  assert.deepEqual([p.from, p.to, p.total, p.pages], [21, 40, 65, 4]);
});

test('an empty list is one page that says zero', () => {
  const p = paginate([], { page: 3, size: 20 });
  assert.deepEqual([p.page, p.pages, p.total, p.from, p.to], [1, 1, 0, 0, 0]);
  assert.equal(p.hasPrev, false);
  assert.equal(p.hasNext, false);
});

test('a nonsense page size does not divide by zero', () => {
  assert.equal(paginate([{ a: 1 }], { size: 0 }).size, 1);
  assert.equal(paginate([{ a: 1 }], { size: -5 }).size, 1);
  assert.equal(paginate([{ a: 1 }], { size: NaN }).size, 1);
});

test('view searches, then sorts, then pages', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ n: i, tag: i % 2 ? 'odd' : 'even' }));
  const p = view(rows, { query: 'odd', sort: 'n', dir: 'desc', page: 1, size: 5 });
  assert.equal(p.total, 15, 'the total is of the RESULTS, not of everything');
  assert.deepEqual(p.items.map((r) => r.n), [29, 27, 25, 23, 21]);
});

test('only the newest request may write its answer', () => {
  // Typing "mad" fires three searches; the answer to "ma" arriving last must
  // not overwrite the results for "mad".
  const fresh = latest();
  const first = fresh();
  const second = fresh();
  assert.equal(first(), false, 'the older call is told it is stale');
  assert.equal(second(), true);
  const third = fresh();
  assert.equal(second(), false);
  assert.equal(third(), true);
});

test('debounce runs once, with the last arguments, and can be cancelled', async () => {
  const seen = [];
  const d = debounce((v) => seen.push(v), 10);
  d('m'); d('ma'); d('mad');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(seen, ['mad']);
  d('later');
  d.cancel();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(seen, ['mad']);
});
