/**
 * BoardCore: the one mixer (types.ts). Plain TypeScript; a function of (plan,
 * events, seed) and nothing else.
 *
 * It renders in segments that never cross a multiple of 128 frames, an event, a
 * loop's end or an insert's window edge, into its own buffers, and hands them
 * out in whatever chunk sizes it is asked for. So live (128 at a time) and
 * offline (anything) are the same samples.
 *
 * Times: `SoundPlan.events[].sec` and logged `session` count output time from
 * the start (it never jumps). Clips, curves, windows, chords and `setAt` are in
 * timeline time, which jumps, loops and tempo move around in. Without
 * transport moves the two are the same.
 */
import { Limiter } from "../dsp/lib/limiter";
import { EnvelopeFollower } from "../dsp/lib/envelope";
import { Svf } from "../dsp/lib/filters";
import { Ramp, clamp, dbToGain, gainToDb } from "../dsp/lib/math";
import { BLOCK, Insert, stereo } from "./insert";
import { History, LEVEL_FIELDS, Meter, levelsFrom } from "./levels";
import { addClip, makeClip, type Clip } from "./sources";
import type { Levels, LoggedEvent, PcmBuffer, SoundChord, SoundPlan, StereoBlock } from "./types";

/** Transport crossfade (jumps, loop wraps, clip swaps). */
const XFADE_SEC = 0.005;
const DEFAULT_GLIDE = 0.01;
const SAFETY_CEILING = dbToGain(-0.5);

export interface CoreOptions {
  /** Adds the always-on output limiter (live, and renders that must match it). */
  safety?: boolean;
  /** Called for every control change made with set/setAt/play/stop, as applied. */
  onLog?: (e: LoggedEvent) => void;
}

/** A playhead: the master's, and one per side. */
class Transport {
  pos = 0;
  rate = new Ramp(1);
  /** This side's own tempo ratio. */
  tempo = 1;
  loopStart = 0;
  loopLen = 0;
  ghostPos = 0;
  ghostLeft = 0;
  private dRate = 0;
  private rate0 = 1;

  /** Fixes the rate ramp for a segment and returns timeline frames advanced per output frame. */
  plan(n: number): void {
    this.rate0 = this.rate.value;
    const end = this.rate.skip(n);
    this.dRate = (end - this.rate0) / n;
  }
  /** Average speed over the segment planned. */
  speed(n: number): number {
    return this.rate0 + (this.dRate * (n + 1)) / 2;
  }
  jump(to: number, xf: number, audible: boolean): void {
    if (audible) this.ghostPos = this.pos;
    this.ghostLeft = audible ? xf : 0;
    this.pos = to;
  }
}

/** Gain, pan, mute and solo of a lane, a side or the master. */
class Strip {
  gain = new Ramp(1);
  pan = new Ramp(0);
  mute = new Ramp(1);
  solo = false;
  muted = false;
  l = 1;
  r = 1;
  advance(n: number): void {
    const g = this.gain.skip(n) * this.mute.skip(n);
    const p = this.pan.skip(n);
    this.l = p > 0 ? g * Math.cos((Math.min(1, p) * Math.PI) / 2) : g;
    this.r = p < 0 ? g * Math.cos((Math.min(1, -p) * Math.PI) / 2) : g;
    if (p >= 1) this.l = 0;
    if (p <= -1) this.r = 0;
  }
}

interface Duck {
  key: string;
  db: number;
  env: EnvelopeFollower;
  band: [Svf, Svf] | null;
  gain: number;
}

interface Lane {
  id: string;
  side: string;
  planGain: number;
  planPan: number;
  strip: Strip;
  soloGate: Ramp;
  clips: Clip[];
  oldClips: Clip[];
  groove: Groove;
  oldGroove: Groove;
  swap: number;
  inserts: Insert[];
  duck: Duck[];
  work: StereoBlock;
  /** Post-strip sound of this segment. */
  post: StereoBlock;
  /** The last 256 frames of post, for feedback aux routes. */
  ring: StereoBlock;
  meter: Meter;
  gl: number;
  gr: number;
  started: boolean;
}

/** Off slices `late` seconds late; slices are `slice` seconds from the timeline's start. */
interface Groove {
  late: number;
  slice: number;
}

/** A swing join ends this long before the attack it must not touch, and lasts this long. */
const JOIN_CLEAR = 0.005;
const JOIN_SEC = 0.012;

