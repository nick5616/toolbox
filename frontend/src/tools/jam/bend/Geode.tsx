/** Geode on Jam's board: Cabinet's own window, with every knob a recorded move. */
import { useEffect, useMemo, useRef, useState } from "react";
import { createEffectController, SILENT, type EffectController } from "@/blocks/cabinet/controller";
import { EffectPanel } from "@/blocks/cabinet/EffectPanel";
import { effect } from "@/blocks/cabinet/registry";
import { Knob } from "../decks/Knob";
import { jamBoard, useJam } from "../store";
import { Canvas, fade, glow, loudness, Tile, type Draw } from "./glass";
import s from "./Bend.module.css";

const geode = effect("geode")!;
const PARAMS = geode.dsp.params.map((p) => p.id);

function useTarget() {
  const channels = useJam((j) => j.channels);
  const [picked, setPicked] = useState("master");
  const target = picked !== "master" && !channels.some((c) => c.id === picked) ? "master" : picked;
  return { channels, target, setPicked };
}

/** The panel's knobs are the board's: they read it, and turning one is a move. */
function useGeode(target: string): EffectController {
  const quiet = useRef(false);
  const controller = useMemo(() => {
    const board = jamBoard();
    return createEffectController(
      geode,
      { params: Object.fromEntries(PARAMS.map((p) => [p, board.held(target, `geode.${p}`)])), seed: 1 },
      {
        send(name, value) {
          if (quiet.current) return;
          if (name.startsWith("!")) jamBoard().set(target, `geode${name}`, value);
          else if (name === "off") jamBoard().set(target, "geode.off", value);
          else jamBoard().set(target, `geode.${name}`, value);
        },
        levels() {
          const l = jamBoard().engine?.levels(target) ?? SILENT;
          return { in: l, out: l };
        },
        meters: () => jamBoard().engine?.meters(`${target}/geode`) ?? null,
        clock() {
          const st = jamBoard().engine?.state();
          return { t: st?.sec ?? 0, playing: !!st?.playing, beat: st?.beat ?? 0, bpm: st?.bpm ?? 120 };
        },
      },
    );
  }, [target]);
  // Panic, the morph pad and a replay move knobs from outside.
  const outside = useJam((j) => PARAMS.map((p) => j.pending[`${target}/geode.${p}`] ?? j.values[`${target}/geode.${p}`] ?? "").join("|"));
  useEffect(() => {
    const board = jamBoard();
    const changed = Object.fromEntries(PARAMS.filter((p) => Math.abs(controller.get(p) - board.held(target, `geode.${p}`)) > 1e-6).map((p) => [p, board.held(target, `geode.${p}`)]));
    if (!Object.keys(changed).length) return;
    quiet.current = true;
    controller.apply(changed, controller.values().preset);
    quiet.current = false;
  }, [outside, controller, target]);
  return controller;
}

function Panel({ target, onClose }: { target: string; onClose(): void }) {
  const controller = useGeode(target);
  return (
    <EffectPanel
      controller={controller}
      className={s.panel}
      actions={
        <button type="button" className={s.btn} onClick={onClose} data-tip="Back to the tray (Escape)">
          Done
        </button>
      }
    />
  );
}

export function Geode({ lit, open, onOpen }: { lit?: boolean; open: boolean; onOpen(open: boolean): void }) {
  const { channels, target, setPicked } = useTarget();
  const crack = useJam((j) => j.pending[`${target}/geode.crack`] ?? j.values[`${target}/geode.crack`] ?? 0);
  const state = useRef({ target, crack });
  state.current = { target, crack };
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) dialog.current?.querySelector<HTMLElement>("[tabindex], button")?.focus({ preventScroll: true });
  }, [open]);

  // The crystals on the tile: the notes really ringing, from the device's meters.
  const draw: Draw = (ctx, w, h, _t, colour) => {
    const { target, crack } = state.current;
    const m = jamBoard().engine?.meters(`${target}/geode`);
    const loud = loudness(target);
    const hues = ["--jam-all", "--jam-other", "--jam-bass", "--jam-more", "--jam-music"];
    const n = 12;
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < n; i++) {
      const v = crack > 0 && m ? Math.min(1, (m[i] ?? 0) * 3) : 0;
      const x = ((i + 0.5) / n) * w;
      const tall = 6 + (((i * 7) % 5) / 5) * h * 0.25 + v * h * 0.55;
      const half = (w / n) * 0.42;
      const c = colour(hues[i % hues.length]!);
      ctx.fillStyle = fade(c, 0.12 + crack * 0.2 + v * 0.55);
      ctx.beginPath();
      ctx.moveTo(x - half, h);
      ctx.lineTo(x - half, h - tall * 0.75);
      ctx.lineTo(x, h - tall);
      ctx.lineTo(x + half, h - tall * 0.75);
      ctx.lineTo(x + half, h);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = fade(c, 0.35 + v * 0.6);
      ctx.stroke();
      if (v > 0.05) glow(ctx, x, h - tall, half * 3, c, v * 0.6);
    }
    ctx.globalCompositeOperation = "source-over";
    glow(ctx, w / 2, h, w * 0.6, colour("--jam-all"), crack * (0.15 + loud * 0.3));
  };

  return (
    <>
      <Tile
        id="geode"
        title="Geode"
        tip="A bank of crystals tuned to the song's chord that rings whenever sound passes through."
        hue="--jam-all"
        lit={lit}
        actions={
          <button type="button" className={s.btn} aria-expanded={open} data-tip="Open the cluster and all its knobs" onClick={() => onOpen(true)}>
            Open
          </button>
        }
      >
        <div className={s.column}>
          <div className={s.pick}>
            <select aria-label="Where the crystals grow" data-tip="Where the crystals grow" value={target} onChange={(e) => setPicked(e.target.value)}>
              <option value="master">Everything</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.side.toUpperCase()} {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className={s.withSide}>
            <div className={s.fill}>
              <Canvas draw={draw} />
            </div>
            <span className={s.sideKnob}>
              <Knob key={`c${target}`} target={target} id="geode.crack" label="Crystal crack" name="CRACK" size="s" />
              <Knob key={`r${target}`} target={target} id="geode.ring" label="Crystal ring" name="RING" size="s" />
            </span>
          </div>
        </div>
      </Tile>
      {open && (
        <div
          ref={dialog}
          className={s.overlay}
          role="dialog"
          aria-label="Geode"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            onOpen(false);
          }}
        >
          <Panel key={target} target={target} onClose={() => onOpen(false)} />
        </div>
      )}
    </>
  );
}

