/** Memory: the last stretch of what was really played, and the part of it coming back. */
import { useRef } from "react";
import { Fader } from "../decks/Fader";
import { useControl } from "../decks/hooks";
import { jamBoard, useJam } from "../store";
import { Canvas, fade, glow, Tile, type Draw } from "./glass";
import s from "./Bend.module.css";

export function Memory({ lit }: { lit?: boolean }) {
  const amount = useControl("master", "memory").value;
  const state = useRef(amount);
  state.current = amount;

  const draw: Draw = (ctx, w, h, _t, colour) => {
    const engine = jamBoard().engine;
    const bpm = useJam.getState().tempoBpm;
    const back = Math.min(20, (8 * 240) / bpm);
    // What was heard from 8 bars ago until now, oldest at the left.
    const past = engine?.history("master", back);
    const c = colour("--jam-other");
    const a = state.current;
    if (!past?.length) return;
    const n = 96;
    let most = 0.02;
    for (const v of past) most = Math.max(most, v);
    // Mean of each slice against the loudest moment, so quiet and loud bars differ.
    const at = (i: number) => {
      let sum = 0;
      let count = 0;
      const from = Math.floor((i / n) * past.length);
      for (let k = from; k < Math.min(past.length, from + past.length / n); k++, count++) sum += past[k] ?? 0;
      return Math.pow(Math.min(1, sum / Math.max(1, count) / most), 1.8);
    };
    const bar = w / 8;
    for (let i = 0; i < n; i++) {
      const v = at(i);
      const x = (i / n) * w;
      // The first bar of the window is what is about to come back.
      const coming = x < bar * 1.001;
      ctx.fillStyle = fade(coming ? colour("--jam-ink") : c, coming ? 0.35 + a * 0.6 : 0.3);
      ctx.fillRect(x, h / 2 - (v * h) / 2, w / n - 1, Math.max(1, v * h));
    }
    for (let i = 1; i < 8; i++) {
      ctx.fillStyle = fade(colour("--jam-ink"), 0.12);
      ctx.fillRect(i * bar, 0, 1, h);
    }
    if (a > 0) glow(ctx, bar / 2, h / 2, h * (0.5 + at(2)), c, 0.3 + a * 0.4);
    const ready = engine?.meters("master/memory")?.[2] ?? 0;
    if (ready < 1) {
      ctx.fillStyle = fade(c, 0.9);
      ctx.fillRect(0, h - 2, w * ready, 2);
    }
  };

  return (
    <Tile id="memory" title="Memory" tip="Brings back what was playing 8 bars ago, underneath what plays now. It is the recording itself, with every move you made then." hue="--jam-other" lit={lit} note={amount > 0 ? `${Math.round(amount * 100)}%, 8 bars ago` : "8 bars ago"}>
      <div className={s.column}>
        <div className={s.fill}>
          <Canvas draw={draw} />
        </div>
        <Fader target="master" id="memory" label="Memory" axis="x" />
      </div>
    </Tile>
  );
}
