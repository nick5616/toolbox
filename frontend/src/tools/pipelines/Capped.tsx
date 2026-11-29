import { useState, type ReactNode } from "react";
import { Button } from "@/components";

/** Lists at most `limit` items, then a button for the rest: a step that split a
 * contact sheet makes ~1,300 files, and a row for each would stall the view.
 * `inList` wraps the button in an `<li>` for use inside a `<ul>`. */
export function Capped<T>({ items, limit = 100, noun, inList = false, children }: { items: readonly T[]; limit?: number; noun: string; inList?: boolean; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all || items.length <= limit ? items : items.slice(0, limit);
  const n = items.length.toLocaleString("en-US");
  const more = (
    <Button size="sm" variant="ghost" onClick={() => setAll(true)} data-tip={`List all ${n} ${noun}`}>
      Show all {n} {noun}
    </Button>
  );
  return (
    <>
      {shown.map(children)}
      {shown.length < items.length && (inList ? <li>{more}</li> : more)}
    </>
  );
}
