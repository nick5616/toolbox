/**
 * The running Horizon: one live engine, the plan it plays, sounds being heard
 * and grown, and the piece being saved. The window reads the store; everything
 * that makes noise or talks to Go happens here.
 */
import { grabLoose } from "@/blocks/loose-sounds";
import { createLiveEngine, type Engine } from "@/blocks/live-audio";
import type { SoundPlan } from "@/blocks/live-audio/types";
import { toast } from "@/components";
import { Arrange, ArrangeService, FilesService, HorizonService, JobStatus, MediaService } from "@/lib/api";
import { isOwn, hexOfSlot, slotOfHex } from "@/blocks/looks/ink/pigments";
import { toAppError } from "@/lib/errors";
import { bySong, chooseFolder, gather, loadSongFolders } from "@/lib/gather";
import { songName } from "@/lib/songName";
import { pickArt, songArt } from "@/lib/songArt";
import { useJobs, type JobView } from "@/state/jobs";
import { maybeOfferLinger } from "./ghosts/ghosts";
import { chained, onlyChains, turns, type LaneOf } from "./chains";
import { fillPlot, findJoins, keepPlot } from "./crossings/cross";
import { followExports } from "./follow";
import { isAudioPath } from "./files";
import { activePath, addParts, branchForStroke, emptyDoc, gathering, normDoc, normPart, firstSong, normPath, regrown, sameMusic, songBars, type Doc, type Part, type Point } from "./model";
import { knock, stopPreview } from "./preview";
import { ride } from "./level";
import { forks as waysFrom } from "./forks/source";
import { scoreOf, WHOLE_BARS } from "./score";
import { saveThumb } from "./pictures";
import { useHorizon, type HorizonState } from "./store";

export const PLAN_DELAY_MS = 70;
/** A knob is heard at once; the plan takes its new place after the hand rests. */
export const CHAIN_DELAY_MS = 200;
export const SAVE_DELAY_MS = 800;
export const THUMB_DELAY_MS = 2500;
export const GROW_MS = 2600;
const LISTEN_WAIT_MS = 120_000;

const say = (e: unknown, what: string) => toast({ title: `${what}: ${toAppError(e).message}`, tone: "danger" });

const active = (j: JobView) => j.status === JobStatus.JobQueued || j.status === JobStatus.JobRunning;

interface Watch {
  onDone(j: JobView): void;
  onProgress?(j: JobView): void;
}

export class Session {
  private engine: Engine | null = null;
  private starting: Promise<Engine> | null = null;
  private loaded = false;
  private plan: SoundPlan | null = null;
  /** The plan as Go laid it out, before the parts' chains go on. */
  private laid: { plan: SoundPlan; lanes: LaneOf[] } | null = null;
  private chainTimer = 0;
  private planTimer = 0;
  private planSeq = 0;
  private saveTimer = 0;
  private looked = new Set<string>();
  private painted = new Map<string, number>();
  private thumbTimer = 0;
  private saving: Promise<void> | null = null;
  private saved: Doc | null = null;
  private savedName = "";
  private watches = new Map<string, Watch>();
  private growingPaths = new Set<string>();
  private warping = false;
  /** Tempi whose stretching failed: not asked for again. */
  private warpRefused = new Set<number>();
  private offs: Array<() => void> = [];
  private ticker = 0;
  private gone = false;
  /** Which piece is on the table: what was asked for one never lands on another. */
  private piece = 0;
  private booting: Promise<void> | null = null;
  pendingPlay = false;
  /** A song being heard without being taken: what to plan instead, and the stretch that goes round. */
  private trial: { doc: Doc; from: number; to: number } | null = null;
  private back: { bar: number; playing: boolean } | null = null;
  private joinTimer = 0;
  private aheadTimer = 0;
  /** Sounds on their way to a plot: path → plot. */
  private forPlot = new Map<string, string>();
  private landing: { als: string; files: string[]; partOf: Record<number, string>; notes: string[] } | null = null;

  private get s(): HorizonState {
    return useHorizon.getState();
  }
  private put(p: Partial<HorizonState>): void {
    this.s.set(p);
  }

  // ---------- coming and going ----------

  start(): Promise<void> {
    this.booting ??= this.boot().catch((e: unknown) => {
      this.put({ ready: true, problem: toAppError(e).message });
    });
    return this.booting;
  }

  private async boot(): Promise<void> {
    this.offs.push(useHorizon.subscribe((s, p) => this.watch(s, p)));
    this.offs.push(useJobs.subscribe(() => this.follow()));
    this.ticker = window.setInterval(() => this.tick(), 100);
    if (this.s.ready && (this.s.doc.parts.length || this.s.arriving.length || this.s.doc.horizon.length)) {
      // the store outlived the window (it slept): carry on where it was
      this.saved = this.s.projectId ? this.s.doc : null;
      this.savedName = this.s.name;
      this.pickUp();
      void this.hearBodies();
      this.schedulePlan();
      return;
    }
    await loadSongFolders();
    const pieces = (await HorizonService.List()) ?? [];
    if (this.gone) return;
    const last = pieces[0];
    if (last) await this.openPiece(last.id, true);
    else this.put({ ready: true });
  }

