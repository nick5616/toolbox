import type { CSSProperties, ReactNode } from "react";
import { cx } from "@/components";
import { LIGHT } from "@/forge/light";
import { svgWireStyle, type WireType, type WireVisualState } from "../graph/wireStyle";
import styles from "./Circuit.module.css";

export interface LightWireProps {
  /** SVG path data in world coordinates. */
  d: string;
  /** The value type's colour (files are orange). */
  type: WireType;
  value?: boolean;
  /** A value that may not fit: drawn dashed. */
  dashed?: boolean;
  state: WireVisualState;
  /** Light may move (window visible, page shown). */
  active: boolean;
  /** Core brightness 0.5..1 (a run's throughput). */
  bright?: number;
  /** Extra elements (a hit path) drawn on top inside the group. */
  children?: ReactNode;
}

/** Whether a state carries moving light (§B3.1: a wire being dragged draws a Flow trail). */
export function wireFlows(state: WireVisualState): boolean {
  return state === "flow" || state === "drag";
}

/**
 * A light guide: a faint wide underlay in the value type's colour, a bright core
 * and, while light moves through it, a travelling dash layer (`forge-flow`).
 */
export function LightWire({ d, type, value, dashed, state, active, bright = 1, children }: LightWireProps) {
  const failed = state === "failed";
  const flows = wireFlows(state) && !value;
  const style = { ["--c"]: failed ? "var(--light-alarm)" : `var(--type-${type})`, ["--bright"]: bright } as CSSProperties;
  return (
    <g
      className={cx(styles.guide, value && styles.guideValue, dashed && styles.guideDashed, state === "dim" && styles.guideDim, (state === "selected" || state === "drag") && styles.guideOn)}
      style={style}
      data-wire-state={state}
      data-wire-flow={flows && active ? "on" : "off"}
    >
      <path d={d} className={styles.underlay} />
      <path d={d} className={styles.core} style={svgWireStyle(type, value === true, dashed === true, failed)} data-wire-channel={value ? "value" : "files"} />
      {flows && <path d={d} className={cx(styles.dashes, active && LIGHT.flow)} data-flow="" />}
      {children}
    </g>
  );
}
