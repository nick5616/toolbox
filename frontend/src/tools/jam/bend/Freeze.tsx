/** Freeze: the held instant as ice, and a pad to play it on: across for the note, up for loudness. */
import { useRef, useState } from "react";
import { FREEZE_BANDS } from "@/blocks/dsp/freeze/dsp";
import { useControl } from "../decks/hooks";
import { Knob } from "../decks/Knob";
import { jamBoard } from "../store";
import { Canvas, fade, glow, liquid, loudness, Tile, type Draw } from "./glass";
import s from "./Bend.module.css";

/** A minor pentatonic around the held sound: nothing you can press is wrong. */
export const NOTES = [-5, -2, 0, 3, 5, 7, 10, 12];

export function Freeze({ lit }: { lit?: boolean }) {
  const hold = useControl("master", "freeze.hold").value >= 0.5;
  const note = useControl("master", "freeze.note").value;
  const [latch, setLatch] = useState(false);
  const pad = useRef<HTMLDivElement>(null);
  const playing = useRef(false);
  const state = useRef({ hold, note });
  state.current = { hold, note };

  const play = (e: React.PointerEvent) => {
    const r = pad.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width));
    const y = Math.max(0, Math.min(1, (r.bottom - e.clientY) / r.height));
    const board = jamBoard();
    const next = NOTES[Math.floor(x * NOTES.length)]!;
    if (board.held("master", "freeze.note") !== next) board.set("master", "freeze.note", next);
    board.set("master", "freeze.level", 0.25 + y * 0.75);
  };
  const down = () => jamBoard().set("master", "freeze.hold", 1);
  const up = () => {
    if (!playing.current) return;
    playing.current = false;
    if (!latch) jamBoard().set("master", "freeze.hold", 0);
  };

  const draw: Draw = (ctx, w, h, t, colour) => {
    const { hold, note } = state.current;
    const meters = jamBoard().engine?.meters("master/freeze");
    const ice = meters?.[FREEZE_BANDS] ?? 0;
    const cold = colour("--jam-side-b");
    if (ice < 0.01) liquid(ctx, w, h, 0.16, loudness("master"), cold, t);
    else {
      // Each frequency held is a facet: tall as it is loud, still as it is.
      const bw = w / FREEZE_BANDS;
      ctx.globalCompositeOperation = "lighter";
      for (let j = 0; j < FREEZE_BANDS; j++) {
        const v = meters![j]! * ice;
        if (v < 0.03) continue;
        const cx = (j + 0.5) * bw;
        const top = h - v * h * 0.92;
        const lean = ((j * 37) % 11) - 5;
        const g = ctx.createLinearGradient(0, top, 0, h);
        g.addColorStop(0, fade(colour("--jam-ink"), 0.85 * v));
        g.addColorStop(0.35, fade(cold, 0.6 * v));
        g.addColorStop(1, fade(colour("--jam-other"), 0.08));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(cx - bw * 1.1, h);
        ctx.lineTo(cx + lean, top);
        ctx.lineTo(cx + bw * 1.1, h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      glow(ctx, w / 2, h, w * 0.7, cold, 0.3 * ice);
    }
    const zone = w / NOTES.length;
    ctx.font = "9px system-ui, sans-serif";
    ctx.textAlign = "center";
    NOTES.forEach((n, i) => {
      const on = hold && n === Math.round(note);
      if (i) {
        ctx.fillStyle = fade(colour("--jam-ink"), 0.1);
        ctx.fillRect(i * zone, 0, 1, h);
      }
      if (on) glow(ctx, (i + 0.5) * zone, h * 0.5, zone * 1.4, colour("--jam-ink"), 0.22);
      // A narrow pad names only its landmarks, so the numbers never run together.
      if (zone < 20 && !on && ![-5, 0, 7].includes(n)) return;
      ctx.fillStyle = fade(colour("--jam-ink"), on ? 1 : 0.45);
      ctx.fillText(n > 0 ? `+${n}` : String(n), (i + 0.5) * zone, 12);
    });
    ctx.textAlign = "left";
  };

  return (
    <Tile
      id="freeze"
      title="Freeze"
      tip="Holds the sound of this instant and lets you play it: across picks the note, up is louder."
      hue="--jam-side-b"
      lit={lit}
      note={hold ? "held" : "press and hold"}
      actions={
        <button
          type="button"
          className={s.btn}
          aria-pressed={latch}
          data-tip="Keep holding after you let go"
          onClick={() => {
            setLatch(!latch);
            if (latch && hold) jamBoard().set("master", "freeze.hold", 0);
          }}
        >
          Latch
        </button>
      }
    >
      <div className={s.withSide}>
        <div
          ref={pad}
          className={s.drag}
          role="button"
          tabIndex={0}
          aria-pressed={hold}
          aria-label="Freeze pad. Hold Space to freeze; arrows change the note"
          data-tip="Press and hold; slide to play"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            playing.current = true;
            play(e);
            down();
          }}
          onPointerMove={(e) => playing.current && play(e)}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={(e) => {
            if (e.key === " " || e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) {
                playing.current = true;
                down();
              }
            } else if (e.key.startsWith("Arrow")) {
              e.preventDefault();
              e.stopPropagation();
              const at = Math.max(0, NOTES.indexOf(Math.round(note)));
              const by = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : -1;
              jamBoard().set("master", "freeze.note", NOTES[Math.max(0, Math.min(NOTES.length - 1, at + by))]!);
            }
          }}
          onKeyUp={(e) => {
            if (e.key === " " || e.key === "Enter") {
              e.preventDefault();
              up();
            }
          }}
        >
          <Canvas draw={draw} />
        </div>
        <span className={s.sideKnob}>
          <Knob target="master" id="freeze.over" label="Freeze over the music" name="OVER" size="s" />
        </span>
      </div>
    </Tile>
  );
}
