/**
 * The ONE adapter between Sound/Shoot/Export UI and the Flipbook engine
 * (Phase 22 F5). F2 implements `playback.ts`, `sound/*` and `camera/*` in
 * parallel; until the architect switches the `engine` object below to those
 * modules, simple fallbacks stand in: a camera and recorder that fail with
 * `CameraError("failed")`, a kit with names only and a sine for `renderKit`.
 * Nothing else in `tools/flipbook/{sound,shoot,panels}` imports engine code.
 *
 * Tests replace pieces with `setEngine({...})` (never a real camera or mic).
 */
import type { CreateCamera, CreatePlayer, CreateRecorder, EncodeWav, KitSound, Player, RenderKit, SoundSource, StartInterval } from "@/flipbook/api";
import { CameraError } from "@/flipbook/types";
import type { FlipDoc } from "@/flipbook/types";
import { FlipbookService, MediaService } from "@/lib/api";
import { createCamera as realCreateCamera } from "@/flipbook/camera/camera";
import { startInterval as realStartInterval } from "@/flipbook/camera/capture";
import { createPlayer as realCreatePlayer } from "@/flipbook/playback";
import { KIT as realKit, renderKit as realRenderKit } from "@/flipbook/sound/kit";
import { createRecorder as realCreateRecorder } from "@/flipbook/sound/recorder";
import { encodeWav as realEncodeWav } from "@/flipbook/sound/wav";

export { CameraError };

// ── fallbacks ───────────────────────────────────────────────────────────────

const KIT_NAMES: ReadonlyArray<readonly [string, KitSound["group"]]> = [
  ["pop", "cartoon"],
  ["blip", "cartoon"],
  ["boing", "cartoon"],
  ["whoosh", "cartoon"],
  ["zap", "cartoon"],
  ["thud", "cartoon"],
  ["click", "cartoon"],
  ["ding", "cartoon"],
  ["buzz", "cartoon"],
  ["swish", "cartoon"],
  ["splash", "cartoon"],
  ["tick", "cartoon"],
  ["chirp", "things"],
  ["rise", "things"],
  ["fall", "things"],
  ["wobble", "things"],
  ["sparkle", "things"],
  ["bonk", "things"],
  ["slide", "things"],
  ["kick", "drums"],
  ["snare", "drums"],
  ["hat", "drums"],
  ["clap", "drums"],
  ["shaker", "drums"],
];

const fallbackKit: readonly KitSound[] = KIT_NAMES.map(([id, group]) => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), group }));

const noDevice = (what: string): CameraError => new CameraError("failed", `${what} isn't available in this build yet`);

const fallbackCreateCamera: CreateCamera = () => ({
  devices: async () => [],
  start: async () => {
    throw noDevice("The camera");
  },
  capture: async () => {
    throw noDevice("The camera");
  },
  stop: () => undefined,
  live: false,
});

const fallbackCreateRecorder: CreateRecorder = () => ({
  start: async () => {
    throw noDevice("The microphone");
  },
  stop: async () => {
    throw noDevice("The microphone");
  },
  cancel: () => undefined,
  live: false,
  level: () => 0,
});

const fallbackCreatePlayer: CreatePlayer = () => {
  let playing = false;
  const p: Player = {
    play: () => {
      playing = true;
    },
    stop: () => {
      playing = false;
    },
    seek: () => undefined,
    get playing() {
      return playing;
    },
    onFrame: () => () => undefined,
    update: () => undefined,
    setMuted: () => undefined,
    dispose: () => undefined,
  };
  return p;
};

// ── bytes in and out of the webview (media URLs answer ≤ 4 MiB at a time) ───

const CHUNK = 4 * 1024 * 1024;

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let at = 0;
  for (;;) {
    const res = await fetch(url, { headers: { Range: `bytes=${at}-${at + CHUNK - 1}` } });
    const buf = new Uint8Array(await res.arrayBuffer());
    parts.push(buf);
    at += buf.length;
    const range = res.headers.get("Content-Range");
    const total = range ? Number(range.split("/")[1]) : NaN;
    if (res.status !== 206 || buf.length === 0 || (Number.isFinite(total) && at >= total)) break;
  }
  const out = new Uint8Array(at);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out.buffer;
}

