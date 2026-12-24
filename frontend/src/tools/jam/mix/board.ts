/**
 * The one door from the mixer's hands to the board. Where `jamBoard()` has a
 * method of the contract (types.ts) it is called; where it hasn't yet, the
 * stand-in below does something believable with today's board: it drives each
 * stem's level itself (so it can be heard), and keeps streams, chains and the
 * queue of its own. When the board's state carries `streams`, the state read
 * here is the board's and none of the stand-in's is used.
 */
import { ArrangeService } from "@/lib/api";
import { create } from "zustand";
import { jamBoard, songOf, urlFor, useJam, channelName, type Channel } from "../store";
import { sectionsOf } from "../storeSections";
import { dbOf, faderOf, makeRoom } from "./rule";
import type { Fx, MixBoard, MixState, Queued, Stream } from "./types";

export const COLORS = ["#ff5d62", "#4ea1ff", "#ffc24e", "#52dfc0", "#b58cff", "#ff9ad5", "#8fe36b", "#ffa46b", "#6fe3ff", "#e9d27a"];

type Stand = MixState & {
  of: Record<string, string>;
  /** A stem's own level, 0..1. */
  trim: Record<string, number>;
  raised: string[];
  held: string[];
  /** Streams that are stopped. */
  off: string[];
  made: number;
};

const empty: Stand = { streams: [], strict: false, pulls: {}, heard: {}, queue: [], chains: {}, of: {}, trim: {}, raised: [], held: [], off: [], made: 0 };
const useStand = create<Stand>(() => empty);
const put = useStand.setState;
const st = useStand.getState;

/** The board as it may be after the merge. */
const real = () => jamBoard() as unknown as Partial<MixBoard>;
const realState = (): Partial<MixState> => useJam.getState() as unknown as Partial<MixState>;
export const merged = (): boolean => Array.isArray(realState().streams);

/** What the stand-in borrows from today's board. */
interface Inside {
  engine: { state(): { sec: number; playing: boolean }; set(t: string, c: string, v: number): void; preload(p: string[], u: typeof urlFor): Promise<void> } | null;
  tracks: Map<string, { turns: Array<{ bar: number; amount: number }>; energy: number[] }>;
  measure(paths: string[]): Promise<void>;
  reload(): Promise<void>;
  listen(paths: string[], takeTempo: boolean): Promise<void>;
  corePos(): number;
}
const inside = () => jamBoard() as unknown as Inside;

export const streamOf = (c: Channel): string => (merged() ? c.side : (st().of[c.id] ?? ""));

export function mixState(): MixState {
  if (!merged()) return st();
  const s = useJam.getState() as unknown as MixState;
  return s;
}

/** A slice of the mixer's state, from whichever side holds it. */
export function useMix<T>(pick: (m: MixState) => T): T {
  const a = useStand((s) => (merged() ? null : pick(s)));
  const b = useJam((s) => (merged() ? pick(s as unknown as MixState) : null));
  return (merged() ? b : a) as T;
}
/** Which stem stands in which stream, as "channel:stream" words (stable to compare). */
export function useMembers(): string {
  const of = useStand((s) => s.of);
  return useJam((j) => j.channels.map((c) => `${c.id}:${merged() ? c.side : (of[c.id] ?? "")}`).join(" "));
}

// ---------- the stand-in ----------

const sent = new Map<string, number>();
/** While a song is coming on: today's board can't load sounds under a take, and any touch begins one. */
let arriving = false;

function level(channel: string, db: number): void {
  const v = db <= -59 ? -60 : Math.round(db * 4) / 4;
  if (Math.abs((useJam.getState().values[`${channel}/gain`] ?? 0) - v) < 0.2) return;
  if (sent.get(channel) === v && useJam.getState().pending[`${channel}/gain`] === v) return;
  sent.set(channel, v);
  jamBoard().set(channel, "gain", v);
}

