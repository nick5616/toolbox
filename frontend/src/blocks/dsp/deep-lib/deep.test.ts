import { describe, expect, it } from "vitest";
import { DEVICES } from "../registry";
import { drift, generations } from "../telephone/plan";
import { Pitch, hzToMidi } from ".";

const SR = 48000;
const BPM = 120;
const BEAT = (SR * 60) / BPM;
const BAR = BEAT * 4;
const CHORD = [57, 60, 64, 69]; // A minor

type Sig = (i: number) => number;
interface Opts {
  seconds: number;
  params?: Record<string, number>;
  /** Changes and triggers at sample positions (applied at the block that holds them). */
  at?: Array<[number, { param?: Record<string, number>; trigger?: string }]>;
  aux?: Sig[];
  seed?: number;
  chord?: number[];
  block?: number;
}
interface Run {
  L: Float32Array;
  R: Float32Array;
  meters: Float32Array[];
  share: number;
}

function run(id: string, input: Sig, o: Opts): Run {
  const def = DEVICES.get(id)!;
  const d = def.create({ sampleRate: SR, seed: o.seed ?? 7 });
  const total = Math.floor((o.seconds * SR) / 128) * 128;
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  const mk = () => ({ L: new Float32Array(128), R: new Float32Array(128) });
  const p = Float32Array.from(def.params.map((q) => o.params?.[q.id] ?? q.def));
  const block = { n: 128, in: mk(), out: mk(), aux: (o.aux ?? []).map(mk), p, sec: 0, beat: 0, bpm: BPM, playing: true, chord: o.chord ?? CHORD };
  const meters: Float32Array[] = [];
  const todo = [...(o.at ?? [])].sort((a, b) => a[0] - b[0]);
  let spent = 0;
  for (let f = 0; f < total; f += 128) {
    while (todo.length && todo[0]![0] <= f) {
      const [, what] = todo.shift()!;
      for (const [k, v] of Object.entries(what.param ?? {})) p[def.params.findIndex((q) => q.id === k)] = v;
      if (what.trigger) d.trigger?.(what.trigger, 1);
    }
    for (let i = 0; i < 128; i++) block.in.L[i] = block.in.R[i] = input(f + i);
    (o.aux ?? []).forEach((s, k) => {
      for (let i = 0; i < 128; i++) block.aux[k]!.L[i] = block.aux[k]!.R[i] = s(f + i);
    });
    block.sec = f / SR;
    block.beat = f / BEAT;
    const t0 = performance.now();
    d.process(block);
    spent += performance.now() - t0;
    L.set(block.out.L, f);
    R.set(block.out.R, f);
    if (f % 4096 === 0) {
      const m = new Float32Array(def.meters?.length ?? 1);
      d.meter?.(m);
      meters.push(m);
    }
  }
  return { L, R, meters, share: spent / ((total / SR) * 1000) };
}

