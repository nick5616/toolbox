/**
 * Jam's board: the channels on the stage, where every control sits, and the
 * session being recorded. The window reads `useJam`; everything that makes
 * noise happens in `JamBoard` (one per window, from `jamBoard()`).
 *
 *   const board = jamBoard();
 *   board.set("c1", "filter", -0.4);        // a knob (never snapped)
 *   board.toggle("c1", "mute");             // follows Snap
 *   board.loop("a", 1);  board.jump("a", -4);  board.panic();
 */
import { create } from "zustand";
import { createLiveEngine, type Engine } from "@/blocks/live-audio";
import type { LoggedEvent, SoundChord, SoundEvent } from "@/blocks/live-audio/types";
import { grabLoose } from "@/blocks/loose-sounds";
import { toast } from "@/components";
import { ArrangeService, JamService, JobStatus, MediaService } from "@/lib/api";
import type { Jam } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { device } from "@/blocks/dsp/registry";
import { deckNumber } from "@/blocks/live-audio/auto";
import { fetchWhole } from "@/lib/wholeFile";
import { matched, movedBy, shiftKey, sitsBest } from "@/lib/keys";
import { pickArt, songArt } from "@/lib/songArt";
import { useJobs } from "@/state/jobs";
import { channelNames, control, controlsOn, isStream, engineControl, placeOf, toReal, type ControlDef } from "./controls";
import { sectionsOf, type MapSection } from "./storeSections";
import { bySong, gather, loadSongFolders } from "@/lib/gather";
import { songName } from "@/lib/songName";
import { follow, Odometer, Replay, restClocks, sidePos, type SideClocks } from "./storeTransport";
import { controlTable, keyOf, openingEvents, planOf, rateOf, restOf, SAMPLE_RATE, SIDES, targetsOf, valueOf, type Board, type BoardChannel, type Copy, type PlanFx } from "./storePlan";
import { colorOf, loopOf, mod, soundingAt } from "./storeMix";
import { remember, useEarlier } from "./mix/earlier";
import { dbOf, faderOf } from "./mix/rule";
import { allot, faderAt, faderDb, kindsOf, limitsOf, LIMITS, type Limits, type Memory, type SlotsInput } from "./mix/slots";
import { drift, groove, landing, match, phraseAt } from "./mix/sync";
import type { Fx, KeyMatch, MixBoard, MixState, Queued, Stream, SyncState, Tune } from "./mix/types";
import { Recorder } from "./storeRecorder";
import { backPlan } from "./storeRewind";
import { AutoDj, songKey, type Desk, type Going } from "./storeAutopilot";
import type { Candidate, Turn } from "./autopilot";

/** How many songs a folder puts straight on an empty stage. */
const STAGE_AT_ONCE = 4;

export const AUDIO_EXTS = ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff", "wma"];
export const isAudioPath = (p: string): boolean => AUDIO_EXTS.includes(p.split(".").pop()?.toLowerCase() ?? "");
/** A session left standing this long is finished. */
const IDLE_END_MS = 120_000;
const SAVE_MS = 700;
/** How long Keep it going waits for a song's copies before it may bring it in without them. */
const COPIES_WAIT_MS = 15_000;

export type Snap = "off" | "beat" | "bar";
/** The two decks of the stage. Streams past them are "s3", "s4", … */
export type Side = "a" | "b";
/** By stream id; "a" and "b" are always there. */
export type ByStream<T> = Record<string, T> & { a: T; b: T };
export interface HotCue {
  slot: number;
  /** Bar of the side's timeline. */
  bar: number;
  name: string;
}
/** The morph pad's corners: top left, top right, bottom left, bottom right. */
export type Scenes = Array<Record<string, number> | null>;

export interface Channel extends BoardChannel {
  role: string;
  missing?: boolean;
}

/** A second song that arrived with both sides taken: waiting to hear whether it may replace one. */
export interface Asking {
  paths: string[];
  title: string;
  side: Side;
  old: string;
}

export interface Running {
  /** "" until the file exists. */
  id: string;
  name: string;
}

export interface Pass {
  session: string;
  version: Jam.Version;
}

export interface JamState extends MixState {
  projectId: string;
  name: string;
  channels: Channel[];
  tempoBpm: number;
  snap: Snap;
  values: Record<string, number>;
  /** Played but waiting for its beat: "<target>/<control>" → value. */
  pending: Record<string, number>;
  hotCues: ByStream<HotCue[]>;
  scenes: Scenes;
  /** Instruments and effects standing on the stage (the document's `deep`). */
  deep: Jam.Placed[];
  /** Hardware controls (this stage's copy; the person's own are the default). */
  bindings: Jam.Binding[];
  /** The section map of each side's song. */
  sections: ByStream<MapSection[]>;
  /** "D minor" ("" = unknown). */
  songKey: string;
  playing: boolean;
  /** What is being done, shown while it takes a moment. */
  busy: string;
  ask: Asking | null;
  /** Still working out the beat, behind the sound that is already playing. */
  listening: boolean;
  problem: string;
  ready: boolean;
  session: Running | null;
  /** Playing over a version. */
  pass: Pass | null;
  /** The last session that finished, and a count that goes up whenever the list changes. */
  last: Jam.SessionInfo | null;
  stamp: number;
  /** Keep it going. */
  going: Going;
  /** A rewind is on its way. */
  rewinding: boolean;
}

/** How long the DJ lets a song stay, and how slowly a new one comes in: hers, kept on this computer. */
export const TURN_KEY = "jam.turn";
export const BARS_KEY = "jam.bars";
function readTurn(): Turn {
  const t = window.localStorage.getItem(TURN_KEY);
  return t === "short" || t === "long" ? t : "medium";
}

const initial: JamState = {
  projectId: "",
  name: "Jam",
  channels: [],
  tempoBpm: 120,
  snap: "beat",
  values: {},
  pending: {},
  hotCues: { a: [], b: [] },
  streams: [],
  strict: false,
  limits: LIMITS,
  places: {},
  counts: { voice: 0, drums: 0, bass: 0, music: 0 },
  sync: {},
  pulls: {},
  heard: {},
  queue: [],
  chains: {},
  keyMatch: "close",
  keyHost: "",
  tunes: {},
  tuning: [],
  leaving: [],
  scenes: [null, null, null, null],
  bindings: [],
  deep: [],
  sections: { a: [], b: [] },
  songKey: "",
  playing: false,
  busy: "",
  ask: null,
  listening: false,
  problem: "",
  ready: false,
  session: null,
  pass: null,
  last: null,
  stamp: 0,
  going: { on: false, turn: readTurn(), next: "", bars: -1, ready: false, waiting: false, alone: false },
  rewinding: false,
};

export const useJam = create<JamState>(() => initial);
// Sentences name channels ("groove from Drums").
useJam.subscribe((s, was) => {
  if (s.channels !== was.channels) channelNames.splice(0, channelNames.length, ...s.channels.map((c) => c.name));
});

export const baseName = (p: string): string => (p.split(/[\\/]+/).filter(Boolean).pop() ?? p).replace(/\.[^.]+$/, "");

export const urlFor = (path: string): Promise<string> => MediaService.URLFor(path);

const say = (e: unknown, what: string) => toast({ title: `${what}: ${toAppError(e).message}`, tone: "danger" });

/** The settings of the effects standing on the stage, as the board holds them. */
function standing(deep: readonly Jam.Placed[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of deep) {
    if (!p.id.startsWith("fx-")) continue;
    for (const [param, v] of Object.entries(p.params ?? {})) if (typeof v === "number" && control(`${p.id}.${param}`)) out[`master/${p.id}.${param}`] = v;
  }
  return out;
}

/** Effects placed before the document kept them. */
function oldPlaced(project: string): Jam.Placed[] {
  try {
    const ids = JSON.parse(window.localStorage.getItem(`jam.placed.${project || "new"}`) ?? "[]") as string[];
    return ids.map((id) => ({ id: `fx-${id}`, device: id, targets: ["master"], params: { off: 0 }, x: 0.5, y: 0.5, seed: 1, plain: false }));
  } catch {
    return [];
  }
}

const defaultBindings = (): Promise<Jam.Binding[]> =>
  JamService.DefaultBindings()
    .then((b) => b ?? [])
    .catch(() => []);

/** Loops the stage once made for itself. It doesn't bring sounds any more, so a jam of only these opens empty. */
const OLD_LOOP = /^Jam loop /;

/** The part ("Vocals") where the file says one, else the clean name. */
export const channelName = (path: string): string => songName(path).part || songName(path).title;

/** Which song a file belongs to: stems by their title, a whole song by itself, loose sounds by their folder. */
export function songOf(path: string): string {
  const n = songName(path);
  if (n.part || n.title.includes(" – ")) return n.title;
  return path.split(/[\\/]+/).slice(0, -1).pop() ?? "";
}

/** A side's heading: the song's title ("" for nothing). */
export const songOfSide = (channels: readonly Channel[], side: string): string => {
  const c = channels.find((x) => x.side === side);
  return c ? songOf(c.path) : "";
};

/** What a new stage is called: its first song. */
export function stageName(paths: string[]): string {
  return paths.length ? songOf(paths[0]!) || songName(paths[0]!).title : "Jam";
}

function roleFromName(name: string): string {
  const n = name.toLowerCase();
  if (/drum|beat|perc|kit/.test(n)) return "drums";
  if (/bass|808/.test(n)) return "bass";
  if (/vocal|voice|vox|acapella/.test(n)) return "lead-vocal";
  return "music";
}

function waitForJobs(ids: string[]): Promise<void> {
  return new Promise((resolve) => {
    let off = () => {};
    const look = () => {
      const byId = useJobs.getState().byId;
      const open = ids.some((id) => {
        const j = byId[id];
        return !j || j.status === JobStatus.JobQueued || j.status === JobStatus.JobRunning;
      });
      if (open) return;
      off();
      resolve();
    };
    off = useJobs.subscribe(look);
    look();
  });
}

/** Before a key, in place of a host stream. */
const KEY = "key:";
/** Set while the last thing she chose was an empty stage: the app opens to one. */
const FRESH_KEY = "jam.fresh";
/** Where a track's own fader stands when it plays as recorded: as much as the board's slider asks for. */
const FULL = 0.8;
const PLAIN_TUNE: Tune = { key: "", semitones: 0, voice: "", tone: 0 };

export class JamBoard implements MixBoard {
  engine: Engine | null = null;
  private recorder: Recorder | null = null;
  private starting: Promise<void> | null = null;
  private loading: Promise<void> = Promise.resolve();
  private chords: SoundChord[] = [];
  private seed = 1;
  private doc: Jam.Document | null = null;
  private saveTimer = 0;
  private idle = 0;
  private offs: Array<() => void> = [];
  private byEngine = new Map<string, string>();
  private passLines: string[] = [];
  private passTouched = new Set<string>();
  private passEvents: SoundEvent[] = [];
  private passPlan: ReturnType<typeof planOf> | null = null;
  private passEnd = 0;
  private replay: Replay | null = null;
  private passStart = 0;
  private gone = false;
  /** The take in hand: whether it began by itself, and whether anything was touched. */
  private autoTake = false;
  private touched = false;
  /** A grid that arrived during a take waits here for it to end. */
  private regrid: (() => Promise<void>) | null = null;
  private listenGen = 0;
  /** Goes up with every new stage: songs still on their way to the old one stop there. */
  private era = 0;
  private aligning: Promise<void> = Promise.resolve();
  private clocks: SideClocks = restClocks();
  private travel = new Odometer();
  /** Changes sent and not yet heard back, by key: older echoes don't move a knob back. */
  private unheard = new Map<string, number>();
  tracks = new Map<string, TrackInfo>();
  /** A take in progress keeps its first sound: what joins it is added, what leaves is only let out. */
  private take: { opening: SoundEvent[]; extra: SoundEvent[]; channels: Channel[]; born: Map<string, string>; streams: Set<string>; controls: Map<string, ReturnType<typeof controlTable>[number]> } | null = null;
  /** Effects by stream or channel; `base` is what a plan starts them at. */
  private fx: Record<string, Array<Fx & { base: PlanFx; gone?: boolean }>> = {};
  private fits = new Map<string, Copy[]>();
  private painted = new Set<string>();
  private waiting = new Map<string, number>();
  private heldSet = new Set<string>();
  private loaded = false;
  private blendBars = "";
  /** Who has a place in the mix, and the bar each slider was last raised at. */
  private seats: Memory = new Map();
  private reached = new Map<string, number>();
  private lastGain = new Map<string, number>();
  /** What is set to happen at the next bar line, in case her hand changes it first. */
  private due: { at: number; ids: Set<string> } = { at: 0, ids: new Set() };
  private ramps = new Map<string, { from: number; sec: number; leave: boolean; start?: number }>();
  /** Songs that wait to be on the beat before they are heard. */
  private arriving = new Set<string>();
  /** The song whose drums the others follow, and how far each song's first beat stands from the bar line, seconds. */
  private drives = "";
  private beatOff = new Map<string, number>();
  /** Until when a song is on its way to a new place. */
  private sliding = new Map<string, number>();
  private grooves = new Map<string, Float32Array | null>();
  /** Raised sliders that have been looked for already, and where stopped songs stood. */
  private sought = new Map<string, number>();
  private parked = new Map<string, number>();
  private nextId = 1;
  /** Every song that has stood on a stage since the window opened, oldest first. */
  private played: string[] = [];
  /** Where on the session's clock a rewind lands (0 = none on its way), and how far back. */
  private backAt = 0;
  private backBars = 0;
  /** Set while the board itself turns a control: that isn't her hand. */
  private own = false;
  private readonly pilot = new AutoDj(this.desk());
  /** Learn: takes a touch on screen instead of acting on it. */
  tap: ((target: string, id: string, value: number) => boolean) | null = null;

  private get s(): JamState {
    return useJam.getState();
  }
  private put(p: Partial<JamState>): void {
    useJam.setState(p);
  }

  /** The board as it stands now. */
  board(): Board {
    const s = this.s;
    return { channels: s.channels, tempoBpm: s.tempoBpm, values: s.values, chords: this.chords, seed: this.seed, streams: s.streams.map((x) => x.id), chains: this.planChains(), fits: this.fits };
  }