/** Works out the pulls again and makes them heard. */
function settle(touch = true): void {
  if (merged()) return;
  const s = st();
  const channels = useJam.getState().channels;
  const stems = channels.map((c) => ({ id: c.id, stream: s.of[c.id] ?? "", role: c.role }));
  const room = s.strict ? { pulls: {}, heard: Object.fromEntries(s.streams.map((x) => [x.id, x.muted ? 0 : x.fader])) } : makeRoom(s.streams, stems, s.raised, new Set(s.held));
  put(room);
  if (!touch || arriving) return;
  for (const c of channels) {
    const stream = s.streams.find((x) => x.id === s.of[c.id]);
    if (!stream) continue;
    const silent = stream.muted || s.off.includes(stream.id);
    level(c.id, silent ? -60 : dbOf(stream.fader) + dbOf(s.trim[c.id] ?? 0.8) + (room.pulls[c.id]?.db ?? 0));
  }
}

/** Every channel on the stage belongs to a stream: by default, its song's. */
function adopt(): void {
  if (merged()) return;
  const s = st();
  const channels = useJam.getState().channels;
  const of: Record<string, string> = {};
  let streams = s.streams;
  let made = s.made;
  for (const c of channels) {
    let id = s.of[c.id];
    if (!id || !streams.some((x) => x.id === id)) {
      const song = songOf(c.path) || c.name;
      const found = streams.find((x) => x.name === song);
      if (found) id = found.id;
      else {
        id = `s${++made}`;
        streams = [...streams, { id, name: song, color: COLORS[(made - 1) % COLORS.length]!, fader: 0.8, muted: false }];
      }
    }
    of[c.id] = id;
  }
  // A stream she made herself may stand empty; one whose song left goes with it.
  const gone = new Set(Object.entries(s.of).filter(([c]) => !of[c]).map(([, id]) => id));
  streams = streams.filter((x) => !gone.has(x.id) || Object.values(of).includes(x.id));
  put({ of, streams, made });
  settle(false);
}

useJam.subscribe((j, was) => {
  if (j.projectId !== was.projectId && was.projectId) {
    sent.clear();
    put({ ...empty, queue: st().queue, strict: st().strict });
    useHands.setState({ riser: "", held: [], stopped: [] });
  }
  if (j.channels !== was.channels) adopt();
});
adopt();

const change = (id: string, p: Partial<Stream>) => put({ streams: st().streams.map((x) => (x.id === id ? { ...x, ...p } : x)) });

/** Where each stream's playhead stands away from the master's, once it has jumped. */
const offsets = new Map<string, number>();

let ramps = 0;
let fxCount = 0;
const chain = (target: string): Fx[] => st().chains[target] ?? [];
const setChain = (target: string, list: Fx[]) => put({ chains: { ...st().chains, [target]: list } });

