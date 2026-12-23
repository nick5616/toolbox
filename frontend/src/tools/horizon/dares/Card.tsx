/**
 * The dare as a thing: a heavy card with a seal, that leans toward the pointer,
 * can be picked up and put down anywhere, and turns over when it's dealt.
 */
import { useEffect, useRef, useState } from "react";
import type { Session } from "../session";
import { useHorizon } from "../store";
import { dealDare, keepDare, takeBack } from "./deal";
import s from "./card.module.css";

export function DareCard({ session }: { session: Session }) {
  const dare = useHorizon((x) => x.dare);
  const card = useRef<HTMLDivElement>(null);
  const grab = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });

  useEffect(() => setAt({ x: 0, y: 0 }), [dare?.card]);
  if (!dare) return null;
  const c = dare.card;

  const lean = (e: React.PointerEvent) => {
    const el = card.current;
    if (!el) return;
    if (grab.current) {
      setAt({ x: grab.current.dx + e.clientX - grab.current.x, y: grab.current.dy + e.clientY - grab.current.y });
      return;
    }
    const r = el.getBoundingClientRect();
    el.style.setProperty("--rx", `${((e.clientY - r.top) / r.height - 0.5) * -9}deg`);
    el.style.setProperty("--ry", `${((e.clientX - r.left) / r.width - 0.5) * 11}deg`);
    el.style.setProperty("--sx", `${((e.clientX - r.left) / r.width) * 100}%`);
  };

  return (
    <div className={s.table} style={{ transform: `translate(${at.x}px, ${at.y}px)` }} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div
        ref={card}
        key={c.card}
        className={s.card}
        role="group"
        aria-label={`Dare: ${c.card} ${c.aside}`}
        onPointerMove={lean}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          grab.current = { x: e.clientX, y: e.clientY, dx: at.x, dy: at.y };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={() => (grab.current = null)}
        onPointerCancel={() => (grab.current = null)}
        onPointerLeave={() => {
          card.current?.style.setProperty("--rx", "0deg");
          card.current?.style.setProperty("--ry", "0deg");
        }}
      >
        <span className={s.seal} aria-hidden="true">
          敢
        </span>
        <p className={s.words} role="status">
          {c.card}
        </p>
        <p className={s.aside}>{c.aside}</p>
        {(c.breaks?.length ?? 0) > 0 && (
          <p className={s.breaks} data-tip={c.breaks?.map((b) => b.message).join(" ")}>
            Breaks a rule on purpose.
          </p>
        )}
        <div className={s.row}>
          <button type="button" className={s.keep} onClick={keepDare} data-tip="Keep it. Kept dares get dealt more often (K)">
            Keep it
          </button>
          <button type="button" onClick={() => takeBack()} data-tip="Exactly as it was before (Z)">
            Take it back
          </button>
          <button type="button" onClick={() => void dealDare(session)} data-tip="Put this one back and deal another (D)">
            Another
          </button>
        </div>
      </div>
    </div>
  );
}

/** The deck, waiting on the table. */
export function Deck({ session }: { session: Session }) {
  const any = useHorizon((x) => x.doc.parts.length > 0);
  if (!any) return null;
  return (
    <button type="button" className={s.deck} aria-label="Deal a dare" data-tip="Stuck? Take a dare. It does itself (D)" onClick={() => void dealDare(session)}>
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span className={s.back}>Dare</span>
    </button>
  );
}
