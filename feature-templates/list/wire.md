# list — wiring notes

The part of a list screen that is the same everywhere, and nothing else.

## What `brotea add list` installs

- **shared/** → `src/lib/list.mjs` + `src/lib/list.d.mts`: `search`, `sortBy`,
  `paginate`, `view`, `latest`, `debounce`. Plain JavaScript with its types
  beside it, so `node --test` can run it in a CI that installs no dependencies —
  this is the logic every list gets wrong, so it has to be testable.
- **react/** → `src/lib/useList.ts` (`useList`, `useRemoteList`) and
  `src/components/Pager.tsx` + `Pager.css` (`Pager`, `ListStatus`). The
  component imports its own stylesheet: React has no scoped-style equivalent of
  the astro side, and a control shipped without its appearance is raw browser
  buttons at the bottom of somebody's grid.
- **astro/** → `src/components/Pager.astro`.
- **i18n/** → ten `list.*` keys in both required languages.

## Why it renders no rows

A kanban, a grid of photos and a table of identities are genuinely different
screens. A component that tried to be all three would be configured until it was
worse than the three. What they share is what happens between "here are the
records" and "here is the screenful" — and that part is where the bugs are.

## The four bugs it exists to stop

1. **A page number that outlives its list.** Search shrinks the results, the
   page stays at 7, the screen renders nothing while rows exist. `paginate`
   clamps into range, which is the same failure that hid 26 leads and 65
   properties in the estate agency's CRM for weeks.
2. **An out-of-order answer.** Typing `mad` fires three requests; the answer to
   `ma` arriving last overwrites the results for `mad`, with no error anywhere.
   `latest()` makes the stale one a no-op — `useRemoteList` already uses it.
3. **A search that needs the accent typed.** `Móstoles` not found by
   `mostoles` looks broken to the people using the app. Folding is
   accent-insensitive and word-by-word (`calle mayor 3` finds
   `Calle Mayor, 3, Madrid`), and `ñ` stays a letter of its own.
4. **Copy in one language.** `Página 2 de 4` written into a component is a page
   that only half the fleet can read. The controls take their words from the
   dictionary.

## Using it

React:

```tsx
const rows = useList(properties, { fields: ['title', 'city'], size: 20 });
<input value={rows.query} onChange={(e) => rows.setQuery(e.target.value)}
       placeholder={t('list.search')} />
{rows.items.map(render)}
<Pager page={rows} onPage={rows.setPage} />
```

Astro — the page keeps its markup and its script, and asks the same functions:

```astro
<Pager locale={locale} id="assets" />
<script>
  import { view } from '../lib/list.mjs';
  const pager = document.getElementById('assets-pager');
  let page = 1;
  const render = () => {
    const shown = view(rows, { query: input.value, page, size: 12 });
    draw(shown.items);
    pager.update(shown);
  };
  pager.addEventListener('brotea:page', (e) => { page = e.detail.page; render(); });
</script>
```

## `reload()` (1.1.0)

`useRemoteList` re-runs the current query when you call it. The first screen to
adopt the brick — the estate agency's properties grid — creates, edits and
deletes rows, and without this it would have kept its own copy of the list
beside the hook's. Two lists of the same thing is how they end up disagreeing.

The stale-answer guard still applies to the re-run, so a reload racing a
keystroke cannot overwrite the newer results.

## Server-side searching

Only when a collection outgrows the browser. The fleet's collections are
hundreds of rows, `listAll` (from the `db` brick) already fetches whole
collections rather than first pages, and a round trip per keystroke is slower
and can answer out of order. When that day comes, `useRemoteList(fetcher)` is
the same screen with the request guard already in place.