const stand: MixBoard = {
  setFader(id, value) {
    const v = Math.max(0, Math.min(1, value));
    const was = st().streams.find((x) => x.id === id);
    if (!was) return;
    const raised = v > was.fader + 0.001 ? [id, ...st().raised.filter((x) => x !== id)] : st().raised;
    put({ raised });
    change(id, { fader: v });
    settle();
  },
  setStrict(on) {
    put({ strict: on });
    settle();
  },
  hold(target) {
    put({ held: [...new Set([...st().held, target])] });
    settle();
  },
  release(target) {
    put({ held: st().held.filter((x) => x !== target) });
    settle();
  },
  addStream(name) {
    const made = st().made + 1;
    const id = `s${made}`;
    put({ made, streams: [...st().streams, { id, name: name ?? `Stream ${st().streams.length + 1}`, color: COLORS[(made - 1) % COLORS.length]!, fader: 0.8, muted: false }] });
    return id;
  },
  removeStream(id) {
    if (Object.values(st().of).includes(id)) return;
    put({ streams: st().streams.filter((x) => x.id !== id), raised: st().raised.filter((x) => x !== id) });
    settle();
  },
  renameStream(id, name) {
    if (name.trim()) change(id, { name: name.trim() });
    settle(false);
  },
  moveChannel(channel, stream) {
    const c = useJam.getState().channels.find((x) => x.id === channel);
    if (!c) return;
    const from = st().of[channel];
    const to = stream === "new" ? stand.addStream(c.name) : stream;
    const of = { ...st().of, [channel]: to };
    put({ of });
    if (from && !Object.values(of).includes(from)) put({ streams: st().streams.filter((x) => x.id !== from), raised: st().raised.filter((x) => x !== from) });
    settle();
  },
  streamAt(id) {
    const j = useJam.getState();
    const mine = j.channels.filter((c) => st().of[c.id] === id);
    const c = mine.find((x) => x.role === "music" && x.durationMs) ?? mine.find((x) => x.durationMs);
    if (!c || !(c.bpm > 0)) return { sec: 0, bar: 0, bars: 0, part: "" };
    const bars = Math.max(1, Math.floor((c.durationMs - c.firstMs) / (240_000 / c.bpm) + 0.03));
    const bar4 = 240 / j.tempoBpm;
    const master = inside().engine?.state().sec ?? 0;
    const sec = (((master + (offsets.get(c.side) ?? 0)) % (bars * bar4)) + bars * bar4) % (bars * bar4);
    const bar = Math.floor(sec / bar4 + 0.001);
    const part = sectionsFor(c.path, bars).find((x) => bar >= x.bar && bar < x.bar + x.bars)?.name ?? "";
    return { sec, bar, bars, part };
  },
  jumpStream(id, bar) {
    const j = useJam.getState();
    const c = j.channels.find((x) => st().of[x.id] === id);
    const engine = inside().engine;
    if (!c || !engine) return;
    const at = stand.streamAt(id);
    const offset = (offsets.get(c.side) ?? 0) + ((bar - at.bar) * 240) / j.tempoBpm;
    offsets.set(c.side, offset);
    engine.set(c.side, "jump", Math.max(0, engine.state().sec + offset));
  },
  playStream(id, on) {
    put({ off: on ? st().off.filter((x) => x !== id) : [...new Set([...st().off, id])] });
    settle();
    if (on && !useJam.getState().playing) void jamBoard().play();
  },
  addFx(target, device) {
    const id = `fx${Date.now().toString(36)}${fxCount++}`;
    setChain(target, [...chain(target), { id, device, off: false, params: {} }]);
    return id;
  },
  setFx(target, id, p) {
    setChain(target, chain(target).map((x) => (x.id === id ? { ...x, ...p } : x)));
  },
  moveFx(target, id, to) {
    const list = [...chain(target)];
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return;
    list.splice(Math.max(0, to), 0, ...list.splice(i, 1));
    setChain(target, list);
  },
  removeFx(target, id) {
    setChain(target, chain(target).filter((x) => x.id !== id));
  },
  queueSongs(paths) {
    const on = new Set(useJam.getState().channels.map((c) => c.path));
    const songs = new Map<string, string[]>();
    for (const p of paths) if (!on.has(p) && !st().queue.some((q) => q.paths.includes(p))) songs.set(songOf(p) || channelName(p), [...(songs.get(songOf(p) || channelName(p)) ?? []), p]);
    const fresh: Queued[] = [...songs].map(([name, files]) => ({ id: `q${++ramps}`, name, paths: files, ready: false }));
    put({ queue: [...st().queue, ...fresh] });
    void (async () => {
      for (const q of fresh) {
        try {
          await inside().listen(q.paths, false);
          await inside().engine?.preload(q.paths, urlFor);
          await Promise.all(q.paths.map((p) => ArrangeService.Track(p)));
        } catch {
          // it comes in as it is
        }
        put({ queue: st().queue.map((x) => (x.id === q.id ? { ...x, ready: true } : x)) });
      }
    })();
  },
  bringIn(id, bars) {
    const q = st().queue.find((x) => x.id === id);
    if (!q) return;
    put({ queue: st().queue.filter((x) => x.id !== id) });
    // one at a time
    entries = entries.then(() => enter(q, bars)).catch(() => {});
  },
  unqueue(id) {
    put({ queue: st().queue.filter((x) => x.id !== id) });
  },
};

let entries: Promise<void> = Promise.resolve();
const roleOf = (name: string) => (/drum|beat|perc|kit/i.test(name) ? "drums" : /bass|808/i.test(name) ? "bass" : /vocal|voice|vox|acapella/i.test(name) ? "lead-vocal" : "music");

