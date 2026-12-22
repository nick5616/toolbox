import hole from "../../../dsp/black-hole/dsp";
import { fullParams } from "../../params";
import { seeded } from "../../random";
import type { EffectDef, EffectKnobProps } from "../../types";
import { useKnob } from "../../useKnob";
import { HOLE_PRESETS } from "./presets";
import styles from "./knob.module.css";

/** A small dark world: its corona grows as you turn it up. */
function HoleKnob(props: EffectKnobProps) {
  const bind = useKnob(props);
  return (
    <div {...bind} className={styles.knob} data-tip={props.tip}>
      <span className={styles.disc} style={{ "--v": props.value } as React.CSSProperties} aria-hidden="true">
        <span className={styles.moon} />
      </span>
      <span className={styles.label}>{props.label}</span>
      <span className={styles.text} data-knob-value="">
        {props.text}
      </span>
    </div>
  );
}

const def: EffectDef = {
  id: "black-hole",
  name: "Black Hole",
  line: "Time slows, stops and runs backwards near it.",
  dsp: hole,
  presets: HOLE_PRESETS,
  big: {
    label: "Turn inside out",
    tip: "Everything swallowed rushes back and lands on a downbeat",
    press(h) {
      h.trigger("invert");
      if (h.get("pull") > 0) h.set("pull", 0, "move");
    },
  },
  surprise(seed) {
    const r = seeded(seed);
    return fullParams(hole.params, {
      pull: r.between(0.18, 0.95),
      mass: r.between(0.2, 0.9),
      smear: r.between(0.1, 0.85),
      swirl: r.next(),
      rebound: r.between(0.15, 1),
    });
  },
  skin: {
    "--fx-bg": "#09080e",
    "--fx-ink": "#f3ede3",
    "--fx-soft": "#a89f93",
    "--fx-line": "#2a2530",
    "--fx-acc": "#ffb257",
    "--fx-acc-ink": "#140c04",
  },
  Knob: HoleKnob,
  loadScene: () => import("./scene").then((m) => m.createHoleScene),
};

export default def;
