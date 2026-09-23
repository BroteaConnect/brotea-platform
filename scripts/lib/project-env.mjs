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
// The format is the one those files already use — `KEY=value`, one per line —
// read here a little more forgivingly than the `^KEY=(.*)$` regex it replaces,
// because the same file is now edited by hand: blank lines and `#` comments
// are skipped, a value may be wrapped in single or double quotes, an unquoted
// value loses a trailing ` # comment` and its surrounding whitespace, and a
// line that is not `KEY=VALUE` is ignored rather than fatal. Where a key is
// declared twice the last declaration wins, so appending a corrected value to
// the end of a file does what the person appending it meant.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LINE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/** Strip one matching pair of surrounding quotes, or an inline comment. */
const unwrap = (raw) => {
  const v = raw.trim();
  const quote = v[0];
  if ((quote === '"' || quote === "'") && v.length >= 2 && v.at(-1) === quote) return v.slice(1, -1);
  // Only a `#` that follows whitespace opens a comment: a value may legally
  // contain one (a password, a URL fragment) and truncating it there would
  // hand the caller a credential that is almost right, which is the worst
  // kind of wrong.
  return v.replace(/\s+#.*$/, '').trimEnd();
};

/** The key/value pairs of one env file's text, as a plain object. */
export function parseEnv(text) {
  const out = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(LINE);
    if (!m) continue;
    out[m[1]] = unwrap(m[2]);
  }
  return out;
}

/** The pairs of an env file, or `{}` when it does not exist. */
export function readEnvFile(path) {
  if (!path || !existsSync(path)) return {};
  return parseEnv(readFileSync(path, 'utf8'));
}

/** ~/.config/brotea/<name> — where the factory keeps its per-project secrets. */
export const configPath = (name) => join(homedir(), '.config', 'brotea', name);

/**
 * The pairs of ~/.config/brotea/<kind>-<slug>.env, or `{}` when there is none.
 * `projectEnv('jobs', 'inmobiliaria')` → jobs-inmobiliaria.env.
 */
export const projectEnv = (kind, slug) => readEnvFile(configPath(`${kind}-${slug}.env`));
