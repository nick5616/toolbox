/** What next?: three moves that would fit now. Tap one, or ignore them. */
import { useState } from "react";
import { useFrame } from "../decks/hooks";
import { jamBoard, useJam } from "../store";
import { suggest, type Suggestion } from "./suggest";
import s from "./Bend.module.css";

/** The three for this moment, looked at again each bar. */
export function useSuggestions(): Suggestion[] {
  const [bar, setBar] = useState(0);
  const channels = useJam((j) => j.channels);
  useJam((j) => j.values);
  useJam((j) => j.pending);
  useFrame(() => {
    const sec = jamBoard().engine?.state().sec ?? 0;
    const now = Math.floor((sec * useJam.getState().tempoBpm) / 240 + 1e-3);
    if (now !== bar) setBar(now);
  });
  const board = jamBoard();
  return suggest({ channels, bar, value: (t, id) => board.held(t, id) });
}

export function take(suggestion: Suggestion): void {
  const board = jamBoard();
  const barSec = 240 / useJam.getState().tempoBpm;
  let first: number | null = null;
  for (const step of suggestion.steps) {
    let at = step.on === "now" ? null : board.boundary(step.on === "phrase" ? "phrase" : "bar");
    // "Now up, down on the phrase" must not land both on one line.
    if (at !== null && step.on === "phrase" && first !== null && at <= first + 0.01) at += 8 * barSec;
    first ??= at;
    const before = board.held(step.target, step.id);
    board.set(step.target, step.id, step.value, { at });
    if (step.bars > 0) {
      const back = (at ?? board.boundary("bar") ?? 0) + step.bars * barSec;
      if (useJam.getState().playing) board.set(step.target, step.id, before, { at: back });
    }
  }
}

export function Next({ items, onHover }: { items: Suggestion[]; onHover(tile: string): void }) {
  return (
    <div className={s.next} role="group" aria-label="What next?">
      <h3 data-tip="Three moves that would fit now. Each is an ordinary move, recorded like any other.">What next?</h3>
      {items.map((it, i) => (
        <button
          key={it.id}
          type="button"
          className={s.idea}
          data-tip={`${it.why}${i === 0 ? " (N)" : ""}`}
          onPointerEnter={() => onHover(it.tile)}
          onPointerLeave={() => onHover("")}
          onFocus={() => onHover(it.tile)}
          onBlur={() => onHover("")}
          onClick={() => take(it)}
        >
          <i aria-hidden="true" />
          <span>{it.title}</span>
        </button>
      ))}
    </div>
  );
}
