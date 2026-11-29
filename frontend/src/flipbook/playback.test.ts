import { describe, expect, it } from "vitest";
import type { SoundSource } from "./api";
import { createPlayer, type PlayerContext } from "./playback";
import type { FlipCue, FlipDoc, FlipFrame } from "./types";

class FakeNode {
  starts: { when: number; offset: number }[] = [];
  stops: (number | undefined)[] = [];
  buffer: unknown = null;
  gain = { value: 1 };
  connect(): void {}
  disconnect(): void {}
  start(when: number, offset = 0): void {
    this.starts.push({ when, offset });
  }
  stop(when?: number): void {
    this.stops.push(when);
  }
}

class FakeCtx {
  currentTime = 0;
  state = "running";
  destination = {};
  sources: FakeNode[] = [];
  gains: FakeNode[] = [];
  createBufferSource(): FakeNode {
    const n = new FakeNode();
    this.sources.push(n);
    return n;
  }
  createGain(): FakeNode {
    const n = new FakeNode();
    this.gains.push(n);
    return n;
  }
  asCtx(): AudioContext {
    return this as unknown as AudioContext;
  }
}

const buf = (seconds: number): AudioBuffer => ({ duration: seconds }) as unknown as AudioBuffer;

function frame(i: number, hold = 1): FlipFrame {
  return { id: `f${i}`, hold, inked: [], rev: 0 };
}

function makeDoc(over: Partial<FlipDoc> = {}): FlipDoc {
  return {
    version: 1,
    width: 64,
    height: 48,
    fps: 10,
    loop: false,
    paper: "#ffffff",
    inks: [],
    shown: 8,
    layers: [],
    // holds 2,1,1 at 10 fps: frames start at 0, 200, 300 ms; total 400 ms.
    frames: [frame(0, 2), frame(1), frame(2)],
    sounds: [],
    cues: [],
    cover: "",
    view: "",
    ...over,
  };
}

const cue = (id: string, lane: number, fr: string, sound = "s", gain = 0): FlipCue => ({ id, lane, frame: fr, sound, gain });

function setup(doc: FlipDoc, sounds?: Partial<SoundSource>) {
  const ctx = new FakeCtx();
  let pending: (() => void) | null = null;
  const raf = (cb: () => void) => {
    pending = cb;
    return 1;
  };
  const src: SoundSource = {
    sound: sounds?.sound ?? (() => Promise.resolve(buf(5))),
    music: sounds?.music ?? (() => Promise.resolve(null)),
  };
  const player = createPlayer(doc, src, { ctx: ctx.asCtx(), raf, caf: () => (pending = null) });
  /** Moves the clock and runs one animation frame. */
  const advance = async (s: number) => {
    ctx.currentTime += s;
    const cb = pending;
    pending = null;
    cb?.();
    await settle();
  };
  return { ctx, player, advance, hasFrame: () => pending !== null };
}

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const started = (ctx: FakeCtx) => ctx.sources.filter((s) => s.starts.length > 0);

describe("player: frames", () => {
  it("maps time to the frame and reports only index changes", async () => {
    const { player, advance } = setup(makeDoc());
    const seen: number[] = [];
    player.onFrame((i) => seen.push(i));
    player.play(0);
    expect(player.playing).toBe(true);
    await advance(0.05);
    await advance(0.1); // 150 ms: still frame 0 (holds 2 ticks = 200 ms)
    expect(seen).toEqual([0]);
    await advance(0.1); // 250 ms
    expect(seen).toEqual([0, 1]);
    await advance(0.06); // 310 ms
    expect(seen).toEqual([0, 1, 2]);
  });

  it("starts from the given frame and seeks while stopped", () => {
    const { player } = setup(makeDoc());
    const seen: number[] = [];
    player.onFrame((i) => seen.push(i));
    player.seek(2);
    player.seek(2);
    player.seek(1);
    expect(seen).toEqual([2, 1]);
  });

  it("stops by itself at the end of a non-looping play and keeps the last frame", async () => {
    const { player, advance } = setup(makeDoc());
    let stopped = 0;
    (player as unknown as { onStop(fn: () => void): void }).onStop(() => stopped++);
    const seen: number[] = [];
    player.onFrame((i) => seen.push(i));
    player.play(0);
    await advance(0.5);
    expect(player.playing).toBe(false);
    expect(stopped).toBe(1);
    expect(seen.at(-1)).toBe(2);
  });

  it("loops back to frame 0", async () => {
    const { player, advance } = setup(makeDoc({ loop: true }));
    const seen: number[] = [];
    player.onFrame((i) => seen.push(i));
    player.play(0);
    await advance(0.25);
    await advance(0.1);
    await advance(0.1); // 450 ms = 50 ms into loop 2
    expect(player.playing).toBe(true);
    expect(seen).toEqual([0, 1, 2, 0]);
  });
});

