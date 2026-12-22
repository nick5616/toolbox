import { describe, expect, it } from "vitest";
import type { ToRender } from "@/blocks/live-audio/messages";
import { clip, lane, plan } from "@/blocks/live-audio/fixtures";
import { ackRender, routeRender, cancelRender, type Singles } from "../RenderHost";
import { defaultSingleDeps, runSingle, type SingleDeps } from "./headless";
import type { SoundRun } from "./soundHost";

const sound = plan([lane("drums", [clip("a", 1)])], 1, { stems: true });

function fakeWorker(script: (w: Worker, m: ToRender) => void) {
  const posted: ToRender[] = [];
  const w = {
    onmessage: null as ((e: MessageEvent) => void) | null,
    onerror: null,
    terminated: false,
    postMessage(m: ToRender) {
      posted.push(m);
      queueMicrotask(() => script(w as unknown as Worker, m));
    },
    terminate() {
      this.terminated = true;
    },
  };
  return { w: w as unknown as Worker, posted, state: w };
}

const emit = (w: Worker, data: unknown) => w.onmessage?.({ data } as MessageEvent);

const deps = (worker: () => Worker): SingleDeps => ({
  ...defaultSingleDeps,
  fetchPlan: () => Promise.resolve({ kind: "sound", width: 0, height: 0, analysis: { audioJsonUrl: "", featuresUrl: "", textJsonUrl: "" }, sound }),
  sound: {
    decode: (p, _u, _s, onFile) => {
      onFile(1, 1);
      return Promise.resolve(p.buffers.map((b) => ({ id: b.path, sampleRate: 48000, frames: 1, channels: [new Int16Array(1)] })));
    },
    worker,
  },
});

const kinds = (msgs: string[]) => msgs.map((m) => m.split("|")[2]);

describe("sound renders for Go", () => {
  it("streams chunks in order, passes acks on and finishes", async () => {
    const run: SoundRun = { token: "t", abort: new AbortController() };
    const fake = fakeWorker((w, m) => {
      if (m.t === "stream") {
        emit(w, { t: "chunk", output: 0, data: new Float32Array([1, 1]).buffer });
        ackRender("t", 8, new Map(), new Map([["t", run]]));
      } else if (m.t === "ack") {
        emit(w, { t: "chunk", output: 1, data: new Float32Array([0.5, 0.5]).buffer });
        emit(w, { t: "streamed", frames: 1, peak: 1 });
      }
    });
    const sent: string[] = [];
    await runSingle(run, "u", (m) => sent.push(m), deps(() => fake.w));
    expect(kinds(sent)).toEqual(["start", "progress", "progress", "data", "data", "done"]);
    expect(sent[0]).toContain('"outputs":["mix","drums"]');
    expect(sent[3]!.startsWith("vz1|t|data|0|0|")).toBe(true);
    expect(sent[4]!.startsWith("vz1|t|data|1|1|")).toBe(true);
    expect(sent[5]).toContain('{"frames":1,"bytes":16,"peak":1}');
    expect(fake.posted.map((m) => m.t)).toEqual(["stream", "ack"]);
    expect(fake.state.terminated).toBe(true);
  });

  it("reports the worker's failure", async () => {
    const fake = fakeWorker((w) => emit(w, { t: "error", message: "The sound couldn't be rendered", detail: "boom" }));
    const sent: string[] = [];
    await runSingle({ token: "t", abort: new AbortController() }, "u", (m) => sent.push(m), deps(() => fake.w));
    expect(sent.at(-1)).toContain("|error|");
    expect(sent.at(-1)).toContain("boom");
  });

  it("routes kind sound to the headless runner and cancels it", async () => {
    const fake = fakeWorker(() => {});
    const singles: Singles = new Map();
    const sent: string[] = [];
    routeRender({ token: "t", planUrl: "u", kind: "sound" }, (m) => sent.push(m), new Map(), singles, false, deps(() => fake.w));
    for (let i = 0; i < 50 && !fake.posted.length; i++) await new Promise((r) => setTimeout(r, 10));
    cancelRender("t", new Map(), singles);
    for (let i = 0; i < 50 && singles.size; i++) await new Promise((r) => setTimeout(r, 10));
    expect(sent.at(-1)).toBe("vz1|t|cancelled");
    expect(fake.state.terminated).toBe(true);
  });
});