interface Queued {
  at: number; // frame (output queue) or timeline seconds
  target: string;
  control: string;
  value: number;
  glide: number;
  log: boolean;
}

const glideOf = (g: number | undefined): number => (g !== undefined && g > 0 ? g : DEFAULT_GLIDE);

/** How much of a swung part is heard late at timeline second `t`, 0..1. */
function held(g: Groove, t: number): number {
  const pair = 2 * g.slice;
  const x = t - Math.floor(t / pair + 1e-9) * pair;
  const down = (end: number) => clamp((x - (end - JOIN_CLEAR - JOIN_SEC)) / JOIN_SEC, 0, 1);
  return down(g.slice) - down(pair);
}

export class BoardCore {
  private readonly sr: number;
  private lanes: Lane[] = [];
  private order: Lane[] = [];
  private byId = new Map<string, Lane>();
  private masterInserts: Insert[] = [];
  private master = new Transport();
  private sides = { a: new Transport(), b: new Transport() };
  private strips = { a: new Strip(), b: new Strip(), master: new Strip() };
  private transports = [this.master, this.sides.a, this.sides.b] as const;
  /** Every insert, lanes' then master's (rebuilt with the plan). */
  private inserts: Insert[] = [];
  private xfade = new Ramp(0);
  private meterA: Meter;
  private meterB: Meter;
  private meterM: Meter;
  private limiter: Limiter | null;
  private plan: SoundPlan | null = null;
  private chords: SoundChord[] = [];
  private chord: readonly number[] = [];
  private bpm0 = 120;
  private dry = false;
  private applyMaster = true;

  private timed: Queued[] = []; // by output frame
  private marks: Queued[] = []; // by timeline seconds
  private now: Queued[] = [];

  /** Output frames rendered since play first started (the session clock). */
  frame = 0;
  playing = false;
  private started = false;
  private fade = new Ramp(1);
  private fadeGains = new Float32Array(BLOCK);
  private stopping = false;
  /** Where the playhead was when it last stopped. */
  private restAt = 0;

  private q = stereo();
  private qStems: StereoBlock[] = [];
  private qLen = 0;
  private qPos = 0;
  private sumA = stereo();
  private sumB = stereo();

  private ticks = 0;
  private tickFrames: number;
  private untilTick: number;
  /** Ids in the order their levels appear in `levelData`. */
  levelIds: string[] = [];
  levelData = new Float32Array(0);
  private histories = new Map<string, History>();

  constructor(
    sampleRate: number,
    private readonly opts: CoreOptions = {},
  ) {
    this.sr = sampleRate;
    this.meterA = new Meter(sampleRate);
    this.meterB = new Meter(sampleRate);
    this.meterM = new Meter(sampleRate);
    this.limiter = opts.safety ? new Limiter(sampleRate, 0.0015) : null;
    this.tickFrames = Math.round(sampleRate / 60);
    this.untilTick = this.tickFrames;
  }

  get sampleRate(): number {
    return this.sr;
  }
  /** Frames of delay the safety limiter adds. */
  get latency(): number {
    return this.limiter?.latency ?? 0;
  }
  /** Master timeline seconds. */
  get position(): number {
    return this.master.pos;
  }
  get tempo(): number {
    return this.master.rate.value;
  }
  get bpm(): number {
    return this.bpm0 * this.master.rate.value;
  }
  get beat(): number {
    return (this.master.pos * this.bpm0) / 60;
  }
  get tick(): number {
    return this.ticks;
  }

  // ---------- plan ----------

