// Types for chat-core.mjs. The logic is plain JS so `node --test` can run it
// with nothing installed; this file is what the page type-checks against.

export type Stage = 'bud' | 'flower' | 'fruit' | 'ripe';
export type LeafKind = 'query' | 'action' | 'screen';
export type LeafRender = 'a2ui' | 'element' | 'mcp-app' | 'external';

export interface Leaf {
  id: string;
  label: string;
  kind: LeafKind;
  render: LeafRender;
  stage: Stage;
  /** True for a flower: its receipts say so and the chat shows a test band. */
  simulated: boolean;
  tag: string | null;
  src: string | null;
  thresholds: { act: number; ask: number };
  budgetKb: number | null;
  examples: string[];
}

export interface Routed { leaf: string | null; p: number }
export type Decision = 'act' | 'ask' | 'none';

export interface CardRow { lead?: string; text: string; pill?: { text: string; tone: 'ok' | 'warn' | 'muted' } }
export interface Card {
  type: 'card';
  title: string;
  source?: string;
  rows?: CardRow[];
  note?: string;
  action?: { id: string; label: string };
  link?: { href: string; label: string };
}

/** A leaf that needs one sentence before it can answer. */
export interface Ask { type: 'ask'; text: string }
export type Reply = Card | Ask;

export type IslandEventType =
  | 'brotea:ready' | 'brotea:state' | 'brotea:result' | 'brotea:receipt' | 'brotea:error' | 'brotea:resize';
export interface IslandEvent { type: IslandEventType; detail: Record<string, unknown> }

export interface Receipt {
  leaf: string;
  kind: LeafKind;
  action: string;
  summary: string;
  stage: Stage;
  simulated: boolean;
}

export const STAGES: Stage[];
export const EVENTS: IslandEventType[];

export function leavesOf(lock: unknown, locale: string, fallback?: string): Leaf[];
export function wordsOf(text: string): string[];
export function route(text: string, leaves: Leaf[], skip?: { leaf: string; example: string } | null): Routed;
export function decide(routed: Routed, leaves: Leaf[]): Decision;
export function evaluate(leaves: Leaf[]): {
  total: number; correct: number; precision: number;
  misses: Array<{ leaf: string; example: string; got: string | null; p: number }>;
};
export function validateCard(card: unknown): string[];
export function validateReply(reply: unknown): string[];
export function safeHref(href: unknown): boolean;
export function islandEvent(message: unknown, origin?: string | null, expected?: string | null): IslandEvent | null;
export function originOf(src: string): string | null;
export function receiptOf(leaf: Leaf, done?: { action?: string; summary?: string }): Receipt;
