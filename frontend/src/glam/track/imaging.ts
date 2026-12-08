/** Canvas helpers for the finder (browser only; the pure logic is in finder.ts). */
import type { PhotoSource, Rect } from "./finder";

function canvas(w: number, h: number): OffscreenCanvas {
  return new OffscreenCanvas(w, h);
}

/** Wraps an oriented photo; every draw is a fresh scaled canvas (the whole photo at full size is passed as is). */
export function photoSource(bitmap: ImageBitmap): PhotoSource {
  const W = bitmap.width, H = bitmap.height;
  return {
    width: W,
    height: H,
    draw(region: Rect, maxSide: number) {
      const sx = Math.max(0, Math.round(region.x * W)), sy = Math.max(0, Math.round(region.y * H));
      const sw = Math.max(1, Math.min(W - sx, Math.round(region.w * W)));
      const sh = Math.max(1, Math.min(H - sy, Math.round(region.h * H)));
      const k = Math.min(1, maxSide / Math.max(sw, sh));
      const dw = Math.max(1, Math.round(sw * k)), dh = Math.max(1, Math.round(sh * k));
      if (sx === 0 && sy === 0 && sw === W && sh === H && k === 1) return { image: bitmap, w: W, h: H };
      const c = canvas(dw, dh);
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("Couldn't prepare the photo");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, dw, dh);
      return { image: c, w: dw, h: dh };
    },
  };
}

/** RGB bytes → PNG (opaque alpha). */
export async function encodeRgbPng(rgb: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, j = 0; i < w * h; i++, j += 3) {
    rgba[i * 4] = rgb[j] as number;
    rgba[i * 4 + 1] = rgb[j + 1] as number;
    rgba[i * 4 + 2] = rgb[j + 2] as number;
    rgba[i * 4 + 3] = 255;
  }
  const c = canvas(w, h);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Couldn't write the parts map");
  ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
  const blob = await c.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}
