/**
 * The only coupling between the Sound drawer, Shoot mode, the Export sheet and
 * the Flipbook document store (Phase 22 F5). F4 owns the real store; the
 * architect rewires `useFlipDoc` to it at integration. Until then a minimal
 * local store backs it (`setFlipDoc` seeds it, for the shell and tests).
 */
import { create } from "zustand";
import type { DocSnapshot, FlipDoc, FlipView } from "@/flipbook/types";
import { editDoc } from "../actions";
import { useFlipbook } from "../store";

export interface FlipDocAccess {
  doc: FlipDoc | null;
  /** Replaces the document as one undo step named `label`. */
  edit(next: FlipDoc, label: string): void;
  /** The current frame (index into `doc.frames`). */
  currentFrame: number;
}

interface LocalStore {
  doc: FlipDoc | null;
  currentFrame: number;
  edits: Array<{ label: string }>;
  set(doc: FlipDoc | null, currentFrame?: number): void;
  edit(next: FlipDoc, label: string): void;
}

export const useLocalFlipDoc = create<LocalStore>((set) => ({
  doc: null,
  currentFrame: 0,
  edits: [],
  set: (doc, currentFrame = 0) => set({ doc, currentFrame, edits: [] }),
  edit: (next, label) =>
    set((s) => ({ doc: next, edits: [...s.edits, { label }] })),
}));

/** Seeds the local store. */
export function setFlipDoc(doc: FlipDoc | null, currentFrame = 0): void {
  useLocalFlipDoc.getState().set(doc, currentFrame);
}

/**
 * The studio's document when a flipbook is open (F4's store, edits go through
 * its history and autosave), else the local store (tests, previews).
 */
export function useFlipDoc(): FlipDocAccess {
  const studioId = useFlipbook((s) => s.id);
  const studioDoc = useFlipbook((s) => s.doc);
  const studioFrame = useFlipbook((s) => s.frameIndex);
  const doc = useLocalFlipDoc((s) => s.doc);
  const currentFrame = useLocalFlipDoc((s) => s.currentFrame);
  const edit = useLocalFlipDoc((s) => s.edit);
  if (studioId && studioDoc)
    return { doc: studioDoc, edit: studioEdit, currentFrame: studioFrame };
  return { doc, edit, currentFrame };
}

/** Sound/Shoot/Export edits touch the sounds, cues, music and view: one undo step. */
function studioEdit(next: FlipDoc): void {
  editDoc((cur) => {
    const p: Partial<DocSnapshot> & { view?: string } = {
      sounds: next.sounds,
      cues: next.cues,
      music: next.music ?? null,
    };
    if (next.view !== cur.view) p.view = next.view;
    return p;
  });
}

// ── helpers over the opaque `doc.view` JSON (the frontend's own settings) ───

/** `doc.view` as an object (empty when blank or broken). Unknown keys are kept. */
export function parseView(
  doc: FlipDoc,
): Partial<FlipView> & Record<string, unknown> {
  if (!doc.view) return {};
  try {
    const v: unknown = JSON.parse(doc.view);
    return v && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function withView(
  doc: FlipDoc,
  patch: Record<string, unknown>,
): FlipDoc {
  return { ...doc, view: JSON.stringify({ ...parseView(doc), ...patch }) };
}
