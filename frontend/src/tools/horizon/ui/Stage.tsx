/**
 * The clearing where sounds gather before there is a horizon. Drag one close
 * to another and they are friends (the land likes to bring friends in
 * together); drag it out of the ring and it rests.
 */
import { useRef, useState } from "react";
import { befriendMade, gathering, resting, setResting, type Doc } from "../model";
import { knock } from "../preview";
import type { Session } from "../session";
import { useHorizon } from "../store";
import { Body } from "./Bodies";
import s from "./stage.module.css";

interface Seat {
  x: number;
  y: number;
}

const KEY = "hz.seats";
const saved = (): Record<string, Seat> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Seat>;
  } catch {
    return {};
  }
};

/**
 * Where a sound sits until someone moves it: an arc across the clearing, and
 * with a crowd, three shallow ranks so no one stands on a neighbour's name.
 */
export const home = (i: number, n: number): Seat => {
  const t = n < 2 ? 0.5 : i / (n - 1);
  if (n > 7) return { x: 0.5 + (t - 0.5) * 0.82, y: [0.42, 0.22, 0.62][i % 3]! };
  const spread = Math.min(0.7, 0.19 * (n - 1));
  return { x: 0.5 + (t - 0.5) * spread, y: 0.42 + (i % 2 === 0 ? 0.1 : -0.08) };
};

/** Past 1, a seat is outside the ring. */
const out = (p: Seat): number => Math.hypot((p.x - 0.5) / 0.47, (p.y - 0.5) / 0.52);

/** Friends are exactly those sitting close: the dragged one's ties are remade. */
function befriend(d: Doc, id: string, near: string[]): Doc {
  return {
    ...d,
    parts: d.parts.map((p) => {
      if (p.id === id) return { ...p, friends: near };
      const rest = p.friends.filter((f) => f !== id);
      return { ...p, friends: near.includes(p.id) ? [...rest, id] : rest };
    }),
  };
}

export function Stage({ session }: { session: Session }) {
  const parts = useHorizon((x) => x.doc.parts);
  const show = useHorizon((x) => gathering(x.doc) && !x.redraw && x.doc.parts.length > 0);
  const [seats, setSeats] = useState<Record<string, Seat>>(saved);
  const [held, setHeld] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number; y: number; from: Seat; moved: boolean; at: Seat } | null>(null);
  const swallow = useRef(false);
  if (!show) return null;
  const size = parts.length > 6 ? 58 : 76;
  const seat = (id: string, i: number) => seats[id] ?? home(i, parts.length);

  const made = new Map(befriendMade(parts.map((p) => ({ ...p, friends: [] }))).map((p) => [p.id, p.friends]));

  const near = (id: string, at: Seat): string[] => {
    const r = box.current!.getBoundingClientRect();
    return parts.filter((p, i) => p.id !== id && Math.hypot((seat(p.id, i).x - at.x) * r.width, (seat(p.id, i).y - at.y) * r.height) < size * 1.45).map((p) => p.id);
  };

  const up = () => {
    const d = drag.current;
    drag.current = null;
    setHeld("");
    if (!d?.moved) return;
    swallow.current = true;
    window.setTimeout(() => (swallow.current = false), 0);
    localStorage.setItem(KEY, JSON.stringify({ ...saved(), [d.id]: d.at }));
    const gone = out(d.at) > 1;
    const st = useHorizon.getState();
    // parts made together stay friends wherever they're put inside the ring
    const close = gone ? [] : [...new Set([...near(d.id, d.at), ...(made.get(d.id) ?? [])])];
    const was = st.doc.parts.find((p) => p.id === d.id)?.friends ?? [];
    const rests = resting(st.doc, d.id) !== gone;
    if (rests || was.length !== close.length || close.some((c) => !was.includes(c))) {
      st.edit((doc) => befriend(rests ? setResting(doc, d.id, gone) : doc, d.id, close));
      knock(gone ? 0.8 : close.length > was.length ? 0.2 : 0.45);
    }
  };

  const threads = parts.flatMap((p, i) =>
    parts.flatMap((q, j) => (j > i && p.friends.includes(q.id) && !made.get(p.id)?.includes(q.id) ? [{ id: `${p.id}${q.id}`, a: seat(p.id, i), b: seat(q.id, j) }] : [])),
  );

  return (
    <div ref={box} className={s.clearing} data-held={held ? "" : undefined} role="group" aria-label="Sounds gathered">
      <svg className={s.ground} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <ellipse cx="50" cy="50" rx="47" ry="50" />
        {threads.map((t) => (
          <g key={t.id}>
            <line className={s.pool} style={{ strokeWidth: size * 1.15 }} x1={t.a.x * 100} y1={t.a.y * 100} x2={t.b.x * 100} y2={t.b.y * 100} />
            <line className={s.thread} x1={t.a.x * 100} y1={t.a.y * 100} x2={t.b.x * 100} y2={t.b.y * 100} />
          </g>
        ))}
      </svg>
      {parts.map((p, i) => {
        const at = seat(p.id, i);
        return (
          <div
            key={p.id}
            className={s.seat}
            data-held={held === p.id ? "" : undefined}
            style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%`, animationDelay: `${-i * 1.7}s` }}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.button === 0) drag.current = { id: p.id, x: e.clientX, y: e.clientY, from: at, at, moved: false };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || d.id !== p.id) return;
              if (!d.moved) {
                if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
                d.moved = true;
                setHeld(p.id);
                e.currentTarget.setPointerCapture(e.pointerId);
              }
              const r = box.current!.getBoundingClientRect();
              d.at = { x: Math.max(-0.04, Math.min(1.04, d.from.x + (e.clientX - d.x) / r.width)), y: Math.max(0.02, Math.min(1.1, d.from.y + (e.clientY - d.y) / r.height)) };
              setSeats((all) => ({ ...all, [p.id]: d.at }));
            }}
            onPointerUp={up}
            onPointerCancel={up}
            onClickCapture={(e) => {
              if (swallow.current) {
                e.stopPropagation();
                e.preventDefault();
              }
            }}
          >
            <Body session={session} part={p} size={size} stage />
          </div>
        );
      })}
      <p className={s.hint}>Drag them together to make friends. Out of the ring, a sound rests.</p>
    </div>
  );
}
