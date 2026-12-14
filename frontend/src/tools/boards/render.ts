/**
 * Draws a board onto a canvas (Phase 28 Part B §B2.4): the picture export and
 * the board's thumbnail. Like the Photo Composer, it runs in the webview with
 * a 2D context; Go only stores the bytes (`BoardsService.SaveExport/SaveThumb`).
 * Pictures are loaded one at a time through `ComposerService.LoadImage` (the
 * orientation applied, HEIC converted), so a big board never holds them all.
 */
import type { BoardNotePreview } from "@/lib/api";
import { BoardsService, MediaService } from "@/lib/api";
import { bytesToBase64 } from "@/composer/export";
import { dataUrlToBitmap, loadImage } from "@/composer/loadImages";
import { baseName, GROUP_STRIP, hostOf, tileRect, unionRect, arrowLine, type Doc, type Rect, type Tile } from "./model";

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Colours the drawing uses; read from the app's tokens so the picture matches the theme. */
export interface Theme {
  bg: string;
  card: string;
  line: string;
  text: string;
  dim: string;
  signal: string;
  font: string;
}

const FALLBACK: Theme = {
  bg: "#14171c",
  card: "#222730",
  line: "#3a4350",
  text: "#e6eaf0",
  dim: "#9aa4b2",
  signal: "#4fd1ff",
  font: "system-ui, sans-serif",
};

/** The theme from the document's custom properties (falls back outside a browser). */
export function readTheme(el?: Element | null): Theme {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return FALLBACK;
  const cs = getComputedStyle(el ?? document.documentElement);
  const v = (name: string, d: string): string => cs.getPropertyValue(name).trim() || d;
  return {
    bg: v("--bg-inset", FALLBACK.bg),
    card: v("--bg-raised", FALLBACK.card),
    line: v("--line-strong", FALLBACK.line),
    text: v("--fg", FALLBACK.text),
    dim: v("--fg-subtle", FALLBACK.dim),
    signal: v("--light-signal", FALLBACK.signal),
    font: v("--font-ui", FALLBACK.font),
  };
}

/** Where a picture of the board starts and ends: the tiles plus a margin. */
export function exportBounds(doc: Doc, margin = 48): Rect | null {
  const box = unionRect(doc.tiles.map(tileRect));
  if (!box) return null;
  return { x: box.x - margin, y: box.y - margin, w: box.w + margin * 2, h: box.h + margin * 2 };
}

/** The scale that keeps the longest side at `maxSide` pixels (never above `maxScale`). */
export function fitScale(bounds: Rect, maxSide: number, maxScale = 2): number {
  return Math.min(maxScale, maxSide / Math.max(bounds.w, bounds.h, 1));
}

/** Breaks text into lines no wider than maxW (words, then long words by character). */
export function wrapLines(text: string, maxW: number, measure: (s: string) => number, maxLines = Infinity): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const trial = line ? `${line} ${word}` : word;
      if (measure(trial) <= maxW) {
        line = trial;
        continue;
      }
      if (line) out.push(line);
      line = "";
      let rest = word;
      while (measure(rest) > maxW && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && measure(rest.slice(0, n)) > maxW) n--;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    out.push(line);
  }
  if (out.length > maxLines) {
    const kept = out.slice(0, maxLines);
    kept[maxLines - 1] = `${(kept[maxLines - 1] ?? "").replace(/.{0,1}$/, "")}…`;
    return kept;
  }
  return out;
}

/** Black or white, whichever reads on `hex`. */
export function readableOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 140 ? "#111111" : "#ffffff";
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draws `img` filling the rect (centre-cropped). */
function drawCover(ctx: Ctx2D, img: ImageBitmap, r: Rect): void {
  const k = Math.max(r.w / img.width, r.h / img.height);
  const sw = r.w / k;
  const sh = r.h / k;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, r.x, r.y, r.w, r.h);
}

function text(ctx: Ctx2D, th: Theme, s: string, x: number, y: number, size: number, color: string, weight = 400): void {
  ctx.font = `${weight} ${size}px ${th.font}`;
  ctx.fillStyle = color;
  ctx.textBaseline = "top";
  ctx.fillText(s, x, y);
}

function lines(ctx: Ctx2D, th: Theme, s: string, x: number, y: number, w: number, h: number, size: number, color: string, weight = 400): number {
  ctx.font = `${weight} ${size}px ${th.font}`;
  const lh = Math.round(size * 1.35);
  const max = Math.max(1, Math.floor(h / lh));
  const ls = wrapLines(s, w, (t) => ctx.measureText(t).width, max);
  ls.forEach((l, i) => text(ctx, th, l, x, y + i * lh, size, color, weight));
  return ls.length * lh;
}

