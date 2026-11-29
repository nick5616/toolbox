/**
 * The Flipbook camera (SPEC §0.2, §5.4). One stream at a time, only started by
 * `start()` (Shoot mode), and stopped by `stop()`, by the document becoming
 * hidden, and after `idleMs` without a capture. Nothing is recorded or kept:
 * `capture()` returns one JPEG for the frame the user asked for.
 */
import { CameraError, type Camera } from "../types";
import { mapMediaError } from "./errors";

export const DEFAULT_IDLE_MS = 5 * 60 * 1000;
export const JPEG_QUALITY = 0.92;

export type StopReason = "stop" | "idle" | "hidden" | "ended";

export interface CameraExt extends Camera {
  /** Called whenever a live stream stops, with why ("idle" → "Camera paused — click to resume"). */
  onStopped(fn: (reason: StopReason) => void): () => void;
}

export interface CameraDeps {
  media?: MediaDevices;
  idleMs?: number;
  /** Test seams. */
  createCanvas?: (w: number, h: number) => HTMLCanvasElement;
  createVideo?: () => HTMLVideoElement;
  doc?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
}

/** Where a vw × vh picture lands on a w × h canvas when it covers it (centred, cropped). */
export function coverRect(vw: number, vh: number, w: number, h: number): { dx: number; dy: number; dw: number; dh: number } {
  const s = Math.max(w / vw, h / vh);
  const dw = vw * s;
  const dh = vh * s;
  return { dx: (w - dw) / 2, dy: (h - dh) / 2, dw, dh };
}

function once(target: Pick<HTMLVideoElement, "addEventListener" | "removeEventListener">, ev: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      target.removeEventListener(ev, done);
      resolve();
    };
    const t = setTimeout(done, timeoutMs);
    target.addEventListener(ev, done);
  });
}

export function createCamera(deps: CameraDeps = {}): CameraExt {
  const idleMs = deps.idleMs ?? DEFAULT_IDLE_MS;
  const media = (): MediaDevices => {
    const m = deps.media ?? (typeof navigator !== "undefined" ? navigator.mediaDevices : undefined);
    if (!m || typeof m.getUserMedia !== "function") throw new CameraError("failed", "This window can't use a camera.");
    return m;
  };
  const doc = deps.doc ?? (typeof document !== "undefined" ? document : undefined);
  const listeners = new Set<(r: StopReason) => void>();

  let stream: MediaStream | null = null;
  let video: HTMLVideoElement | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let token = 0;

  const onVisibility = () => {
    if (doc && doc.visibilityState === "hidden") halt("hidden");
  };

  function clearIdle(): void {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = null;
  }
  function armIdle(): void {
    clearIdle();
    if (idleMs > 0) idleTimer = setTimeout(() => halt("idle"), idleMs);
  }

  function halt(reason: StopReason): void {
    token++;
    clearIdle();
    doc?.removeEventListener("visibilitychange", onVisibility);
    const s = stream;
    stream = null;
    if (video) {
      try {
        video.pause();
        video.srcObject = null;
      } catch {
        /* ignore */
      }
      video = null;
    }
    if (!s) return;
    for (const t of s.getTracks()) t.stop();
    for (const fn of [...listeners]) fn(reason);
  }

  async function open(constraints: MediaStreamConstraints): Promise<MediaStream> {
    return media().getUserMedia(constraints);
  }

  return {
    get live() {
      return stream !== null;
    },
    async devices() {
      const m = deps.media ?? (typeof navigator !== "undefined" ? navigator.mediaDevices : undefined);
      if (!m || typeof m.enumerateDevices !== "function") return [];
      try {
        return (await m.enumerateDevices()).filter((d) => d.kind === "videoinput");
      } catch (e) {
        throw mapMediaError(e);
      }
    },
    async start(deviceId, w, h) {
      if (stream) halt("stop");
      const my = ++token;
      const size = { width: { ideal: w }, height: { ideal: h } };
      let s: MediaStream;
      try {
        try {
          s = await open({ video: deviceId ? { deviceId: { exact: deviceId }, ...size } : size });
        } catch (e) {
          if (e instanceof Error && e.name === "OverconstrainedError") s = await open({ video: true });
          else throw e;
        }
      } catch (e) {
        throw mapMediaError(e);
      }
      if (my !== token) {
        // stop() or another start() ran while we waited: never keep this stream.
        for (const t of s.getTracks()) t.stop();
        throw new CameraError("failed", "The camera was stopped before it started.");
      }
      stream = s;
      for (const t of s.getVideoTracks()) t.addEventListener("ended", () => stream === s && halt("ended"));
      doc?.addEventListener("visibilitychange", onVisibility);
      if (doc && doc.visibilityState === "hidden") {
        halt("hidden");
        throw new CameraError("failed", "The window is hidden.");
      }
      armIdle();
      return s;
    },
    async capture(w, h, mirror) {
      const s = stream;
      if (!s) throw new CameraError("failed", "The camera isn't on.");
      if (!video) {
        const v = deps.createVideo ? deps.createVideo() : document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.srcObject = s;
        video = v;
        try {
          await v.play();
        } catch {
          /* a muted stream may still render */
        }
        if (v.readyState < 2) await once(v, "loadeddata", 5000);
        if (stream !== s) throw new CameraError("failed", "The camera was stopped.");
      }
      const v = video;
      const vw = v.videoWidth || w;
      const vh = v.videoHeight || h;
      const canvas = deps.createCanvas ? deps.createCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
      const g = canvas.getContext("2d");
      if (!g) throw new CameraError("failed", "Couldn't draw the picture.");
      const r = coverRect(vw, vh, w, h);
      g.save();
      if (mirror) {
        g.translate(w, 0);
        g.scale(-1, 1);
      }
      g.drawImage(v, r.dx, r.dy, r.dw, r.dh);
      g.restore();
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
      if (!blob) throw new CameraError("failed", "Couldn't save the picture.");
      if (stream === s) armIdle();
      return blob;
    },
    stop() {
      halt("stop");
    },
    onStopped(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
