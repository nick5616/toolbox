/**
 * Controllers and Learn: what is plugged in, what is bound, what is being
 * learned. Positions of knobs and pads stay out of React (see `positions`):
 * a turning knob must not re-render anything.
 */
import { create } from "zustand";
import { currentWindow } from "@/lib/windows";
import type { Jam } from "@/lib/api";
import { jamBoard, useJam } from "../store";
import { Midi, WORDS, type MidiStatus, type Port, type RequestAccess } from "./access";
import { boardHost, isMomentary, sayTarget } from "./board";
import { Learner, type Learned } from "./learn";
import { messageKey, sayMessage, type Msg } from "./midi";
import { isLaunchkeyMini, launchkeyBindings } from "./preset";
import { Router, type Waiting } from "./router";

export interface Learning {
  /** "touch": waiting for a control on screen; "move": waiting for the hardware. */
  step: "touch" | "move";
  target: string;
  control: string;
}

export interface Note {
  text: string;
  undo?: Jam.Binding[];
}

interface State {
  status: MidiStatus;
  ports: Port[];
  learning: Learning | null;
  /** The last thing that happened, said in one line. */
  note: Note | null;
  /** Knobs that haven't reached their control yet, by binding id. */
  waiting: Record<string, Waiting>;
}

export const useControllers = create<State>(() => ({ status: "idle", ports: [], learning: null, note: null, waiting: {} }));

/** Where each message was last seen, 0..1 — for the picture, which reads it itself. */
export const positions = new Map<string, number>();
const watchers = new Set<() => void>();
export const watchPositions = (cb: () => void): (() => void) => {
  watchers.add(cb);
  return () => void watchers.delete(cb);
};

let routing = false;
let panicFn: () => void = () => jamBoard().panic();
const host = boardHost(() => panicFn());

const router = new Router(host, (id, w) => {
  const { waiting } = useControllers.getState();
  if (w) {
    // said once when it starts and when it moves a fair way, not at every step
    const had = waiting[id];
    if (had && Math.abs(had.hw - w.hw) < 0.04 && Math.abs(had.want - w.want) < 0.02) return;
    useControllers.setState({ waiting: { ...waiting, [id]: w } });
  } else if (waiting[id]) {
    const { [id]: _, ...rest } = waiting;
    useControllers.setState({ waiting: rest });
  }
});

let learner: Learner | null = null;
let learnDevice = "";
let learnTimer = 0;

function onMessage(device: string, m: Msg, port: string, now: number): void {
  const norm = m.kind === "bend" ? m.value / 16383 : m.value / 127;
  positions.set(`${device}|${messageKey(m)}`, norm);
  positions.set(`${device}|${messageKey(m, 0)}`, norm);
  watchers.forEach((w) => w());
  const { learning } = useControllers.getState();
  if (learning?.step === "move") {
    if (learner && learnDevice && learnDevice !== device) return;
    learner ??= new Learner({ momentary: isMomentary(learning.control) });
    learner.push(m, now);
    if (learner.started) learnDevice = device;
    window.clearInterval(learnTimer);
    learnTimer = window.setInterval(() => finishLearn(performance.now()), 60);
    finishLearn(now);
    return;
  }
  routing = true;
  try {
    router.handle(device, m, now, port);
  } finally {
    routing = false;
  }
}

function finishLearn(now: number): void {
  const { learning } = useControllers.getState();
  if (!learner || !learning || learning.step !== "move") return void window.clearInterval(learnTimer);
  const got = learner.result(now);
  if (!got) {
    if (learner.stale(now)) {
      learner = null;
      learnDevice = "";
    }
    return;
  }
  window.clearInterval(learnTimer);
  bind(learnDevice, got, learning.target, learning.control);
  learner = null;
  learnDevice = "";
  useControllers.setState({ learning: { step: "touch", target: "", control: "" } });
}

let serial = 0;

