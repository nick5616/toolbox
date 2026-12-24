/** The main thread's side of live playing: decoding, the worklet, meters, the log and capture. */
import { speakers } from "@/lib/volume";
import workletUrl from "./worklet.ts?worker&url";
import { decodeFile, pcmBytes, planPaths, throwIfAborted, type UrlFor } from "./decode";
import { History, LEVEL_FIELDS, levelsFrom } from "./levels";
import type { FromWorklet, ToWorklet } from "./messages";
import type { CaptureSink, Levels, LiveEngine, LiveState, LoggedEvent, PcmBuffer, SoundPlan } from "./types";

/** Decoded audio kept in the audio thread. */
const MAX_BYTES = 1024 * 1024 * 1024;

/** With `soon`, sounds first heard within this many seconds are waited for; the rest are read while it plays. */
const SOON_SEC = 20;

export interface EngineOptions {
  /** A context to use (tests); otherwise one is made at the plan's rate. */
  context?: AudioContext;
  /** Where the sound goes (default: the context's speakers). */
  destination?: AudioNode;
  maxBytes?: number;
}

/** The engine also reports what went wrong on the audio thread. */
export interface Engine extends LiveEngine {
  readonly context: AudioContext | null;
  onError(cb: (message: string) => void): () => void;
  /** Decodes files into the audio thread ahead of a plan that will use them, so what is playing carries on meanwhile. */
  preload(paths: string[], urlFor: UrlFor): Promise<void>;
}