describe("player: cues", () => {
  it("schedules a cue 200 ms ahead, not earlier", async () => {
    const doc = makeDoc({ cues: [cue("c1", 0, "f2")] }); // at 300 ms
    const { ctx, player, advance } = setup(doc);
    player.play(0);
    await settle();
    expect(started(ctx)).toHaveLength(0); // horizon is 200 ms
    await advance(0.05); // horizon 250
    expect(started(ctx)).toHaveLength(0);
    await advance(0.06); // 110 ms: horizon 310
    const s = started(ctx);
    expect(s).toHaveLength(1);
    expect(s[0]?.starts[0]?.when).toBeCloseTo(0.3, 6);
    expect(s[0]?.starts[0]?.offset).toBe(0);
  });

  it("starts a cue at frame 0 right away and applies gain in dB", async () => {
    const doc = makeDoc({ cues: [cue("c1", 1, "f0", "s", -6)] });
    const { ctx, player } = setup(doc);
    player.play(0);
    await settle();
    expect(started(ctx)).toHaveLength(1);
    expect(ctx.gains[0]?.gain.value).toBeCloseTo(Math.pow(10, -6 / 20), 6);
  });

  it("cuts the previous cue on the same lane (monophonic) but not other lanes", async () => {
    const doc = makeDoc({ cues: [cue("a", 0, "f0"), cue("b", 0, "f1"), cue("c", 1, "f0")] });
    const { ctx, player, advance } = setup(doc);
    player.play(0);
    await advance(0.02);
    await advance(0.1); // horizon 320 ms: cue b at 200 ms scheduled
    const [a, c, b] = started(ctx);
    expect(a?.stops.at(-1)).toBeCloseTo(0.2, 6);
    expect(c?.stops).toHaveLength(0);
    expect(b?.starts[0]?.when).toBeCloseTo(0.2, 6);
  });

  it("repeats cues on every loop", async () => {
    const doc = makeDoc({ loop: true, cues: [cue("a", 0, "f1")] }); // 200 ms, then 600 ms
    const { ctx, player, advance } = setup(doc);
    player.play(0);
    await advance(0.1);
    await advance(0.4); // 500 ms: horizon 700
    const whens = started(ctx).map((s) => s.starts[0]?.when);
    expect(whens[0]).toBeCloseTo(0.2, 6);
    expect(whens[1]).toBeCloseTo(0.6, 6);
    expect(whens).toHaveLength(2);
  });

  it("does not schedule cues past the end when not looping", async () => {
    const doc = makeDoc({ cues: [cue("a", 0, "f2")] });
    const { ctx, player, advance } = setup(doc);
    player.play(0);
    await advance(0.2);
    await advance(0.1);
    await advance(0.5); // ended
    expect(started(ctx)).toHaveLength(1);
  });

  it("re-schedules on seek: pending cues are cancelled and the new position's cues start", async () => {
    const doc = makeDoc({ cues: [cue("a", 0, "f1"), cue("b", 1, "f2")] });
    const { ctx, player, advance } = setup(doc);
    player.play(0);
    await advance(0.05);
    await advance(0.01); // cue a (200 ms) scheduled, not yet started in audio time
    const first = started(ctx)[0];
    player.seek(2); // jump to 300 ms
    await settle();
    expect(first?.stops.length).toBeGreaterThan(0);
    const now = started(ctx);
    expect(now.at(-1)?.starts[0]?.when).toBeCloseTo(ctx.currentTime, 6); // cue b at the new position
  });

  it("update() picks up a new cue without stopping", async () => {
    const doc = makeDoc();
    const { ctx, player, advance } = setup(doc);
    player.play(0);
    await advance(0.05);
    player.update({ ...doc, cues: [cue("a", 2, "f2")] });
    expect(player.playing).toBe(true);
    await advance(0.1); // 150 ms, horizon 350
    expect(started(ctx)).toHaveLength(1);
  });

  it("update() applies new holds without stopping", async () => {
    const doc = makeDoc();
    const { player, advance } = setup(doc);
    const seen: number[] = [];
    player.onFrame((i) => seen.push(i));
    player.play(0);
    await advance(0.05);
    player.update({ ...doc, frames: [frame(0, 1), frame(1, 1), frame(2, 4)] });
    await advance(0.2); // 250 ms: frames now start 0,100,200
    expect(seen.at(-1)).toBe(2);
  });

  it("skips muted lanes and master mute", async () => {
    const doc = makeDoc({ cues: [cue("a", 0, "f0"), cue("b", 1, "f0")] });
    const m = setup(doc);
    m.player.setMuted([true, false, false, false], false);
    m.player.play(0);
    await settle();
    expect(started(m.ctx)).toHaveLength(1);

    const all = setup(doc);
    all.player.setMuted([], true);
    all.player.play(0);
    await settle();
    expect(started(all.ctx)).toHaveLength(0);
  });

  it("stops a sounding cue when its lane gets muted", async () => {
    const doc = makeDoc({ cues: [cue("a", 0, "f0")] });
    const { ctx, player } = setup(doc);
    player.play(0);
    await settle();
    player.setMuted([true], false);
    expect(started(ctx)[0]?.stops.length).toBeGreaterThan(0);
  });

  it("starts a late-decoded cue partway in, and drops one that has already finished", async () => {
    const doc = makeDoc({ cues: [cue("a", 0, "f0", "late"), cue("b", 1, "f0", "gone")] });
    const resolvers: Record<string, (b: AudioBuffer) => void> = {};
    const { ctx, player } = setup(doc, {
      sound: (id) => new Promise<AudioBuffer | null>((r) => (resolvers[id] = r)),
    });
    player.play(0);
    ctx.currentTime = 0.5;
    resolvers.late?.(buf(2));
    resolvers.gone?.(buf(0.3));
    await settle();
    const s = started(ctx);
    expect(s).toHaveLength(1);
    expect(s[0]?.starts[0]?.offset).toBeCloseTo(0.5, 6);
    expect(s[0]?.starts[0]?.when).toBeCloseTo(0.5, 6);
  });

  it("ignores cues whose frame is gone", async () => {
    const doc = makeDoc({ cues: [cue("a", 0, "nope")] });
    const { ctx, player } = setup(doc);
    player.play(0);
    await settle();
    expect(started(ctx)).toHaveLength(0);
  });
});

