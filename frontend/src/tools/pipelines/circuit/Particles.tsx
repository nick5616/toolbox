import type { CSSProperties } from "react";
import { cx } from "@/components";
import type { WireType } from "../graph/wireStyle";
import styles from "./Circuit.module.css";

export interface ParticleWire {
  id: string;
  d: string;
  type: WireType;
  count: number;
  dense: boolean;
}

/**
 * Items travelling along their wires (§B3.2): one dot per item, moved by CSS
 * `offset-distance` along the wire's own path (transform-only, no JS per frame).
 * Their number comes from `allocateParticles`, so a run never draws more than 200.
 * Nothing renders at all while light can't move.
 */
export function Particles({ wires, active }: { wires: readonly ParticleWire[]; active: boolean }) {
  if (!active) return <div className={styles.particles} data-particles="0" aria-hidden="true" />;
  let total = 0;
  const groups = wires.filter((w) => w.count > 0);
  for (const w of groups) total += w.count;
  return (
    <div className={styles.particles} data-particles={total} aria-hidden="true">
      {groups.map((w) => (
        <div key={w.id} className={cx(styles.stream, w.dense && styles.streamDense)} data-stream={w.id} style={{ ["--c"]: `var(--type-${w.type})`, ["--path"]: `path("${w.d}")` } as CSSProperties}>
          {Array.from({ length: w.count }, (_, i) => (
            <span key={i} className={styles.dot} style={{ ["--at"]: `${Math.round((i / w.count) * 100)}%`, ["--delay"]: `${(-(i / w.count) * (w.dense ? 1.1 : 2.4)).toFixed(2)}s` } as CSSProperties} />
          ))}
        </div>
      ))}
    </div>
  );
}
