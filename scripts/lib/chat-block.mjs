// chat-block.mjs — the `chat` block of a brick's manifest, schema 2.
//
// A feature installed with `brotea add` exists for the project's chat only if
// its manifest declares a `chat` block. The chat does not invent buttons: it
// reads this block, from the lockfile the composer writes. So the block is a
// contract, and a contract is validated where it is written — here, by the
// composer, before any app carries it (gate G-chat-1 of the owner's proposal,
// docs/chat-contract.md).
//
//   "stage": "fruit",                      // bud | flower | fruit | ripe
//   "chat": {
//     "schema": 2,
//     "label": { "es": "Mensajería", "en": "Messaging" },
//     "kind": "action",                    // query | action | screen
//     "render": "a2ui",                    // a2ui | element | mcp-app | external
//     "tag": "brotea-messaging",           // element only
//     "src": "https://…/embed/messaging",  // mcp-app, and optional for external
//     "sizes": ["compact", "sheet"],
//     "requires": ["consent", "stage>=fruit"],
//     "dryRun": true,                      // mandatory when kind is action
//     "thresholds": { "act": 0.90, "ask": 0.60 },
//     "receipt": "chassis",
//     "budgetKb": 150,
//     "examples": { "es": ["avísale a Marta de la visita"] }
//   }
//
// The names are English, like every identifier in the tree. The owner's
// proposal calls the four stages yema, flor, fruto and maduro: that is the
// Spanish copy of the same four values (the `chat.stage.*` keys of the brick).
//
// Pure: no I/O, so the composer, the tests and a future doctor all ask the
// same function.

/** Maturity, in order. The factory sets it; a brick does not promote itself. */
export const STAGES = ['bud', 'flower', 'fruit', 'ripe'];
export const KINDS = ['query', 'action', 'screen'];
export const RENDERS = ['a2ui', 'element', 'mcp-app', 'external'];
export const SIZES = ['compact', 'sheet'];
/** The languages every app ships: a leaf with no label in one of them is a blank button. */
export const REQUIRED_LOCALES = ['es', 'en'];
/** G-chat-4: what the router is evaluated on before a leaf may bear fruit. */
export const MIN_EXAMPLES_AT_FRUIT = 10;

