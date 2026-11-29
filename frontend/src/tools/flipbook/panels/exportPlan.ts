/**
 * What an export will make, before it runs (Phase 22 SPEC §6): the frames in
 * range, the scale (auto resolved the way the exporter does), the result's size
 * in pixels and its length, and which formats need FFmpeg. Pure functions over
 * the document and the options, so the sheet's numbers can be tested.
 */
import { totalMs } from "@/flipbook/timing";
import { MAX_FRAMES, type FlipDoc } from "@/flipbook/types";

export type ExportFormat = "mp4" | "gif" | "png-zip" | "sheet" | "flipbook";

export interface ExportChoice {
  format: ExportFormat;
  /** Frame indexes, inclusive; `to` -1 = the last. */
  from: number;
  to: number;
  /** 1..8; 0 = auto. */
  scale: number;
  pad: "" | "16:9" | "9:16" | "1:1";
  loops: number;
  sound: boolean;
  name: string;
}

export const DEFAULT_CHOICE: ExportChoice = { format: "mp4", from: 0, to: -1, scale: 0, pad: "", loops: 1, sound: true, name: "" };

export const FORMATS: ReadonlyArray<{ id: ExportFormat; label: string; hint: string }> = [
  { id: "mp4", label: "Video (MP4)", hint: "A video with your sound" },
  { id: "gif", label: "GIF", hint: "A looping picture, no sound" },
  { id: "png-zip", label: "PNG frames", hint: "Every frame as a picture, in a zip" },
  { id: "sheet", label: "Sprite sheet", hint: "All frames in one picture, plus timing" },
  { id: "flipbook", label: "Flipbook file", hint: "The whole flipbook, to open in Toolbox" },
];

const MP4_MAX_W = 1920;
const MP4_MAX_H = 1080;
const GIF_MAX_LONG = 640;

/** The first and last frame index the options cover (clamped, `last` ≥ `first`). */
export function rangeOf(doc: FlipDoc, c: Pick<ExportChoice, "from" | "to">): { first: number; last: number } {
  const n = doc.frames.length;
  const first = Math.max(0, Math.min(n - 1, c.from));
  const last = c.to < 0 ? n - 1 : Math.max(first, Math.min(n - 1, c.to));
  return { first, last };
}

/** The scale the exporter picks for "Auto" (SPEC §6: mp4 fits 1920×1080, gif ≤ 640 px long side, others 1). */
export function autoScale(format: ExportFormat, w: number, h: number): number {
  if (format === "mp4") return Math.max(1, Math.min(8, Math.floor(Math.min(MP4_MAX_W / w, MP4_MAX_H / h))));
  if (format === "gif") return Math.max(1, Math.min(8, Math.floor(GIF_MAX_LONG / Math.max(w, h))));
  return 1;
}

const evenUp = (n: number): number => n + (n % 2);

/** Pads (w, h) out to a ratio like "16:9" (never shrinks). */
export function padTo(w: number, h: number, pad: ExportChoice["pad"]): { w: number; h: number } {
  if (pad === "") return { w, h };
  const [a, b] = pad.split(":").map(Number) as [number, number];
  const ratio = a / b;
  if (w / h < ratio) return { w: Math.ceil(h * ratio), h };
  return { w, h: Math.ceil(w / ratio) };
}

export interface Prediction {
  frames: number;
  scale: number;
  /** Pixels of the result; 0 × 0 for a flipbook file. */
  width: number;
  height: number;
  /** One pass of the animation, ms; multiplied by loops for MP4. */
  ms: number;
  /** "1280 × 720 px · 3.0 s · 24 frames" */
  text: string;
}

export function formatLength(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s - m * 60)).padStart(2, "0")}`;
}

export function predict(doc: FlipDoc, c: ExportChoice): Prediction {
  const { first, last } = rangeOf(doc, c);
  const frames = doc.frames.slice(first, last + 1);
  const holds = frames.map((f) => f.hold);
  const once = totalMs(holds, doc.fps);
  const scale = c.scale > 0 ? c.scale : autoScale(c.format, doc.width, doc.height);
  let width = doc.width * scale;
  let height = doc.height * scale;
  let ms = once;
  if (c.format === "mp4") {
    const p = padTo(width, height, c.pad);
    width = evenUp(p.w);
    height = evenUp(p.h);
    ms = once * Math.max(1, c.loops);
  } else if (c.format === "sheet") {
    const cols = Math.ceil(Math.sqrt(frames.length));
    const rows = Math.ceil(frames.length / cols);
    width = cols * width;
    height = rows * height;
  } else if (c.format === "flipbook") {
    width = 0;
    height = 0;
  }
  const count = `${frames.length} ${frames.length === 1 ? "frame" : "frames"}`;
  const parts: string[] = [];
  if (width > 0) parts.push(`${width} × ${height} px`);
  if (c.format === "mp4" || c.format === "gif") parts.push(formatLength(ms));
  parts.push(count);
  if (c.format === "png-zip") parts.push(`each ${doc.width * scale} × ${doc.height * scale} px`);
  return { frames: frames.length, scale, width, height, ms, text: parts.join(" · ") };
}

/** Whether the export needs FFmpeg: MP4 always, a GIF only when frames in range carry photos. */
export function needsFFmpeg(doc: FlipDoc, c: Pick<ExportChoice, "format" | "from" | "to">): boolean {
  if (c.format === "mp4") return true;
  if (c.format !== "gif") return false;
  const { first, last } = rangeOf(doc, c);
  return doc.frames.slice(first, last + 1).some((f) => Boolean(f.photo));
}

/** Why the options can't run, or "". */
export function problem(doc: FlipDoc, c: ExportChoice): string {
  if (doc.frames.length === 0) return "This flipbook has no frames";
  if (doc.frames.length > MAX_FRAMES) return `A flipbook holds up to ${MAX_FRAMES} frames`;
  return "";
}
