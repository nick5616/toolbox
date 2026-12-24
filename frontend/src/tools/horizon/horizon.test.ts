import { beforeEach, describe, expect, it } from "vitest";
import {
  addParts,
  foldTempo,
  blocksOf,
  branchForStroke,
  copyBlock,
  drawBloom,
  emptyDoc,
  gathering,
  newBlock,
  paintCurve,
  resting,
  setBlocks,
  setResting,
  songBars,
  splitBlock,
  stretchBlock,
  toggleLock,
  valueAt,
  activePath,
  DIAL_BLOOM,
  GATHER_BARS,
  type Doc,
  type Part,
} from "./model";
import { songsOf } from "./art";
import { pinned } from "./pin";
import { inkBlocks, inkScene, partOfInk } from "./scene";
import { scoreOf } from "./score";
import { fitSong, playable, soften } from "./session";
import { useHorizon, firstState } from "./store";
import { horizonFrom, type Sample } from "./stroke";

const part = (path: string, role: string, bars = 4): Omit<Part, "id" | "color"> => ({
  path,
  name: path.split("/").pop()!.replace(".wav", ""),
  role: role as Part["role"],
  bars,
  grid: { bpm: 120, firstMs: 0, beatsPerBar: 4, confirmed: true } as unknown as Part["grid"],
  key: role === "drums" ? "" : "D minor",
  gainDb: 0,
  leaveAs: false,
  friends: [],
});

const three = (): Doc => addParts(emptyDoc(), [part("/a/drums.wav", "drums"), part("/a/bass.wav", "bass"), part("/a/chords.wav", "music")]);
const idOf = (d: Doc, name: string) => d.parts.find((p) => p.name === name)!.id;

describe("gathering", () => {
  it("plays what arrives, looped, with one kit and one bass", () => {
    const d = addParts(three(), [part("/a/drums two.wav", "drums")]);
    expect(gathering(d)).toBe(true);
    expect(songBars(d)).toBe(GATHER_BARS);
    expect(d.key).toBe("D minor");
    expect(resting(d, idOf(d, "drums"))).toBe(false);
    expect(resting(d, idOf(d, "drums two"))).toBe(true);
    const swapped = setResting(d, idOf(d, "drums two"), false);
    expect(resting(swapped, idOf(d, "drums"))).toBe(true);
    expect(resting(swapped, idOf(d, "drums two"))).toBe(false);
  });

  it("gives every part its own pigment and ignores a file it already has", () => {
    const d = three();
    expect(new Set(d.parts.map((p) => p.color)).size).toBe(3);
    expect(addParts(d, [part("/a/bass.wav", "bass")])).toBe(d);
  });

  it("pins what is playing, with no place until there is a horizon", () => {
    const d = setResting(three(), idOf(three(), "drums"), true);
    const pin = pinned(three(), 9)!;
    expect(pin.bar).toBe(-1);
    expect(pin.parts).toHaveLength(3);
    expect(d).toBeDefined();
  });
});

describe("editing stretches", () => {
  const song = () => {
    let d = three();
    d = { ...d, horizon: [{ bar: 0, height: 0.2, density: 0.5 }, { bar: 32, height: 0.9, density: 0.5 }] };
    return setBlocks(d, [{ ...newBlock(idOf(d, "chords"), 0, 16), id: "c" }]);
  };

  it("stretches from either end without moving the sound under the other", () => {
    const d = stretchBlock(song(), "c", "end", 24);
    expect(activePath(d).blocks[0]).toMatchObject({ bar: 0, bars: 24 });
    const e = stretchBlock(d, "c", "start", 4);
    expect(activePath(e).blocks[0]).toMatchObject({ bar: 4, bars: 20 });
  });

  it("copies after itself and cuts in two", () => {
    const c = copyBlock(song(), "c");
    expect(activePath(c.doc).blocks.map((b) => b.bar)).toEqual([0, 16]);
    const cut = splitBlock(song(), "c", 6);
    expect(activePath(cut).blocks.map((b) => [b.bar, b.bars])).toEqual([[0, 6], [6, 10]]);
  });

  it("draws the dial only where the hand went", () => {
    const d = drawBloom(song(), idOf(song(), "chords"), 0, 0, 1);
    expect(d).toBeDefined();
    const s = song();
    const drawn = drawBloom(s, s.parts[2]!.id, 4, 8, 1);
    const b = activePath(drawn).blocks[0]!;
    expect(valueAt(b.bloom, 6, DIAL_BLOOM)).toBe(1);
    expect(valueAt(b.bloom, 1, DIAL_BLOOM)).toBe(DIAL_BLOOM);
    expect(valueAt(b.bloom, 12, DIAL_BLOOM)).toBe(DIAL_BLOOM);
    expect(inkBlocks("p", b, undefined).map((x) => x.stage)).toEqual(["bloom", "sprout", "bloom"]);
  });

  it("leaves Bloom alone when the part is to be left as is", () => {
    const s = song();
    const kept = { ...s, parts: s.parts.map((p) => ({ ...p, leaveAs: true })) };
    expect(drawBloom(kept, kept.parts[2]!.id, 0, 8, 1)).toBe(kept);
  });

  it("paints a curve without disturbing the ends", () => {
    const c = paintCurve([], 8, 2, 4, 1, 0);
    expect(valueAt(c, 3, 0)).toBe(1);
    expect(valueAt(c, 0, 0)).toBe(0);
    expect(valueAt(c, 8, 0)).toBe(0);
  });

  it("keeps a grown path as a trail and carries locked stretches to the new one", () => {
    const d = toggleLock(song(), "c");
    const b = branchForStroke(d);
    expect(b.paths).toHaveLength(2);
    expect(b.activeId).not.toBe(d.activeId);
    expect(activePath(b).blocks.map((x) => x.id)).toEqual(["c"]);
    expect(blocksOf(b, d.activeId)).toHaveLength(1);
  });
});