  /** Loads or replaces the plan. Lanes and inserts with the same id keep their state. */
  setPlan(plan: SoundPlan, buffers: ReadonlyMap<string, PcmBuffer>): void {
    const first = this.plan === null;
    const old = this.byId;
    this.plan = plan;
    this.dry = plan.dry;
    this.bpm0 = plan.tempoBpm > 0 ? plan.tempoBpm : 120;
    this.chords = [...(plan.chords ?? [])].sort((a, b) => a.sec - b.sec);
    this.applyMaster = !plan.stems && !plan.dry;

    const chain = (specs: SoundPlan["master"], kept: Insert[]): Insert[] => {
      if (this.dry) return [];
      const out: Insert[] = [];
      for (const s of specs ?? []) {
        let ins = kept.find((i) => i.blockId === s.id && i.def.id === s.device) ?? null;
        if (ins) ins.configure(s);
        else ins = Insert.create(s, this.sr, plan.seed);
        if (ins) {
          ins.blockId = s.id;
          out.push(ins);
        }
      }
      return out;
    };

    this.lanes = plan.lanes.map((l) => {
      const was = old.get(l.id);
      const clips: Clip[] = [];
      for (const c of l.clips ?? []) {
        const buf = buffers.get(c.buffer);
        if (buf && buf.frames > 0 && c.sec > 0) clips.push(makeClip(c, buf, plan.seconds));
      }
      const planGain = l.gainDb <= -60 ? 0 : dbToGain(l.gainDb);
      const lane: Lane = was ?? {
        id: l.id,
        side: l.side,
        planGain,
        planPan: l.pan,
        strip: new Strip(),
        soloGate: new Ramp(1),
        clips: [],
        oldClips: [],
        groove: { late: 0, slice: 0 },
        oldGroove: { late: 0, slice: 0 },
        swap: 0,
        inserts: [],
        duck: [],
        work: stereo(),
        post: stereo(),
        ring: stereo(256),
        meter: new Meter(this.sr),
        gl: 1,
        gr: 1,
        started: false,
      };
      if (was && this.playing) {
        lane.oldClips = was.clips;
        lane.oldGroove = was.groove;
        lane.swap = Math.round(XFADE_SEC * this.sr);
      }
      if (!was || planGain !== was.planGain) lane.strip.gain.jump(planGain);
      if (!was || l.pan !== was.planPan) lane.strip.pan.jump(clamp(l.pan, -1, 1));
      lane.planGain = planGain;
      lane.planPan = l.pan;
      lane.side = l.side;
      lane.clips = clips;
      const slice = l.swingSlice ?? 0;
      // whole frames, so a swung part is still read sample for sample
      lane.groove = { late: slice > 0 ? Math.round(clamp(l.swing ?? 0, 0, slice / 2) * this.sr) / this.sr : 0, slice };
      lane.inserts = chain(l.inserts, was?.inserts ?? []);
      lane.duck = this.dry
        ? []
        : (l.duck ?? []).map((d, i) => {
            const prev = was?.duck[i];
            let band: [Svf, Svf] | null = null;
            if (d.loHz > 0 || d.hiHz > 0) {
              const lo = Math.max(20, d.loHz);
              const hi = Math.max(lo * 1.1, d.hiHz || this.sr * 0.45);
              const f = Math.sqrt(lo * hi);
              const q = f / (hi - lo);
              band = [new Svf().set(this.sr, f, q), new Svf().set(this.sr, f, q)];
            }
            return { key: d.key, db: Math.abs(d.db), env: prev?.env ?? new EnvelopeFollower(this.sr, 0.005, 0.15), band, gain: prev?.gain ?? 1 };
          });
      return lane;
    });
    this.byId = new Map(this.lanes.map((l) => [l.id, l]));
    this.masterInserts = chain(plan.master, this.masterInserts);
    this.sortLanes();
    this.inserts = [...this.lanes.flatMap((l) => l.inserts), ...this.masterInserts];

    this.levelIds = [...this.lanes.map((l) => l.id), "a", "b", "master"];
    this.levelData = new Float32Array(this.levelIds.length * LEVEL_FIELDS);
    this.qStems = this.lanes.map((l) => this.qStems[this.levelIds.indexOf(l.id)] ?? stereo());

    this.timed = [];
    for (const e of plan.events ?? []) {
      const at = Math.round(e.sec * this.sr);
      if (first ? at >= 0 : at >= this.frame) this.insertSorted(this.timed, { at, target: e.target, control: e.control, value: e.value, glide: e.glide, log: false });
    }
  }

  /** Lanes that others hear (aux, duck keys) are processed first. */
  private sortLanes(): void {
    const seen = new Set<Lane>();
    const out: Lane[] = [];
    const visit = (l: Lane) => {
      if (seen.has(l)) return;
      seen.add(l);
      for (const i of l.inserts) for (const id of i.aux) { const d = this.byId.get(id); if (d) visit(d); }
      for (const k of l.duck) { const d = this.byId.get(k.key); if (d) visit(d); }
      out.push(l);
    };
    for (const l of this.lanes) visit(l);
    this.order = out;
  }

  // ---------- transport and controls ----------

