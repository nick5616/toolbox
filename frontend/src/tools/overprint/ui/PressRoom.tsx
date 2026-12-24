/**
 * The press room. Left, the sheet itself. Right, the bed (every stem a lane
 * across the print's time) and under it the whole of the one you're holding,
 * to cut a stretch from and lay down.
 */
import { frames, useSeen } from "@/desktop/window/frames";
import { useEffect, useMemo, useRef, useState } from "react";
import { useJobs } from "@/state/jobs";
import { NextSong } from "./NextSong";
import { useNextSong } from "../nextSong";
import { clockOf } from "../time";
import { usePressPrint } from "./usePressPrint";
import { clock, factor, rowsOf, type Print } from "../model";
import { openPrint, useOverprint, type Session } from "../session";
import { Bed } from "./Bed";
import { Blueprint } from "./Blueprint";
import { SheetSide } from "./SheetSide";
import { Stone } from "./Stone";
import { useNext } from "../next";
import { WhatsNext } from "./WhatsNext";
import { printOn } from "./press";
import s from "./Overprint.module.css";

export function PressRoom({ session }: { session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const print = openPrint(doc);
  const listening = useOverprint((x) => x.listening.length > 0);

  if (!print) {
    return (
      <div className={`${s.paper} ${s.blank}`}>
        <h2 className={s.wood}>{listening ? "Inking up" : "Nothing on the bed"}</h2>
        <p>{listening ? "The first print is pulled as soon as the songs have been heard." : "Pull a print from the songs on the sheet, or take one down from the wall."}</p>
        <button type="button" className={`${s.key} ${s.primary}`} disabled={listening || !doc.groups.length} onClick={() => void session.pull()}>
          Pull a print
        </button>
      </div>
    );
  }
  return <Press key={print.id} print={print} session={session} />;
}

function Press({ print, session }: { print: Print; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const selection = useOverprint((x) => x.selection);
  const blueprint = useOverprint((x) => x.blueprint);
  const warping = useOverprint((x) => x.warping);
  const jobs = useJobs((j) => j.byId);
  const next = useNext((x) => !!x.ask);
  const song = useNextSong((x) => x.after !== null);
  const [at, setAt] = useState(0); // where the next stretch goes, in print bars

  const rows = useMemo(() => rowsOf(doc, print), [doc, print]);
  const pp = usePressPrint(doc, print, studies);
  const when = clockOf(print);
  const seconds = when.seconds;
  const inking = warping.length ? Math.max(0.04, warping.reduce((a, id) => a + (jobs[id]?.progress ?? 0), 0) / warping.length) : undefined;

  const held = rows.find((r) => r.trackId === selection?.trackId) ?? rows.find((r) => r.blocks.length) ?? rows[0];
  useEffect(() => {
    if (!held || selection?.trackId === held.trackId) return;
    const first = held.blocks[0];
    const group = doc.groups.find((g) => g.id === held.groupId);
    const f = factor(group?.grid.bpm ?? 0, print.bpm);
    useOverprint.setState({ selection: { trackId: held.trackId, from: first ? Math.max(0, Math.round(first.offset / f)) : 0, bars: 8 } });
  }, [held, selection, doc, print.bpm]);

  // the sheet follows the sound, without re-rendering the room
  const sheet = useRef<HTMLCanvasElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const seen = useSeen();
  useEffect(() => {
    let drawn = "";
    // asked once a change of size, not every frame: reading it lays the whole room out
    let wide = sheet.current?.clientWidth || 360;
    const watch = new ResizeObserver(() => (wide = sheet.current?.clientWidth || 360));
    if (sheet.current) watch.observe(sheet.current);
    const tick = () => {
      const c = sheet.current;
      // a preview isn't this print: the sheet doesn't follow it
      const on = useOverprint.getState().playing && !useOverprint.getState().previewing;
      const sec = on ? session.now() : when.at(at);
      if (c && pp.groups.length) {
        const width = Math.max(240, Math.min(960, Math.round(wide * (window.devicePixelRatio || 1))));
        const playhead = on ? Math.round((when.bar(sec) / Math.max(1, print.bars)) * 720) / 720 : undefined;
        const key = `${width}/${playhead}/${inking?.toFixed(2)}`;
        if (key !== drawn) {
          drawn = key;
          printOn(c, pp, width, { playhead, progress: inking });
        }
      }
      const said = `${clock(sec)} / ${clock(seconds)}`;
      if (time.current && time.current.textContent !== said) time.current.textContent = said;
    };
    tick();
    const stop = frames(tick, seen);
    return () => {
      stop();
      watch.disconnect();
    };
  }, [session, pp, at, when, seconds, inking]);

  const goTo = (bar: number) => {
    const b = Math.max(0, Math.min(print.bars - 1, bar));
    setAt(b);
    session.seek(when.at(b));
  };
  const playheadBar = () => (useOverprint.getState().playing ? Math.round(when.bar(session.now())) : at);

  return (
    <div className={s.press} data-next={next || song}>
      <div className={s.sheetSide}>
        <input className={s.printName} aria-label="Print name" title={print.name} value={print.name} onChange={(e) => session.replacePrint({ ...print, name: e.target.value })} />
        <div className={s.sheetBox}>
          <canvas ref={sheet} role="img" aria-label={`The print: ${print.reason}`} />
        </div>
        <SheetSide print={print} session={session} from={when.at(at)} time={time} />
      </div>

      <div className={s.bedSide}>
        {blueprint ? (
          <>
            <div className={s.row} style={{ justifyContent: "flex-start" }}>
              <button type="button" className={`${s.key} ${s.small}`} data-tip="Back to the press bed (B)" onClick={() => useOverprint.setState({ blueprint: false })}>
                The bed
              </button>
            </div>
            <Blueprint doc={doc} print={print} session={session} />
          </>
        ) : (
          <Bed print={print} session={session} at={at} goTo={goTo} />
        )}
        {!blueprint && held && <Stone row={held} session={session} study={studies.get(held.trackId)} onLay={() => session.layStretch(playheadBar())} at={at} />}
      </div>
      {song ? <NextSong print={print} session={session} /> : <WhatsNext print={print} session={session} />}
    </div>
  );
}