  /** Jobs still running when the window went away are watched again. */
  private pickUp(): void {
    const waiting = this.s.arriving.map((a) => a.path);
    this.put({ arriving: [], growing: false });
    // asking again is cheap: what has been heard since is in the cache
    if (waiting.length) void this.listen(waiting);
    const jobs = this.s.jobs;
    if (!jobs.length) return;
    this.put({ jobs: [] });
    const byId = useJobs.getState().byId;
    followExports(
      this,
      jobs.flatMap((id) => byId[id] ?? []),
    );
  }

  /** Another piece is coming: nothing still on its way belongs to it. */
  private leave(): void {
    this.piece++;
    this.forPlot.clear();
    this.landing = null;
    this.put({ arriving: [] });
  }

  async openPiece(id: string, autoplay = false): Promise<void> {
    await this.flush();
    try {
      const doc = normDoc(await HorizonService.Get(id));
      const info = ((await HorizonService.List()) ?? []).find((p) => p.id === id);
      this.stop();
      this.leave();
      this.plan = null;
      this.laid = null;
      this.loaded = false;
      this.saved = doc;
      this.savedName = info?.name ?? "Untitled scroll";
      this.s.open(id, this.savedName, doc);
      this.put({ view: { from: -0.5, to: songBars(doc) + 0.5 }, overlay: null });
      if (doc.soundOff && !this.s.soundOff) this.put({ soundOff: true });
      await this.hearBodies();
      this.pendingPlay = autoplay && doc.parts.length > 0;
      this.schedulePlan();
      this.scheduleJoins();
    } catch (e) {
      say(e, "Couldn't open that piece");
      this.put({ ready: true });
    }
  }

  async newPiece(): Promise<void> {
    await this.flush();
    this.stop();
    this.leave();
    this.plan = null;
    this.laid = null;
    this.loaded = false;
    this.saved = null;
    this.s.open("", "Untitled scroll", emptyDoc());
    this.put({ view: { from: -0.5, to: 128.5 }, overlay: null, bodies: {} });
  }

  async dispose(): Promise<void> {
    await this.flush();
    this.gone = true;
    window.clearInterval(this.ticker);
    window.clearTimeout(this.planTimer);
    window.clearTimeout(this.thumbTimer);
    window.clearTimeout(this.joinTimer);
    window.clearTimeout(this.chainTimer);
    this.offs.forEach((f) => f());
    this.offs = [];
    stopPreview();
    await this.engine?.dispose();
    this.engine = null;
    this.put({ playing: false });
  }

  // ---------- watching the store ----------

  private watch(s: HorizonState, p: HorizonState): void {
    if (s.doc.parts !== p.doc.parts) void this.paint();
    if (s.doc !== p.doc || s.solo !== p.solo) {
      if (s.doc !== p.doc && !sameMusic(s.doc, p.doc) && onlyChains(p.doc, s.doc)) this.rechain(p.doc, s.doc);
      else if (s.doc === p.doc || !sameMusic(s.doc, p.doc)) {
        this.schedulePlan();
        this.scheduleJoins();
      }
    }
    if ((s.doc !== p.doc || s.name !== p.name) && !s.base) this.scheduleSave();
    if (s.soundOff !== p.soundOff) {
      if (s.soundOff) this.stop();
      if (s.doc.soundOff !== s.soundOff) queueMicrotask(() => useHorizon.setState((x) => ({ doc: { ...x.doc, soundOff: s.soundOff } })));
    }
    if (s.base === null && p.base !== null) this.scheduleSave();
  }

  private scheduleJoins(): void {
    window.clearTimeout(this.joinTimer);
    this.joinTimer = window.setTimeout(() => void findJoins(), 900);
  }

  /** What's in a folder. A piece grows from one song, so a folder of many asks which. */
  private async unfold(given: string[]): Promise<string[]> {
    const { paths, songs } = await gather(given, [...AUDIO_DOTS, ".als"]);
    if (songs < 2) return paths;
    this.put({ choosing: bySong(paths, (p) => songName(p).title) });
    return [];
  }

  // ---------- plots ----------

  /** Files dropped on the window, or on a plot of it. */
  async drop(given: string[], plot = ""): Promise<void> {
    const paths = await this.unfold(given);
    if (!paths.length) return;
    const jam = paths.find(isJamFile);
    if (jam) return this.openJam(jam);
    const sound = paths.find(isAudioPath);
    if (!plot || !sound || paths.some((p) => /\.als$/i.test(p))) return this.add(paths);
    // a crossing's plot is only offered until something lands on it
    const join = this.s.joins.find((j) => `cross-${j.bar}` === plot);
    if (join) keepPlot(join);
    const have = this.s.doc.parts.find((p) => p.path === sound);
    if (have) return this.fill(plot, have.id);
    this.forPlot.set(sound, plot);
    await this.add([sound]);
  }

