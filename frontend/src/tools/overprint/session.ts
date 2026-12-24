/**
 * The running Overprint: the sheet and its history, saving, listening to songs,
 * planning the open print for the live engine, warps, the click track and
 * export. The window reads the store; everything that does something is here.
 */
import type { Break } from "@bindings/core/arrange/models";
import type { State as TasteState } from "@bindings/core/arrange/taste/models";
import type { Document, Drumming, Idea, Like, Matches, Menu, Sung, TrackStudy } from "@bindings/modules/overprint/models";
import { create } from "zustand";
import { createLiveEngine, type Engine } from "@/blocks/live-audio";
import { SOUND_PLAN_VERSION, type SoundClip, type SoundPlan as LivePlan } from "@/blocks/live-audio/types";
import { toast } from "@/components";
import { JobsService, JobStatus, MediaService, OverprintService, StemsService, type ProjectInfo } from "@/lib/api";
import * as TasteService from "@bindings/core/arrange/taste/service";
import { clockOf, type Clock } from "./time";
import type { NextSongAsk } from "@bindings/modules/overprint/models";
import type { Word } from "./words";
import { loadSongFolders } from "@/lib/gather";
import { toAppError } from "@/lib/errors";
import { newHistory, pushHistory, redo, undo, type History } from "@/lib/history";
import { muteWhenDone, useJobs, type JobView } from "@/state/jobs";
import { CLICK, CLICK_DOWN, clickUrl } from "./click";
import { Feed } from "./feed";
import { hush, onHear } from "./hear";
import { diffPlans, isRough, type Span } from "./known";
import { nudgeVoice, swapSeat, toggleSeat, type Seat } from "./sections";
import { Previews, type Take } from "./wall/preview";
import { pickArt, songArt } from "@/lib/songArt";
import { clever, oldAuto, stamp } from "./sheetName";
import { withTune } from "./tunes";
import { patternOf, SHAPES, travel, type Row } from "./journeys";
import { heardIn } from "./songs";
import { barMs, baseName, beatsBetween, inkHex, lay, moveBlock, normalize, PLAIN_MIX, removeBlock, resizeBlock, setMuted, toggleKeepsake, trackIndex, type Doc, type Fragment, type Grid, type Print, type PrintSong, type Brilliance, type Sauce, type Sound, type Study, type Tune } from "./model";

const WORDS_KEY = "overprint.words";

export type Room = "songs" | "register" | "press" | "wall" | "match";

export interface PressInfo {
  notes: string[];
  breaks: Break[];
  missing: string[];
  waiting: number;
  seconds: number;
  /** lane id -> source (track) id */
  lanes: { id: string; source: string }[];
  /** Where twists and swing are heard. */
  marks: { source: string; bar: number; bars: number; twist: string }[];
  /** Where every dial of every twist stands, by twist and dial. */
  twistAt: Record<string, Record<string, number>>;
  /** Where blocks are drawn but nothing plays, and the twist that does it ("" = something else). */
  quiet: { source: string; bar: number; bars: number; twist: string }[];
  /** How loud each track comes out along the print (null until the engine says). */
  loud?: { source: string; step: number; v: number[] }[] | null;
}

export interface ExportWants {
  mix: string[];
  stems: boolean;
  sourceStems: boolean;
  dryStems: boolean;
  midi: boolean;
  ableton: boolean;
}

export interface Exported {
  path: string;
  outputId: string;
  label: string;
}

export interface Selection {
  trackId: string;
  /** The song's own bars. */
  from: number;
  bars: number;
}

export interface OverprintState {
  history: History<Doc>;
  projectId: string;
  name: string;
  projects: ProjectInfo[];
  room: Room;
  studies: Map<string, Study>;
  unheard: string[];
  missing: string[];
  /** Files that listening gave up on. */
  unreadable: string[];
  listening: string[];
  warping: string[];
  splitting: { job: string; group: string }[];
  exporting: string[];
  press: PressInfo | null;
  playing: boolean;
  /** Play was pressed and the songs are still being read. */
  cueing: boolean;
  /** The sheet has changed and the engine hasn't been given it yet. */
  feeding: boolean;
  /** Where her last change sounds different, and whether she has been there since. */
  change: { spans: Span[]; heard: boolean };
  /** Copies her last change needs: "old" plays until they're made, "rough" is heard bent meanwhile. */
  making: "" | "old" | "rough";
  /** This print has been played since it went on the bed. */
  played: boolean;
  needsTouch: boolean;
  solo: string[];
  selection: Selection | null;
  group: string;
  blueprint: boolean;
  click: boolean;
  result: Exported | null;
  problem: string;
  ready: boolean;
  /** The angles and drum styles on offer. */
  menu: Menu | null;
  /** What threads could still be found by listening for words. */
  words: { sung: Sung[]; cost: string };
  wordJobs: string[];
  /** What each voice sings, by file; a file that isn't here hasn't been read yet. */
  sungWords: Record<string, readonly Word[]>;
  /** Words on the clips, and reading them by itself. */
  wordsOn: boolean;
  /** The thread whose moment is playing. */
  auditioning: string;
  /** Prints being printed on the wall right now, in the order they go up. */
  inking: string[];
  /** The wall or a litter is being made. */
  wallBusy: "" | "wall" | "breed" | "reprint";
  /** The litter on the breeding table. */
  brood: { a: string; b: string; ids: string[] } | null;
  taste: TasteState | null;
  matches: Matches | null;
  matching: boolean;
  /** Library songs being listened to. */
  hearing: string[];
  /** What the engine is being asked for right now ("lane:<id>", "song:<id>", "mess"). */
  thinking: string;
  /** The last thing it changed, for pointing at. */
  idea: { said: string; touched: string[]; from: number; bars: number; at: number } | null;
  /** The stretch being previewed, seconds: it plays from a print that isn't on the sheet. */
  previewing: { from: number; to: number } | null;
}

const first = (): OverprintState => ({
  history: newHistory(emptyDoc()),
  projectId: "",
  name: "",
  projects: [],
  room: "songs",
  studies: new Map(),
  unheard: [],
  missing: [],
  unreadable: [],
  listening: [],
  warping: [],
  splitting: [],
  exporting: [],
  press: null,
  playing: false,
  cueing: false,
  feeding: false,
  change: { spans: [], heard: false },
  making: "",
  played: false,
  needsTouch: false,
  solo: [],
  selection: null,
  group: "",
  blueprint: false,
  click: true,
  result: null,
  problem: "",
  ready: false,
  menu: null,
  words: { sung: [], cost: "" },
  wordJobs: [],
  sungWords: {},
  wordsOn: window.localStorage.getItem(WORDS_KEY) !== "off",
  auditioning: "",
  inking: [],
  wallBusy: "",
  brood: null,
  taste: null,
  matches: null,
  matching: false,
  hearing: [],
  thinking: "",
  idea: null,
  previewing: null,
});

export function emptyDoc(): Doc {
  return { version: 1, groups: [], sounds: [], keepsakes: [], keep: 0.15, angle: "", finish: "clean", mutation: 35, hostId: "", prints: [], openId: "", handshakes: [], onPurpose: [], askUsed: false, seed: 1, recipe: null, keyMatch: "" };
}

export const useOverprint = create<OverprintState>(() => first());

export const openPrint = (doc: Doc): Print | null => doc.prints.find((p) => p.id === doc.openId) ?? null;

const SAVE_MS = 700;
const PLAN_MS = 90;

const say = (e: unknown, what: string) => toast({ title: `${what}: ${toAppError(e).message}`, description: toAppError(e).hint, tone: "danger" });
const toStudy = (t: TrackStudy): Study => ({ ...t, energy: t.energy ?? [], sung: (t.sung ?? []).map((x) => [...x]) });
const wire = (d: Doc): Document => d as unknown as Document;
const roll = () => 1 + Math.floor(Math.random() * 1e9);
const usable = (d: Doc) => d.groups.some((g) => !g.hitsOnly && g.grid.bpm > 0);

export async function urlFor(path: string): Promise<string> {
  return clickUrl(path) ?? (await MediaService.URLFor(path));
}

/** This many heard songs are enough for a first wall. */
const ENOUGH = 6;

export class Session {
  private engine: Engine | null = null;
  private feed = new Feed(urlFor);
  /** The sheet has changed since the engine was last fed. */
  private stale = true;
  /** The print, tempo and keys the running stretch is for. */
  private warpingFor = "";
  /** Where playing starts next, seconds: the sounds near it are read first. */
  private from = 0;
  /** Counts plays and stops, so a stop while the songs load is obeyed. */
  private playSeq = 0;
  private gone = false;
  private saveTimer = 0;
  private planTimer = 0;
  private planSeq = 0;
  private offs: Array<() => void> = [];
  private starting: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private dirty = false;
  /** The plan the engine holds, and of which print. */
  private fed: LivePlan | null = null;
  private fedPrint = "";
  /** The plan from before a change that is still being made. */
  private base: LivePlan | null = null;
  /** The sheet was edited since the last plan went in. */
  private edited = false;
  /** Set while the register room owns the engine. */
  private clicking = "";
  /** The grid as it was when the register room opened a song. */
  private gridWas: Grid | null = null;
  private audit = "";
  private auditTimer = 0;
  private threadSeq = 0;
  private previews: Previews | null = null;
  private warpQueue: string[] = [];
  private warpingWall: string[] = [];
  /** A print should be pulled as soon as the songs are heard. */
  private painted = "";
  private pullWhenHeard = false;

