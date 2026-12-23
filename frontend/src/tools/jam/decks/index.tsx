/**
 * Tray 1, Decks: the controls a DJ already knows, in milled metal. Mounted by
 * the stage; works folded into a strip and filling the window.
 */
import { useEffect, useRef, useState } from "react";
import { useWindowKey } from "@/lib/shortcuts";
import { useJam } from "../store";
import { Center } from "./Center";
import { Deck } from "./Deck";
import { deckKey, KEY_HELP } from "./keys";
import { Strip } from "./Strip";
import metal from "./metal.module.css";
import s from "./Decks.module.css";

export const typingIn = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && !["range", "checkbox", "radio"].includes((t as HTMLInputElement).type)));

function Keys({ onClose }: { onClose(): void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  return (
    <div className={s.keys} role="dialog" aria-label="Keyboard">
      <div className={s.keysGrid}>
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
      <button ref={close} type="button" className={s.keysClose} onClick={onClose}>
        Close
      </button>
    </div>
  );
}

export default function Decks() {
  const channels = useJam((j) => j.channels);
  const [help, setHelp] = useState(false);

  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
    if (e.key === "?") {
      e.preventDefault();
      setHelp((v) => !v);
    } else if (help && e.key === "Escape") {
      e.preventDefault();
      setHelp(false);
    } else if (channels.length && deckKey(e)) e.preventDefault();
  });

  return (
    <div className={`${s.root} ${metal.mat}`} aria-label="Decks" role="region">
      <div className={s.desk}>
        <Deck side="a" />
        <div className={s.mixer}>
          <div className={s.strips} data-count={channels.length}>
            {channels.map((c, i) => (
              <Strip key={c.id} c={c} n={i + 1} />
            ))}
            {!channels.length && <p className={s.none}>No stems on the desk yet. Put some on the stage.</p>}
          </div>
          <Center />
        </div>
        <Deck side="b" />
      </div>
      <button type="button" className={s.help} aria-label="Keyboard map" aria-expanded={help} data-tip="Keyboard map (?)" onClick={() => setHelp(!help)}>
        ?
      </button>
      {help && <Keys onClose={() => setHelp(false)} />}
    </div>
  );
}
