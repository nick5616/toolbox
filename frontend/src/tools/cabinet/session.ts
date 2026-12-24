/**
 * The running Cabinet: one live engine, a controller for every effect in the
 * rack, the sound going in, note pads, the take being recorded and the jobs.
 * The window reads the store; everything that makes noise happens here.
 */
import { grabLoose } from "@/blocks/loose-sounds";
import { createEffectController, SILENT, type EffectController } from "@/blocks/cabinet/controller";
import { effect } from "@/blocks/cabinet/registry";
import { createLiveEngine, type Engine } from "@/blocks/live-audio";
import type { Levels } from "@/blocks/live-audio/types";
import { toast } from "@/components";
import { CabinetService, JobStatus } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useJobs } from "@/state/jobs";
import { analyse, readFile, title, urlFor } from "./files";
import { addLevels, asLevels, envelope, type Envelope } from "./listen";
import { builtin, PAD_SEC, padPath, RATE } from "./loops";
import { buildPlan, filePos, LANE, stretch, TIMELINE_SEC, type FileSource, type Hit, type Slot } from "./plan";
import { firstState, MAX_SLOTS, newSlot, remembered, restore, useCabinet, type CabinetState, type Result } from "./store";

const SAVE_MS = 500;
const RESULTS = 6;

const say = (e: unknown, what: string) => toast({ title: `${what}: ${toAppError(e).message}`, tone: "danger" });

const builtinEnvs = new Map<string, Envelope>();
function envOf(path: string): Envelope | null {
  let e = builtinEnvs.get(path);
  if (!e) {
    const s = builtin(path);
    if (!s) return null;
    builtinEnvs.set(path, (e = envelope(s, RATE)));
  }
  return e;
}

