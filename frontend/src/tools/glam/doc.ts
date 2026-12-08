/**
 * What Glam keeps per photo (SPEC §7.2): the looks stacked on it, the Tweak result that replaces their merge, the
 * Amount and which faces get the look. Pure and immutable: every change returns a new document, so the store can
 * keep an undo history of plain values.
 */
import { applyAmount } from "@/glam/amount";
import { stackLooks, type Stacked } from "@/glam/merge";
import type { FacePick, GlamLook } from "@/glam/types";

export const MAX_STACK = 4;
export const MAX_AMOUNT = 1.5;

export interface PhotoDoc {
  /** 1..4 looks, later on top; empty = no look yet. */
  stack: GlamLook[];
  /** Tweak's result: the effective look when set ("Edited: <name>"). */
  edited: GlamLook | null;
  /** 0..1.5 */
  amount: number;
  pick: FacePick;
  /** Seeds per-face randomness in the passes. */
  seed: number;
}

export function emptyDoc(seed = 1): PhotoDoc {
  return { stack: [], edited: null, amount: 1, pick: { mode: "all", ids: [] }, seed };
}

/** A stable seed for a path (so a photo looks the same every time it is opened). */
export function seedFor(path: string): number {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100000;
}

const cache = new WeakMap<PhotoDoc, Stacked | null>();

/** The look the photo wears (stack merged, or the Tweak result) and which lists the stack had to trim. */
export function effectiveOf(doc: PhotoDoc): Stacked | null {
  if (cache.has(doc)) return cache.get(doc) ?? null;
  let out: Stacked | null = null;
  if (doc.stack.length > 0) {
    const merged = stackLooks(doc.stack);
    out = doc.edited ? { look: doc.edited, trimmed: merged.trimmed } : merged;
  }
  cache.set(doc, out);
  return out;
}

/** The look with the Amount applied (what the passes and exports get). */
export function amountLook(doc: PhotoDoc): GlamLook | null {
  const e = effectiveOf(doc);
  return e ? applyAmount(e.look, doc.amount) : null;
}

/** A name for the photo's look: "Kitty", "Kitty + Sakura", "Edited: Kitty". */
export function lookLabel(doc: PhotoDoc): string {
  if (doc.stack.length === 0) return "";
  const base = doc.stack.length === 1 ? (doc.stack[0] as GlamLook).name : doc.stack.map((l) => l.name).join(" + ");
  return doc.edited ? `Edited: ${base}` : base;
}

/** The look a click on a card chose: the top of the stack (what the carousel highlights). */
export function topLook(doc: PhotoDoc): GlamLook | null {
  return doc.stack[doc.stack.length - 1] ?? null;
}

export function applyLook(doc: PhotoDoc, look: GlamLook): PhotoDoc {
  return { ...doc, stack: [look], edited: null };
}

/** Adds a look on top; at 4 the oldest drops. A look already in the stack moves to the top. */
export function addToStack(doc: PhotoDoc, look: GlamLook): PhotoDoc {
  const rest = doc.stack.filter((l) => l.id !== look.id);
  const next = [...rest, look].slice(-MAX_STACK);
  return { ...doc, stack: next, edited: null };
}

export function removeFromStack(doc: PhotoDoc, index: number): PhotoDoc {
  if (index < 0 || index >= doc.stack.length) return doc;
  const stack = doc.stack.filter((_, i) => i !== index);
  return { ...doc, stack, edited: stack.length ? doc.edited : null };
}

export function moveInStack(doc: PhotoDoc, from: number, to: number): PhotoDoc {
  const n = doc.stack.length;
  if (from === to || from < 0 || to < 0 || from >= n || to >= n) return doc;
  const stack = [...doc.stack];
  const [item] = stack.splice(from, 1);
  stack.splice(to, 0, item as GlamLook);
  return { ...doc, stack, edited: null };
}

export function withAmount(doc: PhotoDoc, amount: number): PhotoDoc {
  const a = Math.min(MAX_AMOUNT, Math.max(0, amount));
  return a === doc.amount ? doc : { ...doc, amount: a };
}

export function withPick(doc: PhotoDoc, pick: FacePick): PhotoDoc {
  return { ...doc, pick };
}

/** Changes the effective look by hand (Tweak); the stack stays so Reset can return to it. */
export function tweak(doc: PhotoDoc, edit: (look: GlamLook) => GlamLook): PhotoDoc {
  const e = effectiveOf(doc);
  if (!e) return doc;
  return { ...doc, edited: edit(e.look) };
}

export function resetEdit(doc: PhotoDoc): PhotoDoc {
  return doc.edited ? { ...doc, edited: null } : doc;
}

/** The same look for another photo (keeps that photo's own seed). */
export function sameLookAs(from: PhotoDoc, to: PhotoDoc): PhotoDoc {
  return { ...to, stack: from.stack, edited: from.edited, amount: from.amount, pick: from.pick };
}

/** Undo history of a photo's document. */
export interface History {
  past: PhotoDoc[];
  future: PhotoDoc[];
}

export const NO_HISTORY: History = { past: [], future: [] };
const HISTORY_MAX = 60;

export function pushHistory(h: History, prev: PhotoDoc): History {
  return { past: [...h.past, prev].slice(-HISTORY_MAX), future: [] };
}

export function undoHistory(h: History, current: PhotoDoc): { history: History; doc: PhotoDoc } | null {
  const prev = h.past[h.past.length - 1];
  if (!prev) return null;
  return { doc: prev, history: { past: h.past.slice(0, -1), future: [current, ...h.future] } };
}

export function redoHistory(h: History, current: PhotoDoc): { history: History; doc: PhotoDoc } | null {
  const next = h.future[0];
  if (!next) return null;
  return { doc: next, history: { past: [...h.past, current], future: h.future.slice(1) } };
}

/** "all" | "largest" | "picked" with its ids, as the chips show it. */
export function pickLabel(pick: FacePick): string {
  if (pick.mode === "largest") return "Largest face";
  if (pick.mode === "picked") return pick.ids.length === 1 ? `Face ${(pick.ids[0] ?? 0) + 1}` : `${pick.ids.length} faces`;
  return "Everyone";
}

/** A fresh id for a saved look: "mine-<base36>". */
export function newMineId(): string {
  return `mine-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}
