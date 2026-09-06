// `node src/console.js +34600000000` — talk to the agent as that contact from
// the terminal. Same handler, same database, same PocketBase; only the
// transport differs. Needs DATABASE_URL and Anthropic credentials.
import { createInterface } from 'node:readline';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { createHandler } from './handle.js';
import { createAgentRouter } from './server.js';
import { createConsoleTransport } from './transports/console.js';
import { telegramNotify } from './tools.js';

const phone = process.argv[2];
if (!phone) { console.error('usage: node src/console.js <phone in E.164>'); process.exit(2); }

const config = loadConfig({ ...process.env, WHATSAPP_PROVIDER: 'console' });
const db = createDb(config.databaseUrl);
const handler = createHandler({ config, db, agents: createAgentRouter(config, db), notify: telegramNotify });
const transport = createConsoleTransport();

const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: `${phone}> ` });
// Piped input closes stdin before the first reply is back; exiting on close
// would kill the turn in flight. Drain what was queued, then leave.
let pending = Promise.resolve();
rl.prompt();
rl.on('line', (line) => {
  if (!line.trim()) return rl.prompt();
  pending = handler.handle({ from: phone, text: line, providerMessageId: null, hasMedia: false }, transport)
    .catch((e) => console.error(`error: ${e.message}`))
    .then(() => rl.prompt());
  return pending;
});
rl.on('close', async () => { await pending; await db.end(); process.exit(0); });
