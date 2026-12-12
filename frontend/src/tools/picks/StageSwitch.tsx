import { useEffect, useState } from "react";
import { LabelMenu } from "./CardTools";
import { Elimination } from "./Elimination";
import { Inspector } from "./Inspector";
import { Lineup } from "./Lineup";
import { Compare, Grid, Loupe, Narrow, NoteField } from "./Stage";
import { RoundsScreen } from "./rounds/RoundsScreen";
import { ThisOrThis } from "./ThisOrThis";
import { usePicks } from "./store";
import styles from "./Picks.module.css";

function Mode() {
  const mode = usePicks((s) => s.mode);
  if (mode === "compare") return <Compare />;
  if (mode === "narrow") return <Narrow />;
  if (mode === "rank") return <ThisOrThis />;
  if (mode === "elim") return <Elimination />;
  if (mode === "grid") return <Grid />;
  if (mode === "lineup") return <Lineup />;
  if (mode === "rounds") return <RoundsScreen />;
  return <Loupe />;
}

/** The note field for the screens that don't draw their own (Lineup, elimination, ranking). It keeps the picture it opened on. */
function ScreenNote() {
  const noting = usePicks((s) => s.noting);
  const mode = usePicks((s) => s.mode);
  const [at, setAt] = useState(-1);
  useEffect(() => {
    setAt(noting ? usePicks.getState().actTarget() : -1);
  }, [noting]);
  if (!noting || at < 0 || (mode !== "lineup" && mode !== "elim" && mode !== "rank")) return null;
  return <NoteField index={at} />;
}

/**
 * The stage for the current mode (also the pop-out preview). The box is
 * positioned so the inspector and the label menu can overlay it.
 */
export function StageSwitch() {
  return (
    <div className={styles.stageBox} data-testid="stage-box">
      <Mode />
      <ScreenNote />
      <Inspector />
      <LabelMenu />
    </div>
  );
}
