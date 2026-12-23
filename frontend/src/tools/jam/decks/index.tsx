/**
 * Tray 1, Decks: the controls a DJ already knows, in milled metal. Mounted by
 * the stage; works folded into a strip and filling the window.
 */
import { useWindowKey } from "@/lib/shortcuts";
import { useJam } from "../store";
import { Center } from "./Center";
import { Deck } from "./Deck";
import { useKeyMap } from "../KeyMap";
import { deckKey } from "./keys";
import { Strip } from "./Strip";
import metal from "./metal.module.css";
import s from "./Decks.module.css";

export const typingIn = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && !["range", "checkbox", "radio"].includes((t as HTMLInputElement).type)));

export default function Decks() {
  const channels = useJam((j) => j.channels);

  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
    if (channels.length && deckKey(e)) e.preventDefault();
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
      <button type="button" className={s.help} aria-label="Keyboard map" data-tip="Keyboard map (?)" onClick={() => useKeyMap.setState((k) => ({ open: !k.open }))}>
        ?
      </button>
    </div>
  );
}
