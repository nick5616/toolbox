/**
 * The wall's sound. Each print's best eight seconds are rendered ahead of time
 * into a small buffer, so a hover answers at once; holding on carries on past
 * the eight seconds. Decoded songs live in the worker only while the wall is up.
 */
import { speakers } from "@/lib/volume";
import { decodeFile, pcmBytes, planPaths, type UrlFor } from "@/blocks/live-audio/decode";
import type { SoundPlan } from "@/blocks/live-audio/types";
import type { FromPreview, ToPreview } from "./preview.worker";
import { hush } from "../hear";
import { recall, remember, unpack } from "./previewStore";

export const PREVIEW_SECONDS = 8;
const RATE = 32000;
const FADE = 0.03;
/** A held print is mixed this much at a time. */
const HOLD_PIECE = 12;
/**
 * Decoded sound the worker may sit on. Every tempo makes its own copies, and
 * eight long stems are 250 MB a set: too small a hoard reads them all again for
 * every hover, which is heard as nothing at all.
 */
const HELD_BYTES = 700 * 1024 * 1024;

/** What a preview is made from: the plan and where the good part starts. */
export interface Take {
  plan: SoundPlan;
  from: number;
  /** Seconds left after `from`. */
  rest: number;
}

/** A preview being made. */
interface Making {
  done: Promise<AudioBuffer>;
  /** The first moments, or the whole thing if that comes first. */
  early: Promise<AudioBuffer>;
  give: (b: AudioBuffer) => void;
  /** The worker's number for it, once it is being mixed. */
  render: number | null;
  urgent: boolean;
  queued: boolean;
  go: () => void;
  fail: (e: Error) => void;
}

export interface Now {
  id: string;
  /** Held: it carries on when the pointer leaves. */
  held: boolean;
}

export class Previews {
  private ctx: AudioContext | null = null;
  private worker: Worker | null = null;
  /** Bytes of each file the worker holds, least recently used first. */
  private held = new Map<string, number>();
  /** Files a render is about to read; these are not given back. */
  private pins = new Map<string, number>();
  private decoding = new Map<string, Promise<void>>();
  private lane: Promise<void> = Promise.resolve();
  private waiting = new Map<number, { resolve: (b: [Float32Array, Float32Array]) => void; reject: (e: Error) => void }>();
  private ready = new Map<string, AudioBuffer>(); // by key
  private making = new Map<string, Making>();
  private queue: Making[] = [];
  private busy = false;
  private parts = new Map<number, (b: [Float32Array, Float32Array]) => void>();
  private sources: AudioBufferSourceNode[] = [];
  private gain: GainNode | null = null;
  private next = 1;
  private now: Now | null = null;
  private startedAt = 0;
  /** The early part is sounding and the rest is still being mixed. */
  private more = false;
  /** Milliseconds from asking to hearing, for the last few (for checks). */
  readonly waits: number[] = [];
  /** Seconds of nothing while a held print waited for its next piece (for checks). */
  readonly gaps: number[] = [];
  onChange: () => void = () => {};

  constructor(
    private readonly take: (id: string) => Promise<Take>,
    private readonly urlFor: UrlFor,
  ) {}

  get playing(): Now | null {
    return this.now;
  }

  /** True until the first click or key lets the page make sound. */
  get muted(): boolean {
    return this.ctx !== null && this.ctx.state !== "running";
  }

  private context(): AudioContext {
    this.ctx ??= new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    return this.ctx;
  }

  unlock(): void {
    const c = this.context();
    if (c.state === "suspended") void c.resume().then(() => this.onChange());
  }

  has(key: string): boolean {
    return this.ready.has(key);
  }

