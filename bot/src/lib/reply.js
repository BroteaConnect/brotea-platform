// Helpers shared by commands, callbacks and intent handlers.

// Reply inside the same forum topic the update (message or button) came from.
export function replyOpts(ctx, extra = {}) {
  const threadId =
    ctx.message?.message_thread_id ?? ctx.callbackQuery?.message?.message_thread_id;
  return threadId ? { message_thread_id: threadId, ...extra } : { ...extra };
}

// rows: [[['label', 'callback_data'], ...], ...] → sendMessage options fragment.
export function inlineKeyboard(rows) {
  return {
    reply_markup: {
      inline_keyboard: rows.map((row) =>
        row.map(([text, data]) => ({ text, callback_data: data })),
      ),
    },
  };
}

// Bot messages always name features as "feature #N"; reply- and button-based
// flows recover the id from that marker instead of keeping server-side state.
const FEATURE_REF = /feature #(\d+)/i;
export function featureRef(text) {
  const match = FEATURE_REF.exec(text ?? '');
  return match ? Number(match[1]) : null;
}

// Spanish function words skipped when deriving a project slug from free text.
const STOPWORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al',
  'a', 'en', 'y', 'o', 'u', 'que', 'con', 'para', 'por', 'se', 'lo', 'mi',
  'tu', 'su', 'quiero', 'quiere', 'queremos', 'hacer', 'crear', 'nueva', 'nuevo',
]);

export function slugify(text, maxWords = 4) {
  const words = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !STOPWORDS.has(w));
  return words
    .slice(0, maxWords)
    .join('-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function truncate(text, max = 120) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