const TAU = Math.PI * 2;
const sine = (hz: number, g = 0.3): Sig => (i) => g * Math.sin((TAU * hz * i) / SR);
const noise = (g = 0.3, seed = 1): Sig => (i) => {
  let s = Math.imul((i + 1) ^ Math.imul(seed, 0x9e3779b1), 0x85ebca6b);
  s ^= s >>> 13;
  s = Math.imul(s, 0xc2b2ae35);
  s ^= s >>> 16;
  return ((s >>> 0) / 4294967296 - 0.5) * 2 * g;
};
/** A decaying hit at the start of every `every` samples. */
const hits = (every: number, hz: number, g = 0.6): Sig => (i) => {
  const t = i % every;
  return g * Math.sin((TAU * hz * t) / SR) * Math.exp(-t / (SR * 0.04));
};
const rms = (a: Float32Array, from = 0, to = a.length) => {
  let e = 0;
  for (let i = from; i < to; i++) e += a[i]! * a[i]!;
  return Math.sqrt(e / Math.max(1, to - from));
};
/** Level at one frequency (Goertzel). */
const tone = (a: Float32Array, hz: number, from = 0, to = a.length) => {
  let re = 0;
  let im = 0;
  for (let i = from; i < to; i++) {
    re += a[i]! * Math.cos((TAU * hz * i) / SR);
    im += a[i]! * Math.sin((TAU * hz * i) / SR);
  }
  return (2 * Math.hypot(re, im)) / (to - from);
};
const db = (r: number) => 20 * Math.log10(r + 1e-12);
const same = (a: Float32Array, b: Float32Array, from = 0, to = a.length) => {
  let worst = 0;
  for (let i = from; i < to; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
  return worst;
};
const render = (s: Sig, n: number) => Float32Array.from({ length: n }, (_, i) => s(i));
const f0 = (a: Float32Array, end: number) => new Pitch(SR).of(a, end, a.length);

const cpu: Record<string, number> = {};

describe("Couples Therapy", () => {
  // the voice: 2.2 kHz all the time, 1 kHz in even beats. The guitar: 150 Hz all the time, 1 kHz in every beat's first half.
  const a: Sig = (i) => sine(2200, 0.3)(i) + (Math.floor(i / BEAT) % 2 === 0 ? sine(1000, 0.2)(i) : 0);
  const b: Sig = (i) => sine(150, 0.3)(i) + (i % BEAT < BEAT / 2 ? sine(1000, 0.2)(i) : 0);
  const seats = { a: 0, b: 1, room: 1 };
  const inA = run("couples", a, { seconds: 4, params: { ...seats, lane: 0 }, aux: [a, b] });
  const inB = run("couples", b, { seconds: 4, params: { ...seats, lane: 1 }, aux: [a, b] });
  cpu.couples = inA.share;
  const dry = render(a, inA.L.length);

  it("ducks only the fighting band, only while they fight", () => {
    // both on 1 kHz: first half of beat 2 (beat index 2)
    const fight = [Math.round(2 * BEAT) + 4000, Math.round(2.5 * BEAT)] as const;
    // only the voice on 1 kHz
    const alone = [Math.round(2.5 * BEAT) + 8000, Math.round(3 * BEAT)] as const;
    const cutA = db(tone(inA.L, 1000, ...fight)) - db(tone(dry, 1000, ...fight));
    const cutB = db(tone(inB.L, 1000, ...fight)) - db(tone(render(b, inB.L.length), 1000, ...fight));
    expect(Math.min(cutA, cutB)).toBeLessThan(-4);
    expect(Math.abs(db(tone(inA.L, 1000, ...alone)) - db(tone(dry, 1000, ...alone)))).toBeLessThan(1.2);
    expect(Math.abs(db(tone(inA.L, 2200, ...fight)) - db(tone(dry, 2200, ...fight)))).toBeLessThan(1.5);
    expect(Math.abs(db(tone(inB.L, 150, ...fight)) - db(tone(render(b, inB.L.length), 150, ...fight)))).toBeLessThan(1.5);
  });

  it("total masking falls", () => {
    const masking = (x: Float32Array, y: Float32Array) => {
      let m = 0;
      for (let f = SR; f + 2400 < x.length; f += 2400) for (const hz of [150, 1000, 2200]) m += Math.min(tone(x, hz, f, f + 2400), tone(y, hz, f, f + 2400));
      return m;
    };
    const before = masking(dry, render(b, inB.L.length));
    const after = masking(inA.L, inB.L);
    console.log(`couples: masking ${(db(after / before)).toFixed(1)} dB`);
    expect(after).toBeLessThan(before * 0.72);
  });

  it("the stick decides who gives way, and turns alternate by bar", () => {
    const held = run("couples", a, { seconds: 3, params: { ...seats, lane: 0, stick: -1 }, aux: [a, b] });
    const lost = run("couples", a, { seconds: 3, params: { ...seats, lane: 0, stick: 1 }, aux: [a, b] });
    const at = [Math.round(2 * BEAT) + 4000, Math.round(2.5 * BEAT)] as const;
    expect(tone(held.L, 1000, ...at)).toBeGreaterThan(tone(lost.L, 1000, ...at) * 1.5);
    const turns = run("couples", a, { seconds: 4, params: { ...seats, lane: 0, room: 0, turns: 1 }, aux: [a, b] });
    expect(rms(turns.L, BAR + 4000, 2 * BAR)).toBeLessThan(rms(turns.L, 4000, BAR) * 0.15);
  });

  it("a channel that isn't seated passes bit for bit", () => {
    const out = run("couples", a, { seconds: 1, params: { ...seats, lane: 5 }, aux: [a, b] });
    expect(same(out.L, render(a, out.L.length))).toBe(0);
  });
});

describe("Skin Swap", () => {
  const tune = [220, 330, 262, 392];
  // the body: a plain sine melody, a note a beat, sounding for 60% of it
  const body: Sig = (i) => {
    const n = Math.floor(i / BEAT) % 4;
    const t = i % BEAT;
    return t < BEAT * 0.6 ? 0.4 * Math.sin((TAU * tune[n]! * t) / SR) * Math.min(1, t / 200, (BEAT * 0.6 - t) / 200) : 0;
  };
  // the skin: a buzzy saw at 147 Hz, never changing
  const skin: Sig = (i) => 0.3 * (2 * (((i * 147) / SR) % 1) - 1);
  const out = run("skin-swap", body, { seconds: 10, params: { body: 0, skin: 1, lane: 0 }, aux: [body, skin] });
  cpu["skin-swap"] = out.share;
  const env = (a: Float32Array) => {
    const e: number[] = [];
    for (let f = 4 * SR; f + 960 < a.length; f += 960) e.push(rms(a, f, f + 960));
    return e;
  };

  it("keeps the rhythm", () => {
    const x = env(out.L);
    const y = env(render(body, out.L.length));
    const mean = (v: number[]) => v.reduce((s, q) => s + q, 0) / v.length;
    const mx = mean(x);
    const my = mean(y);
    let c = 0;
    let vx = 0;
    let vy = 0;
    x.forEach((v, i) => {
      c += (v - mx) * (y[i]! - my);
      vx += (v - mx) ** 2;
      vy += (y[i]! - my) ** 2;
    });
    const r = c / Math.sqrt(vx * vy);
    console.log(`skin swap: envelope correlation ${r.toFixed(3)}`);
    expect(r).toBeGreaterThan(0.93);
  });

  it("keeps the tune, and takes the other's harmonics", () => {
    let good = 0;
    let all = 0;
    let bodyUp = 0;
    let outUp = 0;
    for (let beat = 8; beat < 19; beat++) {
      const from = Math.round(beat * BEAT + BEAT * 0.12);
      const to = Math.round(beat * BEAT + BEAT * 0.55);
      const want = tune[beat % 4]!;
      for (let end = from + 4096; end <= to; end += 1500) {
        const got = f0(out.L, end);
        all++;
        if (got && Math.abs(hzToMidi(got) - hzToMidi(want)) < 1) good++;
      }
      outUp += (tone(out.L, want * 2, from, to) + tone(out.L, want * 3, from, to)) / tone(out.L, want, from, to);
      bodyUp += (tone(render(body, to), want * 2, from, to) + tone(render(body, to), want * 3, from, to)) / tone(render(body, to), want, from, to);
    }
    console.log(`skin swap: right note ${Math.round((100 * good) / all)}%, upper harmonics ×${(outUp / bodyUp).toFixed(0)}`);
    expect(good / all).toBeGreaterThan(0.8);
    expect(outUp).toBeGreaterThan(bodyUp * 8);
  });

  it("says the same thing twice", () => {
    const again = run("skin-swap", body, { seconds: 10, params: { body: 0, skin: 1, lane: 0 }, aux: [body, skin] });
    expect(same(out.L, again.L)).toBe(0);
  });
});

describe("Telephone", () => {
  const gens = generations(7);
  // a bar of eight different in-key notes
  const notes = [220, 262, 330, 440, 330, 262, 220, 165];
  const loop: Sig = (i) => {
    const s = Math.floor(i / (BEAT / 2)) % 8;
    const t = i % (BEAT / 2);
    return 0.4 * Math.sin((TAU * notes[s]! * t) / SR) * Math.min(1, t / 100) * Math.exp(-t / (SR * 0.2));
  };
  const at = (gen: number) => run("telephone", loop, { seconds: 8, params: { who: 0, lane: 0, gen } });
  const outs = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(at);
  cpu.telephone = outs[8]!.share;
  const dry = render(loop, outs[0]!.L.length);

  it("drifts further from the original with every listener", () => {
    const planned = gens.map(drift);
    for (let g = 1; g < planned.length; g++) expect(planned[g]!).toBeGreaterThan(planned[g - 1]!);
    const from = BAR * 2;
    const heard = outs.map((o) => {
      let e = 0;
      for (let i = from; i < from + BAR; i++) e += (o.L[i]! - dry[i]!) ** 2;
      return Math.sqrt(e / BAR);
    });
    console.log(`telephone: distance by listener ${heard.map((v) => v.toFixed(3)).join(" ")}; planned ${planned.map((v) => v.toFixed(1)).join(" ")}`);
    expect(heard[0]!).toBeLessThan(1e-6);
    for (let g = 1; g < heard.length; g++) expect(heard[g]!).toBeGreaterThan(heard[g - 1]! * 0.97);
    expect(heard[8]!).toBeGreaterThan(heard[1]! * 1.5);
  });

  it("stays in key", () => {
    const tones = [9, 0, 4];
    let ok = 0;
    let all = 0;
    for (const o of outs.slice(1)) {
      for (let s = 0; s < 16; s++) {
        const from = Math.round(BAR * 2 + (s * BAR) / 16);
        if (rms(o.L, from, from + BAR / 16) < 0.02) continue;
        const hz = f0(o.L, from + 4400);
        if (!hz) continue;
        all++;
        const pc = ((Math.round(hzToMidi(hz)) % 12) + 12) % 12;
        if (tones.includes(pc)) ok++;
      }
    }
    console.log(`telephone: ${Math.round((100 * ok) / all)}% of ${all} pitched slices on chord tones`);
    expect(ok / all).toBeGreaterThan(0.9);
  });

  it("repeats exactly, and another seed hears something else", () => {
    expect(same(outs[5]!.L, at(5).L)).toBe(0);
    expect(same(outs[5]!.L, run("telephone", loop, { seconds: 8, params: { who: 0, lane: 0, gen: 5 }, seed: 9 }).L)).toBeGreaterThan(0.05);
  });
});

describe("The Familiar", () => {
  // a part that plays one beat and rests one beat
  const part: Sig = (i) => (Math.floor(i / BEAT) % 2 === 0 ? hits(BEAT / 2, 220)(i) : 0);
  const fed = (appetite: number) => run("familiar", part, { seconds: 16, params: { appetite }, aux: [part] });
  const some = fed(0.55);
  const lots = fed(1);
  cpu.familiar = some.share;
  const added = (o: Run) => Float32Array.from(o.L, (v, i) => v - part(i));
  const onsets = (a: Float32Array) => {
    const at: number[] = [];
    let quiet = 2400;
    for (let i = 0; i < a.length; i++) {
      if (Math.abs(a[i]!) > 0.004) {
        if (quiet >= 2400) at.push(i);
        quiet = 0;
      } else quiet++;
    }
    return at;
  };

  it("at nothing it only listens", () => expect(same(fed(0).L, render(part, some.L.length))).toBe(0));
  it("answers in the gaps, on the grid, and more when fed", () => {
    const x = added(some);
    let inGap = 0;
    let onBeat = 0;
    for (let i = 0; i < x.length; i++) {
      if (Math.floor(i / BEAT) % 2 === 1) inGap += x[i]! ** 2;
      else onBeat += x[i]! ** 2;
    }
    const step = BEAT / 4;
    const at = onsets(x);
    const off = at.map((i) => Math.abs(i / step - Math.round(i / step)) * step);
    console.log(`familiar: ${at.length} answers (${onsets(added(lots)).length} when stuffed), ${(inGap / (inGap + onBeat) * 100).toFixed(0)}% of its sound in the gaps, worst ${((Math.max(...off) / SR) * 1000).toFixed(1)} ms off the grid`);
    expect(at.length).toBeGreaterThan(4);
    expect(inGap).toBeGreaterThan(onBeat * 1.5);
    expect(Math.max(...off)).toBeLessThan(0.012 * SR);
    expect(rms(added(lots))).toBeGreaterThan(rms(x) * 1.15);
  });
  it("sings chord tones", () => {
    const notes = some.meters.map((m) => Math.round(m[4]!)).filter((n) => n > 0);
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.every((n) => [9, 0, 4].includes(n % 12))).toBe(true);
  });
  it("says the same things on a replay", () => expect(same(some.L, fed(0.55).L)).toBe(0));
  it("still gets a word in when the song never stops", () => {
    const wall: Sig = (i) => sine(220, 0.3)(i) + hits(BEAT / 2, 330, 0.3)(i);
    const o = run("familiar", wall, { seconds: 32, params: { appetite: 0.6 }, aux: [wall] });
    const x = Float32Array.from(o.L, (v, i) => v - wall(i));
    let bars = 0;
    for (let b = 0; b < 16; b++) if (rms(x, b * BAR, (b + 1) * BAR) > 0.005) bars++;
    console.log(`familiar over a wall of sound: it spoke in ${bars} of 16 bars`);
    expect(bars).toBeGreaterThan(2);
    expect(bars).toBeLessThan(11);
  });
});