let sharedCtx: AudioContext | null = null;
const audioCtx = (): AudioContext => (sharedCtx ??= new AudioContext());

/** A sound source for the preview player: decoded buffers by sound ID, cached. */
function realSoundSource(projectId: string): SoundSource {
  const cache = new Map<string, Promise<AudioBuffer | null>>();
  return {
    sound: (id) => {
      let p = cache.get(id);
      if (!p) {
        p = FlipbookService.SoundURL(projectId, id)
          .then(fetchBytes)
          .then((b) => audioCtx().decodeAudioData(b))
          .catch(() => null);
        cache.set(id, p);
      }
      return p;
    },
    music: () =>
      FlipbookService.MusicURL(projectId)
        .then((u) => (u ? fetchBytes(u) : null))
        .then((b) => (b ? audioCtx().decodeAudioData(b) : null))
        .catch(() => null),
  };
}

/** Decodes a local audio file to 48 kHz mono samples (for "Import sound"). */
async function realDecodeFile(path: string): Promise<{ samples: Float32Array; durationMs: number }> {
  const bytes = await fetchBytes(await MediaService.URLFor(path));
  const decoded = await audioCtx().decodeAudioData(bytes);
  const rate = 48000;
  const frames = Math.max(1, Math.round(decoded.duration * rate));
  const off = new OfflineAudioContext(1, frames, rate);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return { samples: rendered.getChannelData(0).slice(), durationMs: Math.round(decoded.duration * 1000) };
}

// ── the adapter ─────────────────────────────────────────────────────────────

export interface FlipEngine {
  createCamera: CreateCamera;
  createRecorder: CreateRecorder;
  startInterval: StartInterval;
  createPlayer(doc: FlipDoc, projectId: string): Player;
  KIT: readonly KitSound[];
  renderKit: RenderKit;
  encodeWav: EncodeWav;
  /** Decodes a local audio file for import (the real one needs the webview's audio). */
  decodeFile(path: string): Promise<{ samples: Float32Array; durationMs: number }>;
  /** True when the webview can do it: camera = getUserMedia, microphone = getUserMedia + MediaRecorder. */
  supports(kind: "camera" | "microphone"): boolean;
  /** The previous frame's ink as a transparent picture for the Shoot ghost; null until F1's renderer is wired. */
  ghostInk(projectId: string, doc: FlipDoc, frameId: string): Promise<string | null>;
}

const hasUserMedia = (): boolean => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";

// The real engine (F2), wired at integration. The fallbacks above stay for
// builds without WebAudio/getUserMedia and as test seams.
export const engine: FlipEngine = {
  createCamera: (o) => (hasUserMedia() ? realCreateCamera({ media: o?.media, idleMs: o?.idleMs }) : fallbackCreateCamera(o)),
  createRecorder: (o) => (hasUserMedia() && typeof MediaRecorder !== "undefined" ? realCreateRecorder({ media: o?.media, maxMs: o?.maxMs }) : fallbackCreateRecorder(o)),
  startInterval: (everyS, max, onShot) => realStartInterval(everyS, max, onShot),
  createPlayer: (doc, projectId) =>
    typeof AudioContext !== "undefined" ? realCreatePlayer(doc, realSoundSource(projectId), { ctx: audioCtx() }) : fallbackCreatePlayer(doc, realSoundSource(projectId)),
  KIT: realKit.length > 0 ? realKit : fallbackKit,
  renderKit: realRenderKit,
  encodeWav: realEncodeWav,
  decodeFile: realDecodeFile,
  supports: (kind) => hasUserMedia() && (kind === "camera" || typeof MediaRecorder !== "undefined"),
  ghostInk: async () => null,
};

/** Replaces parts of the adapter (the architect's wiring to F2, and tests). Returns an undo. */
export function setEngine(patch: Partial<FlipEngine>): () => void {
  const before = { ...engine };
  Object.assign(engine, patch);
  return () => {
    Object.assign(engine, before);
  };
}

/** Base64 of bytes without blowing the stack on big sounds. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(s);
}
