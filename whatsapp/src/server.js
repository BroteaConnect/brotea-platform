// HTTP front: the Twilio webhook and a health check. Twilio expects an answer
// within 15s; the agent may take longer, so the webhook acknowledges at once
// and the reply goes out through the Messages API when it is ready.
import { createServer } from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { createAgent } from './agent.js';
import { createHandler } from './handle.js';
import { createTranscriber } from './transcribe.js';
import { createChassis } from './chassis.js';
import { telegramNotify } from './tools.js';
import { createTwilioTransport, parseInbound, validSignature } from './transports/twilio.js';

const WEBHOOK_PATH = '/whatsapp/twilio';

export function buildApp(config, { db, agents, transport, transcriber, log = console.log }) {
  const handler = createHandler({ config, db, agents, notify: telegramNotify, transcriber, log });
  return async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('ok');
    }
    if (req.method === 'POST' && req.url.split('?')[0] === WEBHOOK_PATH) {
      const raw = await readBody(req, 64 * 1024);
      const form = Object.fromEntries(new URLSearchParams(raw));
      const url = config.publicUrl + req.url;
      if (!validSignature(config.twilio.authToken, url, form, req.headers['x-twilio-signature'])) {
        res.writeHead(403); return res.end();
      }
      // Empty TwiML: no auto-reply; the transport answers asynchronously.
      res.writeHead(200, { 'Content-Type': 'text/xml' });
      res.end('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
      handler.handle(parseInbound(form), transport).catch((e) => log(`handler error: ${e.message}`));
      return undefined;
    }
    res.writeHead(404);
    return res.end();
  };
}

const readBody = (req, limit) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', (c) => { data += c; if (data.length > limit) { reject(new Error('body too large')); req.destroy(); } });
  req.on('end', () => resolve(data));
  req.on('error', reject);
});

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  const agents = createAgentRouter(config, db);
  const transport = createTwilioTransport(config.twilio);
  const transcriber = createTranscriber({ apiKey: config.groqApiKey });
  const app = buildApp(config, { db, agents, transport, transcriber });
  createServer((req, res) => app(req, res).catch((e) => { console.error(e); res.writeHead(500); res.end(); }))
    .listen(config.port, config.listenHost, () => console.log(`brotea-whatsapp listening on ${config.listenHost}:${config.port}${WEBHOOK_PATH}; voice notes ${transcriber.enabled ? 'on' : 'off (no GROQ_API_KEY)'}; chassis ${agents.chassis ? 'on' : 'off (no CHASSIS_URL/OUTBOUND_SECRET)'}`));
}

/**
 * One Anthropic client and one chassis client for the process; the PocketBase
 * client arrives with the contact. `chassis` is exposed so the boot line can
 * say whether templates can go out.
 */
export function createAgentRouter(config, db, client = new Anthropic(), chassis = config.chassis ? createChassis(config.chassis) : null) {
  return {
    chassis,
    reply: (contact, text, { pb, notify, transport }) => createAgent({ config, db, pb, notify, transport, chassis, client }).reply(contact, text),
  };
}
