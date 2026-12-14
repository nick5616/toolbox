/**
 * The hover peek of Elimination (docs/specs/picks-elimination.md §4.3): a big
 * look at the picture under the pointer, zoomed in where the pointer is, on the
 * half of the stage away from the card. Shift shows the whole picture; the
 * wheel (handled by the stage) changes the zoom. When that half is too narrow
 * the peek becomes a 2x lens inside the card instead (`peekFits`).
 */
import { useEffect, useState } from "react";
import { useAppWindow } from "@/desktop/window/context";
import { useWindowKey } from "@/lib/shortcuts";
import { useElementSize } from "@/lib/useElementSize";
import { baseName, faceView, type Item } from "./logic";
import { useLoupeImage, viewTransform } from "./ZoomPane";
import styles from "./Picks.module.css";

/** Space around the peek, in px (--space-2). */
export const PEEK_INSET = 8;
/** A peek narrower than this becomes the lens. */
/** Below this the stage half is too narrow for a useful peek (the card shows a lens instead). */
export const PEEK_MIN_WIDTH = 180;
export const PEEK_MIN_ZOOM = 1;
export const PEEK_MAX_ZOOM = 8;
export const PEEK_WHEEL_STEP = 1.25;

export interface PeekBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The half of the stage opposite the card (by its centre), inset, full height. */
export function peekPlacement(stageW: number, stageH: number, cardCx: number, inset = PEEK_INSET): PeekBox {
  const half = stageW / 2;
  const left = cardCx < half ? half + inset : inset;
  return { left, top: inset, width: Math.max(0, half - inset * 2), height: Math.max(0, stageH - inset * 2) };
}

/** Whether the peek has room; otherwise the card shows a lens. */
export function peekFits(box: PeekBox): boolean {
  return box.width >= PEEK_MIN_WIDTH;
}

/** The size a picture of aspect ratio `ar` (w/h) takes inside a box with object-fit: contain. */
export function containRect(boxW: number, boxH: number, ar: number): { x: number; y: number; width: number; height: number } {
  if (boxW <= 0 || boxH <= 0 || !(ar > 0)) return { x: 0, y: 0, width: boxW, height: boxH };
  const boxAr = boxW / boxH;
  if (boxAr > ar) {
    const width = boxH * ar;
    return { x: (boxW - width) / 2, y: 0, width, height: boxH };
  }
  const height = boxW / ar;
  return { x: 0, y: (boxH - height) / 2, width: boxW, height };
}

/** A point in a box (px from its top-left) as a point of the picture shown inside it with object-fit: contain (0..1, clamped). */
export function pictureAt(px: number, py: number, boxW: number, boxH: number, ar: number): { fx: number; fy: number } {
  const r = containRect(boxW, boxH, ar);
  const fx = r.width > 0 ? (px - r.x) / r.width : 0.5;
  const fy = r.height > 0 ? (py - r.y) / r.height : 0.5;
  return { fx: Math.min(1, Math.max(0, fx)), fy: Math.min(1, Math.max(0, fy)) };
}

export function clampPeekZoom(z: number): number {
  return Math.min(PEEK_MAX_ZOOM, Math.max(PEEK_MIN_ZOOM, z));
}

/** "3×", "2.5×". */
export function zoomText(z: number): string {
  return `${Number(z.toFixed(1))}×`;
}

/** Whether Shift is held (the peek then shows the whole picture). */
export function useShiftHeld(): boolean {
  const [held, setHeld] = useState(false);
  useWindowKey("keydown", (e) => setHeld(e.shiftKey));
  useWindowKey("keyup", (e) => setHeld(e.shiftKey));
  // Losing the app's or the desktop window's focus lets go of Shift.
  const winFocused = useAppWindow()?.focused ?? true;
  useEffect(() => {
    if (!winFocused) setHeld(false);
    const off = () => setHeld(false);
    window.addEventListener("blur", off);
    return () => window.removeEventListener("blur", off);
  }, [winFocused]);
  return held;
}

export interface PeekProps {
  item: Item;
  /** Where in the picture the pointer is (0..1). */
  fx: number;
  fy: number;
  zoom: number;
  box: PeekBox;
  /** In the heat's keep list. */
  kept: boolean;
  /** Centre on the face instead of the pointer. */
  face?: boolean;
  /** Show the whole picture (Shift). */
  whole?: boolean;
}

/** The big look. Never takes the pointer. */
export function Peek({ item, fx, fy, zoom, box, kept, face = false, whole = false }: PeekProps) {
  const src = useLoupeImage(item.path);
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(pane);
  const name = item.camera || baseName(item.path);
  const ar = item.w > 0 && item.h > 0 ? item.w / item.h : 1.5;
  const fv = face ? faceView(item) : null;
  const z = whole ? 1 : clampPeekZoom(zoom);
  const cx = whole ? 0.5 : (fv?.cx ?? fx);
  const cy = whole ? 0.5 : (fv?.cy ?? fy);
  const r = containRect(size.width, size.height, ar);
  const sized = size.width > 0 && size.height > 0;
  return (
    <div
      className={styles.peek}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      data-testid="peek"
      data-zoom={z}
      data-side={box.left > PEEK_INSET ? "right" : "left"}
      role="img"
      aria-label={`${name}, ${zoomText(z)}, ${kept ? "in" : "out"}`}
    >
      <div className={styles.peekPane} ref={setPane}>
        <div className={styles.peekPic} style={sized ? { left: r.x, top: r.y, width: r.width, height: r.height } : { inset: 0 }}>
          {src ? <img className={styles.peekImg} src={src} alt="" draggable={false} style={{ transform: viewTransform({ zoom: z, cx, cy }) }} /> : null}
        </div>
      </div>
      <div className={styles.peekCaption}>
        <span className={styles.captionName}>{name}</span>
        <span className={styles.peekZoom}>{zoomText(z)}</span>
        <span className={styles.peekState} data-kept={kept ? "" : undefined}>
          {kept ? "In" : "Out"}
        </span>
      </div>
    </div>
  );
}