  private get s(): OverprintState {
    return useOverprint.getState();
  }
  private put(p: Partial<OverprintState>): void {
    useOverprint.setState(p);
    // A job can finish (a bad file fails at once) before we have its ID; nothing
    // in the job store would change again, so look now.
    if (p.listening?.length || p.warping?.length || p.splitting?.length || p.exporting?.length || p.wordJobs?.length || p.hearing?.length)
      queueMicrotask(() => {
        if (!this.gone) this.follow();
      });
  }
  get doc(): Doc {
    return this.s.history.present;
  }

  start(): Promise<void> {
    this.starting ??= this.boot().catch((e: unknown) => this.put({ problem: toAppError(e).message, ready: true }));
    return this.starting;
  }

  private async boot(): Promise<void> {
    useOverprint.setState(first());
    await loadSongFolders();
    this.offs.push(useJobs.subscribe(() => this.follow()));
    // an audition and the press never sound together
    this.offs.push(
      onHear(() => {
        this.stop();
        this.previews?.stop();
      }),
    );
    const projects = (await OverprintService.List()) ?? [];
    this.put({ projects, menu: await OverprintService.Menu() });
    if (projects[0]) await this.open(projects[0].id);
    this.put({ ready: true });
    void this.pullWords();
  }

  // ---------- the document ----------

  /** An edit you can undo. Edits with the same key in quick succession are one step. */
  commit(next: Doc, key = ""): void {
    if (next === this.doc) return;
    this.put({ history: pushHistory(this.s.history, next, key), idea: null });
    this.changed();
  }

  /** A change that isn't yours to undo (what listening found). */
  private settle(next: Doc): void {
    this.put({ history: { ...this.s.history, present: next } });
    this.changed();
  }

  private replace(doc: Document, key = ""): void {
    this.commit(normalize(doc), key);
  }

