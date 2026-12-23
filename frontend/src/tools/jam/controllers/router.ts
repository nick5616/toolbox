/**
 * Turns messages into moves on the board. Knows nothing of Web MIDI or React:
 * a host says where each control stands and does what it is told, so every
 * move goes the way a mouse's would and is recorded like one.
 */
import type { Jam } from "@/lib/api";
import { relativeDelta, type Mode } from "./learn";
import { messageKey, parseKey, type MessageRef, type Msg } from "./midi";

export interface Host {
  /** Where the control stands, 0..1; null = no such control on this stage. */
  norm(target: string, control: string): number | null;
  /** Turn it there. */
  set(target: string, control: string, norm: number): void;
  /** One notch of a stepped control, 0..1 (0 = smooth). */
  step(target: string, control: string): number;
  /** A press that flips (or fires). */
  toggle(target: string, control: string): void;
  /** A press that lasts. */
  engage(target: string, control: string, on: boolean): void;
  /** Whether a press on this is a thing that happens rather than a position. */
  isAction(control: string): boolean;
}

export interface Waiting {
  /** Where the hardware is and where the board is, 0..1. */
  hw: number;
  want: number;
}

interface State {
  hw: number | null;
  dir: number;
  picked: boolean;
  /** What the board read after our last turn: anything else moved it since. */
  sent: number | null;
  down: boolean;
  msb: number;
  lsb: number;
}

/** How near a knob must come to take over (soft takeover). */
export const PICKUP = 0.03;
const MOVED = 0.015;
const JITTER = 1.6 / 127;
/** The same message from a controller's two ports, once. */
const ECHO_MS = 4;

export class Router {
  private bindings: Jam.Binding[] = [];
  private refs = new Map<string, MessageRef>();
  private states = new Map<string, State>();
  /** Holds in progress: binding id → the device holding it. */
  private holding = new Map<string, { device: string; b: Jam.Binding }>();
  private recent = new Map<string, { port: string; at: number; value: number }>();

  constructor(
    private readonly host: Host,
    private readonly onWaiting: (id: string, w: Waiting | null) => void = () => {},
  ) {}

  setBindings(list: readonly Jam.Binding[]): void {
    this.bindings = [...list];
    this.refs = new Map(list.flatMap((b) => {
      const r = parseKey(b.message);
      return r ? [[b.id, r] as const] : [];
    }));
    for (const [id, held] of this.holding) {
      if (!list.some((b) => b.id === id)) {
        this.holding.delete(id);
        this.host.engage(held.b.target, held.b.control, false);
      }
    }
    for (const id of this.states.keys()) if (!list.some((b) => b.id === id)) this.states.delete(id);
  }

  /** The bindings a message answers: an exact channel beats "any channel". */
  match(device: string, m: Msg): Array<{ b: Jam.Binding; r: MessageRef }> {
    const found = this.bindings.flatMap((b) => {
      const r = this.refs.get(b.id);
      if (!r || (b.device !== "" && b.device !== device) || (r.ch !== 0 && r.ch !== m.ch)) return [];
      const same = r.kind === "cc14" ? m.kind === "cc" && (m.num === r.num || m.num === r.num + 32) : r.kind === m.kind && r.num === m.num;
      return same ? [{ b, r }] : [];
    });
    const exact = found.filter((x) => x.r.ch === m.ch);
    return exact.length ? exact : found;
  }

  /** `port` is the interface it came in on; `device` the controller's name. */
  handle(device: string, m: Msg, now: number, port = device): void {
    const echo = `${device}/${messageKey(m)}`;
    const last = this.recent.get(echo);
    if (last && last.port !== port && last.value === m.value && now - last.at < ECHO_MS) return;
    this.recent.set(echo, { port, at: now, value: m.value });
    for (const { b, r } of this.match(device, m)) this.apply(device, b, r, m);
  }

  private state(id: string): State {
    let s = this.states.get(id);
    if (!s) this.states.set(id, (s = { hw: null, dir: 0, picked: false, sent: null, down: false, msb: 0, lsb: 0 }));
    return s;
  }

  private apply(device: string, b: Jam.Binding, r: MessageRef, m: Msg): void {
    const s = this.state(b.id);
    const mode = b.mode as Mode;
    const action = this.host.isAction(b.control);
    if (mode === "relative" && m.kind === "cc") {
      const d = relativeDelta(m.value);
      if (!d) return;
      if (action) return d > 0 ? this.host.toggle(b.target, b.control) : undefined;
      const at = this.host.norm(b.target, b.control);
      if (at === null) return;
      const notch = this.host.step(b.target, b.control);
      this.host.set(b.target, b.control, clamp(at + (notch > 0 ? Math.sign(d) * notch : d / 127)));
      return;
    }
    if (mode === "toggle" || mode === "hold" || action) {
      const down = m.kind === "rt" ? true : m.kind === "note" ? m.value > 0 : m.kind === "bend" ? m.value > 12288 : m.value >= 64;
      const was = m.kind === "rt" ? false : s.down;
      s.down = down;
      if (down === was) return;
      if (mode === "hold" && !action) {
        if (down) this.holding.set(b.id, { device, b });
        else this.holding.delete(b.id);
        this.host.engage(b.target, b.control, down);
      } else if (down) this.host.toggle(b.target, b.control);
      return;
    }

    let h: number;
    if (r.kind === "cc14") {
      if (m.num === r.num) {
        s.msb = m.value;
        s.lsb = 0;
      } else s.lsb = m.value;
      h = ((s.msb << 7) | s.lsb) / 16383;
    } else h = m.kind === "bend" ? m.value / 16383 : m.value / 127;
    this.turn(b, s, clamp(h), r.kind === "cc14" || m.kind === "bend" ? 0 : JITTER);
  }

  /** Soft takeover: the board never jumps to where a knob happens to be. */
  private turn(b: Jam.Binding, s: State, h: number, jitter: number): void {
    const at = this.host.norm(b.target, b.control);
    if (at === null) return;
    if (s.sent !== null && Math.abs(at - s.sent) > MOVED) s.picked = false;
    const prev = s.hw;
    const dir = prev === null ? 0 : Math.sign(h - prev);
    if (!s.picked) {
      s.picked = Math.abs(h - at) <= PICKUP || (prev !== null && (prev - at) * (h - at) <= 0);
    } else if (prev !== null && s.dir && dir && dir !== s.dir && Math.abs(h - prev) <= jitter && h > 0 && h < 1) {
      return; // a pot trembling between two values
    }
    s.hw = h;
    if (dir) s.dir = dir;
    if (!s.picked) return this.onWaiting(b.id, { hw: h, want: at });
    this.host.set(b.target, b.control, h);
    s.sent = this.host.norm(b.target, b.control);
    this.onWaiting(b.id, null);
  }

  /** A controller went away mid-gesture (or all of them: ""): let go of what it held. */
  release(device = ""): void {
    for (const [id, held] of this.holding) {
      if (device && held.device !== device) continue;
      this.holding.delete(id);
      this.host.engage(held.b.target, held.b.control, false);
    }
    // after a replug the knobs have to find their places again
    for (const b of this.bindings) if (!device || b.device === device || b.device === "") this.states.delete(b.id);
  }
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
