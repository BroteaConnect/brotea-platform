import feature from './feature.js';
import intent from './intent.js';
import ops from './ops.js';
import project from './project.js';
import retry from './retry.js';

// Callback registry. callback_data is "<ns>:<payload>"; each module owns one
// namespace. To add buttons, create a module exporting { ns, handler } and
// list it here. Buttons attached by scripts/notify-telegram.sh route here too.
const handlers = [feature, intent, ops, project, retry];

export function routeCallback() {
  return async (ctx) => {
    const data = ctx.callbackQuery.data ?? '';
    const sep = data.indexOf(':');
    const ns = sep === -1 ? data : data.slice(0, sep);
    const payload = sep === -1 ? '' : data.slice(sep + 1);
    const handler = handlers.find((h) => h.ns === ns);
    if (!handler) {
      await ctx.answerCallbackQuery({ text: 'Acción desconocida.' });
      return;
    }
    await handler.handler(ctx, payload);
  };
}
