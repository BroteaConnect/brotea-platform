# ui — wiring notes

The interactive primitives every admin panel ends up hand-rolling — and hand-
rolling wrong the first time: a select the keyboard cannot open, a menu that
stays under the sticky header, a toast nobody's screen reader hears.

## Why Radix and not shadcn (2026-09-11)

The question was asked for the estate agency CRM: can the fleet's admin panels
use shadcn? Technically yes — they are React + Vite — but shadcn is Radix
Primitives **plus Tailwind v4**, and the generated CSS carries hex colours,
`cubic-bezier(` and literal durations. The chassis forbids exactly those in
favour of the theme vocabulary (docs/theme-contract.md), the E2 gate reads an
app's CSS for them, and adding Tailwind to the `react` template puts a second
styling system into every screen.

shadcn's theming is already CSS variables, so what it gives a Tailwind app this
brick gives a chassis app: the same Radix behaviour, the app's tokens, one
anatomy per component. Nothing here is a design; it is where a design's dialogs,
menus and selects get their behaviour from.

## What `brotea add ui` installs

- **react/** → `src/components/ui/`: `Dialog`, `Sheet`, `Select`, `Menu`,
  `Popover`, `Tabs`, `Tooltip`, `ToastProvider` + `useToast`, `UiProvider`,
  three inline icons, and `ui.css` (imported by the components, tokens only).
- **i18n/** → `ui.close`, `ui.notifications` in both required languages.
- **dependencies** → `radix-ui` in the app's `package.json`. The composer does
  not run npm: `npm install` after adding, so `package-lock.json` moves with it
  (`npm ci` in the Dockerfile refuses a lockfile that is behind).

## The one line the app writes

```tsx
// main.tsx (or App.tsx), inside <LocaleProvider>
import { UiProvider } from './components/ui';
<LocaleProvider><UiProvider><App /></UiProvider></LocaleProvider>
```

`UiProvider` mounts the toast viewport and a shared tooltip delay. `Dialog`,
`Select`, `Menu`, `Popover` and `Tabs` work without it; `useToast()` does not.

## Rules the components carry

- **One primary per view** stays the screen's rule. `Dialog`'s footer is where
  the actions go; it does not style them — the app's `Button` does.
- **A dialog stops the work; a sheet is the work.** Reading a record while the
  list stays visible is `Sheet` (trailing edge, full height, the list dimmed
  behind it). Use `Dialog` for "answer this before continuing": compose an
  email, confirm a deletion, fill a short form.
- **One layering model, so never a native `showModal()` next to the kit.** A
  native `<dialog>` lives in the browser's top layer, above every portal: a
  `Select` opened inside it, or a toast fired while it is open, paints
  underneath and cannot be reached. That is why the estate CRM's `SidePanel`
  moved onto `Sheet` in 1.1.0. Every kit surface sits at `z-index: 100`, the
  toast viewport above all; an app's own layers stay under 100.
- **`Select` carries `''`.** Radix refuses an item with an empty value; the
  wrapper maps `''` through a private sentinel so a screen's "all" / "none"
  keeps its value, and a `name` posts the real value through the kit's own
  hidden input. A plain form field that posts is still a native `<select>`.
- **`Menu` items are data.** `{ label, onSelect, danger?, disabled? }`,
  `{ separator: true }`, `{ heading }`. One dangerous item looks the same in
  every menu of the app.
- **A tooltip names an icon; it is never the only place a thing is said.** The
  trigger keeps its `aria-label`.
- **Two toast tones** (`ok`, `error`) next to the neutral one. Errors stay 8 s,
  the rest 5 s; swipe right dismisses; the region is labelled with
  `ui.notifications`.
- **Toasts never stack the same message or outlive their result.** `toast()`
  returns an id; a call carrying `id` replaces the toast with that id instead of
  adding one (a search that fails on every keystroke shows one error), and
  `toast.dismiss(id)` removes a progress toast the moment its outcome arrives.
  A replacement restarts the countdown and cancels a pending removal, so a
  toast re-issued while its predecessor is leaving is never torn down mid-life.
- **A modal's own failure is said inside the modal.** An open `Dialog` or
  `Sheet` hides the rest of the page from assistive technology — the toast
  viewport included — so "Send failed" as a toast is visible and inaudible.
  Both take `error?: ReactNode`, rendered as `role="alert"` above the footer;
  set it from the action's `catch`, clear it when the action is retried. The
  toast may stay for the sighted path; it is never the only channel.
- **Hit areas are 44px on a thumb.** Option and menu rows grow from 40px to
  44px under `(pointer: coarse)`; the toast's close is drawn at 32px and hit
  at 44px.
- **Motion is the theme's.** Enter/exit use `--duration-enter` / `--duration-exit`
  and the theme's curves; `base.css` collapses them under reduced motion.

## Tests

`tests/ui.test.mjs` runs in the platform CI with nothing installed: no literal
colour or motion in `ui.css`, every token in the contract's vocabulary, imports
limited to React, Radix and the locale context, copy keys present in both
languages and each read by a component. The react canary in `ci.yml` installs
the brick and runs the app's own gate (`tsc`, `vite build`), which is where
Radix's types meet the components.
