import { describe, expect, it } from "vitest";
import { Previews } from "./preview";

describe("a hover is never silent for want of the newest take", () => {
  it("plays the older take of a print while the new one is mixed", async () => {
    const played: unknown[] = [];
    const node = () => ({ gain: { value: 1 }, connect() {}, disconnect() {}, stop() {}, start() {}, buffer: null as unknown, onended: null });
    class Ctx {
      state = "running";
      currentTime = 0;
      sampleRate = 32000;
      destination = {};
      createGain = node;
      createBufferSource() {
        const s = node();
        s.start = () => void played.push(s.buffer);
        return s;
      }
    }
    Object.assign(globalThis, { AudioContext: Ctx });
    const previews = new Previews(() => new Promise(() => {}), async (p) => p);
    const old = { duration: 8 } as AudioBuffer;
    (previews as unknown as { ready: Map<string, AudioBuffer> }).ready.set("a:1:0", old);
    await previews.play("a:1:1", "a");
    expect(played).toEqual([old]);
    expect(previews.mixing).toBe(false);
  });
});
