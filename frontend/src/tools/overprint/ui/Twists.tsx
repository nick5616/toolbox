/** Things done to the whole print. They stack, each has its own dials, and any can be taken off. */
import { useState } from "react";
import { Icon } from "@/components";
import { clockOf } from "../time";
import type { Print } from "../model";
import { fitted, sameTwists } from "../kept";
import { useOverprint, type Session } from "../session";
import { KeptShelf } from "./KeptShelf";
import s from "./Sheet.module.css";
import { TwistDials } from "./TwistDials";

export function Twists({ print, session }: { print: Print; session: Session }) {
  const kinds = useOverprint((x) => x.menu?.twists) ?? [];
  const marks = useOverprint((x) => x.press?.marks) ?? [];
  const wordsOn = useOverprint((x) => x.wordsOn);
  const reading = useOverprint((x) => x.wordJobs.length > 0);
  const [open, setOpen] = useState(false);
  const on = print.twists.filter((t) => !t.off);
  if (!kinds.length) return null;

  const turn = (id: string, dials: Record<string, number>, key: string) => session.setTwists(print.twists.map((t) => (t.id === id ? { ...t, set: dials } : t)), key);
  const set = (id: string, amount: number | null, key = "") => {
    const rest = print.twists.filter((t) => t.id !== id);
    const was = print.twists.find((t) => t.id === id);
    session.setTwists(amount === null ? rest : [...rest, { id, amount, seed: was?.seed ?? 1 + Math.floor(Math.random() * 1e6), off: false }], key);
  };
  const jump = async (id: string) => {
    const at = session.now();
    const found = () => (useOverprint.getState().press?.marks ?? []).filter((m) => m.twist === id).sort((a, b) => a.bar - b.bar);
    const when = clockOf(print);
    const next = found().find((m) => when.at(m.bar) >= at - 0.5) ?? found()[0];
    // a bar before, so it arrives
    if (next) await session.hearFrom(Math.max(0, Math.floor(next.bar) - 1));
  };
  const name = (id: string) => kinds.find((k) => k.id === id)?.name ?? id;

  return (
    <>
      <div className={s.twistBar}>
        <button type="button" className={s.mini} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="wand-sparkles" size={12} /> Twists
        </button>
        {on.map((t) => (
          <span key={t.id} className={s.chip}>
            <button type="button" aria-label={`Hear ${name(t.id)}`} data-tip={`Jump to where ${name(t.id)} is heard`} onClick={() => void jump(t.id)}>
              {name(t.id)}
            </button>
            <button type="button" aria-label={`Take off ${name(t.id)}`} onClick={() => set(t.id, null)}>
              ✕
            </button>
          </span>
        ))}
      </div>
      {open && (
        <div className={s.drawer} role="dialog" aria-label="Twists">
          <div className={s.drawerHead}>
            <h3>Twists</h3>
            <button type="button" className={s.mini} onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
          <KeptShelf
            kind="twists"
            label="Your saved sets of twists"
            save="Save these twists"
            now={on.length ? { twists: on } : null}
            isOn={(k) => on.length > 0 && sameTwists(on, fitted(k.twists ?? [], print.bars))}
            use={(k) => session.setTwists(fitted(k.twists ?? [], print.bars))}
          />
          <ul>
            {kinds.map((k) => {
              const t = on.find((x) => x.id === k.id);
              const heard = marks.some((m) => m.twist === k.id);
              return (
                <li key={k.id} data-on={!!t}>
                  <button type="button" role="switch" aria-checked={!!t} className={s.twist} onClick={() => set(k.id, t ? null : 0.6)}>
                    <span className={s.lamp} aria-hidden />
                    <span>
                      <b>{k.name}</b>
                      <small>{k.line}</small>
                    </span>
                  </button>
                  {t && (
                    <>
                      <TwistDials print={print} twist={t} dials={k.dials ?? []} onSet={(dials, key) => turn(k.id, dials, key)} />
                      <div className={s.amount}>
                        <KeptShelf
                          kind="twist"
                          twist={k.id}
                          label={`Your saved settings for ${k.name}`}
                          save="Save these settings"
                          now={{ twists: [t] }}
                          isOn={(x) => sameTwists([t], fitted(x.twists ?? [], print.bars))}
                          use={(x) => session.setTwists(print.twists.map((y) => (y.id === k.id ? (fitted(x.twists ?? [], print.bars)[0] ?? y) : y)))}
                        />
                      </div>
                      <div className={s.amount}>
                        <button type="button" className={s.mini} disabled={!heard} onClick={() => void jump(k.id)}>
                          <Icon name="play" size={10} /> Hear it
                        </button>
                        {!heard && <small>Nothing for it to do in those bars</small>}
                        {k.id === "joke-beat" && <small>{!wordsOn ? "Turn Words on and it can tell a swear from a shout" : reading ? "Still reading the words. Until then it goes by what sounds like a shout" : ""}</small>}
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
