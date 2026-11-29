/**
 * Everything that changes the open flipbook on the host: opening and closing,
 * frame operations, document edits, undo/redo and autosave. The studio's
 * components call these; a replica (the popped-out Stage) never does.
 *
 * Edits are recorded in the engine's history (`ink`, `frames` and `doc` ops)
 * and every change schedules the autosave (1.5 s), as SPEC §1.8 says.
 */
import { MAX_FRAMES, type DocSnapshot, type HistoryOp, type FlipDoc, type FlipFrame, type FlipLayer, type FlipView, type FrameSnapshot, type InkPatch, type LayerId } from "@/flipbook/types";
import type { Palette } from "@/flipbook/palettes";
import { FlipbookService } from "@/lib/api";
import { engine } from "./engine";
import {
  canAddFrames,
  copyFrameAfter,
  deleteRange,
  duplicateRange,
  moveRange,
  newFrameAfter,
  newId,
  normalizeDoc,
  pingPongRange,
  reverseRange,
  setHolds,
  touchFrame,
  type FrameResult,
} from "./doc";
import { clearPhotoCache, loadPhoto } from "./compose";
import { closeSession, getSession, openSession } from "./session";
import { selectedRange, useFlipbook } from "./store";
import { isStageReplica } from "./replica";

const S = () => useFlipbook.getState();

/** True in the Stage window (a replica never saves or edits). */
export const isReplica = (): boolean => isStageReplica();

function syncHistory(): void {
  const h = getSession()?.history;
  S().patch({ canUndo: h?.canUndo() ?? false, canRedo: h?.canRedo() ?? false });
}

let hintTimer: ReturnType<typeof setTimeout> | undefined;
/** A short message on the Desk ("Top is locked"), gone after 2 s. */
export function hint(msg: string): void {
  S().patch({ hint: msg });
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => S().patch({ hint: "" }), 2000);
}

// ── open, close, save ───────────────────────────────────────────────────────

export async function openFlipbook(id: string, name = ""): Promise<void> {
  const doc = normalizeDoc(await FlipbookService.Load(id));
  clearPhotoCache();
  S().open(id, doc, name);
  const ses = openSession(id, doc, (st) => S().patch({ saveStatus: st }));
  // Warm the first frame so the Desk draws at once.
  const f = doc.frames[0];
  if (f) await Promise.all(f.inked.map((l) => ses.store.get(f.id, l)));
}

export async function closeFlipbook(): Promise<void> {
  await flushNow().catch(() => undefined);
  await saveThumbs(true).catch(() => undefined);
  closeSession();
  S().close();
}

/** The document as it is saved: the view is serialised into `doc.view`. */
function snapshotDoc(): { doc: FlipDoc; name: string } | null {
  const s = S();
  return s.doc ? { doc: { ...s.doc, view: JSON.stringify(s.view) }, name: s.name } : null;
}

/** Schedules the autosave (1.5 s after the last change). */
export function persist(): void {
  if (isReplica()) return;
  const ses = getSession();
  const snap = snapshotDoc();
  if (!ses || !snap) return;
  ses.thumbsDirty = true;
  S().patch({ saveStatus: "saving" });
  ses.saver.schedule(structuredClone(snap.doc), snap.name);
}

/** Saves now (frame flips, Ctrl+S, before a pop-out or an export). */
export async function flushNow(): Promise<void> {
  if (isReplica()) return;
  const ses = getSession();
  const snap = snapshotDoc();
  if (!ses || !snap) return;
  try {
    await ses.saver.flush(structuredClone(snap.doc), snap.name);
  } finally {
    S().patch({ saveStatus: ses.saver.status });
  }
  void saveThumbs(false).catch(() => undefined);
}

/** Cover and reel thumbnails: at most once a minute, and on close. */
export async function saveThumbs(force: boolean): Promise<void> {
  const ses = getSession();
  const s = S();
  if (!ses || !s.doc || !ses.thumbsDirty) return;
  if (!force && Date.now() - ses.thumbsAt < 60_000) return;
  ses.thumbsAt = Date.now();
  ses.thumbsDirty = false;
  const id = s.id;
  const { thumb, reel } = await engine.renderThumbs(s.doc, ses.store, (p) => loadPhoto(id, p));
  if (thumb || reel) await FlipbookService.SaveThumbs(id, thumb, reel);
}

export async function renameFlipbook(name: string): Promise<void> {
  const n = name.trim();
  const s = S();
  if (!n || n === s.name) return;
  s.patch({ name: n });
  await FlipbookService.Rename(s.id, n);
}

