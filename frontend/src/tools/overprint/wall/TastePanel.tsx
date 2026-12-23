/** What it thinks you like, in plain words, with the two switches. */
import type { State } from "@bindings/core/arrange/taste/models";
import { useEffect, useRef, useState } from "react";
import type { Session } from "../session";
import s from "./Wall.module.css";

export function TastePanel({ taste, session, onClose }: { taste: State | null; session: Session; onClose(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const [sure, setSure] = useState(false);
  useEffect(() => root.current?.focus(), []);
  const words = taste?.words ?? [];
  const n = taste?.choices ?? 0;
  return (
    <div ref={root} className={s.taste} role="dialog" aria-label="Taste" tabIndex={-1}>
      <h3>What it thinks you like</h3>
      {words.length ? (
        <ul>
          {words.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : (
        <p>{n ? "Nothing it would swear to yet." : "Nothing. Keep and tear some prints."}</p>
      )}
      <p className={s.fine}>
        {n} choice{n === 1 ? "" : "s"} so far.{" "}
        {taste?.paused ? "Paused: it isn't learning or steering." : (taste?.steering ?? 0) > 0 ? `Steering what you're shown, ${Math.round((taste?.steering ?? 0) * 100)}%.` : `It starts to steer after about ${(taste?.quiet ?? 12) + 8}.`} One in three always comes from outside. It stays on this computer.
      </p>
      <div className={s.childActs}>
        <button type="button" className={s.tool} aria-pressed={!!taste?.paused} onClick={() => void session.pauseTaste(!taste?.paused)}>
          {taste?.paused ? "Resume" : "Pause"}
        </button>
        <button type="button" className={s.tool} onClick={() => (sure ? void session.resetTaste().then(() => setSure(false)) : setSure(true))}>
          {sure ? "Really forget it all" : "Forget"}
        </button>
        <button type="button" className={s.tool} onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
