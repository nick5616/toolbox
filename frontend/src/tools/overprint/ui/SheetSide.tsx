/** Under the sheet: play, reprint, the press's controls and why the print is the way it is. */
import type { RefObject } from "react";
import type { Print } from "../model";
import { useOverprint, type Session } from "../session";
import { PressControls } from "./PressControls";
import s from "./Overprint.module.css";

export function SheetSide({ print, session, at, time }: { print: Print; session: Session; at: number; time: RefObject<HTMLSpanElement | null> }) {
  const press = useOverprint((x) => x.press);
  const playing = useOverprint((x) => x.playing);
  const cueing = useOverprint((x) => x.cueing);
  const busy = useOverprint((x) => x.wallBusy);
  const barSec = 240 / (print.bpm || 120);

  return (
    <>
    <div className={s.transport}>
      <button
        type="button"
        className={`${s.key} ${s.primary}`}
        data-tip="Play or stop (Space)"
        onClick={() => (playing || cueing ? session.stop() : void session.play(at * barSec))}
      >
        {cueing && !playing ? "Loading…" : playing ? "Stop" : "Play"}
      </button>
      <span ref={time} className={s.time} />
      <button type="button" className={s.key} style={{ marginLeft: "auto" }} disabled={!!busy} data-tip={print.locked.length ? "Makes the rest again. What's locked stays exactly as it is." : "Lock layers or blocks, then make the rest again"} onClick={() => void session.reprint()}>
        {busy === "reprint" ? "Inking…" : print.locked.length ? "Reprint the rest" : "Reprint"}
      </button>
      <button type="button" className={s.key} data-tip="Another version from the same songs" onClick={() => void session.pull()}>
        Pull another
      </button>
    </div>
    <PressControls print={print} session={session} />
    <p className={s.reason}>
      {print.reason}
      {press?.breaks.length ? ` ${press.breaks[0]!.message}${press.breaks.length > 1 ? ` (and ${press.breaks.length - 1} more)` : ""}` : ""}
      {press?.notes.length ? ` ${press.notes[0]}` : ""}
    </p>
    </>
  );
}
