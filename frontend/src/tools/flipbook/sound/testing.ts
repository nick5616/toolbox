/**
 * Test helpers for the Sound, Shoot and Export UI (Phase 22 F5): a fake
 * `MediaDevices` (never a real camera or microphone), a camera and recorder
 * built on it that follow the engine contracts, and a document factory.
 */
import type { IntervalTimer, Recorder } from "@/flipbook/api";
import { CameraError, DOC_VERSION, type Camera, type FlipDoc, type FlipFrame } from "@/flipbook/types";

export class FakeTrack {
  stopped = false;
  stop(): void {
    this.stopped = true;
  }
}

export interface FakeMedia extends MediaDevices {
  /** Every track handed out, in order. */
  tracks: FakeTrack[];
  requests: MediaStreamConstraints[];
  /** Make the next getUserMedia fail with this DOMException name ("NotAllowedError", …). */
  failWith(name: string | null, message?: string): void;
  readonly liveTracks: number;
}

export function fakeMediaDevices(): FakeMedia {
  let failing: { name: string; message: string } | null = null;
  const tracks: FakeTrack[] = [];
  const requests: MediaStreamConstraints[] = [];
  const m = {
    tracks,
    requests,
    failWith(name: string | null, message = "") {
      failing = name ? { name, message } : null;
    },
    get liveTracks() {
      return tracks.filter((t) => !t.stopped).length;
    },
    async getUserMedia(c?: MediaStreamConstraints): Promise<MediaStream> {
      requests.push(c ?? {});
      if (failing) {
        const e = new Error(failing.message);
        e.name = failing.name;
        throw e;
      }
      const t = new FakeTrack();
      tracks.push(t);
      return { getTracks: () => [t], getVideoTracks: () => [t], getAudioTracks: () => [t] } as unknown as MediaStream;
    },
    async enumerateDevices(): Promise<MediaDeviceInfo[]> {
      return [
        { deviceId: "cam-a", kind: "videoinput", label: "Front camera", groupId: "g" },
        { deviceId: "cam-b", kind: "videoinput", label: "Desk camera", groupId: "g" },
      ] as MediaDeviceInfo[];
    },
  };
  return m as unknown as FakeMedia;
}

const errorCode = (name: string): CameraError["code"] =>
  name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "notFound" : name === "NotReadableError" ? "inUse" : "failed";

/** A camera obeying `Camera` over a fake MediaDevices (what F2's createCamera does with the real one). */
export function fakeCamera(media: FakeMedia): Camera & { captures: Array<{ w: number; h: number; mirror: boolean }> } {
  let stream: MediaStream | null = null;
  const captures: Array<{ w: number; h: number; mirror: boolean }> = [];
  return {
    captures,
    devices: () => media.enumerateDevices(),
    async start(deviceId, w, h) {
      void w;
      void h;
      try {
        stream = await media.getUserMedia({ video: { deviceId } });
        return stream;
      } catch (e) {
        const err = e as Error;
        throw new CameraError(errorCode(err.name), err.message || err.name);
      }
    },
    async capture(w, h, mirror) {
      captures.push({ w, h, mirror });
      return new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" });
    },
    stop() {
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    },
    get live() {
      return stream !== null && stream.getTracks().some((t) => !(t as unknown as FakeTrack).stopped);
    },
  };
}

/** A recorder over a fake MediaDevices; `stop()` returns a tiny WAV. */
export function fakeRecorder(media: FakeMedia): Recorder {
  let stream: MediaStream | null = null;
  return {
    async start() {
      try {
        stream = await media.getUserMedia({ audio: true });
      } catch (e) {
        const err = e as Error;
        throw new CameraError(errorCode(err.name), err.message || err.name);
      }
    },
    async stop() {
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      return new Uint8Array(48);
    },
    cancel() {
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    },
    get live() {
      return stream !== null && stream.getTracks().some((t) => !(t as unknown as FakeTrack).stopped);
    },
    level: () => 0.5,
  };
}

/** An interval timer driven by `vi.useFakeTimers()` (it reads Date.now). */
export function fakeInterval(everyS: number, max: number, onShot: () => Promise<void> | void): IntervalTimer {
  let shots = 0;
  let stopped = false;
  let next = Date.now() + everyS * 1000;
  let h: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    h = setTimeout(async () => {
      if (stopped) return;
      await onShot();
      shots++;
      next += everyS * 1000;
      if (shots < max) arm();
    }, Math.max(0, next - Date.now()));
  };
  arm();
  return {
    stop() {
      stopped = true;
      clearTimeout(h);
    },
    get shots() {
      return shots;
    },
    remaining: () => Math.max(0, next - Date.now()),
  };
}

export function makeFrame(i: number, over: Partial<FlipFrame> = {}): FlipFrame {
  return { id: `frame${String(i).padStart(3, "0")}`, hold: 1, inked: [], rev: 0, ...over };
}

export function makeDoc(frames = 4, over: Partial<FlipDoc> = {}): FlipDoc {
  return {
    version: DOC_VERSION,
    width: 640,
    height: 480,
    fps: 8,
    loop: true,
    paper: "#f6f1e3",
    inks: Array.from({ length: 16 }, (_, i) => `#${(i * 15).toString(16).padStart(2, "0")}0000`),
    shown: 8,
    layers: [
      { id: "c", name: "Back", hidden: false, locked: false },
      { id: "b", name: "Middle", hidden: false, locked: false },
      { id: "a", name: "Top", hidden: false, locked: false },
    ],
    frames: Array.from({ length: frames }, (_, i) => makeFrame(i)),
    sounds: [],
    cues: [],
    music: null,
    cover: "",
    view: "",
    ...over,
  };
}