// ── going to frames ─────────────────────────────────────────────────────────

/** Goes to a frame; `extend` keeps the anchor (Shift-click range). Saves when something is pending. */
export function goTo(index: number, extend = false): void {
  const s = S();
  const n = s.doc?.frames.length ?? 0;
  const i = Math.max(0, Math.min(index, Math.max(0, n - 1)));
  s.patch({ frameIndex: i, ...(extend ? {} : { anchor: i }) });
  if (!isReplica() && S().saveStatus !== "saved") void flushNow().catch(() => undefined);
}

// ── history ─────────────────────────────────────────────────────────────────

const frameSnap = (doc: FlipDoc, current: number): FrameSnapshot => ({ frames: doc.frames, cues: doc.cues, current });
const docSnap = (d: FlipDoc): DocSnapshot => ({ inks: d.inks, shown: d.shown, paper: d.paper, layers: d.layers, fps: d.fps, loop: d.loop, music: d.music ?? null, sounds: d.sounds, cues: d.cues });

async function applyOp(op: HistoryOp, dir: "undo" | "redo"): Promise<void> {
  const ses = getSession();
  const s = S();
  if (!ses || !s.doc) return;
  if (op.kind === "ink") {
    const patches = dir === "undo" ? [...op.patches].reverse() : op.patches;
    for (const p of patches) {
      const bmp = await ses.store.get(p.frame, p.layer);
      engine.writeRect(bmp, p, dir === "undo" ? p.before : p.after);
      ses.store.markDirty(p.frame, p.layer);
      if (S().doc?.frames.some((f) => f.id === p.frame)) S().patch({ doc: { ...S().doc!, frames: touchFrame(S().doc!.frames, p.frame, p.layer) } });
    }
    S().patch({ inkTick: S().inkTick + 1 });
  } else if (op.kind === "frames") {
    const snap = dir === "undo" ? op.before : op.after;
    const cur = Math.max(0, Math.min(snap.current, snap.frames.length - 1));
    S().patch({ doc: { ...s.doc, frames: snap.frames, cues: snap.cues }, docRev: s.docRev + 1, frameIndex: cur, anchor: cur });
  } else {
    const snap = dir === "undo" ? op.before : op.after;
    S().patch({ doc: { ...s.doc, ...snap }, docRev: s.docRev + 1 });
  }
}

export async function undo(): Promise<void> {
  if (isReplica()) return;
  const op = getSession()?.history.undo();
  if (op) await applyOp(op, "undo");
  syncHistory();
  persist();
}

export async function redo(): Promise<void> {
  if (isReplica()) return;
  const op = getSession()?.history.redo();
  if (op) await applyOp(op, "redo");
  syncHistory();
  persist();
}

/** Records a finished stroke (or any ink edit) as one history step and marks it for saving. */
export function commitInk(patches: InkPatch[]): void {
  const ses = getSession();
  const s = S();
  if (!ses || !s.doc || patches.length === 0) return;
  ses.history.push({ kind: "ink", patches });
  let frames = s.doc.frames;
  for (const p of patches) {
    ses.store.markDirty(p.frame, p.layer);
    frames = touchFrame(frames, p.frame, p.layer);
  }
  S().patch({ doc: { ...s.doc, frames } });
  syncHistory();
  persist();
}

// ── frame operations ────────────────────────────────────────────────────────

/** Runs a frame operation as one history step. `layers` limits which ink layers a copy carries. */
export async function editFrames(make: (frames: FlipFrame[], current: number) => FrameResult | null, layers?: readonly LayerId[]): Promise<boolean> {
  if (isReplica()) return false;
  const ses = getSession();
  const s0 = S();
  if (!ses || !s0.doc) return false;
  const r = make(s0.doc.frames, s0.frameIndex);
  if (!r) return false;
  if (r.frames.length > MAX_FRAMES) {
    hint(`${MAX_FRAMES} frames is the limit`);
    return false;
  }
  for (const c of r.copies) await ses.store.copy(c.from, c.to, layers);
  const s = S();
  const doc = s.doc;
  if (!doc) return false;
  const cues = doc.cues.filter((c) => r.frames.some((f) => f.id === c.frame));
  ses.history.push({ kind: "frames", before: frameSnap(doc, s.frameIndex), after: { frames: r.frames, cues, current: r.current } });
  S().patch({ doc: { ...doc, frames: r.frames, cues }, docRev: s.docRev + 1, frameIndex: r.current, anchor: r.current });
  syncHistory();
  persist();
  return true;
}