  play(fromSec?: number): void {
    const to = fromSec ?? this.master.pos;
    this.started = true;
    // Anything that moved the playhead while stopped is logged, so a re-render follows.
    if (Math.abs(to - this.restAt) > 1e-6) this.queueNow("master", "jump", to, XFADE_SEC, true);
    this.queueNow("master", "play", 1, DEFAULT_GLIDE, true);
  }

  stop(): void {
    this.queueNow("master", "play", 0, DEFAULT_GLIDE, true);
  }

  /** Playing: a jump (logged). Stopped: just moves (the next play logs it). */
  seek(sec: number): void {
    if (this.playing) {
      this.queueNow("master", "jump", sec, XFADE_SEC, true);
      return;
    }
    const at = Math.max(0, sec);
    for (const t of this.transports) {
      t.jump(at, 0, false);
      if (t.loopLen > 0) t.loopStart = at;
    }
  }

  set(target: string, control: string, value: number, glide?: number): void {
    this.queueNow(target, control, value, glideOf(glide), true);
  }

  setAt(sec: number, target: string, control: string, value: number, glide?: number): void {
    const e: Queued = { at: sec, target, control, value, glide: glideOf(glide), log: true };
    this.insertSorted(this.marks, e);
  }

  private queueNow(target: string, control: string, value: number, glide: number, log: boolean): void {
    this.now.push({ at: 0, target, control, value, glide, log });
  }

  private insertSorted(list: Queued[], e: Queued): void {
    let i = list.length;
    while (i > 0 && list[i - 1]!.at > e.at) i--;
    list.splice(i, 0, e);
  }

  private masterTempo = 1;
  private soloGlide = 0;

  private retune(frames: number): void {
    const m = this.masterTempo;
    this.master.rate.to(m, frames);
    this.sides.a.rate.to(m * this.sides.a.tempo, frames);
    this.sides.b.rate.to(m * this.sides.b.tempo, frames);
  }
  private apply(e: Queued): void {
    const frames = Math.round(e.glide * this.sr);
    const { target, control, value } = e;
    if (!Number.isFinite(value)) return;
    const moving = this.playing;
    // Stopped, or at the very start, there is nothing to glide from.
    const glide = moving && this.frame > 0 ? frames : 0;
    if (e.log && this.opts.onLog) {
      this.opts.onLog({
        sec: this.master.pos,
        session: this.frame / this.sr,
        frame: this.frame,
        target,
        control,
        value,
        glide: e.glide,
      });
    }
    const side = target === "a" || target === "b" ? target : null;
    const lane = this.byId.get(target);
    const strip = side ? this.strips[side] : target === "master" ? this.strips.master : lane?.strip;
    switch (control) {
      case "gain":
        strip?.gain.to(value <= -60 ? 0 : dbToGain(Math.min(24, value)), glide);
        return;
      case "pan":
        strip?.pan.to(clamp(value, -1, 1), glide);
        return;
      case "mute":
        if (strip) {
          strip.muted = value >= 0.5;
          strip.mute.to(strip.muted ? 0 : 1, glide);
        }
        return;
      case "solo":
        if (strip) strip.solo = value >= 0.5;
        this.soloGlide = glide;
        return;
      case "xfade":
        this.xfade.to(clamp(value, -1, 1), glide);
        return;
      case "tempo": {
        const v = clamp(value, 0, 4);
        if (side) this.sides[side].tempo = v;
        else this.masterTempo = v;
        this.retune(glide);
        return;
      }
      case "jump": {
        const to = Math.max(0, value);
        const list = side ? [this.sides[side]] : [this.master, this.sides.a, this.sides.b];
        const xf = Math.round(XFADE_SEC * this.sr);
        for (const t of list) {
          t.jump(to, xf, moving && this.frame > 0);
          if (t.loopLen > 0) t.loopStart = to;
        }
        return;
      }
      case "loop": {
        const list = side ? [this.sides[side]] : [this.master, this.sides.a, this.sides.b];
        for (const t of list) {
          if (t.loopLen === 0) t.loopStart = t.pos;
          t.loopLen = value > 0 ? Math.max(0.01, value) : 0;
        }
        return;
      }
      case "play": {
        if (value >= 0.5) {
          // Whatever idled before the first play is forgotten, so a re-render (which starts here) matches.
          if (this.frame === 0) {
            for (const i of this.inserts) i.reset();
            this.limiter?.reset();
          }
          this.playing = true;
          this.stopping = false;
          if (this.frame === 0 && this.master.pos === 0) this.fade.jump(1);
          else {
            this.fade.jump(0);
            this.fade.to(1, Math.round(XFADE_SEC * this.sr));
          }
        } else if (this.playing) {
          this.stopping = true;
          this.fade.to(0, Math.max(1, frames));
        }
        return;
      }
    }
    const dot = Math.max(control.lastIndexOf("."), control.lastIndexOf("!"));
    if (dot <= 0) return;
    const id = control.slice(0, dot);
    const name = control[dot] === "!" ? control.slice(dot) : control.slice(dot + 1);
    // "*/<name>" turns every insert whose id ends in "/<name>": one hand on a
    // control that lives on each lane (Jam's Trade).
    if (id.startsWith("*/")) {
      const end = id.slice(1);
      for (const i of this.inserts) if (i.blockId.endsWith(end)) i.control(name, value, glide);
      return;
    }
    const own = target === "master" ? this.masterInserts : lane?.inserts;
    const ins = own?.find((i) => i.blockId === id) ?? this.find(id);
    ins?.control(name, value, glide);
  }
  private find(id: string): Insert | undefined {
    for (const i of this.inserts) if (i.blockId === id) return i;
    return undefined;
  }

