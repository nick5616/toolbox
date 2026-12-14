/**
 * The Inbox voice-memo recorder (Phase 28 Part B, B0.3). It listens only
 * between `start()` and `stop()` / `cancel()` / `halt()`. It lets go of the
 * microphone by itself after `maxMs` (5 minutes), when the document becomes
 * hidden, when the track ends and whenever the window calls `halt()` (minimised,
 * asleep, covered). Auto-stopped audio is kept in memory only so the user can
 * press Save or Discard; nothing is written anywhere by this module.
 */

export const MAX_MEMO_MS = 5 * 60 * 1000;

export class VoiceError extends Error {
  constructor(
    readonly code: "denied" | "notFound" | "inUse" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "VoiceError";
  }
}

export interface VoiceClip {
  blob: Blob;
  /** File extension with its dot: ".m4a", ".webm", ".ogg". */
  ext: string;
  mime: string;
  ms: number;
}

export type StopReason = "max" | "hidden" | "ended" | "halt";

export interface VoiceRecorder {
  /** Starts the microphone and the recording. */
  start(): Promise<void>;
  /** The user stopped: returns what was recorded (also after an automatic stop). */
  stop(): Promise<VoiceClip>;
  /** Throws the recording away and releases the microphone. */
  cancel(): void;
  /** Releases the microphone now, keeping the audio for `stop()`. */
  halt(reason?: StopReason): void;
  readonly live: boolean;
  /** Called when the recorder let go of the microphone without being asked to stop. */
  onAutoStop(fn: (reason: StopReason) => void): () => void;
}

export interface VoiceDeps {
  media?: MediaDevices;
  maxMs?: number;
  MediaRecorderCtor?: typeof MediaRecorder;
  doc?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
  now?: () => number;
}

/** Preference order: AAC in MP4 (.m4a) when the webview can, else Opus. */
export const MEMO_MIMES: ReadonlyArray<readonly [string, string]> = [
  ["audio/mp4", ".m4a"],
  ["audio/webm;codecs=opus", ".webm"],
  ["audio/webm", ".webm"],
  ["audio/ogg;codecs=opus", ".ogg"],
];

export function pickMemoMime(ctor: Pick<typeof MediaRecorder, "isTypeSupported"> | undefined): { mime: string; ext: string } {
  if (ctor && typeof ctor.isTypeSupported === "function") {
    for (const [mime, ext] of MEMO_MIMES) if (ctor.isTypeSupported(mime)) return { mime, ext };
  }
  return { mime: "", ext: ".webm" };
}

function mapError(e: unknown): VoiceError {
  if (e instanceof VoiceError) return e;
  const name = typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : "";
  const msg = e instanceof Error && e.message ? e.message : String(e);
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new VoiceError("denied", "Toolbox isn't allowed to use the microphone.");
    case "NotFoundError":
    case "OverconstrainedError":
    case "DevicesNotFoundError":
      return new VoiceError("notFound", "No microphone found");
    case "NotReadableError":
    case "TrackStartError":
      return new VoiceError("inUse", "The microphone is being used by another app.");
    default:
      return new VoiceError("failed", msg || "The microphone couldn't start.");
  }
}

