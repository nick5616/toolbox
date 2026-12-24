/** One stretch of a sound on a lane: drag it, trim it, slip it, fade it. */
import type { PressLaneKind } from "@/blocks/looks/press";
import type { Block as Data } from "../model";
import { leadOf } from "../edit";
import { barsText, position, useBed, type Lines } from "./bed";
import type { SungLine } from "../words";
import { FineWave } from "./FineWave";
import s from "./Bed.module.css";

export function Block({ b, f, name, ink, locked, broken, lines, words, kind, gain, home = b.bar }: { b: Data; f: number; name: string; ink: string; locked: boolean; broken: boolean; lines: Lines; words: readonly SungLine[]; kind: PressLaneKind; gain(bar: number): number; home?: number | undefined }) {
  const bed = useBed();
  const width = b.bars * bed.px;
  const speed = b.speed || 1;
  const lead = leadOf(b, lines);
  const selected = bed.selected.has(b.id);
  const barAt = (e: { clientX: number; currentTarget: Element }) => b.bar + (e.clientX - e.currentTarget.getBoundingClientRect().left) / bed.px;
  const flags = b.reverse || b.loop ? [] : lines.map(([a, z]) => [(a - b.offset) / speed, (z - b.offset) / speed] as const).filter(([a, z]) => z > 0 && a < b.bars);
  // a line cut into by the clip's start still says so, if most of it is heard
  const said = words.map((l) => ({ text: l.text, from: (l.from - b.offset) / speed, to: (l.to - b.offset) / speed })).filter((l) => l.from < b.bars && l.to > 0 && l.to > -l.from);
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
      aria-label={`${name}: ${barsText(b.bar, b.bars)}${lead > 0.01 ? `, first word at ${position(b.bar + lead)}` : ""}${b.muted ? ", muted" : ""}${locked ? ", locked" : ""}${broken ? ", breaks a promise" : ""}`}
      aria-pressed={selected}
      onPointerDown={(e) => bed.grab(e, b, e.altKey ? "slip" : "move")}
      onPointerMove={(e) => bed.hover(barAt(e), b.id)}
      onDoubleClick={(e) => bed.playFrom(barAt(e))}
      onContextMenu={(e) => {
        e.preventDefault();
        bed.blockMenu(e, b);
      }}
    >
      <FineWave b={b} f={f} px={bed.px} ink={ink} kind={kind} gain={gain} home={home} />
      {flags.map(([a, z]) => (
        <span key={a} className={s.line} data-open={a >= -1e-6} style={{ left: Math.max(0, a) * bed.px, width: Math.max(2, (Math.min(b.bars, z) - Math.max(0, a)) * bed.px) }} />
      ))}
      {!b.reverse &&
        !b.loop &&
        said.map((l, i) => {
          const a = Math.max(0, l.from) * bed.px;
          const room = Math.min(width, (said[i + 1]?.from ?? Infinity) * bed.px) - a;
          return (
            room > 24 && (
              <span key={l.from} className={s.sung} title={l.text} style={{ left: a, maxWidth: room - 3 }}>
                {l.text}
              </span>
            )
          );
        })}
      {(b.fadeIn > 0 || b.fadeOut > 0) && width > 6 && (
        <svg className={s.fades} viewBox={`0 0 ${b.bars} 1`} preserveAspectRatio="none" aria-hidden>
          {b.fadeIn > 0 && <path d={`M0 0H${b.fadeIn}L0 1Z`} />}
          {b.fadeOut > 0 && <path d={`M${b.bars} 0H${b.bars - b.fadeOut}L${b.bars} 1Z`} />}
        </svg>
      )}
      {b.gainDb !== 0 && width > 34 && <span className={s.db}>{`${b.gainDb > 0 ? "+" : ""}${Math.round(b.gainDb * 10) / 10} dB`}</span>}
      {locked && <span className={s.lockMark} aria-hidden />}
      {width > 26 && (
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