  insert(id: string): Insert | undefined {
    return this.find(id);
  }

  // ---------- rendering ----------

  /**
   * Fills outL/outR with `n` frames; `stems` (one stereo pair per lane, in plan
   * order) gets each lane's post-strip sound.
   */
  process(outL: Float32Array, outR: Float32Array, n: number, stems?: ReadonlyArray<readonly [Float32Array, Float32Array]>): void {
    let done = 0;
    while (done < n) {
      if (this.qPos >= this.qLen) this.render();
      const k = Math.min(n - done, this.qLen - this.qPos);
      for (let i = 0; i < k; i++) {
        outL[done + i] = this.q.L[this.qPos + i]!;
        outR[done + i] = this.q.R[this.qPos + i]!;
      }
      if (stems) {
        for (let s = 0; s < stems.length; s++) {
          const src = this.qStems[s];
          const dst = stems[s]!;
          if (!src) continue;
          for (let i = 0; i < k; i++) {
            dst[0][done + i] = src.L[this.qPos + i]!;
            dst[1][done + i] = src.R[this.qPos + i]!;
          }
        }
      }
      this.qPos += k;
      done += k;
    }
  }

  /** Frames until a transport reaches `sec` (0 = it has). */
  private framesTo(t: Transport, sec: number): number {
    const rate = t.rate.value;
    if (sec <= t.pos + 1e-9) return 0;
    if (rate <= 1e-6) return BLOCK;
    return Math.ceil(((sec - t.pos) * this.sr) / rate - 1e-6);
  }

