/**
 * Always recording: everything the mixer puts out goes to disk as 24-bit sound
 * while it plays, with every control change beside it. Only Jam's own output:
 * the microphone is never opened.
 */
import type { LiveEngine, LoggedEvent } from "@/blocks/live-audio/types";
import { JamService, type Jam } from "@/lib/api";

/** How often pieces go to disk: what a crash can lose. */
export const FLUSH_MS = 400;
/** The biggest piece sent in one call (frames), after a stall: about 1 MB of base64. A piece normally holds 400 ms (~150 kB, ~25 ms a call). */
export const CHUNK_FRAMES = 128_000;

export function toPcm24(frames: Float32Array): Uint8Array {
  const out = new Uint8Array(frames.length * 3);
  for (let i = 0; i < frames.length; i++) {
    const v = frames[i]!;
    const n = Math.round(Math.max(-1, Math.min(1, v === v ? v : 0)) * 8388607);
    out[i * 3] = n & 255;
    out[i * 3 + 1] = (n >> 8) & 255;
    out[i * 3 + 2] = (n >> 16) & 255;
  }
  return out;
}

export function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export class Recorder {
  /** Frames captured so far. */
  frames = 0;
  id = "";
  private token = "";
  private audio: Uint8Array[] = [];
  private lines: string[] = [];
  private audioSeq = 0;
  private logSeq = 0;
  private timer: ReturnType<typeof setInterval>;
  private sending: Promise<void>;
  private readonly offLog: () => void;
  private readonly offCapture: () => void;
  private ended: Promise<void>;
  private failed = false;

  constructor(
    engine: Pick<LiveEngine, "capture" | "onLog">,
    spec: Jam.BeginSpec,
    private readonly onProblem: (e: unknown) => void,
  ) {
    let done = () => {};
    this.ended = new Promise<void>((r) => (done = r));
    // Listening starts now; the pieces wait until the file exists.
    this.offLog = engine.onLog((e) => this.line(e));
    this.offCapture = engine.capture({
      data: (f) => {
        this.frames += f.length / 2;
        this.audio.push(toPcm24(f));
      },
      end: () => done(),
    });
    this.sending = JamService.BeginSession(spec).then((t) => {
      this.id = t.id;
      this.token = t.token;
    });
    this.sending.catch((e: unknown) => this.fail(e));
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
  }

  private line(e: LoggedEvent): void {
    this.lines.push(JSON.stringify(e));
  }

  private fail(e: unknown): void {
    if (this.failed) return;
    this.failed = true;
    this.onProblem(e);
  }

  /** The mixer's plan grew (a song joined, a device went in): the take keeps it. */
  replan(plan: Jam.BeginSpec["plan"], controls: Jam.BeginSpec["controls"]): Promise<void> {
    this.sending = this.sending.then(async () => {
      if (this.token) await JamService.UpdateSessionPlan(this.token, plan, controls);
    });
    this.sending = this.sending.catch((e: unknown) => this.fail(e));
    return this.sending;
  }

  /** Sends what has piled up, one call at a time and in order. */
  flush(): Promise<void> {
    this.sending = this.sending.then(async () => {
      if (!this.token) return;
      // Only what is here now: capture keeps arriving while pieces are sent, and
      // a loop that waited for an empty queue would never get back to the log.
      let left = this.audio.length;
      if (this.lines.length) {
        const text = `${this.lines.join("\n")}\n`;
        this.lines = [];
        await JamService.AppendLog(this.token, this.logSeq++, text);
      }
      while (left > 0 && this.audio.length) {
        let n = 0;
        let bytes = 0;
        while (n < left && n < this.audio.length && (n === 0 || bytes + this.audio[n]!.length <= CHUNK_FRAMES * 6)) bytes += this.audio[n++]!.length;
        left -= n;
        const piece = join(this.audio.splice(0, n));
        await JamService.AppendAudio(this.token, this.audioSeq++, base64(piece));
      }
    });
    this.sending = this.sending.catch((e: unknown) => this.fail(e));
    return this.sending;
  }

  /** Closes the session. A null result means nothing was heard. */
  async stop(): Promise<Jam.SessionInfo | null> {
    clearInterval(this.timer);
    this.offCapture();
    // The last frames come back from the audio thread; don't wait for ever.
    await Promise.race([this.ended, new Promise<void>((r) => setTimeout(r, 1500))]);
    this.offLog();
    await this.flush();
    if (!this.token) return null;
    const info = await JamService.EndSession(this.token);
    return info.id ? info : null;
  }
}
