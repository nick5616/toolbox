/**
 * Paints and encodes a clip off the window's thread, and streams it to Go the
 * way the visualizer's renders travel (viz/worker).
 */
import { encodeFrames } from "@/viz/worker/loop";
import { FlowControl, RenderError, type HostMessage, type WorkerMessage } from "@/viz/worker/transport";
import { CLIP_FONT_URL } from "./font";
import { createClipRenderer, loadClipFont, type ClipRenderer } from "./renderer";
import type { ClipSpec } from "./types";

const scope = self as unknown as { postMessage(m: WorkerMessage, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<HostMessage>) => void) | null; fonts: FontFaceSet };
const flow = new FlowControl();

/** What core/viz writes for a clip. */
interface Plan {
  clip?: { specUrl: string };
}

async function json<T>(url: string, what: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new RenderError(`${what} couldn't be read`, `HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function run(planUrl: string, forceJpeg: boolean): Promise<void> {
  let renderer: ClipRenderer | null = null;
  try {
    const plan = await json<Plan>(planUrl, "The render request");
    if (!plan.clip) throw new RenderError("There's no clip to draw", "");
    const spec = await json<ClipSpec>(plan.clip.specUrl, "The clip");
    await loadClipFont(scope.fonts, CLIP_FONT_URL);
    const canvas = new OffscreenCanvas(spec.width, spec.height);
    renderer = createClipRenderer(spec, canvas);
    const r = renderer;
    const frames = Math.max(1, Math.round(spec.seconds * spec.fps));
    await encodeFrames(canvas, { fps: spec.fps, frames, overlay: false, forceJpeg, every: 1 }, (i) => r.frame(i / spec.fps), { post: (m, t) => scope.postMessage(m, t), flow });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    scope.postMessage({ type: "error", message: message || "The clip couldn't be drawn", detail: e instanceof RenderError ? e.detail : String(e) });
  } finally {
    renderer?.dispose();
  }
}

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === "render") void run(m.planUrl, !!m.forceJpeg);
  else if (m.type === "cancel") flow.cancel();
  else if (m.type === "ack") flow.ack(m.bytes);
};
