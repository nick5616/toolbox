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
import type { CreateCamera, CreatePlayer, CreateRecorder, EncodeWav, IntervalTimer, KitSound, Player, RenderKit, SoundSource, StartInterval } from "@/flipbook/api";
import { CameraError } from "@/flipbook/types";
import type { FlipDoc } from "@/flipbook/types";
import { FlipbookService, MediaService } from "@/lib/api";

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

const fallbackRenderKit: RenderKit = () => {
  const rate = 48000;
  const n = Math.round(rate * 0.2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate) * (1 - i / n);
  return out;
};

const fallbackEncodeWav: EncodeWav = (samples, sampleRate, channels) => {
  const bytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const tag = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + bytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, bytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    v.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return new Uint8Array(buf);
};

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

const fallbackStartInterval: StartInterval = (everyS, max, onShot) => {
  let shots = 0;
  let next = Date.now() + everyS * 1000;
  let stopped = false;
  let handle: ReturnType<typeof setTimeout> | undefined;
  const tick = () => {
    if (stopped) return;
    void Promise.resolve(onShot()).finally(() => {
      shots++;
      if (shots >= max) {
        stopped = true;
        return;
      }
      next += everyS * 1000;
      handle = setTimeout(tick, Math.max(0, next - Date.now()));
    });
  };
  handle = setTimeout(tick, everyS * 1000);
  const timer: IntervalTimer = {
    stop: () => {
      stopped = true;
      if (handle !== undefined) clearTimeout(handle);
    },
    get shots() {
      return shots;
    },
    remaining: () => Math.max(0, next - Date.now()),
  };
  return timer;
};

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

export const engine: FlipEngine = {
  createCamera: fallbackCreateCamera,
  createRecorder: fallbackCreateRecorder,
  startInterval: fallbackStartInterval,
  createPlayer: (doc, projectId) => fallbackCreatePlayer(doc, realSoundSource(projectId)),
  KIT: fallbackKit,
  renderKit: fallbackRenderKit,
  encodeWav: fallbackEncodeWav,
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
