/**
 * The wall's sound. Each print's best eight seconds are rendered ahead of time
 * into a small buffer, so a hover answers at once; holding on carries on past
 * the eight seconds. Decoded songs live in the worker only while the wall is up.
 */
import { decodeFile, planPaths, type UrlFor } from "@/blocks/live-audio/decode";
import type { SoundPlan } from "@/blocks/live-audio/types";
import type { FromPreview, ToPreview } from "./preview.worker";

export const PREVIEW_SECONDS = 8;
const RATE = 32000;
const FADE = 0.03;

/** What a preview is made from: the plan and where the good part starts. */
export interface Take {
  plan: SoundPlan;
  from: number;
  /** Seconds left after `from`. */
  rest: number;
}

export interface Now {
  id: string;
  /** Held: it carries on when the pointer leaves. */
  held: boolean;
}

export class Previews {
  private ctx: AudioContext | null = null;
  private worker: Worker | null = null;
  private sent = new Set<string>();
  private decoding = new Map<string, Promise<void>>();
  private waiting = new Map<number, { resolve: (b: [Float32Array, Float32Array]) => void; reject: (e: Error) => void }>();
  private ready = new Map<string, AudioBuffer>(); // by key
  private making = new Map<string, Promise<AudioBuffer>>();
  private sources: AudioBufferSourceNode[] = [];
  private gain: GainNode | null = null;
  private next = 1;
  private turn: Promise<unknown> = Promise.resolve();
  private now: Now | null = null;
  private startedAt = 0;
  /** Milliseconds from asking to hearing, for the last few (for checks). */
  readonly waits: number[] = [];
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
    await Promise.all(
      planPaths(plan).map((path) => {
        if (this.sent.has(path)) return Promise.resolve();
        let p = this.decoding.get(path);
        if (!p) {
          p = decodeFile(path, this.urlFor, ctx)
            .then((b) => {
              this.sent.add(path);
              this.post({ t: "buffers", add: [b], drop: [] }, b.channels.map((c) => c.buffer as ArrayBuffer));
            })
            .finally(() => this.decoding.delete(path));
          this.decoding.set(path, p);
        }
        return p;
      }),
    );
  }

  private async render(plan: SoundPlan, from: number, secs: number): Promise<AudioBuffer> {
    const at = { ...plan, sampleRate: this.context().sampleRate, stems: false, mix: true };
    await this.hear(at);
    const id = this.next++;
    const [L, R] = await new Promise<[Float32Array, Float32Array]>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.post({ t: "render", id, plan: at, from, secs });
    });
    const fade = Math.min(L.length, Math.round(FADE * at.sampleRate));
    for (let i = 0; i < fade; i++) {
      const g = i / fade;
      L[i]! *= g;
      R[i]! *= g;
    }
    const out = this.context().createBuffer(2, L.length, at.sampleRate);
    out.copyToChannel(L as Float32Array<ArrayBuffer>, 0);
    out.copyToChannel(R as Float32Array<ArrayBuffer>, 1);
    return out;
  }

  /** Makes a preview ahead of time; one at a time, so the wall stays smooth. */
  make(key: string, id: string): Promise<AudioBuffer> {
    const had = this.ready.get(key);
    if (had) return Promise.resolve(had);
    let p = this.making.get(key);
    if (p) return p;
    const run = async () => {
      const t = await this.take(id);
      const b = await this.render(t.plan, t.from, Math.min(PREVIEW_SECONDS, Math.max(1, t.rest)));
      this.ready.set(key, b);
      this.onChange();
      return b;
    };
    // the one being pointed at doesn't queue behind the others
    const asked = this.now?.id === id;
    p = asked ? run() : (this.turn = this.turn.catch(() => {}).then(run)) as Promise<AudioBuffer>;
    p = p.finally(() => this.making.delete(key));
    p.catch(() => {});
    this.making.set(key, p);
    return p;
  }

  private start(buffer: AudioBuffer, when: number): void {
    const ctx = this.context();
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.connect(ctx.destination);
    }
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.connect(this.gain);
    s.start(when);
    this.sources.push(s);
    s.onended = () => {
      this.sources = this.sources.filter((x) => x !== s);
      if (!this.sources.length && this.now) {
        this.now = null;
        this.onChange();
      }
    };
  }

  private silence(): void {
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
    this.silence();
    this.now = { id, held: false };
    this.onChange();
    const buffer = await this.make(key, id).catch(() => null);
    if (!buffer || this.now?.id !== id || this.sources.length) return;
    const ctx = this.context();
    this.startedAt = ctx.currentTime;
    this.start(buffer, this.startedAt);
    this.waits.push(Math.round(performance.now() - asked));
    if (this.waits.length > 20) this.waits.shift();
    this.onChange();
  }

  /** Keeps listening: the rest of the print follows the eight seconds. */
  async hold(key: string, id: string): Promise<void> {
    if (this.now?.id !== id) await this.play(key, id);
    if (this.now?.id !== id || this.now.held) return;
    this.now = { id, held: true };
    this.onChange();
    const t = await this.take(id);
    if (t.rest <= PREVIEW_SECONDS + 1) return;
    const more = await this.render(t.plan, t.from + PREVIEW_SECONDS, Math.min(90, t.rest - PREVIEW_SECONDS));
    if (this.now?.id === id && this.sources.length) this.start(more, Math.max(this.context().currentTime, this.startedAt + PREVIEW_SECONDS));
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
    this.sent.clear();
    this.decoding.clear();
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
