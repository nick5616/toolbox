/**
 * The controllers that are plugged in. Asked for only when somebody opens
 * Controllers or has bindings saved, never with SysEx, and only in the main
 * window (the permission is given to that one alone: wiring_midi.go).
 */
import { createParser, deviceName, type Msg } from "./midi";

export interface Port {
  id: string;
  /** As the system calls it. */
  name: string;
  /** As bindings call it. */
  device: string;
}

export interface MidiEvents {
  message(device: string, m: Msg, port: string, now: number): void;
  ports(list: Port[]): void;
  /** A controller (every one of its ports) went away. */
  gone(device: string): void;
}

interface InputLike {
  id: string;
  name?: string | null;
  state?: string;
  onmidimessage: ((e: { data: Uint8Array | null; timeStamp?: number }) => void) | null;
}
export interface AccessLike {
  inputs: { forEach(cb: (input: InputLike) => void): void };
  onstatechange: ((e: unknown) => void) | null;
}
export type RequestAccess = (options: { sysex: boolean }) => Promise<AccessLike>;

export type MidiStatus = "idle" | "asking" | "on" | "unsupported" | "popout" | "denied";

export const WORDS: Record<Exclude<MidiStatus, "on" | "idle" | "asking">, string> = {
  unsupported: "This webview has no MIDI (macOS and Linux don't offer it). Mouse and keyboard play everything.",
  popout: "Controllers only work in the main window. Bring Jam back there to use one.",
  denied: "MIDI was refused. Allow it for Toolbox when asked, or restart Toolbox and try again.",
};

export const requester = (): RequestAccess | null => {
  const nav = typeof navigator === "undefined" ? null : (navigator as unknown as { requestMIDIAccess?: RequestAccess });
  return nav?.requestMIDIAccess ? nav.requestMIDIAccess.bind(navigator) : null;
};

export class Midi {
  status: MidiStatus = "idle";
  private access: AccessLike | null = null;
  private pending: Promise<MidiStatus> | null = null;
  private attached = new Map<string, { input: InputLike; device: string }>();
  private closed = false;

  constructor(
    private readonly events: MidiEvents,
    private readonly request: () => RequestAccess | null = requester,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Safe to call again: a refusal is asked about once more, an open one isn't. */
  connect(mainWindow: boolean): Promise<MidiStatus> {
    if (!mainWindow) return Promise.resolve((this.status = "popout"));
    if (this.access) return Promise.resolve(this.status);
    const request = this.request();
    if (!request) return Promise.resolve((this.status = "unsupported"));
    this.status = "asking";
    this.closed = false;
    this.pending ??= request({ sysex: false })
      .then((access): MidiStatus => {
        if (this.closed) return "idle";
        this.access = access;
        this.status = "on";
        access.onstatechange = () => this.scan();
        this.scan();
        return "on";
      })
      .catch((): MidiStatus => (this.status = "denied"))
      .finally(() => (this.pending = null));
    return this.pending;
  }

  private scan(): void {
    const seen = new Set<string>();
    this.access?.inputs.forEach((input) => {
      if (input.state === "disconnected") return;
      seen.add(input.id);
      const had = this.attached.get(input.id);
      if (had?.input === input) return;
      const device = deviceName(input.name ?? "") || "controller";
      const parse = createParser();
      input.onmidimessage = (e) => {
        if (!e.data) return;
        const now = this.now();
        for (const m of parse(e.data)) this.events.message(device, m, input.id, now);
      };
      this.attached.set(input.id, { input, device });
    });
    const lost: string[] = [];
    for (const [id, a] of this.attached) {
      if (seen.has(id)) continue;
      a.input.onmidimessage = null;
      this.attached.delete(id);
      lost.push(a.device);
    }
    this.events.ports([...this.attached.entries()].map(([id, a]) => ({ id, name: a.input.name ?? a.device, device: a.device })));
    const still = new Set([...this.attached.values()].map((a) => a.device));
    for (const device of new Set(lost)) if (!still.has(device)) this.events.gone(device);
  }

  close(): void {
    this.closed = true;
    for (const a of this.attached.values()) a.input.onmidimessage = null;
    this.attached.clear();
    if (this.access) this.access.onstatechange = null;
    this.access = null;
    this.status = "idle";
  }
}