  private planChains(): Record<string, PlanFx[]> {
    return Object.fromEntries(Object.entries(this.fx).map(([target, list]) => [target, list.filter((f) => this.take || !f.gone).map((f) => (this.take ? f.base : { id: f.id, device: f.device, off: f.off, params: f.params }))]));
  }

  /** What the mixer is given: during a take, the take's own board. */
  private planned(): { board: Board; plan: ReturnType<typeof planOf> } {
    const now = this.board();
    const take = this.take;
    if (!take) return { board: now, plan: planOf(now) };
    const channels = take.channels.map((c) => ({ ...(now.channels.find((x) => x.id === c.id) ?? c), side: take.born.get(c.id)! }));
    const board = { ...now, channels, streams: [...new Set([...(now.streams ?? []), ...channels.map((c) => c.side)])] };
    const plan = planOf(board);
    plan.events = [...take.opening, ...take.extra];
    return { board, plan };
  }

  private index(board: Board): void {
    this.byEngine = new Map(controlTable(board).map((c) => [`${c.engineTarget}\u0000${c.engine}`, keyOf(c.target, c.id)]));
  }

  /** The controls a take knows: added to, never rewritten (their starting values are the take's). */
  private takeControls(board: Board, starts: Record<string, number> = {}) {
    const take = this.take!;
    for (const c of controlTable(board)) {
      const key = keyOf(c.target, c.id);
      if (!take.controls.has(key)) take.controls.set(key, key in starts ? { ...c, initial: starts[key]! } : c);
    }
    return [...take.controls.values()];
  }

  /** Puts the board's sound into the mixer without stopping it. */
  private rewire(starts: Record<string, number> = {}): Promise<void> {
    if (!this.recorder) return this.reload();
    this.loading = this.loading.then(async () => {
      const engine = this.engine;
      if (!engine || !this.take) return;
      const { board, plan } = this.planned();
      this.index(board);
      void this.recorder?.replan(plan as never, this.takeControls(board, starts));
      try {
        // The first sound of all: nothing to carry on from.
        if (this.loaded) await engine.update(plan);
        else await engine.load(plan, urlFor);
        this.loaded = true;
      } catch (e) {
        this.put({ problem: toAppError(e).message });
      }
    });
    return this.loading;
  }

  // ---------- the mixer: streams, the blend, chains, the queue ----------

  /** Streams' faders and mutes follow their controls. */
  private faders(): void {
    const s = this.s;
    let changed = false;
    const streams = s.streams.map((x) => {
      const fader = Math.round(faderAt(s.pending[`${x.id}/gain`] ?? s.values[`${x.id}/gain`] ?? 0) * 1000) / 1000;
      const muted = (s.pending[`${x.id}/mute`] ?? s.values[`${x.id}/mute`] ?? 0) >= 0.5;
      if (fader === x.fader && muted === x.muted) return x;
      changed = true;
      return { ...x, fader, muted };
    });
    if (changed) this.put({ streams });
  }

  /** The master playhead against how far it has travelled, and a stream's. */
  private deckSec(id: string): number {
    const master = this.corePos();
    return sidePos(this.clocks[id] ?? this.clocks.master!, this.replay ? this.replay.travelled : this.travel.at(master));
  }

  private lead(stream: string): Channel | undefined {
    return this.s.channels.find((c) => c.side === stream && c.durationMs > 0);
  }

  private loopSec(c: Channel): number {
    return loopOf(c, rateOf(c, this.s.tempoBpm));
  }

  /** Where a channel is in its own loop, seconds on the session's clock. */
  private placeIn(c: Channel, deck = this.deckSec(c.side)): number {
    return mod(deck + (this.s.values[`${c.id}/shift`] ?? 0), this.loopSec(c));
  }

  streamAt(id: string): { sec: number; bar: number; bars: number; part: string } {
    const c = this.lead(id);
    if (!c) return { sec: 0, bar: 0, bars: 0, part: "" };
    const barSec = 240 / this.s.tempoBpm;
    const sec = this.placeIn(c);
    const bar = Math.floor(sec / barSec + 1e-6);
    const part = [...(this.s.sections[id] ?? [])].reverse().find((x) => x.bar <= bar)?.name ?? "";
    return { sec, bar, bars: Math.round(this.loopSec(c) / barSec), part };
  }

  /** The board as the engine that hands out places sees it, at the bar `ahead` of this one. */
  private slotsInput(hand: boolean, ahead: number): SlotsInput {
    const s = this.s;
    const v = (target: string, id: string) => s.pending[`${target}/${id}`] ?? s.values[`${target}/${id}`];
    const here = Math.floor((this.corePos() * s.tempoBpm) / 240 + 1e-6);
    const levels = new Map(s.streams.map((x) => [x.id, this.arriving.has(x.id) ? 0 : this.levelOf(x)]));
    return {
      strict: s.strict,
      limits: s.limits,
      hand,
      bar: here + ahead,
      streams: s.streams.map((x) => ({ id: x.id, name: x.name, fader: levels.get(x.id)! })),
      stems: s.channels.map((c) => {
        const t = this.tracks.get(c.path);
        const rate = rateOf(c, s.tempoBpm);
        const bar = t && t.bpm > 0 && c.durationMs > 0 ? Math.floor((this.placeIn(c) * rate * t.bpm) / 240 + 1e-6) : 0;
        const loop = t?.energy.length || 1;
        const off = (v(c.id, "mute") ?? 0) >= 0.5 || c.durationMs <= 0;
        return {
          id: c.id,
          stream: c.side,
          name: c.name,
          role: c.role,
          want: off ? 0 : Math.min(1, faderOf(v(c.id, "gain") ?? c.gainDb) / FULL),
          loudness: t?.loudness || -18,
          now: soundingAt(t?.energy, (bar + ahead) % loop),
          soon: soundingAt(t?.energy, (bar + ahead + 1) % loop),
          key: shiftKey(t?.key || this.streamKey(c.side), this.semisOf(c)),
          held: this.heldSet.has(c.id) || this.heldSet.has(c.side),
          touched: here + ahead - Math.max(this.reached.get(c.id) ?? -Infinity, this.reached.get(c.side) ?? -Infinity),
        };
      }),
    };
  }

  /** A stream's fader as the crossfader leaves it. */
  private levelOf(x: Stream): number {
    const fade = this.s.pending["master/xfade"] ?? this.s.values["master/xfade"] ?? 0;
    const cross = x.id === "a" && fade > 0 ? Math.cos((fade * Math.PI) / 2) : x.id === "b" && fade < 0 ? Math.cos((fade * Math.PI) / 2) : 1;
    return x.muted || cross < 1e-6 ? 0 : x.fader * faderAt(20 * Math.log10(cross));
  }

  /** The song in front: the loudest one that isn't on its way out, the latest of equals. */
  leader(): string {
    let best = "";
    let level = 0.02;
    for (const x of this.s.streams) {
      const at = this.ramps.get(x.id)?.leave === false ? 1 : this.levelOf(x);
      if (at >= level && !this.ramps.get(x.id)?.leave && this.lead(x.id)) [best, level] = [x.id, at];
    }
    return best;
  }

  /**
   * Hands out the places again and tells the mixer what changed: now, under her
   * hand; else (`next`) exactly on the bar line that is coming.
   */
  private reblend(next = false): void {
    if (!this.engine || this.s.pass) return;
    const out = allot(this.slotsInput(!next, next ? 1 : 0), this.seats);
    const line = next && this.recorder ? this.boundary("bar") : null;
    const waiting = this.corePos() < this.due.at - 0.01 ? this.due : null;
    if (line !== null) this.due = { at: line, ids: new Set() };
    const values = { ...this.s.values };
    let moved = false;
    for (const c of this.s.channels) {
      const pull = out.pulls[c.id];
      for (const [id, want, step] of [["auto.db", pull?.db ?? 0, 0.3], ["auto.low", pull?.low ?? 0, 0.02]] as const) {
        const key = `${c.id}/${id}`;
        const had = values[key] ?? 0;
        const again = line === null && !!waiting?.ids.has(key);
        if (!again && Math.abs(want - had) < step && !(want === 0 && had !== 0) && !(want === -60 && had !== -60)) continue;
        values[key] = want;
        moved = true;
        this.unheard.set(key, (this.unheard.get(key) ?? 0) + 1);
        if (!this.loaded) continue;
        if (line === null) {
          this.engine.set(c.id, id, want);
          // what was set for the line would undo it
          if (again) {
            this.unheard.set(key, (this.unheard.get(key) ?? 0) + 1);
            this.engine.setAt(waiting!.at, c.id, id, want);
          }
        } else {
          this.engine.setAt(line, c.id, id, want);
          this.due.ids.add(key);
        }
      }
    }
    this.put({ pulls: out.pulls, heard: out.heard, places: out.state, counts: out.playing, ...(moved ? { values } : {}) });
  }

  /** How many of a kind may play at once (0 = any number). */
  setLimit(kind: keyof Limits, n: number): void {
    this.put({ limits: limitsOf({ ...this.s.limits, [kind]: n }) });
    this.reblend();
    this.save();
  }

  /** Her slider for one track, 0..1: how much of it she wants. */
  setWant(channel: string, value: number): void {
    this.set(channel, "gain", dbOf(Math.max(0, Math.min(1, value)) * FULL));
  }

  /** Live while dragging; the others make room unless strict. */
  setFader(stream: string, value: number): void {
    // Her hand on it ends its ride, in or out.
    if (this.ramps.delete(stream)) this.leaves();
    this.fade(stream, value);
    this.pilot.touched();
  }

  private fade(stream: string, value: number): void {
    this.quietly(() => this.turnTo(stream, value));
  }

  private quietly(move: () => void): void {
    const was = this.own;
    this.own = true;
    try {
      move();
    } finally {
      this.own = was;
    }
  }

  private turnTo(stream: string, value: number): void {
    if (!this.s.streams.some((x) => x.id === stream)) return;
    const v = Math.max(0, Math.min(1, value));
    this.set(stream, "gain", faderDb(v), { at: null });
    // A crossfader holding this side shut lets go once the fader is asked for.
    const x = this.s.values["master/xfade"] ?? 0;
    if (v > 0 && ((stream === "a" && x > 0.999) || (stream === "b" && x < -0.999))) this.set("master", "xfade", 0, { at: null });
  }

  setStrict(on: boolean): void {
    this.put({ strict: on });
    this.reblend();
    this.save();
  }

  hold(target: string): void {
    if (this.ramps.delete(target)) this.leaves();
    this.heldSet.add(target);
    this.reblend();
    this.pilot.touched();
  }

  release(target: string): void {
    this.heldSet.delete(target);
    this.reblend();
  }

  private newStreamId(): string {
    const used = new Set([...this.s.streams.map((x) => x.id), ...this.s.channels.map((c) => c.side), ...(this.take?.born.values() ?? [])]);
    for (const id of SIDES) if (!used.has(id)) return id;
    let n = 3;
    while (used.has(`s${n}`)) n++;
    return `s${n}`;
  }

  private makeStream(id: string, name: string, fader: number): void {
    const color = colorOf(name, this.s.streams.map((x) => x.color));
    this.painted.delete(id);
    this.put({ streams: [...this.s.streams, { id, name, color, fader, muted: false, key: "", free: false, nudge: 0 }] });
    this.clocks = { ...this.clocks, [id]: { ...this.clocks.master! } };
    const values = without(this.s.values, `${id}/`);
    values[`${id}/gain`] = faderDb(fader);
    this.put({ values });
    // Telling the mixer makes the deck now, level with the master's.
    if (this.loaded && this.recorder) {
      this.index(this.board());
      void this.recorder.replan(this.planned().plan as never, this.takeControls(this.board(), { [`${id}/gain`]: -60 }));
      this.engine?.set(id, "gain", faderDb(fader));
    }
  }

  addStream(name?: string): string {
    const id = this.newStreamId();
    this.makeStream(id, name?.trim() || `Stream ${this.s.streams.length + 1}`, 1);
    this.save();
    return id;
  }

  renameStream(id: string, name: string): void {
    if (!name.trim()) return;
    this.put({ streams: this.s.streams.map((x) => (x.id === id ? { ...x, name: name.trim() } : x)) });
    this.reblend();
    this.save();
  }

  removeStream(id: string): void {
    this.dropStream(id);
    this.pilot.touched();
  }

  private dropStream(id: string): void {
    const gone = this.s.channels.filter((c) => c.side === id);
    // The host may go; the songs that follow it stay in its key.
    if (this.s.keyMatch && this.hostStream() === id && this.streamKey(id)) this.put({ keyHost: `${KEY}${this.streamKey(id)}` });
    if (this.ramps.delete(id)) this.leaves();
    this.letOut(gone);
    this.put({ streams: this.s.streams.filter((x) => x.id !== id), channels: this.s.channels.filter((c) => c.side !== id), pending: {} });
    this.map();
    this.reblend();
    if (!this.recorder) void this.reload();
    this.save();
  }

  /** Takes songs off the stage, all their stems with them, and offers them back. */
  clearStreams(ids: string[]): void {
    this.takeOff(ids);
    this.pilot.touched();
  }

  private takeOff(ids: string[]): void {
    const gone = this.s.streams.filter((x) => ids.includes(x.id)).map((x) => ({ ...x, paths: this.s.channels.filter((c) => c.side === x.id).map((c) => c.path) }));
    if (!gone.length) return;
    for (const x of gone) this.dropStream(x.id);
    const songs = gone.filter((x) => x.paths.length);
    if (!songs.length) return;
    toast({
      title: songs.length === 1 ? `Took ${songs[0]!.name} off` : `Took ${songs.length} songs off`,
      action: { label: "Put back", onClick: () => void (async () => { for (const x of songs) await this.join(x.paths, x.muted ? 0 : x.fader); })() },
    });
  }

  /** Songs that are stopped: loaded, and never heard. */
  stopped(): string[] {
    return this.s.streams.filter((x) => x.muted && !this.ramps.has(x.id) && this.s.channels.some((c) => c.side === x.id)).map((x) => x.id);
  }

  /** Channels leaving the stage: a take only lets them out, so it still plays as it did. */
  private letOut(gone: Channel[]): void {
    for (const c of gone) {
      if (this.recorder) this.engine?.set(c.id, "in", 0);
      let values = this.s.values;
      values = without(values, `${c.id}/`);
      this.put({ values });
    }
  }

