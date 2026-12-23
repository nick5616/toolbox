/** The breeding table: two parents on the left, their four children in a row. */
import { useEffect, useRef, useState } from "react";
import { useOverprint, type Session } from "../session";
import type { Print } from "../model";
import { Sheet } from "./Sheet";
import { Strip } from "./Strip";
import { onWall, useSheet } from "./Wall";
import s from "./Wall.module.css";

export function Brood({ session, brood }: { session: Session; brood: { a: string; b: string; ids: string[] } }) {
  const doc = useOverprint((x) => x.history.present);
  const busy = useOverprint((x) => x.wallBusy === "breed");
  const [width, setWidth] = useState(160);
  const root = useRef<HTMLDivElement>(null);
  const a = doc.prints.find((p) => p.id === brood.a);
  const b = doc.prints.find((p) => p.id === brood.b);
  const kids = brood.ids.flatMap((id) => doc.prints.filter((p) => p.id === id));

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.focus();
    const read = () => setWidth(Math.max(96, Math.floor(Math.min((el.clientWidth - 190) / 4 - 22, (el.clientHeight - 180) / 1.2, 260))));
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, []);

  if (!a || !b) return null;
  const small = Math.max(64, Math.min(120, Math.floor(width * 0.6)));
  return (
    <div ref={root} className={s.table} role="dialog" aria-label="Breeding table" tabIndex={-1}>
      <header className={s.tableHead}>
        <h2>{busy ? "Crossing them" : "Four children"}</h2>
        <span>
          Each takes sections, sounds and moves from both. Solid is A, striped is B; a dot is a move handed down.
        </span>
        <button type="button" className={s.tool} disabled={busy} data-tip="Another four from the same two" onClick={() => void session.breed(a.id, b.id)}>
          Breed again
        </button>
        <button type="button" className={`${s.tool} ${s.more}`} data-tip="Back to the wall (Escape). The others go in the drawer." onClick={() => session.closeBrood()}>
          Done
        </button>
      </header>
      <div className={s.tableBody}>
        <div className={s.parents}>
          <Parent session={session} print={a} mark="A" width={small} />
          <Parent session={session} print={b} mark="B" width={small} />
        </div>
        <ul className={s.litter}>
          {kids.map((k) => (
            <Child key={k.id} session={session} print={k} width={width} />
          ))}
          {busy && !kids.length && [0, 1, 2, 3].map((i) => <li key={i} className={s.blankSheet} data-wet style={{ width, height: width * 1.2, animationDelay: `${i * 120}ms` }} />)}
        </ul>
      </div>
    </div>
  );
}

function Parent({ session, print, mark, width }: { session: Session; print: Print; mark: "A" | "B"; width: number }) {
  const sheet = useSheet(session, print);
  return (
    <figure className={s.parent} data-mark={mark}>
      <Sheet id={print.id} width={width} {...sheet} inking={undefined} label={`Parent ${mark}: ${print.name}. ${print.reason}`} />
      <figcaption>
        <b>{mark}</b> {print.name}
      </figcaption>
    </figure>
  );
}

function Child({ session, print, width }: { session: Session; print: Print; width: number }) {
  const sheet = useSheet(session, print);
  const doc = useOverprint((x) => x.history.present);
  const up = onWall(print);
  return (
    <li className={s.child} style={{ width: width + 12 }}>
      <Sheet
        id={print.id}
        width={width}
        kept={print.state === "kept"}
        {...sheet}
        label={`${print.name}. ${print.reason} Enter opens it, space holds the sound, K keeps.`}
        onOpen={() => session.hang(print.id)}
        onDropOn={(t) => void session.breed(print.id, t)}
        onKey={(e) => {
          if (e.key.toLowerCase() === "k") void session.choose(print.id, "keep");
        }}
      />
      <b className={s.childName}>{print.name}</b>
      <Strip doc={doc} print={print} width={width} />
      <p className={s.childReason}>{print.reason}</p>
      <div className={s.childActs}>
        <button type="button" className={s.tool} aria-pressed={up} onClick={() => void session.choose(print.id, up ? "drawer" : "hang")}>
          {up ? "On the wall" : "Hang it"}
        </button>
        <button type="button" className={s.tool} aria-pressed={print.state === "kept"} onClick={() => void session.choose(print.id, print.state === "kept" ? "hang" : "keep")}>
          {print.state === "kept" ? "Kept" : "Keep"}
        </button>
      </div>
    </li>
  );
}