describe("Séance", () => {
  // a loud steady chord, faint hiss under it, and a loud burst with a long tail at 4 s
  const hiss = noise(0.004, 5);
  const song: Sig = (i) => {
    const t = i - 4 * SR;
    return sine(440, 0.4)(i) + sine(660, 0.25)(i) + hiss(i) + (t >= 0 ? 0.3 * Math.sin((TAU * 1500 * i) / SR) * Math.exp(-t / (SR * 0.7)) : 0);
  };
  const out = run("seance", song, { seconds: 7, params: { dim: 1 } });
  cpu.seance = out.share;
  const dry = render(song, out.L.length);

  it("takes the loud stuff away and keeps what was under it", () => {
    const at = [2 * SR, 4 * SR] as const;
    const loud = db(tone(out.L, 440, ...at)) - db(tone(dry, 440, ...at));
    // hiss: everything away from the two tones, measured at three quiet spots
    const quiet = (a: Float32Array) => [3100, 5200, 7900].reduce((s, hz) => s + tone(a, hz, ...at), 0);
    const kept = db(quiet(out.L)) - db(quiet(dry));
    console.log(`séance: the chord ${loud.toFixed(1)} dB, the hiss under it ${kept.toFixed(1)} dB (${(kept - loud).toFixed(0)} dB apart)`);
    expect(kept - loud).toBeGreaterThan(20);
  });
  it("hears the tail after the hit", () => {
    const early = tone(out.L, 1500, 4 * SR, 4.3 * SR) / tone(dry, 1500, 4 * SR, 4.3 * SR);
    const late = tone(out.L, 1500, 5.5 * SR, 6.5 * SR) / tone(dry, 1500, 5.5 * SR, 6.5 * SR);
    expect(late).toBeGreaterThan(early * 2);
  });
  it("lights up: nothing happens at all", () => {
    expect(same(run("seance", song, { seconds: 1 }).L, render(song, SR - (SR % 128)))).toBe(0);
  });
});

