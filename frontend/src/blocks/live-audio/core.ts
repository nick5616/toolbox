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
import { AUTO_SEC, AutoLane, deckId } from "./auto";
import { BLOCK, Insert, stereo } from "./insert";
import { History, LEVEL_FIELDS, Meter, levelsFrom } from "./levels";
import { addClip, makeClip, wantClip, type Clip, type Want } from "./sources";
import type { Levels, LoggedEvent, PcmBuffer, SoundChord, SoundPlan, StereoBlock } from "./types";

/** Controls that may name a deck no lane is on yet. */
const MOVES = new Set(["gain", "pan", "mute", "solo", "tempo", "jump", "loop"]);

/** After this long right down, a lane's devices sleep as well. */
const DOWN_SEC = 8;
/** How far ahead a silent lane is read. */
const QUIET_AHEAD_SEC = 6;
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
// The mixer's inner loops, each a small function of its own: inside `render`
// they were re-read from the objects on every frame, and that function is too
// big for the engine to keep compiled well.
function ramped(from: Float32Array, to: Float32Array, g: number, d: number, n: number): void {
  for (let i = 0; i < n; i++) to[i] = from[i]! * (g + d * (i + 1));
}
function times(x: Float32Array, by: Float32Array, n: number): void {
  for (let i = 0; i < n; i++) x[i] = x[i]! * by[i]!;
}
function added(from: Float32Array, to: Float32Array, n: number): void {
  for (let i = 0; i < n; i++) to[i] = to[i]! + from[i]!;
}
function copied(from: Float32Array, to: Float32Array, n: number): void {
  for (let i = 0; i < n; i++) to[i] = from[i]!;
}
function ringed(from: Float32Array, ring: Float32Array, frame: number, n: number): void {
  for (let i = 0; i < n; i++) ring[(frame + i) & 255] = from[i]!;
}

function unringed(ring: Float32Array, to: Float32Array, frame: number, n: number): void {
  for (let i = 0; i < n; i++) to[i] = ring[(frame + i - BLOCK) & 255]!;
}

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
  /** What it sounded like a block ago, for lanes processed before it. */
  late: StereoBlock;
  /** Its place in the processing order. */
  at: number;
  /** Right down, nothing listening: it adds nothing this block. */
  quiet: boolean;
  /** Frames it has been right down. */
  down: number;
  swap: number;
  inserts: Insert[];
  /** The order to take once the old one has faded out. */
  pending: Insert[] | null;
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
  /** What is done to it from outside its own strip (auto.ts). */
  auto: AutoLane;
  /** Another lane or device listens to it. */
  fed: boolean;
}

/** One deck: its own playhead, fader and chain. */
class Side {
  t = new Transport();
  strip = new Strip();
  inserts: Insert[] = [];
  pending: Insert[] | null = null;
  bus = stereo();
  meter: Meter;
  /** Lanes are on it in this plan. */
  used = false;
  constructor(sampleRate: number) {
    this.meter = new Meter(sampleRate);
  }
}

/** Off slices `late` seconds late; slices are `slice` seconds, counted from `from`. */
interface Groove {
  late: number;
  slice: number;
  from: number;
  /** Where the tempo changes: the groove from each `from` on. `late` is then the most of them. */
  parts?: Groove[];
}

