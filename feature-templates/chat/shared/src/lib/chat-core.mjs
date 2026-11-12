// chat-core.mjs — what the project's chat knows without a browser.
//
// Plain JS with a `.d.mts` beside it, so `node --test` runs it with nothing
// installed and the page still type-checks (the `list` brick's arrangement).
// Everything the chat decides is here; what it draws is in ChatShell.astro.
//
// The chat does not invent buttons. Its leaves come from the app's lockfile:
// a feature exists for the chat only if its entry in brotea.json carries a
// `chat` block, and how it is offered depends on its `stage`.

/** Maturity, in order. The factory sets it; `bud` has no button at all. */
export const STAGES = ['bud', 'flower', 'fruit', 'ripe'];

/** What an island may tell the chat. Anything else is dropped. */
export const EVENTS = ['brotea:ready', 'brotea:state', 'brotea:result', 'brotea:receipt', 'brotea:error', 'brotea:resize'];

const TONES = ['ok', 'warn', 'muted'];
const stageIndex = (stage) => STAGES.indexOf(stage);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The leaves an app offers, from its lockfile, in the reader's language.
 * A bud is not listed: it has no button. A flower is listed as a test: its
 * receipts are marked simulated and the chat says so above it.
 *
 * A leaf that requires `consent` is not listed either, yet. The chat has no
 * consent ledger to ask, and a requirement nobody checks is worse than a
 * missing button: it reads as a guarantee.
 */
export function leavesOf(lock, locale, fallback = 'es') {
  const out = [];
  for (const [id, entry] of Object.entries(lock?.features ?? {})) {
    const chat = entry?.chat;
    if (!isObject(chat) || stageIndex(entry.stage) < 1) continue;
    const requires = Array.isArray(chat.requires) ? chat.requires : [];
    if (requires.includes('consent')) continue;
    const needs = requires.map((r) => /^stage>=([a-z]+)$/.exec(r)?.[1]).filter(Boolean);
    if (needs.some((min) => stageIndex(entry.stage) < stageIndex(min))) continue;
    out.push({
      id,
      label: chat.label?.[locale] ?? chat.label?.[fallback] ?? id,
      kind: chat.kind,
      render: chat.render,
      stage: entry.stage,
      simulated: entry.stage === 'flower',
      tag: chat.tag ?? null,
      src: chat.src ?? null,
      thresholds: { act: chat.thresholds?.act ?? 0.9, ask: chat.thresholds?.ask ?? 0.6 },
      budgetKb: chat.budgetKb ?? null,
      // Every language's sentences, not only the reader's: people type in the
      // language they think in, whatever the page is set to.
      examples: Object.values(isObject(chat.examples) ? chat.examples : {}).flat().filter(isText),
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// ─── The router ─────────────────────────────────────────────────────────────
// The owner's design names the router Jev: it returns {leaf, p} and the
// thresholds of the leaf decide what the chat does with it. Until Jev answers,
// this is the router — deterministic, in the page, and deliberately modest: it
// only knows the sentences each leaf declared. It is also what gate G-chat-4
// measures a leaf's examples with.

// Stop words are data, in the two languages every app ships.
const FILLER = new Set([
  'a', 'al', 'de', 'del', 'el', 'la', 'las', 'los', 'un', 'una', 'unos', 'unas', 'y', 'o', 'que', 'en', 'por', // lang-sweep: allow
  'para', 'con', 'me', 'te', 'se', 'le', 'lo', 'mi', 'mis', 'tu', 'tus', 'su', 'sus', 'es', 'esta', 'este', 'esto', 'favor', // lang-sweep: allow
  'the', 'an', 'of', 'to', 'for', 'in', 'on', 'and', 'or', 'is', 'are', 'my', 'your', 'this', 'that', 'please', 'i', 'it',
]);

/**
 * The words of a sentence that carry its meaning: no accents, no filler, and
 * one form for singular and plural. The ending goes from BOTH: taking "es"
 * off the plural alone leaves "featur" beside "feature", two words for one
 * thing. Short words are left as they are; there is nothing to gain in "mes".
 */
export function wordsOf(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLER.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(es|s|e)$/, '') : w));
}

function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  const A = new Set(a);
  const B = new Set(b);
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / (A.size + B.size - shared);
}