export function newFrame(): Promise<boolean> {
  const s = S();
  const mode = s.view.newFrame;
  if (!s.doc || !canAddFrames(s.doc.frames)) {
    hint(`${MAX_FRAMES} frames is the limit`);
    return Promise.resolve(false);
  }
  const all: LayerId[] = ["a", "b", "c"];
  if (mode === "blank") return editFrames((f, cur) => newFrameAfter(f, cur));
  return editFrames((f, cur) => copyFrameAfter(f, cur, mode === "copy" ? all : ["a"]), mode === "copy" ? all : ["a"]);
}

export function duplicateFrames(): Promise<boolean> {
  const s = S();
  const r = selectedRange(s);
  if (!s.doc || !canAddFrames(s.doc.frames, r.to - r.from + 1)) {
    hint(`${MAX_FRAMES} frames is the limit`);
    return Promise.resolve(false);
  }
  return editFrames((f) => duplicateRange(f, r));
}

export function deleteFrames(): Promise<boolean> {
  const r = selectedRange(S());
  return editFrames((f) => {
    const out = deleteRange(f, r);
    if (!out) hint("A flipbook keeps at least one frame");
    return out;
  });
}

export const moveFrames = (toIndex: number): Promise<boolean> => {
  const r = selectedRange(S());
  return editFrames((f) => moveRange(f, r, toIndex));
};
export const reverseFrames = (): Promise<boolean> => {
  const r = selectedRange(S());
  return editFrames((f) => reverseRange(f, r));
};
export const pingPongFrames = (): Promise<boolean> => {
  const s = S();
  const r = selectedRange(s);
  if (!s.doc || !canAddFrames(s.doc.frames, r.to - r.from + 1)) {
    hint(`${MAX_FRAMES} frames is the limit`);
    return Promise.resolve(false);
  }
  return editFrames((f) => pingPongRange(f, r));
};

/** Sets the hold (1..60 ticks) of the selected frames. */
export const setHold = (hold: number): Promise<boolean> => {
  const r = selectedRange(S());
  return editFrames((f, cur) => ({ frames: setHolds(f, r, hold), current: cur, copies: [] }));
};

/** Adds `delta` ticks to the current frame's hold and applies it to the selection. */
export function nudgeHold(delta: number): Promise<boolean> {
  const s = S();
  const cur = s.doc?.frames[s.frameIndex]?.hold ?? 1;
  return setHold(cur + delta);
}

export const setFramePaper = (color: string): Promise<boolean> => {
  const r = selectedRange(S());
  return editFrames((f, cur) => ({ frames: f.map((fr, i) => (i >= r.from && i <= r.to ? withoutKey({ ...fr, ...(color ? { paper: color } : {}) }, color ? null : "paper") : fr)), current: cur, copies: [] }));
};

function withoutKey(f: FlipFrame, key: "paper" | "photo" | "guide" | null): FlipFrame {
  if (!key) return f;
  const { [key]: _drop, ...rest } = f;
  void _drop;
  return rest as FlipFrame;
}

/** Frames cut or copied in the reel (their inks stay in the cache, so a paste after a cut still works). */
let frameClip: FlipFrame[] = [];
export const hasFrameClip = (): boolean => frameClip.length > 0;

export async function copyFrames(cut: boolean): Promise<void> {
  const s = S();
  if (!s.doc) return;
  const r = selectedRange(s);
  frameClip = s.doc.frames.slice(r.from, r.to + 1);
  if (cut) await deleteFrames();
}

export function pasteFrames(): Promise<boolean> {
  const clip = frameClip;
  const s = S();
  if (clip.length === 0 || !s.doc) return Promise.resolve(false);
  if (!canAddFrames(s.doc.frames, clip.length)) {
    hint(`${MAX_FRAMES} frames is the limit`);
    return Promise.resolve(false);
  }
  const after = selectedRange(s).to;
  return editFrames((frames) => {
    const copies = clip.map((f) => ({ from: f.id, to: newId() }));
    const made: FlipFrame[] = clip.map((f, i) => ({ ...f, id: (copies[i] as { to: string }).to, rev: 0, inked: [...f.inked] }));
    const out = [...frames];
    out.splice(after + 1, 0, ...made);
    return { frames: out, current: after + 1, copies };
  });
}

