/**
 * Pointer and wheel handling for the Atlas canvas: drag to pan, wheel or
 * pinch to zoom, click to select, double-click to open, hover to preview.
 * Keyboard handling lives in the tool (it knows what "open" means).
 */
import { panBy, zoomAt } from "./camera";
import type { AtlasRenderer } from "./renderer";

export interface InteractionHandlers {
  onSelect(i: number): void;
  onOpen(i: number): void;
  onHover(i: number): void;
  /** A click on empty space. */
  onBackground(): void;
  /** The camera moved (the tool repositions its labels). */
  onCamera(): void;
}

/** A pointer that moved less than this many CSS pixels between down and up was a click. */
const CLICK_SLOP = 4;

export function attachInteraction(canvas: HTMLCanvasElement, r: AtlasRenderer, h: InteractionHandlers): () => void {
  let down: { x: number; y: number; id: number } | null = null;
  let last = { x: 0, y: 0 };
  let dragged = false;
  let hover = -2;
  let hoverRaf = 0;
  let pending: { x: number; y: number } | null = null;

  const local = (e: { clientX: number; clientY: number }) => {
    const b = canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };

  const doHover = () => {
    hoverRaf = 0;
    if (!pending) return;
    const i = r.pick(pending.x, pending.y);
    pending = null;
    if (i !== hover) {
      hover = i;
      h.onHover(i);
    }
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const p = local(e);
    down = { x: p.x, y: p.y, id: e.pointerId };
    last = p;
    dragged = false;
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const p = local(e);
    if (down && e.pointerId === down.id) {
      if (!dragged && Math.hypot(p.x - down.x, p.y - down.y) > CLICK_SLOP) dragged = true;
      if (dragged) {
        r.setCamera(panBy(r.camera, p.x - last.x, p.y - last.y));
        h.onCamera();
      }
      last = p;
      return;
    }
    pending = p;
    if (!hoverRaf) hoverRaf = requestAnimationFrame(doHover);
  };
  const onUp = (e: PointerEvent) => {
    if (!down || e.pointerId !== down.id) return;
    const p = local(e);
    const was = dragged;
    down = null;
    dragged = false;
    canvas.releasePointerCapture?.(e.pointerId);
    if (was) return;
    const i = r.pick(p.x, p.y);
    if (i >= 0) h.onSelect(i);
    else h.onBackground();
  };
  const onLeave = () => {
    pending = null;
    if (hover !== -1) {
      hover = -1;
      h.onHover(-1);
    }
  };
  const onDouble = (e: MouseEvent) => {
    const p = local(e);
    const i = r.pick(p.x, p.y);
    if (i >= 0) h.onOpen(i);
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = local(e);
    const unit = e.deltaMode === 1 ? 16 : 1;
    const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0016));
    const { w, h: hh } = r.size;
    r.setCamera(zoomAt(r.camera, w, hh, p.x, p.y, factor));
    h.onCamera();
  };

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("dblclick", onDouble);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    if (hoverRaf) cancelAnimationFrame(hoverRaf);
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onUp);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("dblclick", onDouble);
    canvas.removeEventListener("wheel", onWheel);
  };
}
