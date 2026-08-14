// The paging loop, tested against a fake server. It exists because every screen
// in the fleet treated one page as the whole set, and the estate agency's CRM
// hid 26 leads and 65 properties for weeks without a single error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// `listAll` is TypeScript, this Node build does not strip types, and the
// platform repo installs no dependencies in CI on purpose — so the function is
// lifted out of the source and its annotations removed by hand.
//
// This is deliberately narrow: it understands exactly the syntax `listAll`
// uses. If the function grows something else, the extraction throws and the
// test fails loudly, which is the right outcome — a paging test that silently
// stopped testing paging would be worse than none.
const src = readFileSync(new URL('../shared/src/lib/pb.ts', import.meta.url), 'utf8');
const start = src.indexOf('export async function listAll');
if (start === -1) throw new Error('listAll not found in pb.ts — did it move?');
const fn = src.slice(start, src.indexOf('\n}', start) + 2)
  .replace('export async function listAll<T>(', 'async function listAll(')
  .replace(/\n  collection: string,/, '\n  collection,')
  .replace(/\n  params: Record<string, string> = \{\},/, '\n  params = {},')
  .replace(/\n  opts: \{[^}]*\} = \{\},/, '\n  opts = {},')
  .replace(/\): Promise<T\[\]> \{/, ') {')
  .replace('const out: T[] = [];', 'const out = [];')
  .replace('await read<T>(', 'await read(');
if (/:\s*(string|number|Promise|Record|T\[)/.test(fn)) {
  throw new Error(`unstripped type annotation left in the extracted function:\n${fn}`);
}
// eslint-disable-next-line no-new-func
const listAll = new Function(`${fn}; return listAll;`)();

/** A server holding `total` rows, counting the pages it is asked for. */
function server(total) {
  const calls = [];
  const read = async (_collection, params) => {
    const perPage = Number(params.perPage);
    const page = Number(params.page);
    calls.push(page);
    const start = (page - 1) * perPage;
    const items = Array.from({ length: Math.max(0, Math.min(perPage, total - start)) }, (_, i) => ({ id: start + i }));
    return { page, perPage, totalItems: total, totalPages: Math.ceil(total / perPage), items };
  };
  return { read, calls };
}

test('a collection larger than one page comes back whole', async () => {
  const s = server(226); // the number that made this necessary
  const rows = await listAll('leads', {}, { perPage: 100, read: s.read });
  assert.equal(rows.length, 226);
  assert.deepEqual(s.calls, [1, 2, 3]);
});

test('a collection that fits in one page costs exactly one request', async () => {
  const s = server(12);
  const rows = await listAll('leads', {}, { perPage: 500, read: s.read });
  assert.equal(rows.length, 12);
  assert.deepEqual(s.calls, [1], 'must not ask for a page it knows is empty');
});

test('an empty collection is one request and no rows', async () => {
  const s = server(0);
  assert.deepEqual(await listAll('leads', {}, { read: s.read }), []);
  assert.deepEqual(s.calls, [1]);
});

test('an exact multiple of the page size does not fetch a phantom page', async () => {
  // The classic off-by-one: 200 rows at 100 per page is 2 pages, not 3.
  const s = server(200);
  const rows = await listAll('leads', {}, { perPage: 100, read: s.read });
  assert.equal(rows.length, 200);
  assert.deepEqual(s.calls, [1, 2]);
});

test('the cap stops the loop instead of hanging on a huge collection', async () => {
  const s = server(1_000_000);
  const rows = await listAll('leads', {}, { perPage: 100, maxPages: 3, read: s.read });
  assert.equal(rows.length, 300);
  assert.equal(s.calls.length, 3);
});

test('filters and sort survive every page, not just the first', async () => {
  const seen = [];
  const read = async (_c, params) => {
    seen.push({ filter: params.filter, sort: params.sort });
    return { page: Number(params.page), perPage: 2, totalItems: 4, totalPages: 2, items: [{}, {}] };
  };
  await listAll('leads', { filter: 'etapa="nuevo"', sort: '-created' }, { perPage: 2, read });
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[0], seen[1], 'page two must carry the same query as page one');
});