  /** Moves a stem to another stream without a gap: it carries on from where it was, in the new stream's time. */
  moveChannel(channel: string, stream: string | "new"): void {
    const c = this.s.channels.find((x) => x.id === channel);
    if (!c || c.side === stream) return;
    const to = stream === "new" ? this.addStream(c.name) : stream;
    if (!this.s.streams.some((x) => x.id === to)) return;
    const offset = (id: string) => (this.clocks[id] ?? this.clocks.master!).offset;
    const len = c.durationMs > 0 ? this.loopSec(c) : 0;
    // The same place in its own song, counted on the new stream's playhead.
    const diff = offset(c.side) - offset(to);
    const shift = mod((this.s.values[`${c.id}/shift`] ?? 0) + diff, len);
    this.put({ channels: this.s.channels.map((x) => (x.id === channel ? { ...x, side: to } : x)), values: { ...this.s.values, [`${c.id}/shift`]: shift } });
    if (this.recorder) {
      this.touched = true;
      this.engine?.set(c.id, "shift", shift);
      this.engine?.set(c.id, "to", deckNumber(to));
    }
    this.map();
    this.reblend();
    if (!this.recorder) void this.reload();
    this.save();
  }

  async setSide(id: string, side: string): Promise<void> {
    if (!this.s.streams.some((x) => x.id === side)) this.makeStream(side, side.toUpperCase(), 1);
    this.moveChannel(id, side);
  }

  /** Jumps a stream to a bar of its song, on the snap. */
  jumpStream(id: string, bar: number): void {
    const c = this.lead(id);
    if (!c) return;
    const off = this.s.streams.find((x) => x.id === id)?.free ? 0 : (this.beatOff.get(id) ?? 0);
    const want = (bar * 240) / this.s.tempoBpm + off - (this.s.values[`${c.id}/shift`] ?? 0);
    this.go(id, this.boundary(this.s.snap === "off" ? "off" : "bar"), () => mod(want, this.loopSec(c)));
  }

  /** The next (1) or last (-1) part of a stream's song. */
  nextPart(id: string, dir: 1 | -1 = 1): void {
    const at = this.streamAt(id);
    const map = this.s.sections[id] ?? [];
    if (!map.length) return this.jumpStream(id, Math.max(0, at.bar + 8 * dir));
    const i = map.reduce((n, x, k) => (x.bar <= at.bar ? k : n), 0);
    this.jumpStream(id, map[(i + dir + map.length) % map.length]!.bar);
  }

  /** Stops or starts one stream, on the bar. */
  playStream(id: string, on: boolean): void {
    const at = this.boundary("bar");
    // a stopped song runs on unheard, so it is still on the beat when it comes back, in the part it stopped in
    if (!on) this.parked.set(id, this.streamAt(id).bar);
    else if (at !== null && this.parked.has(id)) this.comeIn(id, at, Math.max(0, this.parked.get(id)! - 8));
    if (on) this.parked.delete(id);
    if (this.held(id, "deck") < 0.5) this.set(id, "deck", 1, { at });
    this.set(id, "mute", on ? 0 : 1, { at });
    if (on) this.reach(id);
  }

  // ---------- beat matching ----------

  /** The song whose drums everything follows: the drums that have the place now; between drums, the last ones. */
  driver(): string {
    const s = this.s;
    const on = s.channels.filter((c) => s.places[c.id] === "on" && !this.arriving.has(c.side) && c.bpm > 0 && kindsOf(c.role, false)[0] === "drums").map((c) => c.side);
    if (on.includes(this.drives)) return this.drives;
    const there = (id: string) => !!this.lead(id) && (this.lead(id)!.bpm ?? 0) > 0 && !this.arriving.has(id);
    if (on.length) return s.streams.filter((x) => on.includes(x.id)).sort((a, b) => b.fader - a.fader)[0]?.id ?? on[0]!;
    if (there(this.drives)) return this.drives;
    const front = this.leader();
    return there(front) ? front : (s.streams.find((x) => there(x.id))?.id ?? "");
  }

  /** Where in the bar a song hits: from its drums, else whatever of it has a beat. Never from a voice. */
  private grooveOf(id: string): Float32Array | null {
    const c = this.lead(id);
    if (!c) return null;
    const song = songOf(c.path);
    const rank = ["drums", "bass", "music"];
    const from = this.s.channels.filter((x) => songOf(x.path) === song && rank.includes(kindsOf(x.role, false)[0]!) && this.tracks.has(x.path)).sort((a, b) => rank.indexOf(kindsOf(a.role, false)[0]!) - rank.indexOf(kindsOf(b.role, false)[0]!))[0];
    const t = from && this.tracks.get(from.path);
    if (!t) return null;
    const key = `${from.path}|${this.s.tempoBpm}`;
    if (!this.grooves.has(key)) this.grooves.set(key, groove({ ms: t.hits, amt: t.hitsAmt, bpm: t.bpm, firstMs: t.firstMs, barsMs: t.barsMs }, rateOf(t, this.s.tempoBpm), 240 / this.s.tempoBpm));
    return this.grooves.get(key)!;
  }

  /** How far from the bar line this song's first beat belongs, so that it meets the driver's. */
  private offOf(id: string, lead: string): number {
    const x = this.s.streams.find((y) => y.id === id);
    if (!x || id === lead || x.free || !lead) return this.beatOff.get(id) ?? x?.nudge ?? 0;
    const to = this.s.streams.find((y) => y.id === lead);
    return (this.beatOff.get(lead) ?? to?.nudge ?? 0) - (to?.nudge ?? 0) + match(this.grooveOf(lead), this.grooveOf(id), 240 / this.s.tempoBpm).sec + x.nudge;
  }

  /** Sends a song somewhere by itself: not her hand, so a take nobody touched stays one. */
  private slide(id: string, at: number | null, where: (pos: number) => number): void {
    const c = this.lead(id);
    if (!c) return;
    const was = this.touched;
    const loop = this.loopSec(c);
    this.go(id, at, (pos) => {
      let to = where(pos);
      while (to < 0 && loop > 0) to += loop;
      return to;
    });
    this.touched = was;
    this.sliding.set(id, (at ?? this.corePos()) + 0.3);
  }

  /** Once a bar: whoever has drifted, been thrown off, or has a new drummer to follow is put back on the beat at the next line. */
  private together(): void {
    if (!this.engine || !this.s.playing || this.s.pass || this.backAt) return;
    const lead = this.driver();
    this.drives = lead;
    const barSec = 240 / this.s.tempoBpm;
    const at = this.boundary("bar");
    if (lead) for (const x of this.s.streams) {
      const c = this.lead(x.id);
      if (!c || !(c.bpm > 0) || this.arriving.has(x.id)) continue;
      const now = this.corePos();
      const place = this.placeIn(c);
      if (x.free) {
        this.beatOff.set(x.id, drift(place, now, barSec));
        continue;
      }
      const want = this.offOf(x.id, lead);
      this.beatOff.set(x.id, want);
      if ((this.clocks[x.id]?.loopLen ?? 0) > 0 || now < (this.sliding.get(x.id) ?? 0)) continue;
      const by = drift(place, now + want, barSec);
      if (Math.abs(by) > 0.006) this.slide(x.id, at, (pos) => pos - by);
    }
    this.showSync();
  }

  private showSync(): void {
    const next: Record<string, SyncState> = {};
    for (const x of this.s.streams) {
      const c = this.lead(x.id);
      next[x.id] = this.arriving.has(x.id) ? "finding" : x.free || !c || !(c.bpm > 0) ? "free" : x.id === this.drives ? "drives" : "locked";
    }
    const was = this.s.sync;
    if (Object.keys(was).length !== Object.keys(next).length || Object.keys(next).some((k) => was[k] !== next[k])) this.put({ sync: next });
  }

  /** Does this track sound, so many bars into its stream's song? */
  private soundsAt(c: Channel, bar: number): number {
    const t = this.tracks.get(c.path);
    if (!t || !(t.bpm > 0)) return 1;
    const own = Math.floor((bar * 240 * rateOf(c, this.s.tempoBpm) * t.bpm) / (this.s.tempoBpm * 240) + 1e-6);
    return soundingAt(t.energy, own % (t.energy.length || 1));
  }
  private wantOf(c: Channel): number {
    const s = this.s;
    const v = (id: string) => s.pending[`${c.id}/${id}`] ?? s.values[`${c.id}/${id}`];
    return (v("mute") ?? 0) >= 0.5 || c.durationMs <= 0 ? 0 : Math.min(1, faderOf(v("gain") ?? c.gainDb) / FULL);
  }

  /** Where in its song (seconds) a stream comes in at a bar line, so its parts turn over with the driver's; null = nowhere has it. */
  private spot(id: string, at: number, after?: number, only = ""): number | null {
    const c = this.lead(id);
    if (!c || !(c.bpm > 0)) return null;
    const barSec = 240 / this.s.tempoBpm;
    const lead = this.driver();
    const d = lead ? this.lead(lead) : undefined;
    const bar = d ? Math.round(mod(this.placeIn(d) + at - this.corePos() - (this.beatOff.get(lead) ?? 0), this.loopSec(d)) / barSec) : Math.round(at / barSec);
    const mine = this.s.channels.filter((x) => x.side === id && (only ? x.id === only : this.wantOf(x) >= 0.03));
    const spot = landing({
      parts: this.s.sections[id] ?? [],
      bars: Math.round(this.loopSec(c) / barSec),
      phrase: phraseAt(d ? (this.s.sections[lead] ?? []) : [], bar),
      sounds: (b) => mine.reduce((n, x) => n + this.soundsAt(x, b), 0) / Math.max(1, mine.length),
      after,
    });
    return spot === null ? null : mod(spot * barSec + this.offOf(id, lead), this.loopSec(c));
  }

  private comeIn(id: string, at: number, after?: number, only = ""): void {
    const c = this.lead(id);
    const to = c ? this.spot(id, at, after, only) : null;
    if (!c || to === null) return;
    const shift = this.s.values[`${c.id}/shift`] ?? 0;
    this.slide(id, at, () => mod(to - shift, this.loopSec(c)));
  }

  /** Bars until a track sounds again: 0 = it does now, -1 = never in this song. */
  backIn(channel: string): number {
    const c = this.s.channels.find((x) => x.id === channel);
    if (!c || c.durationMs <= 0) return -1;
    const barSec = 240 / this.s.tempoBpm;
    const bars = Math.max(1, Math.round(this.loopSec(c) / barSec));
    const bar = Math.floor(this.placeIn(c) / barSec + 1e-6);
    for (let n = 0; n < bars; n++) if (this.soundsAt(c, (bar + n) % bars) > 0.02) return n;
    return -1;
  }

  /** She wants to hear more of this one: it comes first for a while. */
  private reach(target: string): void {
    this.reached.set(target, Math.floor((this.corePos() * this.s.tempoBpm) / 240));
  }

  /** What she slides up is heard: a track that rests here is taken to its next place, and a song with nothing left to say goes on. */
  private seek(): void {
    const at = this.boundary("bar");
    if (at === null || this.s.strict || this.backAt) return;
    const here = Math.floor((this.corePos() * this.s.tempoBpm) / 240 + 1e-6);
    for (const x of this.s.streams) {
      if (x.free || x.muted || x.fader < 0.03 || this.arriving.has(x.id) || this.corePos() < (this.sliding.get(x.id) ?? 0) || (this.clocks[x.id]?.loopLen ?? 0) > 0) continue;
      const bar = this.streamAt(x.id).bar + 1;
      const mine = this.s.channels.filter((c) => c.side === x.id && this.wantOf(c) >= 0.03);
      const silent = (c: Channel, n: number) => Array.from({ length: n }, (_, i) => this.soundsAt(c, bar + i)).every((v) => v <= 0.02);
      if (!mine.length) continue;
      if (mine.every((c) => silent(c, 8))) {
        this.comeIn(x.id, at, bar);
        continue;
      }
      const asked = mine.filter((c) => here - (this.reached.get(c.id) ?? -99) <= 2 && this.sought.get(c.id) !== this.reached.get(c.id));
      for (const c of asked) this.sought.set(c.id, this.reached.get(c.id)!);
      const up = asked.find((c) => silent(c, 4));
      if (!up) continue;
      this.comeIn(x.id, at, bar, up.id);
      // it has only now got something to say: its turn is counted from there
      this.reached.set(up.id, here + 1);
      this.sought.set(up.id, here + 1);
    }
  }

  /** The Sync button: on, the song keeps to the beat of the drums that play; off, it is left where it is. */
  setSync(id: string, on: boolean): void {
    this.put({ streams: this.s.streams.map((x) => (x.id === id ? { ...x, free: !on } : x)) });
    this.sliding.delete(id);
    if (this.s.playing) this.together();
    else this.showSync();
    this.save();
  }

  /** Moves a song against the others by so many seconds, and it stays there. */
  nudge(id: string, sec: number): void {
    const x = this.s.streams.find((y) => y.id === id);
    if (!x) return;
    const limit = 240 / this.s.tempoBpm;
    const nudge = Math.max(-limit, Math.min(limit, x.nudge + sec));
    this.put({ streams: this.s.streams.map((y) => (y.id === id ? { ...y, nudge, free: false } : y)) });
    if (id === this.driver()) this.beatOff.set(id, (this.beatOff.get(id) ?? x.nudge) + nudge - x.nudge);
    this.sliding.delete(id);
    if (this.s.playing) this.together();
    this.save();
  }

  /** Songs that have found the beat: from the next bar on they are part of it. */
  private arrived(ids: string[]): void {
    const at = this.boundary("bar");
    for (const id of ids) {
      if (!this.arriving.delete(id) || !this.s.streams.some((x) => x.id === id)) continue;
      if (at !== null) this.comeIn(id, at);
      // something of it is heard for certain; its drums wait for theirs
      const mine = this.s.channels.filter((c) => c.side === id);
      for (const c of mine.filter((x) => kindsOf(x.role, mine.length === 1)[0] === "voice").concat(mine.filter((x) => x.role === "music")).slice(0, 2)) this.reach(c.id);
    }
    this.showSync();
    if (!this.s.playing) this.reblend();
  }

