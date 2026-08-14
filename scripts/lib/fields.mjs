// fields.mjs — the field vocabulary, and the PocketBase details it remembers
// so nobody has to.
//
// A hand-written schema repeats the same four mistakes, and the social
// calendar's own `$comment` documents every one of them:
//
//   - PocketBase >= 0.23 does NOT create `created`/`updated` by itself, so any
//     sort by date silently has nothing to sort by. Eight autodate fields were
//     declared by hand across four collections to fix that once.
//   - A `select` without `values` accepts nothing at all — it looks configured
//     and rejects every write.
//   - A `relation` without `maxSelect: 1` becomes multi-value, so a field that
//     reads as "one post" quietly holds an array.
//   - A relation names its target by name, which has to be resolved to an id.
//
// So a brick writes intent and this expands it:
//
//   { "name": "network", "select": ["youtube", "tiktok"] }
//   { "name": "post", "relation": "posts" }
//   { "name": "title", "text": true, "required": true }
//
// Long-hand PocketBase fields still pass through untouched: the vocabulary is a
// shortcut for the common case, never a wall in front of the real thing.

/** The types a brick may use, and what each becomes. */
export const TYPES = {
  text: (v, f) => ({ type: 'text', ...(typeof v === 'number' ? { max: v } : {}), ...pick(f, ['min', 'max', 'pattern']) }),
  longtext: () => ({ type: 'editor' }),
  number: (v, f) => ({ type: 'number', ...pick(f, ['min', 'max', 'onlyInt']) }),
  bool: () => ({ type: 'bool' }),
  email: () => ({ type: 'email' }),
  url: () => ({ type: 'url' }),
  date: () => ({ type: 'date' }),
  // A select with no values accepts nothing, so the values ARE the type.
  select: (v, f) => ({
    type: 'select',
    values: Array.isArray(v) ? v : [],
    maxSelect: f.many ? (f.maxSelect ?? 99) : 1,
  }),
  // `collection` is resolved to an id by pb-schema.mjs, by name, in two passes.
  relation: (v, f) => ({
    type: 'relation',
    collection: v,
    maxSelect: f.many ? (f.maxSelect ?? 99) : 1,
    ...pick(f, ['cascadeDelete']),
  }),
  file: (v, f) => ({
    type: 'file',
    maxSelect: f.many ? (f.maxSelect ?? 99) : 1,
    ...pick(f, ['mimeTypes', 'maxSize']),
  }),
};

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

/**
 * Expand one field. A field either names a vocabulary type or is already a
 * PocketBase field; anything else is a typo and says so.
 */
export function compileField(field) {
  if (!field || typeof field !== 'object' || !field.name) {
    throw new Error(`fields: every field needs a name (got ${JSON.stringify(field)})`);
  }
  // Already long-hand PocketBase: pass through.
  if (field.type) return { ...field };

  const used = Object.keys(TYPES).filter((t) => field[t] !== undefined);
  if (used.length === 0) {
    throw new Error(
      `fields: '${field.name}' declares no type. Use one of ${Object.keys(TYPES).join(', ')}, `
      + 'or a long-hand PocketBase field with `type`.',
    );
  }
  if (used.length > 1) {
    throw new Error(`fields: '${field.name}' declares ${used.join(' and ')} — a field is one type.`);
  }

  const kind = used[0];
  const { name, required, presentable } = field;
  return {
    name,
    ...TYPES[kind](field[kind], field),
    ...(required ? { required: true } : {}),
    ...(presentable ? { presentable: true } : {}),
  };
}

/**
 * Expand a collection's fields, adding the timestamps PocketBase will not.
 *
 * `timestamps: false` opts out; everything else gets them, because a collection
 * you cannot sort by date is a collection that will need a migration the first
 * time somebody asks for "most recent".
 */
export function compileFields(collection) {
  const fields = (collection.fields ?? []).map(compileField);
  if (collection.timestamps === false) return fields;
  const has = (n) => fields.some((f) => f.name === n);
  if (!has('created')) fields.push({ name: 'created', type: 'autodate', onCreate: true });
  if (!has('updated')) fields.push({ name: 'updated', type: 'autodate', onCreate: true, onUpdate: true });
  return fields;
}
