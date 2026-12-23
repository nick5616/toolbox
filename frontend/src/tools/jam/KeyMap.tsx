/** Every key Jam answers to, on one sheet. The app keeps "?" for its own list; this is opened from the decks' "?" button or from Start. */
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { KEY_HELP } from "./decks/keys";
import s from "./keymap.module.css";

export const useKeyMap = create<{ open: boolean }>(() => ({ open: false }));
const close = () => useKeyMap.setState({ open: false });

export function KeyMap() {
  const open = useKeyMap((k) => k.open);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) button.current?.focus();
  }, [open]);
  useEffect(() => close, []);
  if (!open) return null;
  return (
    <div className={s.keys} role="dialog" aria-label="Keyboard">
      <div className={s.grid}>
        {KEY_HELP.map((group) => (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.keys.map(([key, what]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <button ref={button} type="button" className={s.close} onClick={close}>
        Close
      </button>
    </div>
  );
}