  /** The places a stream may be sent next, kept ready so the jump has no gap. */
  private cueAhead(): void {
    const barSec = 240 / this.s.tempoBpm;
    const points: Array<{ sec: number; side?: string }> = [];
    for (const x of this.s.streams) {
      for (const h of this.s.hotCues[x.id] ?? []) points.push({ sec: h.bar * barSec, side: x.id });
      const c = this.lead(x.id);
      const map = this.s.sections[x.id] ?? [];
      if (!c || !map.length) continue;
      const bar = this.streamAt(x.id).bar;
      const i = map.reduce((n, m, k) => (m.bar <= bar ? k : n), 0);
      for (const d of [1, -1]) {
        const want = map[(i + d + map.length) % map.length]!.bar * barSec - (this.s.values[`${c.id}/shift`] ?? 0);
        points.push({ sec: mod(want, this.loopSec(c)), side: x.id });
      }
    }
    this.engine?.cue(points);
  }

  /** Once a bar: parts may have changed, and so may what is singing. */
  private everyBar(): void {
    const bar = Math.floor((this.corePos() * this.s.tempoBpm) / 240);
    const key = `${bar}|${this.s.streams.map((x) => this.streamAt(x.id).bar).join()}`;
    if (key === this.blendBars) return;
    this.blendBars = key;
    this.reblend(true);
    this.together();
    this.seek();
    this.cueAhead();
    this.pilot.look();
  }

  // ---------- keep it going, and rewind ----------

  keepGoing(on: boolean): void {
    if (on) this.pilot.start();
    else this.pilot.stop();
  }

  setTurn(turn: Turn): void {
    window.localStorage.setItem(TURN_KEY, turn);
    this.showGoing({ turn });
    this.pilot.look();
  }

  private showGoing(p: Partial<Going>): void {
    const was = this.s.going;
    if ((Object.keys(p) as Array<keyof Going>).some((k) => p[k] !== was[k])) this.put({ going: { ...was, ...p } });
  }

  private desk(): Desk {
    return {
      going: () => this.s.going,
      show: (p) => this.showGoing(p),
      playing: () => this.s.playing && !this.s.pass,
      bar: () => Math.floor((this.corePos() * this.s.tempoBpm) / 240 + 1e-6),
      leader: () => this.leader(),
      place: (id) => this.streamAt(id),
      parts: (id) => (this.s.sections[id] ?? []).map((x) => x.bar),
      fading: () => this.ramps.size > 0,
      fadeBars: () => Number(window.localStorage.getItem(BARS_KEY) ?? 8) || 0,
      queue: () => this.s.queue,
      songs: (skip) => this.candidates(skip),
      history: () => this.played,
      now: () => ({ bpm: this.s.tempoBpm, key: this.hostKey() || this.streamKey(this.leader()) }),
      ready: (paths) => this.makeReady(paths),
      bring: async (song, fade, atBar) => {
        const q = song.id ? this.s.queue.find((x) => x.id === song.id) : { ...song, ready: true };
        if (!q) return "";
        // what can't be heard has had its turn
        this.takeOff(this.s.streams.filter((x) => !this.ramps.has(x.id) && this.levelOf(x) < 0.02 && this.s.channels.some((c) => c.side === x.id)).map((x) => x.id));
        return this.bring(q, fade, true, (atBar * 240) / this.s.tempoBpm);
      },
    };
  }

  /** Songs already asked about, so a long list is only read once. */
  private asked = new Set<string>();

  private async candidates(skip: ReadonlySet<string>): Promise<Candidate[]> {
    const here = new Set([...this.s.channels.map((c) => c.path), ...this.s.queue.flatMap((q) => q.paths)]);
    const songs = useEarlier.getState().list.filter((x) => !skip.has(songKey(x.paths)) && !x.paths.some((p) => here.has(p)));
    const unread = songs.flatMap((x) => x.paths.filter((p) => !this.tracks.has(p) && !this.asked.has(p))).slice(0, 80);
    for (const p of unread) this.asked.add(p);
    await Promise.all(unread.map((p) => this.look(p)));
    return songs.map((x) => ({
      id: x.name,
      name: x.name,
      paths: x.paths,
      bpm: x.paths.map((p) => this.tracks.get(p)?.bpm ?? 0).find((b) => b > 0) ?? 0,
      key: this.heardKey(x.paths.map((path) => ({ path, role: roleFromName(channelName(path)) }))),
    }));
  }

  /** Listens to a song and has it loaded, or throws: a file that is gone or broken is not for playing. */
  private async makeReady(paths: string[]): Promise<void> {
    for (const p of paths) {
      const there = await fetch(await urlFor(p), { headers: { Range: "bytes=0-1" } });
      if (!there.ok) throw new Error(`${p} isn't there`);
      await there.arrayBuffer();
    }
    await this.prepare(paths);
    for (const p of paths) {
      await this.look(p);
      if (!this.tracks.get(p)?.durationMs) await decodedMs(p);
    }
    await this.engine?.preload(paths, urlFor);
    // copies in the session's tempo and key: worth a short wait, but a slow machine
    // mustn't hold the song back (it plays as vinyl would until they are made)
    const copies = this.warm(paths).catch((e: unknown) => console.warn("warm", toAppError(e).message));
    await Promise.race([copies, new Promise((r) => window.setTimeout(r, COPIES_WAIT_MS))]);
  }

  /** The DJ's pull-up: the record is dragged to a halt, and everything starts again from the top of the part. */
  rewind(): void {
    if (this.tap?.("master", "act:rewind", 1)) return;
    if (!this.engine || !this.s.playing || this.s.pass || this.backAt) return;
    const lead = this.leader() || this.s.channels[0]?.side || "";
    const c = this.lead(lead);
    if (!c) return;
    const now = this.corePos();
    const t = this.tracks.get(c.path);
    const plan = backPlan({ now, tempoBpm: this.s.tempoBpm, here: this.placeIn(c), songBarSec: t && c.bpm > 0 ? 240 / (c.bpm * rateOf(c, this.s.tempoBpm)) : 0, sections: (this.s.sections[lead] ?? []).map((x) => x.bar) });
    this.set("master", "brake.down", plan.brakeSec, { at: null });
    this.set("master", "brake", 1, { at: null });
    this.set("master", "brake", 0, { at: plan.at });
    for (const x of this.s.streams) {
      const first = this.lead(x.id);
      const loop = first ? this.loopSec(first) : 0;
      if (loop <= 0) continue;
      this.go(x.id, plan.at, (pos) => {
        let to = pos - plan.back;
        while (to < 0) to += loop;
        return to;
      });
    }
    this.backAt = plan.at;
    this.backBars = Math.round((plan.back * this.s.tempoBpm) / 240);
    this.put({ rewinding: true });
  }

  /** The rewind has landed, or there is no longer one. */
  private landed(): void {
    if (!this.backAt) return;
    this.backAt = 0;
    this.put({ rewinding: false });
  }

  // ---------- chains ----------

  private chainState(): void {
    this.put({ chains: Object.fromEntries(Object.entries(this.fx).map(([t, list]) => [t, list.filter((f) => !f.gone).map((f) => ({ id: f.id, device: f.device, off: f.off, params: f.params }))])) });
    this.save();
  }

  private tell(target: string, id: string, name: string, value: number): void {
    if (!this.recorder) return;
    this.touched = true;
    this.engine?.set(target, `${target}/fx:${id}.${name}`, value);
  }

  addFx(target: string, deviceId: string): string {
    const list = (this.fx[target] ??= []);
    let n = 1;
    while (list.some((f) => f.id === `x${n}`)) n++;
    const id = `x${n}`;
    const params: Record<string, number> = {};
    // In a take it stands in the plan switched off, and the take switches it on.
    list.push({ id, device: deviceId, off: false, params, base: { id, device: deviceId, off: !!this.recorder, params: {} } });
    if (!device(deviceId)) console.warn(`no device ${deviceId}`);
    this.chainState();
    void this.rewire().then(() => this.tell(target, id, "off", 0));
    return id;
  }

  setFx(target: string, id: string, p: Partial<Pick<Fx, "off" | "params">>): void {
    const f = this.fx[target]?.find((x) => x.id === id && !x.gone);
    if (!f) return;
    if (this.recorder) {
      if (p.off !== undefined) this.tell(target, id, "off", p.off ? 1 : 0);
      for (const [k, v] of Object.entries(p.params ?? {})) this.tell(target, id, k, v);
    }
    f.off = p.off ?? f.off;
    f.params = { ...f.params, ...p.params };
    this.chainState();
    if (!this.recorder) void this.reload();
  }

  moveFx(target: string, id: string, to: number): void {
    const list = this.fx[target];
    const f = list?.find((x) => x.id === id && !x.gone);
    if (!list || !f) return;
    const live = list.filter((x) => !x.gone && x !== f);
    const before = live[Math.max(0, Math.min(live.length, to))];
    let moved = f;
    if (this.recorder) {
      // A take can't reorder what it has: the old one goes and a twin comes in at the new place.
      let n = 1;
      while (list.some((x) => x.id === `x${n}`)) n++;
      moved = { ...f, id: `x${n}`, base: { id: `x${n}`, device: f.device, off: true, params: { ...f.params } } };
      f.gone = true;
      this.tell(target, f.id, "off", 1);
    } else list.splice(list.indexOf(f), 1);
    list.splice(before ? list.indexOf(before) : list.length, 0, moved);
    this.chainState();
    void this.rewire().then(() => this.tell(target, moved.id, "off", moved.off ? 1 : 0));
  }

  removeFx(target: string, id: string): void {
    const list = this.fx[target];
    const f = list?.find((x) => x.id === id && !x.gone);
    if (!list || !f) return;
    if (this.recorder) {
      f.gone = true;
      this.tell(target, id, "off", 1);
    } else list.splice(list.indexOf(f), 1);
    this.chainState();
    if (!this.recorder) void this.reload();
  }

  // ---------- copies in the session's tempo, and in tune ----------

  /** The key a stream's song is in: hers if she corrected it, else as its music (then bass, then voice) was heard. */
  streamKey(id: string): string {
    const own = this.s.streams.find((x) => x.id === id)?.key;
    return own || this.heardKey(this.s.channels.filter((c) => c.side === id));
  }
  private heardKey(on: ReadonlyArray<{ path: string; role: string }>): string {
    const rank = (role: string) => (role === "drums" ? 3 : role.includes("vocal") ? 2 : role === "bass" ? 1 : 0);
    return [...on].sort((a, b) => rank(a.role) - rank(b.role)).map((c) => this.tracks.get(c.path)?.key).find((k) => k) ?? "";
  }

  /** The stream the others follow: the one she chose, else the first that has a key. */
  hostStream(): string {
    const s = this.s.streams;
    if (this.s.keyHost.startsWith(KEY)) return "";
    return (s.find((x) => x.id === this.s.keyHost) ?? s.find((x) => this.streamKey(x.id)))?.id ?? "";
  }
  /** The key everything follows; a host that has left still says it. */
  hostKey(): string {
    return this.s.keyHost.startsWith(KEY) ? this.s.keyHost.slice(KEY.length) : this.streamKey(this.hostStream());
  }
  /** How far a song in this key moves to follow the host. */
  private towards(key: string): number {
    const how = this.s.keyMatch;
    const host = how && key ? this.hostKey() : "";
    return !host ? 0 : how === "exact" ? matched(host, key) : sitsBest(host, key);
  }
  semisOf(c: Channel): number {
    return movedBy(c.role, this.s.tunes[c.id], c.side === this.hostStream() ? 0 : this.towards(this.streamKey(c.side)));
  }
  private tuneOf(c: Channel) {
    const t = this.s.tunes[c.id];
    const shift = this.semisOf(c);
    return { shift, voice: shift ? (t?.voice ?? "") : "", tone: t?.tone ?? 0 };
  }

  setKeys(host: string, match: KeyMatch): void {
    this.put({ keyHost: host || (this.s.keyHost.startsWith(KEY) ? this.s.keyHost : ""), keyMatch: match });
    this.retune();
  }
  setStreamKey(id: string, key: string): void {
    this.put({ streams: this.s.streams.map((x) => (x.id === id ? { ...x, key } : x)) });
    this.retune();
  }
  setTune(channel: string, p: Partial<Tune>): void {
    this.put({ tunes: { ...this.s.tunes, [channel]: { ...(this.s.tunes[channel] ?? PLAIN_TUNE), ...p } } });
    this.retune();
  }
  private retune(): void {
    this.reblend();
    this.save();
    void this.fit(this.s.channels.map((c) => c.id));
  }

  /**
   * Has copies made at the session's tempo, in the key each is to play in, and
   * changes over to them on the bar. Until then they play as they did: a new
   * one as vinyl would.
   */
  private async fit(ids: string[]): Promise<void> {
    const tempo = this.s.tempoBpm;
    const tagOf = (t: { shift: number; voice: string; tone: number }) => `${t.shift}|${t.voice}|${t.tone}`;
    for (let round = 0; round < 2; round++) {
      if (this.gone || this.s.tempoBpm !== tempo) return;
      const on = this.s.channels.filter((c) => ids.includes(c.id) && c.bpm > 0 && this.tracks.has(c.path)).map((c) => ({ c, tune: this.tuneOf(c) }));
      const want = on.filter((x) => !this.fits.get(x.c.id)?.some((f) => f.tag === tagOf(x.tune)));
      const has = on.filter((x) => !want.includes(x)).map((x) => ({ id: x.c.id, tag: tagOf(x.tune), semis: x.tune.shift }));
      let jobs: string[] = [];
      const plain = new Set<string>();
      if (want.length) {
        try {
          const r = await ArrangeService.Fit(want.map((x) => ({ id: x.c.id, path: x.c.path, role: x.c.role, grid: this.tracks.get(x.c.path)!.grid, ...x.tune })) as never, tempo);
          if (this.gone || this.s.tempoBpm !== tempo) return;
          const asked = new Map(want.map((x) => [x.c.id, x.tune]));
          for (const f of r.ready ?? []) {
            const tag = tagOf(asked.get(f.id)!);
            const had = this.fits.get(f.id) ?? [];
            if (!had.some((x) => x.tag === tag)) this.fits.set(f.id, [...had, { tag, file: f.file, firstMs: f.firstMs }]);
            has.push({ id: f.id, tag, semis: asked.get(f.id)!.shift });
          }
          for (const id of r.plain ?? []) plain.add(id);
          for (const id of plain) has.push({ id, tag: "", semis: 0 });
          jobs = (r.jobs ?? []).map((j) => j.id);
        } catch (e) {
          console.warn("fit", toAppError(e).message);
        }
      }
      // what was asked meanwhile is another call's to bring
      const still = has.filter((x) => {
        const c = this.s.channels.find((y) => y.id === x.id);
        return c && (!x.tag || tagOf(this.tuneOf(c)) === x.tag);
      });
      await this.changeOver(still);
      if (!jobs.length) return;
      const waiting = want.map((x) => x.c.id).filter((id) => !has.some((y) => y.id === id));
      this.waits(waiting, 1);
      await waitForJobs(jobs);
      this.waits(waiting, -1);
    }
  }
  /** Which channels still wait for a copy: several songs may at once. */
  private waits(ids: string[], by: number): void {
    for (const id of ids) this.waiting.set(id, (this.waiting.get(id) ?? 0) + by);
    this.put({ tuning: [...this.waiting].filter(([, n]) => n > 0).map(([id]) => id) });
  }

