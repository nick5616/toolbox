/**
 * The audio thread: BoardCore inside an AudioWorklet. Only the clock reading
 * here (for the load figure) isn't deterministic; the sound is the core's.
 */
import { BoardCore } from "./core";
import type { FromWorklet, ToWorklet } from "./messages";
import { Shelf } from "./shelf";
import type { Wanted } from "./store";
import type { PcmBuffer, SoundPlan } from "./types";

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

const CAPTURE_FRAMES = 4096;
/** How far ahead sound is asked for. */
const AHEAD_SEC = 30;

interface Capture {
  id: number;
  buf: Float32Array;
  n: number;
}

class BoardProcessor extends AudioWorkletProcessor {
  private core = this.make();
  private shelf = new Shelf();
  /** Frames until what is needed is told again. */
  private untilWants = 0;
  private captures: Capture[] = [];
  private tick = 0;
  private busy = 0;
  private frames = 0;
  private load = 0;
  private alive = true;
  private spare = [new Float32Array(128), new Float32Array(128)] as const;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<ToWorklet>) => {
      try {
        this.message(e.data);
      } catch (err) {
        this.post({ t: "error", message: err instanceof Error ? err.message : String(err) });
      }
    };
  }

  private make(): BoardCore {
    return new BoardCore(sampleRate, { safety: true, onLog: (e) => this.post({ t: "log", e }) });
  }

  private post(m: FromWorklet, transfer?: Transferable[]): void {
    if (transfer) this.port.postMessage(m, transfer);
    else this.port.postMessage(m);
  }

  private setPlan(plan: SoundPlan): void {
    this.core.setPlan(plan, this.shelf.forPlan(plan));
    this.tick = this.core.tick;
  }

  private tellWants(): void {
    const best = new Map<PcmBuffer, Map<number, number>>();
    const add = (buf: PcmBuffer, k: number, urgency: number) => {
      let m = best.get(buf);
      if (!m) best.set(buf, (m = new Map()));
      if (urgency < (m.get(k) ?? Infinity)) m.set(k, urgency);
    };
    this.core.takeMisses(add);
    this.core.wants(AHEAD_SEC, add);
    const list: Wanted[] = [];
    for (const [buf, m] of best) for (const [k, u] of m) list.push([buf.id, k, u]);
    this.post({ t: "wants", list });
    this.untilWants = sampleRate / 4;
  }

  private message(m: ToWorklet): void {
    switch (m.t) {
      case "open":
      case "piece":
      case "drop": {
        const gone = this.shelf.take(m);
        if (gone) this.core.release(gone);
        return;
      }
      case "cue":
        this.core.cue(m.points);
        break;
      case "plan":
        if (m.fresh) this.core = this.make();
        this.setPlan(m.plan);
        break;
      case "play":
        this.core.play(m.from);
        break;
      case "stop":
        this.core.stop();
        break;
      case "seek":
        this.core.seek(m.sec);
        break;
      case "set":
        this.core.set(m.target, m.control, m.value, m.glide);
        break;
      case "setAt":
        this.core.setAt(m.sec, m.target, m.control, m.value, m.glide);
        break;
      case "capture":
        if (m.on) this.captures.push({ id: m.id, buf: new Float32Array(CAPTURE_FRAMES * 2), n: 0 });
        else {
          const c = this.captures.find((x) => x.id === m.id);
          if (!c) break;
          this.flush(c);
          this.captures = this.captures.filter((x) => x !== c);
          this.post({ t: "captureEnd", id: m.id });
        }
        break;
      case "ping":
        this.post({ t: "pong", time: m.time, frame: currentFrame });
        break;
      case "dispose":
        this.alive = false;
        break;
    }
    // something moved: say what is needed once it has applied
    if (m.t !== "ping" && m.t !== "capture") this.untilWants = 256;
  }

  private flush(c: Capture): void {
    if (!c.n) return;
    const frames = c.buf.slice(0, c.n * 2);
    c.n = 0;
    this.post({ t: "capture", id: c.id, frames }, [frames.buffer]);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || !out[0]) return this.alive;
    const L = out[0];
    const R = out[1] ?? this.spare[1];
    const n = L.length;
    const before = Date.now();
    this.core.process(L, R, n);
    this.busy += Date.now() - before;
    this.untilWants -= n;
    // a miss is asked for at once (at most every 20 ms)
    if (this.untilWants <= 0 || (this.core.hasMisses && this.untilWants < sampleRate / 4 - 1024)) this.tellWants();
    this.frames += n;
    if (this.frames >= sampleRate / 2) {
      const share = this.busy / ((this.frames / sampleRate) * 1000);
      this.load += (share - this.load) * 0.5;
      this.busy = this.frames = 0;
    }

    // Capture from the session's start, with the limiter's delay removed.
    const session = this.core.frame;
    if (session > 0 && this.captures.length) {
      const first = session - n - this.core.latency;
      for (const c of this.captures) {
        for (let i = Math.max(0, -first); i < n; i++) {
          c.buf[c.n * 2] = L[i]!;
          c.buf[c.n * 2 + 1] = R[i]!;
          if (++c.n === CAPTURE_FRAMES) this.flush(c);
        }
      }
    }

    if (this.core.tick !== this.tick) {
      this.tick = this.core.tick;
      this.post({
        t: "report",
        at: currentFrame + n,
        ids: this.core.levelIds,
        levels: this.core.levelData,
        meters: this.core.meterList().map((m) => [m.id, m.data]),
        sec: this.core.position,
        bpm: this.core.bpm,
        beat: this.core.beat,
        playing: this.core.playing,
        load: Math.min(1, this.load),
        missing: this.core.missing,
      });
    }
    return this.alive;
  }
}

registerProcessor("toolbox-board", BoardProcessor);
