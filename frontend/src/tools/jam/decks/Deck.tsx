/** One side of the desk: hot cues, loop, beat jump, sync, named as on the DDJ-FLX4. */
import { useLabels } from "@/lib/trackLabels";
import { useRef, useState } from "react";
import { useFrame } from "./hooks";
import { jamBoard, useJam, type Side } from "../store";
import { Knob } from "./Knob";
import { Meter } from "./Fader";
import { JUMP_SIZES, LOOP_SIZES, sizeName, useDeckSizes } from "./sizes";
import s from "./Decks.module.css";

/** Where the side is, in bars, and in which section. */
function Position({ side }: { side: Side }) {
  const text = useRef<HTMLSpanElement>(null);
  const last = useRef("");
  useFrame(() => {
    const board = jamBoard();
    const { tempoBpm, sections, playing } = useJam.getState();
    const bars = (board.sideSec(side, board.engine?.state().sec ?? 0) * tempoBpm) / 240;
    const map = sections[side];
    const end = map.length ? map[map.length - 1]!.bar + map[map.length - 1]!.bars : 0;
    const inLoop = end ? ((bars % end) + end) % end : bars;
    const name = map.find((m) => inLoop >= m.bar && inLoop < m.bar + m.bars)?.name ?? "";
    const whole = Math.floor(inLoop + 1e-4);
    const next = `${whole + 1}.${Math.floor((inLoop - whole) * 4 + 1e-3) + 1}${name ? ` · ${name}` : ""}`;
    const shown = playing || bars > 0 ? next : "1.1";
    if (shown !== last.current && text.current) text.current.textContent = last.current = shown;
  });
  return <span ref={text} className={s.position} data-tip="Bar and beat of this side" />;
}

export function Deck({ side }: { side: Side }) {
  const by = useLabels((l) => l.by);
  const names = useJam((j) => j.channels.filter((c) => c.side === side).map((c) => by[c.path] || c.name).join(", "));
  const cues = useJam((j) => j.hotCues[side]);
  const bpm = useJam((j) => j.tempoBpm);
  const loop = useJam((j) => j.pending[`${side}/loop`] ?? j.values[`${side}/loop`] ?? 0);
  const waiting = useJam((j) => `${side}/loop` in j.pending);
  const { loopBeats, jumpBeats } = useDeckSizes((d) => d[side]);
  const [pressed, setPressed] = useState(-1);
  const board = jamBoard();
  const S = side.toUpperCase();
  const looping = loop > 0;
  const setLoop = (beats: number) => {
    useDeckSizes.setState((d) => ({ [side]: { ...d[side], loopBeats: beats } }));
    if (looping) board.set(side, "loop", (beats * 60) / bpm);
  };
  const li = LOOP_SIZES.indexOf(loopBeats);
  const ji = JUMP_SIZES.indexOf(jumpBeats);
  return (
    <section className={s.deck} data-side={side} aria-label={`Deck ${S}`}>
      <header className={s.deckHead}>
        <span className={s.deckName} data-tip={names || "Nothing on this side yet"}>
          {S}
        </span>
        <span className={s.deckNames}>{names || "nothing on this side"}</span>
        <Position side={side} />
        <span className={s.deckLevel}>
          <Knob target={side} id="gain" label={`Deck ${S} volume`} size="s" />
          <Meter target={side} label={`Deck ${S}`} />
        </span>
      </header>

      <div className={s.group}>
        <span className={s.groupName}>HOT CUE</span>
        <div className={s.pads} role="group" aria-label={`Deck ${S} hot cues`}>
          {[0, 1, 2, 3].map((slot) => {
            const cue = cues.find((c) => c.slot === slot);
            const bar = cue ? Math.floor(cue.bar) + 1 : 0;
            return (
              <button
                key={slot}
                type="button"
                className={s.pad}
                data-slot={slot}
                data-set={cue ? true : undefined}
                data-pressed={pressed === slot || undefined}
                aria-label={cue ? `Deck ${S} hot cue ${slot + 1}, bar ${bar}. Press to jump; Delete clears it` : `Deck ${S} hot cue ${slot + 1}, empty. Press to keep this spot`}
                data-tip={cue ? `Jump to bar ${bar} (follows Snap). Right-click or Delete clears` : "Keep this spot"}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  setPressed(slot);
                  if (e.shiftKey) board.clearCue(side, slot);
                  else board.hotCue(side, slot);
                }}
                onPointerUp={() => setPressed(-1)}
                onPointerLeave={() => setPressed(-1)}
                onClick={(e) => {
                  // Keyboard presses arrive as clicks with no pointer.
                  if (e.detail === 0) board.hotCue(side, slot);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  board.clearCue(side, slot);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Delete" || e.key === "Backspace") {
                    e.preventDefault();
                    board.clearCue(side, slot);
                  }
                }}
              >
                <b>{slot + 1}</b>
                <i>{cue ? `bar ${bar}` : "set"}</i>
              </button>
            );
          })}
        </div>
      </div>

      <div className={s.group}>
        <span className={s.groupName}>LOOP</span>
        <div className={s.stepper} role="group" aria-label={`Deck ${S} loop`}>
          <button type="button" className={s.step} disabled={li <= 0} aria-label={`Halve deck ${S} loop`} data-tip="Halve" onClick={() => setLoop(LOOP_SIZES[li - 1]!)}>
            ½
          </button>
          <button
            type="button"
            className={s.loop}
            aria-pressed={looping}
            data-waiting={waiting || undefined}
            aria-label={looping ? `Exit deck ${S} loop` : `Loop deck ${S}, ${sizeName(loopBeats)}`}
            data-tip="Loop, or let it go (follows Snap)"
            onClick={() => board.set(side, "loop", looping ? 0 : (loopBeats * 60) / bpm)}
          >
            {sizeName(loopBeats)}
          </button>
          <button type="button" className={s.step} disabled={li >= LOOP_SIZES.length - 1} aria-label={`Double deck ${S} loop`} data-tip="Double" onClick={() => setLoop(LOOP_SIZES[li + 1]!)}>
            ×2
          </button>
        </div>
      </div>

      <div className={s.group}>
        <span className={s.groupName}>BEAT JUMP</span>
        <div className={s.stepper} role="group" aria-label={`Deck ${S} beat jump`}>
          <button type="button" className={s.step} aria-label={`Jump deck ${S} back ${sizeName(jumpBeats)}`} data-tip="Jump back (follows Snap)" onClick={() => board.jump(side, -jumpBeats)}>
            ◀
          </button>
          <button
            type="button"
            className={s.size}
            aria-label={`Deck ${S} jump size, ${sizeName(jumpBeats)}. Press to change`}
            data-tip="How far a jump goes"
            onClick={() => useDeckSizes.setState((d) => ({ [side]: { ...d[side], jumpBeats: JUMP_SIZES[(ji + 1) % JUMP_SIZES.length]! } }))}
          >
            {sizeName(jumpBeats)}
          </button>
          <button type="button" className={s.step} aria-label={`Jump deck ${S} forward ${sizeName(jumpBeats)}`} data-tip="Jump forward (follows Snap)" onClick={() => board.jump(side, jumpBeats)}>
            ▶
          </button>
        </div>
      </div>

      <button type="button" className={s.sync} aria-label={`Sync deck ${S}`} data-tip="Back in step with the bar, after jumps off the grid" onClick={() => board.sync(side)}>
        BEAT SYNC
      </button>
    </section>
  );
}