/** One message holds one thing: learning it again moves it, and says so. */
export function bind(device: string, got: Learned, target: string, control: string): void {
  const before = useJam.getState().bindings;
  const clash = before.filter((b) => b.message === got.message && (b.device === device || b.device === "" || device === "") && !(b.target === target && b.control === control));
  const kept = before.filter((b) => !clash.includes(b) && !(b.message === got.message && b.device === device));
  const b: Jam.Binding = { id: `b${Date.now().toString(36)}-${++serial}`, device, message: got.message, control, target, mode: got.mode };
  jamBoard().setBindings([...kept, b]);
  const was = clash.length ? ` It held ${clash.map((c) => sayTarget(c.target, c.control)).join(" and ")}; not any more.` : "";
  useControllers.setState({ note: { text: `${sayMessage(got.message)} now holds ${sayTarget(target, control)} (${got.mode}).${was}`, undo: clash.length ? before : undefined } });
}

export function setLearning(on: boolean): void {
  learner = null;
  learnDevice = "";
  window.clearInterval(learnTimer);
  useControllers.setState({ learning: on ? { step: "touch", target: "", control: "" } : null, note: null });
  if (on) void connect();
}

/** A touch on screen while learning names the control and does nothing else. */
function tap(target: string, id: string, value: number): boolean {
  const { learning } = useControllers.getState();
  if (!learning || routing) return false;
  let control = id;
  if (id === "loop") {
    // the loop buttons set seconds; a pad wants "so many bars"
    const bars = Math.round(((value || jamBoard().held(target, "loop")) * useJam.getState().tempoBpm * 64) / 240) / 64 || 1;
    control = `act:loop:${bars}`;
  }
  if (control.endsWith(".off")) return true;
  if (learning.target !== target || learning.control !== control || learning.step !== "move") {
    learner = null;
    learnDevice = "";
    useControllers.setState({ learning: { step: "move", target, control }, note: null });
  }
  return true;
}

function onGone(device: string): void {
  routing = true;
  try {
    router.release(device);
  } finally {
    routing = false;
  }
  useControllers.setState({ waiting: {}, note: { text: "A controller was unplugged. Anything it was holding has let go." } });
}

function onPorts(ports: Port[]): void {
  useControllers.setState({ ports });
  offerPreset(ports);
}

/** A Launchkey Mini with nothing learned for it gets its layout, once, and can undo it. */
function offerPreset(ports: Port[]): void {
  const device = ports.map((p) => p.device).find(isLaunchkeyMini);
  if (!device) return;
  const before = useJam.getState().bindings;
  if (before.some((b) => b.device === device || b.device === "")) return;
  usePreset(device, "A Launchkey Mini MK4: it starts with our layout.");
}

export function usePreset(device: string, why = "The Launchkey layout is in."): void {
  const before = useJam.getState().bindings;
  jamBoard().setBindings([...before.filter((b) => b.device !== device), ...launchkeyBindings(device)]);
  useControllers.setState({ note: { text: `${why} Knobs are the channels' volumes, the first eight pads mute them.`, undo: before } });
}

let midi: Midi | null = null;
let request: (() => RequestAccess | null) | undefined;

export async function connect(): Promise<void> {
  midi ??= new Midi({ message: onMessage, ports: onPorts, gone: onGone }, request);
  const status = midi.connect(currentWindow().kind === "main");
  useControllers.setState({ status: midi.status });
  useControllers.setState({ status: await status });
}

export const statusWords = (s: MidiStatus): string => (s === "on" || s === "idle" || s === "asking" ? "" : WORDS[s]);

/** Joins the controllers to the board while Jam is open. Returns the way out. */
export function holdControllers(panic: () => void): () => void {
  panicFn = panic;
  router.setBindings(useJam.getState().bindings);
  const off = useJam.subscribe((now, was) => {
    if (now.bindings !== was.bindings) {
      router.setBindings(now.bindings);
      useControllers.setState({ waiting: {} });
    }
  });
  jamBoard().tap = tap;
  return () => {
    off();
    jamBoard().tap = null;
    routing = true;
    router.release();
    routing = false;
    window.clearInterval(learnTimer);
    midi?.close();
    midi = null;
    useControllers.setState({ status: "idle", ports: [], learning: null, note: null, waiting: {} });
  };
}

/** For tests: a fake `navigator.requestMIDIAccess`. */
export function setRequestForTest(r: (() => RequestAccess | null) | undefined): void {
  request = r;
  midi?.close();
  midi = null;
}
