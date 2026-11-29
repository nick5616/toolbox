import { maskExportSize } from "./options";

/** A point on the picture as fractions of its width and height (0..1). */
export interface Pt {
  x: number;
  y: number;
}

/** One brush stroke: `size` is the brush diameter as a fraction of the picture's width. */
export interface MaskStroke {
  size: number;
  points: Pt[];
}

export const BRUSH_MIN = 0.004;
export const BRUSH_MAX = 0.15;
export const BRUSH_DEFAULT = 0.03;
const UNDO_STEPS = 50;

/** The strokes a painter keeps, with undo (50 steps). */
export class StrokeHistory {
  private applied: MaskStroke[] = [];
  private undone: MaskStroke[] = [];

  push(s: MaskStroke): void {
    this.applied = [...this.applied, s].slice(-UNDO_STEPS);
    this.undone = [];
  }
  undo(): void {
    const last = this.applied[this.applied.length - 1];
    if (!last) return;
    this.applied = this.applied.slice(0, -1);
    this.undone = [...this.undone, last];
  }
  redo(): void {
    const last = this.undone[this.undone.length - 1];
    if (!last) return;
    this.undone = this.undone.slice(0, -1);
    this.applied = [...this.applied, last];
  }
  clear(): void {
    this.applied = [];
    this.undone = [];
  }
  get strokes(): readonly MaskStroke[] {
    return this.applied;
  }
  get canUndo(): boolean {
    return this.applied.length > 0;
  }
  get canRedo(): boolean {
    return this.undone.length > 0;
  }
}

/** True when nothing is painted. */
export function maskIsEmpty(strokes: readonly MaskStroke[]): boolean {
  return strokes.every((s) => s.points.length === 0);
}

/** Draws strokes onto a w × h canvas context in one colour (round caps; a single point is a dot). */
export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: readonly MaskStroke[], w: number, h: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    const first = s.points[0];
    if (!first) continue;
    const d = Math.max(1, s.size * w);
    ctx.lineWidth = d;
    if (s.points.length === 1) {
      ctx.beginPath();
      ctx.arc(first.x * w, first.y * h, d / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(first.x * w, first.y * h);
    for (const p of s.points.slice(1)) ctx.lineTo(p.x * w, p.y * h);
    ctx.stroke();
  }
}

/**
 * The painted mask as a PNG data URL at the picture's size (capped at 8192 px on
 * the long side): white where painted, black elsewhere. "" when a canvas isn't available.
 */
export function exportMaskPNG(strokes: readonly MaskStroke[], naturalW: number, naturalH: number): string {
  const size = maskExportSize(naturalW, naturalH);
  const c = document.createElement("canvas");
  c.width = size.w;
  c.height = size.h;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size.w, size.h);
  drawStrokes(ctx, strokes, size.w, size.h, "#ffffff");
  return c.toDataURL("image/png");
}
