/** The Bloom dial drawn across one part, right on the painting. */
import { useRef } from "react";
import { activePath, DIAL_BLOOM, DIAL_STAGES, drawBloom, songBars, STAGE_WORDS, valueAt } from "../model";
import { useHorizon } from "../store";
import type { Geometry } from "./Scroll";
import s from "./horizon.module.css";

const yOf = (dial: number, h: number) => h - (dial / 4) * h;

export function Dial({ g }: { g: Geometry }) {
  const doc = useHorizon((x) => x.doc);
  const sel = useHorizon((x) => x.sel);
  const bar = useHorizon((x) => Math.floor(x.bar));
  const last = useRef<number | null>(null);
  const part = doc.parts.find((p) => p.id === sel?.part);
  if (!part || part.leaveAs) return null;
  const blocks = activePath(doc).blocks.filter((b) => b.source === part.id);

  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { bar: g.bar(e.clientX - r.left), dial: Math.max(0, Math.min(4, (1 - (e.clientY - r.top) / r.height) * 4)) };
  };
  const paint = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = at(e);
    const from = last.current ?? p.bar - 0.5;
    last.current = p.bar;
    // close to Bloom means "as made"
    const dial = Math.abs(p.dial - DIAL_BLOOM) < 0.18 ? DIAL_BLOOM : p.dial;
    useHorizon.getState().edit((d) => drawBloom(d, part.id, Math.floor(Math.min(from, p.bar)), Math.ceil(Math.max(from, p.bar)), dial));
  };
  const nudge = (delta: number) => {
    const b = blocks.find((x) => bar >= x.bar && bar < x.bar + x.bars) ?? blocks[0];
    if (!b) return;
    const from = Math.max(b.bar, Math.floor(bar / 4) * 4);
    const now = valueAt(b.bloom, from - b.bar, DIAL_BLOOM);
    useHorizon.getState().edit((d) => drawBloom(d, part.id, from, from + 4, Math.round(now) + delta));
  };

  return (
    <div
      className={s.dial}
      role="slider"
      tabIndex={0}
      aria-label={`Bloom for ${part.name}, four bars at the walker`}
      aria-valuemin={0}
      aria-valuemax={4}
      aria-valuenow={Math.round(valueAt(blocks[0]?.bloom ?? [], Math.max(0, bar - (blocks[0]?.bar ?? 0)), DIAL_BLOOM))}
      onKeyDown={(e) => {
        const d = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        nudge(d);
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        useHorizon.getState().begin();
        last.current = null;
        paint(e);
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        if (last.current !== null) paint(e);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        last.current = null;
        useHorizon.getState().end();
      }}
      onPointerCancel={() => {
        last.current = null;
        useHorizon.getState().cancel();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <svg viewBox={`0 0 ${g.w} 100`} preserveAspectRatio="none" aria-hidden="true">
        {DIAL_STAGES.map((st, i) => (
          <line key={st} x1="0" x2={g.w} y1={yOf(i, 100)} y2={yOf(i, 100)} stroke="rgba(27,34,38,.35)" strokeWidth={i === DIAL_BLOOM ? 1.4 : 0.6} strokeDasharray={i === DIAL_BLOOM ? undefined : "2 5"} vectorEffect="non-scaling-stroke" />
        ))}
        {blocks.map((b) => {
          if (b.stage) {
            return (
              <text key={b.id} x={g.x(b.bar) + 8} y={52} fontStyle="italic" fontSize="11" fill="var(--hz-ink)">
                {STAGE_WORDS[b.stage]?.name}
              </text>
            );
          }
          const pts = [0, ...b.bloom.map((p) => p.at).filter((a) => a > 0 && a < b.bars), b.bars].map((a) => `${g.x(b.bar + a)},${yOf(valueAt(b.bloom, a, DIAL_BLOOM), 100)}`);
          return <polyline key={b.id} points={pts.join(" ")} fill="none" stroke="var(--hz-seal)" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
        })}
        {songBars(doc) > 0 && <line x1={g.x(bar)} x2={g.x(bar)} y1="0" y2="100" stroke="rgba(27,34,38,.4)" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className={s.dialNames}>
        {DIAL_STAGES.map((st, i) => (
          <span key={st} style={{ top: `${100 - i * 25}%` }}>
            {STAGE_WORDS[st]?.name}
          </span>
        ))}
      </div>
    </div>
  );
}
