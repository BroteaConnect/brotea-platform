// sql-literal.mjs — the only way run-jobs.mjs turns data into SQL text.
//
// The scheduler talks to Postgres through psql (scripts/db.sh -c), so values
// travel inside the statement string, not as bind parameters. Job payloads are
// NOT trusted: a campaign job copies lead names that came from WhatsApp
// profiles and web forms. Two helpers keep that data from ever becoming SQL:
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
//   · eventType(t) — an event_type is interpolated as a '…' literal, so it is
//     validated rather than escaped: dotted lower-case segments
//     ('scheduled_job.ran', 'lead.consent_requested') or a throw.

/** A dollar-quoted `::jsonb` literal whose body can never contain `$`. */
export const jsonLit = (o) => {
  const json = JSON.stringify(o);
  if (json === undefined) throw new TypeError('jsonLit: value is not JSON-serialisable');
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
