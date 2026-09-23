// sql-literal.mjs — the only way run-jobs.mjs turns data into SQL text.
//
// The scheduler talks to Postgres through psql (scripts/db.sh -c), so values
// travel inside the statement string, not as bind parameters. Job payloads are
// NOT trusted: a campaign job copies lead names that came from WhatsApp
// profiles and web forms. These helpers keep that data from ever becoming SQL:
//
//   · jsonLit(o) — a dollar-quoted jsonb literal. The old version stripped
//     '$j$' once, and a single-pass strip is its own attack: '$$j$j$' becomes
//     '$j$' after the strip and closes the quote. Now EVERY '$' in the JSON
//     text is written as the JSON escape $, which jsonb decodes back to
//     '$'. The literal's body therefore contains no '$' at all and cannot close
//     the $j$ quote, whatever the payload holds. JSON.stringify already escapes
//     control characters (newlines included), and a dollar-quoted body needs
//     no other escaping — backslashes and quotes are plain characters there.
//
//     Postgres also refuses two things JSON can carry: \u0000 ("cannot be
//     converted to text") and a lone UTF-16 surrogate (half of a broken emoji,
//     which a truncated WhatsApp profile name can hold). Either one made the
//     whole INSERT fail, so both become U+FFFD, in keys and in values.
//
//   · strLit(s) — a '…' text literal for the other scripts that build SQL by
//     hand (measure-fleet.mjs, stamp-and-deploy.mjs): quotes doubled, the same
//     two characters replaced. standard_conforming_strings is on, so a
//     backslash is an ordinary character there.
//
//   · eventType(t) — an event_type is interpolated as a '…' literal, so it is
//     validated rather than escaped: dotted lower-case segments
//     ('scheduled_job.ran', 'lead.consent_requested') or a throw.

/** A string Postgres will store: no NUL, no lone surrogate. */
const storable = (s) => s.replaceAll('\0', '�').toWellFormed();

/** The JSON value with every key and every string made storable. */
const clean = (v) => {
  if (typeof v === 'string') return storable(v);
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [storable(k), clean(x)]));
  }
  return v;
};

/** A '…' text literal. Anything but a string is refused. */
export const strLit = (s) => {
  if (typeof s !== 'string') throw new TypeError(`strLit: expected a string, got ${typeof s}`);
  return `'${storable(s).replaceAll("'", "''")}'`;
};

/** A dollar-quoted `::jsonb` literal whose body can never contain `$`. */
export const jsonLit = (o) => {
  const raw = JSON.stringify(o);
  if (raw === undefined) throw new TypeError('jsonLit: value is not JSON-serialisable');
  // Parsed back first so toJSON() (dates) has already run before cleaning.
  const json = JSON.stringify(clean(JSON.parse(raw)));
  return `$j$${json.replaceAll('$', '\\u0024')}$j$::jsonb`;
};

const EVENT_TYPE = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/;

/** Returns `t` if it is a safe event_type, throws otherwise. */
export const eventType = (t) => {
  if (typeof t !== 'string' || !EVENT_TYPE.test(t)) {
    throw new Error(`invalid event type ${JSON.stringify(t)} (expected e.g. 'lead.contacted')`);
  }
  return t;
};
