/**
 * The Desk's drawing logic, with no React and no DOM: pen, eraser, line, fill,
 * select (with a floating selection), stamp and eyedropper work on the ink
 * bitmaps through the engine adapter and report finished edits as history
 * patches. The Desk component only turns pointer events into `Point`s.
 *
 * Strokes draw straight into the active layer's cached bitmap; each stroke is
 * one `InkPatch` (its bounding box, before and after), pushed at pointer-up.
 */
import { patternOn } from "@/flipbook/ink/patterns";
import type { InkStore, Point, Rect, Selection } from "@/flipbook/api";
import type { FlipDoc, FlipView, InkBitmap, InkPatch, LayerId, ToolId } from "@/flipbook/types";
import { engine as defaultEngine, type FlipEngine } from "./engine";
import { snapLine } from "./doc";
import type { SelectMode } from "./store";

export interface DeskHost {
  doc(): FlipDoc | null;
  view(): FlipView;
  frameIndex(): number;
  store(): InkStore | null;
  selectMode(): SelectMode;
  /** The stamp to place (indexes 0/1 take the current ink, user stamps keep their own). */
  stamp(): { bmp: InkBitmap; user: boolean } | null;
  /** The reel's selected range. */
  range(): { from: number; to: number };
  setInk(index: number): void;
  /** Records finished ink edits (one history step). */
  commit(patches: InkPatch[]): void;
  /** Repaints the Desk from the cache. */
  redraw(): void;
  /** A region of a layer bitmap changed (the compositor's dirty upload). */
  changed(frame: string, layer: LayerId, bmp: InkBitmap, r: Rect): void;
  hint(msg: string): void;
  /** True while a selection is floating (the selection bar shows). */
  selection(has: boolean): void;
}

export interface PointerMods {
  alt?: boolean;
  shift?: boolean;
}

/** What the Desk draws over the picture while a selection is made or floating. */
export type Overlay = { kind: "rect"; r: Rect } | { kind: "lasso"; pts: Point[] } | { kind: "float"; r: Rect } | null;

interface Float {
  frame: string;
  layer: LayerId;
  bmp: InkBitmap;
  /** The layer before the selection was lifted. */
  orig: Uint8Array;
  /** The layer with the selection lifted and nothing floating. */
  base: Uint8Array;
  sel: Selection | null;
  dirty: Rect | null;
}

type Gesture =
  | { kind: "stroke"; frame: string; layer: LayerId; bmp: InkBitmap; snap: InkBitmap; last: Point; dirty: Rect | null; erase: boolean; smooth: ReturnType<typeof createSteady> }
  | { kind: "line"; frame: string; layer: LayerId; bmp: InkBitmap; snap: InkBitmap; start: Point; dirty: Rect | null }
  | { kind: "area"; start: Point; pts: Point[]; cur: Point }
  | { kind: "drag"; start: Point; ox: number; oy: number };

/** A lagged spring (Paint+'s "streamline" idea): 0 follows the pointer exactly, 10 trails it a long way. */
export function createSteady(amount: number) {
  const k = amount <= 0 ? 1 : 1 / (1 + amount * 0.7);
  let sx = 0;
  let sy = 0;
  return {
    start(p: Point): Point {
      sx = p.x;
      sy = p.y;
      return p;
    },
    next(p: Point): Point {
      sx += (p.x - sx) * k;
      sy += (p.y - sy) * k;
      return { x: sx, y: sy, ...(p.pressure !== undefined ? { pressure: p.pressure } : {}) };
    },
  };
}

const union = (a: Rect | null, b: Rect | null | undefined): Rect | null => {
  if (!b || b.w === 0) return a;
  if (!a) return b;
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  return { x: x0, y: y0, w: Math.max(a.x + a.w, b.x + b.w) - x0, h: Math.max(a.y + a.h, b.y + b.h) - y0 };
};

export interface DeskController {
  down(p: Point, m?: PointerMods): void;
  move(p: Point, m?: PointerMods): void;
  up(m?: PointerMods): void;
  /** Esc: cancels a gesture or a floating selection. */
  cancel(): void;
  /** Enter, a tool switch or a frame change: puts a floating selection down. */
  commitSelection(): void;
  readonly active: boolean;
  hasSelection(): boolean;
  overlay(): Overlay;
  flip(axis: "h" | "v"): void;
  rotate(degrees: number): void;
  scale(factor: number): void;
  deleteSelection(): void;
  copyToNextFrame(): Promise<void>;
  pasteOntoRange(): Promise<void>;
  /** The selected pixels as a stamp bitmap (a copy), or null. */
  selectionBitmap(): InkBitmap | null;
}

