import { afterEach, describe, expect, it, vi } from "vitest";
import { barChords, readFile, title } from "./files";

vi.mock("@/lib/api", () => ({ ArrangeService: {}, JobStatus: {}, MediaService: { URLFor: async (p: string) => `http://media/${p}` } }));

afterEach(() => vi.unstubAllGlobals());

describe("reading a file of your own", () => {
  it("reads all of a file the media server hands out in pieces", async () => {
    const whole = 10 * 48000; // bytes stand in for samples
    const piece = 100_000;
    vi.stubGlobal("fetch", async (_url: string, init?: { headers?: Record<string, string> }) => {
      const from = Number(/bytes=(\d+)-/.exec(init?.headers?.Range ?? "bytes=0-")![1]);
      const n = Math.min(piece, whole - from);
      return new Response(new Uint8Array(n), { status: 206, headers: { "Content-Range": `bytes ${from}-${from + n - 1}/${whole}` } });
    });
    vi.stubGlobal(
      "OfflineAudioContext",
      class {
        async decodeAudioData(data: ArrayBuffer) {
          const x = new Float32Array(data.byteLength);
          return { numberOfChannels: 1, getChannelData: () => x };
        }
      },
    );
    const { file } = await readFile("long.wav");
    expect(file.seconds).toBe(10);
  });

  it("names a song the way a person would", () => {
    expect(title("/x/Band-Some song (Official Audio) [aB3dE_x91zQ].wav")).toBe("Band-Some song");
    expect(title("/x/idea 2 173bpm.wav")).toBe("idea 2 173bpm");
  });

  it("times chords from the first downbeat", () => {
    const labels = ["Am", "Am", "Am", "Am", "F", "F", "F", "F"];
    expect(barChords(labels, 120, 0.5).map((c) => [c.sec, c.notes[0]])).toEqual([[0.5, 57], [2.5, 53]]);
  });
});
