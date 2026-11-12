// A credential scanner that only ever runs on a clean tree has never been seen
// to catch anything: when its nine patterns were written, none of them matched
// a key of Anthropic, Supabase, Twilio, Coolify, Kuma or Slack, and CI stayed
// green the whole time. So every shape in .github/secret-patterns.txt is
// provoked here with a fake of the real thing, through the same script CI runs.
//
// The fakes are BUILT AT RUN TIME, piece by piece. Written out whole, this file
// would be the credential-shaped text the scanner exists to refuse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCANNER = join(ROOT, 'scripts/scan-secrets.sh');

/** Writes the files into a directory of their own and scans it. */
function scan(files) {
  const dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  const r = spawnSync('bash', [SCANNER, dir], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const hex = (n) => '0123456789abcdef'.repeat(8).slice(0, n);
const alnum = (n) => 'aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA'.repeat(8).slice(0, n);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** A token shaped like Supabase's: header, payload with the role, signature. */
const jwt = (payload) => [b64({ alg: 'HS256', typ: 'JWT' }), b64(payload), alnum(43)].join('.');

// [the name the scanner must print, the text that must trip it]
const PROVOCATIONS = [
  ['anthropic', `${'sk-'}${'ant-'}api03-${alnum(95)}`],
  ['anthropic', `ANTHROPIC=${'sk-'}${'ant-'}oat01-${alnum(60)}`],
  ['supabase', jwt({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role: 'service_role', iat: 1, exp: 2 })],
  ['supabase', jwt({ role: 'service_role', iss: 'supabase' })],
  ['supabase', jwt({ a: 1, role: 'service_role' })],
  ['supabase', jwt({ ab: 1, role: 'service_role' })],
  ['supabase', `${'sb_'}secret_${alnum(32)}`],
  ['supabase', `${'sb'}p_${hex(40)}`],
  ['twilio', `account ${'A'}C${hex(32)} `],
  ['twilio', `"${'S'}K${hex(32)}"`],
  ['coolify', `Bearer 7${'|'}${alnum(48)}`],
  ['uptime kuma', `${'uk'}3_${alnum(40)}`],
  ['slack', `${'xox'}b-123456789012-${alnum(24)}`],
  ['slack', `https://${'hooks.slack'}.com/services/T0ABCDEF1/B0ABCDEF2/${alnum(24)}`],
  ['groq', `${'gs'}k_${alnum(52)}`],
  ['google oauth client secret', `${'GOC'}SPX-${alnum(28)}`],
  ['github', `${'gh'}p_${alnum(36)}`],
  ['github', `${'gh'}s_${alnum(36)}`],
  ['github', `${'github'}_pat_${alnum(22)}`],
  ['brevo', `${'xkey'}sib-${hex(64)}`],
  ['brevo', `${'xsmtp'}sib-${hex(64)}`],
  ['slack', `${'xap'}p-1-A0ABCDEF123-1234567890123-${hex(64)}`],
  ['private key', `${'-----BEGIN'} RSA PRIVATE KEY-----`],
  ['telegram bot token', `1234567890${':'}${alnum(35)}`],
  ['database url with its password', `${'postgres'}://brotea:${alnum(16)}@db.internal:5432/brotea`],
  ['glitchtip dsn', `${'https'}://${hex(32)}@glitchtip.brotea.dev/7`],
  ['aws access key', `${'AK'}IA${'ABCDEFGHIJKLMNOP'}`],
  // The services whose keys have no shape of their own, caught by where they sit.
  ['a credential assigned in the open', `TWILIO_AUTH_${'TOKEN'}=${hex(32)}`],
  ['a credential assigned in the open', `KUMA_${'PASS'}=${alnum(20)}`],
  ['a credential assigned in the open', `export UMAMI_${'PASS'}="${alnum(18)}"`],
  ['a credential assigned in the open', `GLITCHTIP_${'TOKEN'}=${hex(64)}`],
  ['a credential assigned in the open', `PB_ADMIN_${'PASS'}='${alnum(24)}'`],
  ['a credential assigned in the open', `CLOUDFLARE_API_${'TOKEN'}=${alnum(40)}`],
  ['a credential assigned in the open', `  SUPABASE_SERVICE_${'KEY'}: "${alnum(40)}"`],
  ['a credential assigned in the open', `{ "COOLIFY_API_${'TOKEN'}": "${alnum(44)}" }`],
];

test('every shape is caught, by name, and the credential is never printed', () => {
  for (const [label, secret] of PROVOCATIONS) {
    const { status, out } = scan({ 'config/leak.txt': `# a file somebody committed\n${secret}\n` });
    assert.equal(status, 1, `not caught: ${label}`);
    assert.match(out, new RegExp(`credential shape '${label}' in: .*config/leak\\.txt`), label);
    assert.ok(!out.includes(secret), `the scanner printed the ${label} credential`);
  }
});

test('no pattern goes unprovoked: each line of the patterns file matches a fake above', () => {
  const fakes = PROVOCATIONS.map(([, secret]) => secret).join('\n');
  const lines = readFileSync(join(ROOT, '.github/secret-patterns.txt'), 'utf8').split('\n');
  const patterns = lines.filter((l) => l && !l.startsWith('#'));
  assert.ok(patterns.length >= 20, 'the patterns file was read');
  for (const pattern of patterns) {
    const r = spawnSync('grep', ['-qE', '-e', pattern], { input: fakes });
    assert.equal(r.status, 0, `nothing provokes this pattern: ${pattern.slice(0, 40)}`);
  }
});

test('the provocation of the roadmap: a Supabase service key and a Twilio token in one commit', () => {
  const service = jwt({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role: 'service_role' });
  const { status, out } = scan({
    'apps/web/.env.production': `PUBLIC_SUPABASE_URL=https://abc.supabase.co\nSUPABASE_KEY=${service}\n`,
    'whatsapp/notes.md': `the auth token is TWILIO_AUTH_${'TOKEN'}=${hex(32)}\n`,
  });
  assert.equal(status, 1);
  assert.match(out, /'supabase' in: .*\.env\.production/);
  assert.match(out, /'a credential assigned in the open' in: .*notes\.md/);
});

test('what only looks like a credential passes', () => {
  const { status, out } = scan({
    // The anon key is public by design: same token, another role.
    'anon.txt': `PUBLIC_SUPABASE_ANON=${jwt({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role: 'anon' })}\n`,
    'env.example': [
      'TELEGRAM_BOT_TOKEN=<token>',
      'COOLIFY_API_TOKEN=$COOLIFY_API_TOKEN',
      'KUMA_PASS=${KUMA_PASS:?set it in ~/.config/brotea/kuma.env}',
      'PB_ADMIN_PASS="$(openssl rand -hex 16)"',
      'PUBLIC_GLITCHTIP_DSN=https://glitchtip.brotea.dev/7',
      'SMTP_PASS=',
    ].join('\n'),
    'code.mjs': [
      'const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;',
      "const key = pick('SUPABASE_SERVICE_KEY');",
      'if (!process.env.TWILIO_AUTH_TOKEN) throw new Error("TWILIO_AUTH_TOKEN is missing");',
      'type Env = { GROQ_API_KEY: string; OUTBOUND_SECRET: string };',
    ].join('\n'),
    'hashes.json': JSON.stringify({ computedHash: hex(64), sha: hex(40), id: 'AC-not-a-sid', table: '| 12 | 34 |' }),
    'prose.md': 'A key that starts with sk-ant- is an Anthropic key; a Twilio SID starts with AC.\n',
  });
  assert.equal(status, 0, out);
  assert.match(out, /scan-secrets: \d+ shapes, nothing found/);
});

test('a scan that cannot run is not a pass', () => {
  const none = spawnSync('bash', [SCANNER, join(tmpdir(), 'no-such-directory-for-the-scan')], { encoding: 'utf8' });
  assert.equal(none.status, 2);
  // The patterns are skipped by name wherever they sit, or the scanner would find itself.
  const patterns = readFileSync(join(ROOT, '.github/secret-patterns.txt'), 'utf8');
  assert.equal(scan({ '.github/secret-patterns.txt': patterns }).status, 0);
  // Every group has a name, so a hit says what was found.
  let named = false;
  for (const line of patterns.split('\n')) {
    if (line.startsWith('#: ')) named = true;
    else if (line && !line.startsWith('#')) assert.ok(named, `a pattern with no name above it: ${line.slice(0, 20)}`);
  }
});

test('the committed tree holds no credential', () => {
  const r = spawnSync('bash', [SCANNER], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
});
