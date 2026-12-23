import misprint from "../../../dsp/misprint/dsp";
import { fullParams } from "../../params";
import { seeded } from "../../random";
import type { EffectDef, EffectKnobProps } from "../../types";
import { useKnob } from "../../useKnob";
import { MISPRINT_PRESETS } from "./presets";
import styles from "./knob.module.css";

function PrintKnob(props: EffectKnobProps) {
  const bind = useKnob(props);
  return (
    <div {...bind} className={styles.knob} data-tip={props.tip}>
      <span className={styles.print} style={{ "--v": props.value } as React.CSSProperties} aria-hidden="true" />
      <span className={styles.label}>{props.label}</span>
      <span className={styles.text} data-knob-value="">
        {props.text}
      </span>
    </div>
  );
}

const def: EffectDef = {
  id: "misprint",
  name: "Misprint",
  line: "Two printings of one sound, out of register.",
  dsp: misprint,
  presets: MISPRINT_PRESETS,
  big: {
    label: "Paper jam",
    tip: "Hold: the last eighth note sticks in the press and drags round, lower each time",
    press(h) {
      h.trigger("jam", 1);
    },
    release(h) {
      h.trigger("jam", 0);
    },
  },
  surprise(seed) {
    const r = seeded(seed);
    return fullParams(misprint.params, {
      shift: r.next() < 0.4 ? r.between(0.1, 0.4) : r.between(0.42, 0.95),
      pitch: r.pick([-12, -7, -5, -3, 0, 0, 3, 4, 5, 7, 12]) + r.between(-0.12, 0.12),
      dots: r.next() * r.next(),
      ink: r.between(0, 0.9),
      plate: r.between(0.45, 1),
      reprint: r.next() < 0.6 ? 0 : r.between(0.15, 0.7),
    });
  },
  skin: {
    "--fx-bg": "#f4f1e8",
    "--fx-ink": "#17263f",
    "--fx-soft": "#515a70",
    "--fx-line": "#d8d2c2",
    "--fx-acc": "#ff3d7f",
    "--fx-acc-ink": "#1d0a14",
  },
  Knob: PrintKnob,
  loadScene: () => import("./scene").then((m) => m.createMisprintScene),
};

export default def;
