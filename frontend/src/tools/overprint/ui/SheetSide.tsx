/** Beside the sheet: play, what you are hearing, the big changes and the controls. */
import type { RefObject } from "react";
import { useJobs } from "@/state/jobs";
import { clockOf } from "../time";
import { clock, type Print } from "../model";
import { useOverprint, type Session } from "../session";
import { Brilliance } from "./Brilliance";
import { HowFull } from "./HowFull";
import { Keys } from "./Keys";
import { MessWith } from "./MessWith";
import { Sauce } from "./Sauce";
import { PressControls } from "./PressControls";
import { RecipeDials } from "./RecipeDials";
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
  // copies being made that no change of hers is waiting on
  const warming = useOverprint((x) => !x.making && !!x.press?.waiting && x.warping.length > 0);
  const jobs = useJobs.getState().byId;
  const percent = warping.length ? Math.round((100 * warping.reduce((a, id) => a + (jobs[id]?.progress ?? 0), 0)) / warping.length) : 0;
  const unheard = useOverprint((x) => x.change.spans.length > 0 && !x.change.heard);
  const first = useOverprint((x) => x.change.spans[0]?.[0] ?? 0);
  // the last step (writing and reading the copies) has no progress of its own
  const made = (n: number) => (n >= 99 ? "Almost there…" : `${n}%`);
  const bar = (sec: number) => Math.floor(clockOf(print).bar(sec) + 1e-6);

  const previewing = useOverprint((x) => !!x.previewing);
  const stopped = !playing && !cueing;
  const label = previewing
    ? "Stop preview"
    : cueing && !playing
      ? "Loading…"
      : playing
        ? "Stop"
          : heard.state === "replay" || (heard.state === "rough" && unheard)
            ? played
              ? "Play again to hear it"
              : "Play to hear it"
            : "Play";
  const start = () => {
    // a change she hasn't heard is played from just before it
    if (heard.state === "replay" || (heard.state === "rough" && unheard)) void session.hearFrom(Math.max(0, bar(first) - 1));
    else void session.play(from);
  };

  return (
    <>
      <div className={s.transport}>
        <button type="button" className={`${s.key} ${s.primary} ${k.play}`} data-news={stopped && heard.state === "replay"} data-tip="Play or stop (Space)" onClick={() => (previewing ? session.endPreview() : stopped ? start() : session.stop())}>
          {label}
        </button>
        <span ref={time} className={s.time}>
          {clock(from)}
        </span>
      </div>
      <div className={k.state} data-state={previewing ? "coming" : heard.state === "quiet" && warming ? "rough" : heard.state} role="status" aria-live="polite">
        {previewing && <>A preview. It isn’t on your print yet.</>}
        {!previewing && heard.state === "making" && (
          <>
            <span className={k.bar} style={{ ["--p" as string]: `${heard.percent}%` }} />
            Your change is being made{heard.percent > 0 ? ` ${made(heard.percent)}` : "…"}
            {playing ? " You hear the old one until then." : ""}
          </>
        )}
        {!previewing && heard.state === "rough" && (
          <>
            <span className={k.bar} style={{ ["--p" as string]: `${heard.percent}%` }} />
            {playing ? "You hear it roughly." : "Plays roughly for now."} The clean version is being made: {made(heard.percent)}
          </>
        )}
        {!previewing && heard.state === "quiet" && warming && (
          <>
            <span className={k.bar} style={{ ["--p" as string]: `${percent}%` }} />
            Getting the songs ready: {made(percent)}
          </>
        )}
        {!previewing && heard.state === "now" && <>You’re hearing your change.</>}
        {!previewing && (heard.state === "coming" || heard.state === "behind") && (
          <>
            {heard.state === "coming" ? `Your change comes up at bar ${bar(heard.sec) + 1}.` : `Your change is back at bar ${bar(heard.sec) + 1}.`}
            <button type="button" className={k.mini} onClick={() => void session.hearFrom(Math.max(0, bar(heard.sec) - 1))}>
              Jump there
            </button>
          </>
        )}
        {!previewing && heard.state === "replay" && <>You haven’t heard your change yet.</>}
      </div>
      <MessWith session={session} />
      <Sauce print={print} session={session} />
      <Brilliance print={print} session={session} />
      <HowFull print={print} session={session} />
      <Twists print={print} session={session} />
      <Keys print={print} session={session} />
      <PressControls print={print} session={session} />
      <div className={k.fresh}>
        <RecipeDials session={session} stacked />
      <div className={k.again}>
        <button type="button" className={k.mini} disabled={!!busy} data-tip={print.locked.length ? "Makes the rest again. What's locked stays exactly as it is." : "Lock layers or blocks, then make the rest again"} onClick={() => void session.reprint()}>
          {busy === "reprint" ? "Inking…" : print.locked.length ? "Make the rest again" : "Make it again"}
        </button>
        <button type="button" className={k.mini} data-tip="A different print from the same songs" onClick={() => void session.pull()}>
          Pull another
        </button>
      </div>
      </div>
      <details className={s.pattern}>
        <summary>
          About this print
          {press?.breaks.length ? ` · ${press.breaks.length} to check` : ""}
        </summary>
        <p className={s.reason}>
          {print.reason}
          {press?.breaks.length ? ` ${press.breaks[0]!.message}${press.breaks.length > 1 ? ` (and ${press.breaks.length - 1} more)` : ""}` : ""}
          {press?.notes.length ? ` ${press.notes[0]}` : ""}
        </p>
      </details>
    </>
  );
}
