# Design engineering in the chassis (2026-09-03)

The factory vendors three design-engineering skills under `.agents/skills/`
(installed with the `skills` CLI, hashes in `skills-lock.json`, symlinked into
`.claude/skills/`). They are good, they are opinionated, and their opinions
were formed on Next.js, Tailwind and Motion. This page is the adapter: what
each one is for, where the chassis says otherwise, and where each is loaded.

| Skill | What it is | Loaded by |
|---|---|---|
| `make-interfaces-feel-better` | 19 mechanical rules (concentric radii, `scale(0.96)` on press, never `transition: all`, tabular digits, `text-wrap`, 44px hit areas, icons in `currentColor`, motion restraint) and a review mode with a fixed report and a verdict | `implementer` on any UI diff; `reviewer` in `quick` mode |
| `emil-design-eng` | the decision framework: should it animate, what for, which curve, how long; springs, `@starting-style`, `clip-path`, gestures, performance, reduced motion | `implementer` on any UI diff |
| `design-taste-frontend` | anti-slop for landings and marketing pages: the "Design Read", three dials, the list of tells, a 60-box pre-flight | the `landing` brick and `new-project` only — it declares itself out of scope for dashboards and product UI, which is most of the fleet |

## Where the chassis overrides them

- **Stack.** They default to Next.js, Tailwind v4, Motion and an icon
  package. The chassis is Astro (or a React SPA), vanilla CSS against the
  theme vocabulary, and no dependency is added for polish. Every skill also
  carries a CSS path for each pattern; take that one.
- **Colours, curves and durations are tokens.** Not `oklch(…)`, not
  `cubic-bezier(…)`, not `300ms`: `var(--primary)`, `var(--ease-out)`,
  `var(--duration-enter)`. The motion group and `outline-image` exist for
  exactly this (docs/theme-contract.md). `measure-fleet` counts the
  hardcoded ones.
- **Press scale is `--press-scale`** (0.96). One skill says 0.96 and the
  other 0.97; the token settles it and a theme may move it.
- **Reduced motion is already handled** in `base.css` 1.1.0: transitions
  collapse to instant, animations run once at zero length, every state still
  lands. A brick does not add its own block unless it has a static cue to add.
- **Nobody answers a question.** The taste skill's "ask one clarifying
  question" becomes: infer, write the Design Read into the analysis package,
  and say it in the Telegram summary. The factory is headless.
- **No placeholder imagery.** The taste skill reaches for picsum; the
  chassis ships self-contained apps to production. A missing picture is a
  layout that works without one (the landing's hero is the model), never a
  stock photo.
- **`.invert` is allowed once.** The taste skill's page-theme lock forbids a
  section on the opposite ground; the chassis's `.invert` is that device,
  deliberate, and used at most once per page.
- **Pure white and pure black stay** where the theme has them. The taste
  skill's off-black rule is a brand decision, not a gate.
- **Em-dashes are banned in copy only.** `src/locales/*.json` values, the
  rendered page. Docs, comments and commits are not copy.
- **`emil-design-eng` answers an empty invocation with an advert.** Always
  load it with a question.

## Where each is invoked

- `analyst` (any feature that touches a page or a component): the analysis
  package gets a **Design** section — the Design Read one-liner and the three
  dial values, inferred from the feature and the project, never asked.
- `implementer` (diff touches `.astro`, `.tsx`, `.jsx`, `.css`): reads
  `make-interfaces-feel-better/SKILL.md` and `emil-design-eng/SKILL.md`
  before writing UI, with the overrides above.
- `reviewer` (same trigger): one pass in the first skill's `quick` mode —
  primary path, `HIGH` and `MEDIUM` only, five findings at most. `HIGH` is a
  blocker (an interaction made inaccessible, misleading or unreadable);
  `MEDIUM` is should-fix. Not style: the mode's own report format, verdict
  included.
- The subagents have no `Skill` tool. They `Read` the SKILL.md at the path
  named above, which is cheaper and deterministic.

## What the numbers say

`node scripts/measure-fleet.mjs` reports `transition_all`, `motion_hardcoded`,
`motion_unreduced` and `copy_dashes` per app, with caps in
`quality/budgets.json` (docs/quality-metrics.md). The rules a regex cannot
hold — concentric radii, optical alignment, hit areas, one CTA per page — are
the reviewer's.

## Primitives: Radix, not shadcn (2026-09-11)

The owner asked whether the admin panels could use shadcn. The answer the
chassis gives is the `ui` brick (`feature-templates/ui`): the same Radix
Primitives shadcn is built on, wrapped once per component with the app's
anatomy and styled only with the theme tokens. What is left out is Tailwind
and the generated CSS that comes with it — hex, `cubic-bezier(` and literal
durations, exactly what `measure-fleet` and the E2 gate count as debt.

The rule for a React admin panel is therefore: an interactive pattern that
Radix solves (dialog, select, menu, popover, tabs, tooltip, toast) is not
hand-rolled and is not imported from anywhere else; it comes from
`src/components/ui`. What the brick does **not** decide is the design — one
primary per view, one radius, where a side panel beats a dialog — those stay
with the app's kit and with the two skills above. The brick's `wire.md`
carries the decision and the component rules; its tests keep its stylesheet
inside the token vocabulary.
