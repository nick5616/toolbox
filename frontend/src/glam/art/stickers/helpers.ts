/** What every sticker family file imports: the kit plus a few helpers for symmetric art. */
import type { Pen } from "../kit";

export * from "../kit";

/** Draws `fn` as is, then mirrored across the vertical centre line (x = 50). */
export function sym(p: Pen, fn: () => void): void {
  fn();
  p.ctx.save();
  p.ctx.translate(100, 0);
  p.ctx.scale(-1, 1);
  fn();
  p.ctx.restore();
}

/** Runs `fn` with the context translated, rotated (degrees) and scaled about (cx, cy). */
export function at(p: Pen, cx: number, cy: number, rotDeg: number, scale: number, fn: () => void): void {
  p.ctx.save();
  p.ctx.translate(cx, cy);
  p.ctx.rotate((rotDeg * Math.PI) / 180);
  p.ctx.scale(scale, scale);
  fn();
  p.ctx.restore();
}
