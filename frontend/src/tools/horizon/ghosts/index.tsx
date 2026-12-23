/**
 * Tracing paper: each ghost's outline over the scroll, where it turns and how
 * long it holds, and the slip that lays them down.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, IconButton } from "@/components";
import { cx } from "@/components/cx";
import { HorizonService } from "@/lib/api";
import { songBars } from "../model";
import type { Session } from "../session";
import { useHorizon } from "../store";
import type { Geometry } from "../ui/Scroll";
import { addGhost, addGhostFile, betray, disagreement, lean, removeGhost, setGhost, type GhostRef } from "./ghosts";
import s from "./ghosts.module.css";

export const GHOST_INKS = ["#8f2d1c", "#1d4a73", "#2f6b4f", "#6b3d78", "#7a5a12"];

/** The ghost as it now stands: betrayed, its second half is turned over. */
function useShown(g: GhostRef): number[] {
  const [turned, setTurned] = useState<number[] | null>(null);
  useEffect(() => {
    setTurned(null);
    if (g.betrayed < 0) return;
    let live = true;
    void HorizonService.BetrayGhost(g, g.betrayed, 0).then((v) => live && setTurned((v.shown.energy ?? []) as number[]));
    return () => {
      live = false;
    };
  }, [g.id, g.betrayed]); // eslint-disable-line react-hooks/exhaustive-deps
  return turned ?? ((g.energy ?? []) as number[]);
}

function Sheet({ g, ghost, ink, row, total }: { g: Geometry; ghost: GhostRef; ink: string; row: number; total: number }) {
  const energy = useShown(ghost);
  if (!energy.length) return null;
  const bars = Math.max(1, ghost.bars);
  const scale = ghost.stretch ? total / bars : 1;
  const base = g.h * 0.83 - row * 5;
  const tall = g.h * 0.6;
  const x = (bar: number) => g.x(bar * scale);
  const step = bars / energy.length;
  const top = energy.map((v, i) => `${x((i + 0.5) * step).toFixed(1)},${(base - v * tall).toFixed(1)}`).join(" ");
  const turns = (ghost.turns ?? []).map((t) => t.bar);
  const edges = [0, ...turns, bars];
  let long: [number, number] = [0, 0];
  for (let i = 1; i < edges.length; i++) if (edges[i]! - edges[i - 1]! > long[1] - long[0]) long = [edges[i - 1]!, edges[i]!];
  const bracket = g.h * 0.16 + row * 20;
  return (
    <g style={{ opacity: Math.max(0.12, ghost.opacity * 1.6) }}>
      <polygon points={`${x(0)},${base} ${top} ${x(bars)},${base}`} fill="#fbf6e6" fillOpacity="0.28" />
      <polyline points={top} fill="none" stroke={ink} strokeWidth="1.6" strokeLinejoin="round" />
      {turns.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={bracket} y2={base} stroke={ink} strokeWidth="0.8" strokeDasharray="1 5" />
          <circle cx={x(t)} cy={bracket} r="3" fill={ink} />
        </g>
      ))}
      <path d={`M ${x(long[0]) + 4} ${bracket + 8} v -8 H ${x(long[1]) - 4} v 8`} fill="none" stroke={ink} strokeWidth="1.4" />
      <text x={(x(long[0]) + x(long[1])) / 2} y={bracket - 5} textAnchor="middle" fill={ink} className={s.note}>
        {ghost.name} holds here for {Math.round(long[1] - long[0])} bars
      </text>
      {ghost.betrayed >= 0 && (
        <g>
          <line x1={x(ghost.betrayed)} x2={x(ghost.betrayed)} y1={bracket} y2={base} stroke="#a8321f" strokeWidth="2" />
          <text x={x(ghost.betrayed) + 5} y={base - 6} fill="#a8321f" className={s.note}>
            betrayed
          </text>
        </g>
      )}
    </g>
  );
}

export function Tracing({ g }: { g: Geometry }) {
  const ghosts = useHorizon((x) => x.doc.ghosts);
  const total = useHorizon((x) => songBars(x.doc));
  const blueprint = useHorizon((x) => x.blueprint);
  if (!ghosts.length || blueprint) return null;
  return (
    <svg className={s.tracing} width={g.w} height={g.h} aria-hidden="true">
      {ghosts.map((ghost, i) => (
        <Sheet key={ghost.id} g={g} ghost={ghost} ink={GHOST_INKS[i % GHOST_INKS.length] as string} row={i} total={total} />
      ))}
    </svg>
  );
}

