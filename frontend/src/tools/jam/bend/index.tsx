/**
 * Tray 2, Bend: what you can only do once a song has been taken apart, in
 * glass and liquid lit from inside. Mounted by the stage; works folded into a
 * strip and filling the window.
 */
import { useEffect, useState } from "react";
import { useWindowKey } from "@/lib/shortcuts";
import { typingIn } from "../decks";
import metal from "../decks/metal.module.css";
import { useJam } from "../store";
import { Density } from "./Density";
import { Freeze } from "./Freeze";
import { Geode } from "./Geode";
import { Groove } from "./Groove";
import { holdFreeze, holdTension, releaseTension } from "./hands";
import { Memory } from "./Memory";
import { Morph } from "./Morph";
import { Next, take, useSuggestions } from "./Next";
import { Sections } from "./Sections";
import { Tension } from "./Tension";
import { Trade } from "./Trade";
import s from "./Bend.module.css";

function Board() {
  const ideas = useSuggestions();
  const [hover, setHover] = useState("");
  const [geode, setGeode] = useState(false);
  const lit = (tile: string) => (hover ? hover === tile : ideas.some((i) => i.tile === tile));

  // Held keys: V pushes Tension, C freezes, N takes the first suggestion.
  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat || typingIn(e.target)) return;
    if (e.code === "KeyV") holdTension();
    else if (e.code === "KeyC") holdFreeze(true);
    else if (e.code === "KeyN" && ideas[0]) take(ideas[0]);
    else return;
    e.preventDefault();
  });
  useWindowKey("keyup", (e) => {
    if (e.code === "KeyV") releaseTension();
    else if (e.code === "KeyC" && !typingIn(e.target)) holdFreeze(false);
  });
  useEffect(() => {
    const off = () => releaseTension();
    window.addEventListener("blur", off);
    return () => window.removeEventListener("blur", off);
  }, []);

  return (
    <div className={s.board}>
      <Next items={ideas} onHover={setHover} />
      <Tension lit={lit("tension")} />
      <Trade lit={lit("trade")} />
      <Morph />
      <Freeze />
      <Groove lit={lit("groove")} />
      <Density lit={lit("density")} />
      <Memory lit={lit("memory")} />
      <Sections lit={lit("sections")} />
      <Geode lit={lit("geode")} open={geode} onOpen={setGeode} />
    </div>
  );
}

export default function Bend() {
  const any = useJam((j) => j.channels.length > 0);
  return (
    <div className={`${s.root} ${metal.mat}`} role="region" aria-label="Bend">
      {any ? <Board /> : <p className={s.none}>Nothing to bend yet. Put some stems on the stage.</p>}
    </div>
  );
}
