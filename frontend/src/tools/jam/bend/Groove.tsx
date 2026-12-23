/** Groove steal: one part's rhythm, step by step, opening and closing another. */
import { useRef, useState } from "react";
import { Fader } from "../decks/Fader";
import { useControl } from "../decks/hooks";
import { jamBoard, useJam } from "../store";
import { colorVar } from "../ui/palette";
import { Canvas, fade, glow, loudness, Tile, type Draw } from "./glass";
import s from "./Bend.module.css";

export function Groove({ lit }: { lit?: boolean }) {
  const channels = useJam((j) => j.channels);
  const [picked, setPicked] = useState("");
  const to = channels.find((c) => c.id === picked) ?? channels.find((c) => c.role === "music") ?? channels.find((c) => c.role !== "drums") ?? channels[0]!;
  const fromIndex = Math.round(useControl(to.id, "groove.from").value);
  const amount = useControl(to.id, "groove").value;
  // Until one is chosen: the drums, or whoever isn't the one being moved.
  const chosen = channels[fromIndex] && channels[fromIndex]!.id !== to.id ? fromIndex : -1;
  const drums = channels.findIndex((c) => c.role === "drums" && c.id !== to.id);
  const from = chosen >= 0 ? chosen : drums >= 0 ? drums : channels.findIndex((c) => c.id !== to.id);
  const source = channels[from];
  const state = useRef({ to: to.id, amount });
  state.current = { to: to.id, amount };

  // Turning it up first says whose rhythm, so the take knows.
  const arm = () => {
    if (from >= 0 && from !== fromIndex) jamBoard().set(to.id, "groove.from", from);
  };

  const draw: Draw = (ctx, w, h, t, colour) => {
    const { to, amount } = state.current;
    const m = jamBoard().engine?.meters(`${to}/groove`);
    const live = jamBoard().engine?.state().playing && amount > 0;
    const c = colour("--hue");
    const bw = w / 16;
    const pos = m?.[17] ?? 0;
    const gate = m?.[16] ?? 1;
    for (let i = 0; i < 16; i++) {
      const v = amount > 0 ? (m?.[i] ?? 0) : 0;
      const here = live && Math.floor(pos * 16) === i;
      const bh = 3 + v * (h - 8);
      const g = ctx.createLinearGradient(0, h - bh, 0, h);
      g.addColorStop(0, fade(c, here ? 1 : 0.55 + v * 0.3));
      g.addColorStop(1, fade(c, 0.08));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(i * bw + 1.5, h - bh, bw - 3, bh, 3);
      ctx.fill();
      if (here) glow(ctx, (i + 0.5) * bw, h - bh, bw * 2.5, c, 0.4);
    }
    // The gate itself: how open the part is this moment.
    if (live) {
      ctx.fillStyle = fade(colour("--jam-ink"), 0.35 + loudness(to) * 0.6);
      ctx.fillRect(0, 0, w * Math.min(1, gate), 2);
    } else if (!amount) {
      ctx.fillStyle = fade(c, 0.12 + loudness(to) * 0.3 + Math.sin(t) * 0.02);
      ctx.fillRect(0, h - 2, w, 2);
    }
  };

  return (
    <Tile id="groove" title="Groove steal" tip="One part opens and closes to another part's rhythm, followed as it plays and remembered if it stops." hue="--jam-music" lit={lit} note={amount > 0 && source ? `${Math.round(amount * 100)}%` : ""}>
      <div className={s.column} style={source ? ({ "--hue": colorVar(source.role) } as React.CSSProperties) : undefined}>
        <div className={s.pick}>
          <select
            aria-label="Which part moves"
            data-tip="Which part moves"
            value={to.id}
            onChange={(e) => {
              if (amount > 0) jamBoard().set(to.id, "groove", 0);
              setPicked(e.target.value);
            }}
          >
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.side.toUpperCase()} {c.name}
              </option>
            ))}
          </select>
          <span>moves like</span>
          <select aria-label="Whose rhythm" data-tip="Whose rhythm it takes" value={from} onChange={(e) => jamBoard().set(to.id, "groove.from", Number(e.target.value))}>
            {channels.map((c, i) =>
              c.id === to.id ? null : (
                <option key={c.id} value={i}>
                  {c.side.toUpperCase()} {c.name}
                </option>
              ),
            )}
          </select>
        </div>
        <div className={s.fill}>
          <Canvas draw={draw} />
        </div>
        <div onPointerDownCapture={arm} onKeyDownCapture={arm}>
          <Fader key={to.id} target={to.id} id="groove" label={`Groove steal on ${to.name}`} axis="x" />
        </div>
      </div>
    </Tile>
  );
}