/** Puts a queued song on the stage, silent, and slides it up over `bars`. */
async function enter(q: Queued, bars: number): Promise<void> {
  const board = jamBoard();
  const b = inside();
  await board.start();
  const playing = useJam.getState().playing;
  const from = playing ? b.corePos() : undefined;
  arriving = true;
  await board.endSession();
  const j = useJam.getState();
  let n = j.channels.reduce((m, c) => Math.max(m, Number(c.id.slice(1)) || 0), 0);
  const made = st().made + 1;
  const stream = `s${made}`;
  const fresh: Channel[] = q.paths.map((path) => ({ id: `c${++n}`, name: channelName(path), path, role: roleOf(channelName(path)), side: stream, gainDb: 0, bpm: 0, firstMs: 0, durationMs: 0 }));
  put({ made, streams: [...st().streams, { id: stream, name: q.name, color: COLORS[(made - 1) % COLORS.length]!, fader: 0, muted: false }], of: { ...st().of, ...Object.fromEntries(fresh.map((c) => [c.id, stream])) } });
  useJam.setState({ channels: [...j.channels, ...fresh], values: { ...j.values, "master/xfade": 0, ...Object.fromEntries(fresh.map((c) => [`${c.id}/gain`, -60])) } });
  try {
    await b.measure(q.paths);
    await b.reload();
    if (playing) await board.play({ from });
  } finally {
    arriving = false;
  }
  // It leads from here: the others give way as it rises, unless her hand takes over.
  put({ raised: [stream, ...st().raised.filter((x) => x !== stream)] });
  useHands.setState({ riser: stream });
  const span = (bars * 240_000) / useJam.getState().tempoBpm;
  const t0 = performance.now();
  let last = 0;
  const step = () => {
    const s = st().streams.find((x) => x.id === stream);
    // Her hand on it ends the ride.
    if (!s || s.fader < last - 0.001 || s.fader > last + 0.001) return;
    const p = span ? Math.min(1, (performance.now() - t0) / span) : 1;
    change(stream, { fader: (last = 0.8 * p) });
    settle();
    if (p < 1) window.setTimeout(step, 100);
  };
  step();
}

const sectionCache = new Map<string, ReturnType<typeof sectionsOf>>();
export function sectionsFor(path: string, bars: number): ReturnType<typeof sectionsOf> {
  const key = `${path}:${bars}`;
  const had = sectionCache.get(key);
  if (had) return had;
  const t = inside().tracks?.get(path);
  if (!t || !bars) return [];
  const made = sectionsOf(t, bars);
  sectionCache.set(key, made);
  return made;
}

// ---------- the door ----------

/** What the hands did that the board's state doesn't say: who rose last, and what she holds. */
export const useHands = create<{ riser: string; held: string[]; stopped: string[] }>(() => ({ riser: "", held: [], stopped: [] }));

function note(name: keyof MixBoard, args: unknown[]): void {
  const h = useHands.getState();
  if (name === "setFader") {
    const was = mixState().streams.find((x) => x.id === args[0]);
    if (was && (args[1] as number) > was.fader + 0.001 && h.riser !== args[0]) useHands.setState({ riser: args[0] as string });
  } else if (name === "playStream") useHands.setState({ stopped: args[1] ? h.stopped.filter((x) => x !== args[0]) : [...new Set([...h.stopped, args[0] as string])] });
  else if (name === "hold") useHands.setState({ held: [...new Set([...h.held, args[0] as string])] });
  else if (name === "release") useHands.setState({ held: h.held.filter((x) => x !== args[0]) });
}

export const mix = new Proxy({} as MixBoard, {
  get(_, name: keyof MixBoard) {
    return (...args: unknown[]) => {
      note(name, args);
      const owner = real();
      const mine = owner[name] ? owner : stand;
      return (mine[name] as (...a: unknown[]) => unknown).apply(mine, args);
    };
  },
});

/** A stem's own level, 0..1 (its channel's gain on the merged board). */
export function stemLevel(channel: string): number {
  if (!merged()) return st().trim[channel] ?? 0.8;
  const j = useJam.getState();
  return faderOf(j.pending[`${channel}/gain`] ?? j.values[`${channel}/gain`] ?? j.channels.find((c) => c.id === channel)?.gainDb ?? 0);
}
export function useStemLevel(channel: string): number {
  useStand((s) => s.trim[channel]);
  useJam((j) => j.values[`${channel}/gain`]);
  return stemLevel(channel);
}
export function setStemLevel(channel: string, v: number): void {
  const f = Math.max(0, Math.min(1, v));
  if (merged()) return jamBoard().set(channel, "gain", dbOf(f));
  put({ trim: { ...st().trim, [channel]: f } });
  settle();
}

export const useHeld = (target: string): boolean => useHands((s) => s.held.includes(target));
export const useStopped = (stream: string): boolean => useHands((s) => s.stopped.includes(stream));
