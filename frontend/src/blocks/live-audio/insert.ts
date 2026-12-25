/**
 * One device in a chain: smoothed parameters and curves, a de-clicked bypass
 * and from/to window that let tails ring, aux inputs, and the "fair loudness"
 * trim that keeps an effect near its dry level.
 */
import { device as findDevice } from "../dsp/registry";
import { Ramp, smoothCoef } from "../dsp/lib/math";
import { KWeight } from "../dsp/lib/loudness";
import { curveAt } from "./sources";
import type { DspBlock, DspDef, DspDevice, ParamDef, SoundInsert, SoundPoint, StereoBlock } from "./types";

export const BLOCK = 128;

export const stereo = (n = BLOCK): StereoBlock => ({ L: new Float32Array(n), R: new Float32Array(n) });

const FAIR_MIN = Math.pow(10, -24 / 20);
const FAIR_MAX = Math.pow(10, 3 / 20);
const METER_SLOTS = 64;

interface Param {
  def: ParamDef;
  stepped: boolean;
  ramp: Ramp;
  /** The plan's fixed value (or the default). */
  base: number;
  curve: SoundPoint[] | null;
  /** A live touch; it wins over the curve until a seek. */
  live: number | null;
  glide: number;
}

export class Insert {
  readonly def: DspDef;
  readonly dev: DspDevice;
  readonly block: DspBlock & { aux: StereoBlock[] };
  private params: Param[];
  /** The plan's id for this insert (controls and meters use it). */
  blockId = "";
  aux: string[] = [];
  /** The lanes it hears, looked up once a plan (the mixer's own type). */
  auxLanes: unknown[] = [];
  fromSec = 0;
  toSec = 0;
  private planOff = false;
  private liveOff: boolean | null = null;
  private offGlide = 0;
  private on = new Ramp(1);
  private fresh = true;
  private used = false;
  /** On its way out of a chain that changed while playing. */
  leaving = false;
  /** Joined a playing chain: fades in from dry. */
  entering = false;
  /** Frames of silence in and out: past the tail there is nothing to work on. */
  private quiet = 0;
  private heard = false;
  private idle = 0;
  readonly meter: Float32Array;
  private readonly fair: boolean;
  private inMs = 0;
  private outMs = 0;
  private gain = 1;
  private kw: KWeight[];

  static create(spec: SoundInsert, sampleRate: number, planSeed: number): Insert | null {
    const def = findDevice(spec.device);
    return def ? new Insert(spec, def, sampleRate, planSeed) : null;
  }

  private constructor(
    spec: SoundInsert,
    def: DspDef,
    private readonly sampleRate: number,
    planSeed: number,
  ) {
    this.def = def;
    this.dev = def.create({ sampleRate, seed: spec.seed || planSeed || 1 });
    this.params = def.params.map((p) => ({
      def: p,
      stepped: p.scale === "int" || p.scale === "toggle" || p.scale === "choice",
      ramp: new Ramp(p.def),
      base: p.def,
      curve: null,
      live: null,
      glide: 0,
    }));
    this.block = { n: BLOCK, in: stereo(), out: stereo(), aux: [], p: new Float32Array(def.params.length), sec: 0, beat: 0, bpm: 120, playing: false, chord: [] };
    this.meter = new Float32Array(def.meters?.length ?? METER_SLOTS);
    this.fair = def.fair !== false;
    this.kw = [new KWeight(sampleRate), new KWeight(sampleRate), new KWeight(sampleRate), new KWeight(sampleRate)];
    this.configure(spec);
  }

