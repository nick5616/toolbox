import { useEffect, useRef } from "react";
import { Icon } from "@/components";
import { flare } from "@/forge/light";
import styles from "./Circuit.module.css";

/** What each trigger of the pipeline is doing: armed (lit) or off (dark). */
export interface SourcesState {
  watch: { on: boolean; tip: string };
  schedule: { on: boolean; tip: string };
  clip: { on: boolean; tip: string };
}

const LAMPS = [
  { id: "watch", icon: "folder-open" },
  { id: "schedule", icon: "calendar-clock" },
  { id: "clip", icon: "clipboard" },
] as const;

/**
 * Triggers as light sources at the graph's left edge (§B3.1): lit ember with a
 * soft halo while armed, dark when off. Every armed lamp flares when a new run
 * starts (`firedAt` is the pipeline's run count; a change means something fired).
 */
export function Sources({ state, firedAt }: { state: SourcesState; firedAt: number }) {
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  const prev = useRef(firedAt);
  useEffect(() => {
    if (firedAt > prev.current) for (const l of LAMPS) if (state[l.id].on) flare(refs.current[l.id], "var(--light-ember)");
    prev.current = firedAt;
  }, [firedAt, state]);
  return (
    <div className={styles.sources} data-no-wheel="1" role="group" aria-label="Triggers">
      {LAMPS.map((l) => (
        <div
          key={l.id}
          ref={(el) => {
            refs.current[l.id] = el;
          }}
          className={styles.lamp}
          data-lamp={l.id}
          data-lit={state[l.id].on}
          data-tip={state[l.id].tip}
        >
          <Icon name={l.icon} size={14} />
        </div>
      ))}
    </div>
  );
}
