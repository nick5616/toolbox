/**
 * The family tree: every bred print under the two it came from, joined by their
 * threads (A solid, B dashed). Pick an ancestor to hang it again or breed it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Print } from "../model";
import { useOverprint, type Session } from "../session";
import { familyOf, type Node } from "./inherit";
import { Sheet } from "./Sheet";
import { onWall, useSheet } from "./Wall";
import s from "./Wall.module.css";

/** The smallest a sheet gets before the tree scrolls instead. */
const SMALL = 76;
const BIG = 150;

export function Tree({ session, onClose, onBreed }: { session: Session; onClose(): void; onBreed(a: string, b: string): void }) {
  const doc = useOverprint((x) => x.history.present);
  const family = useMemo(() => familyOf(doc.prints), [doc.prints]);
  const [picked, setPicked] = useState("");
  const [mate, setMate] = useState("");
  const [room, setRoom] = useState({ w: 800, h: 480 });
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    el.focus();
    setRoom({ w: el.clientWidth, h: el.clientHeight });
    el.scrollTop = el.scrollHeight;
  }, []);
  // a small family is shown large; a long one shrinks, then scrolls
  const fit = Math.min(room.w / Math.max(1, family.widest) - 40, (room.h / Math.max(1, family.rows) - 92) / 1.2);
  const w = Math.round(Math.min(BIG, Math.max(SMALL, fit)));
  const row = w * 1.2 + 92;
  const width = Math.max(room.w - 12, family.widest * (w + 40));
  const height = family.rows * row + 12;
  const at = new Map(family.nodes.map((n) => [n.print.id, n]));
  const xy = (n: Node) => ({ x: n.x * width, y: n.row * row + 14 });
  const chosen = doc.prints.find((p) => p.id === picked);
  // the line of descent of the print in hand
  const kin = new Set<string>();
  const up = (id: string) => {
    if (kin.has(id)) return;
    kin.add(id);
    at.get(id)?.print.parents.forEach(up);
  };
  if (picked) up(picked);

  const pick = (id: string) => {
    if (mate && mate !== id) {
      setMate("");
      onClose();
      onBreed(mate, id);
    } else setPicked(id);
  };

  return (
    <div className={s.table} role="dialog" aria-label="Family tree">
      <header className={s.tableHead}>
        <h2>The family</h2>
        <span>{mate ? "Now pick the other parent." : family.nodes.length ? "Oldest at the top. A's thread is solid, B's dashed." : "Nobody has had children yet. Drag one print onto another on the wall."}</span>
        <button type="button" className={`${s.tool} ${s.more}`} onClick={onClose}>
          Back to the wall
        </button>
      </header>
      <div ref={scroll} className={s.tree} tabIndex={-1}>
        <div style={{ width, height, position: "relative", margin: "0 auto" }}>
          <svg className={s.threads} data-crowded={family.nodes.length > 12} width={width} height={height} aria-hidden>
            {family.nodes.flatMap((n) =>
              n.print.parents.map((q, i) => {
                const from = at.get(q);
                if (!from) return null;
                const a = xy(from);
                const b = xy(n);
                const y0 = a.y + w * 1.2 + 36;
                const y1 = b.y - 6;
                const lit = picked && kin.has(n.print.id) && kin.has(q);
                return <path key={`${n.print.id}-${q}`} d={`M${a.x} ${y0} C ${a.x} ${(y0 + y1) / 2 + 12}, ${b.x} ${(y0 + y1) / 2 - 12}, ${b.x} ${y1}`} data-side={i ? "b" : "a"} data-lit={!!lit} data-dim={!!picked && !lit} />;
              }),
            )}
          </svg>
          {family.nodes.map((n) => (
            <Leaf key={n.print.id} width={w} node={n} session={session} {...xy(n)} picked={picked === n.print.id} dim={!!picked && !kin.has(n.print.id)} onPick={() => pick(n.print.id)} />
          ))}
        </div>
      </div>
      {chosen && (
        <footer className={s.treeFoot}>
          <span>
            <b>{chosen.name}</b> {chosen.reason}
          </span>
          <button type="button" className={s.tool} disabled={onWall(chosen)} onClick={() => void session.choose(chosen.id, "hang")}>
            {onWall(chosen) ? "On the wall" : "Hang it again"}
          </button>
          <button type="button" className={s.tool} onClick={() => session.hang(chosen.id)}>
            Open
          </button>
          <button type="button" className={s.tool} aria-pressed={mate === chosen.id} onClick={() => setMate(mate ? "" : chosen.id)}>
            Breed with…
          </button>
        </footer>
      )}
    </div>
  );
}

function Leaf({ node, width, session, x, y, picked, dim, onPick }: { node: Node; width: number; session: Session; x: number; y: number; picked: boolean; dim: boolean; onPick(): void }) {
  const print: Print = node.print;
  const sheet = useSheet(session, print);
  return (
    <div className={s.leaf} data-picked={picked} data-dim={dim} style={{ left: x - width / 2 - 4, top: y, width: width + 8 }}>
      <Sheet id={print.id} width={width} kept={print.state === "kept"} {...sheet} inking={undefined} torn={print.state === "torn"} label={`${print.name}, generation ${node.row + 1}${print.state === "kept" ? ", kept" : ""}${print.state === "torn" ? ", torn" : ""}. Enter picks it.`} onOpen={onPick} />
      <span className={s.leafName} style={{ maxWidth: width + 34 }}>{print.name}</span>
    </div>
  );
}