  private async changeOver(to: ReadonlyArray<{ id: string; tag: string; semis: number }>): Promise<void> {
    const copy = (x: { id: string; tag: string }) => (x.tag ? (this.fits.get(x.id)?.findIndex((f) => f.tag === x.tag) ?? -1) + 1 : 0);
    const now = to.filter((x) => (this.s.values[`${x.id}/fit`] ?? 0) !== copy(x));
    if (!now.length) return;
    await this.rewire();
    const at = this.recorder && this.s.playing ? this.boundary("bar") : null;
    const values = { ...this.s.values };
    for (const x of now)
      for (const [id, v] of [["fit", copy(x)], ["semis", x.semis]] as const) {
        const key = `${x.id}/${id}`;
        if ((values[key] ?? 0) === v) continue;
        values[key] = v;
        if (!this.recorder) continue;
        if (at === null) this.engine?.set(x.id, id, v);
        else this.engine?.setAt(at, x.id, id, v);
      }
    this.put({ values });
    if (!this.recorder) await this.reload();
  }

  /** The copies made so far are for another tempo. */
  private dropCopies(): void {
    this.fits.clear();
    this.put({ values: Object.fromEntries(Object.entries(this.s.values).filter(([k]) => !k.endsWith("/fit") && !k.endsWith("/semis"))) });
  }

  /** Has the copies of a song that isn't on the stage yet made, so it comes in ready. */
  private async warm(paths: string[]): Promise<void> {
    const on = paths.filter((p) => (this.tracks.get(p)?.bpm ?? 0) > 0).map((path) => ({ path, role: roleFromName(channelName(path)) }));
    if (!on.length) return;
    const song = this.towards(this.heardKey(on));
    const r = await ArrangeService.Fit(on.map((x) => ({ id: "", path: x.path, role: x.role, grid: this.tracks.get(x.path)!.grid, shift: movedBy(x.role, undefined, song), voice: "", tone: 0 })) as never, this.s.tempoBpm);
    await waitForJobs((r.jobs ?? []).map((j) => j.id));
  }

  // ---------- what comes next ----------

  async queueSongs(given: string[]): Promise<void> {
    await this.queueUp(given);
    this.pilot.touched();
  }

  private async queueUp(given: string[]): Promise<void> {
    const { paths, songs: found } = await gather(given, AUDIO_EXTS);
    if (found > STAGE_AT_ONCE) return this.keep(bySong(paths.filter(isAudioPath), songOf));
    const songs = new Map<string, string[]>();
    for (const p of paths.filter(isAudioPath)) if (!this.s.channels.some((c) => c.path === p)) songs.set(songOf(p), [...(songs.get(songOf(p)) ?? []), p]);
    if (!songs.size) return;
    remember([...songs].map(([song, files]) => ({ name: song || songName(files[0]!).title, paths: files })));
    const added = [...songs].map(([song, files]): Queued => ({ id: `q${this.nextId++}`, name: song || songName(files[0]!).title, paths: files, ready: false }));
    this.put({ queue: [...this.s.queue, ...added] });
    this.save();
    void this.ready(added);
  }

  /** Puts a folder's songs in the list to pick from; nothing is read until one is picked. */
  private keep(songs: { name: string; paths: string[] }[]): void {
    remember([...songs].reverse().map((x) => ({ name: x.name || songName(x.paths[0]!).title, paths: x.paths })));
    toast({ title: `${songs.length} songs are in your list`, description: "They're under Next. Press one to get it ready", tone: "success" });
  }

  /** Listens to and fits the queued songs while the sound carries on. */
  private async ready(songs: Queued[]): Promise<void> {
    await this.start();
    for (const q of songs) {
      try {
        await this.prepare(q.paths);
        await this.engine?.preload(q.paths, urlFor);
        for (const p of q.paths) await this.look(p);
        await this.warm(q.paths);
      } catch (e) {
        say(e, `Couldn't get ${q.name} ready`);
      }
      this.put({ queue: this.s.queue.map((x) => (x.id === q.id ? { ...x, ready: true } : x)) });
    }
  }

  unqueue(id: string): void {
    this.put({ queue: this.s.queue.filter((x) => x.id !== id) });
    this.save();
    this.pilot.touched();
  }

  /** Brings a queued song in: it starts at its top on the next bar and its fader rises over so many bars. */
  async bringIn(id: string, bars: number, swap: boolean): Promise<void> {
    const q = this.s.queue.find((x) => x.id === id);
    if (!q) return;
    this.pilot.touched();
    await this.bring(q, bars, swap);
  }

  /** The hands of a bring-in, hers or the DJ's; `at` holds it for a bar line still to come. */
  private async bring(q: Queued, bars: number, swap: boolean, at = 0): Promise<string> {
    this.put({ queue: this.s.queue.filter((x) => x.id !== q.id) });
    const [stream] = await this.join(q.paths, 0, at);
    if (!stream) return "";
    // nothing of it could be read: what is playing stays
    if (this.s.channels.filter((c) => c.side === stream).every((c) => c.missing)) {
      this.dropStream(stream);
      return "";
    }
    const from = this.s.playing ? Math.max(this.boundary("bar") ?? this.corePos(), at) : this.corePos();
    const sec = (Math.max(0, bars) * 240) / this.s.tempoBpm;
    const out = swap ? this.longest(stream) : "";
    // what she stopped is done with: it goes as well, and can be put back
    if (swap) this.takeOff(this.stopped());
    this.ramps.set(stream, { from, sec, leave: false });
    if (out) this.ramps.set(out, { from, sec, leave: true });
    this.leaves();
    if (!this.s.playing) await this.play();
    return stream;
  }

  /** The song that has been heard longest: streams stand in the order they came. Songs with their fader down are waiting, not playing. */
  longest(but = ""): string {
    return this.s.streams.find((x) => x.id !== but && x.fader > 0 && !x.muted && !this.ramps.has(x.id) && this.s.channels.some((c) => c.side === x.id))?.id ?? "";
  }

  private leaves(): void {
    this.put({ leaving: [...this.ramps].filter(([, r]) => r.leave).map(([id]) => id) });
  }

  /** Songs coming in and going out, at equal power, so the room never dips between them. */
  private ramp(): void {
    const now = this.corePos();
    for (const [stream, r] of [...this.ramps]) {
      if (now < r.from) continue;
      const has = this.s.streams.find((x) => x.id === stream);
      if (!has) {
        this.ramps.delete(stream);
        continue;
      }
      r.start ??= has.fader;
      const p = r.sec > 0 ? Math.min(1, (now - r.from) / r.sec) : 1;
      // a fader's gain is its square
      const v = p >= 1 ? (r.leave ? 0 : 1) : r.leave ? r.start * Math.sqrt(Math.cos((p * Math.PI) / 2)) : Math.max(r.start, Math.sqrt(Math.sin((p * Math.PI) / 2)));
      if (p >= 1 || Math.abs(v - has.fader) >= 0.012) this.fade(stream, v);
      if (p < 1) continue;
      this.ramps.delete(stream);
      this.leaves();
      if (r.leave) this.dropStream(stream);
    }
  }

  /** Makes the engine and opens the last project. Safe to call twice. */
  start(): Promise<void> {
    this.starting ??= this.boot().catch((e: unknown) => this.put({ busy: "", problem: toAppError(e).message, ready: true }));
    return this.starting;
  }

  private async boot(): Promise<void> {
    this.put({ ...initial, stamp: this.s.stamp, going: { ...initial.going, turn: readTurn() } });
    await loadSongFolders();
    const engine = await createLiveEngine();
    if (this.gone) return void engine.dispose();
    this.engine = engine;
    this.offs.push(engine.onLog((e) => this.heard(e)));
    this.offs.push(engine.onState((st) => this.tick(st.playing, st.sec)));
    this.offs.push(engine.onError((m) => this.put({ problem: m })));
    // Closes anything a crash left open before the list is read.
    await JamService.Sessions("");
    const list = (await JamService.List()) ?? [];
    const latest = list[0];
    if (latest && !window.localStorage.getItem(FRESH_KEY)) await this.openProject(latest.id);
    else this.put({ bindings: await defaultBindings() });
    this.put({ ready: true, stamp: this.s.stamp + 1 });
  }

  async openProject(id: string): Promise<void> {
    await this.endSession();
    this.listenGen++;
    this.regrid = null;
    this.put({ listening: false });
    const doc = await JamService.Get(id);
    const info = ((await JamService.List()) ?? []).find((p) => p.id === id);
    if ((doc.channels ?? []).length && (doc.channels ?? []).every((c) => OLD_LOOP.test(baseName(c.path)))) return this.newProject();
    this.doc = doc;
    this.seed = doc.seed || 1;
    this.chords = (doc.chords ?? []).map((c) => ({ sec: c.sec, notes: c.notes ?? [] }));
    this.forget();
    const channels: Channel[] = (doc.channels ?? []).map((c) => ({
      id: c.id,
      name: channelName(c.path),
      path: c.path,
      role: c.role,
      side: c.side || "a",
      gainDb: c.gainDb,
      bpm: c.grid?.bpm ?? 0,
      firstMs: c.grid?.firstMs ?? 0,
      durationMs: 0,
    }));
    const hotCues: ByStream<HotCue[]> = { a: [], b: [], ...(Object.fromEntries(Object.entries(doc.hotCues ?? {}).map(([k, v]) => [k, v ?? []])) as Record<string, HotCue[]>) };
    const scenes: Scenes = [0, 1, 2, 3].map((slot) => {
      const found = (doc.scenes ?? []).find((x) => x.slot === slot);
      return found ? (Object.fromEntries(Object.entries(found.values ?? {}).filter((e): e is [string, number] => typeof e[1] === "number")) as Record<string, number>) : null;
    });
    const bindings = doc.bindings?.length ? doc.bindings : await defaultBindings();
    const deep = doc.deep?.length ? doc.deep : oldPlaced(id);
    // An older Jam's streams are its sides.
    const streams: Stream[] = (doc.streams ?? []).map((x) => ({ id: x.id, name: x.name, color: x.color, fader: x.fader, muted: x.muted, key: x.key ?? "", free: !!x.free, nudge: x.nudge ?? 0 }));
    for (const c of channels) if (!streams.some((x) => x.id === c.side)) streams.push({ id: c.side, name: songOf(c.path) || c.name, color: colorOf(songOf(c.path), streams.map((x) => x.color)), fader: 1, muted: false, key: "", free: false, nudge: 0 });
    const values: Record<string, number> = standing(deep);
    for (const x of streams) {
      if (x.fader < 1) values[`${x.id}/gain`] = faderDb(x.fader);
      if (x.muted) values[`${x.id}/mute`] = 1;
    }
    for (const c of doc.channels ?? []) if (c.shiftSec) values[`${c.id}/shift`] = c.shiftSec;
    for (const [target, list] of Object.entries(doc.chains ?? {})) this.fx[target] = (list ?? []).map((f) => {
      const params = Object.fromEntries(Object.entries(f.params ?? {}).filter((e): e is [string, number] => typeof e[1] === "number"));
      return { id: f.id, device: f.device, off: f.off, params, base: { id: f.id, device: f.device, off: f.off, params } };
    });
    this.put({ deep, bindings, projectId: id, name: info ? info.name : "Jam", channels, streams, strict: !!doc.strict, limits: limitsOf(doc.limits), places: {}, keyMatch: (doc.keyMatch ?? "") as KeyMatch, keyHost: doc.keyHost ?? "", tunes: Object.fromEntries((doc.channels ?? []).flatMap((c) => (c.tune && (c.tune.key || c.tune.voice || c.tune.tone) ? [[c.id, c.tune]] : []))), tuning: [], leaving: [], pulls: {}, heard: {}, queue: [], chains: {}, tempoBpm: doc.tempoBpm || 120, snap: (doc.snap || "beat") as Snap, values, pending: {}, hotCues, scenes, sections: { a: [], b: [] }, songKey: doc.key ?? "" });
    this.chainState();
    const queue = (doc.queue ?? []).map((q): Queued => ({ id: `q${this.nextId++}`, name: q.name, paths: q.paths ?? [], ready: false }));
    if (queue.length) {
      this.put({ queue });
      void this.ready(queue);
    }
    await this.measure(channels.map((c) => c.path));
    await this.reload();
    this.reblend();
    void this.fit(channels.map((c) => c.id));
    remember(streams.map((x) => ({ name: x.name, paths: channels.filter((c) => c.side === x.id).map((c) => c.path) })).reverse());
  }

  private forget(): void {
    this.fx = {};
    this.painted.clear();
    this.fits.clear();
    this.heldSet.clear();
    this.ramps.clear();
    this.blendBars = "";
    this.seats.clear();
    this.reached.clear();
    this.lastGain.clear();
    this.arriving.clear();
    this.beatOff.clear();
    this.sliding.clear();
    this.sought.clear();
    this.parked.clear();
    this.drives = "";
    this.due = { at: 0, ids: new Set() };
    this.landed();
    this.pilot.reset();
  }