/**
 * Which leaf a sentence asks for, and how sure: `{ leaf, p }`, with `leaf`
 * null when nothing resembles it. `skip` leaves one example out, for the
 * evaluation below.
 */
export function route(text, leaves, skip = null) {
  const said = wordsOf(text);
  let best = { leaf: null, p: 0 };
  for (const leaf of leaves) {
    for (const example of leaf.examples) {
      if (skip && skip.leaf === leaf.id && skip.example === example) continue;
      const p = similarity(said, wordsOf(example));
      if (p > best.p) best = { leaf: leaf.id, p };
    }
  }
  return { leaf: best.leaf, p: Math.round(best.p * 100) / 100 };
}

/**
 * What the chat does with the router's answer: act on it, ask first, or
 * neither. An action never acts unseen — it is previewed and confirmed
 * whatever the confidence — so `act` on an action means "show the preview".
 */
export function decide(routed, leaves) {
  const leaf = leaves.find((l) => l.id === routed.leaf);
  if (!leaf) return 'none';
  if (routed.p >= leaf.thresholds.act) return 'act';
  if (routed.p >= leaf.thresholds.ask) return 'ask';
  return 'none';
}

/**
 * Gate G-chat-4: are a set of leaves' examples enough for the router to tell
 * them apart? Each example is taken out of its leaf and routed with what is
 * left; it counts when its own leaf still wins. Precision is about WHICH leaf,
 * so the thresholds play no part: they decide how the chat behaves once the
 * leaf is known, not whether the router knew it.
 */
export function evaluate(leaves) {
  const misses = [];
  let total = 0;
  for (const leaf of leaves) {
    for (const example of leaf.examples) {
      total++;
      const routed = route(example, leaves, { leaf: leaf.id, example });
      if (routed.leaf !== leaf.id) misses.push({ leaf: leaf.id, example, got: routed.leaf, p: routed.p });
    }
  }
  return { total, correct: total - misses.length, precision: total ? (total - misses.length) / total : 1, misses };
}

// ─── The card ───────────────────────────────────────────────────────────────
// `render: "a2ui"` means the leaf answers with JSON from a closed catalog and
// the chat paints it with the app's tokens. This is that catalog: one card,
// with rows, one action and one link, and one question (validateReply below).
// A leaf cannot send markup, a colour or a second button, because none of them
// is a key here.

const CARD_KEYS = new Set(['type', 'title', 'source', 'rows', 'note', 'action', 'link']);

/** Everything wrong with a card, as sentences; empty when the chat may paint it. */
export function validateCard(card) {
  if (!isObject(card)) return ['a card must be an object'];
  const errors = [];
  const unknown = Object.keys(card).filter((k) => !CARD_KEYS.has(k));
  if (unknown.length) errors.push(`unknown key(s): ${unknown.join(', ')}`);
  if (card.type !== 'card') errors.push("type must be 'card'");
  if (!isText(card.title)) errors.push('title is required');
  for (const k of ['source', 'note']) if (card[k] !== undefined && typeof card[k] !== 'string') errors.push(`${k} must be text`);
  if (card.rows !== undefined) {
    if (!Array.isArray(card.rows) || card.rows.length > 50) errors.push('rows must be a list of at most 50');
    else {
      card.rows.forEach((row, i) => {
        if (!isObject(row) || !isText(row.text)) { errors.push(`rows[${i}].text is required`); return; }
        if (row.lead !== undefined && typeof row.lead !== 'string') errors.push(`rows[${i}].lead must be text`);
        if (row.pill !== undefined && !(isObject(row.pill) && isText(row.pill.text) && TONES.includes(row.pill.tone))) {
          errors.push(`rows[${i}].pill must be { text, tone: ${TONES.join(' | ')} }`);
        }
      });
    }
  }
  if (card.action !== undefined && !(isObject(card.action) && /^[a-z][a-z0-9_-]*$/.test(card.action.id ?? '') && isText(card.action.label))) {
    errors.push('action must be { id, label }');
  }
  if (card.link !== undefined && !(isObject(card.link) && isText(card.link.label) && safeHref(card.link.href))) {
    errors.push('link must be { href, label } with an https address or a path of this app');
  }
  return errors;
}

