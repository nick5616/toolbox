/** The drawer: torn prints and the ones taken down, fanned out. */
import { useEffect, useRef, useState } from "react";
import { hash, seedOf } from "@/blocks/looks/common/rand";
import type { Print } from "../model";
import type { Session } from "../session";
import { Sheet } from "./Sheet";
import { useSheet } from "./Wall";
import s from "./Wall.module.css";

export function Drawer({ prints, session, onClose }: { prints: Print[]; session: Session; onClose(): void }) {
  const [picked, setPicked] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus(), []);
  const newest = [...prints].reverse().slice(0, 24);
  const chosen = newest.find((p) => p.id === picked);
  return (
    <div ref={root} className={s.drawer} role="dialog" aria-label="The drawer" tabIndex={-1}>
      <div className={s.drawerIn}>
        {!newest.length && <p className={s.drawerEmpty}>Nothing in here yet. Torn prints end up here, and some of them turn out to be good.</p>}
        {newest.map((p) => (
          <Fanned key={p.id} print={p} session={session} picked={p.id === picked} onPick={() => setPicked(p.id)} />
        ))}
      </div>
      <div className={s.drawerFront}>
        <span className={s.handle} aria-hidden />
        <span className={s.drawerSays}>{chosen ? `“${chosen.name}”. ${chosen.reason}` : `${prints.length} in the drawer`}</span>
        {chosen && (
          <button type="button" className={`${s.tool} ${s.more}`} onClick={() => void session.choose(chosen.id, "hang").then(() => setPicked(""))}>
            Hang it back
          </button>
        )}
        <button type="button" className={s.tool} onClick={onClose}>
          Shut
        </button>
      </div>
    </div>
  );
}

function Fanned({ print, session, picked, onPick }: { print: Print; session: Session; picked: boolean; onPick(): void }) {
  const sheet = useSheet(session, print);
  const tilt = (hash(seedOf(print.id), 3) - 0.5) * 16;
  return (
    <div className={s.fanned} data-picked={picked} style={{ ["--tilt" as string]: `${tilt.toFixed(1)}deg` }}>
      <Sheet id={print.id} width={104} {...sheet} inking={undefined} torn={print.state === "torn"} label={`${print.name}, ${print.state === "torn" ? "torn" : "put away"}. Enter picks it up.`} onOpen={onPick} />
    </div>
  );
}