describe("Wrong Door", () => {
  const src: Sig = (i) => noise(0.15, 3)(i) + hits(BEAT, 60, 0.5)(i);
  const room = (walk: number) => run("wrong-door", src, { seconds: 3, params: { walk } });
  const rooms = [1, 2, 3, 4].map(room);
  cpu["wrong-door"] = rooms[2]!.share;

  it("the four rooms are different places", () => {
    const shape = (o: Run) => [80, 300, 700, 1100, 2100, 5000, 9000].map((hz) => {
      let s = 0;
      for (let f = SR; f + 4800 < o.L.length; f += 4800) s += tone(o.L, hz, f, f + 4800);
      return db(s);
    });
    const s = rooms.map(shape);
    let nearest = Infinity;
    for (let i = 0; i < 4; i++)
      for (let j = i + 1; j < 4; j++) nearest = Math.min(nearest, Math.sqrt(s[i]!.reduce((n, v, k) => n + (v - s[j]![k]!) ** 2, 0) / 7));
    console.log(`wrong door: the two most alike rooms still differ by ${nearest.toFixed(1)} dB rms across bands`);
    expect(nearest).toBeGreaterThan(5);
  });
  it("walking, even a leap from one end to the other, never clicks", () => {
    const low = sine(110, 0.3);
    const walked = run("wrong-door", low, { seconds: 3, at: [[SR, { param: { walk: 4 } }], [2 * SR, { param: { walk: 0.5 } }]] });
    const step = (a: Float32Array, from: number, to: number) => {
      let m = 0;
      for (let i = from + 1; i < to; i++) m = Math.max(m, Math.abs(a[i]! - a[i - 1]!));
      return m;
    };
    const settled = step(run("wrong-door", low, { seconds: 3, params: { walk: 4 } }).L, SR, 3 * SR - 200);
    const moving = step(walked.L, SR - 200, 2 * SR + SR / 2);
    console.log(`wrong door: biggest sample step while leaping ${moving.toFixed(4)}, standing in a room ${settled.toFixed(4)}`);
    expect(moving).toBeLessThan(Math.max(settled, 0.02) * 1.5);
  });
});

