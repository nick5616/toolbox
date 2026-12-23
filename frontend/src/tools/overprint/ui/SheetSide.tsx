/** Beside the sheet: play, what you are hearing, the big changes and the controls. */
import type { RefObject } from "react";
import { useJobs } from "@/state/jobs";
import { clock, type Print } from "../model";
import { useOverprint, type Session } from "../session";
import { MessWith } from "./MessWith";
import { PressControls } from "./PressControls";
import { Twists } from "./Twists";
import { useEars } from "./useEars";
import s from "./Overprint.module.css";
import k from "./Sheet.module.css";

export function SheetSide({ print, session, from, time }: { print: Print; session: Session; from: number; time: RefObject<HTMLSpanElement | null> }) {
  const press = useOverprint((x) => x.press);
  const playing = useOverprint((x) => x.playing);
  const cueing = useOverprint((x) => x.cueing);
  const played = useOverprint((x) => x.played);
  const busy = useOverprint((x) => x.wallBusy);
  const warping = useOverprint((x) => x.warping);
  useJobs((j) => (warping.length ? j.byId : null));
  const heard = useEars(session);
  const barSec = 240 / (print.bpm || 120);
  const bar = (sec: number) => Math.floor(sec / barSec + 1e-6);

  const stopped = !playing && !cueing;
  const label =
    cueing && !playing
      ? "Loading…"
      : playing
        ? "Stop"
        : heard.state === "making"
          ? "Play (old take)"
          : heard.state === "replay"
            ? played
              ? "Play again to hear it"
              : "Play to hear it"
            : "Play";
  const start = () => {
    // a change she hasn't heard is played from just before it
    if (heard.state === "replay") void session.hearFrom(Math.max(0, bar(heard.sec) - 1));
    else void session.play(from);
  };

  return (
    <>
      <div className={s.transport}>
        <button type="button" className={`${s.key} ${s.primary} ${k.play}`} data-news={stopped && heard.state === "replay"} data-tip="Play or stop (Space)" onClick={() => (stopped ? start() : session.stop())}>
          {label}
        </button>
        <span ref={time} className={s.time}>
          {clock(from)}
        </span>
      </div>
      <div className={k.state} data-state={heard.state} role="status" aria-live="polite">
        {heard.state === "making" && (
          <>
            <span className={k.bar} style={{ ["--p" as string]: `${heard.percent}%` }} />
            Your change is being made{heard.percent > 0 ? ` ${heard.percent}%` : "…"}
            {playing ? " You hear the old one until then." : ""}
          </>
        )}
        {heard.state === "now" && <>You’re hearing your change.</>}
        {(heard.state === "coming" || heard.state === "behind") && (
          <>
            {heard.state === "coming" ? `Your change comes up at bar ${bar(heard.sec) + 1}.` : `Your change is back at bar ${bar(heard.sec) + 1}.`}
            <button type="button" className={k.mini} onClick={() => void session.hearFrom(Math.max(0, bar(heard.sec) - 1))}>
              Jump there
            </button>
          </>
        )}
        {heard.state === "replay" && <>You haven’t heard your change yet.</>}
      </div>
      <MessWith session={session} />
      <Twists print={print} session={session} />
      <PressControls print={print} session={session} />
      <div className={k.again}>
        <button type="button" className={k.mini} disabled={!!busy} data-tip={print.locked.length ? "Makes the rest again. What's locked stays exactly as it is." : "Lock layers or blocks, then make the rest again"} onClick={() => void session.reprint()}>
          {busy === "reprint" ? "Inking…" : print.locked.length ? "Reprint the rest" : "Reprint"}
        </button>
        <button type="button" className={k.mini} data-tip="A different print from the same songs" onClick={() => void session.pull()}>
          Pull another
        </button>
      </div>
      <p className={s.reason}>
        {print.reason}
        {press?.breaks.length ? ` ${press.breaks[0]!.message}${press.breaks.length > 1 ? ` (and ${press.breaks.length - 1} more)` : ""}` : ""}
        {press?.notes.length ? ` ${press.notes[0]}` : ""}
      </p>
    </>
  );
}
