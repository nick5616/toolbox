/** The shelf: each instrument as a small still of itself. Black Hole and Weather live here too. */
import { useEffect, useRef } from "react";
import { effect } from "@/blocks/cabinet/registry";
import { alpha, blob, glow, rng, TAU } from "@/blocks/deep/kit";
import type { DeepFrame } from "@/blocks/deep/types";
import { place, usePlaced, useStanding } from "../stage/Deep";
import { useJam } from "../store";
import { drop, useFloor } from "./floorState";
import { frameOf, hostFor } from "./host";
import { INSTRUMENTS, type Instrument } from "./instruments";
import s from "./deep.module.css";

const W = 420;
const H = 250;

/** The picture at rest, painted once. */
function Still({ inst }: { inst: Instrument }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const names = useJam((j) => j.channels.map((c) => c.name).join("|"));
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // as if nothing had been touched
    const scene = inst.scene({ ...hostFor(11), get: (c) => REST[c] ?? 0, set: () => {}, fire: () => {} });
    const f: DeepFrame = { ...frameOf(inst.short, 1.3, 0), dt: 0, playing: false, meters: () => null };
    scene.draw(ctx, W, H, f);
  }, [inst, names]);
  return <canvas ref={ref} width={W} height={H} aria-hidden="true" />;
}
const REST: Record<string, number> = { "couples.a": 0, "couples.b": 1, "couples.room": 0.6, "skin.body": -1, "skin.skin": -1, "skin.pieces": 0.4, "phone.who": 0, "phone.gen": 3, "familiar.appetite": 0.6, "seance.dim": 0.4, "door.walk": 0.55, "gear.gear": 2, "undertow.beats": 4, "line.who": -1, "line.amount": 0.7, "line.every": 1, "spill.bounce": 0.5 };

/** Black Hole and Weather are Cabinet's; here is what they look like from the deep. */
function Guest({ id }: { id: "black-hole" | "weather" }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext("2d");
    if (!c) return;
    const r = rng(9);
    if (id === "black-hole") {
      c.fillStyle = "#04040a";
      c.fillRect(0, 0, W, H);
      for (const [i, colour] of ["#ff5d62", "#ffc24e", "#e9ecff", "#4ea1ff"].entries()) {
        for (let k = 0; k < 26; k++) {
          const y = 30 + i * 62 + (r() - 0.5) * 16;
          c.strokeStyle = alpha(colour, 0.15 + r() * 0.4);
          c.beginPath();
          c.moveTo(0, y);
          c.bezierCurveTo(W * 0.35, y, W * 0.46, H / 2 + (y - H / 2) * 0.25, W * 0.6, H / 2);
          c.bezierCurveTo(W * 0.74, H / 2 + (y - H / 2) * 0.25, W * 0.8, y, W, y);
          c.stroke();
        }
      }
      glow(c, W * 0.6, H / 2, 90, "#ffb060", 0.8);
      c.fillStyle = "#000";
      c.beginPath();
      c.arc(W * 0.6, H / 2, 42, 0, TAU);
      c.fill();
      c.strokeStyle = "#ffe0b0";
      c.lineWidth = 2;
      c.stroke();
    } else {
      c.fillStyle = "#e9e2d2";
      c.fillRect(0, 0, W, H);
      glow(c, W * 0.74, H * 0.28, 60, "#c8402c", 0.7);
      for (let i = 0; i < 4; i++) {
        c.fillStyle = `rgba(30,42,56,${0.18 + i * 0.22})`;
        c.beginPath();
        c.moveTo(0, H);
        for (let x = 0; x <= W; x += 14) c.lineTo(x, H * (0.42 + i * 0.14) - Math.abs(Math.sin(x * 0.011 + i * 2)) * H * (0.26 - i * 0.05) + r() * 7);
        c.lineTo(W, H);
        c.fill();
      }
      for (let i = 0; i < 9; i++) {
        c.fillStyle = "rgba(40,52,70,0.28)";
        blob(c, W * 0.12 + i * 22, H * 0.18 + r() * 24, 30, 13, i + 2, 0.3);
        c.fill();
      }
    }
  }, [id]);
  return <canvas ref={ref} width={W} height={H} aria-hidden="true" />;
}

export function Shelf() {
  const items = useFloor((f) => f.items);
  const standing = useStanding();
  return (
    <ul className={s.shelf} aria-label="The Deep End">
      {INSTRUMENTS.map((inst) => (
        <li key={inst.id}>
          <button type="button" aria-pressed={items.some((p) => p.id === inst.id)} data-tip={inst.job} onClick={() => drop(inst.id)}>
            <Still inst={inst} />
            <strong>{inst.name}</strong>
          </button>
        </li>
      ))}
      {(["black-hole", "weather"] as const).map((id) => {
        const def = effect(id);
        if (!def) return null;
        return (
          <li key={id}>
            <button type="button" aria-pressed={standing.includes(id)} data-tip={def.line} onClick={() => (standing.includes(id) ? usePlaced.setState({ open: id }) : place(id))}>
              <Guest id={id} />
              <strong>{def.name}</strong>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
