// chat.ts — what a leaf's module is, and what the chat hands it.
//
// A feature that declares a `chat` block with `render: "a2ui"` ships one
// module at `src/chat/<feature>.ts`. The chat loads it the first time the leaf
// is asked for and never before, so a leaf nobody uses costs nothing.
//
//   import type { LeafModule } from '../lib/chat';
//   const visits: LeafModule = {
//     async open(ctx) { return { type: 'card', title: ctx.t('chat.visits.title'), rows: [...] }; },
//   };
//   export default visits;
//
// A leaf answers with data and the chat paints it: it has no way to send
// markup, a colour or a second button (the card catalog is closed, see
// `validateCard` in chat-core.mjs). And it never writes its own receipt. It
// returns what was done; the chat writes the row, with the leaf's stage on it.
//
// An `element` leaf uses the same file to define its custom element: the chat
// loads the module and then mounts the tag the manifest names.
import type { BroteaUser } from './auth';
import type { Leaf, Reply } from './chat-core.mjs';

/** How the chat came to this leaf. */
export type Via =
  /** The router recognised one of the leaf's sentences. */
  | 'router'
  /** Nothing matched, and this is the leaf the chat falls back on. */
  | 'fallback'
  /** The leaf asked a question and this is the answer. */
  | 'answer';

export interface LeafContext {
  leaf: Leaf;
  locale: string;
  /** What the person typed, as typed. */
  text: string;
  via: Via;
  user: BroteaUser;
  /** The app's `chat.*` copy in the reader's language. */
  t(key: string, vars?: Record<string, string | number>): string;
}

export interface LeafModule {
  /**
   * May this person use the leaf? A courtesy, so nobody is shown a button that
   * will refuse them: the collection rules are what actually decides.
   */
  allowed?(ctx: LeafContext): boolean;
  /**
   * What an `a2ui` leaf must have. A query answers with its summary. An action
   * answers with the preview of what would happen, which is its dry run:
   * nothing may change here. An `element` leaf has no `open`: its module
   * defines the custom element and the chat mounts it.
   */
  open?(ctx: LeafContext): Promise<Reply> | Reply;
  /** Do the card's one action, and say what was done. Never writes the receipt. */
  act?(ctx: LeafContext, action: string): Promise<{ summary: string }>;
}
