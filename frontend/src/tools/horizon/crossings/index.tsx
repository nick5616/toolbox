/**
 * On the scroll: stepping stones where two neighbours don't belong together,
 * the slip with the ways across, and the empty plots waiting for a sound.
 */
import { useEffect, useState } from "react";
import { IconButton } from "@/components";
import { cx } from "@/components/cx";
import { gathering, songBars } from "../model";
import type { Session } from "../session";
import { useHorizon } from "../store";
import type { Geometry } from "../ui/Scroll";
import { hearWay, keepPlot, takeWay, type Join } from "./cross";
import s from "./crossings.module.css";

export const PLOT_DROP = "horizon-drop:plot:";

export function Stones({ g }: { g: Geometry }) {
  const joins = useHorizon((x) => x.joins);
  const open = useHorizon((x) => x.crossingAt);
  const redraw = useHorizon((x) => x.redraw);
  if (redraw) return null;
  return (
    <>
      {joins
        .filter((j) => (j.ways?.length ?? 0) > 0)
        .map((j) => (
          <button
            key={j.bar}
            type="button"
            className={cx(s.stones, open === j.bar && s.stonesOn)}
            style={{ left: g.x(j.bar) - 22, top: g.h * 0.865 }}
            aria-label={`A rough join at bar ${j.bar + 1}: ${(j.why ?? []).join(", ") || "ways across"}`}
            aria-expanded={open === j.bar}
            data-tip={`Bar ${j.bar + 1}: ${(j.why ?? []).join("; ") || "ways across"}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => useHorizon.getState().set({ crossingAt: open === j.bar ? null : j.bar, sel: null })}
          >
            <i />
            <i />
            <i />
          </button>
        ))}
    </>
  );
}

export function CrossSlip({ session }: { session: Session }) {
  const at = useHorizon((x) => x.crossingAt);
  const join = useHorizon((x) => x.joins.find((j) => j.bar === at));
  useEffect(() => () => session.unhear(), [session, at]);
  if (!join) return null;
  return <Slip session={session} join={join} />;
}

function Slip({ session, join }: { session: Session; join: Join }) {
  const [hearing, setHearing] = useState("");
  const close = () => {
    session.unhear();
    useHorizon.getState().set({ crossingAt: null });
  };
  const why = join.why ?? [];
  return (
    <aside className={s.slip} aria-label={`Ways across bar ${join.bar + 1}`} data-scrolls="" onPointerDown={(e) => e.stopPropagation()}>
      <div className={s.head}>
        <h2>Across bar {join.bar + 1}</h2>
        <IconButton size="sm" icon="x" label="Put it away (Esc)" onClick={close} />
      </div>
      <p className={s.why}>{why.length ? `${why.join(", and ")}.`.replace(/^./, (c) => c.toUpperCase()) : "Nothing wrong here. Cross it anyway."}</p>
      {(join.ways ?? []).map((w) => (
        <button
          key={w.kind}
          type="button"
          className={cx(s.way, hearing === w.kind && s.wayOn)}
          onPointerEnter={() => {
            setHearing(w.kind);
            hearWay(session, join, w);
          }}
          onFocus={() => {
            setHearing(w.kind);
            hearWay(session, join, w);
          }}
          onClick={() => takeWay(session, join, w)}
        >
          <strong>{w.name}</strong>
          <span>{w.line}</span>
        </button>
      ))}
      {!(join.ways ?? []).length && join.empty && <p className={s.why}>Nothing of yours fits. There's a plot waiting: {join.empty.note}</p>}
      {(join.ways ?? []).length > 0 && <p className={s.foot}>Rest on one to hear it here. Click to take it.</p>}
    </aside>
  );
}

/** Empty places, each with a note about the sound that would live there. */
export function Plots({ g, session }: { g: Geometry; session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const joins = useHorizon((x) => x.joins);
  const redraw = useHorizon((x) => x.redraw);
  const [menu, setMenu] = useState("");
  if (gathering(doc) || redraw) return null;
  const end = songBars(doc);
  const wanted = joins
    .filter((j) => !(j.ways ?? []).length && j.empty && !doc.plots.some((p) => p.id === `cross-${j.bar}`))
    .map((j) => ({ id: `cross-${j.bar}`, bar: j.empty!.bar, bars: j.empty!.bars, note: j.empty!.note, join: j as Join | null }));
  const all = [...doc.plots.map((p) => ({ id: p.id, bar: p.bar, bars: p.bars, note: p.note, join: null as Join | null })), ...wanted].filter((p) => p.bar < end && p.bar + p.bars > g.view.from && p.bar < g.view.to);
  // plots over the same bars stand in rows
  const rows: number[] = [];
  return (
    <>
      {all
        .sort((a, b) => a.bar - b.bar)
        .map((p) => {
          let row = rows.findIndex((to) => to <= p.bar + 1e-6);
          if (row < 0) row = rows.length;
          rows[row] = p.bar + p.bars;
          const width = Math.max(34, g.x(p.bar + p.bars) - g.x(p.bar) - 3);
          const pick = (partId: string) => {
            const id = p.join ? keepPlot(p.join) : p.id;
            setMenu("");
            session.fill(id, partId);
          };
          const choose = () => {
            const id = p.join ? keepPlot(p.join) : p.id;
            setMenu("");
            void session.chooseFor(id);
          };
          return (
            <div key={p.id} className={s.plotAt} style={{ left: g.x(p.bar), width, top: g.h * 0.5 + (row % 4) * 46 }} onPointerDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                id={`${PLOT_DROP}${p.id}`}
                data-file-drop-target=""
                className={s.plot}
                aria-label={`Empty plot at bar ${Math.floor(p.bar) + 1}. ${p.note}`}
                aria-expanded={menu === p.id}
                data-tip={p.note}
                onClick={() => setMenu(menu === p.id ? "" : p.id)}
              >
                {width > 130 ? <span>{p.note}</span> : <span aria-hidden="true">+</span>}
              </button>
              {menu === p.id && (
                <div className={s.menu} role="group" aria-label="Which sound goes here">
                  <p>{p.note}</p>
                  {doc.parts.map((q) => (
                    <button key={q.id} type="button" onClick={() => pick(q.id)}>
                      {q.name}
                    </button>
                  ))}
                  <button type="button" onClick={choose}>
                    A new sound…
                  </button>
                </div>
              )}
            </div>
          );
        })}
    </>
  );
}
