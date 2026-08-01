# themes/ — the factory theme catalog

A theme is **data, not code**: one `<name>/theme.json` holding design tokens
(colors light/dark, fonts, shape, spacing). `brotea theme <name>` validates it
and generates the app's `src/styles/theme.css`; nothing else changes. Adding a
theme to the factory = adding a folder here.

Templates and UI bricks may only style against the token vocabulary — the
full contract (required tokens, JSON format, generator output) lives in
docs/theme-contract.md. The applied theme is recorded in the app's
`brotea.json` (`"theme": {"name", "version"}`), so fleet migrations can
restyle apps like any other versioned template change.
