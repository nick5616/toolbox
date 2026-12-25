/** The bar along the bottom of the board and the mixer: the transport and what holds for everything. */
import { Button } from "@/components";
import { useEffect, useState } from "react";
import { Meter } from "../decks/Fader";
import { jamBoard, useJam } from "../store";
import { mix, useMix } from "./board";
import { Coming, RewindButton } from "./KeepGoing";
import { KeysButton } from "./Keys";
import s from "./mix.module.css";

/** When the set began: the first time anything played in this window. */
let began = 0;
function SetClock() {
  const playing = useJam((j) => j.playing);
  const [, tick] = useState(0);
  if (playing && !began) began = Date.now();
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, []);
  const sec = began ? Math.floor((Date.now() - began) / 1000) : 0;
  return (
    <span className={s.clock} role="timer" aria-label="Set clock">
      {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}
    </span>
  );
}

export function Master({ record, said, strict: word, keys, onKeys }: { record: React.ReactNode; said: string; strict: string; keys: boolean; onKeys(): void }) {
  const strict = useMix((m) => m.strict);
  const going = useJam((j) => j.going.on);
  const playing = useJam((j) => j.playing);
  return (
    <footer className={s.master}>
      <Button variant="primary" size="sm" icon={playing ? "square" : "play"} onClick={() => jamBoard().toggleTransport()} data-tip="Space">
        {playing ? "Stop" : "Play"}
      </Button>
      <RewindButton />
      <SetClock />
      {record}
      <Coming />
      <label className={s.strict} data-on={strict || undefined}>
        <input type="checkbox" checked={strict} onChange={(e) => mix.setStrict(e.target.checked)} />
        {word}
      </label>
      <KeysButton open={keys} onClick={onKeys} />
      {!going && <span className={s.said}>{said}</span>}
      <span className={s.out}>
        <Meter target="master" label="Everything" axis="x" />
      </span>
    </footer>
  );
}
