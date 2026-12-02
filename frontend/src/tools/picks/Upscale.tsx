/**
 * Upscale picks (docs/specs/picks-free.md §8): opens the Upscaler inside
 * Picks with the chosen pictures, as a drawer (or the Upscaler's own window
 * with the same hand-off). The Upscaler shows its own results, so Reveal,
 * Open and Save a copy are there.
 */
import { useMemo } from "react";
import { ToolClickIn } from "@/components/ToolClickIn";
import { FAV, labelsOf, withLabel } from "./labels";
import { pickedIndexes, type Doc } from "./logic";
import { sortByOrder } from "./order";
import { usePicks } from "./store";

/** What the Export panel offers to upscale: Picks, Favorites, then each label of the session's own. */
export interface UpscaleChoice {
  /** "picks" or "label:<id>". */
  value: string;
  label: string;
  /** The pictures in your order. */
  items: number[];
}

export function upscaleChoices(doc: Doc): UpscaleChoice[] {
  return [
    { value: "picks", label: "Picks", items: sortByOrder(doc, pickedIndexes(doc)) },
    ...labelsOf(doc).map((l) => ({ value: `label:${l.id}`, label: l.id === FAV ? "Favorites" : l.name, items: sortByOrder(doc, withLabel(doc, l.id)) })),
  ];
}

export interface UpscalePicksProps {
  /** The pictures to upscale (item indexes, in the order they go). */
  items: number[];
  /** Launcher look: a row in a panel or a small button in a strip. */
  variant?: "row" | "icon";
  /** The launcher's text ("Upscale 12 picks"). */
  title?: string;
}

export const UPSCALE_WIDTH = 560;

/** The file paths of `items`, in the order given (indexes outside the session are dropped). */
export function pathsOf(doc: { items: ReadonlyArray<{ path: string }> } | null, items: readonly number[]): string[] {
  const out: string[] = [];
  for (const i of items) {
    const p = doc?.items[i]?.path;
    if (p) out.push(p);
  }
  return out;
}

export function UpscalePicks({ items, variant = "row", title }: UpscalePicksProps) {
  const doc = usePicks((s) => s.doc);
  const paths = useMemo(() => pathsOf(doc, items), [doc, items]);
  const n = paths.length;
  return (
    <ToolClickIn
      host="picks"
      module="upscaler"
      inputs={paths}
      variant={variant}
      width={UPSCALE_WIDTH}
      title={title ?? `Upscale ${n} ${n === 1 ? "picture" : "pictures"}`}
      disabledReason={n === 0 ? "Nothing to upscale here" : undefined}
    />
  );
}