describe("Spill", () => {
  const snare = noise(0.2, 9);
  const groove: Sig = (i) => hits(BEAT, 70, 0.7)(i) + ((i + BEAT / 2) % BEAT < 4000 ? snare((i + BEAT / 2) % BEAT) * Math.exp(-((i + BEAT / 2) % BEAT) / 900) : 0);
  const knock = Math.round(BAR * 2 + BEAT * 1.3);
  const down = BAR * 3;
  const spill = (p: Record<string, number> = {}, seed = 7) => run("spill", groove, { seconds: 9, at: [[knock, { trigger: "knock" }]], params: p, seed });
  const out = spill();
  cpu.spill = out.share;
  const dry = render(groove, out.L.length);

  it("is something else until the downbeat, and the song itself from it", () => {
    expect(same(out.L, dry, 0, knock)).toBe(0);
    expect(same(out.L, dry, knock + 2000, down - 2000)).toBeGreaterThan(0.1);
    expect(same(out.L, dry, down, out.L.length)).toBeLessThan(1e-6);
  });
  it("bounces in shrinking steps that run into the downbeat", () => {
    const x = Float32Array.from(out.L);
    // attacks of the marbles
    const at: number[] = [];
    let before = 1;
    for (let i = knock + 200; i + 192 < down; i += 192) {
      const e = rms(x, i, i + 192);
      if (e > 0.02 && e > before * 1.5 && (!at.length || i - at[at.length - 1]! > 700)) at.push(i);
      before = e;
    }
    const half = (knock + down) / 2;
    console.log(`spill: ${at.length} attacks before the downbeat (${at.filter((i) => i < half).length} then ${at.filter((i) => i >= half).length}), settles at sample ${down}`);
    expect(at.length).toBeGreaterThan(8);
    expect(at.filter((i) => i >= half).length).toBeGreaterThan(at.filter((i) => i < half).length);
  });
  it("tilting moves the bunching, not the landing", () => {
    const early = spill({ tilt: -1 });
    const late = spill({ tilt: 1 });
    expect(same(early.L, late.L, knock, down)).toBeGreaterThan(0.1);
    for (const o of [early, late]) expect(same(o.L, dry, down, o.L.length)).toBeLessThan(1e-6);
  });
  it("spills the same way twice", () => expect(same(out.L, spill().L)).toBe(0));
});