function engine(opts: EngineOptions): Engine {
  let ctx: AudioContext | null = opts.context ?? null;
  let node: AudioWorkletNode | null = null;
  let starting: Promise<void> | null = null;
  let disposed = false;
  let waiting: Array<[ToWorklet, Transferable[] | undefined]> = [];
  const cache = new Map<string, number>(); // path → bytes, in LRU order (held by the worklet)
  const decoding = new Map<string, Promise<PcmBuffer>>();
  const histories = new Map<string, History>();
  let ids: string[] = [];
  let data = new Float32Array(0);
  const meters = new Map<string, Float32Array>();
  const logs = new Set<(e: LoggedEvent) => void>();
  const states = new Set<(s: LiveState) => void>();
  const errors = new Set<(m: string) => void>();
  const sinks = new Map<number, CaptureSink>();
  let nextSink = 1;
  let report = { at: 0, sec: 0, bpm: 120, beat: 0, playing: false, load: 0 };
  let wantPlaying: boolean | null = null;
  let delay = 0.0015; // message to audio thread, measured
  let loading = Promise.resolve();

  const send = (m: ToWorklet, transfer?: Transferable[]): void => {
    if (disposed) return;
    if (!node) {
      waiting.push([m, transfer]);
      return;
    }
    if (transfer) node.port.postMessage(m, transfer);
    else node.port.postMessage(m);
  };

  /** Seconds the sound spends between the audio thread and the speakers. */
  const outputDelay = (): number => {
    if (!ctx) return 0;
    const stamp = ctx.getOutputTimestamp?.();
    const flight = stamp?.contextTime ? ctx.currentTime - stamp.contextTime : 0;
    return flight > 0 && flight < 1 ? flight : (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
  };

  const state = (): LiveState => {
    const sr = ctx?.sampleRate ?? 48000;
    const limiter = (Math.round(0.0015 * sr) + 1) / sr;
    const latency = delay + limiter + outputDelay();
    const playing = wantPlaying ?? report.playing;
    let sec = report.sec;
    if (ctx && report.playing) {
      const rate = report.beat > 0 && report.sec > 0 ? report.bpm / ((report.beat * 60) / report.sec) : 1;
      const since = Math.min(0.1, Math.max(-0.1, ctx.currentTime - report.at / sr));
      sec = Math.max(0, report.sec + (since - latency) * rate);
    }
    return { playing, sec, beat: report.sec > 0 ? (report.beat * sec) / report.sec : 0, bpm: report.bpm, latency, load: report.load };
  };

  const receive = (m: FromWorklet): void => {
    switch (m.t) {
      case "report": {
        ids = m.ids;
        data = m.levels as Float32Array<ArrayBuffer>;
        ids.forEach((id, i) => {
          let h = histories.get(id);
          if (!h) histories.set(id, (h = new History()));
          h.push(data[i * LEVEL_FIELDS + 1] ?? 0);
        });
        meters.clear();
        for (const [id, d] of m.meters) meters.set(id, d);
        report = m;
        if (wantPlaying === m.playing) wantPlaying = null;
        if (states.size) {
          const s = state();
          for (const cb of states) cb(s);
        }
        break;
      }
      case "log":
        for (const cb of logs) cb(m.e);
        break;
      case "capture":
        sinks.get(m.id)?.data(m.frames);
        break;
      case "captureEnd":
        sinks.get(m.id)?.end();
        sinks.delete(m.id);
        break;
      case "pong":
        if (ctx) delay = delay * 0.5 + 0.5 * Math.max(0, m.frame / ctx.sampleRate - m.time);
        break;
      case "error":
        for (const cb of errors) cb(m.message);
        break;
    }
  };

  const start = (rate: number): Promise<void> => {
    starting ??= (async () => {
      if (!ctx) {
        try {
          ctx = new AudioContext({ sampleRate: rate, latencyHint: "interactive" });
        } catch {
          ctx = new AudioContext({ latencyHint: "interactive" });
        }
      }
      await ctx.audioWorklet.addModule(workletUrl);
      if (disposed) return;
      node = new AudioWorkletNode(ctx, "toolbox-board", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      node.port.onmessage = (e: MessageEvent<FromWorklet>) => receive(e.data);
      node.onprocessorerror = () => {
        for (const cb of errors) cb("The audio engine stopped");
      };
      node.connect(opts.destination ?? speakers(ctx));
      const queued = waiting;
      waiting = [];
      for (const [m, t] of queued) send(m, t);
    })().catch((e: unknown) => {
      starting = null;
      throw new Error("Sound couldn't start", { cause: e });
    });
    return starting;
  };

  /** Decodes what the audio thread doesn't hold yet, one file at a time so what is playing isn't starved. */
  const read = async (paths: string[], urlFor: UrlFor | null, signal?: AbortSignal, old?: () => boolean): Promise<PcmBuffer[]> => {
    const missing = paths.filter((p) => !cache.has(p));
    if (missing.length && !urlFor) throw new Error("Load the plan's sounds first");
    const added: PcmBuffer[] = [];
    for (const path of missing) {
      throwIfAborted(signal);
      if (old?.()) break;
      let p = decoding.get(path);
      if (!p) {
        p = decodeFile(path, urlFor!, ctx!).finally(() => decoding.delete(path));
        decoding.set(path, p);
      }
      added.push(await p);
    }
    throwIfAborted(signal);
    return added;
  };

  /** Counts the updates asked for: an older one stops at the next file. */
  let asked = 0;
  /** Counts plans, so reading ahead for an old one stops. */
  let handed = 0;

  /** The files a plan is short of, the one heard soonest from `sec` first, with when that is (Infinity = never again). */
  const shortOf = (plan: SoundPlan, sec: number): Array<[string, number]> => {
    const need = new Map<string, number>();
    const pathOf = new Map(plan.buffers.map((b) => [b.id, b.path]));
    for (const l of plan.lanes)
      for (const c of l.clips ?? []) {
        const path = pathOf.get(c.buffer);
        if (path === undefined || cache.has(path)) continue;
        const at = c.atSec + c.sec <= sec ? Infinity : Math.max(0, c.atSec - sec);
        need.set(path, Math.min(need.get(path) ?? Infinity, at));
      }
    return [...need].sort((a, b) => a[1] - b[1]);
  };

  /** Reads the rest of a plan's files while it already plays, whatever is heard next first. */
  const readOn = async (plan: SoundPlan, urlFor: UrlFor, mine: number): Promise<void> => {
    for (let next; mine === handed && !disposed && (next = shortOf(plan, state().sec)[0]); ) {
      const path = next[0];
      try {
        const [b] = await read([path], urlFor);
        if (mine !== handed || !b) return;
        cache.set(path, pcmBytes(b));
        send({ t: "buffers", add: [b], drop: [] }, b.channels.map((c) => c.buffer));
        send({ t: "plan", plan, fresh: false });
      } catch (e) {
        if (mine === handed) for (const cb of errors) cb(e instanceof Error ? e.message : String(e));
        return;
      }
    }
  };

  const hand = async (plan: SoundPlan, urlFor: UrlFor | null, signal: AbortSignal | undefined, fresh: boolean, soon?: number, old?: () => boolean): Promise<void> => {
    const mine = ++handed;
    await start(plan.sampleRate);
    throwIfAborted(signal);
    const all = planPaths(plan);
    const later = new Set(soon === undefined ? [] : shortOf(plan, soon).filter(([, at]) => at > SOON_SEC).map(([p]) => p));
    const paths = all.filter((p) => !later.has(p));
    const added = await read(paths, urlFor, signal, old);
    for (const p of paths) {
      const bytes = cache.get(p);
      if (bytes === undefined) continue;
      cache.delete(p);
      cache.set(p, bytes); // newest
    }
    for (const b of added) if (!cache.has(b.id)) cache.set(b.id, pcmBytes(b));
    let total = 0;
    for (const b of cache.values()) total += b;
    const drop: string[] = [];
    const inPlan = new Set(all);
    for (const [path, bytes] of cache) {
      if (total <= (opts.maxBytes ?? MAX_BYTES)) break;
      if (inPlan.has(path)) continue;
      drop.push(path);
      cache.delete(path);
      total -= bytes;
    }
    if (added.length || drop.length) send({ t: "buffers", add: added, drop }, added.flatMap((b) => b.channels.map((c) => c.buffer)));
    if (old?.()) return; // what was read is kept; the newer plan follows
    send({ t: "plan", plan, fresh });
    if (ctx) send({ t: "ping", time: ctx.currentTime });
    if (later.size && urlFor) void readOn(plan, urlFor, mine);
  };

  let urls: UrlFor | null = null;
  const queue = (job: () => Promise<void>): Promise<void> => {
    const p = loading.then(job);
    loading = p.catch(() => {});
    return p;
  };

  return {
    get context() {
      return ctx;
    },
    load(plan, urlFor, signal, soon) {
      urls = urlFor;
      return queue(async () => {
        await hand(plan, urlFor, signal, true, soon);
        histories.clear();
      });
    },
    preload(paths, urlFor) {
      return queue(async () => {
        await start(48000);
        const added = await read(paths, urlFor);
        for (const b of added) if (!cache.has(b.id)) cache.set(b.id, pcmBytes(b));
        if (added.length) send({ t: "buffers", add: added, drop: [] }, added.flatMap((b) => b.channels.map((c) => c.buffer)));
      });
    },
    update(plan, soon) {
      const mine = ++asked;
      return queue(async () => {
        if (mine !== asked) return; // a newer plan is already waiting
        await hand(plan, urls, undefined, false, soon, () => mine !== asked);
      });
    },
    async play(fromSec) {
      wantPlaying = true;
      await start(48000);
      if (ctx?.state === "suspended") await ctx.resume();
      await loading;
      if (ctx) send({ t: "ping", time: ctx.currentTime });
      send({ t: "play", from: fromSec });
    },
    stop() {
      wantPlaying = false;
      send({ t: "stop" });
    },
    seek(sec) {
      send({ t: "seek", sec });
    },
    set(target, control, value, glide) {
      if (ctx?.state === "suspended") void ctx.resume();
      send({ t: "set", target, control, value, glide });
    },
    setAt(sec, target, control, value, glide) {
      send({ t: "setAt", sec, target, control, value, glide });
    },
    state,
    levels(id): Levels {
      const i = ids.indexOf(id);
      return levelsFrom(data, i < 0 ? data.length : i * LEVEL_FIELDS);
    },
    meters(insertId) {
      return meters.get(insertId) ?? null;
    },
    history(id, seconds) {
      return (histories.get(id) ?? new History()).last(seconds);
    },
    onLog(cb) {
      logs.add(cb);
      return () => logs.delete(cb);
    },
    onState(cb) {
      states.add(cb);
      return () => states.delete(cb);
    },
    onError(cb) {
      errors.add(cb);
      return () => errors.delete(cb);
    },
    capture(sink) {
      const id = nextSink++;
      sinks.set(id, sink);
      send({ t: "capture", id, on: true });
      return () => send({ t: "capture", id, on: false });
    },
    async dispose() {
      if (disposed) return;
      send({ t: "dispose" });
      disposed = true;
      for (const s of sinks.values()) s.end();
      sinks.clear();
      node?.disconnect();
      node = null;
      cache.clear();
      if (ctx && !opts.context && ctx.state !== "closed") await ctx.close();
    },
  };
}

/** One engine per window. The audio context is made at the first load, at the plan's rate. */
export function createLiveEngine(opts: EngineOptions = {}): Promise<Engine> {
  return Promise.resolve(engine(opts));
}
