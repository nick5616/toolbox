import { describe, expect, it } from "vitest";
import { keysApart, moveAt, pick, tempoApart, type Candidate, type When } from "./autopilot";

const song = (id: string, bpm = 0, key = ""): Candidate => ({ id, name: id, paths: [`/m/${id}.wav`], bpm, key });
const now = { bpm: 120, key: "C major" };

describe("how far apart", () => {
  it("counts half and double time as the same tempo", () => {
    expect(tempoApart(60, 120)).toBeCloseTo(0, 9);
    expect(tempoApart(240, 120)).toBeCloseTo(0, 9);
    expect(tempoApart(124, 120)).toBeLessThan(tempoApart(140, 120));
  });
  it("counts keys around the circle of fifths", () => {
    expect(keysApart("A minor", "C major")).toBe(0);
    expect(keysApart("G major", "C major")).toBe(1);
    expect(keysApart("F# major", "C major")).toBe(6);
    expect(keysApart("", "C major")).toBeNull();
  });
});

describe("the next song", () => {
  it("takes the closest fit, with known songs before unknown ones", () => {
    const songs = [song("far", 90, "F# major"), song("unknown"), song("near", 121, "G major")];
    for (let seed = 0; seed < 50; seed++) expect(pick(songs, now, [], seed)!.id).toBe("near");
    for (let seed = 0; seed < 50; seed++) expect(pick([song("unknown"), song("fits", 60, "A minor")], now, [], seed)!.id).toBe("fits");
  });
  it("isn't the same order every night, and is for one seed", () => {
    const songs = ["a", "b", "c", "d", "e", "f"].map((x) => song(x, 120, "C major"));
    const first = new Set(Array.from({ length: 40 }, (_, seed) => pick(songs, now, [], seed)!.id));
    expect(first.size).toBeGreaterThan(2);
    expect(pick(songs, now, [], 7)).toBe(pick(songs, now, [], 7));
  });
  it("doesn't play one again while others wait, and goes round when there are few", () => {
    const songs = ["a", "b", "c", "d"].map((x) => song(x, 120));
    const history: string[] = [];
    for (let i = 0; i < 40; i++) {
      // the one playing isn't among those offered
      const c = pick(
        songs.filter((x) => x.id !== history[history.length - 1]),
        now,
        history,
        i,
      )!;
      expect(history.slice(-2)).not.toContain(c.id);
      history.push(c.id);
    }
    expect(new Set(history).size).toBe(4);
    expect(pick([song("only")], now, ["only"], 1)!.id).toBe("only");
    expect(pick([], now, [], 1)).toBeNull();
  });
});

describe("when it moves", () => {
  const base: When = { start: 0, now: 0, stay: 16, fade: 8, local: 0, loop: 96, sections: [] };
  it("moves on an 8-bar line of the song when the turn is up", () => {
    expect(moveAt(base)).toBe(16);
    // the song is 3 bars behind the session's count
    expect(moveAt({ ...base, start: 3, now: 5, local: 2 })).toBe(19);
    expect((moveAt({ ...base, start: 5, now: 6, local: 9 }) - 6 + 9) % 8).toBe(0);
  });
  it("prefers where a part starts, near the turn's end", () => {
    expect(moveAt({ ...base, sections: [0, 20, 40] })).toBe(20);
    expect(moveAt({ ...base, sections: [0, 12, 40] })).toBe(12);
    expect(moveAt({ ...base, sections: [0, 28] })).toBe(16);
  });
  it("hands over before a short song comes round again", () => {
    expect(moveAt({ ...base, stay: 64, loop: 40 })).toBe(32);
    // switched on late in the song
    expect(moveAt({ ...base, start: 100, now: 100, local: 32, loop: 48, stay: 64 })).toBe(108);
  });
  it("never asks for a bar that is already too near", () => {
    for (let now = 0; now < 80; now++) {
      const at = moveAt({ ...base, now, local: now % 96 });
      expect(at).toBeGreaterThanOrEqual(now + 2);
      expect(at).toBeLessThan(Math.max(16, now + 2) + 8);
    }
  });
});
