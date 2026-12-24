/** The main thread's side of live playing: streaming the sounds in, the worklet, meters, the log and capture. */
import { speakers } from "@/lib/volume";
import workletUrl from "./worklet.ts?worker&url";
import { decodeBuiltin } from "./builtin";
import { planPaths, throwIfAborted, type UrlFor } from "./decode";
import { planWants } from "./plan";
import { soundFile } from "./ready";
import { Store, isBuiltin, type Ready, type Wanted } from "./store";
import { History, LEVEL_FIELDS, levelsFrom } from "./levels";
import type { FromWorklet, ToWorklet } from "./messages";
import type { CaptureSink, Levels, LiveEngine, LiveState, LoggedEvent, SoundPlan } from "./types";

/** Playing waits for what is heard within this many seconds of where it starts. */
const SOON_SEC = 2;

export interface EngineOptions {
  /** A context to use (tests); otherwise one is made at the plan's rate. */
  context?: AudioContext;
  /** Where the sound goes (default: the context's speakers). */
  destination?: AudioNode;
  /** Bytes of audio kept (about 300 MB). */
  maxBytes?: number;
  /** Gets a file ready as PCM (tests); the app's service by default. */
  ready?: Ready;
}

/** The engine also reports what went wrong on the audio thread. */
export interface Engine extends LiveEngine {
  readonly context: AudioContext | null;
  onError(cb: (message: string) => void): () => void;
  /** Gets files into the audio thread ahead of a plan that will use them, so what is playing carries on meanwhile. */
  preload(paths: string[], urlFor: UrlFor): Promise<void>;
}

function engine(opts: EngineOptions): Engine {
  let ctx: AudioContext | null = opts.context ?? null;
  let node: AudioWorkletNode | null = null;
  let starting: Promise<void> | null = null;
  let disposed = false;
  let waiting: Array<[ToWorklet, Transferable[] | undefined]> = [];
  const histories = new Map<string, History>();
  let ids: string[] = [];
  let data = new Float32Array(0);
  const meters = new Map<string, Float32Array>();
  const logs = new Set<(e: LoggedEvent) => void>();
  const states = new Set<(s: LiveState) => void>();
  const errors = new Set<(m: string) => void>();
  const sinks = new Map<number, CaptureSink>();
  let nextSink = 1;
  let report = { at: 0, sec: 0, bpm: 120, beat: 0, playing: false, load: 0, missing: 0 };
  let urls: UrlFor | null = null;
  /** The plan the audio thread has (or is about to). */
  let current: SoundPlan | null = null;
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

  const store = new Store({
    ready: opts.ready ?? soundFile,
    builtin: (p) => decodeBuiltin(p, urls!),
    urlFor: (p) => (urls ? urls(p) : Promise.reject(new Error("Load the plan's sounds first"))),
    send: (m, t) => send(m, t),
    bad: (name) => {
      for (const cb of errors) cb(`Couldn't read the sound in ${name}`);
    },
    budget: opts.maxBytes,
  });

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
    return { playing, sec, beat: report.sec > 0 ? (report.beat * sec) / report.sec : 0, bpm: report.bpm, latency, load: report.load, missing: report.missing };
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
      case "wants":
        void store.want("live", m.list);
        break;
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

  /** Counts the updates asked for: an older one is dropped. */
  let asked = 0;
  let presses = 0;

  /** What a plan reads just after `sec`, in the store's words. */
  let nth = 0;
  const soonAt = async (plan: SoundPlan, sec: number): Promise<void> => {
    const list: Wanted[] = planWants(plan, sec, SOON_SEC * 2);
    const mine = ++nth;
    await store.want("plan", list, SOON_SEC);
    // from here the audio thread says what it needs
    if (mine === nth) void store.want("plan", []);
  };

  /** Gets every file of a plan converted while it plays, a couple at a time. */
  const openRest = async (plan: SoundPlan): Promise<void> => {
    const paths = planPaths(plan);
    const next = async () => {
      for (let p; current === plan && !disposed && (p = paths.shift()) !== undefined; ) await store.open(p);
    };
    await Promise.all([next(), next()]);
  };

  const hand = async (plan: SoundPlan, signal: AbortSignal | undefined, fresh: boolean, soon?: number, old?: () => boolean): Promise<void> => {
    await start(plan.sampleRate);
    throwIfAborted(signal);
    for (const b of plan.buffers) if (b.file) store.files.set(b.path, b.file);
    if (planPaths(plan).length && !urls) throw new Error("Load the plan's sounds first");
    await Promise.all(planPaths(plan).filter(isBuiltin).map((p) => store.open(p)));
    await soonAt(plan, !fresh && report.playing ? state().sec : (soon ?? (fresh ? 0 : report.sec)));
    throwIfAborted(signal);
    if (old?.()) return; // what was read is kept; the newer plan follows
    current = plan;
    send({ t: "plan", plan, fresh });
    if (ctx) send({ t: "ping", time: ctx.currentTime });
    void openRest(plan);
  };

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
        store.retry();
        await hand(plan, signal, true, soon);
        histories.clear();
      });
    },
    preload(paths, urlFor) {
      urls = urlFor;
      return queue(async () => {
        await start(48000);
        await store.want("preload", paths.map((p): Wanted => [p, 0, SOON_SEC]), SOON_SEC);
        void store.want("preload", []);
      });
    },
    update(plan, soon) {
      const mine = ++asked;
      return queue(async () => {
        if (mine !== asked) return; // a newer plan is already waiting
        await hand(plan, undefined, false, soon, () => mine !== asked);
      });
    },
    cue(points) {
      send({ t: "cue", points: [...points] });
    },
    async play(fromSec) {
      wantPlaying = true;
      const mine = ++presses;
      await start(48000);
      if (ctx?.state === "suspended") await ctx.resume();
      await loading;
      if (current && !report.playing) await soonAt(current, fromSec ?? report.sec);
      if (mine !== presses) return; // stopped while the sound was coming
      if (ctx) send({ t: "ping", time: ctx.currentTime });
      send({ t: "play", from: fromSec });
    },
    stop() {
      wantPlaying = false;
      presses++;
      send({ t: "stop" });
    },
    seek(sec) {
      // the jump goes now; its sound is asked for alongside it
      if (current) void soonAt(current, sec);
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
      store.close();
      if (ctx && !opts.context && ctx.state !== "closed") await ctx.close();
    },
  };
}

/** One engine per window. The audio context is made at the first load, at the plan's rate. */
export function createLiveEngine(opts: EngineOptions = {}): Promise<Engine> {
  return Promise.resolve(engine(opts));
}