  /** An empty stage: nothing of the last one plays, waits or comes back by itself. */
  async newProject(): Promise<void> {
    this.era++;
    const was = this.s.channels.length ? this.s.projectId : "";
    // the last stage and its take are put away while the new one is already there
    await this.saveNow();
    this.engine?.stop();
    const ending = this.endSession(true);
    window.localStorage.setItem(FRESH_KEY, "1");
    this.listenGen++;
    this.regrid = null;
    this.put({ listening: false });
    this.doc = null;
    this.chords = [];
    this.forget();
    this.put({ streams: [], pulls: {}, heard: {}, queue: [], chains: {}, strict: false, limits: LIMITS, places: {}, keyMatch: "close", keyHost: "", tunes: {}, tuning: [], leaving: [], projectId: "", name: "Jam", channels: [], values: {}, pending: {}, hotCues: { a: [], b: [] }, scenes: [null, null, null, null], sections: { a: [], b: [] }, songKey: "", tempoBpm: 120, problem: "", deep: [] });
    await ending;
    this.put({ bindings: await defaultBindings() });
    await this.reload();
    if (was)
      toast({
        title: "New stage",
        action: { label: "Back to the last one", onClick: () => (window.localStorage.removeItem(FRESH_KEY), this.era++, void this.openProject(was)) },
      });
  }

  /**
   * Puts files on the stage and starts them in time. Stems of one song stand
   * together in one stream. The first song plays at once; each one after it is
   * heard as soon as it is on the beat, in the places the board has for it.
   */
  async addFiles(given: string[]): Promise<void> {
    const { paths, songs } = await gather(given, AUDIO_EXTS);
    const audio = paths.filter(isAudioPath);
    // A whole folder doesn't fit on a stage: a few songs start, the rest wait in the list beside it.
    if (songs > STAGE_AT_ONCE) {
      const all = bySong(audio, songOf);
      this.keep(all);
      await this.start();
      if (!this.s.channels.length) await this.join(all.slice(0, STAGE_AT_ONCE).flatMap((x) => x.paths));
      return;
    }
    if (!audio.length) {
      if (paths.length) toast({ title: "Jam takes sound files", tone: "warn" });
      return;
    }
    await this.start();
    await this.join(audio);
    this.pilot.touched();
  }

  /** Adds songs, each to its stream, without a stop. `fader` says where new streams' faders start. */
  private async join(paths: string[], fader?: number, at = 0): Promise<string[]> {
    const era = this.era;
    const over = () => era !== this.era;
    const was = this.s.channels;
    const songs = new Map<string, string[]>();
    for (const p of paths) if (!was.some((c) => c.path === p)) songs.set(songOf(p), [...(songs.get(songOf(p)) ?? []), p]);
    if (!songs.size) return [];
    // An empty stage: the first song sounds as soon as it can, and the rest join it, however many they are.
    if (!was.length && songs.size > 1 && !this.s.playing) {
      const [first, ...rest] = [...songs.values()];
      const into = await this.join(first!, fader);
      return [...into, ...(await this.join(rest.flat(), fader))];
    }
    // Read them while what's playing plays on.
    if (this.s.playing) {
      this.put({ busy: "Opening them" });
      await this.engine?.preload([...songs.values()].flat(), urlFor).catch(() => {});
      this.put({ busy: "" });
      if (over()) return [];
    }
    let n = [...(this.take?.channels ?? []), ...this.s.channels].reduce((m, c) => Math.max(m, Number(c.id.slice(1)) || 0), 0);
    const takeTempo = !was.length;
    const fresh: Channel[] = [];
    const into: string[] = [];
    for (const [song, files] of songs) {
      const channels = this.s.channels;
      let stream = this.s.streams.find((x) => channels.some((c) => c.side === x.id && songOf(c.path) === song))?.id;
      if (!stream) {
        const id = this.newStreamId();
        this.makeStream(id, song || songName(files[0]!).title, fader ?? 1);
        // it is heard once it is on the beat; a song that is brought in rises by itself
        if (this.s.streams.length > 1 && fader === undefined) this.arriving.add(id);
        stream = id;
      }
      into.push(stream);
      remember([{ name: song || songName(files[0]!).title, paths: files }]);
      this.played.push(song || songName(files[0]!).title);
      const added = files.map((path): Channel => ({ id: `c${++n}`, name: channelName(path), path, role: roleFromName(channelName(path)), side: stream!, gainDb: 0, bpm: 0, firstMs: 0, durationMs: 0 }));
      this.put({ channels: [...this.s.channels, ...added] });
      fresh.push(...added);
    }
    const added = fresh.map((c) => c.path);
    this.put({ busy: "Opening them" });
    // What is already known applies at once; the rest plays as it is, now.
    await this.measure(added, takeTempo);
    this.put({ busy: "" });
    if (over()) return [];
    window.localStorage.removeItem(FRESH_KEY);
    await this.enter(fresh, at);
    this.save();
    this.showSync();
    const waits = into.filter((x) => this.arriving.has(x));
    void this.listen(added, takeTempo)
      .then(() => {
        // a copy in the session's tempo is worth a short wait; without one it would play as vinyl does, out of key
        const copies = this.fit(fresh.map((c) => c.id));
        return waits.length ? Promise.race([copies, new Promise((r) => window.setTimeout(r, COPIES_WAIT_MS))]) : copies;
      })
      .then(() => !over() && this.arrived(waits));
    void grabLoose(added.map((path) => ({ path })));
    // Playing at once; a song that was already going carries on where it was.
    if (!this.s.playing && takeTempo) await this.play({ auto: true });
    return into;
  }

  /** Lets new channels into the mixer: each song from its top, on the next bar (or the one asked for, if later). */
  private async enter(fresh: Channel[], from = 0): Promise<void> {
    const ids = fresh.map((c) => c.id);
    const barSec = 240 / this.s.tempoBpm;
    if (this.s.playing) {
      const at = Math.max(from, this.boundary("bar") ?? Math.ceil(this.corePos() / barSec) * barSec);
      const values = { ...this.s.values };
      for (const side of new Set(fresh.map((c) => c.side))) {
        const all = this.s.channels.filter((x) => x.side === side && x.durationMs > 0);
        const mate = all.find((x) => !ids.includes(x.id));
        const from = mate ? 0 : ((this.s.streams.length > 1 ? this.spot(side, at) : null) ?? 0);
        for (const c of all.filter((x) => ids.includes(x.id))) values[`${c.id}/shift`] = mate ? (values[`${mate.id}/shift`] ?? 0) : mod(from - (this.deckSec(side) + at - this.corePos()), this.loopSec(c));
      }
      this.put({ values });
    }
    const take = this.take;
    if (!take || !this.recorder) {
      await this.reload();
      return this.reblend();
    }
    const starts: Record<string, number> = {};
    for (const c of this.s.channels.filter((x) => ids.includes(x.id))) {
      take.channels.push(c);
      take.born.set(c.id, c.side);
      take.extra.push({ sec: 0, target: c.id, control: "in", value: 0, glide: 0.01 });
      starts[`${c.id}/in`] = 0;
      starts[`${c.id}/shift`] = 0;
      starts[`${c.id}/fit`] = 0;
      starts[`${c.id}/semis`] = 0;
    }
    for (const x of this.s.streams) if (fresh.some((c) => c.side === x.id) && !take.streams.has(x.id) && !take.opening.some((e) => e.target === x.id)) take.extra.push({ sec: 0, target: x.id, control: "gain", value: -60, glide: 0.01 });
    await this.rewire(starts);
    for (const x of this.s.streams) if (fresh.some((c) => c.side === x.id)) this.engine?.set(x.id, "gain", this.s.values[`${x.id}/gain`] ?? 0);
    this.reblend();
    for (const id of ids) {
      const shift = this.s.values[`${id}/shift`];
      if (shift) this.engine?.set(id, "shift", shift);
      this.engine?.set(id, "in", 1);
    }
  }

  /** No question is asked any more: a third song gets a stream of its own. */
  async replaceSide(_yes: boolean): Promise<void> {
    this.put({ ask: null });
  }

  /** Asks Go to listen to the files and waits for it. */
  private async prepare(paths: string[]): Promise<void> {
    const songs = new Map<string, string[]>();
    for (const p of paths.filter((x) => !this.tracks.has(x))) songs.set(songOf(p), [...(songs.get(songOf(p)) ?? []), p]);
    const jobs = (
      await Promise.all(
        [...songs.values()].map(async (files) =>
          (await ArrangeService.Prepare(
            files.map((path) => ({ path, role: "" as never, words: [] })),
            { bpm: 0, group: files.length > 1, force: false },
          )) ?? [],
        ),
      )
    ).flat();
    await waitForJobs(jobs.map((j) => j.id));
  }

  /** Listens for beats, keys and chords while the sound already plays, then lines it up. */
  private async listen(paths: string[], takeTempo: boolean): Promise<void> {
    const unknown = paths.filter((p) => !this.tracks.has(p));
    if (!unknown.length) return;
    const gen = ++this.listenGen;
    this.put({ listening: true });
    try {
      await this.prepare(unknown);
    } catch (e) {
      say(e, "Couldn't listen to them, so they play as they are");
    }
    if (gen === this.listenGen) this.put({ listening: false });
    // One song's grid at a time: each compares the stage with how it found it.
    this.aligning = this.aligning.then(() => this.align(paths, takeTempo)).catch((e: unknown) => console.warn("align", toAppError(e).message));
    await this.aligning;
  }

  /** Puts a grid that arrived late onto sounds that are already on the stage. */
  private async align(paths: string[], takeTempo: boolean): Promise<void> {
    const on = paths.filter((p) => this.s.channels.some((c) => c.path === p));
    if (!on.length || this.gone) return;
    const timing = () => JSON.stringify([this.s.tempoBpm, this.s.channels.map((c) => [c.id, c.bpm, Math.round(c.firstMs), Math.round(c.durationMs)]), this.chords]);
    const before = timing();
    const was = this.s.channels;
    const tempo = this.s.tempoBpm;
    const chords = this.chords;
    await this.measure(on, takeTempo);
    // Nothing that sounds changed (sections only): nothing to restart.
    if (timing() === before) return this.save();
    // Hold the old timing and chords until it is safe to change them: Geode
    // follows the chords, so they are as much the sound as the grid is.
    const next = { channels: this.s.channels, tempoBpm: this.s.tempoBpm };
    const mine = next.channels.filter((c) => on.includes(c.path));
    const earlier = this.regrid;
    const found = this.chords;
    const apply = async () => {
      if (earlier) await earlier();
      this.regrid = null;
      this.chords = found;
      if (next.tempoBpm !== this.s.tempoBpm) this.dropCopies();
      this.put({ tempoBpm: next.tempoBpm, channels: this.s.channels.map((c) => {
        const x = mine.find((y) => y.id === c.id);
        return x ? { ...c, bpm: x.bpm, firstMs: x.firstMs, durationMs: x.durationMs } : c;
      }) });
      await this.reload();
      this.save();
      void this.fit(this.s.channels.map((c) => c.id));
    };
    // Songs that joined a take in progress take their grid at once: the take keeps its own tempo.
    if (this.take && next.tempoBpm === tempo && this.s.streams.length > 1) {
      this.chords = chords;
      for (const c of next.channels) {
        const i = this.take.channels.findIndex((x) => x.id === c.id);
        if (i >= 0) this.take.channels[i] = c;
      }
      this.put({ channels: next.channels });
      return void this.rewire().then(() => this.reblend());
    }
    if (!this.recorder && !this.s.pass) return apply();
    this.chords = chords;
    this.put({ channels: was, tempoBpm: tempo });
    // A take in progress was made without the grid: changing it underneath would
    // make its render differ from what was heard.
    this.regrid = apply;
    if (this.touched || this.s.pass) return void toast({ title: "The beat grid arrives when this take ends" });
    // Nothing of the person's in it yet: start it again, in time.
    const playing = this.s.playing;
    const auto = this.autoTake;
    this.autoTake = true;
    const lead = this.s.channels[0]!;
    const at = this.corePos();
    await this.endSession();
    // Carry on from the same place in the song: the new timeline starts at its first downbeat.
    const now = this.s.channels[0]!;
    const inSec = at * rateOf(lead, tempo) + (lead.bpm > 0 ? lead.firstMs / 1000 : 0);
    if (playing) await this.play({ auto, from: Math.max(0, (inSec - (now.bpm > 0 ? now.firstMs / 1000 : 0)) / rateOf(now, this.s.tempoBpm)) });
  }

  /** Lengths, grids and chords for the channels on these paths. */
  private async measure(paths: string[], takeTempo = false): Promise<void> {
    for (const path of paths) {
      let patch: Partial<Channel> = {};
      try {
        const t = await ArrangeService.Track(path);
        if (t) {
          patch = { bpm: t.grid.bpm, firstMs: t.grid.firstMs, durationMs: t.durationMs };
          this.tracks.set(path, trackInfo(t));
          if (t.key && this.s.channels[0]?.path === path) this.put({ songKey: t.key });
          const first = this.s.channels[0]?.path === path;
          if (first && t.grid.bpm > 0 && (takeTempo || !this.chords.length)) this.chords = chordsOf(t.chords ?? [], t.grid.bpm);
          if (first && takeTempo && t.grid.bpm > 0) this.put({ tempoBpm: Math.round(t.grid.bpm * 100) / 100 });
        }
        if (!patch.durationMs) patch.durationMs = await decodedMs(path);
      } catch {
        patch = { missing: true, durationMs: 0 };
      }
      this.put({ channels: this.s.channels.map((c) => (c.path === path ? { ...c, ...patch } : c)) });
    }
    this.map();
    void this.paint();
  }

  /** Streams take their colour from their song's album art. */
  private async paint(): Promise<void> {
    const songs = this.s.streams.map((x) => ({ id: x.id, files: this.s.channels.filter((c) => c.side === x.id).map((c) => c.path) })).filter((x) => x.files.length && !this.painted.has(x.id));
    if (!songs.length) return;
    for (const x of songs) this.painted.add(x.id);
    const art = await songArt(songs.map((x) => x.files));
    const from = new Map(songs.map((x, i) => [x.id, art[i] ?? []]));
    const taken = this.s.streams.filter((x) => !from.get(x.id)?.length).map((x) => x.color);
    const color = new Map<string, string>();
    for (const [id, list] of from) {
      const c = pickArt(list, taken);
      if (c) color.set(id, c), taken.push(c);
    }
    if (!color.size) return;
    this.put({ streams: this.s.streams.map((x) => (color.has(x.id) ? { ...x, color: color.get(x.id)! } : x)) });
    this.save();
  }

