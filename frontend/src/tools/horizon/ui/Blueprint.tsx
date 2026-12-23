/**
 * The Blueprint slot. blocks/arrangement (package B2) draws the real one with
 * these props; until it is merged this stands in, plainly.
 */
import type { ReactNode } from "react";
import type { Arrange } from "@/lib/api";
import s from "./horizon.module.css";

export interface BlueprintProps {
  score: Arrange.Score;
  bodies: Record<string, Arrange.Body | undefined>;
  selection: string[];
  onSelect(ids: string[]): void;
  onChange(blocks: Arrange.Block[], phase: "start" | "move" | "end"): void;
  playheadBar: number;
  onSeek(bar: number): void;
  locked: string[];
  view: { from: number; to: number };
  onView(v: { from: number; to: number }): void;
  readOnly?: boolean;
  overlay?(x: (bar: number) => number): ReactNode;
}

export function Blueprint({ score, selection, onSelect, onSeek, view }: BlueprintProps) {
  const span = Math.max(1, view.to - view.from);
  const pct = (bars: number) => `${(bars / span) * 100}%`;
  return (
    <div className={s.blueprintSlot} data-scrolls="" role="group" aria-label="Blueprint">
      {(score.sources ?? []).map((src) => (
        <div key={src.id} className={s.blueLane}>
          {(score.blocks ?? [])
            .filter((b) => b.source === src.id)
            .map((b) => (
              <button
                key={b.id}
                type="button"
                aria-pressed={selection.includes(b.id)}
                style={{ left: pct(b.bar - view.from), width: pct(b.bars) }}
                onClick={() => {
                  onSelect([b.id]);
                  onSeek(b.bar);
                }}
              >
                {src.name}
              </button>
            ))}
        </div>
      ))}
    </div>
  );
}
