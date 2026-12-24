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
import { fetchWhole } from "@/lib/wholeFile";
import { useJobs } from "@/state/jobs";
import { channelNames, control, controlsOn, engineControl, placeOf, toReal, type ControlDef } from "./controls";
import { sectionsOf, type MapSection } from "./storeSections";
import { songName } from "@/lib/songName";
import { follow, Odometer, Replay, restClocks, sidePos, type SideClocks } from "./storeTransport";
import { controlTable, keyOf, planOf, rateOf, restOf, SAMPLE_RATE, SIDES, targetsOf, valueOf, type Board, type BoardChannel } from "./storePlan";
import { Recorder } from "./storeRecorder";

export const MAX_CHANNELS = 8;
export const AUDIO_EXTS = ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff", "wma"];
export const isAudioPath = (p: string): boolean => AUDIO_EXTS.includes(p.split(".").pop()?.toLowerCase() ?? "");
/** A session left standing this long is finished. */
const IDLE_END_MS = 120_000;
const SAVE_MS = 700;

export type Snap = "off" | "beat" | "bar";
export type Side = "a" | "b";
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

export interface JamState {
  projectId: string;
  name: string;
  channels: Channel[];
  tempoBpm: number;
  snap: Snap;
  values: Record<string, number>;
  /** Played but waiting for its beat: "<target>/<control>" → value. */
  pending: Record<string, number>;
  hotCues: Record<Side, HotCue[]>;
  scenes: Scenes;
  /** Instruments and effects standing on the stage (the document's `deep`). */
  deep: Jam.Placed[];
  /** Hardware controls (this stage's copy; the person's own are the default). */
  bindings: Jam.Binding[];
  /** The section map of each side's song. */
  sections: Record<Side, MapSection[]>;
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

export class JamBoard {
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
  private clocks: SideClocks = restClocks();
  private travel = new Odometer();
  /** Changes sent and not yet heard back, by key: older echoes don't move a knob back. */
  private unheard = new Map<string, number>();
  private tracks = new Map<string, TrackInfo>();
  /** Learn: takes a touch on screen instead of acting on it. */
  tap: ((target: string, id: string, value: number) => boolean) | null = null;

  private get s(): JamState {
    return useJam.getState();
  }
  private put(p: Partial<JamState>): void {
    useJam.setState(p);
  }

  board(): Board {
    const s = this.s;
    return { channels: s.channels, tempoBpm: s.tempoBpm, values: s.values, chords: this.chords, seed: this.seed };
  }

  /** Makes the engine and opens the last project. Safe to call twice. */
  start(): Promise<void> {
    this.starting ??= this.boot().catch((e: unknown) => this.put({ busy: "", problem: toAppError(e).message, ready: true }));
    return this.starting;
  }

  private async boot(): Promise<void> {
    this.put({ ...initial, stamp: this.s.stamp });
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
    if (latest) await this.openProject(latest.id);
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
    const hotCues: Record<Side, HotCue[]> = { a: doc.hotCues?.a ?? [], b: doc.hotCues?.b ?? [] };
    const scenes: Scenes = [0, 1, 2, 3].map((slot) => {
      const found = (doc.scenes ?? []).find((x) => x.slot === slot);
      return found ? (Object.fromEntries(Object.entries(found.values ?? {}).filter((e): e is [string, number] => typeof e[1] === "number")) as Record<string, number>) : null;
    });
    const bindings = doc.bindings?.length ? doc.bindings : await defaultBindings();
    const deep = doc.deep?.length ? doc.deep : oldPlaced(id);
    this.put({ deep, bindings, projectId: id, name: info ? info.name : "Jam", channels, tempoBpm: doc.tempoBpm || 120, snap: (doc.snap || "beat") as Snap, values: { ...standing(deep), ...(SIDES.every((x) => channels.some((c) => c.side === x)) ? { "master/xfade": -1 } : {}) }, pending: {}, hotCues, scenes, sections: { a: [], b: [] }, songKey: doc.key ?? "" });
    await this.measure(channels.map((c) => c.path));
    await this.reload();
  }

