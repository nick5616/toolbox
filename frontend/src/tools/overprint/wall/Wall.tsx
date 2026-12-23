/**
 * The wall: up to nine prints on a drying line. This is the simple wall; the
 * breeding wall (keep, tear, breed) replaces this file.
 */
import { useEffect, useMemo, useRef } from "react";
import { pressPrintOf, type Print } from "../model";
import { useOverprint, type Session } from "../session";
import { printOn } from "../ui/press";
import s from "../ui/Overprint.module.css";

export const WALL_PLACES = 9;

export function Wall({ session }: { session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const shown = doc.prints.slice(-WALL_PLACES);
  const empty = Math.max(0, WALL_PLACES - shown.length);
  return (
    <div className={s.wall} role="list" aria-label="Prints on the wall">
      {shown.map((p) => (
        <Hung key={p.id} print={p} session={session} />
      ))}
      {Array.from({ length: empty }, (_, i) =>
        i === 0 ? (
          <div key="pull" className={s.hung} role="listitem">
            <button type="button" className={s.empty} disabled={!doc.groups.length} onClick={() => void session.pull()}>
              <b className={s.wood}>Pull a print</b>
              <span>{doc.groups.length ? "from these songs" : "add songs first"}</span>
            </button>
          </div>
        ) : (
          <div key={i} className={s.hung} aria-hidden>
            <div className={s.empty} />
          </div>
        ),
      )}
    </div>
  );
}

function Hung({ print, session }: { print: Print; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pp = useMemo(() => pressPrintOf(doc, print, studies), [doc, print, studies]);
  useEffect(() => {
    if (canvas.current && pp.groups.length) printOn(canvas.current, pp, 360);
  }, [pp]);
  return (
    <div className={s.hung} role="listitem">
      <span className={s.peg} aria-hidden />
      <button type="button" className={s.thumb} aria-label={`Put ${print.name} on the bed`} onClick={() => session.hang(print.id)}>
        <canvas ref={canvas} />
      </button>
      <div className={s.caption}>
        <div>
          <b>{print.name}</b>
          <small className={s.dim}>
            {Math.round(print.bpm)} BPM{print.id === doc.openId ? " · on the bed" : ""}
          </small>
        </div>
        <button type="button" className={`${s.key} ${s.small}`} aria-label={`Tear off ${print.name}`} onClick={() => session.tear(print.id)}>
          Tear
        </button>
      </div>
    </div>
  );
}