  /** Reads what listening found about a file that isn't on the stage yet. */
  private async look(path: string): Promise<void> {
    const t = await ArrangeService.Track(path).catch(() => null);
    if (t) this.tracks.set(path, trackInfo(t));
  }

  /** Each stream's sections, from the first of its sounds that was listened to. */
  private map(): void {
    const sections: ByStream<MapSection[]> = { a: [], b: [] };
    for (const side of new Set(this.s.channels.map((c) => c.side))) {
      const c = this.s.channels.find((x) => x.side === side && (this.tracks.get(x.path)?.bpm ?? 0) > 0);
      const t = c && this.tracks.get(c.path);
      if (t) sections[side] = sectionsOf(t, Math.floor((t.durationMs - t.firstMs) / (240_000 / t.bpm) + 0.03));
    }
    this.put({ sections });
  }

  async removeChannel(id: string): Promise<void> {
    const c = this.s.channels.find((x) => x.id === id);
    if (!c) return;
    this.letOut([c]);
    const channels = this.s.channels.filter((x) => x.id !== id);
    this.put({ channels, pending: {}, streams: this.s.streams.filter((x) => x.id !== c.side || channels.some((y) => y.side === x.id)) });
    this.map();
    this.reblend();
    if (!this.recorder) await this.reload();
    this.save();
  }

  async setTempo(bpm: number): Promise<void> {
    if (!(bpm >= 40 && bpm <= 220)) return;
    await this.endSession();
    this.dropCopies();
    this.put({ tempoBpm: bpm });
    await this.reload();
    this.save();
    void this.fit(this.s.channels.map((c) => c.id));
  }

  setDeep(deep: Jam.Placed[]): void {
    this.put({ deep });
    this.save();
  }

  /** Keeps what was learned: with this stage, and as the person's own. */
  setBindings(bindings: Jam.Binding[]): void {
    this.put({ bindings });
    this.save();
    void JamService.SaveDefaultBindings(bindings).catch((e: unknown) => say(e, "Couldn't keep that binding"));
  }

  setSnap(snap: Snap): void {
    this.put({ snap });
    this.save();
  }

  /** A fresh mixer holding the board as it stands. Only between sessions. */
  private reload(): Promise<void> {
    this.loading = this.loading.then(async () => {
      const engine = this.engine;
      if (!engine || this.recorder) return;
      const board = this.board();
      this.index(board);
      this.clocks = restClocks(this.s.streams.map((x) => x.id));
      this.travel = new Odometer();
      this.unheard.clear();
      this.put({ pending: {} });
      try {
        // an empty stage too: the mixer would go on holding the last songs, and play them
        if (board.channels.length || this.loaded) await engine.load(planOf(board), urlFor);
        this.loaded = board.channels.length > 0;
        this.put({ problem: "" });
      } catch (e) {
        this.put({ problem: toAppError(e).message });
      }
    });
    return this.loading;
  }

  // ---------- the session ----------

