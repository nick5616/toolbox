/**
 * Fakes for tests (also used by the UI tests): a `MediaDevices` that never
 * touches a real camera or microphone, plus the small browser pieces the
 * camera and recorder need (video element, canvas, MediaRecorder,
 * AudioContext, a document with a visibility state).
 */

type Fn = (...a: never[]) => void;

export class FakeTrack {
  readyState: "live" | "ended" = "live";
  stopCount = 0;
  private ended: Fn[] = [];
  constructor(readonly kind: "video" | "audio") {}
  stop(): void {
    this.stopCount++;
    this.readyState = "ended";
  }
  addEventListener(ev: string, fn: Fn): void {
    if (ev === "ended") this.ended.push(fn);
  }
  removeEventListener(): void {}
  /** Simulates the device being unplugged. */
  end(): void {
    this.readyState = "ended";
    for (const f of this.ended) (f as () => void)();
  }
}

export class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}
  getTracks(): MediaStreamTrack[] {
    return this.tracks as unknown as MediaStreamTrack[];
  }
  getVideoTracks(): MediaStreamTrack[] {
    return this.tracks.filter((t) => t.kind === "video") as unknown as MediaStreamTrack[];
  }
  getAudioTracks(): MediaStreamTrack[] {
    return this.tracks.filter((t) => t.kind === "audio") as unknown as MediaStreamTrack[];
  }
}

export class FakeMediaDevices {
  /** Every constraints object passed to getUserMedia, in order. */
  calls: MediaStreamConstraints[] = [];
  /** Every stream handed out. */
  streams: FakeStream[] = [];
  /** Errors (by DOMException name) for the next calls, consumed in order; "" lets a call through. */
  failures: string[] = [];
  devices: { deviceId: string; kind: MediaDeviceKind; label: string; groupId: string }[] = [
    { deviceId: "cam-1", kind: "videoinput", label: "Fake camera 1", groupId: "g1" },
    { deviceId: "cam-2", kind: "videoinput", label: "Fake camera 2", groupId: "g2" },
    { deviceId: "mic-1", kind: "audioinput", label: "Fake mic", groupId: "g3" },
  ];

  failNext(...names: string[]): this {
    this.failures.push(...names);
    return this;
  }

  getUserMedia(c: MediaStreamConstraints): Promise<MediaStream> {
    this.calls.push(c);
    const f = this.failures.shift();
    if (f) {
      const e = new Error(`fake ${f}`);
      e.name = f;
      return Promise.reject(e);
    }
    const tracks: FakeTrack[] = [];
    if (c.video) tracks.push(new FakeTrack("video"));
    if (c.audio) tracks.push(new FakeTrack("audio"));
    const s = new FakeStream(tracks);
    this.streams.push(s);
    return Promise.resolve(s as unknown as MediaStream);
  }

  enumerateDevices(): Promise<MediaDeviceInfo[]> {
    return Promise.resolve(this.devices.map((d) => ({ ...d, toJSON: () => d })) as MediaDeviceInfo[]);
  }

  /** Tracks that haven't been stopped: zero means the camera and microphone are off. */
  liveTracks(): number {
    return this.streams.reduce((n, s) => n + s.tracks.filter((t) => t.readyState === "live").length, 0);
  }

  asMediaDevices(): MediaDevices {
    return this as unknown as MediaDevices;
  }
}

/** A document stand-in whose visibility the test flips. */
export class FakeDocument {
  visibilityState: DocumentVisibilityState = "visible";
  private fns = new Set<() => void>();
  addEventListener(ev: string, fn: () => void): void {
    if (ev === "visibilitychange") this.fns.add(fn);
  }
  removeEventListener(ev: string, fn: () => void): void {
    if (ev === "visibilitychange") this.fns.delete(fn);
  }
  setVisibility(v: DocumentVisibilityState): void {
    this.visibilityState = v;
    for (const f of [...this.fns]) f();
  }
  listeners(): number {
    return this.fns.size;
  }
  asDocument(): Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState"> {
    return this as unknown as Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
  }
}