/** The groove at a second. */
function grooveAt(g: Groove, sec: number): Groove {
  const p = g.parts;
  if (!p) return g;
  let i = 0;
  while (i + 1 < p.length && p[i + 1]!.from <= sec + 1e-6) i++;
  return p[i]!;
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

interface Tempo {
  sec: number;
  bpm: number;
  beat: number;
}

/** How much of a swung part is heard late at timeline second `t`, 0..1. */
function held(g: Groove, t: number): number {
  const pair = 2 * g.slice;
  t -= g.from;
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
  private masterStrip = new Strip();
  /** Every deck, made the first time anything names it. "a" and "b" share the crossfader. */
  /** Heard by an insert whose aux lane isn't there. */
  private readonly nothing = stereo();
  private sides = new Map<string, Side>();
  private transports: Transport[] = [this.master];
  private cues: ReadonlyArray<{ sec: number; side?: string }> = [];
  /** Pieces gone without since the last `takeMisses`, at most this many. */
  private missBuf: Array<PcmBuffer | null> = new Array<PcmBuffer | null>(64).fill(null);
  private missPiece = new Int32Array(64);
  private misses = 0;
  /** Clips silent in the last segment for want of their sound. */
  missing = 0;
  /** Every insert, lanes' then master's (rebuilt with the plan). */
  private inserts: Insert[] = [];
  private xfade = new Ramp(0);
  private meterM: Meter;
  private limiter: Limiter | null;
  private plan: SoundPlan | null = null;
  private chords: SoundChord[] = [];
  private chord: readonly number[] = [];
  /** The tempo from each moment on, and the beat it starts at. */
  private tempos: Tempo[] = [{ sec: 0, bpm: 120, beat: 0 }];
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
    this.meterM = new Meter(sampleRate);
    this.limiter = opts.safety ? new Limiter(sampleRate, 0.0015) : null;
    this.tickFrames = Math.round(sampleRate / 60);
    this.untilTick = this.tickFrames;
    this.side("a");
    this.side("b");
  }

  /** The deck `id`, made where the master is if it is new. */
  private side(id: string): Side {
    let s = this.sides.get(id);
    if (!s) {
      s = new Side(this.sr);
      const m = this.master;
      s.t.pos = m.pos;
      s.t.loopLen = m.loopLen;
      s.t.loopStart = m.loopStart;
      s.t.rate.jump(this.masterTempo ?? 1);
      this.sides.set(id, s);
      this.transports.push(s.t);
    }
    return s;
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
    return this.tempoAt(this.master.pos).bpm * this.master.rate.value;
  }
  get beat(): number {
    return this.beatAt(this.master.pos);
  }
  private tempoAt(sec: number): Tempo {
    let t = this.tempos[0]!;
    for (const x of this.tempos) if (x.sec <= sec + 1e-9) t = x;
      else break;
    return t;
  }
  private beatAt(sec: number): number {
    const t = this.tempoAt(sec);
    return t.beat + ((sec - t.sec) * t.bpm) / 60;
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
    const bpm0 = plan.tempoBpm > 0 ? plan.tempoBpm : 120;
    this.tempos = [];
    for (const x of plan.tempos?.length ? plan.tempos : [{ sec: 0, bpm: bpm0 }]) {
      const was = this.tempos[this.tempos.length - 1];
      this.tempos.push({ sec: x.sec, bpm: x.bpm, beat: was ? was.beat + ((x.sec - was.sec) * was.bpm) / 60 : 0 });
    }
    this.chords = [...(plan.chords ?? [])].sort((a, b) => a.sec - b.sec);
    this.applyMaster = !plan.stems && !plan.dry;

    const live = this.playing;
    /** The new chain, and what it must change to once that has faded (a reorder). */
    const chain = (specs: SoundPlan["master"], kept: Insert[]): { list: Insert[]; pending: Insert[] | null } => {
      if (this.dry) return { list: [], pending: null };
      const out: Insert[] = [];
      for (const s of specs ?? []) {
        let ins = kept.find((i) => i.blockId === s.id && i.def.id === s.device) ?? null;
        if (ins) {
          ins.configure(s);
          ins.leaving = false;
        } else {
          ins = Insert.create(s, this.sr, plan.seed);
          if (ins) ins.entering = live;
        }
        if (ins) {
          ins.blockId = s.id;
          out.push(ins);
        }
      }
      if (!live) return { list: out, pending: null };
      const before = kept.filter((i) => out.includes(i));
      const after = out.filter((i) => kept.includes(i));
      if (before.some((i, k) => after[k] !== i)) {
        for (const i of kept) i.leaving = true;
        return { list: kept, pending: out };
      }
      // the ones taken off fade where they were
      const list = [...out];
      kept.forEach((i, k) => {
        if (out.includes(i)) return;
        i.leaving = true;
        const prev = list.indexOf(kept[k - 1]!);
        list.splice(k === 0 ? 0 : prev < 0 ? list.length : prev + 1, 0, i);
      });
      return { list, pending: null };
    };

    for (const s of this.sides.values()) s.used = false;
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
        groove: { late: 0, slice: 0, from: 0 },
        oldGroove: { late: 0, slice: 0, from: 0 },
        late: stereo(),
        at: 0,
        quiet: false,
        down: 0,
        swap: 0,
        inserts: [],
        pending: null,
        duck: [],
        work: stereo(),
        post: stereo(),
        ring: stereo(256),
        meter: new Meter(this.sr),
        gl: 1,
        gr: 1,
        started: false,
        auto: new AutoLane(this.sr),
        fed: false,
      };
      // joining while it plays: held out until it is let in
      if (!was && !first && plan.events?.some((e) => e.sec <= 0 && e.target === l.id && e.control === "in" && e.value < 0.5)) lane.auto.gate.jump(0);
      if (was && this.playing) {
        lane.oldClips = was.clips;
        lane.oldGroove = was.groove;
        lane.swap = Math.round(XFADE_SEC * this.sr);
      }
      if (!was || planGain !== was.planGain) lane.strip.gain.jump(planGain);
      if (!was || l.pan !== was.planPan) lane.strip.pan.jump(clamp(l.pan, -1, 1));
      lane.planGain = planGain;
      lane.planPan = l.pan;
      // a lane that was moved by hand stays where it went, unless the plan moved it
      if (!was || l.side !== lane.auto.planSide) lane.side = lane.auto.planSide = l.side;
      if (lane.side) this.side(lane.side).used = true;
      lane.auto.sort(clips);
      lane.clips = lane.auto.clips();
      // whole frames, so a swung part is still read sample for sample
      const groove = (swing: number, slice: number, from: number): Groove => ({ late: slice > 0 ? Math.round(clamp(swing, 0, slice / 2) * this.sr) / this.sr : 0, slice, from });
      lane.groove = groove(l.swing ?? 0, l.swingSlice ?? 0, l.swingFrom ?? 0);
      if (l.grooves && l.grooves.length > 1) {
        const parts = l.grooves.map((g) => groove(g.swing, g.slice, g.sec));
        lane.groove = { ...lane.groove, late: Math.max(...parts.map((g) => g.late)), parts };
      }
      ({ list: lane.inserts, pending: lane.pending } = chain(l.inserts, was?.inserts ?? []));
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
    const master = chain(plan.master, this.masterInserts);
    this.masterInserts = master.list;
    this.masterPending = master.pending;
    for (const [id, s] of this.sides) {
      ({ list: s.inserts, pending: s.pending } = chain(plan.sides?.find((x) => x.id === id)?.inserts ?? [], s.inserts));
    }
    for (const x of plan.sides ?? []) {
      if (!this.sides.has(x.id)) {
        const s = this.side(x.id);
        ({ list: s.inserts, pending: s.pending } = chain(x.inserts, []));
      }
    }
    this.sortLanes();
    this.relist();

    const decks = [...this.sides.keys()].slice(2);
    this.levelIds = [...this.lanes.map((l) => l.id), "a", "b", "master", ...decks];
    this.levelData = new Float32Array(this.levelIds.length * LEVEL_FIELDS);
    this.qStems = this.lanes.map((l) => this.qStems[this.levelIds.indexOf(l.id)] ?? stereo());

    this.timed = [];
    for (const e of plan.events ?? []) {
      const at = Math.round(e.sec * this.sr);
      if (first ? at >= 0 : at >= this.frame) this.insertSorted(this.timed, { at, target: e.target, control: e.control, value: e.value, glide: e.glide, log: false });
    }
  }

  private masterPending: Insert[] | null = null;

  private relist(): void {
    this.inserts = [...this.lanes.flatMap((l) => l.inserts), ...[...this.sides.values()].flatMap((s) => s.inserts), ...this.masterInserts];
  }

  /** Chains that have faded out take their new order, or drop what left. */
  private settle(): void {
    let changed = false;
    const done = (list: Insert[], pending: Insert[] | null): Insert[] | null => {
      if (pending) {
        if (!list.every((i) => i.gone)) return null;
        for (const i of pending) i.leaving = false;
        changed = true;
        return pending;
      }
      if (!list.some((i) => i.leaving && i.gone)) return null;
      changed = true;
      return list.filter((i) => !(i.leaving && i.gone));
    };
    const each = (o: { inserts: Insert[]; pending: Insert[] | null }) => {
      const next = done(o.inserts, o.pending);
      if (next) {
        o.inserts = next;
        o.pending = null;
      }
    };
    this.lanes.forEach(each);
    for (const s of this.sides.values()) each(s);
    const m = done(this.masterInserts, this.masterPending);
    if (m) {
      this.masterInserts = m;
      this.masterPending = null;
    }
    if (changed) this.relist();
  }

  // ---------- what is read ahead ----------

  /** Places a jump may go to. */
  cue(points: ReadonlyArray<{ sec: number; side?: string }>): void {
    this.cues = points;
  }

  /**
   * Every piece the next `ahead` seconds will read, and a little of what was
   * just heard, of loops and of places a jump may go.
   */
  wants(ahead: number, emit: Want): void {
    const span = (side: string, a: number, b: number, soon: number) => {
      for (const l of this.lanes) {
        if (l.side !== side || (l.auto.left && l.gl === 0 && l.gr === 0)) continue;
        const late = l.groove.late;
        const at = l.auto.shift;
        // A lane right down is kept only a few seconds ahead: many songs would not fit whole.
        const to = l.started && l.gl === 0 && l.gr === 0 ? Math.min(b, a + QUIET_AHEAD_SEC) : b;
        for (const c of l.clips) wantClip(c, a - late + at, to + at, soon, emit);
        // about to change over to another copy
        for (const e of this.marks) if (e.control === "fit" && e.target === l.id && e.value !== l.auto.fit) for (const c of l.auto.copies.get(Math.round(e.value)) ?? l.auto.plain) wantClip(c, a + at, b + at, soon, emit);
        if (l.swap > 0) for (const c of l.oldClips) wantClip(c, a - late, b, soon, emit);
      }
    };
    /** Where a jump or loop on `target` lands: for decks moved by it. */
    const hits = (side: string, target: string | undefined) => !target || target === "master" || target === side;
    const each = (side: string, t: Transport) => {
      let rate = Math.max(t.rate.value, t.rate.end, 1);
      for (const e of this.timed) if (e.control === "tempo" && e.at < this.frame + ahead * this.sr) rate = Math.max(rate, Math.min(4, e.value));
      const far = ahead * rate;
      if (t.loopLen > 0) {
        const end = t.loopStart + t.loopLen;
        span(side, t.pos, Math.min(end, t.pos + far), 0);
        span(side, t.loopStart, Math.min(end, t.loopStart + far), Math.max(0, end - t.pos));
      } else span(side, t.pos, t.pos + far, 0);
      if (t.ghostLeft > 0) span(side, t.ghostPos, t.ghostPos + 0.1, 0);
      for (const e of this.timed) {
        const wait = (e.at - this.frame) / this.sr;
        if (wait > ahead) break;
        if (e.control === "jump" && hits(side, e.target)) span(side, e.value, e.value + far, Math.max(0, wait));
      }
      for (const e of this.marks) if (e.control === "jump" && hits(side, e.target) && e.at - t.pos <= far) span(side, e.value, e.value + far, Math.max(0, e.at - t.pos));
      for (const e of this.now) if (e.control === "jump" && hits(side, e.target)) span(side, e.value, e.value + far, 0);
      for (const c of this.cues) if (hits(side, c.side)) span(side, c.sec, c.sec + 3 * rate, 40);
      span(side, Math.max(0, t.pos - 2 * rate), t.pos, 60);
    };
    each("", this.master);
    for (const [id, s] of this.sides) if (s.used) each(id, s.t);
  }

  /** Hands over what was missed since the last call. */
  takeMisses(emit: Want): void {
    for (let i = 0; i < this.misses; i++) {
      emit(this.missBuf[i]!, this.missPiece[i]!, 0);
      this.missBuf[i] = null;
    }
    this.misses = 0;
  }

  get hasMisses(): boolean {
    return this.misses > 0;
  }

  /** Forget the pieces just dropped. */
  release(buffer: PcmBuffer): void {
    for (const l of this.lanes)
      for (const c of [...l.clips, ...l.oldClips])
        if (c.buf === buffer) {
          c.view.clear();
          c.seamView.clear();
        }
  }

  private noteMiss(c: Clip): void {
    this.missing++;
    for (let i = 0; i < this.misses; i++) if (this.missBuf[i] === c.buf && this.missPiece[i] === c.missed) return;
    if (this.misses < this.missBuf.length) {
      this.missBuf[this.misses] = c.buf;
      this.missPiece[this.misses++] = c.missed;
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
    out.forEach((l, i) => (l.at = i));
    // looked up again at the next block (a chain waiting to come in too)
    for (const x of [...this.lanes, ...this.sides.values()]) for (const ins of [...x.inserts, ...(x.pending ?? [])]) ins.auxLanes = [];
    for (const ins of [...this.masterInserts, ...(this.masterPending ?? [])]) ins.auxLanes = [];
    const heard = new Set([...this.lanes.flatMap((l) => [...l.inserts.flatMap((i) => i.aux), ...l.duck.map((d) => d.key)]), ...this.masterInserts.flatMap((i) => i.aux)]);
    for (const l of this.lanes) l.fed = heard.has(l.id);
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

  private masterTempo: number = 1;
  private soloGlide = 0;

  private retune(frames: number): void {
    const m = this.masterTempo;
    this.master.rate.to(m, frames);
    for (const s of this.sides.values()) s.t.rate.to(m * s.t.tempo, frames);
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
    const lane = this.byId.get(target);
    const side = lane || target === "master" || !target ? null : (this.sides.get(target) ?? (MOVES.has(control) ? this.side(target) : null));
    const strip = side ? side.strip : target === "master" ? this.masterStrip : lane?.strip;
    if (lane && this.applyLane(lane, control, value, moving && this.frame > 0)) return;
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
        if (side) side.t.tempo = v;
        else this.masterTempo = v;
        this.retune(glide);
        return;
      }
      case "jump": {
        const to = Math.max(0, value);
        const list = side ? [side.t] : this.transports;
        const xf = Math.round(XFADE_SEC * this.sr);
        for (const t of list) {
          t.jump(to, xf, moving && this.frame > 0);
          if (t.loopLen > 0) t.loopStart = to;
        }
        return;
      }
      case "loop": {
        const list = side ? [side.t] : this.transports;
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
    const own = target === "master" ? this.masterInserts : side ? side.inserts : lane?.inserts;
    const ins = own?.find((i) => i.blockId === id) ?? this.find(id);
    ins?.control(name, value, glide);
  }
  /** The blend's own gain and low cut, joining, moving to another deck and changing to a fitted copy. */
  private applyLane(lane: Lane, control: string, value: number, gliding: boolean): boolean {
    const a = lane.auto;
    const xf = Math.round(XFADE_SEC * this.sr);
    const smooth = gliding ? Math.round(AUTO_SEC * this.sr) : 0;
    switch (control) {
      case "auto.db":
        a.gain.to(value <= -60 ? 0 : dbToGain(Math.min(6, value)), smooth);
        return true;
      case "auto.low":
        a.low.to(clamp(value, 0, 1), smooth);
        return true;
      case "semis":
        return true; // says how its copy is tuned; the copy has it already
      case "in":
        a.left = value < 0.5 && lane.started && a.gate.end > 0;
        a.gate.to(value >= 0.5 ? 1 : 0, gliding ? Math.round(DEFAULT_GLIDE * this.sr) : 0);
        return true;
      case "to":
      case "shift": {
        if (gliding && a.move === 0) {
          a.fromSide = lane.side;
          a.fromShift = a.shift;
          a.move = xf;
        }
        if (control === "shift") a.shift = Math.max(0, value);
        else {
          const id = deckId(value);
          if (!this.sides.has(id)) {
            // a new deck carries on from the one the sound was on
            const from = this.sides.get(lane.side)?.t ?? this.master;
            const t = this.side(id).t;
            t.pos = from.pos;
            t.loopLen = from.loopLen;
            t.loopStart = from.loopStart;
          }
          lane.side = id;
          this.sides.get(id)!.used = true;
        }
        return true;
      }
      case "fit": {
        const n = Math.round(value);
        if (n === a.fit || (n > 0 && !a.copies.has(n))) return true;
        a.fit = n;
        if (gliding) {
          lane.oldClips = lane.clips;
          lane.oldGroove = lane.groove;
          lane.swap = xf;
        }
        lane.clips = a.clips();
        return true;
      }
    }
    return false;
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
    this.missing = 0;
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
      for (const l of this.lanes) {
        if (l.swap > 0) n = Math.min(n, l.swap);
        if (l.auto.move > 0) n = Math.min(n, l.auto.move);
      }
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
    const beat = this.beatAt(sec);
    const bpm = this.tempoAt(sec).bpm * masterSpeed;
    this.updateChord(sec);
    const glide = Math.round(DEFAULT_GLIDE * sr);

    // Strips.
    let anySolo = false;
    for (const s of this.sides.values()) {
      anySolo ||= s.strip.solo;
      s.strip.advance(n);
      s.bus.L.fill(0, 0, n);
      s.bus.R.fill(0, 0, n);
    }
    for (const l of this.lanes) anySolo ||= l.strip.solo;
    const x = this.xfade.skip(n);
    this.masterStrip.advance(n);

    // Stop: everything fades together, so stems still add up.
    const fading = this.stopping || this.fade.value !== 1;
    if (fading) for (let i = 0; i < n; i++) this.fadeGains[i] = this.fade.next();

    for (const lane of this.lanes) {
      if (!lane.fed) continue;
      unringed(lane.ring.L, lane.late.L, this.frame, n);
      unringed(lane.ring.R, lane.late.R, this.frame, n);
    }

    for (const lane of this.order) {
      const work = lane.work;
      work.L.fill(0, 0, n);
      work.R.fill(0, 0, n);
      const deck = lane.side ? this.sides.get(lane.side)! : null;
      // Fader, crossfader, side and master.
      const s = deck ? deck.strip : null;
      const want = !anySolo || lane.strip.solo || s?.solo ? 1 : 0;
      if (!lane.started) lane.soloGate.jump(want);
      else lane.soloGate.to(want, this.soloGlide || glide);
      lane.strip.advance(n);
      const open = lane.soloGate.skip(n) * lane.auto.gain.skip(n) * lane.auto.gate.skip(n);
      const cross = lane.side === "a" ? (x <= 0 ? 1 : Math.cos((x * Math.PI) / 2)) : lane.side === "b" ? (x >= 0 ? 1 : Math.cos((x * Math.PI) / 2)) : 1;
      const k = open * (cross < 1e-9 ? 0 : cross);
      const gl = lane.strip.l * this.masterStrip.l * (s ? s.l : 1) * k;
      const gr = lane.strip.r * this.masterStrip.r * (s ? s.r : 1) * k;
      const gl0 = lane.started ? lane.gl : gl;
      const gr0 = lane.started ? lane.gr : gr;
      lane.started = true;
      lane.gl = gl;
      lane.gr = gr;
      const dl = (gl - gl0) / n;
      const dr = (gr - gr0) / n;
      // Right down with no device to keep going: it costs nothing (whoever listens hears it after its fader).
      // Devices ring on for a while, in case it comes back; then they sleep too, and start clean.
      const down = gl0 === 0 && gr0 === 0 && gl === 0 && gr === 0;
      const long = lane.down > DOWN_SEC * this.sr;
      if (!down && long) for (const ins of lane.inserts) ins.reset();
      lane.down = down ? lane.down + n : 0;
      const silent = down && (long || (!lane.duck.length && lane.inserts.every((i) => i.gone && i.idleOff)));
      if (silent) {
        lane.swap = lane.auto.move = 0;
        lane.oldClips = [];
      } else {
        if (playing) this.sources(lane, deck ? deck.t : this.master, n);
        for (const ins of lane.inserts) {
          if (ins.asleep) continue;
          for (let a = 0; a < ins.aux.length; a++) ins.block.aux[a] = this.feedAux(ins, a, lane);
          this.context(ins, sec, beat, bpm, playing);
          ins.process(work, n, sec, endSec, glide);
        }
        for (const d of lane.duck) this.duck(d, work, n);
        lane.auto.lowCut(work, n);
      }
      lane.quiet = silent;
      if (silent) {
        lane.post.L.fill(0, 0, n);
        lane.post.R.fill(0, 0, n);
      } else {
        ramped(work.L, lane.post.L, gl0, dl, n);
        ramped(work.R, lane.post.R, gr0, dr, n);
        if (fading) {
          times(lane.post.L, this.fadeGains, n);
          times(lane.post.R, this.fadeGains, n);
        }
      }
      if (lane.fed) {
        ringed(lane.post.L, lane.ring.L, this.frame, n);
        ringed(lane.post.R, lane.ring.R, this.frame, n);
      }
    }

    // The mix is the exact float sum of the lanes, in plan order.
    const q = this.q;
    q.L.fill(0, 0, n);
    q.R.fill(0, 0, n);
    for (let j = 0; j < this.lanes.length; j++) {
      const lane = this.lanes[j]!;
      const stem = this.qStems[j]!;
      const deck = lane.side ? this.sides.get(lane.side)! : null;
      const bus = deck?.bus ?? null;
      // a deck with a chain joins the mix after it
      const direct = !deck || deck.inserts.length === 0;
      copied(lane.post.L, stem.L, n);
      copied(lane.post.R, stem.R, n);
      if (!lane.quiet) {
        if (direct) {
          added(lane.post.L, q.L, n);
          added(lane.post.R, q.R, n);
        }
        if (bus) {
          added(lane.post.L, bus.L, n);
          added(lane.post.R, bus.R, n);
        }
      }
      lane.meter.add(lane.post.L, lane.post.R, n);
    }
    for (const deck of this.sides.values()) {
      if (deck.inserts.length) {
        for (const ins of deck.inserts) {
          for (let a = 0; a < ins.aux.length; a++) ins.block.aux[a] = this.feedAux(ins, a, null);
          this.context(ins, sec, beat, bpm, playing);
          ins.process(deck.bus, n, sec, endSec, glide);
        }
        added(deck.bus.L, q.L, n);
        added(deck.bus.R, q.R, n);
      }
      deck.meter.add(deck.bus.L, deck.bus.R, n);
    }

    if (this.applyMaster) {
      for (const ins of this.masterInserts) {
        for (let a = 0; a < ins.aux.length; a++) ins.block.aux[a] = this.feedAux(ins, a, null);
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
    for (const ins of this.inserts) {
      if (ins.leaving) {
        this.settle();
        break;
      }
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
    const auto = lane.auto;
    const at = t.pos + auto.shift;
    if (auto.move > 0) {
      // moved to another deck or place: from where it was to where it is
      const w0 = 1 - auto.move / xf;
      const was = (auto.fromSide ? this.sides.get(auto.fromSide)?.t : this.master) ?? t;
      this.addAll(lane.clips, lane.groove, lane.work, n, at, dt, w0, 1 / xf);
      this.addAll(lane.clips, lane.groove, lane.work, n, was.pos + auto.fromShift, was === t ? dt : was.speed(n) / sr, 1 - w0, -1 / xf);
      auto.move = Math.max(0, auto.move - n);
    } else if (t.ghostLeft > 0) {
      const w0 = 1 - t.ghostLeft / xf;
      this.addAll(lane.clips, lane.groove, lane.work, n, at, dt, w0, 1 / xf);
      this.addAll(swapping ? lane.oldClips : lane.clips, swapping ? lane.oldGroove : lane.groove, lane.work, n, t.ghostPos + auto.shift, dt, 1 - w0, -1 / xf);
    } else if (swapping) {
      const w0 = 1 - lane.swap / xf;
      this.addAll(lane.clips, lane.groove, lane.work, n, at, dt, w0, 1 / xf);
      this.addAll(lane.oldClips, lane.oldGroove, lane.work, n, at, dt, 1 - w0, -1 / xf);
    } else {
      this.addAll(lane.clips, lane.groove, lane.work, n, at, dt, 1, 0);
    }
    if (swapping) {
      lane.swap = Math.max(0, lane.swap - n);
      if (lane.swap === 0) lane.oldClips = [];
    }
  }

  private addAll(clips: Clip[], all: Groove, into: StereoBlock, n: number, pos: number, dt: number, w: number, dw: number): void {
    const g = grooveAt(all, pos);
    if (g.late <= 0) {
      for (const c of clips) {
        addClip(c, into.L, into.R, 0, n, pos, dt, w, dw);
        if (c.missed >= 0) {
          this.noteMiss(c);
          c.missed = -1;
        }
      }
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
      if (c.missed >= 0) {
        this.noteMiss(c);
        c.missed = -1;
      }
    }
  }

  /** What an insert's `a`th aux lane sounds like now: read in place, never copied unless it must be. */
  private feedAux(ins: Insert, a: number, self: Lane | null): StereoBlock {
    if (ins.auxLanes.length !== ins.aux.length) ins.auxLanes = ins.aux.map((id) => this.byId.get(id));
    const src = ins.auxLanes[a] as Lane | undefined;
    // already processed this segment
    if (src && (!self || src.at < self.at)) return src.post;
    // else (a loop of sends) one block ago, copied once a block for everyone
    return src ? src.late : this.nothing;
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
    let at = n;
    for (const s of this.sides.values()) {
      s.meter.take(d, at * LEVEL_FIELDS);
      at += at === n + 1 ? 2 : 1; // "master" sits after "b"
    }
    this.meterM.take(d, (n + 2) * LEVEL_FIELDS);
    this.levelIds.forEach((id, i) => {
      let h = this.histories.get(id);
      if (!h) this.histories.set(id, (h = new History()));
      h.push(d[i * LEVEL_FIELDS + 1]!);
    });
    for (const ins of this.inserts) if (!ins.asleep) ins.dev.meter?.(ins.meter);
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
    return this.inserts.filter((i) => !i.asleep).map((i) => ({ id: i.blockId, data: i.meter }));
  }

  history(id: string, seconds: number): Float32Array {
    return (this.histories.get(id) ?? new History()).last(seconds);
  }

  /** How long this plan's effects can ring after the sources end, in seconds. */
  tailSec(): number {
    let lanes = 0;
    for (const l of this.lanes) {
      const deck = l.side ? this.sides.get(l.side)?.inserts : undefined;
      lanes = Math.max(lanes, [...l.inserts, ...(deck ?? [])].reduce((s, i) => s + i.def.tailSec, 0));
    }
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