const CHAT_KEYS = new Set([
  'schema', 'label', 'kind', 'render', 'tag', 'src', 'sizes', 'requires', 'dryRun',
  'thresholds', 'receipt', 'budgetKb', 'examples',
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';

/** True when `stage` is `min` or later. An unknown stage is never late enough. */
export function stageAtLeast(stage, min) {
  const a = STAGES.indexOf(stage);
  const b = STAGES.indexOf(min);
  return a >= 0 && b >= 0 && a >= b;
}

/** `consent`, or `stage>=<stage>`: the two things a leaf may require today. */
export function parseRequirement(entry) {
  if (entry === 'consent') return { kind: 'consent' };
  const m = /^stage>=([a-z]+)$/.exec(String(entry));
  if (m && STAGES.includes(m[1])) return { kind: 'stage', min: m[1] };
  return null;
}

/**
 * Everything wrong with a manifest's `stage` and `chat`, as sentences; empty
 * when they are sound. `stage` and `chat` come together or not at all: a stage
 * with no leaf says nothing, and a leaf with no stage has no state to show.
 */
export function validateChat({ stage, chat }) {
  const errors = [];
  if (chat === undefined && stage === undefined) return errors;
  if (chat === undefined) return ["'stage' without a 'chat' block: the stage is the leaf's, and there is no leaf"];
  if (!STAGES.includes(stage)) {
    errors.push(`'stage' must be one of ${STAGES.join(', ')} when the brick declares a chat block (got ${JSON.stringify(stage)})`);
  }
  if (!isObject(chat)) return [...errors, "'chat' must be an object"];

  const unknown = Object.keys(chat).filter((k) => !CHAT_KEYS.has(k));
  if (unknown.length) errors.push(`chat: unknown key(s) ${unknown.join(', ')} — the block is a closed set: ${[...CHAT_KEYS].join(', ')}`);
  if (chat.schema !== 2) errors.push(`chat.schema must be 2 (got ${JSON.stringify(chat.schema)})`);

  if (!isObject(chat.label)) errors.push('chat.label must be { "<locale>": "<name>" }');
  else {
    for (const locale of REQUIRED_LOCALES) {
      if (!isText(chat.label[locale])) errors.push(`chat.label.${locale} is missing: every app ships ${REQUIRED_LOCALES.join(' and ')}`);
    }
  }

  if (!KINDS.includes(chat.kind)) errors.push(`chat.kind must be one of ${KINDS.join(', ')} (got ${JSON.stringify(chat.kind)})`);
  if (!RENDERS.includes(chat.render)) errors.push(`chat.render must be one of ${RENDERS.join(', ')} (got ${JSON.stringify(chat.render)})`);

  // A custom element needs a hyphen in its name or the browser refuses it.
  if (chat.render === 'element') {
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(chat.tag ?? '')) errors.push('chat.tag must name a custom element (lower case, with a hyphen) when render is element');
  } else if (chat.tag !== undefined) errors.push('chat.tag only belongs to render: element');

  if (chat.render === 'mcp-app' && chat.src === undefined) errors.push('chat.src is required when render is mcp-app');
  if (chat.src !== undefined) {
    if (chat.render !== 'mcp-app' && chat.render !== 'external') errors.push('chat.src only belongs to render: mcp-app or external');
    else if (!/^https:\/\/[^\s/]+\S*$/.test(chat.src)) errors.push('chat.src must be an https URL');
  }

  if (chat.sizes !== undefined) {
    const ok = Array.isArray(chat.sizes) && chat.sizes.length > 0 && chat.sizes.every((s) => SIZES.includes(s));
    if (!ok) errors.push(`chat.sizes must be a non-empty list of ${SIZES.join(', ')}`);
  }

  if (chat.requires !== undefined) {
    if (!Array.isArray(chat.requires)) errors.push('chat.requires must be a list');
    else {
      for (const r of chat.requires) {
        if (!parseRequirement(r)) errors.push(`chat.requires: ${JSON.stringify(r)} is not 'consent' or 'stage>=<${STAGES.join('|')}>'`);
      }
    }
  }

  // An action with no dry run is a button that acts the first time it is read.
  if (chat.kind === 'action' && chat.dryRun !== true) errors.push('chat.dryRun must be true when kind is action');
  if (chat.dryRun !== undefined && typeof chat.dryRun !== 'boolean') errors.push('chat.dryRun must be true or false');

  const th = chat.thresholds;
  const unit = (v) => typeof v === 'number' && v > 0 && v <= 1;
  if (!isObject(th) || !unit(th.act) || !unit(th.ask)) errors.push('chat.thresholds must be { "act": 0–1, "ask": 0–1 }');
  else if (th.ask > th.act) errors.push('chat.thresholds.ask cannot be above act: the chat would act before it asks');

  // The chassis writes the ledger. A feature asks for a receipt; it never writes one.
  if (chat.receipt !== 'chassis') errors.push("chat.receipt must be 'chassis'");

  const islands = chat.render === 'element' || chat.render === 'mcp-app';
  if (chat.budgetKb === undefined) {
    if (islands) errors.push(`chat.budgetKb is required when render is ${chat.render}: an island has a weight`);
  } else if (!(typeof chat.budgetKb === 'number' && chat.budgetKb > 0)) errors.push('chat.budgetKb must be a positive number');

  if (!isObject(chat.examples)) errors.push('chat.examples must be { "<locale>": ["what somebody would type", …] }');
  else {
    for (const [locale, list] of Object.entries(chat.examples)) {
      if (!Array.isArray(list) || !list.every(isText)) errors.push(`chat.examples.${locale} must be a list of sentences`);
    }
    const es = Array.isArray(chat.examples.es) ? chat.examples.es.filter(isText) : [];
    if (es.length === 0) errors.push('chat.examples.es needs at least one sentence: it is what the router learns the leaf from');
    else if (stageAtLeast(stage, 'fruit') && es.length < MIN_EXAMPLES_AT_FRUIT) {
      errors.push(`chat.examples.es has ${es.length} sentences and stage ${stage} needs ${MIN_EXAMPLES_AT_FRUIT}: the router is evaluated on them before a leaf bears fruit`);
    }
  }
  return errors;
}

/**
 * What the composer records in the lockfile for a brick that has a leaf:
 * `{ stage, chat }`, or `{}` for a brick the chat does not know.
 */
export function lockEntry(manifest) {
  return manifest.chat === undefined ? {} : { stage: manifest.stage, chat: manifest.chat };
}

/**
 * The features a new project is created with, from the catalog's own state:
 * sign-in and the project chat once the chat's leaf bears fruit, the landing
 * with its form until then (decision D-0055). `stageOfChat` is the `stage` of
 * the chat brick in the catalog, or undefined when the catalog has none.
 */
export function defaultFeatures(stageOfChat) {
  return stageAtLeast(stageOfChat, 'fruit') ? ['auth', 'chat'] : ['landing'];
}