  /** Takes a (new) plan entry. Live touches survive unless the plan's value changed. */
  configure(spec: SoundInsert): void {
    for (const p of this.params) {
      const v = spec.params?.[p.def.id];
      const base = v === undefined || !Number.isFinite(v) ? p.def.def : Math.min(p.def.max, Math.max(p.def.min, v));
      const curve = spec.curves?.[p.def.id];
      const next = curve && curve.length ? [...curve].sort((a, b) => a.sec - b.sec) : null;
      if (!this.fresh && (base !== p.base || JSON.stringify(next) !== JSON.stringify(p.curve))) p.live = null;
      p.base = base;
      p.curve = next;
    }
    if (!this.fresh && !!spec.off !== this.planOff) this.liveOff = null;
    this.planOff = !!spec.off;
    this.fromSec = spec.fromSec || 0;
    this.toSec = spec.toSec || 0;
    const aux = spec.aux ?? [];
    if (this.fresh || aux.join("|") !== this.aux.join("|")) {
      this.aux = [...aux];
      this.block.aux = this.aux.map(() => stereo());
    }
  }

  /** A live control: "<param>", "off" or "!<trigger>". */
  control(name: string, value: number, frames: number): void {
    if (name === "off") {
      this.liveOff = value >= 0.5;
      this.offGlide = frames;
      return;
    }
    if (name.startsWith("!")) {
      this.heard = true;
      this.idle = this.quiet = 0; // something may be about to sound, even switched off
      this.dev.trigger?.(name.slice(1), value);
      return;
    }
    const p = this.params.find((q) => q.def.id === name);
    if (!p || !Number.isFinite(value)) return;
    p.live = Math.min(p.def.max, Math.max(p.def.min, value));
    p.glide = frames;
  }

  /**
   * After a stop: curves take over from live touches. A knob with no curve
   * stays where the hand left it, as it does on any desk.
   */
  release(): void {
    for (const p of this.params) if (p.curve) p.live = null;
  }

  /** Forget all sound and start from the current values. */
  reset(): void {
    this.fresh = true;
    this.idle = this.quiet = 0;
    this.heard = false;
    this.entering = false;
    this.dev.reset();
    for (const k of this.kw) k.reset();
    this.inMs = this.outMs = 0;
    this.gain = 1;
  }

  /** Off and never yet heard: nothing to do until something turns it on. */
  get asleep(): boolean {
    return !this.fresh && !this.used && (this.liveOff ?? this.planOff) && this.gone;
  }

  /** Switched off, so it need not be run at all. */
  get idleOff(): boolean {
    return this.liveOff ?? this.planOff;
  }

  /** Faded right out (after `leaving`). */
  get gone(): boolean {
    return this.on.value === 0 && this.on.end === 0;
  }

  value(id: string): number {
    const i = this.def.params.findIndex((p) => p.id === id);
    return i < 0 ? 0 : this.block.p[i]!;
  }

  private window(sec: number): boolean {
    if (this.fromSec === 0 && this.toSec === 0) return true;
    return sec >= this.fromSec - 1e-9 && (this.toSec <= this.fromSec || sec < this.toSec - 1e-9);
  }

