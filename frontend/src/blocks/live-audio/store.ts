/**
 * The main thread's side of streaming: gets files ready, fetches the pieces
 * that are asked for (soonest first), hands them over and, over budget, takes
 * the least recently used back. It keeps no samples itself.
 */
import { PIECE_FRAMES, PIECE_MARGIN } from "./types";
import type { ToShelf } from "./shelf";

export interface SoundFile { path: string; frames: number; channels: number }
export type UrlFor = (path: string) => Promise<string>;
/** Gets a sound ready as raw PCM (the app's SoundFile service). */
export type Ready = (file: string) => Promise<SoundFile>;
/** A file's path in a plan, a piece of it, and how many seconds until it is heard. */
export type Wanted = readonly [path: string, piece: number, urgency: number];

/**
 * Sounds a tool computes itself ("builtin:…", "cabinet:…"): no file behind
 * them, decoded by the window. (A drive letter is one letter.)
 */
export const isBuiltin = (path: string): boolean => /^[a-z]{2,}:/i.test(path);

export const BUDGET = 300 * 1024 * 1024;
const AT_ONCE = 3;
/** Files this short are one piece, held whole. */
const WHOLE_FRAMES = 20 * 48000;

export interface StoreOptions {
  ready: Ready;
  urlFor: UrlFor;
  /** A built-in sound as interleaved 48 kHz samples. */
  builtin?(path: string): Promise<{ data: Int16Array; nch: number }>;
  send(m: ToShelf, transfer?: Transferable[]): void;
  /** A file that can't be read: once each. */
  bad(name: string, error: unknown): void;
  budget?: number;
  fetch?: typeof fetch;
}

interface Meta { pcm: string; frames: number; nch: number; hop: number }
interface Held { path: string; k: number; bytes: number }

export class Store {
  /** Plan path → the file behind it, when they differ. */
  readonly files = new Map<string, string>();
  private readonly metas = new Map<string, Promise<Meta | null>>();
  private readonly whole = new Set<string>();
  private readonly bad = new Set<string>();
  /** In the order they were last wanted: the first is the first to go. */
  private readonly held = new Map<string, Held>();
  private readonly sets = new Map<string, Map<string, Wanted>>();
  private readonly flying = new Set<string>();
  private waiting: Array<{ keys: string[]; done: () => void }> = [];
  private closed = false;
  private readonly pinned = new Set<string>();
  private readonly asked = new Set<{ cancel?: () => unknown }>();
  /** Bytes of audio handed over and not taken back. */
  bytes = 0;

  constructor(private readonly opts: StoreOptions) {}

  /** Gets a file ready; null if it can't be read. */
  open(path: string): Promise<Meta | null> {
    let m = this.metas.get(path);
    if (!m && isBuiltin(path) && this.opts.builtin) {
      // held whole for good: they are tiny and can't be fetched in pieces
      m = this.opts.builtin(path).then(
        ({ data, nch }) => {
          const frames = data.length / nch;
          const meta: Meta = { pcm: "", frames, nch, hop: Math.max(1, frames) };
          this.whole.add(path);
          this.pinned.add(path);
          if (!this.closed) {
            this.opts.send({ t: "open", path, frames, nch, hop: meta.hop });
            this.opts.send({ t: "piece", path, k: 0, data }, [data.buffer]);
          }
          return meta;
        },
        (e: unknown) => {
          this.fail(path, e);
          return null;
        },
      );
      this.metas.set(path, m);
    }
    if (!m) {
      const file = this.files.get(path) ?? path;
      const asked = this.opts.ready(file) as Promise<SoundFile> & { cancel?: () => unknown };
      this.asked.add(asked);
      m = asked.finally(() => this.asked.delete(asked)).then(
        (f) => {
          const whole = f.frames <= WHOLE_FRAMES;
          if (whole) this.whole.add(path);
          const meta: Meta = { pcm: f.path, frames: f.frames, nch: f.channels, hop: whole ? Math.max(1, f.frames) : PIECE_FRAMES };
          if (!this.closed) this.opts.send({ t: "open", path, frames: meta.frames, nch: meta.nch, hop: meta.hop });
          return meta;
        },
        (e: unknown) => {
          if (this.closed) return null;
          this.fail(path, e);
          // nothing will come: don't count it as missing
          this.opts.send({ t: "open", path, frames: 0, nch: 2, hop: 1 });
          return null;
        },
      );
      this.metas.set(path, m);
    }
    return m;
  }

  private fail(path: string, e: unknown): void {
    if (this.bad.has(path)) return;
    this.bad.add(path);
    const name = (this.files.get(path) ?? path).split(/[\\/]/).pop() ?? path;
    this.opts.bad(name, e);
  }

  private key(path: string, k: number): string {
    return `${path}\u0000${this.whole.has(path) ? 0 : k}`;
  }

  /**
   * Replaces what `who` wants. Resolves once those heard within `within`
   * seconds are in (or can't be).
   */
  want(who: string, list: readonly Wanted[], within = -1): Promise<void> {
    const set = new Map<string, Wanted>();
    for (const w of list) {
      const key = this.key(w[0], w[1]);
      const was = set.get(key);
      if (!was || w[2] < was[2]) set.set(key, w);
    }
    this.sets.set(who, set);
    for (const key of set.keys()) {
      const h = this.held.get(key);
      if (h) {
        this.held.delete(key);
        this.held.set(key, h);
      }
    }
    const keys = [...set].filter(([, w]) => w[2] <= within).map(([k]) => k);
    const p = new Promise<void>((done) => this.waiting.push({ keys, done }));
    this.pump();
    return p;
  }

