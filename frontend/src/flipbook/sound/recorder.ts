/**
 * The Flipbook microphone recorder (SPEC §0.2, §1.6, §5.4). It listens only
 * between `start()` and `stop()`/`cancel()`; it also lets go of the microphone
 * after `maxMs` (60 s) and when the document becomes hidden (the audio recorded
 * so far is kept for `stop()`). Output: mono 48 kHz s16le WAV.
 */
import { CameraError } from "../types";
import { mapMediaError } from "../camera/errors";
import { encodeWav } from "./wav";

export const MAX_RECORD_MS = 60_000;
export const RECORD_RATE = 48000;

export interface RecorderExt {
  start(): Promise<void>;
  stop(): Promise<Uint8Array>;
  cancel(): void;
  readonly live: boolean;
  level(): number;
  /** Called when the recorder let go of the microphone by itself. */
  onAutoStop(fn: (reason: "max" | "hidden") => void): () => void;
}

export interface RecorderDeps {
  media?: MediaDevices;
  maxMs?: number;
  /** Test seams. */
  MediaRecorderCtor?: typeof MediaRecorder;
  createContext?: () => AudioContext;
  doc?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
}

export const RECORD_MIME_PREFERENCE = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/mp4"];

export function pickMime(ctor: Pick<typeof MediaRecorder, "isTypeSupported"> | undefined): string {
  if (!ctor || typeof ctor.isTypeSupported !== "function") return "";
  return RECORD_MIME_PREFERENCE.find((m) => ctor.isTypeSupported(m)) ?? "";
}

/** Mixes to mono and resamples (linear) to `rate`. */
export function toMono48k(buf: Pick<AudioBuffer, "sampleRate" | "numberOfChannels" | "length" | "getChannelData">, rate = RECORD_RATE): Float32Array {
  const n = buf.length;
  const mono = new Float32Array(n);
  const ch = Math.max(1, buf.numberOfChannels);
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] = (mono[i] as number) + (d[i] as number) / ch;
  }
  if (buf.sampleRate === rate) return mono;
  const outN = Math.max(1, Math.round((n * rate) / buf.sampleRate));
  const out = new Float32Array(outN);
  const step = buf.sampleRate / rate;
  for (let i = 0; i < outN; i++) {
    const p = i * step;
    const i0 = Math.min(n - 1, Math.floor(p));
    const i1 = Math.min(n - 1, i0 + 1);
    const f = p - i0;
    out[i] = (mono[i0] as number) * (1 - f) + (mono[i1] as number) * f;
  }
  return out;
}

export function createRecorder(deps: RecorderDeps = {}): RecorderExt {
  const maxMs = deps.maxMs ?? MAX_RECORD_MS;
  const doc = deps.doc ?? (typeof document !== "undefined" ? document : undefined);
  const listeners = new Set<(r: "max" | "hidden") => void>();

  let stream: MediaStream | null = null;
  let rec: MediaRecorder | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let chunks: Blob[] = [];
  let mime = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let finishing: Promise<Uint8Array> | null = null;
  let live = false;
  let buf: Uint8Array<ArrayBuffer> | null = null;

  const onVisibility = () => {
    if (doc && doc.visibilityState === "hidden" && live) autoStop("hidden");
  };

  function release(): void {
    live = false;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    doc?.removeEventListener("visibilitychange", onVisibility);
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = null;
    analyser = null;
    if (audioCtx) void audioCtx.close().catch(() => undefined);
  }

  function autoStop(reason: "max" | "hidden"): void {
    if (!live) return;
    void finish().catch(() => undefined);
    for (const fn of [...listeners]) fn(reason);
  }

  /** Stops the recorder and the microphone, then decodes. Idempotent: everyone gets the same promise. */
  function finish(): Promise<Uint8Array> {
    if (finishing) return finishing;
    const r = rec;
    finishing = (async () => {
      if (!r) throw new CameraError("failed", "The microphone isn't recording.");
      const stopped = new Promise<void>((resolve) => {
        if (r.state === "inactive") resolve();
        else r.addEventListener("stop", () => resolve(), { once: true });
      });
      try {
        if (r.state !== "inactive") r.stop();
      } catch {
        /* already stopped */
      }
      release();
      await stopped;
      const blob = new Blob(chunks, { type: mime || "audio/webm" });
      if (blob.size === 0) throw new CameraError("failed", "Nothing was recorded.");
      const decoder = makeContext();
      try {
        const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
        return encodeWav(toMono48k(decoded), RECORD_RATE, 1);
      } catch (e) {
        throw e instanceof CameraError ? e : new CameraError("failed", "The recording couldn't be read.");
      } finally {
        void decoder.close().catch(() => undefined);
      }
    })();
    return finishing;
  }

  function makeContext(): AudioContext {
    return deps.createContext ? deps.createContext() : new AudioContext();
  }

  return {
    get live() {
      return live;
    },
    async start() {
      if (live || finishing) throw new CameraError("failed", "Already recording.");
      const m = deps.media ?? (typeof navigator !== "undefined" ? navigator.mediaDevices : undefined);
      const Ctor = deps.MediaRecorderCtor ?? (typeof MediaRecorder !== "undefined" ? MediaRecorder : undefined);
      if (!m || typeof m.getUserMedia !== "function" || !Ctor) throw new CameraError("failed", "This window can't record sound.");
      let s: MediaStream;
      try {
        s = await m.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      } catch (e) {
        throw mapMediaError(e, "microphone");
      }
      stream = s;
      chunks = [];
      try {
        mime = pickMime(Ctor);
        rec = mime ? new Ctor(s, { mimeType: mime }) : new Ctor(s);
        rec.addEventListener("dataavailable", (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        });
        audioCtx = makeContext();
        try {
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 1024;
          audioCtx.createMediaStreamSource(s).connect(analyser);
          buf = new Uint8Array(analyser.fftSize);
        } catch {
          analyser = null; // no meter, still records
        }
        rec.start(250);
      } catch (e) {
        release();
        rec = null;
        audioCtx = null;
        throw mapMediaError(e, "microphone");
      }
      finishing = null;
      live = true;
      doc?.addEventListener("visibilitychange", onVisibility);
      timer = setTimeout(() => autoStop("max"), maxMs);
      if (doc && doc.visibilityState === "hidden") autoStop("hidden");
    },
    async stop() {
      if (!rec) throw new CameraError("failed", "The microphone isn't recording.");
      try {
        return await finish();
      } finally {
        rec = null;
        audioCtx = null;
        finishing = null;
      }
    },
    cancel() {
      const r = rec;
      const p = finishing;
      rec = null;
      finishing = null;
      chunks = [];
      if (p) void p.catch(() => undefined);
      if (r && r.state !== "inactive") {
        try {
          r.stop();
        } catch {
          /* ignore */
        }
      }
      release();
      audioCtx = null;
    },
    level() {
      if (!analyser || !buf) return 0;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const x = ((buf[i] as number) - 128) / 128;
        sum += x * x;
      }
      return Math.min(1, Math.sqrt(sum / buf.length) * 2.5);
    },
    onAutoStop(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