function base64(data: Float32Array): string {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

interface Take {
  id: string;
  stop(): void;
  done: Promise<void>;
}

export class Session {
  private engine: Engine | null = null;
  private controllers = new Map<string, EffectController>();
  private hits: Hit[] = [];
  private fileEnv: Envelope | null = null;
  /** Where in the file Play picks up after a stop. */
  private rest = 0;
  private pending = false;
  private saveTimer = 0;
  private timer = 0;
  private take: Take | null = null;
  private starting: Promise<void> | null = null;
  private gone = false;
  private offs: Array<() => void> = [];
  private restored = false;
  /** The newest file asked for: a slower, earlier one must not replace it. */
  private opening = 0;

  private get state(): CabinetState {
    return useCabinet.getState();
  }
  private put(p: Partial<CabinetState>): void {
    useCabinet.setState(p);
  }

  /** Loads what you left, builds the sound and starts it. Safe to call twice. */
  start(): Promise<void> {
    this.starting ??= this.boot().catch((e: unknown) => {
      this.put({ busy: "", problem: toAppError(e).message });
    });
    return this.starting;
  }

  private async boot(): Promise<void> {
    this.put({ ...firstState(), busy: "Winding up" });
    try {
      const json = await CabinetService.LoadState();
      if (json) this.put(restore(json));
    } catch {
      // first run, or no app behind the window: the defaults will do
    }
    this.restored = true;
    this.offs.push(useCabinet.subscribe((s, p) => this.watch(s, p)));
    this.offs.push(useJobs.subscribe(() => this.follow()));
    const src = this.state.source;
    if (src.file) {
      try {
        this.fileEnv = (await readFile(src.file.path)).env;
        this.put({ read: this.state.read + 1 });
      } catch {
        toast({ title: `${src.file.name} is no longer there`, tone: "warn" });
        this.put({ source: { ...src, file: null, loop: null, recent: src.recent.filter((p) => p !== src.file!.path) } });
      }
    }
    const engine = await createLiveEngine();
    if (this.gone) return void engine.dispose();
    this.engine = engine;
    this.offs.push(engine.onError((m) => this.put({ problem: m })));
    await engine.load(this.plan(), urlFor);
    if (this.gone) return;
    this.put({ busy: "" });
    this.timer = window.setInterval(() => this.tick(), 250);
    const f = this.state.source.file;
    if (f) {
      this.play();
      if (!f.bpm) void this.listen(f.path);
    }
  }

  private plan() {
    const { source, slots, playing } = this.state;
    return buildPlan(source, slots, this.hits, !playing);
  }

  /** Sends the plan again soon (once, however many things changed). */
  private push(): void {
    if (this.pending || !this.engine) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      if (this.gone || !this.engine) return;
      this.engine.update(this.plan()).catch((e: unknown) => this.put({ problem: toAppError(e).message }));
    });
  }

  private watch(s: CabinetState, p: CabinetState): void {
    const shape = (x: CabinetState) => x.slots.map((k) => `${k.id}:${k.effect}`).join();
    if (shape(s) !== shape(p) || s.source !== p.source) this.push();
    if (s.source !== p.source || s.slots !== p.slots || s.active !== p.active || s.memory !== p.memory || s.plain !== p.plain || s.tail !== p.tail || s.results !== p.results) this.save();
  }

  private save(): void {
    if (!this.restored) return;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.saveNow(), SAVE_MS);
  }

  private saveNow(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    void Promise.resolve(CabinetService.SaveState(JSON.stringify(remembered(this.state)))).catch(() => {});
  }

  private tick(): void {
    const e = this.engine;
    if (!e) return;
    const running = e.context?.state === "running";
    const needsTouch = !running && this.state.playing;
    if (needsTouch !== this.state.needsTouch) this.put({ needsTouch });
    if (e.state().playing && e.state().sec > TIMELINE_SEC - 6) {
      this.hits = [];
      e.seek(0);
    }
    if (this.take && this.takeRate) this.put({ recording: this.takeFrames / this.takeRate });
  }

  /** Any touch on the window: browsers hold sound back until there is one. */
  wake(): void {
    const ctx = this.engine?.context;
    if (ctx && ctx.state === "suspended") void ctx.resume().then(() => this.put({ needsTouch: false }));
  }

  /** Plays your file from `from` seconds into it (default: where it stopped). */
  play(from = this.rest): void {
    const e = this.engine;
    if (!e || !this.state.source.file) return;
    const [a, b] = stretch(this.state.source);
    const at = from >= a && from < b - 0.05 ? from - a : 0;
    this.hits = [];
    this.put({ playing: true });
    e.stop();
    e.seek(at);
    this.push();
    // update() is queued before play(), so the source is there when it starts
    queueMicrotask(() => void e.play(at).catch((x: unknown) => this.put({ problem: toAppError(x).message })));
    this.wake();
  }

  stop(): void {
    this.rest = this.position();
    this.hits = [];
    this.put({ playing: false });
    this.engine?.stop();
    this.push();
  }

  /** Seconds into your file. */
  position(): number {
    const s = this.engine?.state();
    return this.state.playing && s ? filePos(this.state.source, s.sec) : this.rest;
  }

  /** Jumps to a place in your file; outside the repeating stretch, the stretch goes. */
  seek(to: number): void {
    const { source, playing } = this.state;
    if (!source.file) return;
    const x = Math.max(0, Math.min(source.file.seconds - 0.1, to));
    const [a, b] = stretch(source);
    if (source.loop && (x < a || x >= b)) this.put({ source: { ...source, loop: null } });
    this.rest = x;
    if (playing) this.play(x);
  }

  /** Repeats a stretch of your file (null: all of it), snapped to bars once they're known. */
  loop(range: [number, number] | null): void {
    const { source, playing } = this.state;
    const f = source.file;
    if (!f) return;
    let next: [number, number] | null = null;
    if (range) {
      let [a, b] = range[0] < range[1] ? range : [range[1], range[0]];
      const bar = f.bpm > 0 ? 240 / f.bpm : 0;
      if (bar > 0 && f.seconds > 2 * bar) {
        const snap = (x: number) => f.downbeat + Math.round((x - f.downbeat) / bar) * bar;
        a = snap(a);
        b = Math.max(a + bar, snap(b));
      }
      a = Math.max(0, a);
      b = Math.min(f.seconds, Math.max(b, a + 0.25));
      next = [a, b];
    }
    const at = this.position();
    this.put({ source: { ...source, loop: next } });
    this.rest = next && (at < next[0] || at >= next[1]) ? next[0] : at;
    if (playing) this.play(this.rest);
  }

  toggle(): void {
    if (this.state.needsTouch) return this.wake();
    if (this.state.playing) this.stop();
    else this.play();
  }

  /** Strikes a note pad: a clip just ahead of the playhead. */
  hit(note: number): void {
    const e = this.engine;
    if (!e) return;
    this.wake();
    if (!e.state().playing) void e.play();
    const s = e.state();
    const at = s.sec + s.latency + 0.05;
    this.hits = [...this.hits.filter((h) => h.at + PAD_SEC > s.sec - 1), { note, at }];
    this.push();
  }

  // ---------- controllers ----------

  private input(): Levels {
    const e = this.engine;
    if (!e) return SILENT;
    const s = e.state();
    if (!s.playing) return SILENT;
    const v = [0, 0, 0, 0];
    const { source, playing } = this.state;
    if (playing && source.file && this.fileEnv) addLevels(v, this.fileEnv, filePos(source, s.sec));
    for (const h of this.hits) {
      const env = envOf(padPath(h.note));
      if (env) addLevels(v, env, s.sec - h.at);
    }
    return asLevels(v);
  }

  controller(slot: Slot): EffectController {
    let c = this.controllers.get(slot.id);
    if (c && c.effect.id === slot.effect) return c;
    const def = effect(slot.effect)!;
    const id = slot.id;
    c = createEffectController(def, slot, {
      send: (control, value) => this.engine?.set(LANE, control.startsWith("!") ? `${id}${control}` : `${id}.${control}`, value),
      levels: () => ({ in: this.input(), out: this.engine?.levels(LANE) ?? SILENT }),
      meters: () => this.engine?.meters(id) ?? null,
      clock: () => {
        const s = this.engine?.state();
        return s ? { t: s.sec, playing: s.playing, beat: s.beat, bpm: s.bpm || 120 } : { t: 0, playing: false, beat: 0, bpm: 120 };
      },
      changed: (v, gesture) => {
        // mid-drag the store is left alone: nothing needs to re-render
        if (!gesture) return;
        const slots = this.state.slots;
        const was = slots.find((s) => s.id === id);
        if (!was || (was.params === v.params && was.off === v.off && was.preset === v.preset && was.seed === v.seed)) return;
        this.put({
          slots: slots.map((s) => (s.id === id ? { ...s, params: v.params, preset: v.preset, seed: v.seed, off: v.off } : s)),
          memory: { ...this.state.memory, [was.effect]: { preset: v.preset, params: v.params, seed: v.seed } },
        });
      },
    });
    this.controllers.set(slot.id, c);
    return c;
  }

  // ---------- the rack ----------

  /** Puts an effect in the active place (the shelf's ordinary click). */
  choose(effectId: string): void {
    const { slots, active, memory } = this.state;
    const there = slots.find((s) => s.effect === effectId);
    if (there) return this.put({ active: there.id });
    const next = newSlot(effectId, memory[effectId]);
    this.structure(slots.map((s) => (s.id === active ? next : s)), next.id);
  }

  /** Stacks an effect after the others. */
  stack(effectId: string): void {
    const { slots, memory } = this.state;
    if (slots.length >= MAX_SLOTS) return void toast({ title: `A rack holds ${MAX_SLOTS} effects`, tone: "warn" });
    const next = newSlot(effectId, memory[effectId]);
    this.structure([...slots, next], next.id);
  }

  remove(id: string): void {
    const { slots, active } = this.state;
    if (slots.length < 2) return;
    const at = slots.findIndex((s) => s.id === id);
    const rest = slots.filter((s) => s.id !== id);
    this.structure(rest, active === id ? rest[Math.min(at, rest.length - 1)]!.id : active);
  }

  move(id: string, to: number): void {
    const slots = [...this.state.slots];
    const from = slots.findIndex((s) => s.id === id);
    if (from < 0 || to < 0 || to >= slots.length || from === to) return;
    slots.splice(to, 0, ...slots.splice(from, 1));
    this.structure(slots, id);
  }

  bypass(id: string): void {
    const s = this.state.slots.find((x) => x.id === id);
    if (s) this.controller(s).setOff(!s.off);
  }

  private past: Array<{ slots: Slot[]; active: string }> = [];
  private future: Array<{ slots: Slot[]; active: string }> = [];

  private structure(slots: Slot[], active: string, remember = true): void {
    if (remember) {
      this.past.push({ slots: this.state.slots, active: this.state.active });
      if (this.past.length > 50) this.past.shift();
      this.future = [];
    }
    const keep = new Set(slots.map((s) => s.id));
    for (const id of [...this.controllers.keys()]) if (!keep.has(id)) this.controllers.delete(id);
    this.put({ slots, active });
  }

  undoRack(redo = false): void {
    const step = (redo ? this.future : this.past).pop();
    if (!step) return;
    (redo ? this.past : this.future).push({ slots: this.state.slots, active: this.state.active });
    // knobs may differ from the controllers that are still around: start them afresh
    this.controllers.clear();
    this.structure(step.slots, step.active, false);
    this.push();
  }

  /** Replaces the whole rack (a saved one). */
  load(slots: Slot[]): void {
    if (!slots.length) return;
    this.controllers.clear();
    this.structure(slots, slots[0]!.id);
  }

  // ---------- sources ----------

  /** Takes your file out; only the pads are left. */
  clear(): void {
    this.opening++; // a file still being read is no longer wanted
    const { source } = this.state;
    this.stop();
    this.rest = 0;
    this.fileEnv = null;
    this.put({ source: { ...source, file: null, loop: null }, busy: "" });
    this.push();
  }

  async open(path: string): Promise<void> {
    const mine = ++this.opening;
    await this.start();
    this.put({ busy: `Reading ${title(path)}` });
    try {
      const { file, env } = await readFile(path);
      if (mine !== this.opening || this.gone) return;
      this.fileEnv = env;
      const recent = [path, ...this.state.source.recent.filter((p) => p !== path)].slice(0, 8);
      this.rest = 0;
      this.put({ source: { file, loop: null, recent }, busy: "", read: this.state.read + 1 });
      this.play(0);
      void this.listen(path);
      void grabLoose([{ path }]);
    } catch (e) {
      if (mine !== this.opening) return;
      this.put({ busy: "" });
      toast({ title: "That file couldn't be read as sound", tone: "danger" });
      console.warn(e);
    }
  }

  /** It already plays; the beat, key and chords fall into place when they're heard. */
  private async listen(path: string): Promise<void> {
    let heard: Pick<FileSource, "bpm" | "downbeat" | "key" | "chords">;
    try {
      heard = await analyse(path);
    } catch (e) {
      say(e, "Couldn't find its beat, so it plays at 120");
      return;
    }
    const { source } = this.state;
    if (this.gone || source.file?.path !== path) return;
    const at = this.position();
    this.put({ source: { ...source, file: { ...source.file, ...heard } } });
    // the plan's chords and tempo changed: send it, staying where we are
    this.rest = at;
    this.push();
  }

  /** How loud your file is over its length, 0..1, in `n` steps (the overview strip). */
  overview(n: number): Float32Array {
    const out = new Float32Array(n);
    const env = this.fileEnv;
    if (!env) return out;
    const frames = env.data.length / 4;
    for (let i = 0; i < n; i++) {
      const to = Math.max(Math.floor((i * frames) / n) + 1, Math.floor(((i + 1) * frames) / n));
      let m = 0;
      for (let k = Math.floor((i * frames) / n); k < to && k < frames; k++) m = Math.max(m, env.data[k * 4]!);
      out[i] = m;
    }
    return out;
  }

  // ---------- recording and rendering ----------

  private takeFrames = 0;
  private takeRate = 0;

  async record(): Promise<void> {
    const e = this.engine;
    if (!e) return;
    if (this.take) return this.finishTake();
    this.wake();
    if (!this.state.playing) this.play();
    const rate = e.context?.sampleRate ?? RATE;
    try {
      const id = await CabinetService.RecordStart(rate);
      let held: Float32Array[] = [];
      let heldFrames = 0;
      let chain: Promise<unknown> = Promise.resolve();
      let ended = () => {};
      const done = new Promise<void>((r) => (ended = r));
      const flush = () => {
        if (!heldFrames) return;
        const all = new Float32Array(heldFrames * 2);
        let at = 0;
        for (const h of held) {
          all.set(h, at);
          at += h.length;
        }
        held = [];
        heldFrames = 0;
        chain = chain.then(() => CabinetService.RecordChunk(id, base64(all)));
      };
      this.takeFrames = 0;
      this.takeRate = rate;
      const stop = e.capture({
        data: (frames) => {
          held.push(frames.slice());
          heldFrames += frames.length / 2;
          this.takeFrames += frames.length / 2;
          if (heldFrames >= rate / 2) flush();
        },
        end: () => {
          flush();
          chain.then(
            () => ended(),
            (x: unknown) => {
              say(x, "Part of the take was lost");
              ended();
            },
          );
        },
      });
      this.take = { id, stop, done };
      this.put({ recording: 0 });
    } catch (x) {
      say(x, "Couldn't start recording");
    }
  }

  private async finishTake(): Promise<void> {
    const t = this.take;
    if (!t) return;
    this.take = null;
    t.stop();
    await t.done;
    this.put({ recording: null });
    const { slots } = this.state;
    const name = slots.map((s) => effect(s.effect)?.name ?? s.effect).join(" + ");
    try {
      const out = await CabinetService.RecordStop(t.id, name);
      this.addResult({ path: out.path, outputId: out.id, label: "Recording" });
    } catch (x) {
      say(x, "Couldn't save the recording");
    }
  }

  private addResult(r: Result): void {
    this.put({ results: [r, ...this.state.results.filter((x) => x.path !== r.path)].slice(0, RESULTS) });
  }

  dismiss(path: string): void {
    this.put({ results: this.state.results.filter((r) => r.path !== path) });
  }

  /** Runs the whole file through the rack, off line, at full quality. */
  async render(): Promise<void> {
    const { source, slots, tail } = this.state;
    if (!source.file) return;
    const live = slots.filter((s) => !s.off);
    if (!live.length) return void toast({ title: "Every effect is asleep: wake one first", tone: "warn" });
    try {
      const jobs = await CabinetService.Enqueue([source.file.path], {
        effect: live[0]!.effect,
        preset: "",
        params: {},
        curvesJson: "",
        seed: live[0]!.seed,
        tail,
        name: `${source.file.name} ({effect})`,
        rack: live.map((s) => ({ ...s })),
        tempoBpm: source.file.bpm,
        chords: source.file.chords,
      });
      this.put({ jobs: [...this.state.jobs, ...(jobs ?? []).map((j) => j.id)] });
    } catch (x) {
      say(x, "Couldn't run the file through");
    }
  }

  private follow(): void {
    const { jobs } = this.state;
    if (!jobs.length) return;
    const byId = useJobs.getState().byId;
    const left = jobs.filter((id) => {
      const j = byId[id];
      if (!j || j.status === JobStatus.JobQueued || j.status === JobStatus.JobRunning) return true;
      for (const o of j.outputs) this.addResult({ path: o.path, outputId: o.id, label: "Through the cabinet" });
      return false;
    });
    if (left.length !== jobs.length) this.put({ jobs: left });
  }

  /** The window is closing. */
  async dispose(): Promise<void> {
    if (this.take) await this.finishTake();
    this.gone = true;
    window.clearInterval(this.timer);
    this.offs.forEach((f) => f());
    if (this.saveTimer) this.saveNow();
    await this.engine?.dispose();
    this.engine = null;
  }

  /** For checks: where the engine is. */
  peek() {
    return { state: this.engine?.state() ?? null, levels: this.engine?.levels(LANE) ?? null, context: this.engine?.context?.state ?? "none" };
  }
}
