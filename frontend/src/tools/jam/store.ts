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
import { toast } from "@/components";
import { ArrangeService, JamService, JobStatus, MediaService } from "@/lib/api";
import type { Jam } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { fetchWhole } from "@/lib/wholeFile";
import { useJobs } from "@/state/jobs";
import { control, controlsOn, engineControl, placeOf, toReal, type ControlDef } from "./controls";
import { controlTable, keyOf, planOf, restOf, SAMPLE_RATE, SIDES, targetsOf, valueOf, type Board, type BoardChannel } from "./storePlan";
import { Recorder } from "./storeRecorder";

export const MAX_CHANNELS = 8;
export const AUDIO_EXTS = ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff", "wma"];
export const isAudioPath = (p: string): boolean => AUDIO_EXTS.includes(p.split(".").pop()?.toLowerCase() ?? "");
/** A session left standing this long is finished. */
const IDLE_END_MS = 120_000;
const SAVE_MS = 700;

export type Snap = "off" | "beat" | "bar";

export interface Channel extends BoardChannel {
  role: string;
  missing?: boolean;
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
  playing: boolean;
  /** What is being done, shown while it takes a moment. */
  busy: string;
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
  playing: false,
  busy: "",
  problem: "",
  ready: false,
  session: null,
  pass: null,
  last: null,
  stamp: 0,
};

export const useJam = create<JamState>(() => initial);

export const baseName = (p: string): string => (p.split(/[\\/]+/).filter(Boolean).pop() ?? p).replace(/\.[^.]+$/, "");

export const urlFor = (path: string): Promise<string> => MediaService.URLFor(path);

