// A transport that prints. For running the agent from a terminal against real
// data without a WhatsApp number in the loop.
export const createConsoleTransport = (out = process.stdout) => ({
  name: 'console',
  async send(to, text) {
    out.write(`\n→ ${to}\n${text}\n\n`);
    return ['console'];
  },
});
