/** The song at a glance under the ruler: who sings, whose drums and band, section by section. Any number may sit. */
import { inkHex, type Section } from "../model";
import { SEATS, sitting, takers, type Seat } from "../sections";
import { useBed } from "./bedState";
import { hear } from "./hear";
import { sectionItems } from "./sectionMenu";
import { RowName } from "./Journey";
import s from "./Bed.module.css";

export function SectionStrip() {
  const { doc, print, px, session, menu, playFrom } = useBed();
  const open = (at: { x: number; y: number }, sec: Section, seat: Seat, label: string) =>
    menu(
      at,
      () => {
        const d = session.doc;
        const p = d.prints.find((x) => x.id === print.id)!;
        const now = sitting(d, p, sec, seat);
        return takers(d, seat).map((g) => ({
          label: g.name,
          checked: now.some((x) => x.id === g.id),
          stay: true,
          run: () => session.toggleSeat(sec.id, seat, g.id),
          play: () => hear(d, g.id, seat, sec.bar, p),
        }));
      },
      `${sec.name}: ${label.toLowerCase()}`,
    );
  return (
    <>
      {SEATS.filter((seat) => takers(doc, seat.id).length).map((seat) => (
        <div key={seat.id} className={`${s.row} ${s.seatRow}`} role="group" aria-label={`${seat.label}, section by section`}>
          <RowName row={seat.id} label={seat.label} />
          <div className={s.seats} style={{ width: print.bars * px }}>
            {print.sections.map((sec) => {
              const who = sitting(doc, print, sec, seat.id);
              const names = who.map((g) => g.name.split(" – ").pop()).join(" + ");
              const said = `${sec.name}, ${seat.label.toLowerCase()}: ${names || "nobody"}`;
              const inks = who.map((g) => inkHex(g.ink));
              return (
                <button
                  key={sec.id}
                  type="button"
                  className={s.seat}
                  aria-haspopup="menu"
                  style={{ left: sec.bar * px, width: Math.max(4, sec.bars * px - 2), background: inks.length > 1 ? `linear-gradient(90deg, ${inks.map((c, i) => `${c} ${(100 * i) / inks.length}% ${(100 * (i + 1)) / inks.length}%`).join(", ")})` : inks[0] }}
                  data-empty={!who.length}
                  title={`${said}. Choose who`}
                  aria-label={`${said}. Choose`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    menu({ x: e.clientX, y: e.clientY }, () => sectionItems(session, print, sec, playFrom), `${sec.name}, ${sec.bars} bars`);
                  }}
                  onClick={(e) => open({ x: e.clientX, y: e.clientY }, sec, seat.id, seat.label)}
                >
                  <span>{names || "–"}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}
