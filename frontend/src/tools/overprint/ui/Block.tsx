/** One stretch of a sound on a lane: drag it, trim it, slip it, fade it. */
import type { PressLaneKind } from "@/blocks/looks/press";
import type { Block as Data } from "../model";
import { leadOf } from "../edit";
import { barsText, position, useBed, type Lines } from "./bedState";
import type { SungLine } from "../words";
import { FineWave, LANE, PICTURE } from "./FineWave";
import s from "./Bed.module.css";


/** Lines need this much room each; closer in, the clip carries them as one label. */
const ROOM = 64;

/** What a clip sings: each line where it starts, or all of it as one label while the clip is small. */
export function labels(b: Data, words: readonly SungLine[], px: number): { text: string; from: number; left: number; room: number }[] {
  const speed = b.speed || 1;
  // a line the clip's start cuts into still counts while most of it is heard
  const all = words.map((l) => ({ text: l.text, from: (l.from - b.offset) / speed, to: (l.to - b.offset) / speed })).filter((l) => l.from < b.bars - 0.05 && l.to > 0 && l.to > -l.from);
  if (!all.length) return [];
  const width = b.bars * px;
  const placed = all.map((l, i) => {
    const left = Math.max(0, l.from) * px;
    return { text: l.text, from: l.from, left, room: Math.min(width, (all[i + 1]?.from ?? Infinity) * px) - left - 3 };
  });
  const roomy = placed.filter((l) => l.room >= ROOM).length;
  if (roomy * 2 >= placed.length) return placed.filter((l) => l.room > 24);
  return width < 30 ? [] : [{ text: all.map((l) => l.text).join(" / "), from: all[0]!.from, left: 2, room: width - 5 }];
}

export function Block({ b, f, name, ink, locked, broken, lines, words, kind, gain, home = b.bar, cover, nth }: { b: Data; f: number; name: string; ink: string; locked: boolean; broken: boolean; lines: Lines; words: readonly SungLine[]; kind: PressLaneKind; gain(bar: number): number; home?: number | undefined; cover: string; nth: number }) {
  const bed = useBed();
  const width = b.bars * bed.px;
  const speed = b.speed || 1;
  const lead = leadOf(b, lines);
  const selected = bed.selected.has(b.id);
  const barAt = (e: { clientX: number; currentTarget: Element }) => b.bar + (e.clientX - e.currentTarget.getBoundingClientRect().left) / bed.px;
  const flags = b.reverse || b.loop ? [] : lines.map(([a, z]) => [(a - b.offset) / speed, (z - b.offset) / speed] as const).filter(([a, z]) => z > 0 && a < b.bars);
  const said = b.reverse || b.loop ? [] : labels(b, words, bed.px);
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
      data-cover={!!cover}
      style={{ left: b.bar * bed.px, width: Math.max(3, width - 1), ...(cover && { ["--cover" as string]: `url("${cover}")`, ["--cx" as string]: `${-((b.bar * bed.px) % PICTURE)}px`, ["--cy" as string]: `${-(nth % 4) * LANE}px` }) }}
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
      <FineWave b={b} f={f} px={bed.px} ink={ink} kind={kind} gain={gain} home={home} cover={cover} nth={nth} />
      {flags.map(([a, z]) => (
        <span key={a} className={s.line} data-open={a >= -1e-6} style={{ left: Math.max(0, a) * bed.px, width: Math.max(2, (Math.min(b.bars, z) - Math.max(0, a)) * bed.px) }} />
      ))}
      {said.map((l) => (
        <span key={l.from} className={s.sung} title={l.text} style={{ left: l.left, maxWidth: l.room }}>
          {l.text}
        </span>
      ))}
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