/**
 * What a leaf answers when it is opened: a card, or one question. A question
 * is how a leaf says "I need a sentence from you first"; the chat shows it and
 * hands the next message to the same leaf. Everything wrong with the answer,
 * as sentences; empty when the chat may show it.
 */
export function validateReply(reply) {
  if (!isObject(reply) || reply.type !== 'ask') return validateCard(reply);
  const errors = [];
  const unknown = Object.keys(reply).filter((k) => k !== 'type' && k !== 'text');
  if (unknown.length) errors.push(`unknown key(s): ${unknown.join(', ')}`);
  if (!isText(reply.text) || reply.text.length > 300) errors.push('a question is one sentence of at most 300 characters');
  return errors;
}

/**
 * An address the chat will open: https, or a path of this app. Never
 * `javascript:`, and never something that only looks like a path: a browser
 * reads a backslash as a slash and drops tabs and newlines, so "/\evil.example"
 * and "/<tab>/evil.example" are both another site. Anything with a backslash,
 * a space or a control character is refused before it is read as anything.
 */
export function safeHref(href) {
  if (typeof href !== 'string' || /[\u0000-\u0020\u007f\\]/.test(href)) return false;
  if (href.startsWith('/')) return !href.startsWith('//');
  try {
    return new URL(href).protocol === 'https:';
  } catch {
    return false;
  }
}

// ─── Islands ────────────────────────────────────────────────────────────────

/**
 * A message from an island, or null when it is not one the chat accepts. A
 * custom element lives in the page and passes neither `origin` nor `expected`.
 *
 * An MCP App lives in an iframe: `origin` is where the message says it came
 * from and `expected` is the origin of the address the chat loaded. The frame
 * is sandboxed without `allow-same-origin`, so the browser reports its origin
 * as the string "null": that is accepted too, and it is why the origin alone
 * proves nothing. The caller must also check that the message's `source` is
 * the frame it mounted, which is the only thing a stranger cannot fake.
 */
export function islandEvent(message, origin = null, expected = null) {
  if (expected !== null && origin !== expected && origin !== 'null') return null;
  if (!isObject(message) || !EVENTS.includes(message.type)) return null;
  const detail = isObject(message.detail) ? message.detail : {};
  if (message.type === 'brotea:resize') {
    const height = Number(detail.height);
    if (!Number.isFinite(height)) return null;
    return { type: message.type, detail: { height: Math.min(640, Math.max(80, Math.round(height))) } };
  }
  return { type: message.type, detail };
}

/** The origin of an address, or null when it is not an https one. */
export function originOf(src) {
  try {
    const url = new URL(src);
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

// ─── Receipts ───────────────────────────────────────────────────────────────

/**
 * The row the chat writes when something was done. A leaf asks for a receipt
 * and never writes one: the chat does, with the leaf's own stage, so a flower
 * cannot leave a receipt that reads as real.
 */
export function receiptOf(leaf, { action = '', summary = '' } = {}) {
  return {
    leaf: leaf.id,
    kind: leaf.kind,
    action: String(action).slice(0, 80),
    summary: String(summary).slice(0, 500),
    stage: leaf.stage,
    simulated: leaf.simulated === true,
  };
}
