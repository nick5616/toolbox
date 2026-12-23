/** Morph pad: four saved states of the whole board in the corners, and a drop of light between them. */
import { useRef } from "react";
import { useControl } from "../decks/hooks";
import { jamBoard, useJam } from "../store";
import { Canvas, fade, glow, Tile, type Draw } from "./glass";
import s from "./Bend.module.css";

const HUES = ["--jam-voice", "--jam-music", "--jam-bass", "--jam-more"];
const CORNERS = ["top left", "top right", "bottom left", "bottom right"];
const AT = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;

export function Morph({ lit }: { lit?: boolean }) {
  const scenes = useJam((j) => j.scenes);
  const x = useControl("master", "morph.x").value;
  const y = useControl("master", "morph.y").value;
  const pad = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const state = useRef({ x, y, scenes });
  state.current = { x, y, scenes };
  const any = scenes.some(Boolean);

  const to = (e: React.PointerEvent) => {
    const r = pad.current!.getBoundingClientRect();
    const unit = (v: number) => Math.max(0, Math.min(1, v));
    jamBoard().morph(unit((e.clientX - r.left) / r.width), unit((e.clientY - r.top) / r.height));
  };

  const draw: Draw = (ctx, w, h, t, colour) => {
    const { x, y, scenes } = state.current;
    const weights = [(1 - x) * (1 - y), x * (1 - y), (1 - x) * y, x * y];
    const level = jamBoard().engine?.state().playing ? Math.min(1, (jamBoard().engine?.levels("master").rms ?? 0) * 3) : 0;
    ctx.globalCompositeOperation = "lighter";
    AT.forEach(([cx, cy], i) => {
      if (!scenes[i]) return;
      const near = weights[i]!;
      glow(ctx, cx * w, cy * h, Math.max(w, h) * (0.35 + near * 0.55 + level * 0.1), colour(HUES[i]!), 0.16 + near * 0.6);
    });
    ctx.globalCompositeOperation = "source-over";
    // Threads to the corners, thick with how much of each is in the mix.
    AT.forEach(([cx, cy], i) => {
      if (!scenes[i] || weights[i]! < 0.02) return;
      ctx.beginPath();
      ctx.moveTo(x * w, y * h);
      ctx.quadraticCurveTo(w / 2 + Math.sin(t + i) * 4 * level, h / 2 + Math.cos(t * 1.3 + i) * 4 * level, cx * w, cy * h);
      ctx.strokeStyle = fade(colour(HUES[i]!), 0.35 + weights[i]! * 0.6);
      ctx.lineWidth = 1 + weights[i]! * 5;
      ctx.stroke();
    });
    const px = 6 + x * (w - 12);
    const py = 6 + y * (h - 12);
    glow(ctx, px, py, 26 + level * 16, colour("--jam-ink"), 0.5);
    ctx.beginPath();
    ctx.arc(px, py, 6 + level * 3, 0, Math.PI * 2);
    ctx.fillStyle = colour("--jam-ink");
    ctx.fill();
  };

  return (
    <Tile id="morph" title="Morph" tip="Keep up to four states of the whole board in the corners, then glide between them. Transport is left alone." hue="--jam-all" lit={lit} note={any ? "" : "press a corner to keep"}>
      <div className={s.morph}>
        <div
          ref={pad}
          className={s.drag}
          role="group"
          aria-label={`Morph pad, ${Math.round(x * 100)}% across, ${Math.round(y * 100)}% down. Arrow keys move`}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            dragging.current = true;
            to(e);
          }}
          onPointerMove={(e) => dragging.current && to(e)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onKeyDown={(e) => {
            const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
            if (!d) return;
            e.preventDefault();
            e.stopPropagation();
            const step = e.shiftKey ? 0.02 : 0.1;
            jamBoard().morph(Math.max(0, Math.min(1, x + d[0]! * step)), Math.max(0, Math.min(1, y + d[1]! * step)));
          }}
        >
          <Canvas draw={draw} />
          {AT.map(([cx, cy], i) => (
            <button
              key={i}
              type="button"
              className={s.corner}
              data-kept={scenes[i] ? true : undefined}
              style={{ left: cx ? undefined : 3, right: cx ? 3 : undefined, top: cy ? undefined : 3, bottom: cy ? 3 : undefined, "--hue": `var(${HUES[i]})` } as React.CSSProperties}
              aria-label={scenes[i] ? `State ${i + 1}, ${CORNERS[i]}: go there. Shift keeps the board over it; Delete clears it` : `State ${i + 1}, ${CORNERS[i]}: keep the board as it is now`}
              data-tip={scenes[i] ? "Go there. Shift keeps the board over it; right-click clears" : "Keep the board as it is now"}
              onClick={(e) => {
                if (!scenes[i] || e.shiftKey) jamBoard().storeScene(i);
                else jamBoard().morph(cx, cy);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                jamBoard().clearScene(i);
              }}
              onKeyDown={(e) => {
                if (e.key === "Delete" || e.key === "Backspace") {
                  e.preventDefault();
                  e.stopPropagation();
                  jamBoard().clearScene(i);
                }
              }}
            >
              {i + 1}
            </button>
          ))}
        </div>
      </div>
    </Tile>
  );
}