describe("player: music", () => {
  const music = { file: "music/a.mp3", name: "a", source: "", offsetMs: 12000, gain: -6, durationMs: 60000 };

  it("plays from 0 with offsetMs into the file and is cut at the end when not looping", async () => {
    const { ctx, player } = setup(makeDoc({ music }), { music: () => Promise.resolve(buf(60)) });
    player.play(0);
    await settle();
    const m = started(ctx)[0];
    expect(m?.starts[0]?.offset).toBeCloseTo(12, 6);
    expect(m?.stops.at(-1)).toBeCloseTo(0.4, 6);
    expect(ctx.gains[0]?.gain.value).toBeCloseTo(Math.pow(10, -6 / 20), 6);
  });

  it("starts at the played frame's time plus the offset, and isn't cut when looping", async () => {
    const { ctx, player } = setup(makeDoc({ music, loop: true }), { music: () => Promise.resolve(buf(60)) });
    player.play(1); // 200 ms in
    await settle();
    const m = started(ctx)[0];
    expect(m?.starts[0]?.offset).toBeCloseTo(12.2, 6);
    expect(m?.stops).toHaveLength(0);
  });

  it("keeps the same music running across a loop (no restart)", async () => {
    const { ctx, player, advance } = setup(makeDoc({ music, loop: true }), { music: () => Promise.resolve(buf(60)) });
    player.play(0);
    await advance(0.35);
    await advance(0.2);
    expect(started(ctx)).toHaveLength(1);
  });

  it("is silent when muted", async () => {
    const { ctx, player } = setup(makeDoc({ music }), { music: () => Promise.resolve(buf(60)) });
    player.setMuted([], true);
    player.play(0);
    await settle();
    expect(ctx.gains[0]?.gain.value).toBe(0);
  });

  it("stops the music on stop()", async () => {
    const { ctx, player } = setup(makeDoc({ music }), { music: () => Promise.resolve(buf(60)) });
    player.play(0);
    await settle();
    player.stop();
    expect(player.playing).toBe(false);
    expect(started(ctx)[0]?.stops.length).toBeGreaterThanOrEqual(2);
  });
});

describe("player: lifecycle", () => {
  it("dispose stops playback and ignores later calls", async () => {
    const { ctx, player } = setup(makeDoc({ cues: [cue("a", 0, "f0")] }));
    player.play(0);
    await settle();
    player.dispose();
    expect(player.playing).toBe(false);
    player.play(0);
    expect(player.playing).toBe(false);
    expect(started(ctx)).toHaveLength(1);
  });

  it("a PlayerContext fake satisfies the type", () => {
    const c: PlayerContext = new FakeCtx() as unknown as PlayerContext;
    expect(c.currentTime).toBe(0);
  });
});
