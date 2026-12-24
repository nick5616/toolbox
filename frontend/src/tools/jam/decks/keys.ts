/** The keyboard: one table, read by the handler and by the overlay. */
import { jamBoard, useJam, type Side } from "../store";
import { JUMP_SIZES, LOOP_SIZES, useDeckSizes } from "./sizes";

export const KEY_HELP: ReadonlyArray<{ title: string; keys: ReadonlyArray<readonly [string, string]> }> = [
  { title: "Stage", keys: [["Space", "Play, stop"], ["H", "Rewind: pull it back and start the part again"], ["Esc", "Panic: everything to rest on the beat (first closes Learn and panels)"], ["M", "Stage or performance map"], ["B", "Plain controls"]] },
  { title: "The body (click it first)", keys: [["hold S  T", "Squeeze, stretch"], ["hold L  P  K", "Lift, pull apart, shake"], ["D", "Drop on the downbeat"], ["Shift", "Holds any of them down"], ["1 to 8", "Mute a part"]] },
  { title: "A part at the edge", keys: [["Enter", "Mute (it can be undone)"], ["up, down", "Its level"], ["left, right", "Change sides"], ["O", "Solo"]] },
  { title: "Deck A (Decks tray)", keys: [["Q W E R", "Hot cues 1 to 4 (Shift clears)"], ["A", "Loop, or exit"], ["S  D", "Halve, double the loop"], ["Z  X", "Beat jump back, forward"], ["F", "Beat sync"]] },
  { title: "Deck B (Decks tray)", keys: [["U I O P", "Hot cues 1 to 4 (Shift clears)"], ["J", "Loop, or exit"], ["K  L", "Halve, double the loop"], [",  .", "Beat jump back, forward"], [";", "Beat sync"]] },
  { title: "Mixer (Decks tray)", keys: [["1 to 8", "Mute a channel"], ["Shift 1 to 8", "Solo a channel"], ["[  ]  \\", "Crossfader to A, to B, centre"], ["-  =  0", "Tempo down, up, as recorded"], ["T", "Echo out"]] },
  { title: "Bend (Bend tray)", keys: [["hold V", "Raise Tension; let go to drop"], ["hold C", "Freeze"], ["N", "Take the first suggestion"]] },
  { title: "Any knob or fader", keys: [["drag, wheel, arrows", "Turn it (Shift for fine)"], ["double-click, Delete", "Back to rest"], ["its number", "Type a value"]] },
  { title: "Performance map", keys: [["Space", "Listen, stop"], ["Ctrl Z, Ctrl Y", "Undo, redo"], ["Ctrl A", "Every move"], ["left, right", "Move it (Shift: by a beat)"], ["[  ]", "Shorter, longer"], ["up, down", "Where it ends (Shift: starts)"], ["R  S  F  O", "Reverse, smooth, original feel, off"], ["C", "Copy to the playhead"], ["Delete", "Remove"], ["Alt while dragging", "No snap"]] },
];

const CUES: Record<string, [Side, number]> = { KeyQ: ["a", 0], KeyW: ["a", 1], KeyE: ["a", 2], KeyR: ["a", 3], KeyU: ["b", 0], KeyI: ["b", 1], KeyO: ["b", 2], KeyP: ["b", 3] };

function loopBy(side: Side, what: "toggle" | -1 | 1): void {
  const board = jamBoard();
  const bpm = useJam.getState().tempoBpm;
  const looping = board.held(side, "loop") > 0;
  let beats = useDeckSizes.getState()[side].loopBeats;
  if (what === "toggle") return board.set(side, "loop", looping ? 0 : (beats * 60) / bpm);
  beats = LOOP_SIZES[Math.max(0, Math.min(LOOP_SIZES.length - 1, LOOP_SIZES.indexOf(beats) + what))]!;
  useDeckSizes.setState((d) => ({ [side]: { ...d[side], loopBeats: beats } }));
  if (looping) board.set(side, "loop", (beats * 60) / bpm);
}

const jumpBy = (side: Side, dir: -1 | 1) => jamBoard().jump(side, dir * (useDeckSizes.getState()[side].jumpBeats || JUMP_SIZES[1]!));

/** Does what a key stands for; false = not one of the decks'. */
export function deckKey(e: { code: string; shiftKey: boolean; repeat: boolean }): boolean {
  const board = jamBoard();
  const channels = useJam.getState().channels;
  const cue = CUES[e.code];
  if (cue) {
    if (e.repeat) return true;
    if (e.shiftKey) board.clearCue(cue[0], cue[1]);
    else board.hotCue(cue[0], cue[1]);
    return true;
  }
  const digit = /^Digit([1-8])$/.exec(e.code);
  if (digit) {
    const c = channels[Number(digit[1]) - 1];
    if (c && !e.repeat) board.toggle(c.id, e.shiftKey ? "solo" : "mute");
    return !!c;
  }
  const nudge = (id: "xfade" | "tempo", by: number, lo: number, hi: number) => board.set("master", id, Math.max(lo, Math.min(hi, Math.round((board.held("master", id) + by) * 1000) / 1000)));
  const actions: Record<string, () => void> = {
    KeyA: () => loopBy("a", "toggle"),
    KeyS: () => loopBy("a", -1),
    KeyD: () => loopBy("a", 1),
    KeyZ: () => jumpBy("a", -1),
    KeyX: () => jumpBy("a", 1),
    KeyF: () => board.sync("a"),
    KeyJ: () => loopBy("b", "toggle"),
    KeyK: () => loopBy("b", -1),
    KeyL: () => loopBy("b", 1),
    Comma: () => jumpBy("b", -1),
    Period: () => jumpBy("b", 1),
    Semicolon: () => board.sync("b"),
    BracketLeft: () => nudge("xfade", e.shiftKey ? -0.02 : -0.125, -1, 1),
    BracketRight: () => nudge("xfade", e.shiftKey ? 0.02 : 0.125, -1, 1),
    Backslash: () => board.set("master", "xfade", 0),
    Minus: () => nudge("tempo", e.shiftKey ? -0.001 : -0.005, 0.5, 1.5),
    Equal: () => nudge("tempo", e.shiftKey ? 0.001 : 0.005, 0.5, 1.5),
    Digit0: () => board.set("master", "tempo", 1),
    KeyT: () => board.echoOut(board.held("master", "gain") > -59),
  };
  const act = actions[e.code];
  if (!act) return false;
  if (!e.repeat || e.code.startsWith("Bracket") || e.code === "Minus" || e.code === "Equal") act();
  return true;
}
