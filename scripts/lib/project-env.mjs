// project-env.mjs — the one reader for the factory's per-project env files.
//
// Every per-project secret a platform tool needs lives in ~/.config/brotea/,
// one file per purpose and per slug: `pb-<slug>.env` holds a project's
// PocketBase superuser, `jobs-<slug>.env` holds whatever the project's
// scheduled jobs need to reach an external service. The files live outside
// every repo on purpose — a project repo must never hold a secret, and a
// worktree of one even less.
//
// NOTHING read through here may ever be printed: not in a log line, not in an
// event payload, not in an error message. A diagnostic may name the KEYS a
// file declares, never a value, and counting them is better still.
//
// TWO MODES, and which one a file gets is not a detail:
//
//   · LITERAL (the default) is the `^KEY=(.*)$` regex a dozen other tools in
//     this repo still carry — scripts/estate-gates/lib.mjs, pb-schema.mjs,
//     whatsapp/src/pocketbase.js, the auth-*.mjs, audit-rules.mjs,
//     backup-chassis.mjs and pocketbase-provision.mjs among them. The value is
//     the rest of the line, verbatim: no quotes stripped, no comment stripped,
//     no whitespace trimmed, and the FIRST declaration of a key wins, exactly
//     as one regex match does. `pb-*.env` is read this way ON PURPOSE. The
//     bug to avoid is not a mangled value today — provisioning mints those
//     passwords as base64url, so there is nothing to mangle — it is two
//     readings of one file: if someone ever rotates a password by hand to one
//     containing ` #`, or wraps it in quotes to be safe, every literal reader
//     keeps working and only the clever one truncates it, so the gates and the
//     WhatsApp front door would report the credentials fine while every
//     scheduled job for that project failed superuser auth. Moving those
//     readers here is worth doing and is its own change; until then this mode
//     is what keeps them one behaviour instead of two. Do not add a third.
//
//   · FORGIVING ({ tolerant: true }) is for a file a human edits — `jobs-*.env`
//     is typed by hand when a project's jobs need a key for an external
//     service. It skips blank lines and `#` comments, accepts a leading
//     `export`, strips one matching pair of surrounding quotes, drops a
//     trailing ` # comment` from an unquoted value and trims its whitespace,
//     ignores a line that is not `KEY=VALUE` instead of failing on it, and
//     lets the LAST declaration of a key win, so appending a corrected value
//     does what the person appending it meant.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Literal: no leading whitespace, no `export`, no space around `=` — what the
// other readers' regex accepts, and nothing more.
const LITERAL_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
const TOLERANT_LINE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/** Strip one matching pair of surrounding quotes, or an inline comment. */
const unwrap = (raw) => {
  const v = raw.trim();
  // A quoted value keeps everything between the quotes — a `#` in there is
  // part of the secret — and may still be followed by a comment.
  const quoted = v.match(/^(['"])([\s\S]*)\1\s*(?:#.*)?$/);
  if (quoted) return quoted[2];
  // Only a `#` that follows whitespace opens a comment: a value may legally
  // contain one (a password, a URL fragment) and truncating it there would
  // hand the caller a credential that is almost right, which is the worst
  // kind of wrong.
  return v.replace(/\s+#.*$/, '').trimEnd();
};

/**
 * The key/value pairs of one env file's text, as a plain object.
 * Literal by default; `{ tolerant: true }` for a file a human edits.
 */
export function parseEnv(text, { tolerant = false } = {}) {
  const out = {};
  for (const line of String(text ?? '').split('\n')) {
    if (!tolerant) {
      // Only the CR of a CRLF file goes; everything else after `=` is the
      // value, because that is what every other reader of this file sees.
      const m = line.replace(/\r$/, '').match(LITERAL_LINE);
      if (m && !(m[1] in out)) out[m[1]] = m[2];
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(TOLERANT_LINE);
    if (!m) continue;
    out[m[1]] = unwrap(m[2]);
  }
  return out;
}

/** The pairs of an env file, or `{}` when it does not exist. */
export function readEnvFile(path, options) {
  if (!path || !existsSync(path)) return {};
  return parseEnv(readFileSync(path, 'utf8'), options);
}

/** ~/.config/brotea/<name> — where the factory keeps its per-project secrets. */
export const configPath = (name) => join(homedir(), '.config', 'brotea', name);

/**
 * The pairs of ~/.config/brotea/<kind>-<slug>.env, or `{}` when there is none.
 * `projectEnv('jobs', 'inmobiliaria', { tolerant: true })` → jobs-inmobiliaria.env.
 */
export const projectEnv = (kind, slug, options) => readEnvFile(configPath(`${kind}-${slug}.env`), options);