  /** One of the piece's sounds grows in a plot. */
  fill(plot: string, partId: string): void {
    const part = this.s.doc.parts.find((p) => p.id === partId);
    const at = this.s.doc.plots.find((p) => p.id === plot);
    if (!part || !at) return;
    // a file as long as the song is a track's export: it reads at its own bar
    const whole = part.bars >= songBars(this.s.doc) - 4;
    this.s.edit((d) => fillPlot(d, plot, partId, whole));
    this.put({ grewAt: performance.now(), grewFrom: at.bar });
    knock(0.8);
    this.walk(Math.max(0, at.bar - 2));
  }

  async chooseFor(plot: string): Promise<void> {
    try {
      const got = (await FilesService.PickWith("A sound for this plot", AUDIO_DOTS, false)) ?? [];
      if (got.length) await this.drop(got, plot);
    } catch {
      // closing the chooser is not a mistake
    }
  }

  // ---------- saving ----------

  private scheduleSave(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), SAVE_DELAY_MS);
  }

  private dirty(): boolean {
    const { doc, name, projectId } = this.s;
    if (!projectId) return doc.parts.length > 0 || doc.horizon.length > 0;
    return doc !== this.saved || name !== this.savedName;
  }

  private async save(): Promise<void> {
    if (this.saving) {
      await this.saving;
    }
    if (!this.dirty()) return;
    const { doc, name, projectId } = this.s;
    // the thumbnail is the painting, which a chain doesn't change
    const samePicture = this.saved !== null && onlyChains(this.saved, doc);
    this.saving = (async () => {
      try {
        if (!projectId) {
          const info = await HorizonService.Create(name, doc);
          if (this.s.projectId === "") this.put({ projectId: info.id, name: info.name });
          this.saved = doc;
          this.savedName = info.name;
        } else {
          await HorizonService.Save(projectId, name, doc);
          this.saved = doc;
          this.savedName = name;
        }
        if (!samePicture) this.thumbSoon();
      } catch (e) {
        say(e, "Not saved");
      }
    })();
    await this.saving;
    this.saving = null;
  }

  /** Saves what is pending, now. */
  async flush(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    this.s.end();
    await this.save();
  }

  private thumbSoon(): void {
    window.clearTimeout(this.thumbTimer);
    this.thumbTimer = window.setTimeout(() => {
      const { projectId, doc, bodies } = this.s;
      if (projectId) void saveThumb(projectId, doc, bodies).catch(() => {});
    }, THUMB_DELAY_MS);
  }

  // ---------- sounds arriving ----------

  /** Parts of a song with album art are painted in its colours; a song's stems take turns through them. */
  private async paint(): Promise<void> {
    const songs = new Map<string, Part[]>();
    for (const x of this.s.doc.parts) {
      if (isOwn(x.color) || this.looked.has(x.id)) continue;
      this.looked.add(x.id);
      const song = songName(x.path).title;
      songs.set(song, [...(songs.get(song) ?? []), x]);
    }
    if (songs.size) {
      const list = [...songs.values()];
      const art = await songArt(list.map((parts) => parts.map((x) => x.path)));
      const taken = this.s.doc.parts.map((x) => x.color).filter(isOwn).map(hexOfSlot);
      const rank = (role: string) => (role === "music" || role === "full-mix" ? 0 : role.includes("vocal") ? 1 : role === "bass" ? 2 : 3);
      for (const [i, parts] of list.entries())
        for (const x of [...parts].sort((a, b) => rank(a.role) - rank(b.role))) {
          const c = pickArt(art[i] ?? [], taken);
          if (!c) break;
          taken.push(c);
          this.painted.set(x.id, slotOfHex(c));
        }
    }
    const waits = (d: Doc) => d.parts.some((x) => !isOwn(x.color) && this.painted.has(x.id));
    if (!waits(this.s.doc)) return;
    // not a change of hers: nothing to undo
    const own = (d: Doc): Doc => (waits(d) ? { ...d, parts: d.parts.map((x) => (isOwn(x.color) ? x : { ...x, color: this.painted.get(x.id) ?? x.color })) } : d);
    this.put({ doc: own(this.s.doc), past: this.s.past.map(own) });
  }

  async hearBodies(): Promise<void> {
    const paths = this.s.doc.parts.map((p) => p.path);
    if (!paths.length) return;
    const got = await ArrangeService.Bodies(paths);
    this.put({ bodies: { ...this.s.bodies, ...(got as HorizonState["bodies"]) } });
    // a part whose cache was pruned is heard again, quietly
    const again = paths.filter((p) => got?.[p] && !got[p]?.prepared && !got[p]?.missing);
    if (again.length) await this.listen(again);
    this.schedulePlan();
  }

  /**
   * An Ableton set becomes land: its sounds are heard first (from the folder
   * dropped with it, or one beside it), then its clips are laid out. A set is a
   * whole piece, so it starts a new one.
   */
  private async readSet(als: string, beside: string[]): Promise<void> {
    this.put({ problem: "", notes: ["Reading the set…"] });
    try {
      const set = await HorizonService.ReadSet(als, beside);
      if (this.s.doc.parts.length || this.s.doc.horizon.length) await this.newPiece();
      this.put({ name: set.name, ready: true });
      const tracks = set.tracks ?? [];
      const files = [...new Set(tracks.map((t) => t.file).filter(Boolean))];
      this.landing = { als, files, partOf: Object.fromEntries(tracks.filter((t) => t.file).map((t) => [t.index, t.file])), notes: set.notes ?? [] };
      this.s.edit((d) => ({ ...d, tempoBpm: Math.round(set.tempo * 100) / 100 }));
      if (files.length) await this.add(files, { bpm: set.tempo });
      else await this.landSet();
    } catch (e) {
      this.landing = null;
      this.put({ notes: [] });
      say(e, "Couldn't read that set");
    }
  }

  private async landSet(): Promise<void> {
    const land = this.landing;
    if (!land) return;
    this.landing = null;
    const byPath = new Map(this.s.doc.parts.map((p) => [p.path, p.id]));
    const partOf: Record<number, string> = {};
    for (const [index, path] of Object.entries(land.partOf)) {
      const id = byPath.get(path);
      if (id) partOf[Number(index)] = id;
    }
    try {
      const doc = normDoc(await HorizonService.LandSet(this.s.doc, land.als, partOf));
      this.s.edit(() => doc);
      this.put({ notes: land.notes, grewAt: performance.now(), grewFrom: 0, view: { from: -0.5, to: songBars(doc) + 0.5 } });
      knock(1);
      if (doc.parts.length) this.walk(0);
    } catch (e) {
      say(e, "Couldn't lay that set out");
    }
  }

  /** A jam opens as a new piece, playing; the one on the table stays on the wall. */
  async openJam(path: string): Promise<void> {
    try {
      const jam = await HorizonService.FromJam(path);
      await this.newPiece();
      const doc = normDoc(jam.doc);
      this.pendingPlay = true;
      this.s.open("", jam.name, doc);
      this.put({ ready: true, view: { from: -0.5, to: songBars(doc) + 0.5 }, notes: jam.note ? [jam.note] : [], bar: 0 });
      await this.save();
      await this.hearBodies();
      this.schedulePlan();
    } catch (e) {
      say(e, "Couldn't open the jam");
    }
  }

  /** Files dropped, picked or handed over. */
  async add(given: string[], o: { quiet?: boolean; bpm?: number } = {}): Promise<void> {
    const paths = await this.unfold(given);
    const jam = paths.find(isJamFile);
    if (jam) return this.openJam(jam);
    const als = paths.find((p) => /\.als$/i.test(p));
    if (als) return this.readSet(als, paths.filter((p) => p !== als));
    const have = new Set([...this.s.doc.parts.map((p) => p.path), ...this.s.arriving.map((a) => a.path)]);
    const audio = paths.filter(isAudioPath);
    const fresh = [...new Set(audio.filter((p) => !have.has(p)))];
    if (!audio.length && paths.length && !o.quiet) toast({ title: "Horizon takes sound (or video with sound)", tone: "warn" });
    if (!fresh.length) return;
    // the first sounds start playing as soon as they're heard
    if (!this.s.doc.parts.length && gathering(this.s.doc)) this.pendingPlay = true;
    this.put({ ready: true });
    void grabLoose(fresh.map((path) => ({ path })));
    await this.listen(fresh, o.bpm);
  }

  /** bpm: what is already known about these files (0 = find out). */
  private async listen(paths: string[], bpm = 0): Promise<void> {
    const piece = this.piece;
    this.put({ arriving: [...this.s.arriving.filter((a) => !paths.includes(a.path)), ...paths.map((path) => ({ path, progress: 0, jobId: "" }))] });
    const drop = (list: string[]) => this.put({ arriving: this.s.arriving.filter((a) => !list.includes(a.path)) });
    try {
      const groups = bpm ? [paths] : ((await ArrangeService.Groups(paths)) ?? paths.map((p) => [p]));
      // one bad file never takes the rest with it: a group that is refused is asked for one by one
      const queue = groups.map((g) => (g ?? []).filter(Boolean)).filter((g) => g.length);
      for (let list = queue.shift(); list && piece === this.piece; list = queue.shift()) {
        try {
          await this.prepare(list, bpm);
        } catch (e) {
          if (list.length > 1) queue.unshift(...list.map((p) => [p]));
          else {
            drop(list);
            toast({ title: toAppError(e).message, tone: "danger" });
          }
        }
      }
      this.follow();
      // a set doesn't wait for a sound that was refused
      if (this.landing && !this.s.arriving.some((a) => this.landing?.files.includes(a.path))) await this.landSet();
    } catch (e) {
      drop(paths);
      this.put({ problem: toAppError(e).message });
    }
  }

  private async prepare(list: string[], bpm: number): Promise<void> {
    const piece = this.piece;
    const drop = (gone: string[]) => this.put({ arriving: this.s.arriving.filter((a) => !gone.includes(a.path)) });
    const jobs = (await ArrangeService.Prepare(
      list.map((path) => ({ path, role: "" as Arrange.Role, words: [] })),
      { bpm, group: list.length > 1, force: false },
    )) ?? [];
    for (const j of jobs) {
      useJobs.getState().upsert(j);
      const inputs = j.inputs ?? list;
      this.put({ arriving: this.s.arriving.map((a) => (inputs.includes(a.path) ? { ...a, jobId: j.id } : a)) });
      this.watches.set(j.id, {
        onProgress: (job) => this.put({ arriving: this.s.arriving.map((a) => (inputs.includes(a.path) ? { ...a, progress: job.progress } : a)) }),
        onDone: (job) => {
          if (piece !== this.piece) return;
          if (job.status === JobStatus.JobDone) void this.arrived(inputs);
          else {
            drop(inputs);
            if (job.status === JobStatus.JobFailed) toast({ title: `Couldn't listen to ${inputs.map((p) => p.split(/[/\\]/).pop()).join(", ")}: ${job.error || "it didn't say why"}`, tone: "danger" });
            // a set doesn't wait for a sound that couldn't be heard
            if (this.landing && !this.s.arriving.some((a) => this.landing?.files.includes(a.path))) void this.landSet();
          }
        },
      });
    }
  }

  private async arrived(paths: string[]): Promise<void> {
    const piece = this.piece;
    try {
      const heard = (await HorizonService.Hear(paths)) ?? [];
      const bodies = await ArrangeService.Bodies(paths);
      if (piece !== this.piece) return;
      this.put({ bodies: { ...this.s.bodies, ...(bodies as HorizonState["bodies"]) }, arriving: this.s.arriving.filter((a) => !paths.includes(a.path)) });
      // now that they are heard, the level is known
      this.schedulePlan();
      const parts = heard.filter((h) => h.prepared).map((h) => normPart(h.part));
      const bad = heard.filter((h) => h.problem);
      if (bad.length) this.put({ notes: bad.map((h) => `${h.part.name}: ${PROBLEMS[h.problem] ?? h.problem}`) });
      const before = this.s.doc;
      const forPlots = paths.filter((x) => this.forPlot.has(x));
      const sketch = !gathering(before) && before.parts.length === 0 && !forPlots.length;
      this.s.edit((d) => {
        // a moved file that was relinked keeps its place
        return addParts(d, parts);
      });
      for (const path of forPlots) {
        const plot = this.forPlot.get(path) ?? "";
        this.forPlot.delete(path);
        const part = this.s.doc.parts.find((x) => x.path === path);
        if (part) this.fill(plot, part.id);
      }
      if (forPlots.length) return;
      if (this.landing) {
        // every sound of the set that could be heard is in
        if (!this.s.arriving.some((a) => this.landing?.files.includes(a.path))) await this.landSet();
        return;
      }
      const songs = before.parts.length === 0 && this.s.doc.parts.some((x) => x.bars >= WHOLE_BARS);
      if (sketch) await this.grow(this.s.doc.horizon);
      else if (songs && gathering(this.s.doc)) await this.startSong();
      else if (!gathering(before) && this.s.doc.parts.length > before.parts.length) {
        this.put({ notes: ["New sounds wait in the tray. Grow again to bring them in."] });
      }
    } catch (e) {
      say(e, "Couldn't take those in");
      this.put({ arriving: this.s.arriving.filter((a) => !paths.includes(a.path)) });
    }
  }

  /** Whole songs don't loop on the table: sixteen good bars, then where to next. */
  private async startSong(): Promise<void> {
    const piece = this.piece;
    let doc: Doc;
    // Go answers with a whole piece: sounds that arrived while it was thinking
    // would be lost with the one it was given, so it is asked again.
    for (;;) {
      const asked = this.s.doc;
      doc = normDoc(await HorizonService.Start(asked));
      if (piece !== this.piece || !gathering(this.s.doc)) return;
      if (this.s.doc.parts === asked.parts) break;
    }
    this.s.edit(() => doc);
    this.put({ view: { from: -0.5, to: songBars(doc) + 0.5 }, bar: 0, grewAt: performance.now(), grewFrom: 0 });
    this.pendingPlay = true;
    this.schedulePlan();
  }

  async choose(): Promise<void> {
    try {
      await this.add((await FilesService.PickWith("Choose sounds, or an Ableton set", [...AUDIO_DOTS, ".als"], true)) ?? []);
    } catch {
      // closing the chooser is not a mistake
    }
  }

  async chooseFolder(): Promise<void> {
    const dir = await chooseFolder("Add a folder of sounds or stems");
    if (dir) await this.add([dir]);
  }

  async relink(partId: string): Promise<void> {
    const part = this.s.doc.parts.find((p) => p.id === partId);
    if (!part) return;
    let path = "";
    try {
      path = ((await FilesService.PickWith(`Where is ${part.name} now?`, AUDIO_DOTS, false)) ?? [])[0] ?? "";
    } catch {
      return;
    }
    if (!path) return;
    this.s.edit((d) => ({ ...d, parts: d.parts.map((p) => (p.id === partId ? { ...p, path } : p)) }));
    await this.hearBodies();
  }

  // ---------- jobs ----------

  private follow(): void {
    const byId = useJobs.getState().byId;
    for (const [id, w] of this.watches) {
      const j = byId[id];
      if (!j) continue;
      if (active(j)) w.onProgress?.(j);
      else {
        this.watches.delete(id);
        w.onDone(j);
      }
    }
  }

  watchJob(id: string, w: Watch): void {
    this.watches.set(id, w);
    this.follow();
  }

  // ---------- the stroke and the land ----------

  /** A horizon was drawn: grow the land under it. One undo takes it back. */
  async grow(points: Point[], seed?: number): Promise<void> {
    if (this.s.growing || points.length < 2) return;
    this.put({ growing: true, redraw: false });
    // a horizon drawn while sounds are still being heard waits for them
    for (let waited = 0; this.s.arriving.length && waited < LISTEN_WAIT_MS && !this.gone; waited += 200) await new Promise((r) => setTimeout(r, 200));
    this.s.begin();
    const first = gathering(this.s.doc);
    try {
      this.s.edit((d) => ({ ...branchForStroke(d), horizon: fitSong(points, d.tempoBpm) }));
      const doc = this.s.doc;
      const next = seed ?? (activePath(doc).seed || doc.seed) + 1;
      const res = await HorizonService.Grow(doc, doc.activeId, next);
      const path = normPath(res.path);
      this.s.edit((d) => ({
        ...d,
        seed: next,
        paths: d.paths.map((p) => (p.id === path.id ? path : p)),
        plots: regrown(d.plots, res.plots ?? [], path.bars),
        pin: res.pin ? { ...res.pin, parts: res.pin.parts ?? [] } : null,
      }));
      this.put({ notes: res.notes ?? [], grewAt: performance.now(), grewFrom: 0, view: { from: -0.5, to: (path.bars || songBars(this.s.doc)) + 0.5 }, sel: null });
      knock(0.9);
      this.s.end();
      if (first && path.blocks.length) this.put({ moment: firstSong(path.bars || songBars(this.s.doc), this.s.doc.tempoBpm) });
      window.setTimeout(() => void maybeOfferLinger(), GROW_MS);
    } catch (e) {
      this.s.cancel();
      say(e, "Nothing grew");
    } finally {
      this.put({ growing: false });
    }
  }

  // ---------- the plan and the transport ----------

  private schedulePlan(): void {
    window.clearTimeout(this.planTimer);
    this.planTimer = window.setTimeout(() => void this.replan(), PLAN_DELAY_MS);
  }

  private ensureEngine(): Promise<Engine> {
    this.starting ??= createLiveEngine().then((e) => {
      this.engine = e;
      this.offs.push(e.onError((m) => this.put({ problem: m })));
      return e;
    });
    return this.starting;
  }

  private async replan(): Promise<void> {
    const seq = ++this.planSeq;
    const { solo, bodies } = this.s;
    const trial = this.trial;
    const doc = trial?.doc ?? this.s.doc;
    // not everyone has been looked for yet: hearBodies plans again when they have
    if (doc.parts.some((p) => !bodies[p.path])) return;
    // a sound whose file has gone stays in the piece and out of the music
    const score = playable(scoreOf(doc, solo), new Set(doc.parts.filter((p) => bodies[p.path]?.missing).map((p) => p.id)));
    if (!score.blocks?.length) {
      if (this.plan) this.stop();
      this.plan = null;
      this.laid = null;
      this.loaded = false;
      return;
    }
    try {
      const [res, level] = await Promise.all([ArrangeService.Plan(score, false), HorizonService.Level({ ...doc, activeId: doc.activeId })]);
      if (seq !== this.planSeq || this.gone) return;
      const plan = res.plan as unknown as SoundPlan;
      plan.lanes ??= [];
      for (const l of plan.lanes) l.duck ??= [];
      soften(plan);
      ride(plan, level ?? [], 240 / (score.tempoBpm || 120));
      this.laid = { plan, lanes: res.lanes ?? [] };
      // chains come from the piece as it is now: a knob may have moved meanwhile
      this.plan = chained(plan, this.laid.lanes, (this.trial?.doc ?? this.s.doc).parts);
      const heard = this.plan;
      if (!trial) this.prepareWays();
      void this.growStages(res.missing ?? []);
      void this.stretch(score);
      const engine = await this.ensureEngine();
      if (seq !== this.planSeq || this.gone) return;
      if (!this.loaded) {
        this.loaded = true;
        await engine.load(heard, (p) => MediaService.URLFor(p) as Promise<string>);
      } else await engine.update(heard);
      if (this.s.problem) this.put({ problem: "" });
      this.loop();
      if (trial && this.trial === trial) {
        await this.play(trial.from);
      } else if (this.pendingPlay) {
        this.pendingPlay = false;
        await this.play(0);
      }
    } catch (e) {
      this.loaded = false;
      this.put({ problem: toAppError(e).message });
    }
  }

  /** Only chains changed: what is playing takes them at once. */
  private rechain(was: Doc, now: Doc): void {
    if (this.trial) return;
    const { turns: knobs, knobsOnly } = turns(was.parts, now.parts);
    for (const k of knobs) for (const l of this.laid?.lanes ?? []) if (l.source === k.part) this.engine?.set(l.id, k.control, k.value);
    window.clearTimeout(this.chainTimer);
    const put = () => {
      if (!this.laid) return;
      this.plan = chained(this.laid.plan, this.laid.lanes, this.heardDoc.parts);
      if (this.engine && this.loaded) void this.engine.update(this.plan).catch((e: unknown) => this.put({ problem: toAppError(e).message }));
    };
    if (knobsOnly) this.chainTimer = window.setTimeout(put, CHAIN_DELAY_MS);
    else put();
  }

  /** Bloom stages the plan wants and doesn't have yet: grown once, then heard. */
  private async growStages(paths: string[]): Promise<void> {
    const want = paths.filter((p) => !this.growingPaths.has(p));
    if (!want.length) return;
    want.forEach((p) => this.growingPaths.add(p));
    const roles = new Map(this.s.doc.parts.map((p) => [p.path, p.role]));
    try {
      const jobs = (await ArrangeService.Bloom(want.map((path) => ({ path, role: roles.get(path) ?? ("" as Arrange.Role), bpm: 0, firstMs: 0, seed: 0, variants: 0 })))) ?? [];
      for (const j of jobs) {
        useJobs.getState().upsert(j);
        this.watchJob(j.id, {
          onDone: (job) => {
            if (job.status === JobStatus.JobDone) this.schedulePlan();
            else want.forEach((p) => this.growingPaths.delete(p));
          },
        });
      }
    } catch (e) {
      want.forEach((p) => this.growingPaths.delete(p));
      say(e, "Couldn't grow the Bloom stages");
    }
  }

  /** Sounds at another tempo or key are stretched once, then heard in their own pitch. */
  private async stretch(score: Arrange.Score): Promise<void> {
    if (this.warping || this.warpRefused.has(score.tempoBpm)) return;
    this.warping = true;
    const refused = (why: string) => {
      this.warping = false;
      this.warpRefused.add(score.tempoBpm);
      this.put({ notes: [`Some sounds play faster or slower than they were made: they couldn't be stretched (${why}).`] });
    };
    try {
      const jobs = (await ArrangeService.Warps(score)) ?? [];
      if (!jobs.length) {
        this.warping = false;
        return;
      }
      for (const j of jobs) {
        useJobs.getState().upsert(j);
        this.watchJob(j.id, {
          onDone: (job) => {
            if (job.status === JobStatus.JobDone) {
              this.warping = false;
              this.schedulePlan();
            } else if (job.status === JobStatus.JobFailed) refused(job.error || "it didn't say why");
            else this.warping = false;
          },
        });
      }
    } catch (e) {
      refused(toAppError(e).message);
    }
  }

  /** The ways on are made before anybody asks. */
  private prepareWays(): void {
    window.clearTimeout(this.aheadTimer);
    this.aheadTimer = window.setTimeout(() => {
      const d = this.s.doc;
      if (!gathering(d) && d.parts.length) void waysFrom(d, songBars(d), d.seed + 1).catch(() => {});
    }, 900);
  }

  /** The piece as it is being heard (a way on being tried, or the piece itself). */
  get heardDoc(): Doc {
    return this.trial?.doc ?? this.s.doc;
  }

  private barSec(): number {
    return 240 / (this.s.doc.tempoBpm || 120);
  }

  // ---------- hearing without taking ----------

  /** Plays another song from a bar, round and round to another, without changing the piece. */
  hear(doc: Doc, from: number, to: number): void {
    if (this.s.soundOff) return;
    this.back ??= { bar: this.barNow(), playing: this.s.playing };
    this.trial = { doc, from: Math.max(0, from), to };
    window.clearTimeout(this.planTimer);
    void this.replan();
  }

  /** Back to the piece. keep: carry on from where the trial is (it was taken). */
  unhear(keep = false): void {
    const back = this.back;
    if (!back) return;
    this.trial = null;
    this.back = null;
    if (!keep) {
      if (!back.playing) this.stop();
      this.put({ bar: back.bar });
      if (back.playing) this.engine?.seek(back.bar * this.barSec());
    }
    this.schedulePlan();
  }

  get hearing(): boolean {
    return this.trial !== null;
  }

  /** Gathering goes round; a song ends. */
  private loop(): void {
    this.engine?.set("master", "loop", !this.trial && gathering(this.s.doc) ? songBars(this.s.doc) * this.barSec() : 0);
  }

  async play(fromBar?: number): Promise<void> {
    if (this.s.soundOff) {
      toast({ title: "Sound is off", tone: "warn" });
      return;
    }
    stopPreview();
    if (!this.engine || !this.loaded) {
      this.pendingPlay = true;
      this.schedulePlan();
      return;
    }
    const at = Math.max(0, (fromBar ?? this.s.bar) * this.barSec());
    const going = this.s.playing;
    this.put({ playing: true, bar: at / this.barSec() });
    if (going) this.engine.seek(at);
    else await this.engine.play(at);
    this.loop();
  }

  stop(): void {
    this.engine?.stop();
    this.put({ playing: false });
  }

  toggle(): void {
    if (this.trial) return this.unhear();
    if (this.s.needsTouch) return this.wake();
    if (this.s.playing) this.stop();
    else void this.play();
  }

  /** Walk from a bar. */
  walk(bar: number): void {
    const to = Math.max(0, Math.min(songBars(this.s.doc) - 0.25, bar));
    this.put({ bar: to });
    if (this.s.playing) this.engine?.seek(to * this.barSec());
    else void this.play(to);
  }

  /** Browsers hold sound back until there's been a touch. */
  wake(): void {
    const ctx = this.engine?.context;
    if (ctx && ctx.state === "suspended") void ctx.resume().then(() => this.put({ needsTouch: false }));
  }

  /** The bar being heard now, for the picture. */
  barNow(): number {
    const e = this.engine;
    if (!e || !this.s.playing) return this.s.bar;
    return e.state().sec / this.barSec();
  }

  levels(laneFor: string): number {
    const lane = this.plan?.lanes.find((l) => l.id.split("/")[1]?.split("#")[0] === laneFor);
    return lane && this.engine ? this.engine.levels(lane.id).rms : 0;
  }

  get liveEngine(): Engine | null {
    return this.engine;
  }

  get livePlan(): SoundPlan | null {
    return this.plan;
  }

  private tick(): void {
    const e = this.engine;
    if (!e) return;
    const needsTouch = e.context?.state === "suspended" && this.s.playing;
    if (needsTouch !== this.s.needsTouch) this.put({ needsTouch });
    if (!this.s.playing) return;
    const bar = this.barNow();
    const trial = this.trial;
    if (trial) {
      if (bar >= trial.to) e.seek(trial.from * this.barSec());
      this.put({ bar });
      return;
    }
    const end = songBars(this.s.doc);
    // at the end it goes round its last bars until a way on is chosen
    if (!gathering(this.s.doc) && bar >= end - 0.06) {
      const to = Math.max(0, end - 8);
      e.seek(to * this.barSec());
      this.put({ bar: to, looping: true });
      return;
    }
    if (this.s.looping && bar < end - 8.5) this.put({ looping: false });
    this.put({ bar });
  }

  /** For checks. */
  peek() {
    return { state: this.engine?.state() ?? null, master: this.engine?.levels("master") ?? null, context: this.engine?.context?.state ?? "none", lanes: this.plan?.lanes.map((l) => l.id) ?? [], seconds: this.plan?.seconds ?? 0 };
  }
}