  /** Renders the next segment into the queue. */
  private render(): void {
    const sr = this.sr;
    // Due events, in order: live "now" ones, then the plan's, then timeline marks.
    for (let k = 0; k < this.now.length; k++) this.apply(this.now[k]!);
    this.now.length = 0;
    while (this.timed.length && this.timed[0]!.at <= this.frame) this.apply(this.timed.shift()!);
    while (this.playing && this.marks.length && this.framesTo(this.master, this.marks[0]!.at) === 0) this.apply(this.marks.shift()!);

    let n = BLOCK - (this.frame % BLOCK);
    if (this.timed.length) n = Math.min(n, this.timed[0]!.at - this.frame);
    const transports = this.transports;
    if (this.playing) {
      const xf = Math.round(XFADE_SEC * sr);
      for (const t of transports) {
        if (t.loopLen > 0) {
          let left = this.framesTo(t, t.loopStart + t.loopLen);
          if (left === 0) {
            t.jump(t.pos - t.loopLen, xf, true);
            left = this.framesTo(t, t.loopStart + t.loopLen);
          }
          if (left > 0) n = Math.min(n, left);
        }
        if (t.ghostLeft > 0) n = Math.min(n, t.ghostLeft);
      }
      // A clip change crossfades to exactly its end: overshooting it would tick.
      for (const l of this.lanes) if (l.swap > 0) n = Math.min(n, l.swap);
      if (this.marks.length) n = Math.min(n, Math.max(1, this.framesTo(this.master, this.marks[0]!.at)));
      for (const ins of this.inserts) {
        for (const edge of [ins.fromSec, ins.toSec]) {
          if (edge > 0) {
            const k = this.framesTo(this.master, edge);
            if (k > 0) n = Math.min(n, k);
          }
        }
      }
    }
    n = Math.max(1, n);

    const playing = this.playing;
    for (const t of transports) t.plan(n);
    const sec = this.master.pos;
    const masterSpeed = this.master.speed(n);
    const endSec = playing ? sec + (masterSpeed * n) / sr : sec;
    const beat = (sec * this.bpm0) / 60;
    const bpm = this.bpm0 * masterSpeed;
    this.updateChord(sec);
    const glide = Math.round(DEFAULT_GLIDE * sr);

    // Strips.
    let anySolo = this.strips.a.solo || this.strips.b.solo;
    for (const l of this.lanes) anySolo ||= l.strip.solo;
    const x = this.xfade.skip(n);
    this.strips.a.advance(n);
    this.strips.b.advance(n);
    this.strips.master.advance(n);

    // Stop: everything fades together, so stems still add up.
    const fading = this.stopping || this.fade.value !== 1;
    if (fading) for (let i = 0; i < n; i++) this.fadeGains[i] = this.fade.next();

    for (const lane of this.order) {
      const work = lane.work;
      work.L.fill(0, 0, n);
      work.R.fill(0, 0, n);
      const side = lane.side === "a" ? this.sides.a : lane.side === "b" ? this.sides.b : this.master;
      if (playing) this.sources(lane, side, n);
      for (const ins of lane.inserts) {
        for (let a = 0; a < ins.aux.length; a++) this.feedAux(ins.block.aux[a]!, ins.aux[a]!, lane, n);
        this.context(ins, sec, beat, bpm, playing);
        ins.process(work, n, sec, endSec, glide);
      }
      for (const d of lane.duck) this.duck(d, work, n);

      // Fader, crossfader, side and master.
      const want = !anySolo || lane.strip.solo || (lane.side === "a" && this.strips.a.solo) || (lane.side === "b" && this.strips.b.solo) ? 1 : 0;
      if (!lane.started) lane.soloGate.jump(want);
      else lane.soloGate.to(want, this.soloGlide || glide);
      lane.strip.advance(n);
      const open = lane.soloGate.skip(n);
      const s = lane.side === "a" ? this.strips.a : lane.side === "b" ? this.strips.b : null;
      const cross = lane.side === "a" ? (x <= 0 ? 1 : Math.cos((x * Math.PI) / 2)) : lane.side === "b" ? (x >= 0 ? 1 : Math.cos((x * Math.PI) / 2)) : 1;
      const k = open * (cross < 1e-9 ? 0 : cross);
      const gl = lane.strip.l * this.strips.master.l * (s ? s.l : 1) * k;
      const gr = lane.strip.r * this.strips.master.r * (s ? s.r : 1) * k;
      const gl0 = lane.started ? lane.gl : gl;
      const gr0 = lane.started ? lane.gr : gr;
      lane.started = true;
      lane.gl = gl;
      lane.gr = gr;
      const dl = (gl - gl0) / n;
      const dr = (gr - gr0) / n;
      for (let i = 0; i < n; i++) {
        lane.post.L[i] = work.L[i]! * (gl0 + dl * (i + 1));
        lane.post.R[i] = work.R[i]! * (gr0 + dr * (i + 1));
      }
      if (fading) {
        for (let i = 0; i < n; i++) {
          lane.post.L[i] = lane.post.L[i]! * this.fadeGains[i]!;
          lane.post.R[i] = lane.post.R[i]! * this.fadeGains[i]!;
        }
      }
      for (let i = 0; i < n; i++) {
        const at = (this.frame + i) & 255;
        lane.ring.L[at] = lane.post.L[i]!;
        lane.ring.R[at] = lane.post.R[i]!;
      }
    }

    // The mix is the exact float sum of the lanes, in plan order.
    const q = this.q;
    q.L.fill(0, 0, n);
    q.R.fill(0, 0, n);
    this.sumA.L.fill(0, 0, n);
    this.sumA.R.fill(0, 0, n);
    this.sumB.L.fill(0, 0, n);
    this.sumB.R.fill(0, 0, n);
    for (let j = 0; j < this.lanes.length; j++) {
      const lane = this.lanes[j]!;
      const stem = this.qStems[j]!;
      const sum = lane.side === "a" ? this.sumA : lane.side === "b" ? this.sumB : null;
      for (let i = 0; i < n; i++) {
        const l = lane.post.L[i]!;
        const r = lane.post.R[i]!;
        stem.L[i] = l;
        stem.R[i] = r;
        q.L[i] = q.L[i]! + l;
        q.R[i] = q.R[i]! + r;
        if (sum) {
          sum.L[i] = sum.L[i]! + l;
          sum.R[i] = sum.R[i]! + r;
        }
      }
      lane.meter.add(lane.post.L, lane.post.R, n);
    }
    this.meterA.add(this.sumA.L, this.sumA.R, n);
    this.meterB.add(this.sumB.L, this.sumB.R, n);

    if (this.applyMaster) {
      for (const ins of this.masterInserts) {
        for (let a = 0; a < ins.aux.length; a++) this.feedAux(ins.block.aux[a]!, ins.aux[a]!, null, n);
        this.context(ins, sec, beat, bpm, playing);
        ins.process(q, n, sec, endSec, glide);
      }
    }
    this.meterM.add(q.L, q.R, n);
    this.limiter?.process(q.L, q.R, q.L, q.R, n, SAFETY_CEILING);

    // Advance.
    if (playing) {
      for (const t of transports) {
        t.pos += (t.speed(n) * n) / sr;
        if (t.ghostLeft > 0) {
          t.ghostPos += (t.speed(n) * n) / sr;
          t.ghostLeft = Math.max(0, t.ghostLeft - n);
        }
      }
    }
    if (this.stopping && this.fade.value === 0) {
      this.stopping = false;
      this.playing = false;
      this.restAt = this.master.pos;
      this.fade.jump(1);
      // Curves take over again from here.
      for (const i of this.inserts) {
        i.release();
        i.reset();
      }
      for (const l of this.lanes) for (const d of l.duck) d.env.reset();
    }
    if (this.started) this.frame += n;
    this.qLen = n;
    this.qPos = 0;

    this.untilTick -= n;
    if (this.untilTick <= 0) {
      this.untilTick += this.tickFrames;
      this.takeLevels();
    }
  }