export interface TileAssets {
  /** The tile's picture (an image tile's file, a video tile's still), or null. */
  image(t: Tile): Promise<ImageBitmap | null>;
  /** A note tile's title and first lines, or null. */
  note(t: Tile): Promise<BoardNotePreview | null>;
}

const PAD = 12;

/** Draws one tile (not groups, not arrows). */
export async function drawTile(ctx: Ctx2D, t: Tile, th: Theme, assets: TileAssets): Promise<void> {
  const r = tileRect(t);
  ctx.save();
  roundRect(ctx, r.x, r.y, r.w, r.h, 6);
  ctx.clip();
  switch (t.kind) {
    case "image":
    case "video": {
      ctx.fillStyle = th.card;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      const img = await assets.image(t);
      if (img) drawCover(ctx, img, r);
      else text(ctx, th, baseName(t.path), r.x + PAD, r.y + PAD, 12, th.dim);
      if (t.kind === "video") {
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.beginPath();
        const cx = r.x + r.w / 2;
        const cy = r.y + r.h / 2;
        ctx.arc(cx, cy, Math.min(r.w, r.h) * 0.12 + 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        const s = Math.min(r.w, r.h) * 0.07 + 3;
        ctx.moveTo(cx - s * 0.6, cy - s);
        ctx.lineTo(cx + s, cy);
        ctx.lineTo(cx - s * 0.6, cy + s);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case "swatch": {
      const n = Math.max(1, t.colors.length);
      t.colors.forEach((c, i) => {
        const x0 = r.x + (r.w * i) / n;
        const x1 = r.x + (r.w * (i + 1)) / n;
        ctx.fillStyle = c;
        ctx.fillRect(x0, r.y, x1 - x0 + 0.5, r.h);
        if (x1 - x0 >= 52) text(ctx, th, c.toUpperCase(), x0 + 6, r.y + r.h - 20, 11, readableOn(c), 500);
      });
      break;
    }
    case "text": {
      ctx.fillStyle = t.fill || th.card;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      lines(ctx, th, t.text, r.x + PAD, r.y + PAD, r.w - PAD * 2, r.h - PAD * 2, 15, th.text);
      break;
    }
    case "link": {
      ctx.fillStyle = th.card;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      text(ctx, th, hostOf(t.url), r.x + PAD, r.y + PAD, 11, th.signal, 500);
      const used = lines(ctx, th, t.title || t.url, r.x + PAD, r.y + PAD + 20, r.w - PAD * 2, Math.max(20, r.h - PAD * 2 - 20), 14, th.text, 600);
      if (t.title && used < r.h - 60) lines(ctx, th, t.url, r.x + PAD, r.y + PAD + 24 + used, r.w - PAD * 2, 36, 11, th.dim);
      break;
    }
    case "audio": {
      ctx.fillStyle = th.card;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      text(ctx, th, "♪", r.x + PAD, r.y + r.h / 2 - 12, 22, th.signal);
      lines(ctx, th, baseName(t.path), r.x + PAD + 30, r.y + PAD, r.w - PAD * 2 - 30, r.h - PAD * 2, 13, th.text, 500);
      break;
    }
    case "note": {
      ctx.fillStyle = th.card;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      const note = await assets.note(t);
      const used = lines(ctx, th, note?.title || baseName(t.path).replace(/\.[^.]+$/, ""), r.x + PAD, r.y + PAD, r.w - PAD * 2, 40, 14, th.text, 600);
      if (note?.excerpt) lines(ctx, th, note.excerpt, r.x + PAD, r.y + PAD + used + 4, r.w - PAD * 2, r.h - PAD * 2 - used - 4, 12, th.dim);
      break;
    }
    default:
      break;
  }
  ctx.restore();
  roundRect(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 6);
  ctx.strokeStyle = th.line;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** An engraved frame: a recessed panel with a title strip. */
export function drawGroup(ctx: Ctx2D, g: Tile, th: Theme): void {
  const r = tileRect(g);
  ctx.save();
  roundRect(ctx, r.x, r.y, r.w, r.h, 10);
  ctx.fillStyle = g.fill || "rgba(255,255,255,0.03)";
  ctx.fill();
  ctx.strokeStyle = th.line;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
  if (g.title) text(ctx, th, g.title, r.x + 14, r.y + (GROUP_STRIP - 15) / 2, 15, th.dim, 600);
}

export function drawArrow(ctx: Ctx2D, a: Rect, b: Rect, label: string, th: Theme): void {
  const l = arrowLine(a, b);
  ctx.save();
  ctx.strokeStyle = th.signal;
  ctx.fillStyle = th.signal;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(l.x1, l.y1);
  ctx.lineTo(l.x2, l.y2);
  ctx.stroke();
  const ang = Math.atan2(l.y2 - l.y1, l.x2 - l.x1);
  const head = 12;
  ctx.beginPath();
  ctx.moveTo(l.x2, l.y2);
  ctx.lineTo(l.x2 - head * Math.cos(ang - 0.4), l.y2 - head * Math.sin(ang - 0.4));
  ctx.lineTo(l.x2 - head * Math.cos(ang + 0.4), l.y2 - head * Math.sin(ang + 0.4));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  if (label) {
    const mx = (l.x1 + l.x2) / 2;
    const my = (l.y1 + l.y2) / 2;
    ctx.font = `500 12px ${th.font}`;
    const w = ctx.measureText(label).width;
    ctx.fillStyle = th.bg;
    ctx.fillRect(mx - w / 2 - 4, my - 9, w + 8, 18);
    ctx.textAlign = "center";
    text(ctx, th, label, mx, my - 6, 12, th.text, 500);
    ctx.textAlign = "start";
  }
}

export interface RenderOptions {
  bounds: Rect;
  scale: number;
  theme: Theme;
  assets: TileAssets;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** Draws the whole board into ctx (the canvas must be bounds × scale pixels). */
export async function renderBoard(ctx: Ctx2D, doc: Doc, o: RenderOptions): Promise<void> {
  const { bounds, scale, theme } = o;
  const check = (): void => {
    if (o.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
  };
  ctx.save();
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, Math.ceil(bounds.w * scale), Math.ceil(bounds.h * scale));
  ctx.scale(scale, scale);
  ctx.translate(-bounds.x, -bounds.y);
  for (const g of doc.tiles) if (g.kind === "group") drawGroup(ctx, g, theme);
  const rest = doc.tiles.filter((t) => t.kind !== "group");
  for (let i = 0; i < rest.length; i++) {
    check();
    const t = rest[i];
    if (t) await drawTile(ctx, t, theme, o.assets);
    o.onProgress?.((i + 1) / Math.max(1, rest.length));
  }
  const byId = new Map(doc.tiles.map((t) => [t.id, t]));
  for (const a of doc.arrows) {
    const f = byId.get(a.from);
    const to = byId.get(a.to);
    if (f && to) drawArrow(ctx, tileRect(f), tileRect(to), a.label, theme);
  }
  ctx.restore();
}

/** Loads what a tile draws: pictures from the engine (stills of videos too), notes from Go. */
export function liveAssets(maxDim: number): TileAssets {
  const stills = new Map<string, ImageBitmap | null>();
  return {
    async image(t) {
      try {
        if (t.kind === "video") {
          const key = `${t.path}#${t.stillMs}`;
          if (!stills.has(key)) {
            const url = await MediaService.Frame(t.path, t.stillMs, Math.min(maxDim, 1280));
            stills.set(key, await dataUrlToBitmap(url));
          }
          return stills.get(key) ?? null;
        }
        return await loadImage(t.path, maxDim);
      } catch {
        return null;
      }
    },
    async note(t) {
      try {
        return await BoardsService.NotePreview(t.path);
      } catch {
        return null;
      }
    },
  };
}

export interface RenderedBoard {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** Renders the board to PNG or JPEG bytes on an offscreen canvas. */
export async function renderBoardBytes(
  doc: Doc,
  o: { maxSide: number; maxScale?: number; format: "png" | "jpeg"; quality?: number; assetDim?: number; signal?: AbortSignal; onProgress?: (f: number) => void },
): Promise<RenderedBoard> {
  const bounds = exportBounds(doc);
  if (!bounds) throw new Error("The board is empty");
  const scale = fitScale(bounds, o.maxSide, o.maxScale);
  const width = Math.max(1, Math.round(bounds.w * scale));
  const height = Math.max(1, Math.round(bounds.h * scale));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  await renderBoard(ctx, doc, {
    bounds,
    scale,
    theme: readTheme(),
    assets: liveAssets(o.assetDim ?? 2048),
    signal: o.signal,
    onProgress: o.onProgress,
  });
  const blob = await canvas.convertToBlob(o.format === "png" ? { type: "image/png" } : { type: "image/jpeg", quality: o.quality ?? 0.82 });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

/** Renders the board and stores it in <library>/Boards. */
export async function exportBoardPicture(projectId: string, doc: Doc, opts: { signal?: AbortSignal; onProgress?: (f: number) => void } = {}) {
  const r = await renderBoardBytes(doc, { maxSide: 4096, maxScale: 2, format: "png", ...opts });
  const out = await BoardsService.SaveExport(projectId, bytesToBase64(r.bytes));
  return { output: out, width: r.width, height: r.height };
}

/** Renders a small JPEG of the board for the projects list. */
export async function saveBoardThumb(projectId: string, doc: Doc): Promise<void> {
  if (doc.tiles.length === 0) return;
  const r = await renderBoardBytes(doc, { maxSide: 480, maxScale: 1, format: "jpeg", quality: 0.8, assetDim: 480 });
  await BoardsService.SaveThumb(projectId, bytesToBase64(r.bytes));
}
