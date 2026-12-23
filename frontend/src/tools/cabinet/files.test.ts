import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "./files";

vi.mock("@/lib/api", () => ({ MediaService: { URLFor: async (p: string) => `http://media/${p}` } }));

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
});