type Candidate = NonNullable<Awaited<ReturnType<typeof HorizonService.GhostCandidates>>>[number];

export function GhostSlip({ session }: { session: Session }) {
  const open = useHorizon((x) => x.ghostsOpen);
  return open ? <Slip session={session} /> : null;
}

function Slip({ session }: { session: Session }) {
  const ghosts = useHorizon((x) => x.doc.ghosts);
  const [songs, setSongs] = useState<Candidate[] | null>(null);
  const [find, setFind] = useState("");
  const [line, setLine] = useState("");
  const [adding, setAdding] = useState(false);
  const shapes = ghosts.map((g) => `${g.id}:${g.betrayed}`).join();
  useEffect(() => {
    void disagreement(useHorizon.getState().doc.ghosts).then(setLine, () => setLine(""));
  }, [shapes]);
  useEffect(() => {
    void HorizonService.GhostCandidates("").then(
      (c) => setSongs(c ?? []),
      () => setSongs([]),
    );
  }, []);
  const shown = useMemo(() => (songs ?? []).filter((c) => c.name.toLowerCase().includes(find.toLowerCase())).slice(0, 40), [songs, find]);
  return (
    <aside className={s.slip} aria-label="Ghosts" data-scrolls="" onPointerDown={(e) => e.stopPropagation()}>
      <div className={s.head}>
        <h2>Ghosts</h2>
        <IconButton size="sm" icon="x" label="Put it away (Esc)" onClick={() => useHorizon.getState().set({ ghostsOpen: false })} />
      </div>
      {!ghosts.length && <p className={s.line}>A finished song's shape, on tracing paper under yours. No audio comes with it.</p>}
      {ghosts.map((g, i) => (
        <div key={g.id} className={s.ghost} style={{ borderLeftColor: GHOST_INKS[i % GHOST_INKS.length] }}>
          <div className={s.head}>
            <strong title={g.path}>{g.name}</strong>
            <IconButton size="sm" icon="x" label={`Lift ${g.name} off`} onClick={() => removeGhost(g.id)} />
          </div>
          <input type="range" min={0.1} max={0.7} step={0.05} value={g.opacity} aria-label={`How strongly ${g.name} shows`} onChange={(e) => setGhost(g.id, { opacity: Number(e.target.value) })} />
          <div className={s.row}>
            <button type="button" data-tip="Draw your own horizon over its outline" onClick={() => useHorizon.getState().set({ redraw: true, ghostsOpen: false })}>
              Trace
            </button>
            <button type="button" data-tip="Follow its shape for me: the land grows along it" onClick={() => void lean(session, g)}>
              Lean
            </button>
            <button type="button" className={cx(g.betrayed >= 0 && s.on)} aria-pressed={g.betrayed >= 0} data-tip={g.betrayed >= 0 ? "Make peace" : "Do the opposite from where you are standing"} onClick={() => void betray(session, g, session.barNow())}>
              Betray
            </button>
            <button type="button" aria-pressed={g.stretch} className={cx(g.stretch && s.on)} data-tip="Stretched over your whole piece, or bar for bar" onClick={() => setGhost(g.id, { stretch: !g.stretch })}>
              Fit
            </button>
          </div>
        </div>
      ))}
      {line && <p className={s.line}>{line}</p>}
      <div className={s.row}>
        <Button size="sm" icon="plus" onClick={() => setAdding(!adding)} aria-expanded={adding || !ghosts.length}>
          From the Library
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void addGhostFile(session)}>
          A file…
        </Button>
      </div>
      {(adding || !ghosts.length) && (
        <>
          <input className={s.find} aria-label="Find a song" placeholder="find a song" value={find} onChange={(e) => setFind(e.target.value)} />
          <ul className={s.songs}>
            {shown.map((c) => (
              <li key={(c.paths ?? [])[0]}>
                <button
                  type="button"
                  onClick={() => {
                    setAdding(false);
                    void addGhost(session, c.name, c.paths ?? []);
                  }}
                >
                  {c.name}
                  {c.stems && <small> stems</small>}
                </button>
              </li>
            ))}
            {songs && !shown.length && <li className={s.line}>Nothing here yet.</li>}
          </ul>
        </>
      )}
    </aside>
  );
}
