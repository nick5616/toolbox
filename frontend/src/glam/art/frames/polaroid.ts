/** Instant-photo frame (Wave 0 example): a white border, deeper at the bottom, with the text there. */
import type { FrameArt } from "../types";

export const polaroid: FrameArt = {
  id: "polaroid",
  label: "Instant photo",
  group: "Classic",
  slots: 1,
  defaults: ["#fbfaf7"],
  inset: [0.05, 0.05, 0.2, 0.05],
  draw(ctx, w, h, colors, text) {
    const s = Math.min(w, h);
    const [t, r, b, l] = this.inset.map((x) => x * s) as [number, number, number, number];
    ctx.fillStyle = colors[0] ?? "#fbfaf7";
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(l, t, w - l - r, h - t - b);
    ctx.fill("evenodd");
    if (text) {
      ctx.fillStyle = "#3a3a3a";
      ctx.font = `${Math.round(b * 0.32)}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, w / 2, h - b / 2);
    }
  },
};