export interface DrawCall {
  image: unknown;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  /** [a, d] of the transform at the time (a is -1 when mirrored). */
  scaleX: number;
}

export class FakeCanvas {
  drawn: DrawCall[] = [];
  private sx = 1;
  private stack: number[] = [];
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext(): unknown {
    return {
      save: () => this.stack.push(this.sx),
      restore: () => {
        this.sx = this.stack.pop() ?? 1;
      },
      translate: () => undefined,
      scale: (x: number) => {
        this.sx *= x;
      },
      drawImage: (image: unknown, dx: number, dy: number, dw: number, dh: number) => {
        this.drawn.push({ image, dx, dy, dw, dh, scaleX: this.sx });
      },
    };
  }
  toBlob(cb: (b: Blob | null) => void, type?: string, quality?: number): void {
    this.lastEncode = { type: type ?? "", quality: quality ?? 0 };
    cb(new Blob([`jpeg ${this.width}x${this.height}`], { type }));
  }
  lastEncode: { type: string; quality: number } | null = null;
  asCanvas(): HTMLCanvasElement {
    return this as unknown as HTMLCanvasElement;
  }
}

export class FakeVideo {
  muted = false;
  playsInline = false;
  srcObject: unknown = null;
  readyState = 4;
  paused = false;
  constructor(
    public videoWidth = 1280,
    public videoHeight = 720,
  ) {}
  play(): Promise<void> {
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  asVideo(): HTMLVideoElement {
    return this as unknown as HTMLVideoElement;
  }
}

/** A MediaRecorder whose "audio" is a few bytes; `FakeMediaRecorder.supported` picks what isTypeSupported says. */
export class FakeMediaRecorder {
  static supported: string[] = ["audio/webm;codecs=opus", "audio/webm"];
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported(t: string): boolean {
    return FakeMediaRecorder.supported.includes(t);
  }
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  private fns = new Map<string, Set<(e: never) => void>>();
  constructor(
    readonly stream: unknown,
    opts?: { mimeType?: string },
  ) {
    this.mimeType = opts?.mimeType ?? "";
    FakeMediaRecorder.instances.push(this);
  }
  addEventListener(ev: string, fn: (e: never) => void): void {
    let s = this.fns.get(ev);
    if (!s) this.fns.set(ev, (s = new Set()));
    s.add(fn);
  }
  start(): void {
    this.state = "recording";
  }
  stop(): void {
    if (this.state === "inactive") return;
    this.state = "inactive";
    const data = new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType || "audio/webm" });
    for (const f of this.fns.get("dataavailable") ?? []) (f as (e: { data: Blob }) => void)({ data });
    for (const f of this.fns.get("stop") ?? []) (f as () => void)();
  }
  static asCtor(): typeof MediaRecorder {
    return FakeMediaRecorder as unknown as typeof MediaRecorder;
  }
}

/** An AudioContext that "decodes" anything to a short sine at `sampleRate`. */
export class FakeAudioContext {
  closed = false;
  constructor(
    private sampleRate = 44100,
    private seconds = 0.5,
    private channels = 2,
  ) {}
  decodeAudioData(_b: ArrayBuffer): Promise<AudioBuffer> {
    const length = Math.round(this.sampleRate * this.seconds);
    const data = Array.from({ length: this.channels }, () => Float32Array.from({ length }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / this.sampleRate)));
    return Promise.resolve({
      sampleRate: this.sampleRate,
      numberOfChannels: this.channels,
      length,
      duration: this.seconds,
      getChannelData: (c: number) => data[c] as Float32Array,
    } as unknown as AudioBuffer);
  }
  createAnalyser(): unknown {
    return {
      fftSize: 0,
      getByteTimeDomainData: (b: Uint8Array) => b.fill(128 + 32),
    };
  }
  createMediaStreamSource(): unknown {
    return { connect: () => undefined };
  }
  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
  asContext(): AudioContext {
    return this as unknown as AudioContext;
  }
}
