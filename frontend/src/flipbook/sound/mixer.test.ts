import { describe, expect, it } from "vitest";
import { createSoundSource } from "./mixer";

const buf = (d: number) => ({ duration: d }) as unknown as AudioBuffer;

function setup(over: { ok?: boolean; urls?: Record<string, string> } = {}) {
  const fetched: string[] = [];
  const decoded: number[] = [];
  const ctx = {
    decodeAudioData: (b: ArrayBuffer) => {
      decoded.push(b.byteLength);
      return Promise.resolve(buf(b.byteLength));
    },
  };
  const urls = over.urls ?? { a: "/media/t/a.wav", music: "/media/t/m.mp3" };
  const src = createSoundSource({
    ctx,
    soundUrl: (id) => (id === "boom" ? Promise.reject(new Error("x")) : Promise.resolve(urls[id] ?? "")),
    musicUrl: () => Promise.resolve(urls.music ?? ""),
    fetch: (u) => {
      fetched.push(u);
      return Promise.resolve({ ok: over.ok ?? true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(u.length)) });
    },
  });
  return { src, fetched, decoded };
}

describe("sound source", () => {
  it("decodes a sound once and caches it by id", async () => {
    const { src, fetched } = setup();
    const [x, y] = await Promise.all([src.sound("a"), src.sound("a")]);
    expect(x).toBe(y);
    await src.sound("a");
    expect(fetched).toEqual(["/media/t/a.wav"]);
  });

  it("returns null for a missing id, a failing resolver and a failed fetch", async () => {
    const { src } = setup();
    expect(await src.sound("zzz")).toBeNull();
    expect(await src.sound("boom")).toBeNull();
    const bad = setup({ ok: false });
    expect(await bad.src.sound("a")).toBeNull();
  });

  it("does not cache a failure forever", async () => {
    const { src, fetched } = setup({ ok: false });
    await src.sound("a");
    await new Promise((r) => setTimeout(r, 0));
    await src.sound("a");
    expect(fetched).toHaveLength(2);
  });

  it("decodes the music, re-using it until its URL changes", async () => {
    const { src, fetched } = setup();
    expect(await src.music()).not.toBeNull();
    await src.music();
    expect(fetched).toEqual(["/media/t/m.mp3"]);
    expect(await setup({ urls: {} }).src.music()).toBeNull();
  });
});
