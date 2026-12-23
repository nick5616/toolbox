/** The pictures a piece leaves behind: the long print, the square cover, the slow loop. */
import { createInk, inkFrameAt, renderInkStill, type InkScene, type InkTone } from "@/blocks/looks/ink";
import { HorizonService } from "@/lib/api";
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

const sceneFor = (doc: Doc, bodies: Record<string, SoundBody | undefined>): InkScene => inkScene(doc, bodiesByPath(bodies));

export async function saveThumb(projectId: string, doc: Doc, bodies: Record<string, SoundBody | undefined>): Promise<void> {
  const canvas = renderInkStill(sceneFor(doc, bodies), { width: 560, height: 200, view: { from: 0, to: songBars(doc) }, tone: "day" });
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
  const canvas = renderInkStill(sceneFor(doc, bodies), { width: printWidth(bars), height: 1440, view: { from: -0.5, to: bars + 0.5 }, mount: true, tone: tone() });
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
  const canvas = renderInkStill(sceneFor(doc, bodies), { width: 2400, height: 2400, view: coverView(doc), mount: true, tone: tone() });
  return upload(canvas, projectId, "cover");
}

export const LOOP_SECONDS = 20;
export const LOOP_FPS = 24;

/** Renders the slow looping video's frames and queues the encoding. */
export async function makeLoop(projectId: string, doc: Doc, bodies: Record<string, SoundBody | undefined>, onProgress: (f: number) => void, signal: AbortSignal) {
  const canvas = document.createElement("canvas");
  const ink = createInk(canvas, { tone: tone() });
  const scene = sceneFor(doc, bodies);
  const w = 1280;
  const h = 720;
  const id = await HorizonService.UploadStart();
  try {
    ink.resize(w, h, 1);
    const frames = LOOP_SECONDS * LOOP_FPS;
    for (let i = 0; i < frames; i++) {
      if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
      inkFrameAt(ink, scene, i / LOOP_FPS, LOOP_SECONDS, w, h);
      await HorizonService.UploadFrame(id, i, jpegOf(canvas, 0.92));
      onProgress((i + 1) / frames);
      await new Promise((r) => setTimeout(r, 0));
    }
    return (await HorizonService.MakeVideo(id, projectId, LOOP_FPS)) ?? [];
  } catch (e) {
    void HorizonService.UploadCancel(id);
    throw e;
  } finally {
    ink.dispose();
  }
}