  private changed(): void {
    this.endPreview();
    this.dirty = true;
    this.edited = true;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), SAVE_MS);
    this.replan();
  }

  undo(back = true): void {
    const h = back ? undo(this.s.history) : redo(this.s.history);
    if (h === this.s.history) return;
    this.put({ history: h, idea: null });
    this.changed();
    void this.refresh();
  }

  /** The name it goes by when she hasn't given it one. */
  private auto = "";

  save(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    if (!this.dirty) return this.saving;
    this.dirty = false;
    this.saving = this.saving.then(async () => {
      const doc = this.doc;
      let { projectId, name } = this.s;
      const before = name;
      if (!projectId && !doc.groups.length && !doc.sounds.length) return;
      const songs = doc.groups.map((g) => g.name);
      // a sheet she never named goes by what is on it, and keeps up with it
      if (!name || name === this.auto || name === "New sheet" || (songs.length > 0 && name === oldAuto(songs))) {
        const when = this.auto.split(" · ")[1] ?? stamp(new Date());
        const taken = this.s.projects.filter((x) => x.id !== projectId).map((x) => x.name);
        name = this.auto = `${clever(songs, taken) || "Loose sounds"} · ${when}`;
      }
      const sent = wire({ ...doc, autoName: name === this.auto ? this.auto : "" });
      try {
        if (!projectId) {
          const info = await OverprintService.Create(name, sent);
          projectId = info.id;
        } else await OverprintService.Save(projectId, name, sent);
        // unless she named it meanwhile
        this.put({ projectId, name: this.s.name === before ? name : this.s.name });
        this.put({ projects: (await OverprintService.List()) ?? [] });
      } catch (e) {
        this.dirty = true;
        say(e, "Couldn't save the sheet");
      }
    });
    return this.saving;
  }

  /** Her own name for it stays; none at all gives it back its own. */
  rename(name: string): void {
    this.put({ name: name.trim() });
    this.dirty = true;
    void this.save();
  }

  async open(id: string): Promise<void> {
    await this.save();
    this.stop();
    this.previews?.release();
    try {
      const doc = normalize(await OverprintService.Get(id));
      const info = this.s.projects.find((p) => p.id === id);
      this.auto = doc.autoName ?? "";
      this.put({ brood: null, matches: null, inking: [], history: newHistory(doc), projectId: id, name: info?.name ?? "", studies: new Map(), press: null, solo: [], selection: null, group: doc.groups[0]?.id ?? "", result: null, room: doc.openId ? "press" : doc.prints.length ? "wall" : "songs" });
      await this.refresh();
      this.replan();
      // closed while it was still listening: carry on
      if (this.s.unheard.length) {
        this.pullWhenHeard = !doc.prints.length;
        await this.listen(this.s.unheard);
      }
    } catch (e) {
      say(e, "Couldn't open the sheet");
    }
  }

  async fresh(): Promise<void> {
    await this.save();
    this.stop();
    this.previews?.release();
    this.auto = "";
    this.put({ history: newHistory(emptyDoc()), projectId: "", name: "", studies: new Map(), unheard: [], missing: [], unreadable: [], press: null, solo: [], selection: null, group: "", result: null, room: "songs" });
  }

  async remove(id: string): Promise<void> {
    try {
      if (id === this.s.projectId) {
        this.dirty = false;
        window.clearTimeout(this.saveTimer);
        await this.saving;
      }
      await OverprintService.Delete(id);
      this.put({ projects: (await OverprintService.List()) ?? [] });
      if (id === this.s.projectId) {
        this.put({ projectId: "" });
        this.dirty = false;
        await this.fresh();
      }
    } catch (e) {
      say(e, "Couldn't delete the sheet");
    }
  }

  async duplicate(): Promise<void> {
    await this.save();
    if (!this.s.projectId) return;
    try {
      const info = await OverprintService.Duplicate(this.s.projectId);
      this.put({ projects: (await OverprintService.List()) ?? [] });
      await this.open(info.id);
    } catch (e) {
      say(e, "Couldn't copy the sheet");
    }
  }

  // ---------- songs ----------

  async addSongs(paths: string[]): Promise<void> {
    if (!paths.length) return;
    await this.start();
    try {
      const got = await OverprintService.AddSongs(wire(this.doc), paths);
      const doc = normalize(got.doc);
      this.pullWhenHeard ||= !this.doc.prints.length;
      this.commit(doc);
      this.put({ group: this.s.group || (doc.groups[0]?.id ?? "") });
      for (const n of got.notes ?? []) toast({ title: n, tone: "warn" });
      const changed = got.groups ?? [];
      if (changed.length) await this.listen(changed);
    } catch (e) {
      say(e, "Couldn't add those files");
    }
  }

  async addSounds(paths: string[]): Promise<void> {
    if (!paths.length) return;
    await this.start();
    try {
      this.commit(normalize(await OverprintService.AddSounds(wire(this.doc), paths)));
      await this.listen([]);
    } catch (e) {
      say(e, "Couldn't add those sounds");
    }
  }

  /** Songs nobody chose a colour for take one from their album art. */
  private async paint(): Promise<void> {
    const plain = this.doc.groups.filter((g) => !g.inkBy);
    const key = plain.map((g) => g.id).join();
    if (!plain.length || key === this.painted) return;
    this.painted = key;
    const art = await songArt(plain.map((g) => g.tracks.map((t) => t.path)));
    const inks = new Map<string, string>();
    const taken = this.doc.groups.filter((g) => g.inkBy).map((g) => inkHex(g.ink));
    for (const [i, g] of plain.entries()) {
      const ink = pickArt(art[i] ?? [], taken);
      if (!ink) continue;
      taken.push(ink);
      inks.set(g.id, ink);
    }
    if (inks.size) this.settle({ ...this.doc, groups: this.doc.groups.map((g) => (inks.has(g.id) && !g.inkBy ? { ...g, ink: inks.get(g.id)!, inkBy: "art" } : g)) });
  }

  /** Queues listening to songs (only what's new is heard; the rest is cached). */
  async listen(groups: string[]): Promise<void> {
    try {
      const jobs = (await OverprintService.Listen(wire(this.doc), groups)) ?? [];
      for (const j of jobs) muteWhenDone(j.id);
      this.put({ listening: [...this.s.listening, ...jobs.map((j) => j.id)] });
      await this.refresh();
      if (!jobs.length) await this.pullIfAsked();
    } catch (e) {
      say(e, "Couldn't start listening");
    }
  }

  /** Reads what has been heard: grids, keys, lengths and the pictures of each file. */
  async refresh(): Promise<void> {
    if (!this.doc.groups.length && !this.doc.sounds.length) return this.put({ studies: new Map(), unheard: [], missing: [] });
    try {
      const sheet = await OverprintService.Read(wire(this.doc));
      const found = normalize(sheet.doc);
      const by = new Map(found.groups.map((g) => [g.id, g]));
      let touched = false;
      const groups = this.doc.groups.map((g) => {
        const f = by.get(g.id);
        if (!f) return g;
        if (JSON.stringify([f.grid, f.key, f.bars, f.hitsOnly]) === JSON.stringify([g.grid, g.key, g.bars, g.hitsOnly])) return g;
        touched = true;
        return { ...g, grid: f.grid, key: f.key, bars: f.bars, hitsOnly: f.hitsOnly };
      });
      this.put({ studies: new Map((sheet.tracks ?? []).map((t) => [t.id, toStudy(t)])), unheard: sheet.unheard ?? [], missing: sheet.missing ?? [] });
      if (touched) this.settle({ ...this.doc, groups });
      void this.paint();
    } catch (e) {
      say(e, "Couldn't read the songs");
    }
  }

  private async pullIfAsked(): Promise<void> {
    if (!this.pullWhenHeard || !usable(this.doc)) return;
    // with a folder full of songs the first wall doesn't wait for the last of them
    if (this.s.listening.length || this.s.unheard.length) {
      const heard = this.doc.groups.filter((g) => g.grid.bpm > 0 && !this.s.unheard.includes(g.id)).length;
      if (heard < ENOUGH) return;
    }
    this.pullWhenHeard = false;
    // the whole wall goes up by itself, with its first print the open one
    if (this.s.room === "songs") this.put({ room: "wall" });
    await this.nineMore(true);
    const first = this.doc.prints.find((p) => p.state === "hung" || p.state === "kept");
    if (first && !this.doc.openId) this.settle({ ...this.doc, openId: first.id });
  }

  /** Pulls a new print from the sheet and puts it on the bed. */
  async pull(): Promise<void> {
    try {
      const seed = 1 + Math.floor(Math.random() * 100000);
      const got = await OverprintService.FirstPrint(wire(this.doc), this.doc.prints.length ? seed : 1);
      this.stop();
      this.commit(normalize(got.doc));
      this.put({ room: "press", solo: [], selection: null });
    } catch (e) {
      say(e, "Couldn't pull a print");
    }
  }

  editGroup(id: string, p: Partial<Doc["groups"][number]>, key = ""): void {
    this.commit({ ...this.doc, groups: this.doc.groups.map((g) => (g.id === id ? { ...g, ...p } : g)) }, key);
  }

  editTrack(id: string, p: { role?: string; gainDb?: number; offsetMs?: number }, key = ""): void {
    this.commit({ ...this.doc, groups: this.doc.groups.map((g) => ({ ...g, tracks: g.tracks.map((t) => (t.id === id ? { ...t, ...p, role: (p.role ?? t.role) as typeof t.role } : t)) })) }, key);
    if (p.role) void this.refresh();
  }

  /** Drags a file into another song (or out into a song of its own). */
  moveTrack(id: string, to: string): void {
    const from = this.doc.groups.find((g) => g.tracks.some((t) => t.id === id));
    const track = from?.tracks.find((t) => t.id === id);
    if (!from || !track || from.id === to) return;
    let groups = this.doc.groups.map((g) => (g.id === from.id ? { ...g, tracks: g.tracks.filter((t) => t.id !== id) } : g));
    if (to === "new") {
      const free = ["pink", "teal", "blue", "red", "sun", "green", "orange", "violet"].find((i) => !groups.some((g) => g.ink === i)) ?? "pink";
      groups = [...groups, { ...from, id: `g${Date.now().toString(36)}`, name: baseName(track.path).replace(/\.[^.]+$/, ""), ink: free, inkBy: "", tracks: [track], grid: { ...from.grid, confirmed: false }, gridFrom: "" }];
    } else groups = groups.map((g) => (g.id === to ? { ...g, tracks: [...g.tracks, track] } : g));
    this.commit({ ...this.doc, groups: groups.filter((g) => g.tracks.length) });
    void this.listen([to === "new" ? groups[groups.length - 1]!.id : to]);
  }

  removeTrack(id: string): void {
    const groups = this.doc.groups.map((g) => ({ ...g, tracks: g.tracks.filter((t) => t.id !== id) })).filter((g) => g.tracks.length);
    this.commit({ ...this.doc, groups, prints: this.doc.prints.map((p) => ({ ...p, blocks: p.blocks.filter((b) => b.source !== id) })) });
    void this.refresh();
  }

  removeGroup(id: string): void {
    const gone = new Set(this.doc.groups.find((g) => g.id === id)?.tracks.map((t) => t.id));
    this.commit({ ...this.doc, groups: this.doc.groups.filter((g) => g.id !== id), prints: this.doc.prints.map((p) => ({ ...p, blocks: p.blocks.filter((b) => !gone.has(b.source)) })) });
    void this.refresh();
  }

  editSound(id: string, p: Partial<Sound>): void {
    this.commit({ ...this.doc, sounds: this.doc.sounds.map((s) => (s.id === id ? { ...s, ...p } : s)) });
  }

  removeSound(id: string): void {
    this.commit({ ...this.doc, sounds: this.doc.sounds.filter((s) => s.id !== id) });
  }

  async split(groupId: string): Promise<void> {
    const mix = this.doc.groups.find((g) => g.id === groupId)?.tracks.find((t) => t.role === "full-mix");
    if (!mix) return;
    try {
      const jobs = (await StemsService.Enqueue([mix.path], { preset: "four-fast" as never, format: "flac" as never })) ?? [];
      for (const j of jobs) muteWhenDone(j.id);
      this.put({ splitting: [...this.s.splitting, ...jobs.map((j) => ({ job: j.id, group: groupId }))] });
    } catch (e) {
      say(e, "Couldn't split the song");
    }
  }

  async relink(from: string, to: string): Promise<void> {
    try {
      this.commit(normalize(await OverprintService.Relink(wire(this.doc), from, to)));
      await this.listen([]);
    } catch (e) {
      say(e, "Couldn't relink");
    }
  }

  // ---------- jobs ----------

  private follow(): void {
    const byId = useJobs.getState().byId;
    const done = (id: string): JobView | null => {
      const j = byId[id];
      return j && j.status !== JobStatus.JobQueued && j.status !== JobStatus.JobRunning ? j : null;
    };
    const { listening, warping, splitting, exporting, wordJobs, hearing } = this.s;
    if (this.warpingWall.length && this.warpingWall.every((id) => done(id))) {
      this.warpingWall = [];
      this.doneWarp();
      void this.nextWarp();
    }
    const listened = hearing.filter((id) => done(id));
    if (listened.length) {
      this.put({ hearing: hearing.filter((id) => !listened.includes(id)) });
      if (this.s.group) void this.findMatch(this.s.group);
    }
    const worded = wordJobs.filter((id) => done(id));
    if (worded.length) {
      const bad = worded.map((id) => done(id)!).find((j) => j.status === JobStatus.JobFailed);
      const left = wordJobs.filter((id) => !worded.includes(id));
      this.put({ wordJobs: left });
      if (bad && !this.wordsFailed) {
        // said once: the other voices would fail the same way
        this.wordsFailed = true;
        toast({ title: `Couldn't read the words: ${bad.error || "something went wrong"}`, tone: "danger" });
      }
      void this.pullWords();
      if (!left.length) void this.findThreads();
    }
    const heard = listening.filter((id) => done(id));
    if (heard.length) {
      this.put({ listening: listening.filter((id) => !heard.includes(id)) });
      for (const id of heard) {
        const j = done(id)!;
        if (j.status !== JobStatus.JobFailed) continue;
        toast({ title: `Couldn't listen: ${j.error || "something went wrong"}`, tone: "danger" });
        this.put({ unreadable: [...new Set([...this.s.unreadable, ...j.inputs])] });
      }
      void this.refresh().then(async () => {
        await this.pullIfAsked();
        this.replan();
        void this.pullWords();
      });
    }
    const warped = warping.filter((id) => done(id));
    if (warped.length) {
      this.put({ warping: warping.filter((id) => !warped.includes(id)) });
      const bad = warped.map((id) => done(id)!).find((j) => j.status === JobStatus.JobFailed);
      if (bad) this.put({ problem: `Stretching failed: ${bad.error ?? ""} It plays at tape speed until then.` });
      else this.replan();
    }
    const split = splitting.filter((x) => done(x.job));
    if (split.length) {
      this.put({ splitting: splitting.filter((x) => !split.includes(x)) });
      for (const x of split) void this.takeStems(x.group, done(x.job)!);
    }
    const out = exporting.filter((id) => done(id));
    if (out.length) {
      this.put({ exporting: exporting.filter((id) => !out.includes(id)) });
      for (const id of out) {
        const j = done(id)!;
        const o = j.outputs.find((x) => x.path.toLowerCase().endsWith(".wav")) ?? j.outputs[0];
        if (j.status === JobStatus.JobDone && o) this.put({ result: { path: o.path, outputId: o.id, label: "Last pull" } });
      }
    }
  }

  private async takeStems(group: string, job: JobView): Promise<void> {
    if (job.status !== JobStatus.JobDone) return void toast({ title: `The split didn't finish: ${job.error || "stopped"}`, tone: "warn" });
    try {
      this.commit(normalize(await OverprintService.SwapStems(wire(this.doc), group, job.outputs.map((o) => o.path))));
      await this.listen([group]);
    } catch (e) {
      say(e, "Couldn't use the stems");
    }
  }

  // ---------- the live engine ----------

  private async ensureEngine(): Promise<Engine | null> {
    if (this.engine) return this.engine;
    // whole songs are held in the audio thread: enough for a sheet, not a hoard
    const engine = await createLiveEngine({ maxBytes: 400 * 1024 * 1024 });
    if (this.gone) {
      await engine.dispose();
      return null;
    }
    if (this.engine) {
      await engine.dispose();
      return this.engine;
    }
    this.engine = engine;
    this.offs.push(engine.onError((m) => this.put({ problem: m })));
    return engine;
  }

  private async give(plan: LivePlan): Promise<void> {
    const e = await this.ensureEngine();
    if (!e) return;
    await this.feed.give(e, plan, this.s.playing ? undefined : this.from);
  }

  private replan(): void {
    this.stale = true;
    if (this.fed && this.fedPrint === this.doc.openId && !this.clicking && !this.audit) this.put({ feeding: true });
    window.clearTimeout(this.planTimer);
    this.planTimer = window.setTimeout(() => void this.plan(), PLAN_MS);
  }

  private async plan(): Promise<void> {
    if (this.audit) return;
    if (this.clicking) return this.clickPlan(this.clicking);
    if (this.aside) return this.givePreview();
    const doc = this.doc;
    const print = openPrint(doc);
    if (!print) {
      this.put({ press: null, feeding: false });
      return;
    }
    if (print.id !== this.fedPrint) {
      this.fed = this.base = null;
      this.fedPrint = print.id;
      this.put({ change: { spans: [], heard: false }, making: "", played: false });
    }
    const seq = ++this.planSeq;
    try {
      const got = await OverprintService.Plan(wire(doc), print.id);
      if (seq !== this.planSeq || this.gone || this.clicking || this.audit) return;
      const lanes = (got.lanes ?? []).map((l) => ({ id: l.id, source: l.source }));
      this.put({ press: { notes: got.notes ?? [], breaks: got.breaks ?? [], missing: got.missing ?? [], waiting: got.waiting, seconds: got.plan.seconds, lanes, marks: got.marks ?? [], twistAt: (got.twistAt ?? {}) as PressInfo["twistAt"], quiet: got.quiet ?? [], loud: (got.loud ?? []).map((l) => ({ source: l.source, step: l.step, v: l.v ?? [] })) } });
      // stretching starts at once; until it's done the engine plays at tape speed
      const pitch = JSON.stringify([print.id, print.bpm, print.shifts, print.tunes]);
      if (this.s.warping.length && (!got.waiting || pitch !== this.warpingFor)) {
        // copies nobody is waiting for any more
        for (const id of this.s.warping) void JobsService.Cancel(id).catch(() => undefined);
        this.put({ warping: [] });
      }
      if (got.waiting > 0 && !this.s.warping.length) {
        this.warpingFor = pitch;
        void this.warp(print.id);
      }
      // a file that has gone missing since the sheet was read gets the banner
      if (got.missing?.some((m) => !this.s.missing.includes(m))) void this.refresh();
      const next = got.plan as unknown as LivePlan;
      const was = this.fed;
      await this.give(next);
      if (seq !== this.planSeq) return; // overtaken: this one was never heard
      this.stale = false;
      this.applySolo();
      if (print.id !== this.fedPrint) return;
      // a new tempo moves every bar: stay at the same place in the music
      const e = this.engine;
      const now = clockOf(print);
      const then = this.fedClock;
      this.fedClock = now;
      if (e && this.s.playing && was && then && JSON.stringify(then.legs) !== JSON.stringify(now.legs)) e.seek(now.at(then.bar(e.state().sec)));
      this.fed = next;
      const edited = this.edited;
      this.edited = false;
      if (was && diffPlans(was, next).length) {
        const before = this.base ?? was;
        const rough = got.waiting > 0 && isRough(before, next);
        this.put({ change: { spans: diffPlans(before, next), heard: false }, making: rough ? "rough" : "" });
        this.base = rough ? before : null;
      } else if (!got.waiting) {
        this.base = null;
        this.put({ making: "" });
      } else if (was && edited) {
        // nothing of it is in the plan until the copies are made
        this.base = was;
        this.put({ making: "old" });
      }
      if (seq === this.planSeq) this.put({ feeding: false });
    } catch (e) {
      this.put({ feeding: false });
      say(e, "Couldn't lay out the print");
    }
  }

  private async warp(printId: string): Promise<void> {
    try {
      const jobs = (await OverprintService.Warp(wire(this.doc), printId)) ?? [];
      for (const j of jobs) muteWhenDone(j.id);
      if (jobs.length) this.put({ warping: jobs.map((j) => j.id) });
    } catch (e) {
      say(e, "Couldn't stretch the songs");
    }
  }

  /** Plays once the open print's newest plan and every sound in it are in. */
  async play(fromSec?: number): Promise<void> {
    const e = await this.ensureEngine();
    if (!e) return;
    this.endPreview();
    const seq = ++this.playSeq;
    hush();
    if (e.context && e.context.state === "suspended") void e.context.resume();
    this.put({ cueing: true });
    try {
      // a newer plan can overtake the one being waited for: go again
      for (let i = 0; i < 4 && !this.audit && !this.clicking && (this.stale || !this.feed.has(e)); i++) {
        window.clearTimeout(this.planTimer);
        await this.plan();
      }
      const end = this.clicking ? 1e9 : (this.s.press?.seconds ?? 0);
      const at = fromSec ?? (e.state().sec >= end - 0.2 ? 0 : e.state().sec);
      // only the sounds near the start are waited for: say where that is
      if (this.from !== at && this.fed && !this.audit && !this.clicking && !this.s.playing) {
        this.from = at;
        await this.give(this.fed);
      }
      await this.feed.settled();
      if (seq !== this.playSeq || this.gone || !this.feed.has(e)) return;
      await e.play(at);
      this.put({ playing: true, played: true, needsTouch: e.context?.state !== "running" });
    } finally {
      if (seq === this.playSeq) this.put({ cueing: false });
    }
  }

  stop(): void {
    this.endPreview();
    this.playSeq++;
    this.engine?.stop();
    this.put({ playing: false, cueing: false });
  }

  toggle(): void {
    if (this.s.playing || this.s.cueing) this.stop();
    else void this.play();
  }

  seek(sec: number): void {
    this.engine?.seek(Math.max(0, sec));
  }

  /** Where the playhead is, in seconds (for drawing). */
  /** The bar of the open print the playhead is at. */
  nowBar(): number {
    const print = openPrint(this.doc);
    return print ? clockOf(print).bar(this.now()) : 0;
  }
  now(): number {
    const s = this.engine?.state();
    if (!s) return 0;
    const p = this.s.previewing;
    // a preview goes round until she lays it down or leaves it
    if (p) {
      if (s.playing && s.sec >= p.to) this.engine!.seek(p.from);
      return s.sec;
    }
    if (s.playing && !this.clicking && this.s.press && s.sec >= this.s.press.seconds + 0.3) this.stop();
    const { change, feeding } = this.s;
    if (s.playing && !change.heard && !feeding && !this.s.making && change.spans.some(([a, b]) => s.sec >= a && s.sec < b)) this.put({ change: { ...change, heard: true } });
    return s.sec;
  }

  /** Plays from a bar of the print, once what's on the sheet is in the engine. */
  async hearFrom(bar: number): Promise<void> {
    const print = openPrint(this.doc);
    if (!print) return;
    const sec = clockOf(print).at(Math.max(0, bar));
    // playing: go now (what's still being made arrives when it's ready)
    if (this.s.playing) this.seek(sec);
    else await this.play(sec);
  }

  private applySolo(): void {
    const { press, solo } = this.s;
    if (!this.engine || !press) return;
    for (const l of press.lanes) this.engine.set(l.id, "solo", solo.includes(l.source) ? 1 : 0);
  }

  toggleSolo(trackId: string): void {
    const { solo } = this.s;
    this.put({ solo: solo.includes(trackId) ? solo.filter((x) => x !== trackId) : [...solo, trackId] });
    this.applySolo();
  }

  // ---------- registration ----------

  /** The register room: one song from its own start, with a click on the grid. */
  async registerOn(groupId: string): Promise<void> {
    this.stop();
    if (this.clicking !== groupId) this.gridWas = this.doc.groups.find((x) => x.id === groupId)?.grid ?? null;
    this.clicking = groupId;
    this.put({ group: groupId });
    await this.clickPlan(groupId);
  }

  registerOff(): void {
    if (!this.clicking) return;
    this.stop();
    const id = this.clicking;
    this.clicking = "";
    void this.followGrid(id);
    this.replan();
  }

  /** A grid fixed in the register room is followed through the prints. */
  private async followGrid(groupId: string): Promise<void> {
    const was = this.gridWas;
    const now = this.doc.groups.find((x) => x.id === groupId)?.grid;
    if (!was || !now || (was.bpm === now.bpm && was.firstMs === now.firstMs)) return;
    this.gridWas = now;
    await this.refresh();
    if (!this.doc.prints.length || was.bpm <= 0) return;
    try {
      this.replace(await OverprintService.Regrid(wire(this.doc), groupId, was));
      toast({ title: "Your prints follow the new grid", tone: "success" });
    } catch (e) {
      say(e, "Couldn't re-tune the prints");
    }
  }

  setClick(on: boolean): void {
    this.put({ click: on });
    if (this.clicking) void this.clickPlan(this.clicking);
  }

  private async clickPlan(groupId: string): Promise<void> {
    const g = this.doc.groups.find((x) => x.id === groupId);
    if (!g) return;
    const studies = this.s.studies;
    const order = ["drums", "full-mix", "instrumental", "music", "bass"];
    const track = [...g.tracks].sort((a, b) => (order.indexOf(a.role) + 9) % 9 - ((order.indexOf(b.role) + 9) % 9)).find((t) => studies.get(t.id)?.heard);
    if (!track) return;
    const seconds = barMs(g.grid, studies.get(track.id)?.bars ?? 0) / 1000 + 2;
    const clip = (id: string, buffer: string, atSec: number, sec: number, inSec = 0): SoundClip => ({ id, buffer, atSec, sec, inSec, loopSec: 0, rate: 1, reverse: false, env: [], fadeIn: 0, fadeOut: 0 });
    const grid: Grid = { ...g.grid, firstMs: g.grid.firstMs + track.offsetMs };
    const clicks = this.s.click ? beatsBetween(grid, 0, seconds * 1000).map((b, i) => clip(`k${i}`, b.down ? CLICK_DOWN : CLICK, b.ms / 1000, 0.03)) : [];
    const lane = (id: string, clips: SoundClip[], gainDb: number) => ({ id, name: id, side: "", gainDb, pan: 0, clips, inserts: [], duck: [] });
    const plan: LivePlan = {
      version: SOUND_PLAN_VERSION,
      sampleRate: 48000,
      seconds,
      tempoBpm: g.grid.bpm || 120,
      buffers: [track.path, CLICK, CLICK_DOWN].map((p) => ({ id: p, path: p })),
      lanes: [lane("song", [clip("song", track.path, 0, seconds)], track.gainDb - 4), lane("click", clicks, -6)],
      master: [],
      events: [],
      seed: 1,
      stems: false,
      mix: true,
      dry: false,
      chords: [],
    };
    try {
      await this.give(plan);
    } catch (e) {
      say(e, "Couldn't play the song");
    }
  }

  /** The grid as you set it by hand. */
  setGrid(groupId: string, grid: Grid, key = "grid"): void {
    const g = this.doc.groups.find((x) => x.id === groupId);
    if (!g) return;
    this.editGroup(groupId, { grid, gridFrom: "hand", hitsOnly: false }, `${key}:${groupId}`);
  }

  confirmGrid(groupId: string, confirmed = true): void {
    const g = this.doc.groups.find((x) => x.id === groupId);
    if (!g) return;
    this.editGroup(groupId, { grid: { ...g.grid, confirmed, problem: confirmed ? "" : g.grid.problem }, gridFrom: "hand", hitsOnly: confirmed ? false : g.hitsOnly });
    if (confirmed) toast({ title: `${g.name} is lined up`, tone: "success" });
  }

  // ---------- hearing what isn't on the sheet yet (What's next) ----------

  /** The sheet being previewed; the open print of it is what the engine plays. */
  private aside: Doc | null = null;

  /**
   * Plays `from`..`to` seconds of the open print as `doc` has it, round and
   * round, without changing anything. `jump` goes back to the start of it.
   */
  async tryOut(doc: Doc, from: number, to: number, jump: boolean): Promise<void> {
    const e = await this.ensureEngine();
    if (!e) return;
    const fresh = !this.aside;
    this.aside = doc;
    const seq = ++this.playSeq;
    hush();
    this.previews?.stop();
    if (e.context && e.context.state === "suspended") void e.context.resume();
    this.from = from;
    this.put({ previewing: { from, to }, cueing: true, playing: fresh ? false : this.s.playing });
    if (fresh) e.stop();
    try {
      window.clearTimeout(this.planTimer);
      await this.givePreview();
      await this.feed.settled();
      if (seq !== this.playSeq || this.gone || !this.aside) return;
      if (jump || !this.s.playing) await e.play(from);
      this.put({ playing: true, needsTouch: e.context?.state !== "running" });
    } finally {
      if (seq === this.playSeq) this.put({ cueing: false });
    }
  }

  private async givePreview(): Promise<void> {
    const doc = this.aside;
    if (!doc) return;
    const seq = ++this.planSeq;
    try {
      const got = await OverprintService.Plan(wire(doc), doc.openId);
      if (seq !== this.planSeq || this.aside !== doc || this.gone) return;
      if (got.waiting > 0 && !this.s.warping.length) {
        const jobs = (await OverprintService.Warp(wire(doc), doc.openId)) ?? [];
        for (const j of jobs) muteWhenDone(j.id);
        if (jobs.length) this.put({ warping: jobs.map((j) => j.id) });
      }
      await this.give(got.plan as unknown as LivePlan);
    } catch (e) {
      say(e, "Couldn't play that");
    }
  }

  /** Back to the print. */
  endPreview(): void {
    if (!this.aside) return;
    this.aside = null;
    this.playSeq++;
    this.engine?.stop();
    this.from = 0;
    this.put({ previewing: null, playing: false, cueing: false });
    this.replan();
  }

  // ---------- the bed ----------

  editPrint(fn: (p: Print) => Print, key = ""): void {
    const print = openPrint(this.doc);
    if (!print) return;
    const next = fn(print);
    if (next !== print) this.commit({ ...this.doc, prints: this.doc.prints.map((p) => (p.id === print.id ? next : p)) }, key);
  }

  layStretch(at: number): void {
    const sel = this.s.selection;
    const placed = sel && trackIndex(this.doc).get(sel.trackId);
    if (!sel || !placed) return;
    this.editPrint((p) => lay(p, placed, at, sel.from, sel.bars, `${p.id}-h${Date.now().toString(36)}`));
  }
  moveBlock(id: string, to: number, key = ""): void {
    this.editPrint((p) => moveBlock(p, id, to), key);
  }
  resizeBlock(id: string, bars: number, key = ""): void {
    this.editPrint((p) => resizeBlock(p, id, bars), key);
  }
  removeBlock(id: string): void {
    this.editPrint((p) => removeBlock(p, id));
  }
  mute(trackId: string, muted: boolean): void {
    this.editPrint((p) => setMuted(p, trackId, muted));
  }
  swapSeat(sectionId: string, seat: Seat): void {
    this.editPrint((p) => swapSeat(this.doc, p, sectionId, seat));
  }
  toggleSeat(sectionId: string, seat: Seat, group: string): void {
    this.editPrint((p) => toggleSeat(this.doc, p, sectionId, seat, group));
  }
  nudgeVoice(sectionId: string, by: number): void {
    this.editPrint((p) => nudgeVoice(this.doc, p, sectionId, by), `nudge:${sectionId}`);
  }
  replacePrint(print: Print): void {
    this.editPrint(() => print);
  }

  /** How one track or loose sound sits on this print: its level and its groove. */
  setMix(source: string, p: Partial<Omit<Print["mix"][number], "source">>, key = `mix:${source}`): void {
    this.editPrint((x) => {
      const was = x.mix.find((m) => m.source === source) ?? { ...PLAIN_MIX, source };
      return { ...x, mix: [...x.mix.filter((m) => m.source !== source), { ...was, ...p }] };
    }, key);
  }
  setSwing(swing: number, swingGrid: number): void {
    this.editPrint((x) => ({ ...x, swing, swingGrid }), "swing");
  }
  /** One section's own key and tempo; nothing set gives it back to the print. */
  setTune(section: string, change: Partial<Tune>, key = ""): void {
    this.editPrint((x) => ({ ...x, tunes: withTune(x, section, change) }), key);
  }
  /** A song leads a section, or every one: its voice's key, its drums' tempo. */
  async lead(section: string, host: string): Promise<void> {
    const got = await this.idea("host", (doc, id) => OverprintService.Host(doc, id, { section, host, smooth: true }));
    if (got) toast({ title: got.said, tone: "success", action: { label: "Undo", onClick: () => this.undo() } });
  }
  /** Something of the next section comes in early ("" = whatever the change needs; no section = every change). */
  async smooth(section: string, part: "" | "music" | "drums" | "bass" | "voice" | "hang", bars = 0): Promise<void> {
    const got = await this.idea("smooth", (doc, id) => OverprintService.Lead(doc, id, { section, part, bars }));
    if (!got) return;
    toast({ title: got.said, tone: "success", action: { label: "Undo", onClick: () => this.undo() } });
    await this.hearFrom(Math.max(0, Math.floor(got.from) - 1));
  }
  /** One shape over the whole print for a row (journeys.ts). */
  async journey(row: Row, id: string, far: number, eachSong: boolean): Promise<void> {
    const print = openPrint(this.doc);
    if (!print || this.s.thinking) return;
    const home = print.key || this.doc.groups.find((g) => g.id === this.doc.hostId)?.key || heardIn(this.doc, print, 0, print.bars).find((g) => g.key)?.key || "";
    const group = `journey:${row}:${Date.now()}`;
    this.editPrint((p) => (p.id === print.id ? travel(this.doc, p, row, id, far, eachSong, home) : p), group);
    if (row === "pattern" || (row === "song" && this.doc.sounds.some((x) => x.kind === "one-shot" && x.hit && x.use !== "hand"))) {
      const now = openPrint(this.doc)!;
      const d = now.drums ?? { style: "auto", swing: 0, humanise: 0.3, fills: true, seed: roll(), room: 0.5, sections: [] };
      try {
        this.replace(await OverprintService.LayDrums(wire(this.doc), print.id, { ...d, sections: patternOf(this.doc, now, id, eachSong) }), group);
      } catch (e) {
        if (row === "pattern") {
          say(e, "Couldn't lay the pattern");
          return;
        }
      }
    }
    const name = SHAPES[row].find((x) => x.id === id)?.name ?? "";
    toast({ title: `${row === "song" ? "The whole print" : `${row.charAt(0).toUpperCase()}${row.slice(1)}`}: ${name.toLowerCase()}`, tone: "success", action: { label: "Undo", onClick: () => this.undo() } });
  }
  /** Every section back at the print's own tempo, or its own key. */
  flatten(row: "tempo" | "key"): void {
    this.editPrint((p) => ({ ...p, tunes: p.sections.reduce((tunes, sec) => withTune({ ...p, tunes }, sec.id, row === "tempo" ? { bpm: 0, glide: false, ease: 0 } : { key: "", host: "", match: "" }), p.tunes) }));
  }
  setBrilliance(brilliance: Brilliance | null, key = ""): void {
    this.editPrint((x) => ({ ...x, brilliance }), key);
  }
  /** Tries many mixtures of principles on the open print and puts the best one on. */
  async dream(amount: number): Promise<void> {
    const print = openPrint(this.doc);
    if (!print || this.s.thinking) return;
    this.put({ thinking: "dream" });
    try {
      const got = await OverprintService.Dream(wire(this.doc), print.id, amount, roll());
      this.editPrint((x) => (x.id === print.id ? { ...x, brilliance: { off: false, seed: got.seed, amount: got.amount, set: (got.set ?? {}) as Record<string, number> } } : x));
    } catch (e) {
      say(e, "Nothing came of it");
    } finally {
      this.put({ thinking: "" });
    }
  }
  /** Its ideas as clips of their own. */
  async keepBrilliance(): Promise<void> {
    const got = await this.idea("keep", (doc, id) => OverprintService.KeepBrilliance(doc, id));
    if (!got) return;
    this.setBrilliance(null, "keep");
    toast({ title: got.said, tone: "success", action: { label: "Undo", onClick: () => (this.undo(), this.undo()) } });
  }
  setSauce(sauce: Sauce | null, key = ""): void {
    this.editPrint((x) => ({ ...x, sauce }), key);
  }
  /** A smooth way into the next section: in bars of its own, or inside the end of this one. */
  async blend(section: string, inside: boolean, bars: number): Promise<void> {
    const got = await this.idea("blend", (doc, id) => OverprintService.Blend(doc, id, { section, inside, bars }));
    if (got) await this.hearFrom(Math.max(0, Math.floor(got.from) - 2));
  }
  /** The next song of the set, joined on. */
  async nextSong(ask: NextSongAsk): Promise<boolean> {
    const got = await this.idea("song", (doc, id) => OverprintService.NextSong(doc, id, ask));
    if (!got) return false;
    toast({ title: got.said, tone: "success", action: { label: "Undo", onClick: () => this.undo() } });
    await this.hearFrom(Math.max(0, Math.floor(got.from) - 8));
    return true;
  }
  setSongs(songs: PrintSong[], key = ""): void {
    this.editPrint((x) => ({ ...x, songs }), key);
  }
  /** Each song of the set as an export of its own ("" = all of them). */
  async exportSongs(song: string, name: string, choices: ExportWants): Promise<void> {
    const print = openPrint(this.doc);
    if (!print) return;
    try {
      const jobs = (await OverprintService.ExportSongs(wire(this.doc), print.id, name, song, { ...choices, stemFormat: "wav", pictures: [] })) ?? [];
      this.put({ exporting: [...this.s.exporting, ...jobs.map((j) => j.id)] });
    } catch (e) {
      say(e, "Couldn't export");
    }
  }
  setTwists(twists: Print["twists"], key = ""): void {
    this.editPrint((x) => ({ ...x, twists }), key);
  }

  /** Asks the engine for something and lays what it gives on the open print, as one step you can undo. */
  private async idea(what: string, ask: (doc: Document, print: string) => Promise<Idea>): Promise<Idea | null> {
    const print = openPrint(this.doc);
    if (!print || this.s.thinking) return null;
    this.put({ thinking: what });
    try {
      const got = await ask(wire(this.doc), print.id);
      const made = normalize(got.doc).prints.find((p) => p.id === print.id);
      if (!made || this.gone) return null;
      this.editPrint((p) => (p.id === print.id ? { ...p, blocks: made.blocks, sections: made.sections, bars: made.bars, shifts: made.shifts, twists: made.twists, tunes: made.tunes, songs: made.songs, mix: made.mix, drums: made.drums, density: made.density, name: made.name } : p));
      this.put({ idea: { said: got.said, touched: got.touched ?? [], from: got.from, bars: got.bars, at: Date.now() } });
      return got;
    } catch (e) {
      say(e, "That didn't work");
      return null;
    } finally {
      this.put({ thinking: "" });
    }
  }
  /** "fill" plays something where a lane is empty, "shuffle" something else where it isn't. No span = the whole print. */
  lane(source: string, how: "fill" | "shuffle", from = 0, bars = 0): Promise<Idea | null> {
    return this.idea(`lane:${source}`, (doc, id) => OverprintService.Lane(doc, id, { source, how, from, bars, seed: roll() }));
  }
  bringSong(group: string, parts: string[]): Promise<Idea | null> {
    return this.idea(`song:${group}`, (doc, id) => OverprintService.BringSong(doc, id, group, parts, roll()));
  }
  messWith(ask: { arrangement: number; sounds: number; parts: number }): Promise<Idea | null> {
    return this.idea("mess", (doc, id) => OverprintService.MessWith(doc, id, ask, roll()));
  }
  rearrangeSection(section: string): Promise<Idea | null> {
    return this.idea(`section:${section}`, (doc, id) => OverprintService.RearrangeSection(doc, id, section, roll()));
  }
  /** "share" trades and tucks, "top" changes nothing else, "instead" takes the place. */
  mixIn(source: string, from: number, bars: number, how: "share" | "top" | "instead", others: string[] = []): Promise<Idea | null> {
    return this.idea(`lane:${source}`, (doc, id) => OverprintService.MixIn(doc, id, { source, from, bars, with: others, how, seed: roll() }));
  }
  async whoIsThere(source: string, from: number, bars: number): Promise<string[]> {
    const print = openPrint(this.doc);
    return print ? ((await OverprintService.WhoIsThere(wire(this.doc), print.id, source, from, bars)) ?? []) : [];
  }
  takeOut(source: string, from = 0, bars = 0): Promise<Idea | null> {
    return this.idea(`lane:${source}`, (doc, id) => OverprintService.TakeOut(doc, id, source, from, bars));
  }
  setPresence(source: string, amount: number): Promise<Idea | null> {
    return this.idea(`lane:${source}`, (doc, id) => OverprintService.SetPresence(doc, id, source, amount));
  }
  setDensity(amount: number): Promise<Idea | null> {
    return this.idea("density", (doc, id) => OverprintService.SetDensity(doc, id, amount));
  }
  extend(minutes: number): Promise<Idea | null> {
    return this.idea("extend", (doc, id) => OverprintService.Extend(doc, id, minutes, roll()));
  }
  moreOf(group: string): Promise<Idea | null> {
    return this.idea(`song:${group}`, (doc, id) => OverprintService.MoreOf(doc, id, group, roll()));
  }
  async exportLanes(sources: string[], name: string): Promise<void> {
    const print = openPrint(this.doc);
    if (!print) return;
    try {
      const jobs = (await OverprintService.ExportLanes(wire(this.doc), print.id, sources, name)) ?? [];
      this.put({ exporting: [...this.s.exporting, ...jobs.map((j) => j.id)] });
    } catch (e) {
      say(e, "Couldn't export that track");
    }
  }

  /** Puts a saved moment on the open print at the playhead. */
  layFragment(f: Fragment): void {
    const print = openPrint(this.doc);
    const placed = trackIndex(this.doc).get(f.track);
    if (!print || !placed) return;
    const at = Math.round(clockOf(print).bar(this.engine?.state().sec ?? 0));
    this.editPrint((p) => lay(p, placed, at, f.bar, f.bars, `${p.id}-f${Date.now().toString(36)}`));
    toast({ title: `On the track at bar ${at + 1}`, tone: "success", action: { label: "Undo", onClick: () => this.undo() } });
  }
  renameKeepsake(id: string, name: string): void {
    this.commit({ ...this.doc, keepsakes: this.doc.keepsakes.map((k) => (k.id === id ? { ...k, name } : k)) }, `fav:${id}`);
  }

  keep(f: Fragment): void {
    this.commit(toggleKeepsake(this.doc, f));
  }

  hang(id: string): void {
    this.stop();
    this.put({ solo: [], selection: null, press: null, room: id ? "press" : "wall", brood: null });
    this.commit({ ...this.doc, openId: id });
  }

  /** Keeps, hangs, tears or puts away a print. Tearing can be undone. */
  async choose(id: string, what: "keep" | "hang" | "tear" | "drawer"): Promise<void> {
    try {
      this.previews?.leave(id);
      if (what === "tear" && this.previews?.playing?.id === id) this.previews.stop();
      this.replace(await OverprintService.Choose(wire(this.doc), id, what));
      if (what === "tear") toast({ title: "Torn. It's in the drawer.", action: { label: "Undo", onClick: () => this.undo() } });
      void this.loadTaste();
    } catch (e) {
      say(e, "Couldn't do that");
    }
  }

  // ---------- the wall ----------

  /** New prints up. With `fill`, only the empty places. */
  async nineMore(fill = false): Promise<void> {
    if (this.s.wallBusy || !usable(this.doc)) return;
    this.previews?.stop();
    this.put({ wallBusy: "wall" });
    try {
      const got = await OverprintService.NineMore(wire(this.doc), 1 + Math.floor(Math.random() * 1e6), fill);
      this.put({ inking: got.added ?? [] });
      this.replace(got.doc);
      void this.loadTaste();
    } catch (e) {
      say(e, "Couldn't print the wall");
    } finally {
      this.put({ wallBusy: "" });
    }
  }

  printed(id: string): void {
    if (this.s.inking.includes(id)) this.put({ inking: this.s.inking.filter((x) => x !== id) });
  }

  async breed(a: string, b: string): Promise<void> {
    if (this.s.wallBusy) return;
    this.previews?.stop();
    this.put({ wallBusy: "breed", brood: { a, b, ids: [] } });
    try {
      const got = await OverprintService.Breed(wire(this.doc), a, b);
      this.put({ inking: got.added ?? [], brood: { a, b, ids: got.added ?? [] } });
      this.replace(got.doc);
      void this.loadTaste();
    } catch (e) {
      this.put({ brood: null });
      say(e, "Couldn't breed them");
    } finally {
      this.put({ wallBusy: "" });
    }
  }

  closeBrood(): void {
    this.previews?.stop();
    this.put({ brood: null });
  }

  /** What new prints are made to. The one that is open changes when it is made again. */
  setRecipe(recipe: NonNullable<Doc["recipe"]>): void {
    this.commit({ ...this.doc, recipe }, "recipe");
  }
  /** How she feels about parts of songs, for the next prints; 0 forgets one. */
  like(likes: readonly Like[], key = ""): void {
    const over = (a: Like, b: Like) => a.track === b.track && Math.min(a.bar + a.bars, b.bar + b.bars) - Math.max(a.bar, b.bar) > 0.5 * Math.min(a.bars, b.bars);
    this.commit({ ...this.doc, likes: [...(this.doc.likes ?? []).filter((x) => !likes.some((y) => over(x, y))), ...likes.filter((x) => x.v !== 0)] }, key);
  }
  setLikes(likes: Like[]): void {
    this.commit({ ...this.doc, likes });
  }
  setMutation(mutation: number): void {
    this.commit({ ...this.doc, mutation }, "mutation");
  }

  /** Locks or unlocks a layer (a source id) or one block on the open print. */
  toggleLock(key: string): void {
    this.editPrint((p) => ({ ...p, locked: p.locked.includes(key) ? p.locked.filter((x) => x !== key) : [...p.locked, key] }));
  }

  /** Makes the open print again, keeping what is locked. */
  async reprint(): Promise<void> {
    const print = openPrint(this.doc);
    if (!print || this.s.wallBusy) return;
    this.put({ wallBusy: "reprint" });
    try {
      this.replace(await OverprintService.Reprint(wire(this.doc), print.id, 1 + Math.floor(Math.random() * 1e6)));
    } catch (e) {
      say(e, "Couldn't reprint");
    } finally {
      this.put({ wallBusy: "" });
    }
  }

  async loadTaste(): Promise<void> {
    try {
      this.put({ taste: await TasteService.State() });
    } catch {
      this.put({ taste: null }); // the panel simply isn't there
    }
  }

  async pauseTaste(on: boolean): Promise<void> {
    try {
      this.put({ taste: await TasteService.Pause(on) });
    } catch (e) {
      say(e, "Couldn't change that");
    }
  }

  async resetTaste(): Promise<void> {
    try {
      this.put({ taste: await TasteService.Reset() });
    } catch (e) {
      say(e, "Couldn't forget that");
    }
  }

  // ---------- the wall's sound ----------

  get preview(): Previews {
    this.previews ??= new Previews((id) => this.take(id), urlFor);
    return this.previews;
  }

  /** What a preview of a print depends on. */
  previewKey(p: Print): string {
    const text = JSON.stringify([p.blocks, p.bpm, p.shifts, p.bestBar, this.doc.groups.map((g) => [g.grid.bpm, g.grid.firstMs, g.tracks.map((t) => [t.path, t.gainDb, t.offsetMs])])]);
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return `${p.id}:${h >>> 0}:${this.warpedFor.has(p.id) ? 1 : 0}`;
  }

  private warpedFor = new Set<string>();

  private async take(id: string): Promise<Take> {
    const doc = this.doc;
    const print = doc.prints.find((p) => p.id === id);
    if (!print) throw new Error("That print is gone");
    const got = await OverprintService.Plan(wire(doc), id);
    if (got.waiting > 0) this.wantWarp(id);
    const plan = got.plan as unknown as LivePlan;
    const from = Math.min(Math.max(0, plan.seconds - 1), clockOf(print).at(print.bestBar));
    return { plan, from, rest: plan.seconds - from };
  }

  /** Stretching for previews happens quietly, one print at a time. */
  private wantWarp(id: string): void {
    if (this.warpQueue.includes(id) || this.warpedFor.has(id)) return;
    this.warpQueue.push(id);
    void this.nextWarp();
  }

  private async nextWarp(): Promise<void> {
    while (!this.warpingWall.length && this.warpQueue.length && !this.gone) {
      const id = this.warpQueue[0]!;
      try {
        const jobs = (await OverprintService.Warp(wire(this.doc), id)) ?? [];
        for (const j of jobs) muteWhenDone(j.id);
        if (jobs.length) {
          this.warpingWall = jobs.map((j) => j.id);
          return;
        }
      } catch {
        // tape speed will do for a preview
      }
      this.doneWarp();
    }
  }

  private doneWarp(): void {
    const id = this.warpQueue.shift();
    if (!id) return;
    this.warpedFor.add(id);
    useOverprint.setState({}); // its preview is out of date
  }

  /** Leaving the wall gives back the decoded songs. */
  leaveWall(): void {
    this.previews?.release();
  }

  /** The live engine holds whole songs; it isn't needed on the wall. */
  async releaseEngine(): Promise<void> {
    const e = this.engine;
    if (!e) return;
    this.stop();
    this.engine = null;
    this.feed.forget();
    await e.dispose();
  }

  // ---------- find a match ----------

  async findMatch(group: string): Promise<void> {
    this.put({ matching: true });
    try {
      this.put({ matches: await OverprintService.FindMatch(wire(this.doc), group) });
    } catch (e) {
      this.put({ matches: null });
      say(e, "Couldn't look for a match");
    } finally {
      this.put({ matching: false });
    }
  }

  async hearLibrary(songs: string[][]): Promise<void> {
    try {
      const jobs = (await OverprintService.HearLibrary(songs)) ?? [];
      for (const j of jobs) muteWhenDone(j.id);
      this.put({ hearing: [...this.s.hearing, ...jobs.map((j) => j.id)] });
    } catch (e) {
      say(e, "Couldn't start listening");
    }
  }

  async meet(group: string, files: string[], why: string, key: string): Promise<void> {
    this.stop();
    if (this.s.auditioning === key) return this.put({ auditioning: "" });
    this.put({ auditioning: key });
    try {
      const got = await OverprintService.Meet(wire(this.doc), group, files, why);
      this.audit = key;
      await this.give(got.plan as unknown as LivePlan);
      await this.play(0);
      window.clearTimeout(this.auditTimer);
      this.auditTimer = window.setTimeout(() => {
        this.audit = "";
        this.stop();
        this.put({ auditioning: "" });
      }, got.plan.seconds * 1000 + 300);
    } catch (e) {
      this.put({ auditioning: "" });
      this.audit = "";
      say(e, "Couldn't play that");
    }
  }

  async startSheet(group: string, files: string[], why: string): Promise<void> {
    try {
      const got = await OverprintService.StartSheet(wire(this.doc), group, files, why);
      await this.fresh();
      this.commit(normalize(got.doc));
      this.put({ room: "press", group: got.doc.groups?.[0]?.id ?? "" });
      await this.listen([]);
    } catch (e) {
      say(e, "Couldn't start the sheet");
    }
  }

  async exportPrint(name: string, choices: ExportWants, pictures: { kind: "print" | "cover"; data: string }[]): Promise<void> {
    const print = openPrint(this.doc);
    if (!print) return;
    try {
      const paths: string[] = [];
      for (const p of pictures) paths.push(await OverprintService.StagePicture(p.kind, p.data));
      const jobs = (await OverprintService.Export(wire(this.doc), print.id, name, { ...choices, stemFormat: "wav", pictures: paths })) ?? [];
      this.put({ exporting: [...this.s.exporting, ...jobs.map((j) => j.id)] });
    } catch (e) {
      say(e, "Couldn't export");
    }
  }

  /** Queues a clip of the open print (blocks/press-clip); returns its job. */
  async makeClip(spec: string, name: string, choice: { format: string; fps: number; from: number; frames: number }): Promise<string> {
    const print = openPrint(this.doc);
    if (!print) return "";
    try {
      const staged = await OverprintService.StageClip(spec);
      const jobs = (await OverprintService.Clip(wire(this.doc), print.id, name, { ...choice, spec: staged })) ?? [];
      this.put({ exporting: [...this.s.exporting, ...jobs.map((j) => j.id)] });
      return jobs[0]?.id ?? "";
    } catch (e) {
      say(e, "Couldn't make the clip");
      return "";
    }
  }

  // ---------- the angle, the pattern, the key ----------

  dial(p: Partial<Pick<Doc, "angle" | "finish" | "keep" | "hostId">>): void {
    const doc = { ...this.doc, ...p };
    const print = openPrint(doc);
    // the finish is heard at once; the angle and Keep shape the next pull
    if (p.finish && print) doc.prints = doc.prints.map((x) => (x.id === print.id ? { ...x, finish: p.finish! } : x));
    this.commit(doc, `dial:${Object.keys(p)[0]}`);
  }

  async retune(bpm: number): Promise<void> {
    const print = openPrint(this.doc);
    if (!print) return;
    try {
      this.replace(await OverprintService.Retune(wire(this.doc), print.id, bpm));
    } catch (e) {
      say(e, "Couldn't change the tempo");
    }
  }

  async setKey(key: string): Promise<void> {
    const print = openPrint(this.doc);
    if (!print || !key) return;
    try {
      this.replace(await OverprintService.SetKey(wire(this.doc), print.id, key));
    } catch (e) {
      say(e, "Couldn't change the key");
    }
  }

  /** Makes a song the host and tunes the others to it (Document.keyMatch has the ways). */
  setKeyMatch(host: string, how: string): Promise<void> {
    return this.rekey((doc, print) => OverprintService.SetKeyMatch(doc, print, host, how));
  }
  /** Corrects the key a song was heard in. */
  setSongKey(group: string, key: string): Promise<void> {
    return this.rekey((doc, print) => OverprintService.SetSongKey(doc, print, group, key));
  }
  private async rekey(ask: (doc: Document, print: string) => Promise<Document>): Promise<void> {
    const print = openPrint(this.doc);
    if (!print) return;
    try {
      this.replace(await ask(wire(this.doc), print.id));
    } catch (e) {
      say(e, "Couldn't change the keys");
    }
  }

  async layDrums(d: Drumming): Promise<void> {
    const print = openPrint(this.doc);
    if (!print) return;
    try {
      this.replace(await OverprintService.LayDrums(wire(this.doc), print.id, d), "drums");
    } catch (e) {
      say(e, "Couldn't lay the pattern");
    }
  }

  /** Gives sections a drum pattern of their own; "" = the print's again, "none" = no pattern there. */
  async laySections(sections: string[], style: string): Promise<void> {
    const print = openPrint(this.doc);
    if (!print) return;
    try {
      this.replace(await OverprintService.LaySections(wire(this.doc), print.id, sections, style));
    } catch (e) {
      say(e, "Couldn't lay the pattern");
    }
  }

  async cutHits(groupId: string): Promise<void> {
    try {
      const got = await OverprintService.CutHits(wire(this.doc), groupId);
      this.replace(got.doc);
      for (const n of got.notes ?? []) toast({ title: n, tone: "success" });
      await this.listen([]);
    } catch (e) {
      say(e, "Couldn't cut its hits");
    }
  }

  // ---------- threads ----------

  async findThreads(): Promise<void> {
    if (!usable(this.doc)) return;
    const seq = ++this.threadSeq;
    try {
      const got = await OverprintService.Handshakes(wire(this.doc));
      if (seq !== this.threadSeq || this.gone) return;
      const handshakes = got.doc.handshakes ?? [];
      this.put({ words: { sung: got.words ?? [], cost: got.cost } });
      if (JSON.stringify(handshakes) !== JSON.stringify(this.doc.handshakes)) this.settle({ ...this.doc, handshakes });
    } catch (e) {
      say(e, "Couldn't look for threads");
    }
  }

  async hearWords(): Promise<void> {
    try {
      const jobs = (await OverprintService.HearWords(wire(this.doc))) ?? [];
      for (const j of jobs) muteWhenDone(j.id);
      this.put({ wordJobs: jobs.map((j) => j.id) });
    } catch (e) {
      say(e, "Couldn't listen for words");
    }
  }

  private fedClock: Clock | null = null;
  private asked = new Set<string>();
  private wordsFailed = false;

  /** Fetches the words that are known, then has the rest read: the open print's voices first. */
  async pullWords(): Promise<void> {
    if (!this.doc.groups.length || this.gone) return;
    try {
      const got = (await OverprintService.Words(wire(this.doc))) ?? [];
      if (this.gone) return;
      const known = Object.fromEntries(got.filter((f) => f.heard).map((f) => [f.path, f.words ?? []]));
      const was = this.s.sungWords;
      if (Object.keys(known).length !== Object.keys(was).length || Object.entries(known).some(([k, v]) => was[k]?.length !== v.length)) {
        this.put({ sungWords: known });
        // its jokes are in the words
        if (openPrint(this.doc)?.twists.some((t) => t.id === "joke-beat" && !t.off)) this.replan();
      }
      if (!this.s.wordsOn || this.wordsFailed || this.s.listening.length) return;
      const used = new Set(openPrint(this.doc)?.blocks.map((b) => b.source));
      const rank = new Map(this.doc.groups.flatMap((g) => g.tracks.map((t) => [t.path, used.has(t.id) ? 0 : 1] as const)));
      const todo = got.filter((f) => !f.heard && !this.asked.has(f.path) && this.s.studies.size > 0).sort((a, b) => (rank.get(a.path) ?? 1) - (rank.get(b.path) ?? 1));
      if (!todo.length) return;
      for (const f of todo) this.asked.add(f.path);
      const jobs = (await OverprintService.ReadVoices(todo.map((f) => f.path))) ?? [];
      for (const j of jobs) muteWhenDone(j.id);
      if (jobs.length) this.put({ wordJobs: [...this.s.wordJobs, ...jobs.map((j) => j.id)] });
    } catch (e) {
      console.warn("words", e);
    }
  }

  /** Shows or hides the words; shown, whatever hasn't been read is. */
  showWords(on: boolean): void {
    window.localStorage.setItem(WORDS_KEY, on ? "on" : "off");
    this.put({ wordsOn: on });
    this.wordsFailed = false;
    this.asked.clear();
    if (on) void this.pullWords();
    else {
      for (const id of this.s.wordJobs) void JobsService.Cancel(id).catch(() => {});
      this.put({ wordJobs: [] });
    }
  }

  /** Plays the two moments a thread joins, until you let go. */
  async audition(id: string): Promise<void> {
    if (this.audit === id) return;
    this.stop();
    this.audit = id;
    this.put({ auditioning: id });
    try {
      const got = await OverprintService.Moment(wire(this.doc), id);
      if (this.audit !== id || this.gone) return;
      await this.give(got.plan as unknown as LivePlan);
      const e = this.engine;
      if (!e || this.audit !== id) return;
      if (e.context?.state === "suspended") await e.context.resume();
      await e.play(0);
      window.clearTimeout(this.auditTimer);
      this.auditTimer = window.setTimeout(() => this.endAudition(), got.plan.seconds * 1000 + 400);
    } catch (e) {
      this.endAudition();
      say(e, "Couldn't play that moment");
    }
  }

  endAudition(): void {
    if (!this.audit) return;
    window.clearTimeout(this.auditTimer);
    this.audit = "";
    this.engine?.stop();
    this.put({ auditioning: "" });
    this.replan();
  }

  async pullThread(id: string): Promise<void> {
    this.endAudition();
    try {
      const got = await OverprintService.PullThread(wire(this.doc), id, 1 + Math.floor(Math.random() * 100000));
      this.stop();
      this.commit(normalize(got.doc));
      this.put({ room: "press", solo: [], selection: null });
    } catch (e) {
      say(e, "Couldn't pull that thread");
    }
  }

  dismissResult(): void {
    this.put({ result: null });
  }

  async dispose(): Promise<void> {
    await this.save();
    this.gone = true;
    window.clearTimeout(this.planTimer);
    window.clearTimeout(this.auditTimer);
    this.offs.forEach((f) => f());
    this.previews?.dispose();
    this.previews = null;
    await this.engine?.dispose();
    this.engine = null;
  }

  /** For checks. */
  peek() {
    return { state: this.engine?.state() ?? null, levels: this.engine?.levels("master") ?? null, context: this.engine?.context?.state ?? "none" };
  }
}
