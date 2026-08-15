import es from '../i18n/es.json';
import en from '../i18n/en.json';

// Copy is data, like everywhere else in the factory (docs/i18n-contract.md).
// It lives under `emails/i18n/`, which is also the one place the language sweep
// leaves alone — Spanish belongs in a dictionary, not in a component.
//
// Every email here is bilingual in itself, so the unit of copy is a PAIR, not a
// string: Supabase gives one template slot per email type and no locale
// dimension, and we do not know a recipient's language at the moment an auth
// mail is sent.

const DICT: Record<string, Record<string, string>> = { es, en };

export interface Pair { es: string; en: string }

const fill = (s: string, vars: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? `{${k}}`);

/**
 * The Spanish and English of one key. Missing copy throws at build time rather
 * than shipping a key name to somebody's inbox.
 */
export function pair(key: string, vars: Record<string, string> = {}): Pair {
  const out = {} as Pair;
  for (const locale of ['es', 'en'] as const) {
    const value = DICT[locale][key];
    if (!value) throw new Error(`emails: no ${locale} copy for '${key}' — add it to emails/i18n/${locale}.json`);
    out[locale] = fill(value, vars);
  }
  return out;
}

/** The subject line, which Supabase stores next to the body and which may
 *  itself carry a Go variable (its own default does: "{{ .Token }} is your…"). */
export const subject = (key: string, vars: Record<string, string> = {}) => pair(`${key}.subject`, vars).es;
