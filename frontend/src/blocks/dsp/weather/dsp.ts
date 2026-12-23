/**
 * Weather: a climate over the whole sound. Wind pans and widens it in gusts,
 * rain is fine grains of its last moments, fog is a long dark reverb, pressure
 * is the low end, lightning is a burst of high grains over thunder. A front
 * brings the storm in: by hand, or timed to arrive on a given bar, over the
 * eight bars before it. Everything moves slowly, and together.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { Fdn } from "../lib/fdn";
import { Biquad, Svf } from "../lib/filters";
import { mulberry32 } from "../lib/math";
import { Bands } from "../geode/bands";
import { Leveller } from "../thing/level";

/** Meters: rms, low, mid, high, gust, pan, front, storm, rain, fog, wind, pressure, flash age, flash x, flashes, thunder. */
export const WEATHER_METERS = 16;
const GRAINS = 40;

/** How far the front has come at `beat`, when the storm is timed for the downbeat of `bar`. */
export function frontAt(bar: number, beat: number): number {
  const lands = (bar - 1) * 4;
  return Math.max(0, Math.min(1, (beat - (lands - 32)) / 32));
}

interface Grain {
  left: number;
  len: number;
  at: number;
  rate: number;
  l: number;
  r: number;
  wait: number;
}

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  let size = 1;
  while (size < sr * 4) size *= 2;
  const mask = size - 1;
  const buf = new Float32Array(size);
  const grains: Grain[] = Array.from({ length: GRAINS }, () => ({ left: 0, len: 1, at: 0, rate: 1, l: 0, r: 0, wait: 0 }));
  const win = new Float32Array(513);
  for (let i = 0; i <= 512; i++) win[i] = Math.sin((Math.PI * i) / 512) ** 2;
  const bands = new Bands(sr);
  const level = new Leveller(sr, 0.7);
  const fdn = new Fdn(sr);
  const shelfL = new Biquad();
  const shelfR = new Biquad();
  const fogL = new Svf();
  const fogR = new Svf();
  const side = new Float32Array(Math.ceil(sr * 0.02) + 2);
  let sw = 0;
  const t1 = new Svf();
  const t2 = new Svf();
  const crack = new Svf().set(sr, 1400, 0.7);
  let rand = mulberry32(seed * 7 + 11);
  let w = 0;
  let time = 0;
  // the climate as it is now: every value drifts toward what is asked
  let wind = 0;
  let rain = 0;
  let fog = 0;
  let press = 0.5;
  let storm = 0;
  let front = 0;
  let fresh = true;
  let gust = 0.5;
  let pan = 0;
  let due = 0; // samples to the next raindrop
  let flashAge = 99;
  let flashX = 0.5;
  let flashes = 0;
  let thunder = 99;
  let thunderGain = 0;
  let boom = 0;
  let roll = 0;
  let rollTo = 0;
  let pendingBolt = -1;
  let lastBeat = -1;
  let dry = 0;
  let thunderEnv = 0;
  const dryL = new Float32Array(128);
  const dryR = new Float32Array(128);

  const smoothNoise = (x: number, k: number): number => {
    const i = Math.floor(x);
    const f = x - i;
    const h = (n: number) => {
      let t = Math.imul(n + seed * 131 + k * 977, 0x2c1b3c6d);
      t ^= t >>> 15;
      t = Math.imul(t, 0x297a2d39);
      return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
    };
    const u = f * f * (3 - 2 * f);
    return h(i) * (1 - u) + h(i + 1) * u;
  };

  function grain(back: number, len: number, rate: number, gain: number, at: number, wait: number): void {
    const g = grains.find((x) => x.left <= 0);
    if (!g) return;
    const n = Math.max(32, Math.round(len * sr));
    // start far enough back that a fast grain never reaches the present
    const need = Math.max(0, (rate - 1) * n) + 8;
    g.at = w - Math.max(need, back * sr);
    g.len = g.left = n;
    g.rate = rate;
    g.wait = Math.round(wait * sr);
    const th = ((Math.max(-1, Math.min(1, at)) + 1) * Math.PI) / 4;
    g.l = gain * Math.cos(th);
    g.r = gain * Math.sin(th);
  }

  function strike(x: number): void {
    flashAge = 0;
    flashX = x;
    flashes++;
    thunder = 0;
    thunderGain = Math.max(0.1, Math.min(0.45, Math.sqrt(dry) * 1.7));
    const rates = [2, 3, 4, 2, 4, 3, 2, 1.5, 4, 2, 3, 4];
    for (let i = 0; i < 12; i++) grain(0.04 + rand() * 0.45, 0.05 + rand() * 0.1, rates[i]!, 0.9 * (1 - i / 18), x * 2 - 1 + (rand() - 0.5) * 0.9, i * 0.021 + rand() * 0.02);
  }

  function reset(): void {
    buf.fill(0);
    side.fill(0);
    grains.forEach((g) => (g.left = 0));
    bands.reset();
    level.reset();
    fdn.reset();
    for (const f of [shelfL, shelfR, fogL, fogR, t1, t2, crack]) f.reset();
    // thunder retunes these only every 128 samples: what it last asked for must not carry over
    t1.setGK(0.1, Math.SQRT2);
    t2.setGK(0.1, Math.SQRT2);
    rand = mulberry32(seed * 7 + 11);
    w = sw = time = due = flashes = 0;
    flashAge = thunder = 99;
    boom = roll = rollTo = thunderEnv = dry = 0;
    pan = 0;
    gust = 0.5;
    fresh = true;
    pendingBolt = -1;
    lastBeat = -1;
  }

  function process(b: DspBlock): void {
    const n = b.n;
    const p = b.p;
    const dt = n / sr;
    const bar = p[7]!;
    const lean = p[5]!;
    const wantFront = bar > 0.5 ? frontAt(bar, b.beat) : p[6]!;
    const slow = fresh ? 1 : 1 - Math.exp(-dt / 0.9);
    front += (wantFront - front) * slow;
    const sf = p[4]! * front;
    wind += (Math.min(1, p[0]! + sf * 0.45) - wind) * slow;
    rain += (Math.min(1, p[1]! + sf * sf * 0.7) - rain) * slow;
    fog += (Math.min(1, p[2]! + sf * 0.12) - fog) * slow;
    press += (Math.max(0, Math.min(1, p[3]! + sf * 0.25)) - press) * slow;
    storm += (sf - storm) * slow;
    fresh = false;
    time += dt;

    // gusts: two speeds of seeded wander
    gust = smoothNoise(time * 0.45, 1) * 0.65 + smoothNoise(time * 1.7, 2) * 0.35;
    const wantPan = Math.max(-0.92, Math.min(0.92, ((gust - 0.5) * 2.6 - lean * 0.45) * wind));
    pan += (wantPan - pan) * (1 - Math.exp(-dt / 0.12));
    const db = (press - 0.5) * 18;
    shelfL.set("lowshelf", sr, 170, 0.7, db);
    shelfR.set("lowshelf", sr, 170, 0.7, db);
    const cut = 19000 * (800 / 19000) ** (fog ** 1.1) * (1 - 0.3 * wind * smoothNoise(time * 0.9, 3));
    fogL.set(sr, cut, 0.6);
    fogR.set(sr, cut, 0.6);
    fdn.set({ size: 1.2 + fog * 0.7, decay: 1.4 + fog * 7 + storm * 1.5, brightness: 0.3 - fog * 0.18, lowCut: 0.3 });

    // lightning strikes on its own once the storm is really here, on the beat
    const beatNow = Math.floor(b.beat);
    if (b.playing && beatNow !== lastBeat) {
      lastBeat = beatNow;
      if (storm > 0.35 && flashAge > 2.5 && rand() < (storm - 0.35) * (beatNow % 4 === 0 ? 0.55 : 0.04)) pendingBolt = rand();
    }
    if (pendingBolt >= 0) {
      strike(pendingBolt);
      pendingBolt = -1;
    }

    const rate = rain * rain * 55; // drops a second
    const wide = 0.4 + 0.6 * wind;
    const th = ((pan + 1) * Math.PI) / 4;
    const gl = Math.cos(th) * Math.SQRT2;
    const gr = Math.sin(th) * Math.SQRT2;
    const widen = 1 + wind * 1.1;
    const lag = Math.round(sr * 0.0113);
    const fogWet = fog * 0.8;
    const dryCut = 1 - fog * 0.35 - rain * 0.2;
    const inL = b.in.L;
    const inR = b.in.R;
    const oL = b.out.L;
    const oR = b.out.R;
    let dSum = 0;
    for (let i = 0; i < n; i++) {
      const l = inL[i]!;
      const r = inR[i]!;
      dryL[i] = l;
      dryR[i] = r;
      const m = (l + r) * 0.5;
      bands.push(m);
      dSum += m * m;
      buf[w & mask] = m;

      // pressure, then fog
      let yl = shelfL.tick(l);
      let yr = shelfR.tick(r);
      fogL.tick(yl);
      fogR.tick(yr);
      yl = fogL.low;
      yr = fogR.low;

      // wind: wider, and leaning with the gusts
      const mid = (yl + yr) * 0.5;
      side[sw] = mid;
      const late = side[(sw - lag + side.length) % side.length]!;
      sw = sw + 1 === side.length ? 0 : sw + 1;
      const s = (yl - yr) * 0.5 * widen + late * wind * 0.5;
      yl = (mid + s) * gl * dryCut;
      yr = (mid - s) * gr * dryCut;

      // rain
      if (rate > 0.05 && --due <= 0) {
        due = Math.round((sr / rate) * (0.3 + 1.4 * rand()));
        const pitch = [2, 2, 2, 1.498, 3, 1, 0.5, 4][Math.floor(rand() * 8)]!;
        grain(0.05 + rand() * (0.3 + 1.6 * storm), 0.02 + rand() * rand() * 0.11, pitch, 0.55 + rand() * 0.5, (rand() * 2 - 1) * wide + pan * 0.4, 0);
      }
      let rl = 0;
      let rr = 0;
      for (let k = 0; k < GRAINS; k++) {
        const g = grains[k]!;
        if (g.left <= 0) continue;
        if (g.wait > 0) {
          g.wait--;
          g.at += 1;
          continue;
        }
        const at = g.at;
        const j = Math.floor(at);
        const f = at - j;
        const v = (buf[j & mask]! * (1 - f) + buf[(j + 1) & mask]! * f) * win[((g.left * 512) / g.len) | 0]!;
        rl += v * g.l;
        rr += v * g.r;
        g.at += g.rate;
        g.left--;
      }

      fdn.tick((yl + rl * 0.8) * 0.6, (yr + rr * 0.8) * 0.6);
      yl += rl + fdn.left * fogWet;
      yr += rr + fdn.right * fogWet;

      // thunder: it arrives a moment after the flash, and rolls
      if (thunder < 3.6) {
        const t = thunder - 0.11;
        if (t >= 0) {
          if ((i & 127) === 0) {
            t1.set(sr, 260 * Math.exp(-t * 1.6) + 55, 0.8);
            t2.set(sr, 420 * Math.exp(-t * 2.4) + 80, 0.6);
            if (rand() < 0.02 * 7) rollTo = rand();
          }
          roll += (rollTo - roll) * (30 / sr);
          const env = Math.min(1, t * 60) * Math.exp(-t * 1.5) * (0.45 + roll);
          const noise = rand() * 2 - 1;
          t1.tick(noise);
          t2.tick(t1.low);
          crack.tick(noise);
          boom += 6.283185 * (30 + 45 * Math.exp(-t * 4)) / sr;
          const v = (t2.low * 5 + Math.sin(boom) * 0.6 * Math.exp(-t * 2) + crack.band * 0.6 * Math.exp(-t * 22)) * env * thunderGain;
          yl += v;
          yr += v;
          thunderEnv = env;
        }
        thunder += 1 / sr;
      }
      oL[i] = yl;
      oR[i] = yr;
      w++;
    }
    dry = dSum / n + (dry - dSum / n) * Math.exp(-dt / 0.6);
    flashAge += dt;
    if (thunder >= 3.6) thunderEnv = 0;
    level.run(dryL, dryR, oL, oR, n);
  }

  return {
    process,
    trigger(id, value) {
      if (id === "bolt") pendingBolt = Math.max(0, Math.min(1, value));
    },
    reset,
    meter(out) {
      bands.read(out, 0);
      out[4] = gust;
      out[5] = pan;
      out[6] = front;
      out[7] = storm;
      out[8] = rain;
      out[9] = fog;
      out[10] = wind;
      out[11] = press;
      out[12] = flashAge;
      out[13] = flashX;
      out[14] = flashes;
      out[15] = thunderEnv;
    },
  };
}