const say = (e: unknown, what: string) => toast({ title: `${what}: ${toAppError(e).message}`, tone: "danger" });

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
  private gone = false;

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
    this.put({ ready: true, stamp: this.s.stamp + 1 });
  }

  async openProject(id: string): Promise<void> {
    await this.endSession();
    const doc = await JamService.Get(id);
    const info = ((await JamService.List()) ?? []).find((p) => p.id === id);
    this.doc = doc;
    this.seed = doc.seed || 1;
    this.chords = (doc.chords ?? []).map((c) => ({ sec: c.sec, notes: c.notes ?? [] }));
    const channels: Channel[] = (doc.channels ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      path: c.path,
      role: c.role,
      side: c.side || "a",
      gainDb: c.gainDb,
      bpm: c.grid?.bpm ?? 0,
      firstMs: c.grid?.firstMs ?? 0,
      durationMs: 0,
    }));
    this.put({ projectId: id, name: info?.name ?? "Jam", channels, tempoBpm: doc.tempoBpm || 120, snap: (doc.snap || "beat") as Snap, values: {} });
    await this.measure(channels.map((c) => c.path));
    await this.reload();
  }

  async newProject(): Promise<void> {
    await this.endSession();
    this.doc = null;
    this.chords = [];
    this.put({ projectId: "", name: "Jam", channels: [], values: {}, tempoBpm: 120, problem: "" });
    await this.reload();
  }

  /** Puts files on the stage, listens to them and starts them looping in time. */
  async addFiles(paths: string[]): Promise<void> {
    const audio = paths.filter(isAudioPath);
    if (!audio.length) {
      if (paths.length) toast({ title: "Jam takes sound files", tone: "warn" });
      return;
    }
    await this.start();
    await this.endSession();
    const have = this.s.channels;
    const room = MAX_CHANNELS - have.length;
    if (room <= 0) return void toast({ title: "Eight is all the stage holds", tone: "warn" });
    let n = have.reduce((m, c) => Math.max(m, Number(c.id.slice(1)) || 0), 0);
    const added: Channel[] = audio.slice(0, room).map((path) => ({
      id: `c${++n}`,
      name: baseName(path),
      path,
      role: roleFromName(baseName(path)),
      side: "a",
      gainDb: 0,
      bpm: 0,
      firstMs: 0,
      durationMs: 0,
    }));
    this.put({ channels: [...have, ...added], busy: "Listening to them" });
    try {
      const jobs = (await ArrangeService.Prepare(
        added.map((c) => ({ path: c.path, role: "" as never, words: [] })),
        { bpm: 0, group: added.length > 1, force: false },
      )) ?? [];
      await waitForJobs(jobs.map((j) => j.id));
    } catch (e) {
      say(e, "Couldn't listen to them, so they play as they are");
    }
    await this.measure(added.map((c) => c.path), have.length === 0);
    this.put({ busy: "" });
    await this.reload();
    this.save();
  }

  /** Lengths, grids and chords for the channels on these paths. */
  private async measure(paths: string[], takeTempo = false): Promise<void> {
    for (const path of paths) {
      let patch: Partial<Channel> = {};
      try {
        const t = await ArrangeService.Track(path);
        if (t) {
          patch = { bpm: t.grid.bpm, firstMs: t.grid.firstMs, durationMs: t.durationMs };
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
  }

  async removeChannel(id: string): Promise<void> {
    await this.endSession();
    this.put({ channels: this.s.channels.filter((c) => c.id !== id), values: without(this.s.values, `${id}/`) });
    await this.reload();
    this.save();
  }

  async setSide(id: string, side: "a" | "b"): Promise<void> {
    await this.endSession();
    this.put({ channels: this.s.channels.map((c) => (c.id === id ? { ...c, side } : c)) });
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
  private ensureSession(): void {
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
      const info = await recorder.stop();
      this.put({ session: null, playing: false, last: info, stamp: this.s.stamp + 1 });
    } catch (e) {
      this.put({ session: null, playing: false, stamp: this.s.stamp + 1 });
      say(e, "Couldn't finish the session");
    }
    await this.reload();
  }

  private armIdle(): void {
    window.clearTimeout(this.idle);
    if (this.recorder && !this.s.playing) this.idle = window.setTimeout(() => void this.endSession(), IDLE_END_MS);
  }

  private tick(playing: boolean, sec: number): void {
    if (playing !== this.s.playing) {
      this.put({ playing });
      this.armIdle();
    }
    if (this.s.pass && playing && sec >= this.passEnd) void this.stopPass();
  }

  // ---------- playing ----------

  async play(): Promise<void> {
    await this.loading;
    if (!this.engine || !this.s.channels.length) return;
    this.ensureSession();
    this.put({ playing: true });
    window.clearTimeout(this.idle);
    await this.engine.play();
  }

  stop(): void {
    if (this.s.pass) return void this.stopPass();
    this.engine?.stop();
    this.put({ playing: false });
    this.armIdle();
  }

  toggleTransport(): void {
    if (this.s.playing) this.stop();
    else void this.play();
  }

  /** The next beat or bar of the song, or now when Snap is off. */
  private boundary(snap: Snap): number | null {
    if (!this.engine || !this.s.playing || snap === "off") return null;
    const q = snap === "bar" ? 4 : 1;
    const beat = (this.engine.state().sec * this.s.tempoBpm) / 60;
    return (Math.ceil(beat / q + 0.02) * q * 60) / this.s.tempoBpm;
  }

  private send(target: string, def: ControlDef, value: number, at: number | null): void {
    const engine = this.engine;
    if (!engine) return;
    const e = engineControl(def, target);
    if (this.s.pass) this.punch(e.target, e.control);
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
    this.ensureSession();
    const v = Math.max(def.min, Math.min(def.max, value));
    const at = opts.at !== undefined ? opts.at : def.snaps ? this.boundary(this.s.snap) : null;
    const values = { ...this.s.values, [keyOf(target, id)]: v };
    // A device waiting switched off comes in the first time it is wanted.
    if (def.insert?.off && def.insert.param && Math.abs(v - def.neutral) > 1e-9) {
      const sw = control(`${def.insert.id}.off`);
      if (sw && (values[keyOf(target, sw.id)] ?? 1) !== 0) {
        values[keyOf(target, sw.id)] = 0;
        this.send(target, sw, 0, at);
      }
    }
    this.put({ values });
    this.send(target, def, v, at);
    this.save();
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
    this.set(target, id, this.value(target, id) >= 0.5 ? 0 : 1);
  }

  /** Loops a side (or everything) for so many bars; the same again lets go. */
  loop(target: "a" | "b" | "master", bars: number): void {
    const sec = (bars * 240) / this.s.tempoBpm;
    this.set(target, "loop", Math.abs(this.value(target, "loop") - sec) < 1e-6 ? 0 : sec);
  }

  /** Jumps by beats from where the playhead will be. */
  jump(target: "a" | "b" | "master", beats: number): void {
    const def = control("jump");
    if (!def || !this.engine) return;
    this.ensureSession();
    const at = this.boundary(this.s.snap);
    const from = at ?? this.engine.state().sec;
    this.send(target, def, Math.max(0, from + (beats * 60) / this.s.tempoBpm), at);
  }

  /** Jumps to a bar of the song (hot cues). */
  cue(target: "a" | "b" | "master", bar: number): void {
    const def = control("jump");
    if (!def) return;
    this.ensureSession();
    this.send(target, def, (bar * 240) / this.s.tempoBpm, this.boundary(this.s.snap));
  }

  /** Every control back to rest on the next beat. It is recorded like any move. */
  panic(): void {
    if (!this.engine) return;
    const board = this.board();
    const at = this.boundary("beat");
    const values = { ...this.s.values };
    for (const target of targetsOf(board)) {
      for (const def of controlsOn(placeOf(target))) {
        const v = values[keyOf(target, def.id)];
        // Devices stay switched in, so their tails ring out.
        if (v === undefined || def.hidden || def.kind === "jump" || def.id === "play") continue;
        const rest = restOf(board, target, def);
        if (Math.abs(v - rest) < 1e-9) continue;
        values[keyOf(target, def.id)] = rest;
        this.send(target, def, rest, at);
      }
    }
    this.put({ values });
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
    const key = this.byEngine.get(`${e.target}\u0000${e.control}`);
    if (!key || key.endsWith("/jump") || key.endsWith("/play")) return;
    if (this.s.values[key] !== e.value) this.put({ values: { ...this.s.values, [key]: e.value } });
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
    await engine.load(plan, urlFor);
    this.put({ pass: { session, version }, playing: true, values: {} });
    await engine.play(0);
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
      chords: this.chords as never,
    };
    this.doc = doc;
    try {
      if (!s.projectId) {
        const name = s.channels[0]?.name ?? "Jam";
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

async function decodedMs(path: string): Promise<number> {
  const bytes = await fetchWhole(await urlFor(path));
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
