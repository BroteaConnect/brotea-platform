import { Body, Container, Head, Html, Img, Link, Section, Text } from '@react-email/components';
import * as React from 'react';
import { pair } from './copy';

// The chassis' transactional skeleton: bone ground, one white card, one action.
//
// It is the "Turno 2" treatment of the brand's email system — simple, clear,
// friendly, easy to compose — not the violet/glow one. Every value here comes
// from the design (colours_and_type.css and the emails/2*.html variants); none
// of them is a choice made in this file.
//
// Two constraints shape everything below, and neither is negotiable:
//
//   1. Supabase stores a template body in ONE field with a hard ceiling
//      (the auth server refuses over 5000 characters, and has been reported
//      failing near 3,700). So: no CSS framework, no repeated wrappers, no
//      decorative markup. `emails/tests/size.test.mjs` fails the build before
//      the API does.
//   2. There is ONE slot per email type — no locale dimension. So each email
//      is bilingual in itself: Spanish line, English echo, exactly as the
//      brand system prescribes. An English reader never gets a Spanish-only
//      instruction, and nobody has to guess a language we do not know.

export const c = {
  bone: '#F3F1EA',
  white: '#FFFFFF',
  eggplant: '#09092D',
  violet: '#8081FF',
  glow: '#E6FFA9',
  body: '#55556B',
  muted: '#8A8AA0',
};

// Arial and Courier, deliberately. PP Neue Machina and Biform Pixel are the
// brand faces, and a webfont in an inbox is a font that Outlook, Gmail's app
// and Apple Mail each decline differently — the design's own react.email
// package already made this trade.
export const f = {
  sans: 'Arial, Helvetica, sans-serif',
  mono: "'Courier New', Courier, monospace",
};

/** Where the images live. An email cannot carry a relative path. */
export const ASSETS = process.env.BROTEA_EMAIL_ASSETS ?? 'https://api.brotea.dev/assets/email';

const card: React.CSSProperties = {
  backgroundColor: c.white, borderRadius: '20px', padding: '40px 44px',
};

export function Layout({ preview, children }: { preview: string; children: React.ReactNode }) {
  return (
    <Html lang="es">
      <Head>
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
      </Head>
      <Body style={{ margin: 0, padding: 0, backgroundColor: c.bone }}>
        <PreviewText>{preview}</PreviewText>
        <Container style={{ width: '600px', maxWidth: '600px', padding: '32px 12px' }}>
          <div style={{ paddingBottom: '28px', textAlign: 'center' }}>
            <Img
              src={`${ASSETS}/brotea.png`}
              width="100"
              alt="Brotea"
              style={{ display: 'block', border: 0, margin: '0 auto' }}
            />
          </div>
          <Section style={card}>{children}</Section>
          <Footer />
        </Container>
      </Body>
    </Html>
  );
}

/**
 * The line the inbox shows next to the subject.
 *
 * Hand-rolled instead of `<Preview>` from the component library, which pads the
 * text with ~350 zero-width entities to stop the client from spilling body copy
 * after it. That padding was HALF of a rendered template — 2,300 of 4,900
 * characters — against a budget of 5,000 in a database column. The design's own
 * HTML uses exactly this hidden span, without the padding.
 */
function PreviewText({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      display: 'none', fontSize: '1px', lineHeight: '1px', maxHeight: 0, maxWidth: 0,
      opacity: 0, overflow: 'hidden', color: c.bone,
    }}>{children}</div>
  );
}

/** The small monospaced word above the title — what this email is about. */
export function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <Text style={{
      margin: '0 0 14px', textAlign: 'center', fontFamily: f.mono, fontSize: '12px',
      lineHeight: '18px', fontWeight: 'bold', color: c.violet, letterSpacing: '2px',
      textTransform: 'uppercase',
    }}>{children}</Text>
  );
}

/** Spanish headline, English echo underneath — the brand's bilingual rule. */
export function Title({ es, en }: { es: string; en: string }) {
  return (
    <>
      <Text style={{
        margin: '0 0 4px', textAlign: 'center', fontFamily: f.sans, fontSize: '24px',
        lineHeight: '30px', fontWeight: 'bold', letterSpacing: '-0.4px', color: c.eggplant,
      }}>{es}</Text>
      <Text style={{
        margin: '0 0 10px', textAlign: 'center', fontFamily: f.sans, fontSize: '14px',
        lineHeight: '20px', fontStyle: 'italic', color: c.body,
      }}>{en}</Text>
    </>
  );
}

export function Lead({ es, en }: { es: string; en: string }) {
  return (
    <Text style={{
      margin: '0 0 22px', textAlign: 'center', fontFamily: f.sans, fontSize: '14px',
      lineHeight: '21px', color: c.body,
    }}>{es}<br />{en}</Text>
  );
}

/**
 * The one action. A table-backed pill, because Outlook's Word engine ignores
 * border-radius on an anchor but honours it on the cell behind it.
 */
export function Button({ href, es, en }: { href: string; es: string; en: string }) {
  return (
    <div style={{ textAlign: 'center', padding: '6px 0 0' }}>
      <Link href={href} style={{
        display: 'inline-block', backgroundColor: c.violet, borderRadius: '999px',
        padding: '14px 36px', fontFamily: f.sans, fontSize: '15px', lineHeight: '18px',
        fontWeight: 'bold', color: c.white, textDecoration: 'none',
      }}>{es} · {en} &#8594;</Link>
    </div>
  );
}

/** A one-time code, made to be read aloud and pasted. */
export function Code({ token }: { token: string }) {
  return (
    <div style={{ textAlign: 'center', padding: '0 0 22px' }}>
      <Text style={{
        display: 'inline-block', margin: 0, backgroundColor: c.eggplant, borderRadius: '14px',
        padding: '16px 32px', fontFamily: f.mono, fontSize: '30px', lineHeight: '36px',
        fontWeight: 'bold', color: c.glow, letterSpacing: '8px',
      }}>{token}</Text>
    </div>
  );
}

/** The quiet line under the action: what expires, and what to do if it wasn't you. */
export function Note({ es, en }: { es: string; en: string }) {
  return (
    <Text style={{
      margin: '20px 0 0', textAlign: 'center', fontFamily: f.sans, fontSize: '12px',
      lineHeight: '18px', color: c.muted,
    }}>{es}<br />{en}</Text>
  );
}

export function Footer() {
  const link = { color: c.muted, textDecoration: 'none' };
  const legal = pair('footer.legal');
  return (
    <div style={{ padding: '28px 40px 0', textAlign: 'center' }}>
      <Text style={{
        margin: '0 0 10px', fontFamily: f.mono, fontSize: '13px', lineHeight: '20px',
        fontWeight: 'bold', color: c.violet, letterSpacing: '1px',
      }}>{pair('footer.powered').es}</Text>
      <Text style={{ margin: '0 0 8px', fontFamily: f.sans, fontSize: '12px', lineHeight: '18px', color: c.muted }}>
        <Link href="https://brotea.dev" style={link}>brotea.dev</Link>
        {' · '}
        <Link href="https://brotea.dev/help" style={link}>{pair('footer.help').es}</Link>
      </Text>
      <Text style={{ margin: 0, fontFamily: f.sans, fontSize: '11px', lineHeight: '17px', color: c.muted }}>
        {legal.es}<br />
        {legal.en}<br />
        {pair('footer.place').es}
      </Text>
    </div>
  );
}
