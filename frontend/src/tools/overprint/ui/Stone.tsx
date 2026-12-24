/** The original recording behind the track you're holding: hear it, choose a stretch, put it on the track. */
import { frames, useSeen } from "@/desktop/window/frames";
import { useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@/components";
import { clockOf } from "../time";
import { hear, heardAt, hush, useHearing } from "../hear";
import { firstPhrase, phrases, readingAt, silences, snapStretch, usedSpans } from "../known";
import { barAt, barMs, factor, inkHex, roleLabel, trackIndex, type Row, type Study } from "../model";
import { openPrint, useOverprint, type Session } from "../session";
import { outline } from "./outline";
import { TrackName } from "@/blocks/track-name";
import { useLabel } from "@/lib/trackLabels";
import s from "./Stone.module.css";

interface Drag {
  kind: "draw" | "move" | "from" | "to";
  /** Where the pointer went down, in own bars. */
  at: number;
  from: number;
  bars: number;
  moved: boolean;
}

export function Stone({ row, session, study, onLay, at }: { row: Row; session: Session; study: Study | undefined; onLay(): void; at: number }) {
  const selection = useOverprint((x) => x.selection);
  const doc = useOverprint((x) => x.history.present);
  const playing = useOverprint((x) => x.playing && !x.previewing);
  const print = openPrint(doc);
  const placed = trackIndex(doc).get(row.trackId);
  const track = placed?.track;
  const grid = placed?.group.grid;
  const total = Math.max(1, Math.ceil(study?.bars ?? 1));
  const f = factor(grid?.bpm ?? 0, print?.bpm ?? 0);
  const chosen = selection?.trackId === row.trackId ? selection : null;
  const first = useMemo(() => (study ? firstPhrase(study) : { bar: 0, bars: 8 }), [study]);
  const wantFrom = Math.min(chosen ? chosen.from : first.bar, total - 1);
  const wantBars = Math.max(1, Math.min(chosen ? chosen.bars : first.bars, total - wantFrom));
  const sel = study ? snapStretch(study, wantFrom, wantBars) : { bar: wantFrom, bars: wantBars, silent: false };
  const quiet = useMemo(() => (study ? silences(study) : []), [study]);
  const used = useMemo(() => usedSpans(row.blocks, f, total), [row.blocks, f, total]);
  const d = useMemo(() => outline((i) => study?.energy[i] ?? 0, total * 4), [study, total]);
  const kept = doc.keepsakes.filter((k) => k.track === row.trackId);
  const isKept = kept.some((k) => Math.abs(k.bar - sel.bar) < 0.5);
  const part = useLabel(track?.path ?? "", roleLabel(row.role));
  const said = `${part}, ${row.group}`;

  /** Seconds into the file of one of the song's own bars. */
  const secOf = (bar: number) => (grid ? (barMs(grid, bar) + (track?.offsetMs ?? 0)) / 1000 : 0);
  const stretchKey = `stone:${row.trackId}:stretch`;
  const fromKey = `stone:${row.trackId}:from`;
  const hearing = useHearing((x) => (x.key === stretchKey || x.key === fromKey ? x.key : ""));
  const hearStretch = () => track && void hear(stretchKey, track.path, secOf(sel.bar), secOf(sel.bar + sel.bars) - secOf(sel.bar));

  // the two moving lines follow the sound without re-rendering
  const reading = useRef<HTMLDivElement>(null);
  const audition = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const seen = useSeen();
  useEffect(() => {
    const place = (el: HTMLElement | null, bar: number | null) => {
      if (!el) return;
      if (el.hidden !== (bar === null)) el.hidden = bar === null;
      // a tenth of a percent is under a pixel: written any finer, every frame lays the strip out again
      const left = bar === null ? "" : `${Math.max(0, Math.min(100, (100 * bar) / total)).toFixed(1)}%`;
      if (left && el.style.left !== left) el.style.left = left;
    };
    const tick = () => {
      const on = useOverprint.getState().playing && !useOverprint.getState().previewing;
      const t = on && print ? clockOf(print).bar(session.now()) : -1;
      const bar = t >= 0 ? readingAt(row.blocks, t, f, total) : null;
      place(reading.current, bar);
      const says = !on ? "" : bar === null ? "Not in the print right now" : `The print is reading bar ${Math.floor(bar) + 1}`;
      if (words.current && words.current.textContent !== says) words.current.textContent = says;
      const key = useHearing.getState().key;
      const sec = key === stretchKey || key === fromKey ? heardAt() : null;
      place(audition.current, sec === null || !grid ? null : barAt(grid, sec * 1000 - (track?.offsetMs ?? 0)));
    };
    tick();
    return frames(tick, seen);
  }, [session, print, row.blocks, f, total, grid, track, stretchKey, fromKey]);

  const select = (from: number, bars: number) => {
    const a = Math.max(0, Math.min(total - 1, Math.round(from)));
    useOverprint.setState({ selection: { trackId: row.trackId, from: a, bars: Math.max(1, Math.min(total - a, Math.round(bars))) } });
  };
  const drag = useRef<Drag | null>(null);
  const barUnder = (e: ReactPointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(total - 0.01, ((e.clientX - r.left) / r.width) * total));
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const b = barUnder(e);
    const edge = (e.target as HTMLElement).dataset.edge as "from" | "to" | undefined;
    const kind = edge ?? (b >= sel.bar && b < sel.bar + sel.bars ? "move" : "draw");
    drag.current = { kind, at: b, from: sel.bar, bars: sel.bars, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const b = barUnder(e);
    const r = e.currentTarget.getBoundingClientRect();
    if (!g.moved && Math.abs((b - g.at) / total) * r.width < 4) return;
    g.moved = true;
    const end = g.from + g.bars;
    if (g.kind === "move") select(Math.min(total - g.bars, g.from + Math.round(b - g.at)), g.bars);
    else if (g.kind === "from") select(Math.min(end - 1, Math.round(b)), end - Math.min(end - 1, Math.round(b)));
    else if (g.kind === "to") select(g.from, Math.round(b) - g.from);
    else select(Math.floor(Math.min(b, g.at)), Math.ceil(Math.max(b, g.at)) - Math.floor(Math.min(b, g.at)));
  };
  const up = () => {
    const g = drag.current;
    drag.current = null;
    // a click hears from there, to the end of its line
    if (!g || g.moved || g.kind === "from" || g.kind === "to" || !track) return;
    hush();
    void hear(fromKey, track.path, secOf(g.at), 0);
  };
  const keys = (e: ReactKeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      if (e.shiftKey) select(sel.bar, sel.bars + step);
      else {
        const lines = study ? phrases(study) : [];
        const next = e.ctrlKey ? (step > 0 ? lines.find((p) => p.bar > sel.bar) : [...lines].reverse().find((p) => p.bar < sel.bar)) : undefined;
        if (next) select(next.bar, next.bars);
        else select(sel.bar + step, sel.bars);
      }
    } else if (e.key === " ") hearStretch();
    else if (e.key === "Enter") lay();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const lay = () => {
    if (sel.silent) return;
    useOverprint.setState({ selection: { trackId: row.trackId, from: sel.bar, bars: sel.bars } });
    // laying reads the store, so it is set first
    onLay();
  };
  const pct = (bar: number) => `${(100 * bar) / total}%`;

  return (
    <div className={s.stone} style={{ ["--ink" as string]: inkHex(row.ink) }}>
      <div className={s.head}>
        <span className={s.swatch} aria-hidden />
        <span className={s.what} title={track?.path}>
          <small>The original recording</small>
          <b>
            {track ? <TrackName path={track.path} own={roleLabel(row.role)} /> : part}, {row.group}
          </b>
        </span>
        <span className={s.range}>{sel.silent ? "Nothing plays here" : `Chosen: bars ${sel.bar + 1}–${sel.bar + sel.bars} (${sel.bars} ${sel.bars === 1 ? "bar" : "bars"})`}</span>
        <button type="button" className={s.hear} disabled={sel.silent || !track} aria-pressed={hearing === stretchKey} onClick={hearStretch}>
          <Icon name={hearing ? "square" : "play"} size={11} />
          {hearing ? "Stop" : "Hear it"}
        </button>
        <button type="button" className={s.lay} disabled={sel.silent} onClick={lay}>
          Put it on the track at {playing ? "the playhead" : `bar ${at + 1}`}
        </button>
        <button
          type="button"
          className={s.save}
          aria-pressed={isKept}
          disabled={sel.silent}
          aria-label={isKept ? "Forget this moment" : "Save this moment"}
          data-tip={isKept ? "A favourite moment: new prints are built around it" : "Save this moment. New prints are built around it."}
          onClick={() => session.keep({ id: `k${Date.now().toString(36)}`, group: row.groupId, track: row.trackId, bar: sel.bar, bars: sel.bars, name: `${part}, bar ${sel.bar + 1}` })}
        >
          <Icon name="star" size={13} />
        </button>
      </div>
      <div
        className={s.tape}
        tabIndex={0}
        role="group"
        aria-label={`${said}. Chosen bars ${sel.bar + 1} to ${sel.bar + sel.bars}. Arrows move, Ctrl and arrows by line, shift and arrows resize, space hears it, Enter puts it on the track. Click to hear from a place.`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={keys}
      >
        {used.map(([a, b]) => (
          <span key={a} className={s.used} style={{ left: pct(a), width: pct(Math.min(total, b) - a) }} />
        ))}
        <svg viewBox={`0 0 ${total * 4} 1`} preserveAspectRatio="none" aria-hidden>
          <path d={d} />
        </svg>
        {quiet.map(([a, b]) => (
          <span key={a} className={s.quiet} style={{ left: pct(a), width: pct(Math.min(total, b) - a) }} />
        ))}
        {study?.sung.map(([a, b], i) => <span key={i} className={s.sung} style={{ left: pct(a!), width: pct(b! - a!) }} />)}
        {kept.map((k) => (
          <span key={k.id} className={s.kept} style={{ left: pct(k.bar), width: pct(k.bars) }} />
        ))}
        <div className={s.chosen} data-silent={sel.silent} style={{ left: pct(sel.bar), width: pct(sel.bars) }}>
          <span className={s.edge} data-edge="from" />
          <span className={s.edge} data-edge="to" />
        </div>
        <div ref={reading} className={s.now} hidden />
        <div ref={audition} className={s.aud} hidden />
      </div>
      <div className={s.legend}>
        <span>
          <i className={s.kUsed} /> in the print
        </span>
        <span>
          <i className={s.kQuiet} /> silence
        </span>
        <span>Click to hear from there · drag to choose</span>
        <span ref={words} className={s.reading} />
        <span className={s.end}>{total} bars</span>
      </div>
    </div>
  );
}