  /** 0..1 of the eight seconds, or -1. */
  progress(id: string): number {
    if (!this.ctx || this.now?.id !== id || !this.sources.length) return -1;
    return (this.ctx.currentTime - this.startedAt) / PREVIEW_SECONDS;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./preview.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<FromPreview>) => {
      const m = e.data;
      if (m.t === "part") {
        this.parts.get(m.id)?.([m.L, m.R]);
        return;
      }
      this.parts.delete(m.id);
      const at = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.t === "done") at?.resolve([m.L, m.R]);
      else at?.reject(new Error(m.message));
    };
    w.onerror = () => {
      for (const x of this.waiting.values()) x.reject(new Error("The preview stopped"));
      this.waiting.clear();
    };
    this.worker = w;
    return w;
  }

  private post(m: ToPreview, transfer: Transferable[] = []): void {
    this.ensureWorker().postMessage(m, transfer);
  }

  private async hear(plan: SoundPlan): Promise<void> {
    const ctx = this.context();
    // one file at a time: decoding costs several times the file while it runs
    for (const path of planPaths(plan)) await this.load(path, ctx);
  }

  private load(path: string, ctx: AudioContext): Promise<void> {
    const had = this.held.get(path);
    if (had !== undefined) {
      this.held.delete(path);
      this.held.set(path, had);
      return Promise.resolve();
    }
    let p = this.decoding.get(path);
    if (!p) {
      const worker = this.ensureWorker();
      p = this.lane
        .then(async () => {
          if (this.worker !== worker) throw new Error("Closed");
          const b = await decodeFile(path, this.urlFor, ctx);
          if (this.worker !== worker) throw new Error("Closed");
          this.held.set(path, pcmBytes(b));
          this.post({ t: "buffers", add: [b], drop: [] }, b.channels.map((c) => c.buffer as ArrayBuffer));
        })
        .finally(() => this.decoding.delete(path));
      this.lane = p.catch(() => {});
      this.decoding.set(path, p);
    }
    return p;
  }

  private pin(paths: string[], by: 1 | -1): void {
    for (const p of paths) {
      const n = (this.pins.get(p) ?? 0) + by;
      if (n > 0) this.pins.set(p, n);
      else this.pins.delete(p);
    }
  }

  private trim(): void {
    let total = 0;
    for (const n of this.held.values()) total += n;
    const drop: string[] = [];
    for (const [path, n] of this.held) {
      if (total <= HELD_BYTES) break;
      if (this.pins.has(path)) continue;
      drop.push(path);
      total -= n;
    }
    for (const path of drop) this.held.delete(path);
    if (drop.length) this.post({ t: "buffers", add: [], drop });
  }

  private buffer(L: Float32Array, R: Float32Array, rate: number, fadeIn: boolean): AudioBuffer {
    const fade = fadeIn ? Math.min(L.length, Math.round(FADE * rate)) : 0;
    for (let i = 0; i < fade; i++) {
      const g = i / fade;
      L[i]! *= g;
      R[i]! *= g;
    }
    const out = this.context().createBuffer(2, L.length, rate);
    out.copyToChannel(L as Float32Array<ArrayBuffer>, 0);
    out.copyToChannel(R as Float32Array<ArrayBuffer>, 1);
    return out;
  }

  private async render(plan: SoundPlan, from: number, secs: number, m?: Making, urgent = false): Promise<AudioBuffer> {
    const rate = this.context().sampleRate;
    const at = { ...plan, sampleRate: rate, stems: false, mix: true };
    const paths = planPaths(at);
    this.pin(paths, 1);
    try {
      await this.hear(at);
    } catch (e) {
      this.pin(paths, -1);
      throw e;
    }
    const id = this.next++;
    if (m) {
      m.render = id;
      this.parts.set(id, ([L, R]) => m.give(this.buffer(L, R, rate, true)));
    }
    const mixed = new Promise<[Float32Array, Float32Array]>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.post({ t: "render", id, plan: at, from, secs, urgent: urgent || (m?.urgent ?? false) });
    });
    // the worker has taken what it reads by now, so the rest may go
    this.pin(paths, -1);
    this.trim();
    const [L, R] = await mixed;
    return this.buffer(L, R, rate, m !== undefined);
  }

  private entry(key: string, id: string): Making {
    const had = this.making.get(key);
    if (had) return had;
    let give!: (b: AudioBuffer) => void;
    let fail!: (e: Error) => void;
    let finish!: (b: AudioBuffer) => void;
    const early = new Promise<AudioBuffer>((res, rej) => {
      give = res;
      fail = rej;
    });
    let lose!: (e: Error) => void;
    const done = new Promise<AudioBuffer>((res, rej) => {
      finish = res;
      lose = rej;
    });
    early.catch(() => {});
    done.catch(() => {});
    const m: Making = { done, early, give, render: null, urgent: false, queued: true, go: () => {}, fail: (e) => (fail(e), lose(e)) };
    m.go = () => {
      m.queued = false;
      void (async () => {
        const t = await this.take(id);
        const b = await this.render(t.plan, t.from, Math.min(PREVIEW_SECONDS, Math.max(1, t.rest)), m);
        this.keep(key, id, b);
        void remember(key, b);
        give(b);
        finish(b);
      })()
        .catch((e: unknown) => m.fail(e instanceof Error ? e : new Error(String(e))))
        .finally(() => {
          if (this.making.get(key) === m) this.making.delete(key);
          this.onChange();
        });
    };
    this.making.set(key, m);
    return m;
  }

  /** One at a time in the background, so the wall stays smooth. */
  private pump(): void {
    if (this.busy) return;
    const m = this.queue.shift();
    if (!m) return;
    if (!m.queued) return this.pump();
    this.busy = true;
    m.go();
    void m.done
      .catch(() => {})
      .finally(() => {
        this.busy = false;
        this.pump();
      });
  }

  /** The newest finished take of a print, even one made before it was warped. */
  private older(id: string): AudioBuffer | undefined {
    let found: AudioBuffer | undefined;
    for (const [k, b] of this.ready) if (k.startsWith(`${id}:`)) found = b;
    return found;
  }

  private keep(key: string, id: string, b: AudioBuffer): void {
    for (const k of this.ready.keys()) if (k.startsWith(`${id}:`)) this.ready.delete(k);
    this.ready.set(key, b);
  }

  /** Pointed at, and nothing to play yet. */
  get mixing(): boolean {
    return this.now !== null && !this.sources.length;
  }

  /** A take kept from an earlier session. */
  private async kept(key: string, id: string): Promise<AudioBuffer | null> {
    const had = this.ready.get(key);
    if (had) return had;
    const k = await recall(key);
    if (!k || !k.L.length) return null;
    const now = this.ready.get(key);
    if (now) return now;
    const b = this.context().createBuffer(2, k.L.length, k.rate);
    b.copyToChannel(unpack(k.L), 0);
    b.copyToChannel(unpack(k.R), 1);
    this.keep(key, id, b);
    this.onChange();
    return b;
  }

  /** Makes a preview ahead of time, unless an earlier session already did. */
  async make(key: string, id: string): Promise<AudioBuffer> {
    const had = await this.kept(key, id);
    if (had) return had;
    const fresh = !this.making.has(key);
    const m = this.entry(key, id);
    if (fresh) {
      this.queue.push(m);
      this.pump();
    }
    return m.done;
  }

  /** The one being pointed at doesn't queue behind the others. */
  private hurry(key: string, id: string): Making {
    const m = this.entry(key, id);
    m.urgent = true;
    if (m.queued) m.go();
    else if (m.render !== null) this.post({ t: "hurry", id: m.render });
    return m;
  }

  private start(buffer: AudioBuffer, when: number, offset = 0): void {
    const ctx = this.context();
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.connect(speakers(ctx));
    }
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.connect(this.gain);
    s.start(when, offset);
    this.sources.push(s);
    s.onended = () => {
      this.sources = this.sources.filter((x) => x !== s);
      if (!this.sources.length && this.now && !this.more) {
        this.now = null;
        this.onChange();
      }
    };
  }

  private silence(): void {
    this.more = false;
    for (const s of this.sources) {
      s.onended = null;
      s.stop();
      s.disconnect();
    }
    this.sources = [];
    this.gain?.disconnect();
    this.gain = null;
  }

  async play(key: string, id: string): Promise<void> {
    if (this.now?.id === id && this.sources.length) return;
    const asked = performance.now();
    hush();
    this.silence();
    this.now = { id, held: false };
    this.onChange();
    // an older take beats silence while the new one is mixed
    const had = (await this.kept(key, id)) ?? this.older(id);
    if (this.now?.id !== id || this.sources.length) return;
    if (!this.ready.has(key)) {
      if (had) void this.make(key, id).catch(() => {});
    }
    const m = had ? null : this.hurry(key, id);
    const first = had ?? (await m!.early.catch(() => null));
    if (!first || this.now?.id !== id || this.sources.length) return;
    const ctx = this.context();
    this.startedAt = ctx.currentTime;
    this.start(first, this.startedAt);
    this.waits.push(Math.round(performance.now() - asked));
    if (this.waits.length > 20) this.waits.shift();
    this.onChange();
    if (!m) return;
    this.more = true;
    const whole = await m.done.catch(() => null);
    if (this.now?.id !== id) return;
    this.more = false;
    if (!whole) return;
    const skip = first.duration;
    if (whole.duration <= skip + 0.01) return;
    // the rest of the eight seconds follows the early part without a seam
    const late = Math.max(0, ctx.currentTime - (this.startedAt + skip));
    this.start(whole, this.startedAt + skip + late, skip + late);
  }

  /** Keeps listening: the rest of the print follows the eight seconds. */
  async hold(key: string, id: string): Promise<void> {
    if (this.now?.id !== id) await this.play(key, id);
    if (this.now?.id !== id || this.now.held) return;
    this.now = { id, held: true };
    this.onChange();
    const t = await this.take(id);
    if (t.rest <= PREVIEW_SECONDS + 1) return;
    // In short pieces, each made while the one before it plays: one long mix
    // arrives after the eight seconds have run out.
    this.more = true;
    let at = PREVIEW_SECONDS;
    let when = this.startedAt + PREVIEW_SECONDS;
    while (at < t.rest - 0.5 && this.now?.id === id) {
      const piece = await this.render(t.plan, t.from + at, Math.min(HOLD_PIECE, t.rest - at), undefined, true);
      if (this.now?.id !== id) return;
      const late = this.context().currentTime - when;
      if (late > 0.05) this.gaps.push(late);
      when = Math.max(this.context().currentTime, when);
      this.start(piece, when);
      at += piece.duration;
      when += piece.duration;
      // no further ahead than one piece
      while (this.now?.id === id && when - this.context().currentTime > HOLD_PIECE) await new Promise((r) => setTimeout(r, 250));
    }
    this.more = false;
  }

  /** The pointer left, or focus moved on. A held print carries on. */
  leave(id: string): void {
    if (this.now?.id === id && !this.now.held) this.stop();
  }

  stop(): void {
    this.silence();
    this.now = null;
    this.onChange();
  }

  /** Gives back the decoded songs; the rendered previews stay. */
  release(): void {
    this.stop();
    this.worker?.terminate();
    this.worker = null;
    this.held.clear();
    this.pins.clear();
    this.decoding.clear();
    this.queue = [];
    this.parts.clear();
    for (const m of this.making.values()) m.fail(new Error("Closed"));
    this.making.clear();
    this.busy = false;
    for (const x of this.waiting.values()) x.reject(new Error("Closed"));
    this.waiting.clear();
  }

  dispose(): void {
    this.release();
    this.ready.clear();
    void this.ctx?.close();
    this.ctx = null;
  }
}
