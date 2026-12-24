/**
 * The controllers' hands on Jam's board. Everything goes through `jamBoard()`
 * exactly as a mouse would, so it is recorded and replays.
 */
import { control, format, placeOf, toNorm, toReal, type ControlDef } from "../controls";
import { faderTaper } from "../decks/hooks";
import { jamBoard, useJam, type Side } from "../store";
import type { Host } from "./router";

export const isAction = (id: string): boolean => id.startsWith("act:") || control(id)?.kind === "jump";

/** Controls that only mean something while somebody holds them. */
export const isMomentary = (id: string): boolean => id === "freeze.hold" || id === "tension" || id.startsWith("body.");

function there(target: string, id: string): ControlDef | null {
  const def = control(id);
  if (!def || !def.on.includes(placeOf(target))) return null;
  if (target !== "master" && target !== "a" && target !== "b" && !useJam.getState().channels.some((c) => c.id === target)) return null;
  return def;
}

const toPosition = (def: ControlDef, v: number) => (def.id === "gain" ? faderTaper.toPos(v) : toNorm(def, v));
const fromPosition = (def: ControlDef, n: number) => (def.id === "gain" ? faderTaper.toValue(n) : toReal(def, n));

const DETENT = 0.012;

/** Does what a button stands for. */
export function act(action: string, target: string, panic: () => void): void {
  const board = jamBoard();
  const [, name, arg] = action.split(":");
  const n = Number(arg);
  const side = target === "a" || target === "b" ? (target as Side) : null;
  const all = side ?? "master";
  if (name === "play") board.toggleTransport();
  else if (name === "stop") board.stop();
  else if (name === "panic") panic();
  else if (name === "rewind") board.rewind();
  else if (name === "echoOut") board.echoOut(board.held("master", "gain") > -59);
  else if (name === "loop") board.loop(all, n);
  else if (name === "jump") board.jump(all, n);
  else if (name === "hot" && side) board.hotCue(side, n);
  else if (name === "sync" && side) board.sync(side);
  else if (name === "section" && side) board.sectionJump(side, n);
}

export function boardHost(panic: () => void): Host {
  const set = (target: string, id: string, v: number) => jamBoard().set(target, id, v);
  const engage = (target: string, id: string, on: boolean) => {
    const def = there(target, id);
    if (!def) return;
    if (def.kind === "jump") {
      if (on) set(target, id, 1);
    } else if (id === "tension" && !on) jamBoard().releaseTension();
    else if (def.kind === "switch") set(target, id, on ? def.max : def.min);
    else set(target, id, on ? def.max : jamBoard().rest(target, id));
  };
  return {
    norm(target, id) {
      const def = there(target, id);
      return def ? toPosition(def, jamBoard().held(target, id)) : null;
    },
    set(target, id, n) {
      const def = there(target, id);
      if (!def) return;
      const rest = jamBoard().rest(target, id);
      let v = Math.abs(n - toPosition(def, rest)) < DETENT ? rest : fromPosition(def, n);
      if (def.kind === "switch") v = n > 0.5 ? def.max : def.min;
      if (def.kind === "step") v = Math.round(v);
      if (Math.abs(v - jamBoard().held(target, id)) > 1e-9) set(target, id, v);
    },
    step(target, id) {
      const def = there(target, id);
      return def && (def.kind === "step" || def.kind === "switch") ? 1 / Math.max(1, def.max - def.min) : 0;
    },
    toggle(target, id) {
      if (id.startsWith("act:")) return act(id, target, panic);
      const def = there(target, id);
      if (!def) return;
      if (def.kind === "jump") set(target, id, 1);
      else engage(target, id, Math.abs(jamBoard().held(target, id) - jamBoard().rest(target, id)) < 1e-9);
    },
    engage,
    isAction,
  };
}

const ACTIONS: Record<string, (arg: string) => string> = {
  play: () => "play / stop",
  stop: () => "stop",
  panic: () => "panic",
  rewind: () => "rewind",
  echoOut: () => "echo out",
  loop: (n) => `loop ${Number(n) < 1 ? `1/${Math.round(1 / Number(n))}` : n} bar`,
  jump: (n) => `jump ${Number(n) > 0 ? "+" : ""}${n} beats`,
  hot: (n) => `hot cue ${Number(n) + 1}`,
  sync: () => "beat sync",
  section: (n) => `section at bar ${Number(n) + 1}`,
};

/** "drums volume", "A loop 1 bar", "echo out": what a binding holds. */
export function sayTarget(target: string, id: string, short = false): string {
  const channel = useJam.getState().channels.find((c) => c.id === target);
  const who = target === "master" ? "" : target === "a" || target === "b" ? `side ${target.toUpperCase()}` : (channel?.name ?? `channel ${target.slice(1)}`);
  const [kind, name, arg = ""] = id.split(":");
  const what = kind === "act" ? (ACTIONS[name!]?.(arg) ?? id) : (control(id)?.label ?? id);
  return short && !who ? what : [who, what].filter(Boolean).join(" ");
}

export function sayValue(target: string, id: string): string {
  const def = control(id);
  return def ? format(def, jamBoard().held(target, id)) : "";
}
