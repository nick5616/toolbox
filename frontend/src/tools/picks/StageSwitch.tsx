import { Elimination } from "./Elimination";
import { Compare, Grid, Loupe, Narrow } from "./Stage";
import { ThisOrThis } from "./ThisOrThis";
import { usePicks } from "./store";

/** The stage for the current mode (also the pop-out preview). */
export function StageSwitch() {
  const mode = usePicks((s) => s.mode);
  if (mode === "compare") return <Compare />;
  if (mode === "narrow") return <Narrow />;
  if (mode === "rank") return <ThisOrThis />;
  if (mode === "elim") return <Elimination />;
  if (mode === "grid") return <Grid />;
  return <Loupe />;
}
