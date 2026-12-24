/**
 * The Mess with it panel: how far to change the arrangement, the sounds and
 * which parts of the songs play, each on its own; Go, Another, Put it back,
 * and the last few ideas to return to.
 */
import { useState } from "react";
import { create } from "zustand";
import { openPrint, useOverprint, type Session } from "../session";
import type { Print } from "../model";
import s from "./Sheet.module.css";

const SIDES = [
  { id: "arrangement", label: "Arrangement", line: "the flow: order and length of sections, drops, builds, who leads" },
  { id: "sounds", label: "Sounds", line: "twists, levels, swing, effects, which kits" },
  { id: "parts", label: "Which parts", line: "which stretches of each song get used" },
] as const;

interface Kept {
  open: boolean;
  amounts: { arrangement: number; sounds: number; parts: number };
  ideas: { printId: string; n: number; said: string; print: Print }[];
}
const useMess = create<Kept>(() => ({ open: false, amounts: { arrangement: 0.5, sounds: 0.3, parts: 0.3 }, ideas: [] }));

const word = (v: number) => (v < 0.01 ? "leave it" : v < 0.34 ? "a little" : v < 0.67 ? "some" : v < 0.99 ? "a lot" : "all new");

export function MessWith({ session }: { session: Session }) {
  const thinking = useOverprint((x) => x.thinking);
  const idea = useOverprint((x) => x.idea);
  const print = useOverprint((x) => openPrint(x.history.present));
  const { open, amounts, ideas } = useMess();
  const [mine, setMine] = useState(0);
  const busy = thinking === "mess";
  const list = ideas.filter((x) => x.printId === print?.id);
  const nothing = !amounts.arrangement && !amounts.sounds && !amounts.parts;

  const roll = async () => {
    const got = await session.messWith(amounts);
    const made = openPrint(session.doc);
    if (!got || !made) return;
    const n = (useMess.getState().ideas[0]?.n ?? 0) + 1;
    useMess.setState((x) => ({ ideas: [{ printId: made.id, n, said: got.said, print: made }, ...x.ideas].slice(0, 6) }));
    setMine(n);
    void session.hearFrom(Math.floor(got.from));
  };
  const another = () => {
    if (idea) session.undo();
    void roll();
  };

  return (
    <div className={s.mess}>
      <button type="button" className={s.messKey} aria-expanded={open} onClick={() => useMess.setState({ open: !open })}>
        <span aria-hidden className={s.die} data-rolling={busy}>
          ⚄
        </span>
        Mess with it
      </button>
      {open && (
        <div className={s.drawer} role="dialog" aria-label="Mess with it">
          <div className={s.drawerHead}>
            <h3>Mess with it</h3>
            <button type="button" className={s.mini} onClick={() => useMess.setState({ open: false })}>
              Done
            </button>
          </div>
          {SIDES.map((side) => (
            <label key={side.id} className={s.side} data-off={!amounts[side.id]}>
              <b>{side.label}</b>
              <em>{word(amounts[side.id])}</em>
              <input type="range" min={0} max={1} step={0.05} aria-label={side.label} value={amounts[side.id]} style={{ ["--v" as string]: `${amounts[side.id] * 100}%` }} onChange={(e) => useMess.setState({ amounts: { ...amounts, [side.id]: Number(e.target.value) } })} />
              <small>{side.line}</small>
            </label>
          ))}
          <div className={s.goRow}>
            <button type="button" className={s.messKey} disabled={!!thinking || nothing} onClick={() => void roll()}>
              {busy ? "Messing…" : "Go"}
            </button>
            <button type="button" className={s.mini} disabled={!!thinking || nothing || !list.length} onClick={another}>
              Another
            </button>
            <button type="button" className={s.mini} disabled={!idea} onClick={() => session.undo()}>
              Put it back
            </button>
          </div>
          {idea && (
            <p className={s.idea} role="status">
              <b>{idea.said}</b>
            </p>
          )}
          {list.length > 0 && (
            <ol className={s.ideas} aria-label="The last ideas">
              {list.map((x) => (
                <li key={x.n}>
                  <button
                    type="button"
                    aria-current={x.n === mine}
                    title="Go back to this one"
                    onClick={() => {
                      session.replacePrint(x.print);
                      setMine(x.n);
                    }}
                  >
                    <i>{x.n}</i>
                    {x.said}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
