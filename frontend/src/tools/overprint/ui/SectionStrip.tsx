/** The song at a glance under the ruler: who sings, whose drums and band, section by section. */
import { inkHex, type Print } from "../model";
import { SEATS, sitting, takers } from "../sections";
import { useOverprint, type Session } from "../session";
import s from "./Overprint.module.css";

export function SectionStrip({ print, session }: { print: Print; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  return (
    <>
      {SEATS.filter((seat) => takers(doc, seat.id).length).map((seat) => (
        <div key={seat.id} className={s.line} role="group" aria-label={`${seat.label}, section by section`}>
          <div className={s.label}>
            <span className={s.who}>
              <b>{seat.label}</b>
            </span>
          </div>
          <div className={s.seats}>
            {print.sections.map((sec) => {
              const who = sitting(doc, print, sec, seat.id)[0];
              const said = `${sec.name}, ${seat.label.toLowerCase()}: ${who?.name ?? "nobody"}`;
              return (
                <button
                  key={sec.id}
                  type="button"
                  className={s.seat}
                  style={{ left: `${(100 * sec.bar) / print.bars}%`, width: `calc(${(100 * sec.bars) / print.bars}% - 1px)`, ["--ink" as string]: who ? inkHex(who.ink) : "transparent" }}
                  data-empty={!who}
                  data-tip={`${said}. Click for the next song.`}
                  aria-label={`${said}. Change`}
                  onClick={() => session.swapSeat(sec.id, seat.id)}
                >
                  {who ? who.name.split(" – ").pop() : "–"}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className={s.line} role="group" aria-label="Move a section's voice">
        <div className={s.label}>
          <span className={s.who}>
            <b>Nudge voice</b>
          </span>
        </div>
        <div className={s.seats}>
          {print.sections.map((sec) => (
            <span key={sec.id} className={s.nudge} style={{ left: `${(100 * sec.bar) / print.bars}%`, width: `calc(${(100 * sec.bars) / print.bars}% - 1px)` }}>
              {sitting(doc, print, sec, "voice").length > 0 &&
                ([-1, 1] as const).map((d) => (
                  <button key={d} type="button" aria-label={`${sec.name}: voice a beat ${d < 0 ? "earlier" : "later"}`} data-tip={`Voice a beat ${d < 0 ? "earlier" : "later"} (shift: a bar)`} onClick={(e) => session.nudgeVoice(sec.id, d * (e.shiftKey ? 1 : 0.25))}>
                    {d < 0 ? "‹" : "›"}
                  </button>
                ))}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}
