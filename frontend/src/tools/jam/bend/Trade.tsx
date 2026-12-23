/** Trade: the two sides' real spectra in one vessel, and a line between them you drag. */
import { useRef } from "react";
import { TRADE_BANDS, TRADE_HI, TRADE_LO, splitHz } from "@/blocks/dsp/trade/dsp";
import { useAdjust, useControl } from "../decks/hooks";
import { jamBoard, useJam } from "../store";
import { Canvas, fade, glow, Tile, type Draw } from "./glass";
import s from "./Bend.module.css";

const atHz = (hz: number) => Math.log(hz / TRADE_LO) / Math.log(TRADE_HI / TRADE_LO);

export function Trade({ lit }: { lit?: boolean }) {
  const on = useControl("master", "trade").value >= 0.5;
  const flip = useControl("master", "trade.flip").value >= 0.5;
  const split = useControl("master", "trade.split");
  const two = useJam((j) => new Set(j.channels.map((c) => c.side)).size > 1);
  const { props } = useAdjust("Trade crossover", "master", "trade.split", { axis: "x" });
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const spectra = useRef({ a: new Float32Array(TRADE_BANDS), b: new Float32Array(TRADE_BANDS) });
  const state = useRef({ on, flip, split: split.value });
  state.current = { on, flip, split: split.value };

  const to = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    jamBoard().set("master", "trade.split", Math.max(0, Math.min(1, (clientX - r.left) / r.width)));
  };

  const draw: Draw = (ctx, w, h, t, colour) => {
    const { channels, playing } = useJam.getState();
    const engine = jamBoard().engine;
    const sp = spectra.current;
    for (const side of ["a", "b"] as const) {
      for (let j = 0; j < TRADE_BANDS; j++) {
        let top = 0;
        if (playing) {
          for (const c of channels) {
            if (c.side !== side) continue;
            const level = engine?.levels(c.id).rms ?? 0;
            if (level > 1e-4) top = Math.max(top, engine?.meters(`${c.id}/trade`)?.[j] ?? 0);
          }
        }
        sp[side][j] = sp[side][j]! * 0.7 + top * 0.3;
      }
    }
    const { on, flip, split } = state.current;
    const x = split * w;
    const ca = colour("--jam-side-a");
    const cb = colour("--jam-side-b");
    const curve = (v: Float32Array, c: string, lit: number) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      let px = 0;
      let py = h - v[0]! * h * 0.9;
      ctx.lineTo(px, py);
      for (let j = 0; j < TRADE_BANDS; j++) {
        const nx = ((j + 0.5) / TRADE_BANDS) * w;
        const ny = h - v[j]! * h * 0.9 - (v[j]! > 0.02 ? Math.sin(t * 3 + j) * 1.5 : 0);
        ctx.quadraticCurveTo(px, py, (px + nx) / 2, (py + ny) / 2);
        px = nx;
        py = ny;
      }
      ctx.quadraticCurveTo(px, py, w, py);
      ctx.lineTo(w, h);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, fade(c, 0.75 * lit));
      g.addColorStop(1, fade(c, 0.12 * lit));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = fade(c, 0.9 * lit);
      ctx.lineWidth = 1;
      ctx.stroke();
    };
    ctx.globalCompositeOperation = "lighter";
    for (const [v, c, low] of [[sp.a, ca, !flip], [sp.b, cb, flip]] as const) {
      if (!on) curve(v, c, 0.6);
      else {
        // What is heard is bright; what has been traded away is a ghost.
        for (const [from, width, lit] of [[0, x, low ? 1 : 0.14], [x, w - x, low ? 0.14 : 1]] as const) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(from, 0, width, h);
          ctx.clip();
          curve(v, c, lit);
          ctx.restore();
        }
      }
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = fade(colour("--jam-ink-dim"), 0.7);
    ctx.font = "9px system-ui, sans-serif";
    for (const [hz, name] of [[100, "100"], [1000, "1k"], [10000, "10k"]] as const) {
      const gx = atHz(hz) * w;
      ctx.fillRect(gx, h - 4, 1, 4);
      ctx.fillText(name, Math.min(gx + 3, w - ctx.measureText(name).width - 1), h - 3);
    }
    if (on) glow(ctx, x, h / 2, h * 0.7, colour("--jam-ink"), 0.18);
    ctx.fillStyle = fade(colour("--jam-ink"), on ? 0.95 : 0.3);
    ctx.fillRect(x - 0.75, 0, 1.5, h);
  };

  return (
    <Tile
      id="trade"
      title="Trade"
      tip="Swaps A for B by frequency: drag the line across the spectrum and one side keeps everything below it, the other everything above."
      hue="--jam-side-b"
      lit={lit}
      note={!two ? "needs both sides" : on ? `${flip ? "B below, A above" : "A below, B above"} ${split.text}` : "drag across"}
      actions={
        <>
          <button type="button" className={s.btn} aria-pressed={flip} data-tip="Which side sits on top" onClick={() => jamBoard().set("master", "trade.flip", flip ? 0 : 1)}>
            Flip
          </button>
          <button type="button" className={s.btn} aria-pressed={on} data-tip="Trade, or give both sides back (follows Snap)" onClick={() => jamBoard().toggle("master", "trade")}>
            {on ? "Trading" : "Trade"}
          </button>
        </>
      }
    >
      <div
        {...props}
        ref={box}
        className={s.drag}
        data-axis="x"
        data-tip="Drag the line. Arrows move it; Delete centres it."
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          e.currentTarget.focus({ preventScroll: true });
          dragging.current = true;
          to(e.clientX);
          jamBoard().set("master", "trade", 1);
        }}
        onPointerMove={(e) => dragging.current && to(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        <Canvas draw={draw} />
        <span className={s.sideTag} style={{ left: 8, color: `var(--jam-side-${flip ? "b" : "a"})` }}>
          {flip ? "B" : "A"}
        </span>
        <span className={s.sideTag} style={{ right: 8, color: `var(--jam-side-${flip ? "a" : "b"})` }}>
          {flip ? "A" : "B"}
        </span>
        <span className={s.hidden}>{Math.round(splitHz(split.value))} Hz</span>
      </div>
    </Tile>
  );
}
