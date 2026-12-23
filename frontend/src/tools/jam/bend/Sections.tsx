/** Section jump: each side's song as a map, lit where it is loud. Press a section and the side lands there in phrase. */
import { useRef, useState } from "react";
import { useFrame } from "../decks/hooks";
import { jamBoard, useJam, type Side } from "../store";
import { Tile } from "./glass";
import s from "./Bend.module.css";

function Row({ side }: { side: Side }) {
  const map = useJam((j) => j.sections[side]);
  const [asked, setAsked] = useState(-1);
  const head = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(-1);
  const total = map.length ? map[map.length - 1]!.bar + map[map.length - 1]!.bars : 0;
  useFrame(() => {
    if (!total) return;
    const board = jamBoard();
    const bars = (board.sideSec(side, board.engine?.state().sec ?? 0) * useJam.getState().tempoBpm) / 240;
    const in_ = ((bars % total) + total) % total;
    if (head.current) head.current.style.left = `${(in_ / total) * 100}%`;
    const at = map.findIndex((m) => in_ >= m.bar && in_ < m.bar + m.bars);
    if (at !== now) {
      setNow(at);
      if (at >= 0 && map[at]!.bar === asked) setAsked(-1);
    }
  });
  if (!total) return null;
  return (
    <div className={s.sectionRow} data-side={side} role="group" aria-label={`Sections of side ${side.toUpperCase()}`}>
      <b>{side.toUpperCase()}</b>
      <span className={s.map}>
        {map.map((m, i) => (
          <button
            key={m.id}
            type="button"
            className={s.section}
            aria-current={now === i || undefined}
            data-asked={asked === m.bar || undefined}
            style={{ flexGrow: m.bars, "--energy": m.energy } as React.CSSProperties}
            aria-label={`Side ${side.toUpperCase()}: ${m.name}, bar ${m.bar + 1}, ${m.bars} bars`}
            data-tip={`${m.name}: bar ${m.bar + 1}, ${m.bars} bars. Lands on a bar line (a phrase line with Snap on Bar)`}
            onClick={() => {
              setAsked(m.bar);
              jamBoard().sectionJump(side, m.bar);
            }}
          >
            {m.name}
          </button>
        ))}
        <span ref={head} className={s.playhead} aria-hidden="true" />
      </span>
    </div>
  );
}

export function Sections({ lit }: { lit?: boolean }) {
  return (
    <Tile id="sections" title="Sections" tip="The song's own sections, found by listening. Press one to go there without losing the beat." hue="--jam-more" lit={lit}>
      <div className={s.sections}>
        <Row side="a" />
        <Row side="b" />
      </div>
    </Tile>
  );
}
