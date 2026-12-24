/** The pictures a piece leaves behind: the long print, the square cover, the slow loop. */
import { inkLoopView, renderInkStill, type InkScene, type InkTone } from "@/blocks/looks/ink";
import { HorizonService } from "@/lib/api";
import { loadArt } from "./art";
import { songBars, type Doc } from "./model";
import { inkScene, type Bodies } from "./scene";
import type { SoundBody } from "@bindings/modules/arrangework/models";

export const tone = (): InkTone => (typeof document !== "undefined" && document.documentElement.dataset.theme !== "light" ? "dusk" : "day");

export function bodiesByPath(b: Record<string, SoundBody | undefined>): Bodies {
  return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v?.body ?? undefined]));
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const jpegOf = (c: HTMLCanvasElement, quality: number): string => c.toDataURL("image/jpeg", quality).split(",")[1] ?? "";

const pngBytes = (c: HTMLCanvasElement): Promise<Uint8Array> =>
  new Promise((resolve, reject) => c.toBlob((b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error("The picture didn't come out"))), "image/png"));

const sceneFor = async (doc: Doc, bodies: Record<string, SoundBody | undefined>): Promise<InkScene> => inkScene(doc, bodiesByPath(bodies), { art: await loadArt(doc.parts.map((p) => p.path)) });

export async function saveThumb(projectId: string, doc: Doc, bodies: Record<string, SoundBody | undefined>): Promise<void> {
  const canvas = renderInkStill(await sceneFor(doc, bodies), { width: 560, height: 200, view: { from: 0, to: songBars(doc) }, tone: "day" });
  await HorizonService.SaveThumb(projectId, jpegOf(canvas, 0.85));
}

export const PIECE = 3 << 20;

async function upload(canvas: HTMLCanvasElement, projectId: string, kind: "scroll" | "cover") {
  const bytes = await pngBytes(canvas);
  const id = await HorizonService.UploadStart();
  try {
    for (let at = 0; at < bytes.length; at += PIECE) await HorizonService.UploadPiece(id, toBase64(bytes.subarray(at, at + PIECE)));
    return await HorizonService.SavePicture(id, projectId, kind);
  } catch (e) {
    void HorizonService.UploadCancel(id);
    throw e;
  }
}

/** Width of the long print for a song of so many bars (px). */
export const printWidth = (bars: number): number => Math.round(Math.min(8192, Math.max(3600, bars * 64)));

export async function printScroll(projectId: string, doc: Doc, bodies: Record<string, SoundBody | undefined>) {
  const bars = songBars(doc);
  const canvas = renderInkStill(await sceneFor(doc, bodies), { width: printWidth(bars), height: 1440, view: { from: -0.5, to: bars + 0.5 }, mount: true, tone: tone() });
  return upload(canvas, projectId, "scroll");
}

/** The square cover looks at the loved moment. */
export function coverView(doc: Doc): { from: number; to: number } {
  const bars = songBars(doc);
  const span = Math.min(bars, 24);
  const centre = doc.pin && doc.pin.bar >= 0 ? doc.pin.bar + doc.pin.bars / 2 : bars * 0.5;
  const from = Math.max(0, Math.min(bars - span, centre - span * 0.55));
  return { from, to: from + span };
}

export async function printCover(projectId: string, doc: Doc, bodies: Record<string, SoundBody | undefined>) {
  const canvas = renderInkStill(await sceneFor(doc, bodies), { width: 2400, height: 2400, view: coverView(doc), mount: true, tone: tone() });
  return upload(canvas, projectId, "cover");
}

export const LOOP_SECONDS = 12;
export const LOOP_FPS = 24;

/** The walker's lantern, the one thing that moves over the painted strip. */
export function lantern(g: CanvasRenderingContext2D, x: number, h: number, t: number): void {
  const y = h * 0.86 + Math.sin(t * 2.1) * 2;
  g.save();
  g.globalCompositeOperation = "soft-light";
  const wide = g.createLinearGradient(x - 130, 0, x + 70, 0);
  wide.addColorStop(0, "rgba(255,214,120,0)");
  wide.addColorStop(0.65, "rgba(255,226,150,.8)");
  wide.addColorStop(1, "rgba(255,214,120,0)");
  g.fillStyle = wide;
  g.fillRect(x - 130, 0, 200, h);
  g.globalCompositeOperation = "source-over";
  const glow = g.createRadialGradient(x + 7, y - 14, 0, x + 7, y - 14, 36);
  glow.addColorStop(0, "rgba(255,206,110,.8)");
  glow.addColorStop(1, "rgba(255,206,110,0)");
  g.fillStyle = glow;
  g.fillRect(x - 36, y - 56, 86, 86);
  // a boat, somebody standing in it, their light
  g.strokeStyle = g.fillStyle = "rgba(24,20,16,.94)";
  g.lineCap = "round";
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(x - 24, y - 4);
  g.quadraticCurveTo(x, y + 9, x + 26, y - 6);
  g.stroke();
  g.lineWidth = 4.5;
  g.beginPath();
  g.moveTo(x - 5, y - 1);
  g.lineTo(x - 4, y - 17);
  g.stroke();
  g.beginPath();
  g.ellipse(x - 4, y - 19, 5.5, 2.2, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#ffd57a";
  g.beginPath();
  g.ellipse(x + 8, y - 14, 2.8, 3.8, 0, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/** The painting the loop looks along, in px per bar, and no wider than a canvas can be. */
export const stripScale = (bars: number, spanBars: number, frameWidth: number): number => Math.min(frameWidth / spanBars, 24_000 / (bars + 1));

/**
 * Renders the slow looping video's frames and queues the encoding. The whole
 * scroll is painted once; each frame is a window onto it with the lantern drawn
 * on top.
 */
export async function makeLoop(projectId: string, doc: Doc, bodies: Record<string, SoundBody | undefined>, onProgress: (f: number) => void, signal: AbortSignal) {
  const w = 1280;
  const h = 720;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("The picture didn't come out");
  const scene = await sceneFor(doc, bodies);
  const first = inkLoopView(0, LOOP_SECONDS, scene.bars, w / h).view;
  const span = first.to - first.from;
  const perBar = stripScale(scene.bars, span, w);
  const from = -0.25;
  const to = Math.max(scene.bars + 0.25, from + span);
  const id = await HorizonService.UploadStart();
  try {
    await new Promise((r) => setTimeout(r, 0));
    const strip = renderInkStill(scene, { width: Math.round((to - from) * perBar), height: h, view: { from, to }, tone: tone() });
    const frames = LOOP_SECONDS * LOOP_FPS;
    for (let i = 0; i < frames; i++) {
      if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
      const t = i / LOOP_FPS;
      const f = inkLoopView(t, LOOP_SECONDS, scene.bars, w / h);
      const sx = (f.view.from - from) * perBar;
      g.drawImage(strip, sx, 0, span * perBar, h, 0, 0, w, h);
      lantern(g, ((f.playhead - f.view.from) / span) * w, h, t);
      await HorizonService.UploadFrame(id, i, jpegOf(canvas, 0.92));
      onProgress((i + 1) / frames);
    }
    return (await HorizonService.MakeVideo(id, projectId, LOOP_FPS)) ?? [];
  } catch (e) {
    void HorizonService.UploadCancel(id);
    throw e;
  }
}