describe("Gearbox", () => {
  // every beat has its own note, so where the sound came from can be told
  const note = [220, 277, 330, 415, 494, 587, 698, 831];
  const song: Sig = (i) => {
    const t = i % BEAT;
    return 0.4 * Math.sin((TAU * note[Math.floor(i / BEAT) % 8]! * t) / SR) * Math.min(1, t / 100, (BEAT - t) / 100);
  };
  const shift = (gear: number) =>
    run("gearbox", song, { seconds: 8, at: [[Math.round(BEAT * 5.5), { param: { clutch: 1 } }], [Math.round(BEAT * 5.6), { param: { gear } }], [Math.round(BEAT * 5.8), { param: { clutch: 0 } }]] });
  const at = (beat: number, f: number) => [Math.round(beat * BEAT + f * BEAT), Math.round(beat * BEAT + f * BEAT) + 4000] as const;
  const loudest = (a: Float32Array, r: readonly [number, number]) => [...note, ...note.map((n) => n / 2), ...note.map((n) => n * 2)].map((hz) => [hz, tone(a, hz, ...r)] as const).sort((x, y) => y[1] - x[1])[0]![0];
  const outs = [0, 1, 3, 4].map(shift);
  cpu.gearbox = outs[3]!.share;

  it("each gear does its ratio from the next beat", () => {
    const [rev, half, trip, dbl] = outs.map((o) => o.L);
    // beat 8 (note[0]) — double: the previous beat (note[7]) an octave up
    expect(loudest(dbl!, at(8, 0.1))).toBe(note[7]! * 2);
    // half: from the even beat, the first beat of the pair at half speed
    expect(loudest(half!, at(8, 0.4))).toBe(note[0]! / 2);
    expect(loudest(half!, at(9, 0.4))).toBe(note[0]! / 2);
    // reverse and triplet: last beat, at pitch
    expect(loudest(rev!, at(8, 0.4))).toBe(note[7]!);
    expect(loudest(trip!, at(8, 0.4))).toBe(note[7]!);
  });
  it("the clutch dumps on the beat, with a kick", () => {
    const x = outs[1]!.L;
    const straight = render(song, x.length);
    // held until beat 6: time hangs
    expect(same(x, straight, Math.round(BEAT * 5.7), Math.round(BEAT * 5.99))).toBeGreaterThan(0.1);
    const slam = run("gearbox", song, { seconds: 8, at: [[Math.round(BEAT * 5.5), { param: { clutch: 1 } }], [Math.round(BEAT * 5.8), { param: { clutch: 0 } }]] });
    expect(rms(slam.L, ...at(6, 0.02))).toBeGreaterThan(rms(straight, ...at(6, 0.02)) * 1.2);
    // and then it is the song again
    expect(same(slam.L, straight, Math.round(BEAT * 8), slam.L.length)).toBeLessThan(1e-5);
  });
  it("a shift without the clutch runs two gears against each other until the bar", () => {
    const miss = run("gearbox", song, { seconds: 8, at: [[Math.round(BEAT * 8.2), { param: { gear: 4 } }]] });
    const r = at(9, 0.1);
    const now = tone(miss.L, note[1]!, ...r);
    const next = tone(miss.L, note[0]! * 2, ...r);
    console.log(`gearbox: missed shift, old gear ${db(now).toFixed(0)} dB and new gear ${db(next).toFixed(0)} dB together`);
    expect(now).toBeGreaterThan(0.05);
    expect(next).toBeGreaterThan(0.05);
    expect(tone(miss.L, note[5]!, ...at(13, 0.1))).toBeLessThan(0.03);
  });
  it("straight is the song, bit for bit", () => expect(same(run("gearbox", song, { seconds: 2 }).L, render(song, 2 * SR - ((2 * SR) % 128)))).toBe(0));
});

