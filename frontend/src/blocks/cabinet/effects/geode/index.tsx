import geode from "../../../dsp/geode/dsp";
import { fullParams } from "../../params";
import { seeded } from "../../random";
import type { EffectDef } from "../../types";
import { useKnob } from "../../useKnob";
import type { EffectKnobProps } from "../../types";
import { GEODE_PRESETS } from "./presets";
import styles from "./knob.module.css";

/** A cut stone that turns: its colours come round as you turn it. */
function GemKnob(props: EffectKnobProps) {
  const bind = useKnob(props);
  return (
    <div {...bind} className={styles.knob} data-tip={props.tip}>
      <span className={styles.gem} style={{ "--v": props.value } as React.CSSProperties} aria-hidden="true">
        <span className={styles.table} />
      </span>
      <span className={styles.label}>{props.label}</span>
      <span className={styles.text} data-knob-value="">
        {props.text}
      </span>
    </div>
  );
}

const def: EffectDef = {
  id: "geode",
  name: "Geode",
  line: "Crystals that ring in tune with your chord.",
  dsp: geode,
  presets: GEODE_PRESETS,
  big: {
    label: "Strike them all",
    tip: "Rings every crystal, low to high",
    press: (h) => h.trigger("shatter"),
  },
  surprise(seed) {
    const r = seeded(seed);
    return fullParams(geode.params, {
      crack: r.between(0.5, 1),
      facets: Math.round(r.between(2, 6)),
      bend: r.next() ** 1.4,
      ring: r.between(0.12, 0.88),
      shine: r.between(0.2, 0.9),
      glint: r.next() < 0.5 ? 0 : r.pick([1, 2]),
      sync: r.next() < 0.7 ? 1 : 0,
      cutLo: r.logBetween(40, 450),
      cutHi: r.logBetween(3500, 16000),
      chord: 0,
      kind: 3,
    });
  },
  skin: {
    "--fx-bg": "#141120",
    "--fx-ink": "#f1e9f8",
    "--fx-soft": "#b9abcb",
    "--fx-line": "#3a3152",
    "--fx-acc": "#e879c6",
    "--fx-acc-ink": "#1a0f1d",
    "--fx-big": "linear-gradient(100deg, #f2c35a, #f07a6a, #e264b6, #9a7cf0, #58b6ee, #5fd6bd)",
  },
  Knob: GemKnob,
  loadScene: () => import("./scene").then((m) => m.createGeodeScene),
};

export default def;
