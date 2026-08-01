#!/usr/bin/env node
// smtp-test.mjs — verify the platform SMTP relay (Brevo) end-to-end.
// Usage: node scripts/smtp-test.mjs <from> <to>
// Credentials come from ~/.config/brotea/brevo.env, never printed.
import nodemailer from 'nodemailer';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const [from, to] = process.argv.slice(2);
if (!from || !to) { console.error('usage: smtp-test.mjs <from> <to>'); process.exit(64); }

const creds = readFileSync(`${homedir()}/.config/brotea/brevo.env`, 'utf8');
const pick = (k) => (creds.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];

const transport = nodemailer.createTransport({
  host: pick('SMTP_HOST'),
  port: Number(pick('SMTP_PORT')),
  secure: false, // STARTTLS on 587
  auth: { user: pick('SMTP_USER'), pass: pick('SMTP_PASS') },
});

try {
  await transport.verify();
  console.log('· auth ok');
  const info = await transport.sendMail({
    from,
    to,
    subject: 'Brotea — prueba del relay SMTP',
    text: 'Correo de prueba enviado por la fábrica para validar el relay de Brevo. Puedes ignorarlo.',
  });
  console.log(`✓ sent: ${info.response}`);
} catch (e) {
  console.error(`✖ ${e.message}`);
  process.exit(1);
}