  private sources(lane: Lane, t: Transport, n: number): void {
    const sr = this.sr;
    const xf = Math.round(XFADE_SEC * sr);
    const dt = t.speed(n) / sr;
    const swapping = lane.swap > 0;
    if (t.ghostLeft > 0) {
      const w0 = 1 - t.ghostLeft / xf;
      this.addAll(lane.clips, lane.groove, lane.work, n, t.pos, dt, w0, 1 / xf);
      this.addAll(swapping ? lane.oldClips : lane.clips, swapping ? lane.oldGroove : lane.groove, lane.work, n, t.ghostPos, dt, 1 - w0, -1 / xf);
    } else if (swapping) {
      const w0 = 1 - lane.swap / xf;
      this.addAll(lane.clips, lane.groove, lane.work, n, t.pos, dt, w0, 1 / xf);
      this.addAll(lane.oldClips, lane.oldGroove, lane.work, n, t.pos, dt, 1 - w0, -1 / xf);
    } else {
      this.addAll(lane.clips, lane.groove, lane.work, n, t.pos, dt, 1, 0);
    }
    if (swapping) {
      lane.swap = Math.max(0, lane.swap - n);
      if (lane.swap === 0) lane.oldClips = [];
    }
  }

  private addAll(clips: Clip[], g: Groove, into: StereoBlock, n: number, pos: number, dt: number, w: number, dw: number): void {
    if (g.late <= 0) {
      for (const c of clips) addClip(c, into.L, into.R, 0, n, pos, dt, w, dw);
      return;
    }
    // Swing: the part is read `late` seconds behind through every off slice. It
    // falls back at the end of the slice before, whose tail is heard a little
    // longer, and catches up just before the next beat. No attack is ever
    // doubled, and the beats stay where they are.
    const from = held(g, pos);
    const to = held(g, pos + n * dt);
    const w1 = w + n * dw;
    for (const c of clips) {
      if (from < 1 || to < 1) addClip(c, into.L, into.R, 0, n, pos, dt, w * (1 - from), (w1 * (1 - to) - w * (1 - from)) / n);
      if (from > 0 || to > 0) addClip(c, into.L, into.R, 0, n, pos - g.late, dt, w * from, (w1 * to - w * from) / n);
    }
  }