describe("Undertow", () => {
  const groove: Sig = (i) => hits(BAR, 330, 0.7)(i) + sine(110, 0.1)(i);
  const down = BAR * 3;
  const out = run("undertow", groove, { seconds: 8, at: [[BAR * 2 + 100, { trigger: "pull" }]] });
  cpu.undertow = out.share;
  const dry = render(groove, out.L.length);

  it("swells into the downbeat and leaves it alone", () => {
    const wave = Float32Array.from(out.L, (v, i) => v - dry[i]!);
    const quarter = [0, 1, 2, 3].map((k) => tone(wave, 330, down - BAR + k * BEAT, down - BAR + (k + 1) * BEAT - 512));
    console.log(`undertow: swell by beat ${quarter.map((v) => db(v).toFixed(0)).join(" ")} dB; at the downbeat the difference is ${same(out.L, dry, down, down + BAR)}`);
    expect(quarter[3]!).toBeGreaterThan(quarter[0]! * 3);
    expect(rms(wave, down - BEAT / 2, down - 300)).toBeGreaterThan(0.03);
    expect(same(out.L, dry, down, out.L.length)).toBeLessThan(1e-6);
  });
  it("crosses a bar line when pulled further than a bar", () => {
    const far = run("undertow", groove, { seconds: 10, params: { beats: 8 }, at: [[BAR * 2 + 100, { trigger: "pull" }]] });
    const base = render(groove, far.L.length);
    expect(same(far.L, base, BAR * 3, BAR * 3 + BEAT)).toBeGreaterThan(1e-3);
    expect(same(far.L, base, BAR * 4, far.L.length)).toBeLessThan(1e-6);
  });
  it("is the same wave twice", () => expect(same(out.L, run("undertow", groove, { seconds: 8, at: [[BAR * 2 + 100, { trigger: "pull" }]] }).L)).toBe(0));
});