/**
 * A stroke across the whole silk at a slow tempo would be a five-minute song.
 * A song is four minutes at most (as many bars as the tempo has beats), so a
 * longer stroke is read more tightly.
 */
export function fitSong(points: Point[], tempoBpm: number): Point[] {
  const end = points.reduce((m, p) => Math.max(m, p.bar), 0);
  const most = Math.max(32, Math.floor((tempoBpm || 120) / 8) * 8);
  return end <= most ? points : points.map((p) => ({ ...p, bar: (p.bar * most) / end }));
}

/** The score without the sounds that aren't there. */
export function playable(score: Arrange.Score, gone: ReadonlySet<string>): Arrange.Score {
  if (!gone.size) return score;
  return { ...score, sources: (score.sources ?? []).filter((x) => !gone.has(x.id)), blocks: (score.blocks ?? []).filter((b) => !gone.has(b.source)) };
}

/**
 * A clip with no fade at all can come out as silence-forever in the live engine
 * (0/0 on the first or last sample). A tenth of a millisecond is inaudible.
 */
export function soften(plan: SoundPlan): void {
  for (const lane of plan.lanes) {
    for (const c of lane.clips ?? []) {
      c.fadeIn = Math.max(c.fadeIn, 1e-4);
      c.fadeOut = Math.max(c.fadeOut, 1e-4);
    }
  }
}

const isJamFile = (p: string): boolean => /(\.path| path( \(\d+\)| \d+)?)\.json$/i.test(p);

const AUDIO_DOTS = ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff", "wma", "mp4", "mov", "mkv", "webm"].map((x) => `.${x}`);

export const PROBLEMS: Record<string, string> = {
  "not-4-4": "isn't in four. It can be used for one-shots and textures only.",
  drifts: "changes tempo too much to loop. One-shots and textures only.",
  "no-beat": "has no beat to line up with.",
};
