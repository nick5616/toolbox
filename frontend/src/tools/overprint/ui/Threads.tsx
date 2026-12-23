/**
 * Where two songs already know each other. Two inked sheets, one above the
 * other, and a thread for every place they meet: hover to hear it, pull it
 * down to build a print round it. The list under it says the same in words.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { inkHex, type Doc, type Group, type Study } from "../model";
import { useOverprint, type Session } from "../session";
import s from "./Overprint.module.css";

export const KIND_NAMES: Record<string, string> = {
  "same-word": "Same word",
  "same-tune": "Same tune",
  "same-walk": "Same walk",
  answer: "Answer",
  "same-feet": "Same feet",
  "lock-and-key": "Lock and key",
  "same-breath": "Same breath",
};

const W = 1000;
const POINTS = 220;
const HOVER_MS = 320;

/** A song's loudness over its own bars, all parts together. */
function outline(g: Group, studies: ReadonlyMap<string, Study>, height: number, up: boolean): { d: string; bars: number } {
  const own = g.tracks.map((t) => studies.get(t.id)).filter((x): x is Study => !!x);
  const bars = Math.max(1, ...own.map((x) => x.bars));
  const pts: string[] = [];
  for (let i = 0; i <= POINTS; i++) {
    const q = Math.floor((i / POINTS) * bars * 4);
    const v = Math.min(1, Math.max(0, ...own.map((x) => x.energy[q] ?? 0)));
    const h = 4 + v * (height - 6);
    pts.push(`${((i / POINTS) * W).toFixed(1)} ${(up ? height - h : h).toFixed(1)}`);
  }
  const edge = up ? height : 0;
  return { d: `M0 ${edge}L${pts.join("L")}L${W} ${edge}Z`, bars };
}

interface Pulling {
  id: string;
  x: number;
  y: number;
  from: { x: number; y: number };
  far: boolean;
}

