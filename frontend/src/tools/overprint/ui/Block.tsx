/** One stretch of a sound on a lane: drag it, trim it, slip it, fade it. */
import { memo, useMemo } from "react";
import { energyAt, ownBarAt, type Block as Data, type Study } from "../model";
import { leadOf } from "../edit";
import { barsText, position, useBed, type Lines } from "./bed";
import { outline } from "./outline";
import s from "./Bed.module.css";

const Wave = memo(function Wave({ b, study, f }: { b: Data; study: Study | undefined; f: number }) {
  const n = Math.max(1, Math.round(b.bars * 4));
  const d = useMemo(() => outline((i) => 0.92 * energyAt(study, ownBarAt(b, b.bar + (i * b.bars) / n, f, study?.bars ?? 0)) ** 2, n), [study, b, f, n]);
  return (
    <svg className={s.wave} viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" aria-hidden>
      <path d={d} />
    </svg>
  );
});

export function Block({ b, f, name, locked, broken, lines }: { b: Data; f: number; name: string; locked: boolean; broken: boolean; lines: Lines }) {
  const bed = useBed();
  const width = b.bars * bed.px;
  const speed = b.speed || 1;
  const lead = leadOf(b, lines);
  const selected = bed.selected.has(b.id);
  const barAt = (e: { clientX: number; currentTarget: Element }) => b.bar + (e.clientX - e.currentTarget.getBoundingClientRect().left) / bed.px;
  const flags = b.reverse || b.loop ? [] : lines.map(([a, z]) => [(a - b.offset) / speed, (z - b.offset) / speed] as const).filter(([a, z]) => z > 0 && a < b.bars);
  return (
    <div
      role="button"
      tabIndex={0}
      className={s.block}
      data-block={b.id}
      data-selected={selected}
      data-muted={b.muted}
      data-broken={broken}
      data-locked={locked}
      data-blade={bed.blade}
      style={{ left: b.bar * bed.px, width: Math.max(3, width - 1) }}
      aria-label={`${name}: ${barsText(b.bar, b.bars)}${b.muted ? ", muted" : ""}${locked ? ", locked" : ""}${broken ? ", breaks a promise" : ""}`}
      aria-pressed={selected}
      title={`${name}\nStarts at ${position(b.bar)}${lead > 0.01 ? `, first word at ${position(b.bar + lead)}` : ""}, ${Math.round(b.bars * 100) / 100} bars${b.gainDb ? `, ${b.gainDb > 0 ? "+" : ""}${Math.round(b.gainDb * 10) / 10} dB` : ""}`}
      onPointerDown={(e) => bed.grab(e, b, e.altKey ? "slip" : "move")}
      onPointerMove={(e) => bed.hover(barAt(e), b.id)}
      onDoubleClick={(e) => bed.playFrom(barAt(e))}
      onContextMenu={(e) => {
        e.preventDefault();
        bed.blockMenu(e, b);
      }}
    >
      <Wave b={b} study={bed.studies.get(b.source)} f={f} />
      {flags.map(([a, z]) => (
        <span key={a} className={s.line} data-open={a >= -1e-6} style={{ left: Math.max(0, a) * bed.px, width: Math.max(2, (Math.min(b.bars, z) - Math.max(0, a)) * bed.px) }} />
      ))}
      {(b.fadeIn > 0 || b.fadeOut > 0) && (
        <svg className={s.fades} viewBox={`0 0 ${b.bars} 1`} preserveAspectRatio="none" aria-hidden>
          {b.fadeIn > 0 && <path d={`M0 0H${b.fadeIn}L0 1Z`} />}
          {b.fadeOut > 0 && <path d={`M${b.bars} 0H${b.bars - b.fadeOut}L${b.bars} 1Z`} />}
        </svg>
      )}
      {b.gainDb !== 0 && width > 34 && <span className={s.db}>{`${b.gainDb > 0 ? "+" : ""}${Math.round(b.gainDb * 10) / 10} dB`}</span>}
      {locked && <span className={s.lockMark} aria-hidden />}
      {width > 18 && (
        <>
          <span className={s.trimL} aria-hidden onPointerDown={(e) => bed.grab(e, b, "trimL")} />
          <span className={s.trimR} aria-hidden onPointerDown={(e) => bed.grab(e, b, "trimR")} />
          <span className={s.fadeIn} aria-hidden title="Drag to fade in" style={{ left: b.fadeIn * bed.px }} onPointerDown={(e) => bed.grab(e, b, "fadeIn")} />
          <span className={s.fadeOut} aria-hidden title="Drag to fade out" style={{ right: b.fadeOut * bed.px }} onPointerDown={(e) => bed.grab(e, b, "fadeOut")} />
        </>
      )}
    </div>
  );
}