  async newProject(): Promise<void> {
    await this.endSession();
    this.listenGen++;
    this.regrid = null;
    this.put({ listening: false });
    this.doc = null;
    this.chords = [];
    this.put({ projectId: "", name: "Jam", channels: [], values: {}, pending: {}, hotCues: { a: [], b: [] }, scenes: [null, null, null, null], sections: { a: [], b: [] }, songKey: "", tempoBpm: 120, problem: "", bindings: await defaultBindings(), deep: [] });
    await this.reload();
  }

  /**
   * Puts files on the stage and starts them in time. Stems of one song stand
   * together on one side: the first song on A, the next on B, the crossfader
   * left on the one already playing.
   */
  async addFiles(paths: string[]): Promise<void> {
    const audio = paths.filter(isAudioPath);
    if (!audio.length) {
      if (paths.length) toast({ title: "Jam takes sound files", tone: "warn" });
      return;
    }
    await this.start();
    const was = this.s.channels;
    const songs = new Map<string, string[]>();
    for (const p of audio) if (!was.some((c) => c.path === p)) songs.set(songOf(p), [...(songs.get(songOf(p)) ?? []), p]);
    if (!songs.size) return;
    // Nowhere to put any of them: ask first, and let the music carry on.
    const homed = (song: string) => SIDES.some((x) => songOfSide(was, x) === song || !was.some((c) => c.side === x));
    if (![...songs.keys()].some(homed)) {
      const [title, files] = [...songs][0]!;
      return this.put({ ask: { paths: files, title, side: "b", old: songOfSide(was, "b") } });
    }
    // Read them while what's playing plays on: the stage only stops for the swap.
    if (this.s.playing) {
      this.put({ busy: "Opening them" });
      await this.engine?.preload([...songs.values()].flat().slice(0, Math.max(0, MAX_CHANNELS - was.length)), urlFor).catch(() => {});
      this.put({ busy: "" });
    }
    const from = this.s.playing ? this.corePos() : null;
    await this.endSession();
    let channels = this.s.channels;
    let n = channels.reduce((m, c) => Math.max(m, Number(c.id.slice(1)) || 0), 0);
    const fresh: string[] = [];
    let ask: Asking | null = null;
    let left = 0;
    for (const [song, files] of songs) {
      const side: Side | null = SIDES.find((x) => songOfSide(channels, x) === song) ?? SIDES.find((x) => !channels.some((c) => c.side === x)) ?? null;
      if (!side) {
        ask ??= { paths: files, title: song, side: "b", old: songOfSide(channels, "b") };
        continue;
      }
      const room = MAX_CHANNELS - channels.length;
      left += Math.max(0, files.length - room);
      channels = [
        ...channels,
        ...files.slice(0, Math.max(0, room)).map((path): Channel => ({ id: `c${++n}`, name: channelName(path), path, role: roleFromName(channelName(path)), side, gainDb: 0, bpm: 0, firstMs: 0, durationMs: 0 })),
      ];
      fresh.push(...files.slice(0, Math.max(0, room)));
    }
    if (left) toast({ title: "Eight is all the stage holds", tone: "warn" });
    this.put({ ask });
    if (!fresh.length) return;
    const takeTempo = !was.length;
    const values = { ...this.s.values };
    // A second song arrives ready to be brought in, not on top of the first.
    const joining = was.length > 0 && !was.some((c) => c.side === "b") && channels.some((c) => c.side === "b");
    if (joining) values["master/xfade"] = -1;
    this.put({ channels, values, busy: "Opening them" });
    // What is already known applies at once; the rest plays as it is, now.
    await this.measure(fresh, takeTempo);
    this.put({ busy: "" });
    await this.reload();
    this.save();
    void this.listen(channels.filter((c) => fresh.includes(c.path)).map((c) => c.path), takeTempo);
    void grabLoose(fresh.map((path) => ({ path })));
    // Playing at once; a song that was already going carries on where it was.
    await this.play({ auto: true, from: from ?? undefined });
  }

