/** Freckles (Wave 0 example): seeded dots over the nose and cheeks, in canonical UV. */
import type { PaintArt } from "../types";

function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const freckles: PaintArt = {
  id: "freckles",
  label: "Freckles",
  group: "Freckles",
  slots: 1,
  defaults: ["#8d5524"],
  draw(ctx, size, colors, seed) {
    const r = rng(seed + 17);
    ctx.fillStyle = colors[0] ?? "#8d5524";
    // A band across the nose bridge and the upper cheeks (canonical UV ≈ v 0.45..0.6, u 0.25..0.75).
    for (let i = 0; i < 90; i++) {
      const u = 0.25 + r() * 0.5;
      const v = 0.45 + r() * 0.15 * (1 - Math.abs(u - 0.5));
      const rad = size * (0.002 + r() * 0.003);
      ctx.globalAlpha = 0.35 + r() * 0.4;
      ctx.beginPath();
      ctx.arc(u * size, (1 - v) * size, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  },
};