/** Drops the photo of frames whose photo couldn't be read. */
export function removeMissingPhotos(): Promise<boolean> {
  const missing = new Set(S().missingPhotos);
  S().patch({ missingPhotos: [] });
  return editFrames((f, cur) => ({
    frames: f.map((fr) => {
      let out = fr;
      if (fr.photo && missing.has(fr.photo)) out = withoutKey(out, "photo");
      if (fr.guide && missing.has(fr.guide)) out = withoutKey(out, "guide");
      return out;
    }),
    current: cur,
    copies: [],
  }));
}

// ── document edits ──────────────────────────────────────────────────────────

/** Edits inks, layers, paper, speed, loop… as one history step. */
export function editDoc(make: (d: FlipDoc) => Partial<DocSnapshot>): boolean {
  if (isReplica()) return false;
  const ses = getSession();
  const s = S();
  if (!ses || !s.doc) return false;
  const next = { ...s.doc, ...make(s.doc) };
  ses.history.push({ kind: "doc", before: docSnap(s.doc), after: docSnap(next) });
  S().patch({ doc: next, docRev: s.docRev + 1 });
  syncHistory();
  persist();
  return true;
}

export const setInkColor = (index: number, color: string): boolean => editDoc((d) => ({ inks: d.inks.map((c, i) => (i === index - 1 ? color : c)) }));
export const applyPalette = (p: Palette): boolean => editDoc(() => ({ inks: [...p.inks] }));
export const setShown = (n: 8 | 16): boolean => editDoc(() => ({ shown: n }));
export const setPaper = (color: string): boolean => editDoc(() => ({ paper: color }));
export const setFps = (fps: number): boolean => editDoc(() => ({ fps }));
export const setLoop = (loop: boolean): boolean => editDoc(() => ({ loop }));
export const setLayerProps = (id: LayerId, p: Partial<Pick<FlipLayer, "name" | "hidden" | "locked">>): boolean =>
  editDoc((d) => ({ layers: d.layers.map((l) => (l.id === id ? { ...l, ...p } : l)) }));

/** Clears a layer on this frame or on every frame, as one undoable step. */
export async function clearLayer(layer: LayerId, scope: "frame" | "all"): Promise<void> {
  const ses = getSession();
  const s = S();
  if (!ses || !s.doc || isReplica()) return;
  const frames = scope === "frame" ? [s.doc.frames[s.frameIndex]].filter((f): f is FlipFrame => !!f) : s.doc.frames;
  const patches: InkPatch[] = [];
  for (const f of frames) {
    if (!f.inked.includes(layer) && !ses.store.peek(f.id, layer)) continue;
    const bmp = await ses.store.get(f.id, layer);
    if (bmp.data.every((v) => v === 0)) continue;
    const rect = { x: 0, y: 0, w: bmp.w, h: bmp.h };
    patches.push(engine.patchFor(f.id, layer, rect, bmp.data.slice(), new Uint8Array(bmp.w * bmp.h)));
    bmp.data.fill(0);
  }
  commitInk(patches);
  S().patch({ inkTick: S().inkTick + 1 });
}

// ── photos as frames (Shoot captures and imports) ───────────────────────────

/** Inserts one frame per photo after the current frame (`as` "photo" is the paper, "guide" is a tracing guide). */
export function addPhotoFrames(photoIds: readonly string[], as: "photo" | "guide", hold = 1, after?: number): Promise<boolean> {
  if (photoIds.length === 0) return Promise.resolve(false);
  const s = S();
  if (!s.doc || !canAddFrames(s.doc.frames, photoIds.length)) {
    hint(`${MAX_FRAMES} frames is the limit`);
    return Promise.resolve(false);
  }
  return editFrames((frames, cur) => {
    const at = after ?? cur;
    const made: FlipFrame[] = photoIds.map((p) => ({ id: newId(), hold, [as]: p, inked: [], rev: 0 }) as FlipFrame);
    const out = [...frames];
    out.splice(at + 1, 0, ...made);
    return { frames: out, current: at + made.length, copies: [] };
  });
}

/** Shoot mode captured a photo: a frame after the current one with the chosen hold. */
export const captureFrame = (photoId: string): Promise<boolean> => addPhotoFrames([photoId], "photo", S().view.shoot.hold);

// ── view settings (tools, tip, onion, layout…): saved with the document, never in history ──

export function setView(patch: Partial<FlipView>): void {
  const s = S();
  s.patch({ view: { ...s.view, ...patch } });
  persist();
}

/** The user picks a layout: the 1.3:1 auto rule stops deciding. */
export function chooseLayout(layout: Exclude<FlipView["layout"], "popout">): void {
  S().patch({ layout, layoutChosen: true });
  setView({ layout });
}