export function createVoiceRecorder(deps: VoiceDeps = {}): VoiceRecorder {
  const maxMs = deps.maxMs ?? MAX_MEMO_MS;
  const doc = deps.doc ?? (typeof document !== "undefined" ? document : undefined);
  const now = deps.now ?? (() => Date.now());
  const listeners = new Set<(r: StopReason) => void>();

  let stream: MediaStream | null = null;
  let rec: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let kind = { mime: "", ext: ".webm" };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let startedAt = 0;
  let endedAt = 0;
  let live = false;
  let finishing: Promise<VoiceClip> | null = null;
  let stopping: Promise<void> | null = null;

  const onVisibility = () => {
    if (doc && doc.visibilityState === "hidden" && live) halt("hidden");
  };

  /** Lets go of the microphone and the recorder's timers. The audio stays in `chunks`. */
  function release(): void {
    live = false;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    doc?.removeEventListener("visibilitychange", onVisibility);
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = null;
  }

  /** Stops the MediaRecorder once; every caller waits for its final data. */
  function stopRecorder(): Promise<void> {
    if (stopping) return stopping;
    const r = rec;
    if (!r) return Promise.resolve();
    stopping = new Promise<void>((resolve) => {
      r.addEventListener("stop", () => resolve(), { once: true });
      try {
        if (r.state !== "inactive") r.stop();
        else resolve();
      } catch {
        resolve();
      }
    });
    return stopping;
  }

  function finish(): Promise<VoiceClip> {
    if (finishing) return finishing;
    finishing = (async () => {
      if (!rec) throw new VoiceError("failed", "The microphone isn't recording.");
      const stopped = stopRecorder();
      if (live) endedAt = now();
      release();
      await stopped;
      const blob = new Blob(chunks, { type: kind.mime || "audio/webm" });
      if (blob.size === 0) throw new VoiceError("failed", "Nothing was recorded.");
      return { blob, ext: kind.ext, mime: kind.mime || "audio/webm", ms: Math.max(0, endedAt - startedAt) };
    })();
    return finishing;
  }

  function halt(reason: StopReason): void {
    if (!live) return;
    endedAt = now();
    void stopRecorder();
    release();
    for (const fn of [...listeners]) fn(reason);
  }

  return {
    get live() {
      return live;
    },
    async start() {
      if (live || rec) throw new VoiceError("failed", "Already recording.");
      const m = deps.media ?? (typeof navigator !== "undefined" ? navigator.mediaDevices : undefined);
      const Ctor = deps.MediaRecorderCtor ?? (typeof MediaRecorder !== "undefined" ? MediaRecorder : undefined);
      if (!m || typeof m.getUserMedia !== "function" || !Ctor) throw new VoiceError("failed", "This window can't record sound.");
      let s: MediaStream;
      try {
        s = await m.getUserMedia({ audio: true });
      } catch (e) {
        throw mapError(e);
      }
      stream = s;
      chunks = [];
      finishing = null;
      stopping = null;
      try {
        kind = pickMemoMime(Ctor);
        const r = kind.mime ? new Ctor(s, { mimeType: kind.mime }) : new Ctor(s);
        r.addEventListener("dataavailable", (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        });
        rec = r;
        r.start(500);
      } catch (e) {
        release();
        rec = null;
        throw mapError(e);
      }
      for (const t of s.getAudioTracks()) t.addEventListener("ended", () => stream === s && halt("ended"));
      live = true;
      startedAt = now();
      endedAt = 0;
      doc?.addEventListener("visibilitychange", onVisibility);
      timer = setTimeout(() => halt("max"), maxMs);
      if (doc && doc.visibilityState === "hidden") halt("hidden");
    },
    async stop() {
      if (!rec) throw new VoiceError("failed", "The microphone isn't recording.");
      try {
        return await finish();
      } finally {
        rec = null;
        finishing = null;
        stopping = null;
        chunks = [];
      }
    },
    cancel() {
      const had = rec !== null || live;
      if (had) void stopRecorder();
      release();
      rec = null;
      finishing = null;
      stopping = null;
      chunks = [];
    },
    halt,
    onAutoStop(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** A blob as base64 (what `InboxService.SaveVoiceMemo` takes). */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}

let factory: () => VoiceRecorder = () => createVoiceRecorder();

/** The recorder the Inbox window uses; tests replace it with one over a fake `MediaDevices`. */
export function newVoiceRecorder(): VoiceRecorder {
  return factory();
}

export function setVoiceRecorderFactory(f: (() => VoiceRecorder) | null): void {
  factory = f ?? (() => createVoiceRecorder());
}
