/** Tension: one lever in a tube of liquid. Let go and everything drops on the next downbeat. */
import { useEffect, useRef } from "react";
import { rollPerBeat } from "@/blocks/dsp/tension/dsp";
import { useControl } from "../decks/hooks";
import { jamBoard, useJam } from "../store";
import { Canvas, fade, glow, liquid, loudness, Tile, type Draw } from "./glass";
import { holdTension, releaseTension } from "./hands";
import s from "./Bend.module.css";

export function Tension({ lit }: { lit?: boolean }) {
  const held = useControl("master", "tension");
  const falling = held.waiting && held.value === 0;
  const tube = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  // While a release waits for its downbeat the liquid stays up.
  const last = useRef(0);
  if (held.value > 0) last.current = held.value;
  const shown = falling ? last.current : held.value;
  const state = useRef({ shown: shown / 100, falling });
  state.current = { shown: shown / 100, falling };
  useEffect(() => () => releaseTension(), []);

  const to = (e: React.PointerEvent) => {
    const r = tube.current!.getBoundingClientRect();
    const across = r.width > r.height;
    const v = across ? (e.clientX - r.left) / r.width : (r.bottom - e.clientY) / r.height;
    jamBoard().set("master", "tension", Math.max(1, Math.min(100, Math.round(v * 100))));
  };
  const up = () => {
    if (!dragging.current) return;
    dragging.current = false;
    jamBoard().releaseTension();
  };

  const draw: Draw = (ctx, w, h, t, colour) => {
    const { shown, falling } = state.current;
    const meters = jamBoard().engine?.meters("master/tension");
    const flash = meters?.[1] ?? 0;
    const cool = colour("--jam-music");
    const hot = colour("--jam-hot");
    const c = shown > 0.55 ? hot : cool;
    const energy = loudness("master");
    liquid(ctx, w, h, shown, energy * (0.4 + shown), c, t * (1 + shown * 3));
    if (flash > 0.02) glow(ctx, w / 2, h * (1 - shown), w, colour("--jam-ink"), flash * 0.55);
    // Where the roll speeds up.
    ctx.font = "9px system-ui, sans-serif";
    for (const [at, name] of [[0.35, "roll"], [0.55, "1/16"], [0.78, "1/32"]] as const) {
      const y = h * (1 - at);
      ctx.fillStyle = fade(colour("--jam-ink-dim"), shown >= at ? 0.95 : 0.4);
      ctx.fillRect(0, y, 7, 1);
      ctx.fillText(name, 10, y + 3);
    }
    if (falling) {
      const beat = ((jamBoard().engine?.state().sec ?? 0) * useJam.getState().tempoBpm) / 60;
      ctx.strokeStyle = colour("--jam-ink");
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.24, -Math.PI / 2, -Math.PI / 2 + ((beat % 4) / 4) * Math.PI * 2);
      ctx.stroke();
    }
  };

  return (
    <Tile id="tension" title="Tension" tip="One lever: the low end leaves, the room fills, the picture widens and a drum hit rolls faster. Let go and it all drops on the next downbeat." hue="--jam-hot" lit={lit} note={falling ? "on the downbeat" : shown > 35 ? `roll 1/${rollPerBeat(shown / 100) * 4}` : ""}>
      <div
        ref={tube}
        className={s.drag}
        role="slider"
        tabIndex={0}
        aria-label="Tension. Hold Space or V to raise it; letting go drops it on the next downbeat"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={falling ? "letting go on the downbeat" : held.text}
        data-tip="Push up and hold; let go to drop"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          dragging.current = true;
          to(e);
        }}
        onPointerMove={(e) => dragging.current && to(e)}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) holdTension();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            jamBoard().set("master", "tension", Math.max(1, Math.min(100, shown + (e.key === "ArrowUp" ? 5 : -5))));
          }
        }}
        onKeyUp={(e) => {
          if (e.key === " " || e.key === "Enter" || e.key.startsWith("Arrow")) {
            e.preventDefault();
            releaseTension();
          }
        }}
        onBlur={() => releaseTension()}
      >
        <Canvas draw={draw} />
        <span className={s.big}>{Math.round(shown)}</span>
      </div>
    </Tile>
  );
}