describe("what plays and what is painted", () => {
  it("adds the part's level and silences what isn't soloed", () => {
    const d = three();
    const quiet = { ...d, parts: d.parts.map((p) => ({ ...p, gainDb: -3 })) };
    const score = scoreOf(quiet, [idOf(d, "bass")]);
    expect(score.blocks!.every((b) => b!.gainDb === -3)).toBe(true);
    expect(score.blocks!.filter((b) => !b!.muted)).toHaveLength(1);
  });

  it("paints only what sounds, and gives a lone bed a second layer", () => {
    const d = setResting(three(), idOf(three(), "drums"), false);
    const scene = inkScene(d, {});
    expect(scene.parts.map((p) => partOfInk(p.id))).toContain(idOf(d, "chords"));
    expect(scene.parts.filter((p) => partOfInk(p.id) === idOf(d, "chords"))).toHaveLength(2);
    const resting2 = setResting(d, idOf(d, "bass"), true);
    expect(inkScene(resting2, {}).parts.some((p) => p.id === idOf(d, "bass"))).toBe(false);
  });

  it("paints each part from its own song's cover, and leaves the rest alone", () => {
    const d = three();
    const cover = { key: "a", image: {} as HTMLCanvasElement };
    const scene = inkScene(d, {}, { art: { "/a/chords.wav": cover } });
    for (const p of scene.parts) expect(p.cover).toBe(partOfInk(p.id) === idOf(d, "chords") ? cover : undefined);
    expect(inkScene(d, {}).parts.every((p) => p.cover === undefined)).toBe(true);
  });

  it("asks for one cover per song, by all its stems", () => {
    expect(songsOf(["/s/One/One - Bass.flac", "/s/Two/Two - Bass.flac", "/s/One/One - Drums.flac"])).toEqual([["/s/One/One - Bass.flac", "/s/One/One - Drums.flac"], ["/s/Two/Two - Bass.flac"]]);
  });
});

describe("the brush", () => {
  const stroke = (from: number, to: number, ms: number): Sample[] =>
    Array.from({ length: 30 }, (_, i) => ({ bar: from + ((to - from) * i) / 29, height: i / 29, t: (ms * i) / 29, pressure: 0.5 }));

  it("makes a point every four bars", () => {
    const pts = horizonFrom(stroke(0, 64, 2000))!;
    expect(pts[0]!.bar).toBe(0);
    expect(pts.length).toBeGreaterThan(14);
    expect(pts.every((p) => p.bar % 4 === 0)).toBe(true);
  });

  it("takes a slow hand as denser than a quick one", () => {
    const slow = horizonFrom(stroke(0, 64, 8000))!;
    const quick = horizonFrom(stroke(0, 64, 700))!;
    expect(slow[4]!.density).toBeGreaterThan(quick[4]!.density);
  });

  it("ignores a dab and a stroke drawn backwards", () => {
    expect(horizonFrom(stroke(0, 3, 300))).toBeNull();
    expect(horizonFrom(stroke(64, 0, 900))).toBeNull();
  });
});

describe("undo", () => {
  beforeEach(() => useHorizon.setState(firstState()));

  it("takes a whole drag back in one step", () => {
    const st = useHorizon.getState;
    st().open("", "x", three());
    const before = st().doc;
    st().begin();
    for (let i = 1; i < 5; i++) st().edit((d) => ({ ...d, tempoBpm: 120 + i }));
    st().end();
    expect(st().past).toHaveLength(1);
    st().undo();
    expect(st().doc).toBe(before);
    st().redo();
    expect(st().doc.tempoBpm).toBe(124);
  });
});

it("never hands the engine a clip with no fade at all", () => {
  const plan = { lanes: [{ clips: [{ fadeIn: 0, fadeOut: 0.02 }] }] } as unknown as Parameters<typeof soften>[0];
  soften(plan);
  expect(plan.lanes[0]!.clips[0]!.fadeIn).toBeGreaterThan(0);
  expect(plan.lanes[0]!.clips[0]!.fadeOut).toBe(0.02);
});

it("plays the rest when a file has gone", () => {
  const d = three();
  const score = playable(scoreOf(d), new Set([idOf(d, "bass")]));
  expect(score.sources!.map((x) => x.name)).toEqual(["drums", "chords"]);
  expect(score.blocks!.some((b) => b!.source === idOf(d, "bass"))).toBe(false);
});

it("reads a half-time loop at the piece's tempo, blocks and all", () => {
  const d = three();
  const id = idOf(d, "bass");
  const slow = { ...d, tempoBpm: 120, parts: d.parts.map((p) => (p.id === id ? { ...p, bars: 2, grid: { ...p.grid, bpm: 68, steady: true } } : p)) };
  const out = foldTempo(slow);
  const p = out.parts.find((x) => x.id === id)!;
  expect([p.bars, p.grid.bpm]).toEqual([4, 136]);
  expect(foldTempo(out)).toBe(out);
});

it("reads a stroke across the silk as four minutes at most", () => {
  const stroke = [
    { bar: 0, height: 0.2, density: 1 },
    { bar: 120, height: 0.8, density: 1 },
  ];
  expect(fitSong(stroke, 92).at(-1)!.bar).toBe(88);
  expect(fitSong(stroke, 173)).toBe(stroke);
});
