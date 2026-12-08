/**
 * Face-paint atlases (SPEC §5.5): each (design, colours, seed) is rasterised once per page by its design's own
 * `draw` in canonical UV space (canvas y = (1 − v) × size) and uploaded as an RGBA8 texture with straight alpha. The
 * cache is per WebGL context and holds the last 24.
 */
import type { PaintItem } from "../types";
import { paintArt } from "../art/paint";

export const PAINT_ATLAS_SIZE = 1024;
export const MAX_PAINT_ITEMS = 6;

/** The colours an item is drawn with: its own, else the design's defaults (never more than the design has slots). */
export function paintColors(item: PaintItem): string[] {
  const art = paintArt(item.design);
  if (!art) return [];
  const own = item.colors.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c));
  const out: string[] = [];
  for (let i = 0; i < Math.max(1, art.slots); i++) out.push(own[i] ?? own[own.length - 1] ?? art.defaults[i] ?? art.defaults[0] ?? "#ffffff");
  return out;
}

/** The cache key of an item's atlas. */
export function paintAtlasKey(item: PaintItem, size = PAINT_ATLAS_SIZE): string {
  return `${item.design}|${paintColors(item).join(",").toLowerCase()}|${item.seed ?? 0}|${size}`;
}

const caches = new WeakMap<WebGL2RenderingContext, Map<string, WebGLTexture | null>>();

/** The atlas texture of an item (null when the design is unknown). Needs a 2-D canvas. */
export function paintAtlasTexture(gl: WebGL2RenderingContext, item: PaintItem): WebGLTexture | null {
  const art = paintArt(item.design);
  if (!art) return null;
  let m = caches.get(gl);
  if (!m) {
    m = new Map();
    caches.set(gl, m);
  }
  const key = paintAtlasKey(item);
  const hit = m.get(key);
  if (hit) {
    m.delete(key);
    m.set(key, hit);
    return hit;
  }
  const size = PAINT_ATLAS_SIZE;
  const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(size, size) : Object.assign(document.createElement("canvas"), { width: size, height: size });
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
  ctx.clearRect(0, 0, size, size);
  art.draw(ctx, size, paintColors(item), item.seed ?? 0);
  const tex = gl.createTexture() as WebGLTexture;
  const prev = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas as TexImageSource);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, prev);
  m.set(key, tex);
  while (m.size > 24) {
    const first = m.keys().next().value;
    if (first === undefined) break;
    const old = m.get(first);
    if (old) gl.deleteTexture(old);
    m.delete(first);
  }
  return tex;
}
