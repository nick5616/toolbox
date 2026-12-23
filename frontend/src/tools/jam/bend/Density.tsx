/** Density: the bar's sixteen steps as the part really plays them; what is left out goes hollow. */
import { useRef, useState } from "react";
import { Fader } from "../decks/Fader";
import { useControl } from "../decks/hooks";
import { jamBoard, useJam } from "../store";
import { colorVar } from "../ui/palette";
import { Canvas, fade, glow, loudness, Tile, type Draw } from "./glass";
import s from "./Bend.module.css";

export function Density({ lit }: { lit?: boolean }) {
  const channels = useJam((j) => j.channels);
  const [picked, setPicked] = useState("");
  const to = channels.find((c) => c.id === picked) ?? channels.find((c) => c.role === "drums") ?? channels[0]!;
  const held = useControl(to.id, "density");
  const state = useRef({ to: to.id, amount: held.value });
  state.current = { to: to.id, amount: held.value };

  const draw: Draw = (ctx, w, h, _t, colour) => {
    const { to, amount } = state.current;
    const m = jamBoard().engine?.meters(`${to}/density`);
    const playing = jamBoard().engine?.state().playing;
    const c = colour("--hue");
    const bw = w / 16;
    const pos = m?.[32] ?? 0;
    const loud = loudness(to);
    for (let i = 0; i < 16; i++) {
      const v = m?.[i] ?? 0;
      const mode = amount === 0 ? 0 : (m?.[16 + i] ?? 0);
      const here = playing && Math.floor(pos * 16) === i;
      const x = i * bw + bw / 2;
      const r = Math.max(1.5, Math.min(bw * 0.4, (h / 2 - 3) * Math.sqrt(v)));
      const y = h - 4 - r - v * (h - 2 * r - 10);
      if (i % 4 === 0) {
        ctx.fillStyle = fade(colour("--jam-ink"), 0.1);
        ctx.fillRect(i * bw, 0, 1, h);
      }
      if (v < 0.1) {
        ctx.fillStyle = fade(c, 0.3);
        ctx.fillRect(x - 1.5, h - 4, 3, 2);
        continue;
      }
      // A drop for each hit: bigger and higher for a stronger one.
      const drop = (dx: number, size: number) => {
        ctx.beginPath();
        ctx.arc(x + dx, y, size, 0, Math.PI * 2);
        if (mode < 0) {
          ctx.strokeStyle = fade(c, 0.45);
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          ctx.fillStyle = fade(c, here ? 1 : 0.7);
          ctx.fill();
        }
      };
      if (mode >= 0) glow(ctx, x, y, r * (here ? 3.4 : 2), c, here ? 0.35 + loud * 0.4 : 0.18);
      if (mode > 0) {
        drop(-r * 0.55, r * 0.75);
        drop(r * 0.65, r * 0.75);
      } else drop(0, r);
    }
  };

  return (
    <Tile id="density" title="Density" tip="Left of centre leaves out the weakest hits first. Right of centre strikes the strongest twice. It learns the bar as it plays." hue="--jam-drums" lit={lit} note={held.value === 0 ? "" : held.text}>
      <div className={s.column} style={{ "--hue": colorVar(to.role) } as React.CSSProperties}>
        <div className={s.pick}>
          <select
            aria-label="Which part"
            data-tip="Which part"
            value={to.id}
            onChange={(e) => {
              if (held.value !== 0) jamBoard().set(to.id, "density", 0);
              setPicked(e.target.value);
            }}
          >
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.side.toUpperCase()} {c.name}
              </option>
            ))}
          </select>
          <span>fewer ◂ ▸ more</span>
        </div>
        <div className={s.fill}>
          <Canvas draw={draw} />
        </div>
        <Fader key={to.id} target={to.id} id="density" label={`Density of ${to.name}`} axis="x" detent={0.04} ticks={[[0, "0"]]} />
      </div>
    </Tile>
  );
}
