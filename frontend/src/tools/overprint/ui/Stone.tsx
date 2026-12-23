/** The recording behind the track you're holding: hear it, choose a stretch, lay it down. */
import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { inkHex, roleLabel, trackIndex, type Row, type Study } from "../model";
import { useOverprint, type Session } from "../session";
import { outline } from "./outline";
import s from "./Overprint.module.css";

/** The whole of the separation you're holding: cut a stretch, keep it, set its level. */
export function Stone({ row, session, study, onLay, at }: { row: Row; session: Session; study: Study | undefined; onLay(): void; at: number }) {
  const selection = useOverprint((x) => x.selection);
  const doc = useOverprint((x) => x.history.present);
  const playing = useOverprint((x) => x.playing);
  const total = Math.max(1, Math.ceil(study?.bars ?? 1));
  const from = Math.min(selection?.trackId === row.trackId ? selection.from : 0, total - 1);
  const bars = Math.max(1, Math.min(selection?.trackId === row.trackId ? selection.bars : 8, total - from));
  const track = trackIndex(doc).get(row.trackId)?.track;
  const kept = doc.keepsakes.filter((k) => k.track === row.trackId);
  const isKept = kept.some((k) => Math.abs(k.bar - from) < 0.5);
  const d = useMemo(() => outline((i) => study?.energy[i] ?? 0, total * 4), [study, total]);
  const anchor = useRef<number | null>(null);
  const select = (a: number, n: number) => useOverprint.setState({ selection: { trackId: row.trackId, from: Math.max(0, Math.min(total - 1, a)), bars: Math.max(1, Math.min(total, n)) } });
  const barUnder = (e: ReactPointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(total - 1, Math.floor(((e.clientX - r.left) / r.width) * total)));
  };
  return (
    <div className={`${s.paper} ${s.stone}`} style={{ ["--ink" as string]: inkHex(row.ink) }}>
      <div className={s.stoneHead}>
        <b>
          {row.group} · {roleLabel(row.role)}
        </b>
        <span className={s.dim}>
          bars {from + 1}–{from + bars} of {total}
        </span>
        <span className={s.level}>
          <label htmlFor="op-level" className={s.dim}>
            Level
          </label>
          <input id="op-level" type="range" min={-18} max={6} step={1} value={track?.gainDb ?? 0} onChange={(e) => session.editTrack(row.trackId, { gainDb: Number(e.target.value) }, `gain:${row.trackId}`)} />
          <span className={s.num}>{(track?.gainDb ?? 0) > 0 ? "+" : ""}{track?.gainDb ?? 0} dB</span>
        </span>
        <span style={{ marginLeft: "auto", display: "inline-flex", gap: 8 }}>
          <button
            type="button"
            className={s.key}
            aria-pressed={isKept}
            data-tip={`Keepsakes: fragments a print should hang on to (${doc.keepsakes.length} of 3)`}
            onClick={() => session.keep({ id: `k${Date.now().toString(36)}`, group: row.groupId, track: row.trackId, bar: from, bars, name: `${row.group} ${roleLabel(row.role)} bar ${from + 1}` })}
          >
            {isKept ? "Kept" : "Keep this"}
          </button>
          <button type="button" className={`${s.key} ${s.primary}`} onClick={onLay}>
            Lay down at {playing ? "the playhead" : `bar ${at + 1}`}
          </button>
        </span>
      </div>
      <div
        className={s.whole}
        tabIndex={0}
        role="group"
        aria-label={`The whole part. Chosen bars ${from + 1} to ${from + bars}. Arrows move the choice, shift and arrows change its length, Enter lays it down.`}
        onPointerDown={(e) => {
          anchor.current = barUnder(e);
          e.currentTarget.setPointerCapture(e.pointerId);
          select(anchor.current, anchor.current >= from && anchor.current < from + bars ? bars : 4);
        }}
        onPointerMove={(e) => {
          if (anchor.current === null) return;
          const b = barUnder(e);
          if (b !== anchor.current) select(Math.min(b, anchor.current), Math.abs(b - anchor.current) + 1);
        }}
        onPointerUp={() => (anchor.current = null)}
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (step) {
            if (e.shiftKey) select(from, bars + step);
            else select(from + step * (e.ctrlKey ? 4 : 1), bars);
          } else if (e.key === "Enter") onLay();
          else return;
          e.preventDefault();
        }}
      >
        <svg viewBox={`0 0 ${total * 4} 1`} preserveAspectRatio="none" aria-hidden>
          <path d={d} />
        </svg>
        {study?.sung.map(([a, b], i) => <span key={i} className={s.sung} style={{ left: `${(100 * a!) / total}%`, width: `${(100 * (b! - a!)) / total}%` }} />)}
        {kept.map((k) => (
          <span key={k.id} className={s.kept} style={{ left: `${(100 * k.bar) / total}%`, width: `${(100 * k.bars) / total}%` }} />
        ))}
        <div className={s.chosen} style={{ left: `${(100 * from) / total}%`, width: `${(100 * bars) / total}%` }} />
      </div>
    </div>
  );
}