  /** The answer to `ask`: take the old side's song off and put the new one there. */
  async replaceSide(yes: boolean): Promise<void> {
    const ask = this.s.ask;
    this.put({ ask: null });
    if (!ask || !yes) return;
    await this.endSession();
    const gone = this.s.channels.filter((c) => c.side === ask.side);
    let values = this.s.values;
    for (const c of gone) values = without(values, `${c.id}/`);
    this.put({ channels: this.s.channels.filter((c) => c.side !== ask.side), values, pending: {} });
    await this.addFiles(ask.paths);
  }

  /** Listens for beats, keys and chords while the sound already plays, then lines it up. */
  private async listen(paths: string[], takeTempo: boolean): Promise<void> {
    const unknown = paths.filter((p) => !this.tracks.has(p));
    if (!unknown.length) return;
    const gen = ++this.listenGen;
    this.put({ listening: true });
    try {
      const songs = new Map<string, string[]>();
      for (const p of unknown) songs.set(songOf(p), [...(songs.get(songOf(p)) ?? []), p]);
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
    } catch (e) {
      say(e, "Couldn't listen to them, so they play as they are");
    }
    if (gen === this.listenGen) this.put({ listening: false });
    await this.align(paths, takeTempo);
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
    const found = this.chords;
    const apply = async () => {
      this.regrid = null;
      this.chords = found;
      this.put(next);
      await this.reload();
      this.save();
    };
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
          this.tracks.set(path, { turns: (t.turns ?? []).map((x) => ({ bar: x.bar, amount: x.amount })), energy: t.energy ?? [], bpm: t.grid.bpm, firstMs: t.grid.firstMs, durationMs: t.durationMs });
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
  }

  /** Each side's sections, from the first of its sounds that was listened to. */
  private map(): void {
    const sections = { a: [] as MapSection[], b: [] as MapSection[] };
    for (const side of SIDES) {
      const c = this.s.channels.find((x) => x.side === side && (this.tracks.get(x.path)?.bpm ?? 0) > 0);
      const t = c && this.tracks.get(c.path);
      if (t) sections[side] = sectionsOf(t, Math.floor((t.durationMs - t.firstMs) / (240_000 / t.bpm) + 0.03));
    }
    this.put({ sections });
  }

  async removeChannel(id: string): Promise<void> {
    await this.endSession();
    this.put({ channels: this.s.channels.filter((c) => c.id !== id), values: without(this.s.values, `${id}/`), pending: {} });
    this.map();
    await this.reload();
    this.save();
  }

  async setSide(id: string, side: "a" | "b"): Promise<void> {
    await this.endSession();
    this.put({ channels: this.s.channels.map((c) => (c.id === id ? { ...c, side } : c)) });
    this.map();
    await this.reload();
    this.save();
  }

