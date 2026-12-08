/** Basic shapes (Wave 0 example: a heart). */
import type { StickerArt } from "../types";

export const heart: StickerArt = {
  id: "heart",
  label: "Heart",
  group: "Shapes",
  slots: 1,
  defaults: ["#ff4f8b"],
  anchorY: 0.5,
  draw(ctx, size, colors) {
    const s = size;
    ctx.save();
    ctx.translate(s / 2, s / 2);
    ctx.scale(s / 100, s / 100);
    const p = new Path2D("M0 30 C -40 0 -45 -30 -22 -38 C -10 -42 0 -32 0 -24 C 0 -32 10 -42 22 -38 C 45 -30 40 0 0 30 Z");
    ctx.fillStyle = colors[0] ?? "#ff4f8b";
    ctx.fill(p);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.stroke(p);
    ctx.restore();
  },
};