export function Threads({ session }: { session: Session }) {
  const doc: Doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const words = useOverprint((x) => x.words);
  const hearing = useOverprint((x) => x.wordJobs.length > 0);
  const auditioning = useOverprint((x) => x.auditioning);
  const songs = useMemo(() => doc.groups.filter((g) => !g.hitsOnly && g.grid.bpm > 0), [doc.groups]);
  const ids = songs.map((g) => g.id).join(",");
  const [pair, setPair] = useState<[string, string]>(["", ""]);
  const a = songs.find((g) => g.id === pair[0]) ?? songs[0];
  const b = songs.find((g) => g.id === pair[1] && g.id !== a?.id) ?? songs.find((g) => g.id !== a?.id);

  useEffect(() => {
    void session.findThreads();
  }, [session, ids, studies]);
  useEffect(() => () => session.endAudition(), [session]);

  const top = useMemo(() => (a ? outline(a, studies, 56, true) : null), [a, studies]);
  const low = useMemo(() => (b ? outline(b, studies, 56, false) : null), [b, studies]);
  const shown = doc.handshakes.filter((h) => a && b && ((h.a === a.id && h.b === b.id) || (h.a === b.id && h.b === a.id))).slice(0, 8);

  const wait = useRef(0);
  const hover = (id: string) => {
    window.clearTimeout(wait.current);
    wait.current = window.setTimeout(() => void session.audition(id), HOVER_MS);
  };
  const leave = () => {
    window.clearTimeout(wait.current);
    session.endAudition();
  };
  useEffect(() => () => window.clearTimeout(wait.current), []);

  const [pulling, setPulling] = useState<Pulling | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const at = (e: ReactPointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * 240 };
  };

  if (songs.length < 2 || !a || !b || !top || !low) return null;
  const choose = (i: 0 | 1, id: string) => setPair((p) => (i === 0 ? [id, p[1] || b.id] : [p[0] || a.id, id]));
  const picker = (i: 0 | 1, g: Group) => (
    <select className={`${s.field} ${s.select}`} aria-label={i === 0 ? "Upper song" : "Lower song"} value={g.id} onChange={(e) => choose(i, e.target.value)}>
      {songs.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );

  return (
    <section className={`${s.paper} ${s.threads}`} aria-label="Threads">
      <header className={s.threadsHead}>
        <h3 className={s.wood}>Threads</h3>
        {songs.length > 2 ? (
          <span className={s.row}>
            {picker(0, a)}
            {picker(1, b)}
          </span>
        ) : (
          <span className={s.dim}>
            {a.name} above, {b.name} below
          </span>
        )}
        <small className={s.hint}>{shown.length ? "Hover to hear one. Pull it down to print round it." : "No places found where these two already meet."}</small>
      </header>

      <svg ref={svg} viewBox="0 0 1000 240" className={s.threadArt} aria-hidden preserveAspectRatio="none">
        <path d={top.d} transform="translate(0 2)" fill={inkHex(a.ink)} />
        <path d={low.d} transform="translate(0 182)" fill={inkHex(b.ink)} />
        <line x1="0" x2={W} y1="58" y2="58" className={s.edge} />
        <line x1="0" x2={W} y1="182" y2="182" className={s.edge} />
        {shown.map((h, i) => {
          const upper = h.a === a.id;
          const x1 = (((upper ? h.aBar : h.bBar) + h.bars / 2) / top.bars) * W;
          const x2 = (((upper ? h.bBar : h.aBar) + h.bars / 2) / low.bars) * W;
          const drag = pulling?.id === h.id ? pulling : null;
          const sag = 14 + (i % 3) * 8;
          const d = drag ? `M${x1} 58 Q${2 * drag.x - (x1 + x2) / 2} ${2 * drag.y - 120} ${x2} 182` : `M${x1} 58 C${x1} ${120 + sag} ${x2} ${120 - sag} ${x2} 182`;
          const lit = auditioning === h.id || !!drag;
          return (
            <g key={h.id} className={s.thread} data-lit={lit} data-quiet={!!auditioning && !lit} style={{ ["--w" as string]: `${1.8 + h.rarity * 2.6}px` }}>
              <path d={d} className={s.threadShade} />
              <path d={d} stroke={inkHex(a.ink)} className={s.threadCore} />
              <path d={d} stroke={inkHex(b.ink)} className={s.threadTwist} />
              <circle cx={x1} cy={58} r={4} className={s.knot} />
              <circle cx={x2} cy={182} r={4} className={s.knot} />
              <path
                d={d}
                className={s.threadHit}
                onPointerEnter={() => !pulling && hover(h.id)}
                onPointerLeave={() => !pulling && leave()}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const p = at(e);
                  setPulling({ id: h.id, ...p, from: p, far: false });
                  void session.audition(h.id);
                }}
                onPointerMove={(e) => {
                  if (!drag) return;
                  const p = at(e);
                  setPulling({ ...drag, ...p, far: drag.far || Math.abs(p.y - drag.from.y) > 36 });
                }}
                onPointerUp={() => {
                  setPulling(null);
                  if (drag?.far) void session.pullThread(h.id);
                }}
                onPointerCancel={() => setPulling(null)}
              />
            </g>
          );
        })}
      </svg>

      <ul className={s.threadList}>
        {shown.map((h) => (
          <li key={h.id} data-lit={auditioning === h.id} onPointerEnter={() => hover(h.id)} onPointerLeave={leave}>
            <span className={s.stamp}>{KIND_NAMES[h.kind] ?? h.kind}</span>
            <span className={s.why}>
              {h.why}
              <small className={s.dim}>
                {" "}
                bar {Math.floor(h.a === a.id ? h.aBar : h.bBar) + 1} over bar {Math.floor(h.a === a.id ? h.bBar : h.aBar) + 1}
              </small>
              {h.shift ? <small className={s.dim}> {h.shift > 0 ? "+" : ""}{h.shift} st</small> : null}
            </span>
            <button type="button" className={`${s.key} ${s.small}`} aria-pressed={auditioning === h.id} aria-label={`Hear: ${h.why}`} onClick={() => (auditioning === h.id ? leave() : void session.audition(h.id))}>
              {auditioning === h.id ? "Stop" : "Hear"}
            </button>
            <button type="button" className={`${s.key} ${s.small}`} aria-label={`Pull: ${h.why}`} onClick={() => void session.pullThread(h.id)}>
              Pull
            </button>
          </li>
        ))}
      </ul>

      {(hearing || words.cost) && (
        <p className={s.listenFor} role="status">
          {hearing ? (
            "Listening for words…"
          ) : (
            <>
              <button type="button" className={s.key} onClick={() => void session.hearWords()}>
                Listen for words
              </button>
              <span>{words.cost} Then words and answers show up here.</span>
            </>
          )}
        </p>
      )}
    </section>
  );
}