describe("Washing Line", () => {
  // two beats of "singing" (a gliding tone), two beats of nothing
  const voice: Sig = (i) => {
    const t = i % BAR;
    const breath = t > BEAT * 1.4 && t < BEAT * 1.5;
    return t < BEAT * 2 && !breath ? 0.3 * Math.sin((TAU * (300 + (t > BEAT * 1.5 ? 200 : 0)) * t) / SR) * Math.min(1, t / 300, (BEAT * 2 - t) / 300) : 0;
  };
  const out = run("washing-line", voice, { seconds: 8, params: { who: 0, lane: 0 } });
  cpu["washing-line"] = out.share;
  const dry = render(voice, out.L.length);

  it("repeats the last word into the gap and leaves the singing alone", () => {
    const x = Float32Array.from(out.L, (v, i) => v - dry[i]!);
    const gap = rms(x, BAR + BEAT * 2.6, BAR + BEAT * 3.8);
    const over = rms(x, BAR * 2 + 12000, BAR * 2 + BEAT * 2);
    console.log(`washing line: throws at ${db(gap).toFixed(0)} dB in the gap, ${db(over).toFixed(0)} dB once the singing is back`);
    expect(gap).toBeGreaterThan(0.02);
    expect(over).toBeLessThan(gap * 0.15);
    // what it repeats is the last word (500 Hz), not the start of the line
    expect(tone(x, 500, BAR + BEAT * 2.5, BAR + BEAT * 3.9)).toBeGreaterThan(tone(x, 300, BAR + BEAT * 2.5, BAR + BEAT * 3.9) * 2);
  });
  it("replays exactly", () => expect(same(out.L, run("washing-line", voice, { seconds: 8, params: { who: 0, lane: 0 } }).L)).toBe(0));
});

describe("cost", () => {
  it("all but two under 6 % of one core", () => {
    const part = noise(0.2, 2);
    const hit = hits(BEAT / 2, 220);
    const mix = Float32Array.from({ length: 8 * SR }, (_, i) => part(i) * 0.5 + hit(i));
    const src: Sig = (i) => mix[i]!;
    const engaged: Array<[string, Opts]> = [
      ["couples", { seconds: 8, params: { a: 0, b: 1, room: 1, lane: 0 }, aux: [src, src] }],
      ["skin-swap", { seconds: 8, params: { body: 0, skin: 1, lane: 0 }, aux: [src, src] }],
      ["telephone", { seconds: 8, params: { who: 0, lane: 0, gen: 8 } }],
      ["familiar", { seconds: 8, params: { appetite: 1 }, aux: [src, src, src, src] }],
      ["seance", { seconds: 8, params: { dim: 1 } }],
      ["wrong-door", { seconds: 8, params: { walk: 2.5 } }],
      ["spill", { seconds: 8, at: [[SR, { trigger: "knock" }], [5 * SR, { trigger: "knock" }]] }],
      ["gearbox", { seconds: 8, params: { gear: 4 } }],
      ["undertow", { seconds: 8, at: [[3 * SR, { trigger: "pull" }]] }],
      ["washing-line", { seconds: 8, params: { who: 0, lane: 0 } }],
    ];
    for (const [id, o] of engaged) {
      run(id, src, o);
      cpu[id] = run(id, src, o).share;
    }
    console.log("CPU share of real time:", Object.entries(cpu).map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`).join(", "));
    expect(Object.values(cpu).filter((v) => v > 0.06).length).toBeLessThanOrEqual(2);
  });
});