  /**
   * Processes io in place. `sec`/`endSec` are the timeline position at the
   * first and after the last frame.
   */
  process(io: StereoBlock, n: number, sec: number, endSec: number, defaultGlide: number): void {
    const off = this.liveOff ?? this.planOff;
    const want = !this.leaving && !off && this.window(sec) ? 1 : 0;
    const cross = Math.round(0.005 * this.sampleRate);
    if (this.fresh && !this.entering) this.on.jump(want);
    else {
      if (this.fresh) this.on.jump(0);
      this.on.to(want, this.offGlide || cross);
    }
    if (want) this.used = true;
    this.entering = false;
    this.offGlide = 0;

    const b = this.block;
    for (let k = 0; k < this.params.length; k++) {
      const p = this.params[k]!;
      let target = p.base;
      if (p.live !== null) target = p.live;
      else if (p.curve) target = curveAt(p.curve, endSec);
      if (this.fresh || p.stepped) p.ramp.jump(p.stepped ? Math.round(target) : target);
      else if (target !== p.ramp.end) {
        // A curve moving smoothly is followed exactly; jumps glide.
        const small = p.live === null && Math.abs(target - p.ramp.value) < (p.def.max - p.def.min) * 0.03;
        if (small) p.ramp.jump(target);
        else p.ramp.to(target, p.glide || defaultGlide);
        p.glide = 0;
      }
      b.p[k] = p.ramp.skip(n);
    }
    const starting = this.fresh;
    this.fresh = false;

    // A device that starts switched off has heard nothing, so it has no tail to
    // ring out: a board full of them would otherwise all run for their whole
    // tail (10 s for some) and starve the audio thread at the first play.
    if (starting && want === 0) this.idle = Infinity;
    const g0 = this.on.value;
    const g1 = this.on.skip(n);
    if (g0 === 0 && g1 === 0) {
      this.idle += n;
      if (this.idle > (this.def.tailSec + 0.05) * this.sampleRate) return; // rung out: dry passes
    } else {
      this.idle = 0;
    }

    const inL = b.in.L;
    const inR = b.in.R;
    const dg = (g1 - g0) / n;
    let loud = false;
    for (let i = 0; i < n; i++) {
      const g = g0 + dg * (i + 1);
      inL[i] = io.L[i]! * g;
      inR[i] = io.R[i]! * g;
      if (io.L[i] !== 0 || io.R[i] !== 0) loud = true;
    }
    // Silent in, and rung out: the device rests. (Ones with triggers or ears elsewhere never do.)
    // One that has heard nothing since it started has nothing to ring out either:
    // it only gets long enough to show that it makes no sound of its own. A set of
    // many songs with a room on every track would otherwise run every room at once
    // wherever it is started, and no processor keeps up with that.
    const rests = !loud && !this.def.triggers && !this.aux.length;
    if (loud) this.heard = true;
    const wait = this.heard ? (this.def.restSec ?? this.def.tailSec + 0.05) : 0.03;
    if (rests && this.quiet > wait * this.sampleRate) return;
    b.n = n;
    this.dev.process(b);
    const outL = b.out.L;
    const outR = b.out.R;

    let sum = 0;
    for (let i = 0; i < n; i++) sum += outL[i]! + outR[i]!;
    if (!Number.isFinite(sum)) {
      // A device that blew up is silenced and started over.
      this.reset();
      return;
    }

    let out = 0;
    if (rests) for (let i = 0; i < n; i++) out = Math.max(out, Math.abs(outL[i]!), Math.abs(outR[i]!));
    this.quiet = rests && out < (this.def.restSec === undefined ? 1e-6 : 2e-5) ? this.quiet + n : 0;

    const prev = this.gain;
    if (this.fair) this.trim(n);
    const d = (this.gain - prev) / n;
    for (let i = 0; i < n; i++) {
      const g = g0 + dg * (i + 1);
      const trim = prev + d * (i + 1);
      io.L[i] = io.L[i]! * (1 - g) + outL[i]! * trim;
      io.R[i] = io.R[i]! * (1 - g) + outR[i]! * trim;
    }
  }

  private trim(n: number): void {
    const b = this.block;
    const a = this.kw[0]!;
    const c = this.kw[1]!;
    const d = this.kw[2]!;
    const e = this.kw[3]!;
    let si = 0;
    let so = 0;
    for (let i = 0; i < n; i++) {
      const il = a.tick(b.in.L[i]!);
      const ir = c.tick(b.in.R[i]!);
      const ol = d.tick(b.out.L[i]!);
      const or = e.tick(b.out.R[i]!);
      si += il * il + ir * ir;
      so += ol * ol + or * or;
    }
    si /= n;
    so /= n;
    // Silence in: hold, so tails keep their level and nothing pumps.
    if (si < 2e-6) return;
    const k = 1 - Math.pow(1 - smoothCoef(0.8, this.sampleRate), n);
    this.inMs += (si - this.inMs) * k;
    this.outMs += (so - this.outMs) * k;
    if (this.inMs < 1e-9) return;
    const target = Math.min(FAIR_MAX, Math.max(FAIR_MIN, Math.sqrt(this.inMs / (this.outMs + 1e-20))));
    const tau = target < this.gain ? 0.2 : 1.2;
    this.gain += (target - this.gain) * (1 - Math.pow(1 - smoothCoef(tau, this.sampleRate), n));
    if (Math.abs(this.gain - 1) < 1e-6 && target === 1) this.gain = 1;
  }
}
