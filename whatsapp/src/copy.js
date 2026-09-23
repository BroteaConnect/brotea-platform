// The service's own user-facing strings, one file per language, as data.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'locales');
const load = (code) => JSON.parse(readFileSync(join(dir, `${code}.json`), 'utf8'));
const dicts = { es: load('es'), en: load('en') };

/**
 * The string for `key` in `locale` (Spanish when the locale or the key is
 * missing). With `vars`, every `{name}` in it is replaced by `vars.name`;
 * a placeholder with no value stays visible rather than vanishing.
 */
export const t = (locale, key, vars) => {
  const s = (dicts[locale] ?? dicts.es)[key] ?? dicts.es[key] ?? key;
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, name) => (vars[name] == null ? m : String(vars[name])));
};

/** Telegram messages are HTML; anything a person typed goes through this first. */
export const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