export function createDeskController(host: DeskHost, eng: FlipEngine = defaultEngine): DeskController {
  const ops = eng.selectOps();
  let g: Gesture | null = null;
  let fl: Float | null = null;
  let eyedrop = false;

  const target = (): { frame: string; layer: LayerId; bmp: InkBitmap } | null => {
    const doc = host.doc();
    const store = host.store();
    if (!doc || !store) return null;
    const fr = doc.frames[host.frameIndex()];
    if (!fr) return null;
    const layerId = host.view().layer;
    const layer = doc.layers.find((l) => l.id === layerId);
    if (!layer) return null;
    if (layer.locked) {
      host.hint(`${layer.name} is locked`);
      return null;
    }
    if (layer.hidden) {
      host.hint(`${layer.name} is hidden`);
      return null;
    }
    const bmp = store.peek(fr.id, layerId);
    if (!bmp) {
      void store.get(fr.id, layerId).then(() => host.redraw());
      host.hint("Loading this frame…");
      return null;
    }
    return { frame: fr.id, layer: layerId, bmp };
  };

  const clone = (b: InkBitmap): InkBitmap => ({ w: b.w, h: b.h, data: b.data.slice() });

  const patchOf = (frame: string, layer: LayerId, bmp: InkBitmap, before: Uint8Array | InkBitmap, r: Rect | null): InkPatch | null => {
    if (!r || r.w === 0 || r.h === 0) return null;
    const src = before instanceof Uint8Array ? { w: bmp.w, h: bmp.h, data: before } : before;
    const b = eng.readRect(src, r);
    const a = eng.readRect(bmp, r);
    let same = true;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        same = false;
        break;
      }
    }
    return same ? null : eng.patchFor(frame, layer, r, b, a);
  };

  const pick = (p: Point): void => {
    const doc = host.doc();
    const store = host.store();
    if (!doc || !store) return;
    const fr = doc.frames[host.frameIndex()];
    if (!fr) return;
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    for (const l of [...doc.layers].reverse()) {
      if (l.hidden) continue;
      const bmp = store.peek(fr.id, l.id);
      if (!bmp || x < 0 || y < 0 || x >= bmp.w || y >= bmp.h) continue;
      const v = bmp.data[y * bmp.w + x] as number;
      if (v > 0) return host.setInk(v);
    }
  };

  const tip = () => host.view().tip;
  const ink = () => host.view().ink;

  // ---- floating selection ----
  const paintFloat = (): void => {
    if (!fl) return;
    fl.bmp.data.set(fl.base);
    let r: Rect | null = null;
    if (fl.sel) r = ops.stamp(fl.bmp, fl.sel);
    const area = union(fl.dirty, r);
    fl.dirty = area;
    if (area) host.changed(fl.frame, fl.layer, fl.bmp, area);
    host.redraw();
  };

  const finishFloat = (): InkPatch[] => {
    if (!fl) return [];
    const f = fl;
    fl = null;
    host.selection(false);
    const p = patchOf(f.frame, f.layer, f.bmp, f.orig, f.dirty);
    host.redraw();
    return p ? [p] : [];
  };

  const inFloat = (p: Point): boolean => {
    const s = fl?.sel;
    if (!s) return false;
    return p.x >= s.x && p.y >= s.y && p.x < s.x + s.bmp.w && p.y < s.y + s.bmp.h;
  };

  const areaRect = (a: { start: Point; cur: Point }): Rect => {
    const x0 = Math.floor(Math.min(a.start.x, a.cur.x));
    const y0 = Math.floor(Math.min(a.start.y, a.cur.y));
    return { x: x0, y: y0, w: Math.floor(Math.abs(a.cur.x - a.start.x)) + 1, h: Math.floor(Math.abs(a.cur.y - a.start.y)) + 1 };
  };

  const startArea = (p: Point): void => {
    g = { kind: "area", start: p, pts: [p], cur: p };
    host.redraw();
  };

  const liftArea = (a: Extract<Gesture, { kind: "area" }>): void => {
    const t = target();
    if (!t) return;
    const orig = t.bmp.data.slice();
    const lasso = host.selectMode() === "lasso";
    const sel = ops.lift(t.bmp, lasso ? a.pts : areaRect(a), false);
    if (!sel) return;
    fl = { frame: t.frame, layer: t.layer, bmp: t.bmp, orig, base: t.bmp.data.slice(), sel, dirty: { x: sel.x, y: sel.y, w: sel.bmp.w, h: sel.bmp.h } };
    host.selection(true);
    paintFloat();
  };

  const ctl: DeskController = {
    get active() {
      return g !== null;
    },
    hasSelection: () => fl?.sel != null,
    overlay() {
      if (g?.kind === "area") return host.selectMode() === "lasso" ? { kind: "lasso", pts: g.pts } : { kind: "rect", r: areaRect(g) };
      const s = fl?.sel;
      return s ? { kind: "float", r: { x: s.x, y: s.y, w: s.bmp.w, h: s.bmp.h } } : null;
    },

    down(p, m = {}) {
      if (g) return;
      const tool: ToolId = host.view().tool;
      if (tool === "hand") return;
      if (fl && tool !== "select") host.commit(finishFloat());
      if (tool === "eyedropper" || (m.alt && tool !== "select")) {
        eyedrop = true;
        pick(p);
        return;
      }
      if (tool === "select") {
        if (fl && inFloat(p)) {
          if (m.alt && fl) fl.base = fl.bmp.data.slice(); // Alt-drag leaves a copy behind
          g = { kind: "drag", start: p, ox: fl?.sel?.x ?? 0, oy: fl?.sel?.y ?? 0 };
          return;
        }
        if (fl) host.commit(finishFloat());
        startArea(p);
        return;
      }
      const t = target();
      if (!t) return;
      if (tool === "pen" || tool === "eraser") {
        const smooth = createSteady(host.view().steady);
        const p0 = smooth.start(p);
        const snap = clone(t.bmp);
        const r = eng.drawSegment(t.bmp, p0, p0, tip(), ink(), tool === "eraser" ? "eraser" : "pen");
        g = { kind: "stroke", frame: t.frame, layer: t.layer, bmp: t.bmp, snap, last: p0, dirty: union(null, r), erase: tool === "eraser", smooth };
        host.changed(t.frame, t.layer, t.bmp, r);
        host.redraw();
      } else if (tool === "line") {
        g = { kind: "line", frame: t.frame, layer: t.layer, bmp: t.bmp, snap: clone(t.bmp), start: p, dirty: null };
      } else if (tool === "fill") {
        const doc = host.doc();
        const store = host.store();
        if (!doc || !store) return;
        const fr = doc.frames[host.frameIndex()];
        if (!fr) return;
        const walls: InkBitmap[] = [];
        if (host.view().fillSees === "all") {
          for (const l of doc.layers) {
            if (l.hidden || l.id === t.layer) continue;
            const b = store.peek(fr.id, l.id);
            if (b) walls.push(b);
          }
        }
        const snap = t.bmp.data.slice();
        const r = eng.floodFill(t.bmp, [t.bmp, ...walls], Math.floor(p.x), Math.floor(p.y), ink(), tip().pattern);
        if (r) {
          const patch = patchOf(t.frame, t.layer, t.bmp, snap, r);
          host.changed(t.frame, t.layer, t.bmp, r);
          if (patch) host.commit([patch]);
          host.redraw();
        }
      } else if (tool === "stamp") {
        const st = host.stamp();
        if (!st) return;
        const snap = t.bmp.data.slice();
        const ox = Math.floor(p.x) - Math.floor(st.bmp.w / 2);
        const oy = Math.floor(p.y) - Math.floor(st.bmp.h / 2);
        let r: Rect | null = null;
        for (let y = 0; y < st.bmp.h; y++) {
          for (let x = 0; x < st.bmp.w; x++) {
            const v = st.bmp.data[y * st.bmp.w + x] as number;
            const dx = ox + x;
            const dy = oy + y;
            if (v === 0 || dx < 0 || dy < 0 || dx >= t.bmp.w || dy >= t.bmp.h) continue;
            if (!st.user && !patternOn(tip().pattern, dx, dy)) continue;
            t.bmp.data[dy * t.bmp.w + dx] = st.user ? v : ink();
            r = union(r, { x: dx, y: dy, w: 1, h: 1 });
          }
        }
        if (r) {
          const patch = patchOf(t.frame, t.layer, t.bmp, snap, r);
          host.changed(t.frame, t.layer, t.bmp, r);
          if (patch) host.commit([patch]);
          host.redraw();
        }
      }
    },

    move(p, m = {}) {
      if (eyedrop) return;
      if (!g) return;
      if (g.kind === "stroke") {
        const q = g.smooth.next(p);
        const r = eng.drawSegment(g.bmp, g.last, q, tip(), ink(), g.erase ? "eraser" : "pen");
        g.last = q;
        g.dirty = union(g.dirty, r);
        host.changed(g.frame, g.layer, g.bmp, r);
        host.redraw();
      } else if (g.kind === "line") {
        if (g.dirty) {
          eng.writeRect(g.bmp, g.dirty, eng.readRect(g.snap, g.dirty));
          host.changed(g.frame, g.layer, g.bmp, g.dirty);
        }
        const end = m.shift ? snapLine(g.start, p) : p;
        g.dirty = eng.drawSegment(g.bmp, g.start, end, tip(), ink(), "pen");
        host.changed(g.frame, g.layer, g.bmp, g.dirty);
        host.redraw();
      } else if (g.kind === "area") {
        g.cur = p;
        g.pts.push(p);
        host.redraw();
      } else if (g.kind === "drag" && fl?.sel) {
        fl.sel = { ...fl.sel, x: g.ox + Math.round(p.x - g.start.x), y: g.oy + Math.round(p.y - g.start.y) };
        paintFloat();
      }
    },

    up() {
      if (eyedrop) {
        eyedrop = false;
        return;
      }
      const cur = g;
      g = null;
      if (!cur) return;
      if (cur.kind === "stroke") {
        // Catch up to the pointer the spring was still trailing.
        const r = eng.drawSegment(cur.bmp, cur.last, cur.last, tip(), ink(), cur.erase ? "eraser" : "pen");
        cur.dirty = union(cur.dirty, r);
        const patch = patchOf(cur.frame, cur.layer, cur.bmp, cur.snap, cur.dirty);
        if (patch) host.commit([patch]);
        host.redraw();
      } else if (cur.kind === "line") {
        const patch = patchOf(cur.frame, cur.layer, cur.bmp, cur.snap, cur.dirty);
        if (patch) host.commit([patch]);
      } else if (cur.kind === "area") {
        liftArea(cur);
        host.redraw();
      }
    },

    cancel() {
      if (g) {
        const cur = g;
        g = null;
        if (cur.kind === "stroke" || cur.kind === "line") {
          if (cur.dirty) {
            eng.writeRect(cur.bmp, cur.dirty, eng.readRect(cur.snap, cur.dirty));
            host.changed(cur.frame, cur.layer, cur.bmp, cur.dirty);
          }
        }
        host.redraw();
        return;
      }
      if (fl) {
        const f = fl;
        fl = null;
        f.bmp.data.set(f.orig);
        host.selection(false);
        if (f.dirty) host.changed(f.frame, f.layer, f.bmp, f.dirty);
        host.redraw();
      }
    },

    commitSelection() {
      if (g?.kind === "area") g = null;
      if (fl) host.commit(finishFloat());
    },

    flip(axis) {
      if (!fl?.sel) return;
      fl.sel = ops.flip(fl.sel, axis);
      paintFloat();
    },
    rotate(deg) {
      if (!fl?.sel) return;
      fl.sel = ops.rotate(fl.sel, deg);
      paintFloat();
    },
    scale(f) {
      if (!fl?.sel) return;
      fl.sel = ops.scale(fl.sel, f, f);
      paintFloat();
    },
    deleteSelection() {
      if (!fl) return;
      fl.sel = null;
      paintFloat();
      host.commit(finishFloat());
    },
    selectionBitmap() {
      return fl?.sel ? clone(fl.sel.bmp) : null;
    },

    async copyToNextFrame() {
      await pasteInto(1);
    },
    async pasteOntoRange() {
      await pasteInto(0);
    },
  };

  /** Puts the floating selection down and stamps a copy on the next frame (n = 1) or on the whole reel range (0). */
  async function pasteInto(mode: 0 | 1): Promise<void> {
    const f = fl;
    const doc = host.doc();
    const store = host.store();
    if (!f?.sel || !doc || !store) return;
    const sel = f.sel;
    const cur = host.frameIndex();
    let targets: number[];
    if (mode === 1) {
      if (cur + 1 >= doc.frames.length) {
        host.hint("There's no next frame");
        return;
      }
      targets = [cur + 1];
    } else {
      const r = host.range();
      targets = [];
      for (let i = r.from; i <= r.to; i++) if (i !== cur) targets.push(i);
    }
    const patches = finishFloat();
    for (const i of targets) {
      const fr = doc.frames[i];
      if (!fr) continue;
      const bmp = await store.get(fr.id, f.layer);
      const before = bmp.data.slice();
      const r = ops.stamp(bmp, sel);
      const p = patchOf(fr.id, f.layer, bmp, before, r);
      if (p) {
        patches.push(p);
        host.changed(fr.id, f.layer, bmp, r);
      }
    }
    host.commit(patches);
    host.redraw();
  }

  return ctl;
}