const unit = (id: string, label: string, def: number, tip: string) => ({ id, label, min: 0, max: 1, def, tip });

const def: DspDef = {
  id: "weather",
  name: "Weather",
  params: [
    unit("wind", "Wind", 0.3, "Gusts that pan and widen the sound"),
    unit("rain", "Rain", 0.35, "Fine grains of the last moments, mostly an octave up"),
    unit("fog", "Fog", 0.25, "A dark, long reverb and less top"),
    unit("press", "Pressure", 0.5, "The low end: down is thin, up is heavy"),
    unit("storm", "Storm", 0.55, "How bad it gets once the front is overhead: more of everything, and lightning"),
    { id: "lean", label: "Wind from", min: -1, max: 1, def: -0.6, tip: "Which side the weather comes from, in the picture and the pan" },
    unit("front", "Front", 0.35, "How far the storm has come in"),
    { id: "bar", label: "Storm at bar", min: 0, max: 256, def: 0, scale: "int", tip: "The front arrives on this bar, over the eight before it (0: you bring it in yourself)" },
  ],
  triggers: [{ id: "bolt", label: "Lightning", tip: "A burst of high grains over thunder" }],
  meters: ["rms", "low", "mid", "high", "gust", "pan", "front", "storm", "rain", "fog", "wind", "pressure", "flashAge", "flashX", "flashes", "thunder"],
  tailSec: 10,
  create,
};

export default def;
