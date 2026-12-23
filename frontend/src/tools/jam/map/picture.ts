/** The performance as a drawing: every move on one long exposure, at print size. */
import { drawExposure, type Scene } from "@/blocks/performance/draw";
import type { JamPalette } from "../ui/palette";

export const PRINT_W = 6000;
export const PRINT_H = 4000;

export async function printPicture(scene: Omit<Scene, "width" | "height" | "scale" | "selected" | "playheadMs" | "bars" | "developed" | "lanes">, caption: string, palette: JamPalette): Promise<Blob> {
  const canvas = new OffscreenCanvas(PRINT_W, PRINT_H);
  const ctx = canvas.getContext("2d")!;
  // the whole performance, edge to edge, with a margin of dark to hang it by
  const margin = 260;
  ctx.fillStyle = palette.groundDeep;
  ctx.fillRect(0, 0, PRINT_W, PRINT_H);
  const art = new OffscreenCanvas(PRINT_W - margin * 2, PRINT_H - margin * 2 - 140);
  drawExposure(art.getContext("2d")!, { ...scene, width: art.width, height: art.height, scale: 3.6 });
  ctx.drawImage(art, margin, margin);
  ctx.fillStyle = palette.ink;
  ctx.globalAlpha = 0.7;
  ctx.font = "64px ui-serif, Georgia, serif";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(caption, margin, PRINT_H - margin + 40);
  return canvas.convertToBlob({ type: "image/png" });
}