  async setTempo(bpm: number): Promise<void> {
    if (!(bpm >= 40 && bpm <= 220)) return;
    await this.endSession();
    this.put({ tempoBpm: bpm });
    await this.reload();
    this.save();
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
      this.byEngine = new Map(controlTable(board).map((c) => [`${c.engineTarget}\u0000${c.engine}`, keyOf(c.target, c.id)]));
      this.clocks = restClocks();
      this.travel = new Odometer();
      this.unheard.clear();
      this.put({ pending: {} });
      try {
        if (board.channels.length) await engine.load(planOf(board), urlFor);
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
    const board = this.board();
    const name = `Take ${new Date().toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
    const spec: Jam.BeginSpec = {
      project: this.s.projectId,
      name,
      sampleRate: engine.context?.sampleRate ?? SAMPLE_RATE,
      tempoBpm: board.tempoBpm,
      plan: planOf(board) as never,
      controls: controlTable(board),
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
  async endSession(): Promise<void> {
    if (this.s.pass) await this.stopPass();
    const recorder = this.recorder;
    window.clearTimeout(this.idle);
    if (!recorder) return;
    this.engine?.stop();
    // The fade-out belongs to the recording.
    await new Promise((r) => setTimeout(r, 60));
    this.recorder = null;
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
    this.save();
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
  loop(target: "a" | "b" | "master", bars: number): void {
    if (this.tap?.(target, `act:loop:${bars}`, 1)) return;
    const sec = (bars * 240) / this.s.tempoBpm;
    this.set(target, "loop", Math.abs(this.held(target, "loop") - sec) < 1e-6 ? 0 : sec);
  }

  /** A side's playhead when the master is at `master` (default: now). */
  sideSec(side: Side, master = this.corePos()): number {
    return sidePos(this.clocks[side], this.replay ? this.replay.travelled : this.travel.at(master));
  }

  /** Sends a playhead somewhere, at a time worked out from where it will be then. */
  private go(target: "a" | "b" | "master", at: number | null, where: (pos: number) => number): void {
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
  jump(target: "a" | "b" | "master", beats: number): void {
    if (this.tap?.(target, `act:jump:${beats}`, 1)) return;
    this.go(target, this.boundary(this.s.snap), (pos) => pos + (beats * 60) / this.s.tempoBpm);
  }

  /** Jumps to a bar of the song. */
  cue(target: "a" | "b" | "master", bar: number): void {
    this.go(target, this.boundary(this.s.snap), () => (bar * 240) / this.s.tempoBpm);
  }

  /** A hot cue pad: empty, it keeps this spot; kept, it goes there. */
  hotCue(side: Side, slot: number): void {
    if (this.tap?.(side, `act:hot:${slot}`, 1)) return;
    const cue = this.s.hotCues[side].find((c) => c.slot === slot);
    if (cue) return this.cue(side, cue.bar);
    const bars = (this.sideSec(side, this.s.playing ? this.corePos() : (this.engine?.state().sec ?? 0)) * this.s.tempoBpm) / 240;
    const q = this.s.snap === "bar" ? 1 : this.s.snap === "beat" ? 4 : 1000;
    const bar = Math.max(0, Math.round(bars * q) / q);
    this.put({ hotCues: { ...this.s.hotCues, [side]: [...this.s.hotCues[side], { slot, bar, name: "" }] } });
    this.save();
  }

  clearCue(side: Side, slot: number): void {
    this.put({ hotCues: { ...this.s.hotCues, [side]: this.s.hotCues[side].filter((c) => c.slot !== slot) } });
    this.save();
  }

  /** Puts a side's place in the bar back in step with the master's. */
  sync(side: Side): void {
    if (this.tap?.(side, "act:sync", 1)) return;
    const bar = 240 / this.s.tempoBpm;
    const at = this.boundary("beat");
    const master = at ?? this.corePos();
    const d = (((master - this.sideSec(side, master)) % bar) + bar * 1.5) % bar - bar / 2;
    if (Math.abs(d) > 0.002) this.go(side, at, (pos) => pos + d);
  }

  /** Where a section starts, in the side's own loop. */
  private sectionSec(side: Side, bar: number, pos: number): number {
    const map = this.s.sections[side];
    const last = map[map.length - 1];
    const loop = ((last ? last.bar + last.bars : 0) * 240) / this.s.tempoBpm;
    return (loop > 0 ? Math.floor(pos / loop + 1e-6) * loop : 0) + (bar * 240) / this.s.tempoBpm;
  }

  /** Moves a side to a section, landing on a bar line (a phrase line when Snap is Bar). */
  sectionJump(side: Side, bar: number): void {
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
    this.clocks = restClocks();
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
      })),
      tempoBpm: s.tempoBpm,
      snap: s.snap,
      key: s.songKey,
      chords: this.chords as never,
      bindings: s.bindings,
      deep: s.deep,
      hotCues: s.hotCues,
      scenes: s.scenes.flatMap((values, slot) => (values ? [{ slot, values }] : [])),
      sections: s.sections.a.map((x) => ({ id: x.id, name: x.name, bar: x.bar, bars: x.bars, color: "" })),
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
}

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