  /** Starts recording, if it isn't already. Called by the first play or touch. */
  private ensureSession(auto = false): void {
    const engine = this.engine;
    if (!engine || this.recorder || this.s.pass || !this.s.channels.length) return;
    for (const [t, list] of Object.entries(this.fx)) {
      this.fx[t] = list.filter((f) => !f.gone);
      for (const f of this.fx[t]!) f.base = { id: f.id, device: f.device, off: f.off, params: { ...f.params } };
    }
    const board = this.board();
    this.take = { opening: openingEvents(board), extra: [], channels: [...this.s.channels], born: new Map(this.s.channels.map((c) => [c.id, c.side])), streams: new Set(this.s.channels.map((c) => c.side)), controls: new Map() };
    const name = `Take ${new Date().toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
    const spec: Jam.BeginSpec = {
      project: this.s.projectId,
      name,
      sampleRate: engine.context?.sampleRate ?? SAMPLE_RATE,
      tempoBpm: board.tempoBpm,
      plan: planOf(board) as never,
      controls: this.takeControls(board),
    };
    const recorder = new Recorder(engine, spec, (e) => this.put({ problem: `Not recording: ${toAppError(e).message}` }));
    this.recorder = recorder;
    this.autoTake = auto;
    this.touched = false;
    this.put({ session: { id: "", name } });
    void recorder.flush().then(() => {
      if (this.recorder === recorder) this.put({ session: { id: recorder.id, name } });
    });
    this.armIdle();
  }

  /** Stops and files the session. */
  /** `leaving`: the stage is about to change, so it isn't put back into the mixer. */
  async endSession(leaving = false): Promise<void> {
    if (this.s.pass) await this.stopPass();
    const recorder = this.recorder;
    window.clearTimeout(this.idle);
    if (!recorder) return;
    this.engine?.stop();
    // The fade-out belongs to the recording.
    await new Promise((r) => setTimeout(r, 60));
    this.recorder = null;
    this.take = null;
    // a rewind that hadn't landed: the next take must not start braked
    this.landed();
    this.pilot.clockReset();
    this.put({ values: without(this.s.values, "master/brake"), pending: {} });
    for (const t of Object.keys(this.fx)) this.fx[t] = this.fx[t]!.filter((f) => !f.gone);
    try {
      let info = await recorder.stop();
      // A take that began by itself and was never touched is only the loop.
      if (info && this.autoTake && !this.touched) {
        await JamService.DeleteSession(info.id).catch(() => {});
        info = null;
      }
      this.put({ session: null, playing: false, last: info, stamp: this.s.stamp + 1 });
    } catch (e) {
      this.put({ session: null, playing: false, stamp: this.s.stamp + 1 });
      say(e, "Couldn't finish the session");
    }
    if (leaving) return;
    if (this.regrid) await this.regrid();
    else await this.reload();
  }

  private armIdle(): void {
    window.clearTimeout(this.idle);
    if (this.recorder && !this.s.playing) this.idle = window.setTimeout(() => void this.endSession(), IDLE_END_MS);
  }

  private tick(playing: boolean, sec: number): void {
    if (playing && !this.replay) this.travel.see(this.corePos());
    if (playing !== this.s.playing) {
      this.put({ playing });
      this.armIdle();
    }
    if (this.s.pass) this.follow();
    else if (playing) {
      if (this.ramps.size) this.ramp();
      this.everyBar();
      if (this.backAt && this.corePos() >= this.backAt + 0.05) {
        this.pilot.rewound(this.backBars);
        this.landed();
      }
    }
    if (this.s.pass && playing && sec >= this.passEnd) void this.stopPass();
  }

  // ---------- playing ----------

  async play(opts: { auto?: boolean; from?: number } = {}): Promise<void> {
    await this.loading;
    if (!this.engine || !this.s.channels.length) return;
    this.ensureSession(!!opts.auto);
    this.put({ playing: true });
    window.clearTimeout(this.idle);
    await this.engine.play(opts.from);
  }

  stop(): void {
    if (this.s.pass) return void this.stopPass();
    // stopped mid-rewind: the brake lets go; the way back still happens when it plays on
    if (this.backAt) this.set("master", "brake", 0, { at: null });
    this.engine?.stop();
    this.put({ playing: false });
    this.armIdle();
  }

  toggleTransport(): void {
    if (this.tap?.("master", "act:play", 1)) return;
    if (this.s.playing) this.stop();
    else void this.play();
  }

  /** Where the mixer's playhead is now (the pictures' time plus the way to the speakers). */
  private corePos(): number {
    const st = this.engine?.state();
    return st ? st.sec + (st.playing ? st.latency : 0) : 0;
  }

  /** The next beat, bar or phrase of the song, or now (null) when Snap is off. */
  boundary(snap: Snap | "phrase"): number | null {
    if (!this.engine || !this.s.playing || snap === "off") return null;
    const q = snap === "phrase" ? 16 : snap === "bar" ? 4 : 1;
    const beat = (this.corePos() * this.s.tempoBpm) / 60;
    return (Math.ceil(beat / q + 0.02) * q * 60) / this.s.tempoBpm;
  }

  private send(target: string, def: ControlDef, value: number, at: number | null): void {
    const engine = this.engine;
    if (!engine) return;
    this.touched = true;
    const e = engineControl(def, target);
    if (this.s.pass) this.punch(e.target, e.control);
    const key = keyOf(target, def.id);
    this.unheard.set(key, (this.unheard.get(key) ?? 0) + 1);
    if (at === null) engine.set(e.target, e.control, value);
    else engine.setAt(at, e.target, e.control, value);
  }

  /**
   * Turns one control. Jumps, loops and mutes follow Snap; knobs never do.
   * The first touch starts the recording.
   */
  set(target: string, id: string, value: number, opts: { at?: number | null } = {}): void {
    const def = control(id);
    if (!def || !this.engine) return;
    if (this.tap?.(target, id, value)) return;
    this.ensureSession();
    const v = Math.max(def.min, Math.min(def.max, value));
    const at = opts.at !== undefined ? opts.at : def.snaps ? this.boundary(this.s.snap) : null;
    const key = keyOf(target, id);
    // A device waiting switched off comes in the first time it is wanted.
    if (def.insert?.off && def.insert.param && (def.kind === "jump" || Math.abs(v - def.neutral) > 1e-9)) {
      const sw = control(`${def.insert.id}.off`);
      if (sw && (this.s.values[keyOf(target, sw.id)] ?? 1) !== 0) {
        this.put({ values: { ...this.s.values, [keyOf(target, sw.id)]: 0 } });
        this.send(target, sw, 0, at);
      }
    }
    if (at === null) {
      const { [key]: _, ...pending } = this.s.pending;
      this.put({ values: { ...this.s.values, [key]: v }, pending });
    } else this.put({ pending: { ...this.s.pending, [key]: v } });
    this.send(target, def, v, at);
    if (id === "gain" && !this.own && v > (this.lastGain.get(target) ?? -Infinity) + 0.05) this.reach(target);
    if (id === "gain") this.lastGain.set(target, v);
    if (isStream(target) || target === "master" || id === "gain" || id === "mute") {
      this.faders();
      if (id === "gain" || id === "mute" || id === "xfade") this.reblend();
    }
    this.save();
    if (!this.own && (id === "gain" || id === "mute" || id === "solo" || id === "xfade")) this.pilot.touched();
  }

  /** What a control is set to, counting what is still waiting for its beat. */
  held(target: string, id: string): number {
    return this.s.pending[keyOf(target, id)] ?? this.value(target, id);
  }

  value(target: string, id: string): number {
    const def = control(id);
    return def ? valueOf(this.board(), target, def) : 0;
  }

  rest(target: string, id: string): number {
    const def = control(id);
    return def ? restOf(this.board(), target, def) : 0;
  }

  toggle(target: string, id: string): void {
    this.set(target, id, this.held(target, id) >= 0.5 ? 0 : 1);
  }

  /** Loops a side (or everything) for so many bars; the same again lets go. */
  loop(target: string, bars: number): void {
    if (this.tap?.(target, `act:loop:${bars}`, 1)) return;
    const sec = (bars * 240) / this.s.tempoBpm;
    this.set(target, "loop", Math.abs(this.held(target, "loop") - sec) < 1e-6 ? 0 : sec);
  }

  /** A side's playhead when the master is at `master` (default: now). */
  sideSec(side: string, master = this.corePos()): number {
    return sidePos(this.clocks[side] ?? this.clocks.master!, this.replay ? this.replay.travelled : this.travel.at(master));
  }

  /** Sends a playhead somewhere, at a time worked out from where it will be then. */
  private go(target: string, at: number | null, where: (pos: number) => number): void {
    const def = control("jump");
    if (!def || !this.engine) return;
    this.ensureSession();
    // Unsnapped, a jump is still set a moment ahead, so it keeps the beat.
    const when = at ?? (this.s.playing ? this.corePos() + 0.03 : null);
    const master = when ?? this.corePos();
    const pos = target === "master" ? master : this.sideSec(target, master);
    this.send(target, def, Math.max(0, where(pos)), when);
  }

  /** Jumps by beats from where the playhead will be. */
  jump(target: string, beats: number): void {
    if (this.tap?.(target, `act:jump:${beats}`, 1)) return;
    this.go(target, this.boundary(this.s.snap), (pos) => pos + (beats * 60) / this.s.tempoBpm);
  }

  /** Jumps to a bar of the song. */
  cue(target: string, bar: number): void {
    this.go(target, this.boundary(this.s.snap), () => (bar * 240) / this.s.tempoBpm);
  }

  /** A hot cue pad: empty, it keeps this spot; kept, it goes there. */
  hotCue(side: string, slot: number): void {
    if (this.tap?.(side, `act:hot:${slot}`, 1)) return;
    const cue = (this.s.hotCues[side] ?? []).find((c) => c.slot === slot);
    if (cue) return this.cue(side, cue.bar);
    const bars = (this.sideSec(side, this.s.playing ? this.corePos() : (this.engine?.state().sec ?? 0)) * this.s.tempoBpm) / 240;
    const q = this.s.snap === "bar" ? 1 : this.s.snap === "beat" ? 4 : 1000;
    const bar = Math.max(0, Math.round(bars * q) / q);
    this.put({ hotCues: { ...this.s.hotCues, [side]: [...(this.s.hotCues[side] ?? []), { slot, bar, name: "" }] } });
    this.save();
  }

  clearCue(side: string, slot: number): void {
    this.put({ hotCues: { ...this.s.hotCues, [side]: (this.s.hotCues[side] ?? []).filter((c) => c.slot !== slot) } });
    this.save();
  }

  /** A deck's Sync key: on the beat with the drums that play, and it stays there. */
  sync(side: string): void {
    if (this.tap?.(side, "act:sync", 1)) return;
    this.setSync(side, true);
  }

  /** Where a section starts, in the side's own loop. */
  private sectionSec(side: string, bar: number, pos: number): number {
    const map = this.s.sections[side] ?? [];
    const last = map[map.length - 1];
    const loop = ((last ? last.bar + last.bars : 0) * 240) / this.s.tempoBpm;
    return (loop > 0 ? Math.floor(pos / loop + 1e-6) * loop : 0) + (bar * 240) / this.s.tempoBpm;
  }

  /** Moves a side to a section, landing on a bar line (a phrase line when Snap is Bar). */
  sectionJump(side: string, bar: number): void {
    if (this.tap?.(side, `act:section:${bar}`, 1)) return;
    const at = this.boundary(this.s.snap === "bar" ? "phrase" : "bar");
    this.go(side, at, (pos) => this.sectionSec(side, bar, pos));
  }

  /** Echo out: everything is thrown into the echo and cut on the beat; again brings it back. */
  echoOut(on: boolean): void {
    if (this.tap?.("master", "act:echoOut", 1)) return;
    const at = this.boundary(on ? "beat" : "bar");
    if (on) {
      this.set("master", "echo", 1, { at: null });
      this.set("master", "gain", -60, { at });
    } else {
      this.set("master", "echo", 0, { at });
      this.set("master", "gain", 0, { at });
    }
  }

  /** Letting go of the Tension lever: everything releases on the next downbeat. */
  releaseTension(): void {
    if (this.held("master", "tension") <= 0) return;
    this.set("master", "tension", 0, { at: this.boundary("bar") });
  }

  /** Keeps the board's sound as it stands in one corner of the morph pad. */
  storeScene(slot: number): void {
    const board = this.board();
    const values: Record<string, number> = {};
    for (const target of targetsOf(board)) {
      for (const def of controlsOn(placeOf(target))) {
        if (!def.morph) continue;
        const v = this.held(target, def.id);
        if (Math.abs(v - restOf(board, target, def)) > 1e-9) values[keyOf(target, def.id)] = v;
      }
    }
    this.put({ scenes: this.s.scenes.map((s, i) => (i === slot ? values : s)) });
    this.save();
  }

  clearScene(slot: number): void {
    this.put({ scenes: this.s.scenes.map((s, i) => (i === slot ? null : s)) });
    this.save();
  }

  /** The pad at (x, y), 0..1: a mix of the kept corners by nearness. */
  morph(x: number, y: number): void {
    const weights = [(1 - x) * (1 - y), x * (1 - y), (1 - x) * y, x * y];
    const kept = this.s.scenes.map((s, i) => ({ s, w: weights[i]! })).filter((k): k is { s: Record<string, number>; w: number } => !!k.s);
    this.set("master", "morph.x", x);
    this.set("master", "morph.y", y);
    const total = kept.reduce((n, k) => n + k.w, 0);
    if (total < 1e-6) return;
    const board = this.board();
    const nearest = kept.reduce((a, b) => (b.w > a.w ? b : a));
    for (const key of new Set(kept.flatMap((k) => Object.keys(k.s)))) {
      const cut = key.indexOf("/");
      const target = key.slice(0, cut);
      const def = control(key.slice(cut + 1));
      if (!def || !targetsOf(board).includes(target)) continue;
      const rest = restOf(board, target, def);
      const v = def.kind === "knob" ? kept.reduce((n, k) => n + (k.s[key] ?? rest) * k.w, 0) / total : (nearest.s[key] ?? rest);
      if (Math.abs(v - this.held(target, def.id)) > (def.max - def.min) * 0.002) this.set(target, def.id, v);
    }
  }

  /** Every control back to rest on the next beat. It is recorded like any move. */
  panic(): void {
    if (this.tap?.("master", "act:panic", 1)) return;
    if (!this.engine) return;
    const board = this.board();
    const at = this.boundary("beat");
    const values = { ...this.s.values };
    const held = { ...values, ...this.s.pending };
    for (const target of targetsOf(board)) {
      for (const def of controlsOn(placeOf(target))) {
        const v = held[keyOf(target, def.id)];
        // Devices stay switched in, so their tails ring out.
        // The crossfader stays: centring it would throw the other song in on top.
        if (v === undefined || def.hidden || def.kind === "jump" || def.id === "play" || def.id === "xfade") continue;
        const rest = restOf(board, target, def);
        if (Math.abs(v - rest) < 1e-9) continue;
        values[keyOf(target, def.id)] = rest;
        this.send(target, def, rest, at);
      }
    }
    this.put({ values, pending: {} });
    this.save();
  }

  /** Reads a control's 0..1 position (for knobs). */
  setNorm(target: string, id: string, n: number): void {
    const def = control(id);
    if (def) this.set(target, id, toReal(def, n));
  }

  /** What the mixer says it did: the board follows. */
  private heard(e: LoggedEvent): void {
    if (this.s.pass && this.passTouched.has(`${e.target}\u0000${e.control}`)) this.passLines.push(JSON.stringify(e));
    if (this.replay) {
      this.clocks = follow(this.clocks, e.target, e.control, e.value, this.replay.travelled);
      this.replay.apply(e.target, e.control, e.value);
    } else this.clocks = follow(this.clocks, e.target, e.control, e.value, this.travel.apply(e.target, e.control, e.value, e.sec));
    const key = this.byEngine.get(`${e.target}\u0000${e.control}`);
    if (!key || key.endsWith("/jump") || key.endsWith("/play")) return;
    const waiting = this.unheard.get(key) ?? 0;
    if (waiting > 1) return void this.unheard.set(key, waiting - 1);
    this.unheard.delete(key);
    const pending = { ...this.s.pending };
    const had = key in pending;
    delete pending[key];
    if (had || this.s.values[key] !== e.value) this.put({ values: { ...this.s.values, [key]: e.value }, pending });
  }

  // ---------- playing over a version ----------

  /** Plays a version back and records what you add on top. */
  async startPass(session: string, version: Jam.Version): Promise<void> {
    await this.endSession();
    const engine = this.engine;
    if (!engine) return;
    const r = await JamService.VersionPlan(session, version);
    const plan = r.plan as unknown as ReturnType<typeof planOf>;
    this.passPlan = plan;
    this.passEvents = plan.events ?? [];
    this.passEnd = r.lengthMs / 1000;
    this.passLines = [];
    this.passTouched.clear();
    this.clocks = restClocks((plan.lanes ?? []).map((l) => l.side).filter(Boolean));
    this.travel = new Odometer();
    this.unheard.clear();
    await engine.load(plan, urlFor);
    this.put({ pending: {} });
    this.put({ pass: { session, version }, playing: true, values: {} });
    this.replay = new Replay(this.passEvents);
    await engine.play(0);
    this.passStart = engine.context?.currentTime ?? 0;
  }

  /** What the take being played over is doing right now, put on the board. */
  private follow(): void {
    const engine = this.engine;
    if (!this.replay || !this.s.pass || !engine?.context || !this.s.playing) return;
    const elapsed = Math.max(0, engine.context.currentTime - this.passStart - engine.state().latency);
    let values: Record<string, number> | null = null;
    this.replay.advance(
      elapsed,
      (e, master) => {
        this.clocks = follow(this.clocks, e.target, e.control, e.value, master);
        const key = this.byEngine.get(`${e.target}\u0000${e.control}`);
        if (!key || key.endsWith("/jump") || key.endsWith("/play") || (values ?? this.s.values)[key] === e.value) return;
        values ??= { ...this.s.values };
        values[key] = e.value;
      },
      (target, name) => this.passTouched.has(`${target}\u0000${name}`),
    );
    if (values) this.put({ values });
  }

  /** Punch-in: once you take a control, what was recorded on it stops playing. */
  private punch(target: string, name: string): void {
    const key = `${target}\u0000${name}`;
    if (this.passTouched.has(key) || !this.passPlan || !this.engine) return;
    this.passTouched.add(key);
    this.passEvents = this.passEvents.filter((e) => e.sec <= 0 || e.target !== target || e.control !== name);
    void this.engine.update({ ...this.passPlan, events: this.passEvents });
  }

  async stopPass(): Promise<Jam.Version | null> {
    const pass = this.s.pass;
    if (!pass) return null;
    this.engine?.stop();
    this.put({ pass: null, playing: false });
    let out: Jam.Version | null = null;
    try {
      if (this.passLines.length) {
        out = await JamService.Overdub(pass.session, pass.version, this.passLines.join("\n"), controlTable(this.board()));
        await saveVersion(pass.session, out);
      }
    } catch (e) {
      say(e, "Couldn't keep that pass");
    }
    this.passLines = [];
    this.passPlan = null;
    this.replay = null;
    this.put({ stamp: this.s.stamp + 1, values: {} });
    await this.reload();
    return out;
  }

  // ---------- the project ----------

  private save(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.saveNow(), SAVE_MS);
  }

  async saveNow(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    const s = this.s;
    if (!s.channels.length && !s.projectId) return;
    const fresh = this.doc ?? (await JamService.NewDocument());
    const doc: Jam.Document = {
      ...fresh,
      channels: s.channels.map((c) => ({
        id: c.id,
        name: c.name,
        path: c.path,
        role: c.role as never,
        side: c.side,
        group: "",
        grid: { ...(fresh.channels?.find((x) => x.id === c.id && x.path === c.path)?.grid ?? {}), bpm: c.bpm, firstMs: c.firstMs } as never,
        gainDb: c.gainDb,
        shiftSec: s.values[`${c.id}/shift`] ?? 0,
        tune: s.tunes[c.id] ?? PLAIN_TUNE,
      })),
      streams: s.streams,
      strict: s.strict,
      limits: s.limits,
      keyMatch: s.keyMatch,
      keyHost: s.keyHost,
      chains: s.chains as never,
      queue: s.queue.map((q) => ({ id: q.id, name: q.name, paths: q.paths })),
      tempoBpm: s.tempoBpm,
      snap: s.snap,
      key: s.songKey,
      chords: this.chords as never,
      bindings: s.bindings,
      deep: s.deep,
      hotCues: s.hotCues,
      scenes: s.scenes.flatMap((values, slot) => (values ? [{ slot, values }] : [])),
      sections: (s.sections.a ?? []).map((x) => ({ id: x.id, name: x.name, bar: x.bar, bars: x.bars, color: "" })),
    };
    this.doc = doc;
    try {
      if (!s.projectId) {
        const name = stageName(s.channels.map((c) => c.path));
        const info = await JamService.Create(name, doc);
        this.put({ projectId: info.id, name: info.name });
      } else await JamService.Save(s.projectId, s.name, doc);
    } catch (e) {
      say(e, "Couldn't save the stage");
    }
  }

  async dispose(): Promise<void> {
    await this.endSession();
    await this.saveNow();
    this.gone = true;
    this.offs.forEach((f) => f());
    await this.engine?.dispose();
    this.engine = null;
  }
}

interface TrackInfo {
  turns: Array<{ bar: number; amount: number }>;
  energy: number[];
  bpm: number;
  firstMs: number;
  durationMs: number;
  loudness: number;
  key: string;
  hits: number[];
  hitsAmt: number[];
  barsMs: number[];
  grid: unknown;
}

type Track = NonNullable<Awaited<ReturnType<typeof ArrangeService.Track>>>;
const trackInfo = (t: Track): TrackInfo => ({ turns: (t.turns ?? []).map((x) => ({ bar: x.bar, amount: x.amount })), energy: t.energy ?? [], bpm: t.grid.bpm, firstMs: t.grid.firstMs, durationMs: t.durationMs, loudness: t.loudness, key: t.key, hits: t.hitsMs ?? [], hitsAmt: t.hitsAmt ?? [], barsMs: t.grid.steady ? [] : (t.grid.barsMs ?? []), grid: t.grid });

/** Adds or replaces one version of a session. */
export async function saveVersion(session: string, v: Jam.Version): Promise<void> {
  const p = await JamService.Performance(session);
  const rest = (p.versions ?? []).filter((x) => x.id !== v.id);
  await JamService.SaveVersions(session, [...rest, v]);
}

const without = (values: Record<string, number>, prefix: string): Record<string, number> => Object.fromEntries(Object.entries(values).filter(([k]) => !k.startsWith(prefix)));

/** One chord a bar from the per-beat labels ("Dm", "Bb"). */
export function chordsOf(labels: string[], bpm: number): SoundChord[] {
  const roots: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const out: SoundChord[] = [];
  let last = "";
  for (let beat = 0; beat < labels.length; beat += 4) {
    const l = labels[beat] ?? "";
    const m = /^([A-G])([#b]?)(m(?!aj))?/.exec(l);
    if (!m || l === last) continue;
    last = l;
    const root = 48 + roots[m[1]!]! + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
    out.push({ sec: (beat * 60) / bpm, notes: [root, root + (m[3] ? 3 : 4), root + 7, root + 12] });
  }
  return out;
}

/** A file's length without decoding it (the mixer decodes it anyway); the whole decode only if the header won't say. */
async function decodedMs(path: string): Promise<number> {
  const url = await urlFor(path);
  const told = await new Promise<number>((done) => {
    const a = new Audio();
    const end = (sec: number) => {
      window.clearTimeout(t);
      a.onloadedmetadata = a.onerror = null;
      a.removeAttribute("src");
      done(Number.isFinite(sec) && sec > 0 ? sec : 0);
    };
    const t = window.setTimeout(() => end(0), 4000);
    a.onloadedmetadata = () => end(a.duration);
    a.onerror = () => end(0);
    a.preload = "metadata";
    a.src = url;
  });
  // An MP3's header only guesses at its length, and a loop wants it exact.
  if (told && /\.(wav|flac)$/i.test(path)) return told * 1000;
  const bytes = await fetchWhole(url);
  const ctx = new OfflineAudioContext(2, 1, SAMPLE_RATE);
  const audio = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return audio.duration * 1000;
}

export { SIDES };

let current: JamBoard | null = null;
let holders = 0;

/** The window's one board. */
export function jamBoard(): JamBoard {
  current ??= new JamBoard();
  return current;
}

/** For the view's effect: returns the matching release. StrictMode's double mount keeps one board. */
export function holdBoard(): () => void {
  holders += 1;
  const board = jamBoard();
  void board.start();
  return () => {
    holders -= 1;
    setTimeout(() => {
      if (holders > 0 || current !== board) return;
      current = null;
      void board.dispose();
    }, 0);
  };
}
