/** "Mess with it": the engine changes a few things at once; keep it, try another or put it back. */
import { useState } from "react";
import { useOverprint, type Session } from "../session";
import s from "./Sheet.module.css";

export function MessWith({ session }: { session: Session }) {
  const thinking = useOverprint((x) => x.thinking);
  const idea = useOverprint((x) => x.idea);
  const [amount, setAmount] = useState(0.35);
  const busy = thinking === "mess";
  const roll = async () => {
    const got = await session.messWith({ arrangement: amount, sounds: amount, parts: amount });
    if (got) void session.hearFrom(Math.floor(got.from));
  };
  return (
    <div className={s.mess}>
      <div className={s.messRow}>
        <button type="button" className={s.messKey} disabled={!!thinking} onClick={() => void roll()}>
          <span aria-hidden className={s.die} data-rolling={busy}>
            ⚄
          </span>
          {busy ? "Messing…" : "Mess with it"}
        </button>
        <label className={s.how}>
          <span>{amount < 0.34 ? "a little" : amount < 0.67 ? "some" : "a lot"}</span>
          <input type="range" min={0.1} max={1} step={0.05} value={amount} aria-label="How much to change" onChange={(e) => setAmount(Number(e.target.value))} />
        </label>
      </div>
      {idea && (
        <div className={s.idea} role="status">
          <b>{idea.said}</b>
          <span className={s.ideaKeys}>
            <button type="button" className={s.mini} onClick={() => useOverprint.setState({ idea: null })}>
              Keep it
            </button>
            <button
              type="button"
              className={s.mini}
              disabled={!!thinking}
              onClick={() => {
                session.undo();
                void roll();
              }}
            >
              Another
            </button>
            <button type="button" className={s.mini} onClick={() => session.undo()}>
              Put it back
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