  private urgency(key: string): number {
    let u = Infinity;
    for (const set of this.sets.values()) u = Math.min(u, set.get(key)?.[2] ?? Infinity);
    return u;
  }

  private settled(key: string): boolean {
    const path = key.slice(0, key.indexOf("\u0000"));
    // a whole file is one piece, whatever number it was asked for by
    return this.bad.has(path) || this.pinned.has(path) || this.held.has(key) || (this.whole.has(path) && this.held.has(`${path}\u0000` + "0"));
  }

  private check(): void {
    this.waiting = this.waiting.filter((w) => {
      // what nobody wants any more isn't waited for
      if (!this.closed && !w.keys.every((k) => this.settled(k) || (!this.flying.has(k) && this.urgency(k) === Infinity))) return true;
      w.done();
      return false;
    });
  }

  private next(skip: Set<string>): [string, Wanted] | null {
    let best: [string, Wanted] | null = null;
    for (const set of this.sets.values())
      for (const [key, w] of set) {
        if ((best && w[2] >= best[1][2]) || skip.has(key) || this.flying.has(key) || this.settled(key)) continue;
        best = [key, w];
      }
    return best;
  }

  private pump(): void {
    const skip = new Set<string>();
    while (!this.closed && this.flying.size < AT_ONCE) {
      const n = this.next(skip);
      if (!n) break;
      const [key, [path, k, urgency]] = n;
      skip.add(key);
      this.flying.add(key);
      void this.get(key, path, k, urgency)
        .catch((e: unknown) => this.fail(path, e))
        .finally(() => {
          this.flying.delete(key);
          this.pump();
        });
    }
    this.check();
  }

  private async get(key: string, path: string, piece: number, urgency: number): Promise<void> {
    const meta = await this.open(path);
    if (!meta || this.closed) return;
    const k = this.whole.has(path) ? 0 : piece;
    const at = this.key(path, k);
    const from = Math.max(0, k * meta.hop - PIECE_MARGIN);
    const to = Math.min(meta.frames, (k + 1) * meta.hop + PIECE_MARGIN);
    const bytes = Math.max(0, to - from) * meta.nch * 2;
    if (this.held.has(at) || this.pinned.has(path)) return;
    if (!bytes || !this.room(bytes, urgency)) {
      // nothing to read, or no room for something so far off: don't ask again
      for (const set of this.sets.values()) set.delete(key);
      for (const w of this.waiting) w.keys = w.keys.filter((x) => x !== key);
      return;
    }
    this.bytes += bytes;
    try {
      const data = await this.read(meta.pcm, from * meta.nch * 2, bytes);
      if (this.closed) return;
      this.held.set(at, { path, k, bytes });
      this.opts.send({ t: "piece", path, k, data }, [data.buffer]);
    } catch (e) {
      this.bytes -= bytes;
      throw e;
    }
  }

  private async read(pcm: string, start: number, bytes: number): Promise<Int16Array> {
    const url = await this.opts.urlFor(pcm);
    const out = new Uint8Array(bytes);
    for (let n = 0; n < bytes; ) {
      const res = await (this.opts.fetch ?? fetch)(url, { headers: { Range: `bytes=${start + n}-${start + bytes - 1}` } });
      if (!res.ok) throw new Error(`Couldn't read the sound (${res.status})`);
      const part = new Uint8Array(await res.arrayBuffer());
      // in one answer (the usual way): no second copy of it
      if (n === 0 && res.status === 206 && part.length === bytes) return new Int16Array(part.buffer);
      // a server without ranges answers with all of it
      const got = res.status === 200 ? part.subarray(start + n) : part;
      if (!got.length) throw new Error("The sound stops short");
      out.set(got.subarray(0, bytes - n), n);
      n += got.length;
    }
    return new Int16Array(out.buffer);
  }

  /** Makes room, never by taking what is under a playhead. */
  private room(bytes: number, urgency: number): boolean {
    const budget = this.opts.budget ?? BUDGET;
    while (this.bytes + bytes > budget) {
      let victim: string | null = null;
      let far = urgency;
      for (const key of this.held.keys()) {
        const u = this.urgency(key);
        if (u === Infinity) {
          victim = key;
          break;
        }
        if (u > far && u > 0) {
          far = u;
          victim = key;
        }
      }
      if (victim === null) return urgency === 0;
      const h = this.held.get(victim)!;
      this.held.delete(victim);
      this.bytes -= h.bytes;
      this.opts.send({ t: "drop", path: h.path, k: h.k });
    }
    return true;
  }

  /** Files that couldn't be read are tried again from here on. */
  retry(): void {
    for (const path of this.bad) this.metas.delete(path);
    this.bad.clear();
  }

  close(): void {
    this.closed = true;
    for (const a of this.asked) void a.cancel?.();
    this.sets.clear();
    this.held.clear();
    this.check();
  }
}