  private feedAux(into: StereoBlock, id: string, self: Lane | null, n: number): void {
    const src = this.byId.get(id);
    if (!src) {
      into.L.fill(0, 0, n);
      into.R.fill(0, 0, n);
      return;
    }
    // Already processed this segment? Else (a loop of sends) read one block ago.
    if (!self || this.order.indexOf(src) < this.order.indexOf(self)) {
      into.L.set(src.post.L);
      into.R.set(src.post.R);
      return;
    }
    for (let i = 0; i < n; i++) {
      const at = (this.frame + i - BLOCK) & 255;
      into.L[i] = src.ring.L[at]!;
      into.R[i] = src.ring.R[at]!;
    }
  }

  private context(ins: Insert, sec: number, beat: number, bpm: number, playing: boolean): void {
    const b = ins.block;
    b.sec = sec;
    b.beat = beat;
    b.bpm = bpm;
    b.playing = playing;
    b.chord = this.chord;
  }

  private updateChord(sec: number): void {
    let notes: readonly number[] = [];
    for (const c of this.chords) {
      if (c.sec > sec + 1e-6) break;
      notes = c.notes;
    }
    this.chord = notes;
  }

  private duck(d: Duck, work: StereoBlock, n: number): void {
    const key = this.byId.get(d.key);
    if (!key) return;
    let env = 0;
    for (let i = 0; i < n; i++) env = d.env.tick(Math.max(Math.abs(key.post.L[i]!), Math.abs(key.post.R[i]!)));
    const loud = clamp((gainToDb(env) + 40) / 18, 0, 1);
    const g0 = d.gain;
    const g1 = loud === 0 ? 1 : dbToGain(-d.db * loud);
    d.gain = g1;
    const step = (g1 - g0) / n;
    const L = work.L;
    const R = work.R;
    if (d.band) {
      const [sl, sr] = d.band;
      for (let i = 0; i < n; i++) {
        const g = g0 + step * (i + 1);
        L[i] = sl.bell(L[i]!, g);
        R[i] = sr.bell(R[i]!, g);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const g = g0 + step * (i + 1);
        L[i] = L[i]! * g;
        R[i] = R[i]! * g;
      }
    }
  }

  // ---------- pictures ----------

  private takeLevels(): void {
    const d = this.levelData;
    this.lanes.forEach((l, i) => l.meter.take(d, i * LEVEL_FIELDS));
    const n = this.lanes.length;
    this.meterA.take(d, n * LEVEL_FIELDS);
    this.meterB.take(d, (n + 1) * LEVEL_FIELDS);
    this.meterM.take(d, (n + 2) * LEVEL_FIELDS);
    this.levelIds.forEach((id, i) => {
      let h = this.histories.get(id);
      if (!h) this.histories.set(id, (h = new History()));
      h.push(d[i * LEVEL_FIELDS + 1]!);
    });
    for (const ins of this.inserts) ins.dev.meter?.(ins.meter);
    this.ticks++;
  }

  levels(id: string): Levels {
    const i = this.levelIds.indexOf(id);
    return levelsFrom(this.levelData, i < 0 ? this.levelData.length : i * LEVEL_FIELDS);
  }

  /** The device's numbers, live array (null if there is no such insert). */
  meters(insertId: string): Float32Array | null {
    return this.find(insertId)?.meter ?? null;
  }

  /** Every insert's id and meter array, for the worklet's reports. */
  meterList(): Array<{ id: string; data: Float32Array }> {
    return this.inserts.map((i) => ({ id: i.blockId, data: i.meter }));
  }

  history(id: string, seconds: number): Float32Array {
    return (this.histories.get(id) ?? new History()).last(seconds);
  }

  /** How long this plan's effects can ring after the sources end, in seconds. */
  tailSec(): number {
    let lanes = 0;
    for (const l of this.lanes) lanes = Math.max(lanes, l.inserts.reduce((s, i) => s + i.def.tailSec, 0));
    const master = this.applyMaster ? this.masterInserts.reduce((s, i) => s + i.def.tailSec, 0) : 0;
    return Math.min(60, lanes + master);
  }

  /** Renders start playing from the top without logging. */
  startRender(): void {
    this.started = true;
    this.playing = true;
    this.fade.jump(1);
  }
}
