// `node src/console.js +34600000000 [display name]` — talk to the agent as
// that contact from the terminal. Same handler, same database, same
// PocketBase; only the transport differs. A phone with no contact row walks
// the unknown-sender path (a lead, when the inbound project is known); the
// optional name plays the WhatsApp profile name. Needs DATABASE_URL and
// Anthropic credentials.
import { createInterface } from 'node:readline';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { createHandler } from './handle.js';
import { createAgentRouter } from './server.js';
import { createConsoleTransport } from './transports/console.js';
import { telegramNotify } from './tools.js';
import { createProgress } from './progress.js';

const phone = process.argv[2];
const profileName = process.argv[3] ?? null;
if (!phone) { console.error('usage: node src/console.js <phone in E.164> [display name]'); process.exit(2); }

const config = loadConfig({ ...process.env, WHATSAPP_PROVIDER: 'console' });
const db = createDb(config.databaseUrl);
// Feature news owed to this contact is printed after each reply (ledger
// channel `printed`, which no gate counts); the poller never runs here.
const progress = createProgress({ db, notify: telegramNotify, since: config.featureProgress.since });
const handler = createHandler({ config, db, agents: createAgentRouter(config, db), notify: telegramNotify, progress });
const transport = createConsoleTransport();

const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: `${phone}> ` });
// Piped input closes stdin before the first reply is back; exiting on close
// would kill the turn in flight. Drain what was queued, then leave.
let pending = Promise.resolve();
rl.prompt();
rl.on('line', (line) => {
  if (!line.trim()) return rl.prompt();
  pending = handler.handle({ from: phone, text: line, providerMessageId: null, hasMedia: false, profileName }, transport)
    .catch((e) => console.error(`error: ${e.message}`))
    .then(() => rl.prompt());
  return pending;
});
rl.on('close', async () => { await pending; await db.end(); process.exit(0); });
