import laser from "../../../dsp/laser-box/dsp";
import { fullParams } from "../../params";
import { seeded } from "../../random";
import type { EffectDef, EffectKnobProps, SceneHost } from "../../types";
import { useKnob } from "../../useKnob";
import { LASER_PRESETS } from "./presets";
import styles from "./knob.module.css";

function LaserKnob(props: EffectKnobProps) {
  const bind = useKnob(props);
  return (
    <div {...bind} className={styles.knob} data-tip={props.tip}>
      <span className={styles.cap} style={{ "--v": props.value } as React.CSSProperties} aria-hidden="true">
        <span className={styles.line} />
      </span>
      <span className={styles.label}>{props.label}</span>
      <span className={styles.text} data-knob-value="">
        {props.text}
      </span>
    </div>
  );
}

let shakes = 0;
/** Knocks all three mirrors and the aim somewhere new, then fires into it. */
function shake(h: SceneHost): void {
  const r = seeded(h.seed * 193 + ++shakes);
  const next: [string, number][] = [
    ["turn1", Math.round(r.between(0, 180))],
    ["turn2", Math.round(r.between(0, 180))],
    ["turn3", Math.round(r.between(0, 180))],
    ["aim", Math.round(r.between(-50, 50))],
  ];
  for (const [id] of next) h.set(id, h.get(id), "start");
  for (const [id, v] of next) h.set(id, v, "move");
  for (const [id] of next) h.set(id, h.get(id), "end");
  h.trigger("zap", r.next());
}

const def: EffectDef = {
  id: "laser-box",
  name: "Laser Box",
  line: "Every wall it meets is an echo.",
  dsp: laser,
  presets: LASER_PRESETS,
  big: { label: "Shake the box", tip: "Knocks the mirrors somewhere new and fires into it", press: shake },
  surprise(seed) {
    const r = seeded(seed);
    return fullParams(laser.params, {
      aim: Math.round(r.between(-55, 55)),
      height: r.between(0.1, 0.9),
      turn1: Math.round(r.between(0, 180)),
      turn2: Math.round(r.between(0, 180)),
      turn3: Math.round(r.between(0, 180)),
      prismX: r.between(0.15, 0.85),
      prismY: r.between(0.15, 0.85),
      size: r.pick([0.25, 0.375, 0.5, 0.75, 1, 1.5, 2]),
      bounces: Math.round(r.between(5, 44)),
      gloss: r.between(0.3, 0.88),
      heat: r.next() * r.next(),
      snap: r.next() < 0.7 ? 1 : 0,
    });
  },
  skin: {
    "--fx-bg": "#0e0507",
    "--fx-ink": "#ffe9e4",
    "--fx-soft": "#ad8a8a",
    "--fx-line": "#3a171c",
    "--fx-acc": "#ff2c3c",
    "--fx-acc-ink": "#190305",
  },
  Knob: LaserKnob,
  loadScene: () => import("./scene").then((m) => m.createLaserScene),
};

export default def;
