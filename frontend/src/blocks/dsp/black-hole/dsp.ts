/**
 * Black Hole: time on its own tape. The input is always being written; what you
 * hear is read back by a head whose speed falls as the hole gets close. At the
 * horizon it stops, then runs backwards two bars at a time, on the grid. Turned
 * inside out, everything swallowed rushes back, reversed and rising, and lands
 * on a downbeat.
 *
 * Every jump is a 24 ms equal-power crossfade between two heads.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { KWeight } from "../lib/loudness";
import { Bands, softClip } from "../geode/bands";

/** Closeness at which time stops. */
export const HORIZON = 0.72;
export const closeness = (pull: number, mass: number): number => Math.min(1, pull * (0.55 + 0.9 * mass));
export const enum Mode {
  Live = 0,
  Falling = 1,
  Stopped = 2,
  Backwards = 3,
  Rushing = 4,
  Returning = 5,
}
/** Meters: rms, low, mid, high, closeness, lag (s), rate, mode, rush progress, out, flash, window (s). */
export const HOLE_METERS = 12;

const SECONDS = 26;
const FADE_SEC = 0.024;

function create({ sampleRate: sr }: { sampleRate: number; seed: number }): DspDevice {
  const len = Math.ceil(sr * SECONDS);
  const bl = new Float32Array(len);
  const br = new Float32Array(len);
  const fadeLen = Math.round(sr * FADE_SEC);
  let w = 0; // samples written since reset
  // two heads: `a` is heard; `b` is the one fading out after a jump
  let a = 0;
  let ra = 1;
  let b = 0;
  let rb = 1;
  let fade = 0;

  let mode: Mode = Mode.Live;
  let rate = 1;
  let beat = 0; // own beat clock, follows the host's while it plays
  let segment = -1; // which two-bar block is playing backwards
  let rushAt = 0;
  let rushLen = 1;
  let rushDist = 0;
  let latched = -1; // after a landing, pull has to move before it swallows again
  let flash = 0;
  let trimGain = 1;
  const weigh = [new KWeight(sr), new KWeight(sr), new KWeight(sr), new KWeight(sr)] as const;
  let dryPow = 0;
  let wetPow = 0;
  let outPow = 0;
  let meterN = 0;
  let near = 0;
  let windowSec = 4;
  let lp1L = 0;
  let lp1R = 0;
  let lp2L = 0;
  let lp2R = 0;
  let pendingRush = false;
  const bands = new Bands(sr);

  // the smear: four delay lines that feed each other
  const LINES = [0.0297, 0.0371, 0.0533, 0.0677];
  const line = LINES.map((s) => new Float32Array(Math.ceil(sr * s * 2) + 1));
  const lineLen = LINES.map((s) => Math.round(sr * s * 2));
  const lineAt = [0, 0, 0, 0];
  const lineLp = new Float64Array(4);
  const taps = new Float64Array(4);

  function jump(to: number, speed: number): void {
    b = a;
    rb = ra;
    a = to;
    ra = speed;
    fade = fadeLen;
  }

  /** A sample `pos` samples after reset, four-point interpolated. */
  function read(buf: Float32Array, pos: number): number {
    const i = Math.floor(pos);
    const f = pos - i;
    const at = (k: number) => {
      const j = i + k;
      if (j < 0 || j > w || j <= w - len) return 0;
      return buf[j % len]!;
    };
    const y0 = at(-1);
    const y1 = at(0);
    const y2 = at(1);
    const y3 = at(2);
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * f + c2) * f + c1) * f + y1;
  }

  function reset(): void {
    bl.fill(0);
    br.fill(0);
    line.forEach((l) => l.fill(0));
    lineLp.fill(0);
    w = a = b = 0;
    ra = rb = 1;
    fade = 0;
    mode = Mode.Live;
    rate = 1;
    beat = 0;
    segment = -1;
    latched = -1;
    flash = 0;
    trimGain = 1;
    weigh.forEach((q) => q.reset());
    dryPow = wetPow = outPow = 0;
    meterN = 0;
    near = 0;
    lp1L = lp1R = lp2L = lp2R = 0;
    pendingRush = false;
    bands.reset();
  }

  function process(blk: DspBlock): void {
    const n = blk.n;
    const p = blk.p;
    const pull = p[0]!;
    const mass = p[1]!;
    const smear = p[2]!;
    const swirl = p[3]!;
    const rebound = p[4]!;
    const spb = (sr * 60) / Math.max(40, Math.min(240, blk.bpm || 120)); // samples per beat
    if (blk.playing) beat = blk.beat;

    let c = closeness(pull, mass);
    if (latched >= 0) {
      if (pull < 0.05 || pull > latched + 0.08) latched = -1;
      else c = 0;
    }
    near = c;
    windowSec = Math.min(SECONDS / 3, (8 * spb) / sr);
    const history = Math.min(w, len - sr);

    if (pendingRush) {
      pendingRush = false;
      // land on the next downbeat that is at least a beat and a half away
      let beats = 4 - (((beat % 4) + 4) % 4);
      if (beats < 1.5) beats += 4;
      rushLen = Math.max(1, Math.round(beats * spb));
      rushAt = 0;
      rushDist = Math.min(history, Math.max(Math.min(w - a, 16 * spb), 8 * spb));
      jump(w, -0.25);
      mode = Mode.Rushing;
    }

    // ---- which way time goes this block ----
    const lag = w - a;
    if (mode === Mode.Rushing) {
      const u = Math.min(1, rushAt / rushLen);
      const v0 = 0.25;
      const v1 = Math.min(4, Math.max(0.6, v0 + 3 * (rushDist / rushLen - v0)));
      rate = -(v0 + (v1 - v0) * u * u);
      ra = rate;
      rushAt += n;
      if (rushAt >= rushLen) {
        jump(w, 1);
        rate = 1;
        mode = Mode.Live;
        flash = 1;
        segment = -1;
        if (pull > 0.05) latched = pull;
      }
    } else if (c >= HORIZON) {
      const depth = (c - HORIZON) / (1 - HORIZON);
      if (mode !== Mode.Stopped && mode !== Mode.Backwards) {
        mode = Mode.Stopped;
        segment = -1;
      }
      if (mode === Mode.Stopped) {
        rate += (0 - rate) * (1 - Math.exp(-n / (spb * 0.16)));
        ra = rate;
        if (rate < 0.1 && history > spb) {
          mode = Mode.Backwards;
          segment = -1;
        }
      }
      if (mode === Mode.Backwards) {
        const speed = -(0.6 + 0.4 * Math.min(1, depth * 1.6));
        const seg = Math.floor(beat / 8);
        // run out of past (it has only just started): go round again
        if (segment !== seg || a <= Math.max(0, w - len + sr) + fadeLen) {
          segment = seg;
          jump(w, speed);
        }
        rate = speed;
        ra = speed;
      }
    } else if (c > 0.015) {
      if (mode === Mode.Stopped || mode === Mode.Backwards) rate = Math.max(0.1, rate);
      mode = Mode.Falling;
      const want = 1 - 0.9 * (c / HORIZON) ** 1.4;
      rate += (want - rate) * (1 - Math.exp(-n / (sr * 0.12)));
      ra = rate;
      // never fall further behind than two bars: skip forward by whole beats
      const most = Math.min(windowSec * sr, history);
      if (lag > most && fade === 0) {
        const skip = Math.max(1, Math.floor((lag - most * 0.35) / spb));
        jump(Math.min(w, a + skip * spb), rate);
      }
    } else if (mode !== Mode.Live) {
      // let go: catch the present up, faster the springier the rebound
      mode = Mode.Returning;
      if (lag > 10 * spb) jump(w, 1);
      const want = 1.35 + rebound * 2.4;
      rate += (want - rate) * (1 - Math.exp(-n / (sr * 0.09)));
      ra = rate;
      if (w - a <= n * Math.max(1, rate) + 2) {
        jump(w, 1);
        rate = 1;
        mode = Mode.Live;
        flash = Math.max(flash, rebound * 0.6);
        segment = -1;
      }
    } else {
      rate = 1;
      ra = 1;
    }

    // ---- sound ----
    const dark = mode === Mode.Rushing ? 0.3 * (1 - rushAt / rushLen) : mode === Mode.Live || mode === Mode.Returning ? 0 : c;
    const cutoff = 18000 * (700 / 18000) ** (dark ** 1.3);
    const aLp = dark <= 0.001 ? 1 : 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
    const send = mode === Mode.Rushing ? smear * 0.45 : smear * Math.min(1, c * 1.3) * 0.55;
    const feedback = 0.5 + 0.3 * smear * Math.max(c, mode === Mode.Rushing ? 0.6 : 0);
    const pan = Math.sin(((beat * Math.PI) / 2) % (Math.PI * 2)) * swirl * Math.min(1, c * 1.2) * 0.6;
    const at = ((pan + 1) * Math.PI) / 4;
    const gl = Math.cos(at) * Math.SQRT2;
    const gr = Math.sin(at) * Math.SQRT2;
    const stoppedGain = mode === Mode.Stopped ? Math.min(1, Math.abs(rate) * 2.5) : 1;
    const inL = blk.in.L;
    const inR = blk.in.R;
    const oL = blk.out.L;
    const oR = blk.out.R;
    let bd = 0;
    let bw = 0;
    for (let i = 0; i < n; i++) {
      const l = inL[i]!;
      const r = inR[i]!;
      bands.push((l + r) * 0.5);
      bl[w % len] = l;
      br[w % len] = r;
      let hl: number;
      let hr: number;
      if (mode === Mode.Live && fade === 0) {
        hl = l;
        hr = r;
        a = w + 1;
      } else {
        const pa = mode === Mode.Live ? w : a;
        hl = read(bl, pa);
        hr = read(br, pa);
        if (fade > 0) {
          const t = fade / fadeLen;
          const ga = Math.cos((t * Math.PI) / 2);
          const gb = Math.sin((t * Math.PI) / 2);
          hl = hl * ga + read(bl, b) * gb;
          hr = hr * ga + read(br, b) * gb;
          b += rb;
          fade--;
        }
        a = mode === Mode.Live ? w + 1 : a + ra;
        if (a > w) a = w;
        if (a < 0) a = 0;
      }
      hl *= stoppedGain;
      hr *= stoppedGain;
      lp1L += aLp * (hl - lp1L);
      lp1R += aLp * (hr - lp1R);
      lp2L += aLp * (lp1L - lp2L);
      lp2R += aLp * (lp1R - lp2R);
      let yl = lp2L;
      let yr = lp2R;

      // smear (Householder feedback: it can't run away below a feedback of 1)
      for (let k = 0; k < 4; k++) taps[k] = line[k]![lineAt[k]!]!;
      const half = (taps[0]! + taps[1]! + taps[2]! + taps[3]!) * 0.5;
      for (let k = 0; k < 4; k++) {
        const fb = (taps[k]! - half) * feedback;
        lineLp[k] = lineLp[k]! + (0.35 + 0.5 * (1 - dark)) * (fb - lineLp[k]!);
        let v = lineLp[k]! + (k & 1 ? yr : yl) * send;
        if (v < 1e-18 && v > -1e-18) v = 0;
        line[k]![lineAt[k]!] = v;
        lineAt[k] = (lineAt[k]! + 1) % lineLen[k]!;
      }
      yl += (taps[0]! + taps[2]!) * 0.5;
      yr += (taps[1]! + taps[3]!) * 0.5;

      const dl = weigh[0].tick(l);
      const dr = weigh[1].tick(r);
      const ml = weigh[2].tick(yl);
      const mr = weigh[3].tick(yr);
      bd += dl * dl + dr * dr;
      bw += ml * ml + mr * mr;
      const clean = mode === Mode.Live && fade === 0 && send === 0 && trimGain < 1.001 && pan === 0;
      const ol = clean ? yl : softClip(yl * trimGain * gl);
      const or = clean ? yr : softClip(yr * trimGain * gr);
      oL[i] = ol;
      oR[i] = or;
      outPow += ol * ol + or * or;
      meterN++;
      w++;
    }
    // hold what comes out near what goes in (reverse and slow speeds lose level)
    const k = 1 - Math.exp(-n / (sr * 0.7));
    // a stopped tape says nothing about how loud it should be
    if (mode !== Mode.Stopped) {
      dryPow += (bd / (2 * n) - dryPow) * k;
      wetPow += (bw / (2 * n) - wetPow) * k;
    }
    const want = mode === Mode.Live || wetPow < 1e-7 || dryPow < 1e-7 ? 1 : Math.min(5, Math.max(0.5, Math.sqrt(dryPow / wetPow)));
    trimGain += (want - trimGain) * (1 - Math.exp(-n / (sr * (mode === Mode.Live ? 0.03 : 0.25))));
    flash *= Math.exp(-n / (sr * 0.5));
  }

  return {
    process,
    trigger(id) {
      if (id === "invert") pendingRush = true;
    },
    reset,
    meter(out) {
      bands.read(out, 0);
      out[4] = near;
      out[5] = Math.max(0, w - a) / sr;
      out[6] = mode === Mode.Live ? 1 : rate;
      out[7] = mode;
      out[8] = mode === Mode.Rushing ? Math.min(1, rushAt / rushLen) : 0;
      out[9] = Math.min(1, Math.sqrt(outPow / Math.max(1, 2 * meterN)) * 2.6);
      out[10] = flash;
      out[11] = windowSec;
      outPow = 0;
      meterN = 0;
    },
  };
}

const def: DspDef = {
  id: "black-hole",
  name: "Black Hole",
  params: [
    { id: "pull", label: "Pull", min: 0, max: 1, def: 0, tip: "How close the stream is: time slows, stops, then runs backwards" },
    { id: "mass", label: "Mass", min: 0, max: 1, def: 0.5, tip: "A heavier hole grabs sooner" },
    { id: "smear", label: "Smear", min: 0, max: 1, def: 0.4, tip: "A tail that thickens as things fall in" },
    { id: "swirl", label: "Swirl", min: 0, max: 1, def: 0.4, tip: "Circles the sound left and right, faster near the hole" },
    { id: "rebound", label: "Rebound", min: 0, max: 1, def: 0.55, tip: "How hard time springs forward when you let go" },
  ],
  triggers: [{ id: "invert", label: "Turn inside out", tip: "Everything swallowed rushes back and lands on a downbeat" }],
  meters: ["rms", "low", "mid", "high", "closeness", "lag", "rate", "mode", "rush", "out", "flash", "window"],
  tailSec: 8,
  create,
};

export default def;
