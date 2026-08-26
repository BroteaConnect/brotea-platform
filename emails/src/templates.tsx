import * as React from 'react';
import { Button, Code, Kicker, Layout, Lead, Note, Title } from './brotea';
import { pair } from './copy';

// The six emails Supabase's identity plane can send, and nothing else. Each one
// is a slot in the project's auth config: `mailer_templates_<type>_content` and
// `mailer_subjects_<type>`.
//
// The `{{ . }}` strings are Go template variables filled in by Supabase at send
// time, NOT by us. They are written as plain text on purpose — react-email
// renders them through untouched, and `emails/tests/render.test.mjs` proves
// each one survives byte for byte. Getting one wrong sends somebody a link
// that reads `{{ .ConfirmationURL }}`.

/** Supabase fills this with the link that signs the person in. */
const URL_ = '{{ .ConfirmationURL }}';

function Action({ name, href, vars = {} }: {
  name: string; href: string; vars?: Record<string, string>;
}) {
  const title = pair(`${name}.title`);
  const body = pair(`${name}.body`, vars);
  const cta = pair(`${name}.cta`);
  const note = pair(`${name}.note`);
  return (
    <Layout preview={pair(`${name}.preview`).es}>
      <Kicker>{pair(`${name}.kicker`).es}</Kicker>
      <Title es={title.es} en={title.en} />
      <Lead es={body.es} en={body.en} />
      <Button href={href} es={cta.es} en={cta.en} />
      <Note es={note.es} en={note.en} />
    </Layout>
  );
}

/** Sign-up: prove the address is yours. Unreachable while signups are closed,
 *  and shipped anyway — the day they open, this is what goes out. */
export const Confirmation = () => <Action name="confirmation" href={URL_} />;

/** The admin panel's way in. Today it sends a magic link rather than a true
 *  invite (feature-templates/admin-users/pb/hooks/brotea-admin.pb.js), so both this
 *  and MagicLink have to read well to somebody who has never seen Brotea. */
export const Invite = () => <Action name="invite" href={URL_} />;

/** The one people actually receive: sign in without a password. */
export const MagicLink = () => <Action name="magic_link" href={URL_} />;

export const Recovery = () => <Action name="recovery" href={URL_} />;

/** The only template where `{{ .NewEmail }}` is available — Supabase scopes it
 *  to this one, so it must not appear anywhere else. */
export const EmailChange = () => (
  // `{{ .NewEmail }}` reaches the copy as an interpolated value, so the
  // dictionary keeps a readable sentence with a `{newEmail}` hole in it rather
  // than a Go variable buried in Spanish prose.
  <Action name="email_change" href={URL_} vars={{ newEmail: '{{ .NewEmail }}' }} />
);

/** A code, not a link: this is the one Supabase sends when it needs the person
 *  to prove they are still there. `mailer_otp_length` is 8 in this project, so
 *  the block is sized for eight characters, not the documented six. */
export function Reauthentication() {
  const title = pair('reauthentication.title');
  const body = pair('reauthentication.body');
  const note = pair('reauthentication.note');
  return (
    <Layout preview={pair('reauthentication.preview').es}>
      <Kicker>{pair('reauthentication.kicker').es}</Kicker>
      <Title es={title.es} en={title.en} />
      <Lead es={body.es} en={body.en} />
      <Code token="{{ .Token }}" />
      <Note es={note.es} en={note.en} />
    </Layout>
  );
}

/**
 * What to render, where it goes, and which Go variables it is allowed to use.
 *
 * The `variables` list is not decoration: Supabase scopes some of them to a
 * single template (`.NewEmail` to the email-change one, `.Token` to the code
 * ones), and a variable used outside its scope renders as literal braces in
 * somebody's inbox. The test asserts each template uses exactly these.
 */
export const TEMPLATES = [
  { name: 'confirmation', component: Confirmation, variables: ['{{ .ConfirmationURL }}'] },
  { name: 'invite', component: Invite, variables: ['{{ .ConfirmationURL }}'] },
  { name: 'magic_link', component: MagicLink, variables: ['{{ .ConfirmationURL }}'] },
  { name: 'recovery', component: Recovery, variables: ['{{ .ConfirmationURL }}'] },
  { name: 'email_change', component: EmailChange, variables: ['{{ .ConfirmationURL }}', '{{ .NewEmail }}'] },
  { name: 'reauthentication', component: Reauthentication, variables: ['{{ .Token }}'] },
] as const;
