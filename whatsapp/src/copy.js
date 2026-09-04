// The service's own user-facing strings, one file per language, as data.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'locales');
const load = (code) => JSON.parse(readFileSync(join(dir, `${code}.json`), 'utf8'));
const dicts = { es: load('es'), en: load('en') };

export const t = (locale, key) => (dicts[locale] ?? dicts.es)[key] ?? dicts.es[key] ?? key;
