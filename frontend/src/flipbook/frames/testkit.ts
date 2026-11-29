/** Fakes for the frame cache, saver and history tests (and for UI tests that need a store). */
import type { InkBackend } from "../api";
import { DEFAULT_PAPER } from "../papers";
import { PENCIL_BOX } from "../palettes";
import type { FlipDoc, FlipFrame } from "../types";
import { toBase64 } from "./base64";

export interface FakeBackend extends InkBackend {
  files: Map<string, string>;
  docs: Array<{ name: string; doc: FlipDoc }>;
  inkCalls: string[][];
  saveCalls: Array<Record<string, string>>;
  failSaves: number;
}

/** An in-memory backend. Set `failSaves` to make that many `saveInks`/`saveDoc` calls throw. */
export function fakeBackend(initial: Record<string, Uint8Array> = {}): FakeBackend {
  const b: FakeBackend = {
    files: new Map(Object.entries(initial).map(([k, v]) => [k, toBase64(v)])),
    docs: [],
    inkCalls: [],
    saveCalls: [],
    failSaves: 0,
    async inks(_p, keys) {
      b.inkCalls.push([...keys]);
      const out: Record<string, string> = {};
      for (const k of keys) {
        const v = b.files.get(k);
        if (v) out[k] = v;
      }
      return out;
    },
    async saveInks(_p, inks) {
      if (b.failSaves > 0) {
        b.failSaves--;
        throw new Error("disk full");
      }
      b.saveCalls.push({ ...inks });
      for (const [k, v] of Object.entries(inks)) {
        if (v === "") b.files.delete(k);
        else b.files.set(k, v);
      }
    },
    async saveDoc(_p, name, doc) {
      if (b.failSaves > 0) {
        b.failSaves--;
        throw new Error("disk full");
      }
      b.docs.push({ name, doc: structuredClone(doc) });
    },
  };
  return b;
}

export function makeFrame(id: string, o: Partial<FlipFrame> = {}): FlipFrame {
  return { id, hold: 1, inked: [], rev: 0, ...o };
}

export function makeDoc(width: number, height: number, frameIds: string[]): FlipDoc {
  return {
    version: 1,
    width,
    height,
    fps: 8,
    loop: true,
    paper: DEFAULT_PAPER,
    inks: [...PENCIL_BOX],
    shown: 8,
    layers: [
      { id: "c", name: "Back", hidden: false, locked: false },
      { id: "b", name: "Middle", hidden: false, locked: false },
      { id: "a", name: "Top", hidden: false, locked: false },
    ],
    frames: frameIds.map((id) => makeFrame(id)),
    sounds: [],
    cues: [],
    music: null,
    cover: "",
    view: "{}",
  };
}

/** A manual clock for saver tests: `advance(ms)` fires due timers in order. */
export function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimeout(fn: () => void, ms: number): unknown {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout(h: unknown): void {
      timers.delete(h as number);
    },
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        let pick: [number, { at: number; fn: () => void }] | null = null;
        for (const e of timers) if (e[1].at <= end && (!pick || e[1].at < pick[1].at)) pick = e;
        if (!pick) break;
        timers.delete(pick[0]);
        now = pick[1].at;
        pick[1].fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
}

/** Lets real async work (compression streams) finish. */
export const idle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));
